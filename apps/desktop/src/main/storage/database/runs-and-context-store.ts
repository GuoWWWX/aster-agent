import { prepareAssistantTurn, prepareAssistantFailure } from "../conversation-run-event-repository.js";
import { randomUUID } from "node:crypto";
import { conversationMessageItemSchema, conversationModelRetryItemSchema, conversationToolItemSchema, type ConversationMessageItem, type ConversationModelRetryItem, type ConversationToolItem } from "@agent/protocol";
import type { ModelProviderState, ModelToolCall } from "@agent/core";
import type { StoredModelMessage, StoredConversationAttachment, StoredContextMessage, ConversationContextCheckpoint, ConversationTurnSummary, RunCreation, PreparedRunWithUserMessage, PreparedLatestUserMessageReplacement, CompleteRunInput, CompletedRun, RunExecutionSnapshot, LatestUserMessageReplacementSource, ReplaceLatestUserMessageInput, UserTimelineRecord, UserModelMessageRecord, AgentMessageRunCreation } from "../conversation-storage-contracts.js";
import { type DatabaseRow, asString, asNumber, parseJson, parseStoredStringArray } from "../database-row.js";
import { toPublicConversationAttachment } from "../conversation-row-mappers.js";
import { terminalReceiptSummary, serializeRunExecutionSnapshot, createTitleFromMessage, type AgentDatabaseContext } from "./context.js";

export class RunsAndContextStore {
  public constructor(
    private readonly ctx: AgentDatabaseContext,
  ) {}

  public createRunFromPendingMessage(
    pendingMessageId: string,
    modelId: string,
    modelContent: string,
    executionSnapshot?: RunExecutionSnapshot,
  ): RunCreation {
    const prepared = this.prepareRunFromPendingMessage(
      pendingMessageId,
      modelId,
      modelContent,
      executionSnapshot,
    );
    this.projectPreparedRunWithUserMessage(prepared);
    return {
      conversation: this.ctx.getConversation(prepared.conversationId),
      runId: prepared.runId,
      userMessage: prepared.userMessage,
    };
  }

  public prepareRunFromPendingMessage(
    pendingMessageId: string,
    modelId: string,
    modelContent: string,
    executionSnapshot?: RunExecutionSnapshot,
  ): PreparedRunWithUserMessage {
    const record = this.ctx.getPendingMessageRecord(pendingMessageId);
    const conversation = this.ctx.getConversation(record.message.conversationId);
    this.ctx.assertNoActiveRun(record.message.conversationId);
    const runId = randomUUID();
    const messageId = pendingMessageId;
    const now = new Date().toISOString();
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
      createdAt: now,
      id: messageId,
      kind: "message",
      modelId: null,
      role: "user",
      runId,
      status: "completed"
    });
    const userMessageCount = this.countUserMessages(record.message.conversationId);
    const nextTitle = userMessageCount === 0 && !this.ctx.hasStableTeamParticipantTitle(conversation) && /^新会话(?: \d+)?$/u.test(conversation.title)
      ? createTitleFromMessage(
          record.message.content || attachments[0]?.name || "新会话"
        )
      : conversation.title;

    return {
      attachmentIds: [...record.message.attachmentIds],
      conversationId: record.message.conversationId,
      executionSnapshot,
      modelContent,
      modelId,
      nextTitle,
      pendingMessageId,
      runCreatedAt: now,
      runId,
      userMessage: message,
    };
  }

  public createRunForAgentMessage(
    conversationId: string,
    modelId: string,
    executionSnapshot?: RunExecutionSnapshot,
  ): AgentMessageRunCreation {
    this.ctx.assertConversationAvailable(conversationId);
    this.ctx.assertNoActiveRun(conversationId);
    const now = new Date().toISOString();
    const runId = randomUUID();

    this.ctx.withProjectionTransaction(() => {
      this.ctx.database
        .prepare(
          `INSERT INTO runs
             (id, conversation_id, model_id, status, error, created_at, updated_at,
              execution_snapshot_json)
           VALUES (?, ?, ?, 'queued', NULL, ?, ?, ?)`
        )
        .run(
          runId,
          conversationId,
          modelId,
          now,
          now,
          serializeRunExecutionSnapshot(executionSnapshot),
        );
      this.ctx.database
        .prepare(
          "UPDATE conversations SET updated_at = ?, has_unread_result = 0 WHERE id = ?"
        )
        .run(now, conversationId);
    });

    return {
      conversation: this.ctx.getConversation(conversationId),
      runId,
    };
  }

  public createRunWithUserMessage(
    conversationId: string,
    content: string,
    modelId: string,
    attachmentIds: readonly string[] = [],
    modelContent = content,
    executionSnapshot?: RunExecutionSnapshot,
    titleOverride?: string,
  ): RunCreation {
    const prepared = this.prepareRunWithUserMessage(
      conversationId,
      content,
      modelId,
      attachmentIds,
      modelContent,
      executionSnapshot,
      titleOverride,
    );
    this.projectPreparedRunWithUserMessage(prepared);
    return {
      conversation: this.ctx.getConversation(prepared.conversationId),
      runId: prepared.runId,
      userMessage: prepared.userMessage,
    };
  }

  public prepareRunWithUserMessage(
    conversationId: string,
    content: string,
    modelId: string,
    attachmentIds: readonly string[] = [],
    modelContent = content,
    executionSnapshot?: RunExecutionSnapshot,
    titleOverride?: string,
  ): PreparedRunWithUserMessage {
    const conversation = this.ctx.getConversation(conversationId);
    this.ctx.assertNoActiveRun(conversationId);
    const now = new Date().toISOString();
    const runId = randomUUID();
    const attachments = this.ctx.listConversationAttachmentsByIds(conversationId, attachmentIds);
    if (attachments.some(
      (attachment) => attachment.messageId !== null || attachment.pendingMessageId !== null
    )) {
      throw new Error("Only draft attachments can be sent.");
    }
    const messageId = randomUUID();
    const message = conversationMessageItemSchema.parse({
      attachments: attachments.map((attachment) => ({
        contextTokens: attachment.contextTokens,
        conversationId: attachment.conversationId,
        createdAt: attachment.createdAt,
        id: attachment.id,
        kind: attachment.kind,
        messageId,
        mimeType: attachment.mimeType,
        name: attachment.name,
        projectPath: attachment.projectPath,
        sizeBytes: attachment.sizeBytes,
        source: attachment.source,
        truncated: attachment.truncated
      })),
      content,
      conversationId,
      createdAt: now,
      id: messageId,
      kind: "message",
      modelId: null,
      role: "user",
      runId,
      status: "completed"
    });
    const userMessageCount = this.countUserMessages(conversationId);
    const nextTitle = this.ctx.hasStableTeamParticipantTitle(conversation)
      ? conversation.title
      : titleOverride ?? (userMessageCount === 0 && /^新会话(?: \d+)?$/u.test(conversation.title)
          ? createTitleFromMessage(content || attachments[0]?.name || "新会话")
          : conversation.title);

    return {
      attachmentIds: [...attachmentIds],
      conversationId,
      executionSnapshot,
      modelContent,
      modelId,
      nextTitle,
      pendingMessageId: null,
      runCreatedAt: now,
      runId,
      userMessage: message,
    };
  }

  public projectPreparedRunWithUserMessage(
    prepared: PreparedRunWithUserMessage,
  ): void {
    this.ctx.assertConversationAvailable(prepared.conversationId);
    this.ctx.assertNoActiveRun(prepared.conversationId);
    this.ctx.withProjectionTransaction(() => {
      this.ctx.database
        .prepare(
          `INSERT INTO runs
             (id, conversation_id, model_id, status, error, created_at, updated_at,
              execution_snapshot_json)
           VALUES (?, ?, ?, 'queued', NULL, ?, ?, ?)`
        )
        .run(
          prepared.runId,
          prepared.conversationId,
          prepared.modelId,
          prepared.runCreatedAt,
          prepared.runCreatedAt,
          serializeRunExecutionSnapshot(prepared.executionSnapshot),
        );
      if (prepared.pendingMessageId !== null) {
        const pending = this.ctx.getPendingMessageRecord(prepared.pendingMessageId);
        if (
          pending.message.conversationId !== prepared.conversationId
          || pending.message.content !== prepared.userMessage.content
        ) {
          throw new Error("Queued conversation message changed before its Run was created.");
        }
        this.ctx.consumePendingRecord(prepared.pendingMessageId);
      }
      this.ctx.runEvents.insertTimelineItem(prepared.userMessage);
      if (prepared.pendingMessageId !== null) {
        this.ctx.bindPendingAttachmentsToMessage(
          prepared.pendingMessageId,
          prepared.userMessage.id,
          prepared.attachmentIds.length,
        );
      } else if (prepared.attachmentIds.length > 0) {
        const placeholders = prepared.attachmentIds.map(() => "?").join(", ");
        const result = this.ctx.database
          .prepare(
            `UPDATE conversation_attachments SET message_id = ?
             WHERE conversation_id = ? AND message_id IS NULL
               AND pending_message_id IS NULL AND id IN (${placeholders})`
          )
          .run(
            prepared.userMessage.id,
            prepared.conversationId,
            ...prepared.attachmentIds,
          );
        if (result.changes !== prepared.attachmentIds.length) {
          throw new Error("One or more conversation attachments are no longer drafts.");
        }
      }
      this.ctx.runEvents.insertModelMessage({
        attachmentIds: prepared.attachmentIds,
        content: prepared.modelContent,
        conversationId: prepared.conversationId,
        role: "user",
        runId: prepared.runId,
        toolCallId: null,
        toolCalls: []
      });
      this.ctx.database
        .prepare(
          "UPDATE conversations SET title = ?, updated_at = ?, has_unread_result = 0 WHERE id = ?"
        )
        .run(
          prepared.nextTitle,
          prepared.runCreatedAt,
          prepared.conversationId,
        );
    });
  }

  public getLatestUserMessageReplacementSource(
    conversationId: string,
    messageId: string,
  ): LatestUserMessageReplacementSource {
    this.ctx.assertConversationAvailable(conversationId);
    const timelineRecord = this.getLatestUserTimelineRecord(conversationId);
    if (timelineRecord === null || timelineRecord.message.id !== messageId) {
      throw new Error("Only the latest sent user message can be edited.");
    }
    const runId = timelineRecord.message.runId;
    if (runId === null) throw new Error("The selected user message is not associated with a run.");
    const modelRecord = this.getLatestUserModelMessageRecord(conversationId, runId);
    if (modelRecord === null) {
      throw new Error("The selected user message is missing from the model context.");
    }
    const timelineAttachmentIds = timelineRecord.message.attachments.map(
      (attachment) => attachment.id,
    );
    if (
      timelineAttachmentIds.length !== modelRecord.attachmentIds.length
      || timelineAttachmentIds.some((id, index) => id !== modelRecord.attachmentIds[index])
    ) {
      throw new Error("The selected user message attachments are inconsistent.");
    }
    return {
      message: timelineRecord.message,
      modelContent: modelRecord.content,
    };
  }

  public prepareLatestUserMessageReplacement(
    input: ReplaceLatestUserMessageInput,
  ): PreparedLatestUserMessageReplacement {
    const conversation = this.ctx.getConversation(input.conversationId);
    this.ctx.assertNoActiveRun(input.conversationId);
    const source = this.getLatestUserMessageReplacementSource(
      input.conversationId,
      input.messageId,
    );
    const previousRunId = source.message.runId;
    if (previousRunId === null) {
      throw new Error("The selected user message is not associated with a run.");
    }
    const attachments = this.listLatestUserMessageReplacementAttachments(
      input.conversationId,
      source.message.id,
      input.attachmentIds,
    );
    const runId = randomUUID();
    const now = new Date().toISOString();
    const userMessage = conversationMessageItemSchema.parse({
      ...source.message,
      attachments: attachments.map((attachment) => ({
        ...toPublicConversationAttachment(attachment),
        messageId: source.message.id,
      })),
      content: input.content,
      createdAt: now,
      runId,
    });
    const nextTitle = this.countUserMessages(input.conversationId) === 1
      && !this.ctx.hasStableTeamParticipantTitle(conversation)
      ? createTitleFromMessage(
          input.content || userMessage.attachments[0]?.name || "新会话",
        )
      : conversation.title;
    return {
      conversationId: input.conversationId,
      executionSnapshot: input.executionSnapshot,
      modelContent: input.modelContent,
      modelId: input.modelId,
      nextTitle,
      previousRunId,
      runCreatedAt: now,
      runId,
      userMessage,
    };
  }

  public replaceLatestUserMessage(input: ReplaceLatestUserMessageInput): RunCreation {
    const now = new Date().toISOString();
    const runId = randomUUID();
    let replacement: ConversationMessageItem | null = null;

    this.ctx.withProjectionTransaction(() => {
      const conversation = this.ctx.getConversation(input.conversationId);
      this.ctx.assertNoActiveRun(input.conversationId);
      const timelineRecord = this.getLatestUserTimelineRecord(input.conversationId);
      if (timelineRecord === null || timelineRecord.message.id !== input.messageId) {
        throw new Error("Only the latest sent user message can be edited.");
      }
      const oldRunId = timelineRecord.message.runId;
      if (oldRunId === null) {
        throw new Error("The selected user message is not associated with a run.");
      }
      const modelRecord = this.getLatestUserModelMessageRecord(input.conversationId, oldRunId);
      if (modelRecord === null) {
        throw new Error("The selected user message is missing from the model context.");
      }
      const attachments = this.listLatestUserMessageReplacementAttachments(
        input.conversationId,
        timelineRecord.message.id,
        input.attachmentIds,
      );
      const message = conversationMessageItemSchema.parse({
        ...timelineRecord.message,
        attachments: attachments.map((attachment) => ({
          ...toPublicConversationAttachment(attachment),
          messageId: timelineRecord.message.id,
        })),
        content: input.content,
        createdAt: now,
        runId,
      });

      this.ctx.database.prepare(
        `DELETE FROM conversation_timeline
         WHERE conversation_id = ? AND run_id = ? AND sequence > ?`,
      ).run(input.conversationId, oldRunId, timelineRecord.sequence);
      this.ctx.database.prepare(
        `DELETE FROM model_messages
         WHERE conversation_id = ? AND run_id = ? AND sequence > ?`,
      ).run(input.conversationId, oldRunId, modelRecord.sequence);
      const timelineUpdate = this.ctx.database.prepare(
        `UPDATE conversation_timeline
         SET run_id = ?, payload_json = ?, created_at = ?
         WHERE id = ? AND conversation_id = ? AND run_id = ?`,
      ).run(
        runId,
        JSON.stringify(message),
        now,
        input.messageId,
        input.conversationId,
        oldRunId,
      );
      if (timelineUpdate.changes !== 1) {
        throw new Error("The latest user timeline message could not be replaced.");
      }
      const modelUpdate = this.ctx.database.prepare(
        `UPDATE model_messages
         SET run_id = ?, content = ?, attachment_ids_json = ?, created_at = ?
         WHERE id = ? AND conversation_id = ? AND run_id = ?`,
      ).run(
        runId,
        input.modelContent,
        JSON.stringify(input.attachmentIds),
        now,
        modelRecord.id,
        input.conversationId,
        oldRunId,
      );
      if (modelUpdate.changes !== 1) {
        throw new Error("The latest user model message could not be replaced.");
      }
      const draftAttachmentIds = attachments
        .filter((attachment) => attachment.messageId === null)
        .map((attachment) => attachment.id);
      if (draftAttachmentIds.length > 0) {
        const placeholders = draftAttachmentIds.map(() => "?").join(", ");
        const attachmentUpdate = this.ctx.database.prepare(
          `UPDATE conversation_attachments SET message_id = ?
           WHERE conversation_id = ? AND message_id IS NULL
             AND pending_message_id IS NULL AND id IN (${placeholders})`,
        ).run(input.messageId, input.conversationId, ...draftAttachmentIds);
        if (attachmentUpdate.changes !== draftAttachmentIds.length) {
          throw new Error("One or more replacement attachments are no longer drafts.");
        }
      }
      this.ctx.database.prepare(
        `DELETE FROM conversation_context_checkpoints
         WHERE conversation_id = ? AND covered_through_sequence >= ?`,
      ).run(input.conversationId, modelRecord.sequence);
      this.ctx.database.prepare(
        `INSERT INTO runs
           (id, conversation_id, model_id, status, error, created_at, updated_at,
            execution_snapshot_json)
         VALUES (?, ?, ?, 'queued', NULL, ?, ?, ?)`,
      ).run(
        runId,
        input.conversationId,
        input.modelId,
        now,
        now,
        serializeRunExecutionSnapshot(input.executionSnapshot),
      );
      const nextTitle = this.countUserMessages(input.conversationId) === 1
        && !this.ctx.hasStableTeamParticipantTitle(conversation)
        ? createTitleFromMessage(
            input.content || message.attachments[0]?.name || "新会话",
          )
        : conversation.title;
      this.ctx.database.prepare(
        `UPDATE conversations
         SET title = ?, updated_at = ?, has_unread_result = 0
         WHERE id = ?`,
      ).run(nextTitle, now, input.conversationId);
      replacement = message;
    });

    if (replacement === null) throw new Error("The latest user message could not be replaced.");
    return {
      conversation: this.ctx.getConversation(input.conversationId),
      runId,
      userMessage: replacement,
    };
  }

  public markRunRunning(runId: string): void {
    this.ctx.updateRun(runId, "running", null);
  }

  public finishRun(
    runId: string,
    status: "completed" | "failed" | "cancelled",
    error: string | null
  ): void {
    this.ctx.updateRun(runId, status, error);
  }

  public completeRun(input: CompleteRunInput): CompletedRun {
    if (input.assistant?.kind === "failure" && input.status !== "failed") {
      throw new Error("A failed Assistant message requires a failed Run.");
    }
    if (input.assistant?.kind === "turn" && input.status !== "completed") {
      throw new Error("A final Assistant turn requires a completed Run.");
    }
    if (input.assistant?.kind === "cancelled" && input.status !== "cancelled") {
      throw new Error("A partial Assistant message requires a cancelled Run.");
    }

    return this.ctx.withProjectionTransaction(() => {
      const runConversationId = this.ctx.runEvents.updateRunInTransaction(
        input.runId,
        input.status,
        input.error,
      );
      if (runConversationId !== input.conversationId) {
        throw new Error("The Run does not belong to the conversation.");
      }
      this.ctx.writeTerminalResult(input.runId, terminalReceiptSummary(input.result));

      const assistantMessage = this.ctx.runEvents.appendTerminalAssistant(input);

      const subagentTask = this.ctx.completeSubagentTaskByRunInTransaction({
        error: input.error,
        result: input.result,
        status: input.status,
        targetRunId: input.runId,
      });
      const subagentResultMessage = subagentTask === null
        ? null
        : this.ctx.deliverSubagentTaskResultInTransaction(subagentTask.id);
      return { assistantMessage, subagentResultMessage, subagentTask };
    });
  }

  public appendAssistantTurn(input: {
    content: string;
    conversationId: string;
    messageId: string;
    modelId: string;
    providerState?: ModelProviderState;
    reasoningContent?: string;
    runId: string;
    toolCalls: ModelToolCall[];
  }): ConversationMessageItem | null {
    const prepared = prepareAssistantTurn(input);
    this.ctx.withProjectionTransaction(() => this.ctx.runEvents.appendAssistantTurn(prepared));
    return prepared.message;
  }

  public appendAssistantFailure(input: {
    content: string;
    conversationId: string;
    messageId: string;
    modelId: string;
    runId: string;
  }): ConversationMessageItem {
    const prepared = prepareAssistantFailure(input);
    this.ctx.withProjectionTransaction(() => this.ctx.runEvents.appendAssistantFailure(prepared));
    return prepared.message;
  }

  public appendToolStarted(tool: ConversationToolItem): void {
    this.ctx.runEvents.appendToolStarted(tool);
  }

  public upsertModelRetry(retry: ConversationModelRetryItem): void {
    const validated = conversationModelRetryItemSchema.parse(retry);
    this.ctx.assertConversationAvailable(validated.conversationId);
    this.ctx.withProjectionTransaction(() => {
      this.ctx.runEvents.upsertModelRetryInTransaction(validated);
      this.ctx.runEvents.touchConversation(validated.conversationId, validated.updatedAt);
    });
  }

  public updateTool(tool: ConversationToolItem): void {
    this.ctx.runEvents.updateTool(tool);
  }

  public upsertRuntimeActivity(tool: ConversationToolItem): void {
    const validated = conversationToolItemSchema.parse(tool);
    this.ctx.assertConversationAvailable(validated.conversationId);
    this.ctx.withProjectionTransaction(() => this.ctx.runEvents.upsertRuntimeActivity(validated));
  }

  public expirePendingToolApprovalsForRun(runId: string): ConversationToolItem[] {
    return this.ctx.withProjectionTransaction(() => this.ctx.runEvents.expirePendingToolApprovalsForRunInTransaction(runId));
  }

  public completeTool(input: {
    providerCallId: string;
    result: string;
    tool: ConversationToolItem;
  }): void {
    const tool = conversationToolItemSchema.parse(input.tool);
    this.ctx.withProjectionTransaction(() => this.ctx.runEvents.completeTool(input, tool));
  }

  public listModelMessages(conversationId: string): StoredModelMessage[] {
    return this.listContextMessages(conversationId).map((message) => ({
      attachmentIds: message.attachmentIds,
      content: message.content,
      ...(message.providerState === undefined ? {} : { providerState: message.providerState }),
      role: message.role,
      toolCallId: message.toolCallId,
      toolCalls: message.toolCalls
    }));
  }

  public listContextMessages(conversationId: string): StoredContextMessage[] {
    return this.ctx.history.listContextMessages(conversationId);
  }

  public listAssistantProviderStates(conversationId: string): ModelProviderState[] {
    this.ctx.assertConversationAvailable(conversationId);
    return this.ctx.history.listAssistantProviderStates(conversationId);
  }

  public listContextAttachmentIds(conversationId: string): string[] {
    this.ctx.assertConversationAvailable(conversationId);
    return this.ctx.history.listContextAttachmentIds(conversationId);
  }

  public getLatestConversationRequestContent(conversationId: string): string | null {
    this.ctx.assertConversationAvailable(conversationId);
    return this.ctx.history.getLatestConversationRequestContent(conversationId);
  }

  public listRecentConversationRequestContents(conversationId: string, limit = 6): string[] {
    this.ctx.assertConversationAvailable(conversationId);
    return this.ctx.history.listRecentConversationRequestContents(conversationId, limit);
  }

  public getLatestCompletedAssistantContent(conversationId: string): string | null {
    this.ctx.assertConversationAvailable(conversationId);
    return this.ctx.history.getLatestCompletedAssistantContent(conversationId);
  }

  public listContextMessagesPage(input: {
    afterSequence?: number;
    beforeSequence?: number;
    conversationId: string;
    limit: number;
  }): StoredContextMessage[] {
    this.ctx.assertConversationAvailable(input.conversationId);
    return this.ctx.history.listContextMessagesPage(input);
  }

  public countContextMessages(input: {
    afterSequence?: number;
    beforeSequence?: number;
    conversationId: string;
  }): number {
    this.ctx.assertConversationAvailable(input.conversationId);
    return this.ctx.history.countContextMessages(input);
  }

  public getLatestContextUserMessage(conversationId: string): StoredContextMessage | null {
    return this.ctx.history.getLatestContextUserMessage(conversationId);
  }

  public resolveContextCheckpointSequence(
    conversationId: string,
    contextSequence: number,
  ): number {
    this.ctx.assertConversationAvailable(conversationId);
    return this.ctx.history.resolveContextCheckpointSequence(conversationId, contextSequence);
  }

  public searchContextMessages(input: {
    beforeSequence?: number;
    conversationId: string;
    excludeSequences?: readonly number[];
    limit?: number;
    query: string;
  }): StoredContextMessage[] {
    this.ctx.assertConversationAvailable(input.conversationId);
    return this.ctx.history.searchContextMessages(input);
  }

  public getContextCheckpoint(conversationId: string): ConversationContextCheckpoint | null {
    return this.ctx.contextSummaries.getContextCheckpoint(conversationId);
  }

  public saveContextCheckpoint(
    conversationId: string,
    coveredThroughSequence: number,
    summary: string
  ): ConversationContextCheckpoint {
    return this.projectPreparedContextCheckpoint(
      this.prepareContextCheckpoint(conversationId, coveredThroughSequence, summary),
    );
  }

  public prepareContextCheckpoint(
    conversationId: string,
    coveredThroughSequence: number,
    summary: string,
  ): ConversationContextCheckpoint {
    this.ctx.assertConversationAvailable(conversationId);
    return this.ctx.contextSummaries.prepareContextCheckpoint(conversationId, coveredThroughSequence, summary);
  }

  public projectPreparedContextCheckpoint(
    checkpoint: ConversationContextCheckpoint,
  ): ConversationContextCheckpoint {
    this.ctx.assertConversationAvailable(checkpoint.conversationId);
    return this.ctx.contextSummaries.projectPreparedContextCheckpoint(checkpoint);
  }

  public listContextMessagesForRun(runId: string, conversationId?: string): StoredContextMessage[] {
    if (conversationId !== undefined && this.ctx.getRunConversationId(runId) !== conversationId) return [];
    return this.ctx.history.listContextMessagesForRun(runId);
  }

  public getLatestConversationTurnSummary(
    conversationId: string,
    coveredThroughSequence: number,
  ): ConversationTurnSummary | null {
    this.ctx.assertConversationAvailable(conversationId);
    return this.ctx.contextSummaries.getLatestConversationTurnSummary(conversationId, coveredThroughSequence);
  }

  public getConversationTurnSummary(runId: string): ConversationTurnSummary | null {
    return this.ctx.contextSummaries.getConversationTurnSummary(runId);
  }

  public saveConversationTurnSummary(input: {
    conversationId: string;
    coveredThroughSequence: number;
    runId: string;
    summary: string;
  }): ConversationTurnSummary {
    this.ctx.assertConversationAvailable(input.conversationId);
    return this.ctx.contextSummaries.saveConversationTurnSummary(input);
  }

  private getLatestUserTimelineRecord(conversationId: string): UserTimelineRecord | null {
    const rows = this.ctx.database.prepare(
      `SELECT sequence, payload_json FROM conversation_timeline
       WHERE conversation_id = ? AND kind = 'message'
       ORDER BY sequence DESC`,
    ).all(conversationId) as DatabaseRow[];
    for (const row of rows) {
      const message = conversationMessageItemSchema.parse(
        parseJson(asString(row, "payload_json"), "conversation message"),
      );
      if (message.role === "user") {
        return { message, sequence: asNumber(row, "sequence") };
      }
    }
    return null;
  }

  private getLatestUserModelMessageRecord(
    conversationId: string,
    runId: string,
  ): UserModelMessageRecord | null {
    const row = this.ctx.database.prepare(
      `SELECT id, sequence, content, attachment_ids_json FROM model_messages
       WHERE conversation_id = ? AND run_id = ? AND role = 'user'
       ORDER BY sequence DESC LIMIT 1`,
    ).get(conversationId, runId) as DatabaseRow | undefined;
    if (row === undefined) return null;
    return {
      attachmentIds: parseStoredStringArray(
        asString(row, "attachment_ids_json"),
        "model message attachment identifiers",
      ),
      content: asString(row, "content"),
      id: asString(row, "id"),
      sequence: asNumber(row, "sequence"),
    };
  }

  private listLatestUserMessageReplacementAttachments(
    conversationId: string,
    messageId: string,
    attachmentIds: readonly string[],
  ): StoredConversationAttachment[] {
    const attachments = this.ctx.listConversationAttachmentsByIds(conversationId, attachmentIds);
    if (attachments.some((attachment) => (
      attachment.pendingMessageId !== null
      || (attachment.messageId !== null && attachment.messageId !== messageId)
    ))) {
      throw new Error("A replacement can only use its original attachments or current drafts.");
    }
    return attachments;
  }

  public countUserMessages(conversationId: string): number {
    const row = this.ctx.database
      .prepare(
        `SELECT COUNT(*) AS count FROM model_messages
         WHERE conversation_id = ? AND role = 'user'`
      )
      .get(conversationId) as DatabaseRow;
    return Number(row.count);
  }
}
