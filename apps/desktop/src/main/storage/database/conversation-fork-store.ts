import { randomUUID } from "node:crypto";
import { imageGenerationResultSchema, conversationMessageItemSchema, conversationSummarySchema, conversationTimelineItemSchema, type ConversationSummary } from "@agent/protocol";
import { type DatabaseRow, asString, asNullableString, asNumber, parseJson } from "../database-row.js";
import { toConversation } from "../conversation-row-mappers.js";
import { toolGeneratedImages, toolScreenshotImage, remapToolScreenshot, teamWorkItemExecutionTreeCte, type AgentDatabaseContext } from "./context.js";

export class ConversationForkStore {
  public constructor(
    private readonly ctx: AgentDatabaseContext,
  ) {}

  public forkConversation(
    sourceConversationId: string,
    kind: "side" | "sibling" | "subagent" = "subagent",
    throughMessageId?: string,
    targetWorkspace?: { projectId: string; workspaceRootPath: string },
  ): ConversationSummary {
    const source = this.ctx.getConversation(sourceConversationId);
    const forkBoundary = throughMessageId === undefined
      ? null
      : this.resolveForkBoundary(sourceConversationId, throughMessageId);
    if (kind === "sibling" && forkBoundary === null) {
      throw new Error("A sibling conversation requires an assistant message boundary.");
    }
    const throughModelMessageSequence = forkBoundary?.modelMessageSequence ?? null;
    const inheritedAgent = kind === "subagent"
      ? null
      : this.ctx.getConversationAgentBinding(sourceConversationId);
    const countRow = this.ctx.database
      .prepare(
        `SELECT COUNT(*) AS count FROM conversations
         WHERE parent_conversation_id = ? AND deletion_pending = 0`
      )
      .get(sourceConversationId) as DatabaseRow;
    const count = Number(countRow.count);
    const now = new Date().toISOString();
    const parentConversationId = kind === "sibling" ? null : sourceConversationId;
    const conversation = conversationSummarySchema.parse({
      activeSubagentCount: 0,
      activeRunId: null,
      agentId: inheritedAgent?.id ?? null,
      archivedAt: null,
      avatarIcon: inheritedAgent?.avatarIcon ?? null,
      createdAt: now,
      hasUnreadResult: false,
      id: randomUUID(),
      lastRunStatus: null,
      modelSelection: source.modelSelection,
      parentConversationId,
      permissionMode: source.permissionMode ?? "ask_before_changes",
      coordinationMode: "direct",
      pinOrder: null,
      projectId: kind === "subagent" && targetWorkspace !== undefined ? targetWorkspace.projectId : source.projectId,
      subagentTaskStatus: null,
      teamId: source.teamId,
      teamWorkItemId: null,
      threadKind: kind === "subagent" ? "subagent" : "agent",
      title: kind === "sibling"
        ? this.createSiblingForkTitle(source)
        : count === 0 ? "子对话" : `子对话 ${count + 1}`,
      updatedAt: now,
      workspaceRootPath: kind === "subagent" && targetWorkspace !== undefined
        ? targetWorkspace.workspaceRootPath
        : source.workspaceRootPath
    });

    return this.ctx.withProjectionTransaction(() => {
      this.ctx.database
        .prepare(
          `INSERT INTO conversations
             (id, project_id, parent_conversation_id, workspace_root_path,
              selected_provider_id, selected_model_id, selected_reasoning_json,
              permission_mode,
              thread_kind, agent_id, avatar_icon, agent_name, agent_role, agent_is_default,
              agent_instructions, team_id, title, created_at, updated_at)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
        )
        .run(
          conversation.id,
          conversation.projectId,
          parentConversationId,
          conversation.workspaceRootPath,
          conversation.modelSelection?.providerId ?? null,
          conversation.modelSelection?.modelId ?? null,
          conversation.modelSelection === null || conversation.modelSelection.reasoning === null
            ? null
            : JSON.stringify(conversation.modelSelection.reasoning),
          conversation.permissionMode ?? "ask_before_changes",
          conversation.threadKind,
          inheritedAgent?.id ?? null,
          inheritedAgent?.avatarIcon ?? null,
          inheritedAgent?.name ?? null,
          inheritedAgent?.role ?? null,
          Number(inheritedAgent?.isDefault ?? false),
          inheritedAgent?.instructions ?? null,
          conversation.teamId,
          conversation.title,
          conversation.createdAt,
          conversation.updatedAt
        );

      const sourceCheckpoint = kind === "subagent"
        ? null
        : this.ctx.getContextCheckpoint(sourceConversationId);
      const allSourceMessages: DatabaseRow[] = kind === "subagent"
        ? []
        : this.ctx.database
            .prepare(
              `SELECT sequence, run_id, role, content, tool_calls_json, tool_call_id,
                      attachment_ids_json, provider_state_json, created_at
               FROM model_messages
               WHERE conversation_id = ?
                 ${throughModelMessageSequence === null ? "" : "AND sequence <= ?"}
               ORDER BY sequence ASC`,
            )
            .all(
              sourceConversationId,
              ...(throughModelMessageSequence === null ? [] : [throughModelMessageSequence]),
            );
      const sourceMessages = kind === "side" && sourceCheckpoint !== null
        ? allSourceMessages.filter(
            (message) => asNumber(message, "sequence") >= sourceCheckpoint.coveredThroughSequence,
          )
        : allSourceMessages;
      const sourceTimelineItems = kind === "sibling" && forkBoundary !== null
        ? (this.ctx.database
            .prepare(
              `SELECT payload_json FROM conversation_timeline
               WHERE conversation_id = ? AND sequence <= ?
               ORDER BY sequence ASC`,
            )
            .all(
              sourceConversationId,
              forkBoundary.timelineSequence,
            ) as DatabaseRow[]).map((row) => conversationTimelineItemSchema.parse(
              parseJson(asString(row, "payload_json"), "timeline item"),
            ))
        : [];
      const timelineItemIdMap = new Map(
        sourceTimelineItems.map((item) => [item.id, randomUUID()]),
      );
      const runIdMap = new Map<string, string>();
      if (kind === "sibling") {
        for (const sourceRunId of [
          ...sourceMessages.map((message) => asNullableString(message, "run_id")),
          ...sourceTimelineItems.map((item) => item.runId),
        ]) {
          if (sourceRunId !== null && !runIdMap.has(sourceRunId)) {
            runIdMap.set(sourceRunId, randomUUID());
          }
        }
      }
      const forkedRunId = (sourceRunId: string | null): string | null => {
        if (sourceRunId === null || kind !== "sibling") return null;
        const copiedRunId = runIdMap.get(sourceRunId);
        if (copiedRunId === undefined) {
          throw new Error("Forked conversation Run identifier could not be mapped.");
        }
        return copiedRunId;
      };
      const inheritedAttachmentIds = new Set(
        sourceMessages.flatMap((message) => parseJson<string[]>(
          asString(message, "attachment_ids_json"),
          "model message attachment identifiers",
        )),
      );
      const screenshotIds = new Set(sourceTimelineItems.flatMap((item) => {
        const image = toolScreenshotImage(item);
        return [...(image === null ? [] : [image.id]), ...toolGeneratedImages(item).map(image => image.id)];
      }));
      const sourceAttachments = this.ctx.attachmentMetadata.listSent(sourceConversationId)
        .filter((attachment) => inheritedAttachmentIds.has(attachment.id) || screenshotIds.has(attachment.id));
      const attachmentIdMap = new Map<string, string>();
      const insertAttachment = this.ctx.database.prepare(
        `INSERT INTO conversation_attachments
           (id, conversation_id, message_id, source, kind, name, mime_type,
            size_bytes, project_path, stored_path, extracted_text_path,
            context_tokens, truncated, created_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
      );
      for (const attachment of sourceAttachments) {
        const copiedId = randomUUID();
        attachmentIdMap.set(attachment.id, copiedId);
        insertAttachment.run(
          copiedId,
          conversation.id,
          attachment.messageId === null
            ? null
            : timelineItemIdMap.get(attachment.messageId) ?? null,
          attachment.source,
          attachment.kind,
          attachment.name,
          attachment.mimeType,
          attachment.sizeBytes,
          attachment.projectPath,
          attachment.storedPath,
          attachment.extractedTextPath,
          attachment.contextTokens,
          Number(attachment.truncated),
          attachment.createdAt
        );
      }

      // Visible fork history is an independent snapshot. IDs are remapped so later
      // edits and forks operate only on the new conversation.
      const generatedToolResults = new Map<string, string>();
      for (const sourceItem of sourceTimelineItems) {
        const copiedId = timelineItemIdMap.get(sourceItem.id);
        if (copiedId === undefined) {
          throw new Error("Forked timeline item identifier could not be mapped.");
        }
        if (sourceItem.kind === "message") {
          this.ctx.runEvents.insertTimelineItem({
            ...sourceItem,
            attachments: sourceItem.attachments.flatMap((attachment) => {
              const copiedAttachmentId = attachmentIdMap.get(attachment.id);
              return copiedAttachmentId === undefined
                ? []
                : [{
                    ...attachment,
                    id: copiedAttachmentId,
                    messageId: copiedId,
                  }];
            }),
            conversationId: conversation.id,
            id: copiedId,
            runId: forkedRunId(sourceItem.runId),
          });
          continue;
        }
        if (sourceItem.kind === "agent_message") {
          this.ctx.runEvents.insertTimelineItem({
            ...sourceItem,
            conversationId: conversation.id,
            id: copiedId,
            readAt: sourceItem.readAt ?? now,
            runId: forkedRunId(sourceItem.runId),
            status: "read",
            taskId: null,
          });
          continue;
        }
        const copiedRunId = forkedRunId(sourceItem.runId);
        if (copiedRunId === null) {
          throw new Error("Forked tool Run identifier could not be mapped.");
        }
        this.ctx.runEvents.insertTimelineItem({
          ...sourceItem,
          conversationId: conversation.id,
          id: copiedId,
          ...(sourceItem.kind === "tool" && sourceItem.controlPreview ? {
            controlPreview: { ...sourceItem.controlPreview, runId: copiedRunId, toolId: copiedId, browserId: undefined, ended: true },
          } : {}),
          ...(sourceItem.kind === "tool" && toolGeneratedImages(sourceItem).length > 0 ? { result: (() => {
            const result = imageGenerationResultSchema.parse(JSON.parse(sourceItem.result!));
            const content = JSON.stringify({ ...result, value: { ...result.value, images: result.value.images.map(image => ({ ...image, id: attachmentIdMap.get(image.id), conversationId: conversation.id, messageId: copiedId })) } });
            generatedToolResults.set(sourceItem.result!, content);
            return content;
          })() } : {}),
          ...(sourceItem.kind === "tool" && toolScreenshotImage(sourceItem) !== null ? {
            result: remapToolScreenshot(sourceItem, conversation.id, copiedId, attachmentIdMap),
          } : {}),
          runId: copiedRunId,
        });
      }

      const forkedMessageSequences = new Map<number, number>();
      const insertMessage = this.ctx.database.prepare(
         `INSERT INTO model_messages
            (id, conversation_id, run_id, role, content, tool_calls_json,
             tool_call_id, attachment_ids_json, provider_state_json, created_at)
          VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
      );
      for (const message of sourceMessages) {
        const result = insertMessage.run(
          randomUUID(),
          conversation.id,
          forkedRunId(asNullableString(message, "run_id")),
          asString(message, "role"),
          generatedToolResults.get(asString(message, "content")) ?? asString(message, "content"),
          asString(message, "tool_calls_json"),
          asNullableString(message, "tool_call_id"),
          JSON.stringify(
            parseJson<string[]>(
              asString(message, "attachment_ids_json"),
              "model message attachment identifiers"
            ).flatMap((attachmentId) => {
              const copiedId = attachmentIdMap.get(attachmentId);
              return copiedId === undefined ? [] : [copiedId];
            })
          ),
          asNullableString(message, "provider_state_json"),
          asString(message, "created_at")
        );
        const forkedSequence = Number(result.lastInsertRowid);
        if (!Number.isSafeInteger(forkedSequence) || forkedSequence <= 0) {
          throw new Error("Forked conversation message sequence is invalid.");
        }
        forkedMessageSequences.set(asNumber(message, "sequence"), forkedSequence);
      }

      if (
        sourceCheckpoint !== null
        && (
          throughModelMessageSequence === null
          || sourceCheckpoint.coveredThroughSequence <= throughModelMessageSequence
        )
      ) {
        const forkedCoveredThroughSequence = forkedMessageSequences.get(
          sourceCheckpoint.coveredThroughSequence
        );
        if (forkedCoveredThroughSequence === undefined) {
          throw new Error("Forked conversation checkpoint could not be mapped.");
        }
        this.ctx.saveContextCheckpoint(
          conversation.id,
          forkedCoveredThroughSequence,
          sourceCheckpoint.summary
        );
      }

      return conversation;
    });
  }

  private createSiblingForkTitle(source: ConversationSummary): string {
    const siblingRows = this.ctx.database
      .prepare(
        `SELECT title FROM conversations
         WHERE project_id IS ? AND parent_conversation_id IS NULL
           AND deletion_pending = 0`,
      )
      .all(source.projectId) as DatabaseRow[];
    const prefix = `${source.title} (`;
    let highestSuffix = 0;
    for (const row of siblingRows) {
      const title = asString(row, "title");
      if (!title.startsWith(prefix) || !title.endsWith(")")) continue;
      const suffix = title.slice(prefix.length, -1);
      if (!/^[1-9]\d*$/.test(suffix)) continue;
      highestSuffix = Math.max(highestSuffix, Number(suffix));
    }
    return `${source.title} (${highestSuffix + 1})`;
  }

  private resolveForkBoundary(
    sourceConversationId: string,
    throughMessageId: string,
  ): { modelMessageSequence: number; timelineSequence: number } {
    const timelineRow = this.ctx.database
      .prepare(
        `SELECT sequence, run_id, payload_json
         FROM conversation_timeline
         WHERE id = ? AND conversation_id = ? AND kind = 'message'`,
      )
      .get(throughMessageId, sourceConversationId) as DatabaseRow | undefined;
    if (timelineRow === undefined) {
      throw new Error("The fork message was not found in the source conversation.");
    }
    const targetMessage = conversationMessageItemSchema.parse(
      parseJson(asString(timelineRow, "payload_json"), "conversation message"),
    );
    if (targetMessage.role !== "assistant" || targetMessage.status !== "completed") {
      throw new Error("A conversation can only be forked from a completed assistant message.");
    }
    const runId = asNullableString(timelineRow, "run_id");
    if (runId === null) {
      throw new Error("The fork message is not associated with a model run.");
    }

    const assistantTimelineRows = this.ctx.database
      .prepare(
        `SELECT payload_json
         FROM conversation_timeline
         WHERE conversation_id = ? AND run_id = ? AND kind = 'message' AND sequence <= ?
         ORDER BY sequence ASC`,
      )
      .all(
        sourceConversationId,
        runId,
        asNumber(timelineRow, "sequence"),
      ) as DatabaseRow[];
    const targetAssistantIndex = assistantTimelineRows
      .map((row) => conversationMessageItemSchema.parse(
        parseJson(asString(row, "payload_json"), "conversation message"),
      ))
      .filter((message) => message.role === "assistant" && message.status === "completed")
      .findIndex((message) => message.id === throughMessageId);
    if (targetAssistantIndex < 0) {
      throw new Error("The fork message could not be mapped to its model context.");
    }

    const assistantModelRows = this.ctx.database
      .prepare(
        `SELECT sequence, content
         FROM model_messages
         WHERE conversation_id = ? AND run_id = ? AND role = 'assistant' AND content <> ''
         ORDER BY sequence ASC`,
      )
      .all(sourceConversationId, runId) as DatabaseRow[];
    const targetModelRow = assistantModelRows[targetAssistantIndex];
    if (
      targetModelRow === undefined
      || asString(targetModelRow, "content") !== targetMessage.content
    ) {
      throw new Error("The fork message could not be mapped to its model context.");
    }
    const targetModelSequence = asNumber(targetModelRow, "sequence");
    const laterRunMessage = this.ctx.database
      .prepare(
        `SELECT 1 AS present
         FROM model_messages
         WHERE conversation_id = ? AND run_id = ? AND sequence > ?
         LIMIT 1`,
      )
      .get(sourceConversationId, runId, targetModelSequence);
    if (laterRunMessage !== undefined) {
      throw new Error("A conversation can only be forked from the final assistant reply in a run.");
    }
    return {
      modelMessageSequence: targetModelSequence,
      timelineSequence: asNumber(timelineRow, "sequence"),
    };
  }

  public listConversationForks(sourceConversationId: string): ConversationSummary[] {
    this.ctx.assertConversationAvailable(sourceConversationId);
    const rows = this.ctx.database
      .prepare(
        `${teamWorkItemExecutionTreeCte}
         SELECT conversations.id, project_id, parent_conversation_id, workspace_root_path,
            selected_provider_id, selected_model_id, selected_reasoning_json, permission_mode, coordination_mode,
            thread_kind, agent_id, avatar_icon, team_id, title, created_at, conversations.updated_at,
            conversations.archived_at,
            conversations.has_unread_result, conversations.is_archived,
            conversations.is_pinned, conversations.pin_order,
           (SELECT id FROM runs
            WHERE conversation_id = conversations.id
              AND status IN ('queued', 'running')
            ORDER BY created_at DESC, rowid DESC LIMIT 1) AS active_run_id,
           (SELECT status FROM runs
            WHERE conversation_id = conversations.id
            ORDER BY created_at DESC, rowid DESC LIMIT 1) AS last_run_status
          ,(SELECT COUNT(*) FROM subagent_tasks
            WHERE parent_conversation_id = conversations.id
              AND (
                status IN ('queued', 'running')
                OR EXISTS (
                  SELECT 1 FROM runs AS active_subagent_runs
                  WHERE active_subagent_runs.conversation_id = subagent_tasks.child_conversation_id
                    AND active_subagent_runs.status IN ('queued', 'running')
                )
              )) AS active_subagent_count
           ,(SELECT status FROM subagent_tasks
             WHERE child_conversation_id = conversations.id LIMIT 1) AS subagent_task_status
           ,team_execution_tree_projection.work_item_id AS team_work_item_id
         FROM conversations
         LEFT JOIN team_execution_tree_projection
           ON team_execution_tree_projection.conversation_id = conversations.id
         WHERE parent_conversation_id = ? AND deletion_pending = 0
         ORDER BY conversations.created_at ASC`
      )
      .all(sourceConversationId) as DatabaseRow[];
    return rows.map((row) => {
      const conversation = toConversation(row);
      const room = this.ctx.collaboration?.coordinatorRoom(conversation.id);
      return {
        ...conversation,
        ...(room == null ? {} : { coordinationTeamInstanceId: room.teamInstanceId }),
      };
    });
  }

  public isConversationFork(conversationId: string): boolean {
    const row = this.ctx.database
      .prepare(
        `SELECT parent_conversation_id FROM conversations
         WHERE id = ? AND deletion_pending = 0`
      )
      .get(conversationId) as DatabaseRow | undefined;
    if (row === undefined) {
      throw new Error("Conversation was not found.");
    }
    return asNullableString(row, "parent_conversation_id") !== null
      && !this.ctx.isManagedTeamWorkItemConversation(conversationId);
  }
}
