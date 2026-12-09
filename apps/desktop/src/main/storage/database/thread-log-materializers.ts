import { RUN_STATUS_TRANSITIONS } from "../conversation-run-event-repository.js";
import { conversationAgentMessageItemSchema, conversationMessageItemSchema, conversationModelRetryItemSchema, conversationRunStatusSchema, type ConversationMessageItem } from "@agent/protocol";
import { type StoredPendingMessage, type ThreadLogProjectionEvent, threadLogPendingMessagesSchema, runExecutionSnapshotSchema } from "../conversation-storage-contracts.js";
import { agentMessageModelContent } from "../agent-message-content.js";
import { type DatabaseRow, asString, parseJson } from "../database-row.js";
import { readProjectionString, readProjectionIsoDate, readProjectionTimelineMessage, readProjectionTool, readProjectionToolCalls, readProjectionProviderState, threadLogUserMessage, threadLogTerminalAssistant } from "../thread-log-projection-readers.js";
import { terminalReceiptSummary, serializeRunExecutionSnapshot, type AgentDatabaseContext } from "./context.js";
import { prepareThreadLogStatement } from "./thread-log-statement-cache.js";

export class ThreadLogMaterializers {
  public constructor(
    private readonly ctx: AgentDatabaseContext,
  ) {}

  private prepare(sql: string) { return prepareThreadLogStatement(this.ctx.database, sql); }

  public materializeThreadLogQueuedRun(
    conversationId: string,
    event: ThreadLogProjectionEvent,
  ): void {
    const payload = event.payload;
    const runId = readProjectionString(payload, "runId");
    const modelId = readProjectionString(payload, "modelId");
    const message = threadLogUserMessage(payload, conversationId, event.createdAt);
    if (runId === null || modelId === null || message === null || message.runId !== runId) {
      throw new Error("ThreadLog queued Run event is invalid.");
    }
    const executionSnapshot = runExecutionSnapshotSchema.safeParse(payload.executionSnapshot);
    const runCreatedAt = readProjectionIsoDate(payload, "createdAt") ?? event.createdAt;
    this.prepare(
        `INSERT OR IGNORE INTO runs
           (id, conversation_id, model_id, status, error, created_at, updated_at,
            execution_snapshot_json)
         VALUES (?, ?, ?, 'queued', NULL, ?, ?, ?)`,
      )
      .run(
        runId,
        conversationId,
        modelId,
        runCreatedAt,
        runCreatedAt,
        executionSnapshot.success ? serializeRunExecutionSnapshot(executionSnapshot.data) : null,
      );
    this.ctx.runEvents.insertThreadLogTimeline(message);
    const pendingMessageId = readProjectionString(payload, "pendingMessageId");
    if (pendingMessageId === null) {
      this.bindThreadLogMessageAttachments(message);
    } else {
      this.consumeThreadLogPendingRecord(pendingMessageId, event.createdAt);
      this.bindThreadLogPendingAttachmentsToMessage(pendingMessageId, message.id);
    }
    this.ctx.runEvents.insertThreadLogModelMessage({
      attachmentIds: message.attachments.map((attachment) => attachment.id),
      content: readProjectionString(payload, "modelContent") ?? message.content,
      conversationId,
      createdAt: message.createdAt,
      eventId: event.eventId,
      role: "user",
      runId,
      toolCallId: null,
      toolCalls: [],
    });
    const title = readProjectionString(payload, "title");
    if (title === null) {
      this.ctx.runEvents.touchConversation(conversationId, message.createdAt);
      return;
    }
    this.prepare(
        "UPDATE conversations SET title = ?, updated_at = ?, has_unread_result = 0 WHERE id = ?",
      )
      .run(title, message.createdAt, conversationId);
  }

  public materializeThreadLogReplacedRun(
    conversationId: string,
    event: ThreadLogProjectionEvent,
  ): void {
    const payload = event.payload;
    const previousRunId = readProjectionString(payload, "previousRunId");
    const runId = readProjectionString(payload, "runId");
    const modelId = readProjectionString(payload, "modelId");
    const message = threadLogUserMessage(payload, conversationId, event.createdAt);
    if (
      previousRunId === null
      || runId === null
      || modelId === null
      || message === null
      || message.runId !== runId
    ) {
      throw new Error("ThreadLog replaced Run event is invalid.");
    }
    const executionSnapshot = runExecutionSnapshotSchema.safeParse(payload.executionSnapshot);
    const runCreatedAt = readProjectionIsoDate(payload, "createdAt") ?? event.createdAt;
    this.prepare("DELETE FROM conversation_timeline WHERE conversation_id = ? AND run_id = ?")
      .run(conversationId, previousRunId);
    this.prepare("DELETE FROM model_messages WHERE conversation_id = ? AND run_id = ?")
      .run(conversationId, previousRunId);
    this.prepare("DELETE FROM conversation_context_checkpoints WHERE conversation_id = ?")
      .run(conversationId);
    this.prepare(
        `INSERT OR IGNORE INTO runs
           (id, conversation_id, model_id, status, error, created_at, updated_at,
            execution_snapshot_json)
         VALUES (?, ?, ?, 'queued', NULL, ?, ?, ?)`,
      )
      .run(
        runId,
        conversationId,
        modelId,
        runCreatedAt,
        runCreatedAt,
        executionSnapshot.success ? serializeRunExecutionSnapshot(executionSnapshot.data) : null,
    );
    this.ctx.runEvents.insertThreadLogTimeline(message);
    this.bindThreadLogMessageAttachments(message);
    this.ctx.runEvents.insertThreadLogModelMessage({
      attachmentIds: message.attachments.map((attachment) => attachment.id),
      content: readProjectionString(payload, "modelContent") ?? message.content,
      conversationId,
      createdAt: message.createdAt,
      eventId: event.eventId,
      role: "user",
      runId,
      toolCallId: null,
      toolCalls: [],
    });
    const title = readProjectionString(payload, "title");
    if (title === null) {
      this.ctx.runEvents.touchConversation(conversationId, message.createdAt);
      return;
    }
    this.prepare(
        "UPDATE conversations SET title = ?, updated_at = ?, has_unread_result = 0 WHERE id = ?",
      )
      .run(title, message.createdAt, conversationId);
  }

  public materializeThreadLogContextCheckpoint(
    conversationId: string,
    event: ThreadLogProjectionEvent,
  ): void {
    const contextSequence = event.payload.coveredThroughContextSequence;
    const coveredThroughSequence = typeof contextSequence === "number"
      ? this.ctx.resolveContextCheckpointSequence(conversationId, contextSequence)
      : event.payload.coveredThroughSequence;
    const summary = readProjectionString(event.payload, "summary");
    if (
      typeof coveredThroughSequence !== "number"
      || !Number.isSafeInteger(coveredThroughSequence)
      || coveredThroughSequence <= 0
      || summary === null
    ) {
      throw new Error("ThreadLog write-ahead checkpoint is invalid.");
    }
    this.ctx.projectPreparedContextCheckpoint({
      conversationId,
      coveredThroughSequence,
      createdAt: readProjectionIsoDate(event.payload, "createdAt") ?? event.createdAt,
      summary,
      updatedAt: readProjectionIsoDate(event.payload, "updatedAt") ?? event.createdAt,
    });
  }

  public materializeThreadLogPendingMessages(
    conversationId: string,
    event: ThreadLogProjectionEvent,
  ): void {
    const snapshot = threadLogPendingMessagesSchema.safeParse({
      pendingMessages: event.payload.pendingMessages,
    });
    if (!snapshot.success) {
      throw new Error("ThreadLog write-ahead pending message snapshot is invalid.");
    }
    this.replaceThreadLogPendingMessages(
      conversationId,
      snapshot.data.pendingMessages,
      true,
    );
  }

  public materializeThreadLogPendingMessageCancellation(
    conversationId: string,
    event: ThreadLogProjectionEvent,
  ): void {
    const pendingMessageId = readProjectionString(event.payload, "pendingMessageId");
    if (pendingMessageId === null) {
      throw new Error("ThreadLog pending message cancellation is invalid.");
    }
    const row = this.prepare(
        "SELECT status FROM conversation_pending_messages WHERE id = ? AND conversation_id = ?",
      )
      .get(pendingMessageId, conversationId) as DatabaseRow | undefined;
    if (row === undefined) {
      throw new Error("ThreadLog pending message cancellation has no pending message.");
    }
    const currentStatus = asString(row, "status");
    if (currentStatus === "pending") {
      this.prepare(
          `UPDATE conversation_pending_messages
           SET status = 'cancelled', consumed_at = ?, updated_at = ?
           WHERE id = ? AND status = 'pending'`,
        )
        .run(event.createdAt, event.createdAt, pendingMessageId);
    } else if (currentStatus !== "cancelled") {
      throw new Error("ThreadLog pending message cancellation state is invalid.");
    }
    this.ctx.runEvents.touchConversation(conversationId, event.createdAt);
  }

  public materializeThreadLogPendingMessageConsumption(
    conversationId: string,
    event: ThreadLogProjectionEvent,
  ): void {
    const pendingMessageId = readProjectionString(event.payload, "pendingMessageId");
    const message = threadLogUserMessage(event.payload, conversationId, event.createdAt);
    const modelContent = readProjectionString(event.payload, "modelContent");
    if (pendingMessageId === null || message === null || modelContent === null
      || message.runId === null
      || message.runId !== readProjectionString(event.payload, "runId")
      || this.ctx.getRunConversationId(message.runId) !== conversationId) {
      throw new Error("ThreadLog write-ahead pending message consumption is invalid.");
    }
    const pending = this.prepare(
      "SELECT conversation_id FROM conversation_pending_messages WHERE id = ?",
    ).get(pendingMessageId) as DatabaseRow | undefined;
    if (pending !== undefined && asString(pending, "conversation_id") !== conversationId) {
      throw new Error("ThreadLog pending message belongs to another Conversation.");
    }
    // This event is a committed historical fact, not a new live Steer request.
    // Startup/LRU hydration can retain the Run's terminal state while rebuilding
    // its messages; replay must neither require an active Run nor reactivate it.
    this.consumeThreadLogPendingRecord(pendingMessageId, message.createdAt);
    this.ctx.runEvents.insertThreadLogTimeline(message);
    this.bindThreadLogPendingAttachmentsToMessage(pendingMessageId, message.id);
    this.ctx.runEvents.insertThreadLogModelMessage({
      attachmentIds: message.attachments.map((attachment) => attachment.id),
      content: modelContent,
      conversationId,
      createdAt: message.createdAt,
      eventId: event.eventId,
      role: "user",
      runId: message.runId,
      toolCallId: null,
      toolCalls: [],
    });
    this.ctx.runEvents.touchConversation(conversationId, message.createdAt);
  }

  public materializeThreadLogModelRetry(
    conversationId: string,
    event: ThreadLogProjectionEvent,
  ): void {
    const parsed = conversationModelRetryItemSchema.safeParse(event.payload.retry);
    if (!parsed.success || parsed.data.conversationId !== conversationId) {
      throw new Error("ThreadLog model retry update is invalid.");
    }
    this.ctx.runEvents.upsertModelRetryInTransaction(parsed.data);
    this.ctx.runEvents.touchConversation(conversationId, parsed.data.updatedAt);
  }

  public materializeThreadLogRuntimeActivity(
    conversationId: string,
    event: ThreadLogProjectionEvent,
  ): void {
    const tool = readProjectionTool(event.payload, "tool");
    if (tool === null || tool.conversationId !== conversationId) {
      throw new Error("ThreadLog runtime activity update is invalid.");
    }
    this.ctx.runEvents.insertThreadLogTimeline(tool);
    this.prepare(
        `UPDATE conversation_timeline SET payload_json = ?, created_at = ?
         WHERE id = ? AND conversation_id = ? AND kind = 'tool'`,
      )
      .run(JSON.stringify(tool), tool.createdAt, tool.id, conversationId);
    this.ctx.runEvents.touchConversation(conversationId, event.createdAt);
  }

  public materializeThreadLogToolStarted(
    conversationId: string,
    event: ThreadLogProjectionEvent,
  ): void {
    const tool = readProjectionTool(event.payload, "tool");
    if (tool === null || tool.conversationId !== conversationId) {
      throw new Error("ThreadLog write-ahead Tool start is invalid.");
    }
    this.ctx.runEvents.insertThreadLogTimeline(tool);
  }

  public materializeThreadLogToolResult(
    conversationId: string,
    event: ThreadLogProjectionEvent,
  ): void {
    const tool = readProjectionTool(event.payload, "tool");
    const content = readProjectionString(event.payload, "content");
    const toolCallId = readProjectionString(event.payload, "toolCallId");
    if (
      tool === null
      || tool.conversationId !== conversationId
      || content === null
      || toolCallId === null
    ) {
      throw new Error("ThreadLog write-ahead Tool result is invalid.");
    }
    this.ctx.runEvents.insertThreadLogTimeline(tool);
    this.prepare("UPDATE conversation_timeline SET payload_json = ?, created_at = ? WHERE id = ? AND kind = 'tool'")
      .run(JSON.stringify(tool), tool.createdAt, tool.id);
    this.ctx.runEvents.insertThreadLogModelMessage({
      attachmentIds: [],
      content,
      conversationId,
      createdAt: tool.createdAt,
      eventId: event.eventId,
      role: "tool",
      runId: tool.runId,
      toolCallId,
      toolCalls: [],
    });
    this.ctx.runEvents.touchConversation(conversationId, tool.createdAt);
  }

  public materializeThreadLogAssistantMessage(
    conversationId: string,
    event: ThreadLogProjectionEvent,
  ): void {
    const payload = event.payload;
    const content = readProjectionString(payload, "content");
    const runId = readProjectionString(payload, "runId");
    if (content === null || runId === null) {
      if (payload.writeAhead === true) {
        throw new Error("ThreadLog write-ahead Assistant message is invalid.");
      }
      return;
    }
    const storedTimelineMessage = readProjectionTimelineMessage(payload, "timelineMessage");
    const messageId = readProjectionString(payload, "messageId");
    const modelId = readProjectionString(payload, "modelId");
    const reasoningContent = readProjectionString(payload, "reasoningContent");
    const timelineMessage = storedTimelineMessage
      ?? (content.length === 0 && reasoningContent === null
        ? null
        : messageId !== null && modelId !== null
          ? conversationMessageItemSchema.parse({
              content,
              conversationId,
              createdAt: event.createdAt,
              id: messageId,
              kind: "message",
              modelId,
              ...(reasoningContent === null ? {} : { reasoningContent }),
              role: "assistant",
              runId,
              status: "completed",
            })
          : null);
    if (
      payload.writeAhead === true
      && (content.length > 0 || reasoningContent !== null)
      && timelineMessage === null
    ) {
      throw new Error("ThreadLog write-ahead Assistant timeline message is invalid.");
    }
    const providerState = readProjectionProviderState(payload);
    this.ctx.runEvents.insertThreadLogModelMessage({
      attachmentIds: [],
      content,
      conversationId,
      createdAt: timelineMessage?.createdAt ?? event.createdAt,
      eventId: event.eventId,
      ...(providerState === undefined ? {} : { providerState }),
      role: "assistant",
      runId,
      toolCallId: null,
      toolCalls: readProjectionToolCalls(payload),
    });
    if (timelineMessage !== null) {
      this.ctx.runEvents.insertThreadLogTimeline(timelineMessage);
      this.ctx.runEvents.touchConversation(conversationId, timelineMessage.createdAt);
    }
  }

  public materializeThreadLogStartedRun(
    conversationId: string,
    event: ThreadLogProjectionEvent,
  ): void {
    const runId = readProjectionString(event.payload, "runId");
    if (runId === null) throw new Error("ThreadLog started Run event is invalid.");
    const row = this.prepare("SELECT conversation_id, status FROM runs WHERE id = ?")
      .get(runId) as DatabaseRow | undefined;
    if (row === undefined || asString(row, "conversation_id") !== conversationId) {
      throw new Error("ThreadLog started Run does not belong to the conversation.");
    }
    const currentStatus = conversationRunStatusSchema.parse(asString(row, "status"));
    if (currentStatus === "running") return;
    if (currentStatus === "completed" || currentStatus === "failed" || currentStatus === "cancelled") {
      // Recovery may have already replayed this Run's later terminal event
      // before the projector advances its independent event-index cursor.
      return;
    }
    if (currentStatus !== "queued") {
      throw new Error("ThreadLog started Run state transition is invalid.");
    }
    this.prepare("UPDATE runs SET status = 'running', updated_at = ? WHERE id = ? AND status = 'queued'")
      .run(event.createdAt, runId);
  }

  public materializeThreadLogTerminalRun(
    conversationId: string,
    event: ThreadLogProjectionEvent,
  ): void {
    const payload = event.payload;
    const runId = readProjectionString(payload, "runId");
    const status = conversationRunStatusSchema.safeParse(payload.status);
    if (
      runId === null
      || !status.success
      || status.data === "queued"
      || status.data === "running"
    ) {
      throw new Error("ThreadLog terminal Run event is invalid.");
    }
    const row = this.prepare("SELECT conversation_id, status FROM runs WHERE id = ?")
      .get(runId) as DatabaseRow | undefined;
    if (row === undefined || asString(row, "conversation_id") !== conversationId) {
      throw new Error("ThreadLog terminal Run does not belong to the conversation.");
    }
    this.ctx.writeTerminalResult(runId, terminalReceiptSummary(readProjectionString(payload, "result")));
    const currentStatus = conversationRunStatusSchema.parse(asString(row, "status"));
    if (currentStatus !== status.data) {
      if (!RUN_STATUS_TRANSITIONS[currentStatus].includes(status.data)) {
        throw new Error("ThreadLog terminal Run state transition is invalid.");
      }
      this.prepare("UPDATE runs SET status = ?, error = ?, updated_at = ? WHERE id = ? AND status = ?")
        .run(status.data, readProjectionString(payload, "error"), event.createdAt, runId, currentStatus);
    }

    const assistant = threadLogTerminalAssistant(payload);
    if (assistant !== null) {
      const timelineMessage = assistant.kind === "turn" || assistant.kind === "cancelled"
        ? assistant.content.length === 0 && (assistant.reasoningContent?.length ?? 0) === 0
          ? null
          : conversationMessageItemSchema.parse({
              content: assistant.content,
              conversationId,
              createdAt: event.createdAt,
              id: assistant.messageId,
               kind: "message",
               modelId: assistant.modelId,
               ...(assistant.reasoningContent === undefined
                 ? {}
                 : { reasoningContent: assistant.reasoningContent }),
               role: "assistant",
              runId,
              status: assistant.kind === "turn" ? "completed" : "cancelled",
            })
        : conversationMessageItemSchema.parse({
            content: assistant.content,
            conversationId,
            createdAt: event.createdAt,
            id: assistant.messageId,
            kind: "message",
            modelId: assistant.modelId,
            role: "assistant",
            runId,
            status: "failed",
          });
      if (assistant.kind !== "failure") {
        this.ctx.runEvents.insertThreadLogModelMessage({
          attachmentIds: [],
          content: assistant.content,
          conversationId,
          createdAt: event.createdAt,
          eventId: event.eventId,
          ...(assistant.providerState === undefined ? {} : { providerState: assistant.providerState }),
          role: "assistant",
          runId,
          toolCallId: null,
          toolCalls: [],
        });
      }
      if (timelineMessage !== null) this.ctx.runEvents.insertThreadLogTimeline(timelineMessage);
    }
    this.prepare("UPDATE conversations SET has_unread_result = ?, updated_at = ? WHERE id = ?")
      .run(Number(status.data === "completed" || status.data === "failed"), event.createdAt, conversationId);
  }

  private bindThreadLogMessageAttachments(message: ConversationMessageItem): void {
    const attachmentIds = message.attachments.map((attachment) => attachment.id);
    if (attachmentIds.length === 0) return;
    const placeholders = attachmentIds.map(() => "?").join(", ");
    this.prepare(
        `UPDATE conversation_attachments SET message_id = ?
         WHERE conversation_id = ? AND message_id IS NULL
           AND pending_message_id IS NULL AND id IN (${placeholders})`,
      )
      .run(message.id, message.conversationId, ...attachmentIds);
  }

  private consumeThreadLogPendingRecord(pendingMessageId: string, consumedAt: string): void {
    this.prepare(
        `UPDATE conversation_pending_messages
         SET status = 'consumed', consumed_at = ?, updated_at = ?
         WHERE id = ? AND status = 'pending'`,
      )
      .run(consumedAt, consumedAt, pendingMessageId);
  }

  private bindThreadLogPendingAttachmentsToMessage(
    pendingMessageId: string,
    messageId: string,
  ): void {
    this.prepare(
        `UPDATE conversation_attachments SET message_id = ?, pending_message_id = NULL
         WHERE pending_message_id = ? AND message_id IS NULL`,
      )
      .run(messageId, pendingMessageId);
  }

  public runExists(runId: string): boolean {
    return this.prepare("SELECT 1 AS present FROM runs WHERE id = ? LIMIT 1")
      .get(runId) !== undefined;
  }

  public markThreadLogAgentMessageRead(
    conversationId: string,
    messageId: string,
    readAt: string,
    consumedByRunId?: string,
  ): void {
    const row = this.prepare(
        `SELECT payload_json FROM conversation_agent_messages
         WHERE id = ? AND target_conversation_id = ?`,
      )
      .get(messageId, conversationId) as DatabaseRow | undefined;
    if (row === undefined) {
      throw new Error("ThreadLog Agent message read event has no matching message.");
    }
    const current = conversationAgentMessageItemSchema.parse(
      parseJson(asString(row, "payload_json"), "Agent message"),
    );
    if (current.status === "read") return;
    const read = conversationAgentMessageItemSchema.parse({
      ...current,
      ...(consumedByRunId === undefined ? {} : { consumedByRunId }),
      readAt,
      status: "read",
    });
    this.prepare(
        `UPDATE conversation_agent_messages
         SET status = 'read', payload_json = ?, read_at = ? WHERE id = ?`,
      )
      .run(JSON.stringify(read), readAt, messageId);
    this.prepare(
        "UPDATE conversation_timeline SET payload_json = ? WHERE id = ? AND kind = 'agent_message'",
      )
      .run(JSON.stringify(read), messageId);
    if (current.deliveryMode === "queue") this.ctx.runEvents.insertModelMessage({
      attachmentIds: [], content: agentMessageModelContent(read),
      conversationId, role: "user", runId: consumedByRunId ?? null,
      toolCallId: null, toolCalls: [],
    });
  }

  public replaceThreadLogPendingMessages(
    conversationId: string,
    pendingMessages: readonly StoredPendingMessage[],
    requireAttachmentBindings = false,
  ): void {
    if (pendingMessages.some((record) =>
      record.message.conversationId !== conversationId
      || record.input.conversationId !== conversationId
      || (record.input.deliveryMode ?? "queue") !== record.message.deliveryMode,
    )) {
      throw new Error("ThreadLog pending message snapshot belongs to another Conversation.");
    }
    this.prepare(
        "DELETE FROM conversation_pending_messages WHERE conversation_id = ? AND status = 'pending'",
      )
      .run(conversationId);
    this.prepare(
        `UPDATE conversation_attachments SET pending_message_id = NULL
         WHERE conversation_id = ? AND message_id IS NULL AND pending_message_id IS NOT NULL`,
      )
      .run(conversationId);
    const insert = this.prepare(
      `INSERT INTO conversation_pending_messages
         (id, conversation_id, delivery_mode, status, payload_json, sort_order,
          created_at, updated_at, consumed_at)
       VALUES (?, ?, ?, 'pending', ?, ?, ?, ?, NULL)`,
    );
    for (const [index, record] of pendingMessages.entries()) {
      if (!requireAttachmentBindings) {
        const retained = this.prepare(
          "SELECT status FROM conversation_pending_messages WHERE id = ? AND conversation_id = ?",
        ).get(record.message.id, conversationId) as DatabaseRow | undefined;
        // LRU eviction keeps consumption/cancellation facts. An older queue
        // snapshot must not recreate these rows or resurrect their attachments.
        if (retained !== undefined && asString(retained, "status") !== "pending") continue;
      }
      insert.run(
        record.message.id,
        conversationId,
        record.message.deliveryMode,
        JSON.stringify({ ...record.input, deliveryMode: record.message.deliveryMode }),
        index,
        record.message.createdAt,
        record.message.createdAt,
      );
      const attachmentIds = record.message.attachmentIds;
      if (attachmentIds.length === 0) continue;
      const placeholders = attachmentIds.map(() => "?").join(", ");
      const result = this.prepare(
          `UPDATE conversation_attachments SET pending_message_id = ?
           WHERE conversation_id = ? AND message_id IS NULL
             AND pending_message_id IS NULL AND id IN (${placeholders})`,
        )
        .run(record.message.id, conversationId, ...attachmentIds);
      if (requireAttachmentBindings && result.changes !== attachmentIds.length) {
        throw new Error("ThreadLog pending message attachment binding is incomplete.");
      }
    }
  }
}
