import { z } from "zod";
import { conversationMessageItemSchema, conversationTaskListSchema, conversationToolItemSchema } from "@agent/protocol";
import { conversationPropertiesChangedPayloadSchema, type ConversationPropertiesChangedPayload } from "../conversation-properties-event.js";
import {
  threadLogAttachmentReferenceSchema, type ThreadLogAttachmentReference, type ThreadLogIndexedEvent,
  type ThreadLogProjectionEvent, type ThreadLogProjectionCursor, type ThreadLogAttachmentPathResolver,
  type RunExecutionSnapshot,
} from "../conversation-storage-contracts.js";
import { type DatabaseRow, asNullableString } from "../database-row.js";
import { readProjectionString, readProjectionIsoDate, threadLogUserMessage } from "../thread-log-projection-readers.js";
import { toolGeneratedImages, toolScreenshotImage, parseRunExecutionSnapshot, type AgentDatabaseContext } from "./context.js";
import type { ThreadLogMaterializers } from "./thread-log-materializers.js";
import { publishLocalThreadHistory, publishStagedLocalThreadHistory, readLocalThreadHistory, writeStagedLocalThreadHistory } from "./thread-log-local-history-store.js";
import type { ThreadLogLocalHistoryRows, ThreadLogStagedReplayManifest } from "../thread-log-local-replay.js";
import type { ThreadLogSourceSignature } from "../thread-log-contracts.js";

export class ThreadLogProjectionStore {
  public constructor(
    private readonly ctx: AgentDatabaseContext,
    private readonly materializers: ThreadLogMaterializers,
  ) {}

  public materializeCollaborationControl(conversationId: string, event: ThreadLogProjectionEvent): boolean {
    if (event.type === "task_list_updated") {
      const list = conversationTaskListSchema.nullable().safeParse(event.payload.taskList);
      if (list.success && (list.data === null || list.data.conversationId === conversationId)) {
        this.ctx.writeTaskListProjection(conversationId, list.data);
        if (event.payload.writeAhead === true) this.ctx.runEvents.touchConversation(conversationId, event.createdAt);
      }
      return true;
    }
    if (event.type === "conversation_execution_paused") {
      this.ctx.setConversationExecutionPaused(conversationId, z.boolean().parse(event.payload.paused));
      return true;
    }
    if (event.type === "agent_messages_consumed") {
      const payload = z.object({ runId: z.string().uuid(), messageIds: z.array(z.string().uuid()).max(50),
        queuedMessages: z.array(z.object({ messageId: z.string().uuid(), modelContent: z.string() }).strict()).max(50).optional(),
      }).strict().parse(event.payload);
      if (this.ctx.getRunConversationId(payload.runId) !== conversationId) throw new Error("Result batch Run does not belong to the conversation.");
      for (const id of payload.messageIds) this.materializers.markThreadLogAgentMessageRead(conversationId, id, event.createdAt, payload.runId);
      return true;
    }
    return false;
  }

  public getThreadLogProjectionCursor(
    conversationId: string,
  ): ThreadLogProjectionCursor | null {
    this.ctx.assertConversationAvailable(conversationId);
    const cursor = this.ctx.projectionCursors.get(conversationId);
    return cursor === undefined ? null : { ...cursor };
  }

  public markThreadLogProjectionCurrent(
    conversationId: string,
    source: ThreadLogSourceSignature,
  ): ThreadLogProjectionCursor {
    this.ctx.assertConversationAvailable(conversationId);
    if (
      !Number.isFinite(source.modifiedAtMs)
      || !Number.isSafeInteger(source.sizeBytes)
      || source.sizeBytes < 0
    ) {
      throw new Error("ThreadLog source signature is invalid.");
    }
    const current = this.ctx.projectionCursors.get(conversationId);
    if (current === undefined) throw new Error("ThreadLog projection cursor does not exist.");
    const next = { ...current, sourceSizeBytes: source.sizeBytes, sourceModifiedAtMs: source.modifiedAtMs,
      ...(source.revision === undefined ? {} : { sourceRevision: source.revision }), updatedAt: new Date().toISOString() };
    this.ctx.projectionCursors.set(conversationId, next);
    return { ...next };
  }

  public getLatestRunExecutionSnapshot(conversationId: string): RunExecutionSnapshot | null {
    this.ctx.assertConversationAvailable(conversationId);
    const row = this.ctx.database.prepare(
      `SELECT execution_snapshot_json FROM runs
       WHERE conversation_id = ? AND execution_snapshot_json IS NOT NULL
       ORDER BY created_at DESC, rowid DESC LIMIT 1`,
    ).get(conversationId) as DatabaseRow | undefined;
    return row === undefined
      ? null
      : parseRunExecutionSnapshot(asNullableString(row, "execution_snapshot_json"));
  }

  public getProjectedThreadLogEventId(
    conversationId: string,
    sequence: number,
  ): string | null {
    this.ctx.assertConversationAvailable(conversationId);
    if (!Number.isSafeInteger(sequence) || sequence < 1) {
      throw new Error("ThreadLog event sequence must be a positive integer.");
    }
    const events = this.ctx.projectionEvents.get(conversationId);
    const first = events?.[0]?.sequence ?? 1;
    return events?.[sequence - first]?.eventId ?? null;
  }

  public resetThreadLogProjection(conversationId: string): void {
    this.ctx.userQuestions.reset(conversationId);
    this.ctx.assertConversationAvailable(conversationId);
    this.clearThreadLogProjection(conversationId);
  }

  public clearThreadLogProjection(conversationId: string): void {
    for (const event of this.ctx.projectionEvents.get(conversationId) ?? []) this.ctx.projectionEventOwners.delete(event.eventId);
    this.ctx.projectionEvents.delete(conversationId);
    this.ctx.projectionCursors.delete(conversationId);
  }

  public readLocalHistory(id: string): ThreadLogLocalHistoryRows | null {
    return readLocalThreadHistory(this.ctx, id);
  }

  public publishLocalHistory(
    conversationId: string,
    events: readonly ThreadLogProjectionEvent[],
    source: ThreadLogSourceSignature,
    rows: ThreadLogLocalHistoryRows,
  ): ThreadLogProjectionCursor | null {
    if (this.getThreadLogProjectionCursor(conversationId) !== null || events.length === 0) return null;
    return this.projectThreadLogEvents(conversationId, events, source,
      () => publishLocalThreadHistory(this.ctx, conversationId, rows));
  }

  public stageLocalHistory(conversationId: string, token: string) {
    return writeStagedLocalThreadHistory(this.ctx, conversationId, token);
  }

  public publishStagedLocalHistory(conversationId: string, token: string, plan: ThreadLogStagedReplayManifest,
    sourceStillCurrent: () => boolean): ThreadLogProjectionCursor | null {
    if (plan.conversationId !== conversationId || this.ctx.getConversation(conversationId).projectId !== plan.projectId
      || this.getThreadLogProjectionCursor(conversationId) !== null || plan.events.length === 0) return null;
    return this.projectThreadLogEvents(conversationId, plan.events, plan.source,
      () => publishStagedLocalThreadHistory(this.ctx, conversationId, token, plan.rows, sourceStillCurrent));
  }

  public projectThreadLogEvents(
    conversationId: string,
    events: readonly ThreadLogIndexedEvent[],
    source?: ThreadLogSourceSignature,
    publishRows?: () => boolean,
  ): ThreadLogProjectionCursor | null {
    this.ctx.assertConversationAvailable(conversationId);
    if (events.length === 0) return this.getThreadLogProjectionCursor(conversationId);
    if (
      source !== undefined
      && (
        !Number.isFinite(source.modifiedAtMs)
        || !Number.isSafeInteger(source.sizeBytes)
        || source.sizeBytes < 0
      )
    ) {
      throw new Error("ThreadLog source signature is invalid.");
    }

    const current = this.getThreadLogProjectionCursor(conversationId);
    let expectedSequence = (current?.lastSequence ?? 0) + 1;
    for (const event of events) {
      if (
        !Number.isSafeInteger(event.sequence)
        || event.sequence !== expectedSequence
        || event.eventId.trim().length === 0
        || event.type.trim().length === 0
        || Number.isNaN(Date.parse(event.createdAt))
      ) {
        throw new Error("ThreadLog projection events are not a valid ordered sequence.");
      }
      expectedSequence += 1;
    }

    const lastEvent = events.at(-1);
    if (lastEvent === undefined) throw new Error("ThreadLog projection events are empty.");
    const eventIds = new Set<string>();
    for (const event of events) {
      if (eventIds.has(event.eventId) || this.ctx.projectionEventOwners.has(event.eventId)) {
        throw new Error("ThreadLog eventId conflicts with an existing event index row.");
      }
      eventIds.add(event.eventId);
    }
    // Ordinary write callers retain their event objects. Isolated restore is
    // different: the Worker message has already transferred ownership of this
    // detached event tree to the projector, so do not clone it a second time.
    const stored = publishRows === undefined ? structuredClone(events) : [...events];
    if (publishRows !== undefined && !publishRows()) return null;
    for (const event of stored) if ("payload" in event) this.ctx.userQuestions.apply(conversationId, event);
    const currentEvents = this.ctx.projectionEvents.get(conversationId) ?? [];
    for (const event of stored) {
      currentEvents.push(event);
      this.ctx.projectionEventOwners.set(event.eventId, conversationId);
    }
    this.ctx.projectionEvents.set(conversationId, currentEvents);
    this.ctx.projectionCursors.set(conversationId, {
      conversationId, lastSequence: lastEvent.sequence, lastEventId: lastEvent.eventId,
      sourceSizeBytes: source?.sizeBytes ?? null, sourceModifiedAtMs: source?.modifiedAtMs ?? null,
      ...(source?.revision === undefined ? {} : { sourceRevision: source.revision }),
      updatedAt: new Date().toISOString(),
    });
    return this.getThreadLogProjectionCursor(conversationId);
  }

  public listProjectedThreadLogEvents(conversationId: string): ThreadLogIndexedEvent[] {
    this.ctx.assertConversationAvailable(conversationId);
    return structuredClone(this.ctx.projectionEvents.get(conversationId) ?? []);
  }

  public projectThreadLogAttachmentReferences(
    conversationId: string,
    events: readonly ThreadLogProjectionEvent[],
    resolvePaths: ThreadLogAttachmentPathResolver,
  ): void {
    this.ctx.assertConversationAvailable(conversationId);
    const byId = new Map<string, ThreadLogAttachmentReference>();
    for (const event of events) {
      if (event.type === "legacy_snapshot_imported" && Array.isArray(event.payload.timeline)) {
        for (const item of event.payload.timeline) {
          const tool = conversationToolItemSchema.safeParse(item);
          const image = tool.success ? toolScreenshotImage(tool.data) : null;
          for (const generated of tool.success ? toolGeneratedImages(tool.data) : []) if (generated.conversationId === conversationId) byId.set(generated.id, generated);
          if (image !== null && image.conversationId === conversationId) byId.set(image.id, image);
          const message = conversationMessageItemSchema.safeParse(item);
          if (!message.success) continue;
          for (const attachment of message.data.attachments) {
            // Legacy forks can display their parent's attachments. Restore each
            // attachment from its owner's log, never reassign its ownership.
            if (attachment.conversationId !== conversationId) continue;
            byId.set(attachment.id, attachment);
          }
        }
      }
      const message = threadLogUserMessage(event.payload, conversationId, event.createdAt);
      if (message !== null) {
        for (const attachment of message.attachments) {
          byId.set(attachment.id, attachment);
        }
      }
      const references = z.array(threadLogAttachmentReferenceSchema).safeParse(
        event.payload.attachmentRefs,
      );
      if (!references.success) continue;
      for (const attachment of references.data) {
        if (attachment.conversationId !== conversationId) {
          throw new Error("ThreadLog attachment reference belongs to another Conversation.");
        }
        byId.set(attachment.id, attachment);
      }
    }
    if (byId.size === 0) return;

    this.ctx.withProjectionTransaction(() => {
      const insert = this.ctx.database.prepare(
        `INSERT OR IGNORE INTO conversation_attachments
           (id, conversation_id, message_id, source, kind, name, mime_type,
            size_bytes, project_path, stored_path, extracted_text_path,
            context_tokens, truncated, created_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      );
      for (const attachment of byId.values()) {
        const paths = resolvePaths(attachment);
        insert.run(
          attachment.id,
          attachment.conversationId,
          attachment.messageId,
          attachment.source,
          attachment.kind,
          attachment.name,
          attachment.mimeType,
          attachment.sizeBytes,
          attachment.projectPath,
          paths.storedPath,
          paths.extractedTextPath,
          attachment.contextTokens,
          Number(attachment.truncated),
          attachment.createdAt,
        );
      }
    });
  }

  public projectThreadLogBusinessEvents(
    conversationId: string,
    events: readonly ThreadLogProjectionEvent[],
  ): boolean {
    this.ctx.assertConversationAvailable(conversationId);
    if (events.length === 0 || events.some((event) => event.type === "legacy_snapshot_imported")) {
      return false;
    }
    let projected = false;
    this.ctx.withProjectionTransaction(() => {
      for (const event of events) {
        if (this.materializeCollaborationControl(conversationId, event)) {
          projected = true;
          continue;
        }
        if (event.type === "conversation_result_viewed") {
          this.ctx.markConversationResultViewed(conversationId);
          projected = true;
          continue;
        }
        if (event.type === "conversation_properties_changed") {
          this.materializeThreadLogConversationProperties(conversationId, event.payload);
          projected = true;
          continue;
        }
        if (event.type === "run_queued") {
          this.materializers.materializeThreadLogQueuedRun(conversationId, event);
          projected = true;
          continue;
        }
        if (event.type === "run_replaced") {
          this.materializers.materializeThreadLogReplacedRun(conversationId, event);
          projected = true;
          continue;
        }
        if (event.type === "run_terminal") {
          this.materializers.materializeThreadLogTerminalRun(conversationId, event);
          projected = true;
          continue;
        }
        if (event.type === "run_started" && event.payload.writeAhead === true) {
          this.materializers.materializeThreadLogStartedRun(conversationId, event);
          projected = true;
          continue;
        }
        if (event.type === "assistant_message" && event.payload.writeAhead === true) {
          this.materializers.materializeThreadLogAssistantMessage(conversationId, event);
          projected = true;
          continue;
        }
        if (event.type === "tool_call_requested" && event.payload.writeAhead === true) {
          this.materializers.materializeThreadLogToolStarted(conversationId, event);
          projected = true;
          continue;
        }
        if (event.type === "tool_result" && event.payload.writeAhead === true) {
          this.materializers.materializeThreadLogToolResult(conversationId, event);
          projected = true;
          continue;
        }
        if (event.type === "model_retry_updated" && event.payload.writeAhead === true) {
          this.materializers.materializeThreadLogModelRetry(conversationId, event);
          projected = true;
          continue;
        }
        if (event.type === "runtime_activity_updated" && event.payload.writeAhead === true) {
          this.materializers.materializeThreadLogRuntimeActivity(conversationId, event);
          projected = true;
          continue;
        }
        if (event.type === "context_checkpoint" && event.payload.writeAhead === true) {
          this.materializers.materializeThreadLogContextCheckpoint(conversationId, event);
          projected = true;
          continue;
        }
        if (event.type === "pending_messages_updated" && event.payload.writeAhead === true) {
          this.materializers.materializeThreadLogPendingMessages(conversationId, event);
          projected = true;
          continue;
        }
        if (event.type === "pending_message_cancelled" && event.payload.writeAhead === true) {
          this.materializers.materializeThreadLogPendingMessageCancellation(conversationId, event);
          projected = true;
          continue;
        }
        if (event.type === "user_message" && event.payload.writeAhead === true) {
          this.materializers.materializeThreadLogPendingMessageConsumption(conversationId, event);
          projected = true;
        }
      }
    });
    return projected;
  }

  public restoreThreadLogConversationProperties(
    conversationId: string,
    events: readonly ThreadLogProjectionEvent[],
  ): boolean {
    const propertyEvents = events.filter(
      (event) => event.type === "conversation_properties_changed",
    );
    if (propertyEvents.length === 0) return false;
    const latestPropertyEvent = propertyEvents.at(-1);
    if (latestPropertyEvent === undefined) return false;
    const payload = structuredClone(
      conversationPropertiesChangedPayloadSchema.parse(latestPropertyEvent.payload),
    );
    for (const event of events) {
      if (event.sequence <= latestPropertyEvent.sequence) continue;
      if (event.type !== "run_queued" && event.type !== "run_replaced") continue;
      const title = readProjectionString(event.payload, "title");
      if (title === null) continue;
      payload.properties.title = title;
      payload.properties.updatedAt = readProjectionIsoDate(event.payload, "createdAt")
        ?? event.createdAt;
    }
    this.ctx.withProjectionTransaction(() => {
      this.materializeThreadLogConversationProperties(conversationId, payload);
    });
    return true;
  }

  public restoreConversationPropertySnapshot(
    conversationId: string,
    payload: ConversationPropertiesChangedPayload,
  ): void {
    this.ctx.withProjectionTransaction(() => {
      this.materializeThreadLogConversationProperties(conversationId, payload);
    });
  }

  public materializeThreadLogConversationProperties(
    conversationId: string,
    rawPayload: unknown,
  ): void {
    const payload = conversationPropertiesChangedPayloadSchema.parse(rawPayload);
    const { agent, properties } = payload;
    if ((agent?.id ?? null) !== properties.agentId) {
      throw new Error("ThreadLog Conversation Agent snapshot does not match agentId.");
    }
    const projectId = this.ctx.resolveRecordedProject(properties.projectId);
    const selection = properties.modelSelection;
    const result = this.ctx.database
      .prepare(
        `UPDATE conversations
         SET project_id = ?, workspace_root_path = ?,
             selected_provider_id = ?, selected_model_id = ?, selected_reasoning_json = ?,
             permission_mode = ?, coordination_mode = COALESCE(?, coordination_mode),
             agent_id = ?, avatar_icon = ?, agent_name = ?, agent_role = ?,
             agent_is_default = ?, agent_instructions = ?, title = ?,
             is_archived = ?, archived_at = ?, is_pinned = ?, pin_order = ?,
             sort_order = COALESCE(?, sort_order), updated_at = ?
         WHERE id = ? AND deletion_pending = 0`,
      )
      .run(
        projectId,
        projectId === properties.projectId ? properties.workspaceRootPath : null,
        selection?.providerId ?? null,
        selection?.modelId ?? null,
        selection?.reasoning === null || selection === null
          ? null
          : JSON.stringify(selection.reasoning),
        properties.permissionMode,
        properties.coordinationMode ?? null,
        properties.agentId,
        properties.avatarIcon ?? null,
        agent?.name ?? null,
        agent?.role ?? null,
        Number(agent?.isDefault ?? false),
        agent?.instructions ?? null,
        properties.title,
        Number(properties.isArchived),
        properties.archivedAt,
        Number(properties.isPinned),
        properties.pinOrder ?? null,
        properties.sortOrder ?? null,
        properties.updatedAt,
        conversationId,
      );
    if (result.changes !== 1) {
      throw new Error("ThreadLog Conversation property target was not found.");
    }
  }
}
