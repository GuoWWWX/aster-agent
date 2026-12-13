import { randomUUID } from "node:crypto";
import { conversationMessageItemSchema, conversationPendingMessageSchema, conversationSearchInputSchema, conversationSearchResponseSchema, sendConversationMessageInputSchema, conversationTimelineItemSchema, type ConversationMessageItem, type ConversationPendingMessage, type ConversationSearchInput, type ConversationSearchResult, type SendConversationMessageInput } from "@agent/protocol";
import type { StoredPendingMessage, CancelledPendingMessageAttachmentCleanup, PreparedPendingMessage, PreparedPendingMessageConsumption } from "../conversation-storage-contracts.js";
import { type DatabaseRow, asString, asNullableString, asNumber, parseJson } from "../database-row.js";
import { likePattern, conversationSearchSnippet } from "../context-search.js";
import { toStoredPendingMessage, toPublicConversationAttachment } from "../conversation-row-mappers.js";
import type { AgentDatabaseContext } from "./context.js";

export class PendingMessagesStore {
  public constructor(
    private readonly ctx: AgentDatabaseContext,
  ) {}

  public enqueuePendingMessage(rawInput: SendConversationMessageInput): ConversationPendingMessage {
    const prepared = this.preparePendingMessage(rawInput);
    this.projectPreparedPendingMessage(prepared);
    return prepared.message;
  }

  public preparePendingMessage(rawInput: SendConversationMessageInput): PreparedPendingMessage {
    const input = sendConversationMessageInputSchema.parse(rawInput);
    this.ctx.assertConversationAvailable(input.conversationId);
    const deliveryMode = input.deliveryMode ?? "queue";
    const attachmentIds = input.attachmentIds ?? [];
    const attachments = this.ctx.listConversationAttachmentsByIds(
      input.conversationId,
      attachmentIds
    );
    if (attachments.some(
      (attachment) => attachment.messageId !== null || attachment.pendingMessageId !== null
    )) {
      throw new Error("Only unqueued draft attachments can be added to a pending message.");
    }

    const now = new Date().toISOString();
    const id = randomUUID();
    const storedInput = { ...input, deliveryMode };
    const message = conversationPendingMessageSchema.parse({
      attachmentIds,
      content: input.content,
      conversationId: input.conversationId,
      createdAt: now,
      deliveryMode,
      id,
      referencedConversationIds: input.referencedConversationIds ?? [],
      referencedProjectPaths: input.referencedProjectPaths ?? []
    });

    return { input: storedInput, message };
  }

  public projectPreparedPendingMessage(prepared: PreparedPendingMessage): void {
    const input = sendConversationMessageInputSchema.parse(prepared.input);
    const message = conversationPendingMessageSchema.parse(prepared.message);
    if (input.conversationId !== message.conversationId) {
      throw new Error("Prepared pending message belongs to another conversation.");
    }
    this.ctx.assertConversationAvailable(message.conversationId);
    const attachmentIds = message.attachmentIds;
    this.ctx.withProjectionTransaction(() => {
      this.ctx.database
        .prepare(
          `INSERT OR IGNORE INTO conversation_pending_messages
             (id, conversation_id, delivery_mode, status, payload_json, sort_order,
              created_at, updated_at, consumed_at)
           SELECT ?, ?, ?, 'pending', ?, COALESCE(MAX(sort_order), -1) + 1, ?, ?, NULL
           FROM conversation_pending_messages
           WHERE conversation_id = ? AND status = 'pending'`
        )
        .run(
          message.id,
          message.conversationId,
          message.deliveryMode,
          JSON.stringify(input),
          message.createdAt,
          message.createdAt,
          message.conversationId,
        );
      if (attachmentIds.length > 0) {
        const placeholders = attachmentIds.map(() => "?").join(", ");
        const result = this.ctx.database
          .prepare(
            `UPDATE conversation_attachments SET pending_message_id = ?
             WHERE conversation_id = ? AND message_id IS NULL
               AND (pending_message_id IS NULL OR pending_message_id = ?)
               AND id IN (${placeholders})`
          )
          .run(message.id, message.conversationId, message.id, ...attachmentIds);
        if (result.changes !== attachmentIds.length) {
          throw new Error("One or more conversation attachments are no longer available.");
        }
      }
      this.ctx.runEvents.touchConversation(message.conversationId, message.createdAt);
    });
  }

  public listPendingMessages(conversationId: string): ConversationPendingMessage[] {
    return this.listPendingMessageRecords(conversationId).map((record) => record.message);
  }

  public listPendingMessageRecords(
    conversationId: string,
    deliveryMode?: "queue" | "steer"
  ): StoredPendingMessage[] {
    this.ctx.assertConversationAvailable(conversationId);
    const rows = this.ctx.database
      .prepare(
        `SELECT id, conversation_id, delivery_mode, payload_json, created_at
         FROM conversation_pending_messages
         WHERE conversation_id = ? AND status = 'pending'
           AND (? IS NULL OR delivery_mode = ?)
         ORDER BY sort_order ASC, sequence ASC`
      )
      .all(conversationId, deliveryMode ?? null, deliveryMode ?? null) as DatabaseRow[];
    return rows.map(toStoredPendingMessage);
  }

  public getNextPendingMessageRecord(conversationId: string): StoredPendingMessage | null {
    this.ctx.assertConversationAvailable(conversationId);
    const row = this.ctx.database
      .prepare(
        `SELECT id, conversation_id, delivery_mode, payload_json, created_at
         FROM conversation_pending_messages
         WHERE conversation_id = ? AND status = 'pending'
         ORDER BY CASE delivery_mode WHEN 'steer' THEN 0 ELSE 1 END,
                  sort_order ASC, sequence ASC
         LIMIT 1`
      )
      .get(conversationId) as DatabaseRow | undefined;
    return row === undefined ? null : toStoredPendingMessage(row);
  }

  public listConversationIdsWithPendingMessages(): string[] {
    const rows = this.ctx.database
      .prepare(
        `SELECT DISTINCT pending.conversation_id
         FROM conversation_pending_messages AS pending
         WHERE pending.status = 'pending'
           AND NOT EXISTS (
             SELECT 1 FROM runs
             WHERE runs.conversation_id = pending.conversation_id
               AND runs.status IN ('queued', 'running')
           )
         ORDER BY pending.conversation_id ASC`
      )
      .all() as DatabaseRow[];
    return rows.map((row) => asString(row, "conversation_id"));
  }

  public promotePendingMessage(pendingMessageId: string): ConversationPendingMessage[] {
    const record = this.getPendingMessageRecord(pendingMessageId);
    const input = { ...record.input, deliveryMode: "steer" as const };
    const result = this.ctx.database
      .prepare(
        `UPDATE conversation_pending_messages
         SET delivery_mode = 'steer', payload_json = ?, updated_at = ?
         WHERE id = ? AND status = 'pending'`
      )
      .run(JSON.stringify(input), new Date().toISOString(), pendingMessageId);
    if (result.changes !== 1) throw new Error("Pending conversation message was not found.");
    return this.listPendingMessages(record.message.conversationId);
  }

  public returnPendingSteersToQueue(conversationId: string): void {
    this.ctx.database.prepare(
      `UPDATE conversation_pending_messages
       SET delivery_mode = 'queue', payload_json = json_set(payload_json, '$.deliveryMode', 'queue'), updated_at = ?
       WHERE conversation_id = ? AND status = 'pending' AND delivery_mode = 'steer'`,
    ).run(new Date().toISOString(), conversationId);
  }

  public updatePendingMessage(
    pendingMessageId: string,
    content: string
  ): ConversationPendingMessage[] {
    const record = this.getPendingMessageRecord(pendingMessageId);
    const input = sendConversationMessageInputSchema.parse({ ...record.input, content });
    const result = this.ctx.database
      .prepare(
        `UPDATE conversation_pending_messages SET payload_json = ?, updated_at = ?
         WHERE id = ? AND status = 'pending'`
      )
      .run(JSON.stringify(input), new Date().toISOString(), pendingMessageId);
    if (result.changes !== 1) throw new Error("Pending conversation message was not found.");
    return this.listPendingMessages(record.message.conversationId);
  }

  public reorderPendingMessages(
    conversationId: string,
    pendingMessageIds: readonly string[]
  ): ConversationPendingMessage[] {
    const current = this.listPendingMessages(conversationId).map((message) => message.id);
    if (
      current.length !== pendingMessageIds.length
      || current.some((id) => !pendingMessageIds.includes(id))
      || new Set(pendingMessageIds).size !== pendingMessageIds.length
    ) {
      throw new Error("Pending message reorder must include the complete queue.");
    }
    this.ctx.withProjectionTransaction(() => {
      const update = this.ctx.database.prepare(
        `UPDATE conversation_pending_messages SET sort_order = ?, updated_at = ?
         WHERE id = ? AND conversation_id = ? AND status = 'pending'`
      );
      const now = new Date().toISOString();
      pendingMessageIds.forEach((id, index) => update.run(index, now, id, conversationId));
    });
    return this.listPendingMessages(conversationId);
  }

  public deletePendingMessage(pendingMessageId: string): ConversationPendingMessage[] {
    const record = this.getPendingMessageRecord(pendingMessageId);
    const now = new Date().toISOString();
    this.ctx.withProjectionTransaction(() => {
      const result = this.ctx.database
        .prepare(
          `UPDATE conversation_pending_messages
           SET status = 'cancelled', consumed_at = ?, updated_at = ?
           WHERE id = ? AND status = 'pending'`
        )
        .run(now, now, pendingMessageId);
      if (result.changes !== 1) throw new Error("Pending conversation message was not found.");
      this.ctx.runEvents.touchConversation(record.message.conversationId, now);
    });
    return this.listPendingMessages(record.message.conversationId);
  }

  public searchConversations(input: ConversationSearchInput): ConversationSearchResult[] {
    const parsed = conversationSearchInputSchema.parse(input);
    const rows = this.ctx.database.prepare(
        `SELECT conversation_timeline.sequence, conversation_timeline.payload_json,
                conversations.title AS conversation_title,
                conversations.project_id,
                conversations.parent_conversation_id,
                conversations.thread_kind
         FROM conversation_timeline
         JOIN conversations ON conversations.id = conversation_timeline.conversation_id
         WHERE conversations.deletion_pending = 0
           AND conversations.is_archived = 0
           AND conversation_timeline.kind IN ('message', 'agent_message')
           AND json_extract(conversation_timeline.payload_json, '$.content') LIKE ? ESCAPE '\\'
           AND (? IS NULL OR conversation_timeline.conversation_id = ?)
           AND (? IS NULL OR conversation_timeline.sequence < ?)
         ORDER BY conversation_timeline.sequence DESC
         LIMIT ?`,
      ).all(
        likePattern(parsed.query),
        parsed.conversationId ?? null,
        parsed.conversationId ?? null,
        parsed.beforeSequence ?? null,
        parsed.beforeSequence ?? null,
        parsed.limit,
      ) as DatabaseRow[];

    return conversationSearchResponseSchema.parse(rows.flatMap((row) => {
      const item = conversationTimelineItemSchema.parse(
        parseJson(asString(row, "payload_json"), "conversation search timeline item"),
      );
      if (item.kind !== "message" && item.kind !== "agent_message") return [];
      return [{
        content: conversationSearchSnippet(item.content, parsed.query),
        conversationId: item.conversationId,
        conversationTitle: asString(row, "conversation_title"),
        createdAt: item.createdAt,
        itemId: item.id,
        parentConversationId: asNullableString(row, "parent_conversation_id"),
        projectId: asNullableString(row, "project_id"),
        role: item.kind === "agent_message" ? "agent" : item.role,
        sequence: asNumber(row, "sequence"),
        threadKind: asString(row, "thread_kind"),
      }];
    }));
  }

  public listCancelledPendingMessageAttachmentCleanups(
    pendingMessageId?: string,
  ): CancelledPendingMessageAttachmentCleanup[] {
    const rows = this.ctx.database
      .prepare(
        `SELECT id, conversation_id, payload_json
         FROM conversation_pending_messages
         WHERE status = 'cancelled'
           AND (? IS NULL OR id = ?)
         ORDER BY sequence ASC`,
      )
      .all(pendingMessageId ?? null, pendingMessageId ?? null) as DatabaseRow[];
    return rows.flatMap((row) => {
      const id = asString(row, "id");
      const conversationId = asString(row, "conversation_id");
      const input = sendConversationMessageInputSchema.parse(
        parseJson(asString(row, "payload_json"), "cancelled pending conversation message"),
      );
      const attachmentIds = [...new Set(input.attachmentIds ?? [])];
      if (attachmentIds.length === 0) return [];
      const contextAttachmentIds = new Set(
        this.ctx.listContextAttachmentIds(conversationId),
      );
      const attachments = this.ctx.attachmentMetadata
        .listCancelledPendingAttachments(conversationId, attachmentIds, id)
        .filter((attachment) => !contextAttachmentIds.has(attachment.id));
      return attachments.length === 0
        ? []
        : [{ attachments, conversationId, pendingMessageId: id }];
    });
  }

  public completeCancelledPendingMessageAttachmentCleanup(
    pendingMessageId: string,
    attachmentIds: readonly string[],
  ): void {
    if (attachmentIds.length === 0) return;
    const placeholders = attachmentIds.map(() => "?").join(", ");
    this.ctx.withProjectionTransaction(() => {
      const pending = this.ctx.database
        .prepare(
          `SELECT status FROM conversation_pending_messages
           WHERE id = ?`,
        )
        .get(pendingMessageId) as DatabaseRow | undefined;
      if (pending === undefined || asString(pending, "status") !== "cancelled") {
        throw new Error("Pending conversation message is not cancelled.");
      }
      this.ctx.database
        .prepare(
          `DELETE FROM conversation_attachments
           WHERE id IN (${placeholders})
             AND message_id IS NULL
             AND (pending_message_id = ? OR pending_message_id IS NULL)`,
        )
        .run(...attachmentIds, pendingMessageId);
    });
  }

  public consumePendingMessageIntoRun(
    pendingMessageId: string,
    runId: string,
    modelContent: string
  ): ConversationMessageItem {
    const prepared = this.preparePendingMessageConsumption(
      pendingMessageId,
      runId,
      modelContent,
    );
    this.projectPreparedPendingMessageConsumption(prepared);
    return prepared.userMessage;
  }

  public preparePendingMessageConsumption(
    pendingMessageId: string,
    runId: string,
    modelContent: string,
  ): PreparedPendingMessageConsumption {
    const record = this.getPendingMessageRecord(pendingMessageId);
    const conversation = this.ctx.getConversation(record.message.conversationId);
    if (conversation.activeRunId !== runId) {
      throw new Error("Pending message can only steer its active conversation run.");
    }
    const messageId = pendingMessageId;
    const attachments = this.ctx.listConversationAttachmentsByIds(
      record.message.conversationId,
      record.message.attachmentIds
    );
    if (attachments.some((attachment) => attachment.pendingMessageId !== pendingMessageId)) {
      throw new Error("A queued attachment is no longer reserved for this message.");
    }
    const message = conversationMessageItemSchema.parse({
      attachments: attachments.map((attachment) => ({
        ...toPublicConversationAttachment(attachment),
        messageId
      })),
      content: record.message.content,
      conversationId: record.message.conversationId,
      createdAt: new Date().toISOString(),
      id: messageId,
      kind: "message",
      modelId: null,
      role: "user",
      runId,
      status: "completed"
    });

    return { modelContent, pendingMessageId, userMessage: message };
  }

  public projectPreparedPendingMessageConsumption(
    prepared: PreparedPendingMessageConsumption,
    eventId?: string,
  ): void {
    this.ctx.withProjectionTransaction(() => {
      this.projectPreparedPendingMessageConsumptionInTransaction(prepared, eventId);
    });
  }

  private projectPreparedPendingMessageConsumptionInTransaction(
    prepared: PreparedPendingMessageConsumption,
    eventId?: string,
  ): void {
    const message = conversationMessageItemSchema.parse(prepared.userMessage);
    const record = this.getPendingMessageRecord(prepared.pendingMessageId);
    if (
      message.role !== "user"
      || message.conversationId !== record.message.conversationId
      || message.runId === null
    ) {
      throw new Error("Prepared pending message consumption is invalid.");
    }
    const conversation = this.ctx.getConversation(message.conversationId);
    if (conversation.activeRunId !== message.runId) {
      throw new Error("Pending message can only steer its active conversation run.");
    }
    this.consumePendingRecord(prepared.pendingMessageId);
    this.ctx.runEvents.insertTimelineItem(message);
    this.bindPendingAttachmentsToMessage(
      prepared.pendingMessageId,
      message.id,
      message.attachments.length,
    );
    if (eventId === undefined) {
      this.ctx.runEvents.insertModelMessage({
        attachmentIds: record.message.attachmentIds,
        content: prepared.modelContent,
        conversationId: message.conversationId,
        role: "user",
        runId: message.runId,
        toolCallId: null,
        toolCalls: []
      });
    } else {
      this.ctx.runEvents.insertThreadLogModelMessage({
        attachmentIds: record.message.attachmentIds,
        content: prepared.modelContent,
        conversationId: message.conversationId,
        createdAt: message.createdAt,
        eventId,
        role: "user",
        runId: message.runId,
        toolCallId: null,
        toolCalls: [],
      });
    }
    this.ctx.runEvents.touchConversation(message.conversationId, message.createdAt);
  }

  public getPendingMessageRecord(pendingMessageId: string): StoredPendingMessage {
    const row = this.ctx.database
      .prepare(
        `SELECT id, conversation_id, delivery_mode, payload_json, created_at
         FROM conversation_pending_messages
         WHERE id = ? AND status = 'pending'`
      )
      .get(pendingMessageId) as DatabaseRow | undefined;
    if (row === undefined) throw new Error("Pending conversation message was not found.");
    return toStoredPendingMessage(row);
  }

  public consumePendingRecord(pendingMessageId: string): void {
    const now = new Date().toISOString();
    const result = this.ctx.database
      .prepare(
        `UPDATE conversation_pending_messages
         SET status = 'consumed', consumed_at = ?, updated_at = ?
         WHERE id = ? AND status = 'pending'`
      )
      .run(now, now, pendingMessageId);
    if (result.changes !== 1) throw new Error("Pending conversation message was already consumed.");
  }

  public bindPendingAttachmentsToMessage(
    pendingMessageId: string,
    messageId: string,
    expectedCount: number
  ): void {
    if (expectedCount === 0) return;
    const result = this.ctx.database
      .prepare(
        `UPDATE conversation_attachments
         SET message_id = ?, pending_message_id = NULL
         WHERE pending_message_id = ? AND message_id IS NULL`
      )
      .run(messageId, pendingMessageId);
    if (result.changes !== expectedCount) {
      throw new Error("One or more queued attachments could not be sent.");
    }
  }
}
