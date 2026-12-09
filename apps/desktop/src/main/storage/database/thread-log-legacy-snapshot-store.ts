import { conversationAgentMessageItemSchema, conversationRunStatusSchema } from "@agent/protocol";
import { conversationPropertiesChangedPayloadSchema, conversationMutablePropertiesSchema } from "../conversation-properties-event.js";
import { type ThreadLogProjectionEvent, type ThreadLogLegacySnapshot, type ThreadLogLegacyRun, threadLogStartupStateSchema } from "../conversation-storage-contracts.js";
import { type DatabaseRow, asString, asNullableString, asNumber, parseJson } from "../database-row.js";
import type { AgentDatabaseContext } from "./context.js";
import type { ThreadLogProjectionStore } from "./thread-log-projection-store.js";
import type { ThreadLogMaterializers } from "./thread-log-materializers.js";

export class ThreadLogLegacySnapshotStore {
  public constructor(
    private readonly ctx: AgentDatabaseContext,
    private readonly projection: ThreadLogProjectionStore,
    private readonly materializers: ThreadLogMaterializers,
  ) {}

  public exportThreadLogLegacySnapshot(conversationId: string, includeHistory = true): ThreadLogLegacySnapshot {
    const attachmentIds = (this.ctx.database.prepare(
      `SELECT id FROM conversation_attachments
       WHERE conversation_id = ? ORDER BY created_at ASC, rowid ASC`,
    ).all(conversationId) as DatabaseRow[]).map((row) => asString(row, "id"));
    const agentMessages = (this.ctx.database.prepare(
      `SELECT payload_json, work_item_id FROM conversation_agent_messages
       WHERE target_conversation_id = ? ORDER BY created_at ASC, rowid ASC`,
    ).all(conversationId) as DatabaseRow[]).map((row) => ({
      message: conversationAgentMessageItemSchema.parse(
        parseJson(asString(row, "payload_json"), "Agent message"),
      ),
      workItemId: asNullableString(row, "work_item_id"),
    }));
    const turnSummaries = includeHistory ? (this.ctx.database.prepare(
      `SELECT conversation_id, run_id, covered_through_sequence, summary, created_at
       FROM conversation_turn_summaries
       WHERE conversation_id = ? ORDER BY covered_through_sequence ASC`,
    ).all(conversationId) as DatabaseRow[]).map((row) => ({
      conversationId: asString(row, "conversation_id"),
      coveredThroughSequence: asNumber(row, "covered_through_sequence"),
      createdAt: asString(row, "created_at"),
      runId: asString(row, "run_id"),
      summary: asString(row, "summary"),
    })) : [];
    return {
      agent: this.ctx.getConversationAgentBinding(conversationId),
      agentMessages,
      attachmentRefs: this.ctx.listThreadLogAttachmentReferences(conversationId, attachmentIds),
      checkpoint: includeHistory ? this.ctx.getContextCheckpoint(conversationId) : null,
      conversation: this.ctx.getConversation(conversationId),
      modelMessages: includeHistory ? this.ctx.listContextMessages(conversationId) : [],
      pendingMessages: this.ctx.listPendingMessageRecords(conversationId),
      runs: this.listThreadLogLegacyRuns(conversationId),
      subagentTasks: this.ctx.listSubagentTasks(conversationId),
      taskList: this.ctx.getTaskList(conversationId),
      timeline: includeHistory ? this.ctx.listTimeline(conversationId) : [],
      turnSummaries,
    };
  }

  public exportThreadLogStartupState(conversationId: string): Record<string, unknown> | null {
    if (this.ctx.getConversation(conversationId).activeRunId !== null) return null;
    const snapshot = this.exportThreadLogLegacySnapshot(conversationId, false);
    // Queued inputs and active children require the ordinary recovery path.
    if (snapshot.pendingMessages.length > 0 || snapshot.subagentTasks.some((task) => task.status === "queued" || task.status === "running")) return null;
    return threadLogStartupStateSchema.parse({ ...snapshot, format: 2,
      userQuestions: this.ctx.userQuestions.list(conversationId).filter((question) => question.displayConversationId === conversationId),
      deliveredQuestionIds: this.ctx.userQuestions.deliveredQuestionIds(conversationId),
      terminalResults: snapshot.runs.filter((run) => this.ctx.terminalResults.has(run.id))
        .map((run) => ({ runId: run.id, result: this.ctx.terminalResults.get(run.id) ?? null })),
      executionPaused: this.ctx.isConversationExecutionPaused(conversationId), sortOrder: this.ctx.getConversationSortOrder(conversationId) });
  }

  public restoreThreadLogStartupState(conversationId: string, event: ThreadLogProjectionEvent): void {
    const state = threadLogStartupStateSchema.parse(event.payload);
    if (event.type !== "state_checkpoint" || state.conversation.id !== conversationId
      || state.conversation.activeRunId !== null || state.runs.some((run) => run.status === "queued" || run.status === "running")
      || state.agentMessages.some((record) => record.message.conversationId !== conversationId)
      || state.subagentTasks.some((task) => task.parentConversationId !== conversationId)) {
      throw new Error("ThreadLog startup checkpoint is not a valid inactive conversation state.");
    }
    this.restoreThreadLogLegacySnapshot(conversationId, state);
    for (const question of state.userQuestions) this.ctx.userQuestions.apply(conversationId, { type: "user_question_updated", payload: { question } });
    for (const questionAnswerId of state.deliveredQuestionIds) this.ctx.userQuestions.apply(conversationId, { type: "run_queued", payload: { questionAnswerId } });
    for (const result of state.terminalResults) {
      if (this.ctx.getRunConversationId(result.runId) !== conversationId) throw new Error("Terminal result belongs to another conversation.");
      this.ctx.writeTerminalResult(result.runId, result.result);
    }
    this.ctx.setConversationExecutionPaused(conversationId, state.executionPaused);
    this.projection.restoreConversationPropertySnapshot(conversationId, conversationPropertiesChangedPayloadSchema.parse({
      agent: state.agent, changed: ["title"], properties: conversationMutablePropertiesSchema.strip().parse({ ...state.conversation, sortOrder: state.sortOrder }),
    }));
    this.ctx.database.prepare("UPDATE conversations SET has_unread_result = ? WHERE id = ?")
      .run(Number(state.conversation.hasUnreadResult), conversationId);
    this.ctx.projectionCursors.set(conversationId, {
      conversationId, lastSequence: event.sequence, lastEventId: event.eventId,
      sourceSizeBytes: null, sourceModifiedAtMs: null, updatedAt: event.createdAt,
    });
  }

  public canRestoreThreadLogStartupState(conversationId: string, event: ThreadLogProjectionEvent): boolean {
    const result = threadLogStartupStateSchema.safeParse(event.payload);
    if (!result.success || event.type !== "state_checkpoint") return false;
    const state = result.data;
    return state.conversation.id === conversationId && state.conversation.activeRunId === null
      && state.runs.every((run) => run.status !== "queued" && run.status !== "running")
      && state.agentMessages.every((record) => record.message.conversationId === conversationId)
      && state.subagentTasks.every((task) => task.parentConversationId === conversationId)
      && state.userQuestions.every((question) => question.displayConversationId === conversationId)
      && state.attachmentRefs.every((attachment) => attachment.conversationId === conversationId);
  }

  public restoreThreadLogLegacySnapshot(
    conversationId: string,
    snapshot: Omit<ThreadLogLegacySnapshot, "agent" | "attachmentRefs" | "conversation">,
  ): void {
    this.ctx.getConversation(conversationId);
    if (
      this.ctx.listContextMessages(conversationId).length > 0
      || this.ctx.listTimeline(conversationId).length > 0
    ) {
      return;
    }
    this.ctx.withTransaction(() => {
      for (const run of snapshot.runs) {
        this.ctx.database
          .prepare(
            `INSERT OR IGNORE INTO runs
               (id, conversation_id, model_id, status, error, created_at, updated_at,
                execution_snapshot_json)
             VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
          )
          .run(
            run.id,
            conversationId,
            run.modelId,
            run.status,
            run.error,
            run.createdAt,
            run.updatedAt,
            run.executionSnapshotJson,
          );
      }
      for (const message of snapshot.modelMessages) {
        this.ctx.runEvents.insertModelMessage({
          attachmentIds: message.attachmentIds,
          content: message.content,
          conversationId,
          ...(message.providerState === undefined ? {} : { providerState: message.providerState }),
          role: message.role,
          runId: message.runId,
          toolCallId: message.toolCallId,
          toolCalls: message.toolCalls,
        });
      }
      for (const item of snapshot.timeline) this.ctx.runEvents.insertTimelineItem(item);
      this.materializers.replaceThreadLogPendingMessages(conversationId, snapshot.pendingMessages, true);
      this.ctx.writeTaskListProjection(conversationId, snapshot.taskList);
      for (const task of snapshot.subagentTasks) {
        this.ctx.database.prepare(
          `INSERT INTO subagent_tasks
             (id, parent_conversation_id, child_conversation_id, source_run_id,
              target_run_id, title, task, status, result, error, result_message_id,
              created_at, updated_at, completed_at)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
           ON CONFLICT(id) DO UPDATE SET
             target_run_id = excluded.target_run_id,
             status = excluded.status,
             result = excluded.result,
             error = excluded.error,
             result_message_id = excluded.result_message_id,
             updated_at = excluded.updated_at,
             completed_at = excluded.completed_at`
        ).run(
          task.id,
          task.parentConversationId,
          task.childConversationId,
          task.sourceRunId,
          task.targetRunId,
          task.title,
          task.task,
          task.status,
          task.result,
          task.error,
          task.resultMessageId,
          task.createdAt,
          task.updatedAt,
          task.completedAt,
        );
      }
      for (const record of snapshot.agentMessages) {
        const message = record.message;
        this.ctx.database.prepare(
          `INSERT OR IGNORE INTO conversation_agent_messages
             (id, sender_conversation_id, target_conversation_id, status,
              payload_json, created_at, read_at, work_item_id)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?)`
        ).run(
          message.id,
          message.senderConversationId,
          message.conversationId,
          message.status,
          JSON.stringify(message),
          message.createdAt,
          message.readAt,
          record.workItemId,
        );
      }
      for (const summary of snapshot.turnSummaries) {
        this.ctx.database.prepare(
          `INSERT INTO conversation_turn_summaries
             (run_id, conversation_id, covered_through_sequence, summary, created_at)
           VALUES (?, ?, ?, ?, ?)
           ON CONFLICT(run_id) DO UPDATE SET
             covered_through_sequence = excluded.covered_through_sequence,
             summary = excluded.summary`
        ).run(
          summary.runId,
          summary.conversationId,
          summary.coveredThroughSequence,
          summary.summary,
          summary.createdAt,
        );
      }
      if (snapshot.checkpoint !== null) {
        const originalIndex = snapshot.modelMessages.findIndex(
          (message) => message.sequence === snapshot.checkpoint?.coveredThroughSequence,
        );
        const restoredMessage = this.ctx.listContextMessages(conversationId)[originalIndex];
        if (restoredMessage !== undefined) {
          this.ctx.saveContextCheckpoint(
            conversationId,
            restoredMessage.sequence,
            snapshot.checkpoint.summary,
          );
        }
      }
    });
  }

  private listThreadLogLegacyRuns(conversationId: string): ThreadLogLegacyRun[] {
    const rows = this.ctx.database
      .prepare(
        `SELECT id, model_id, status, error, created_at, updated_at, execution_snapshot_json
         FROM runs WHERE conversation_id = ? ORDER BY created_at ASC, rowid ASC`,
      )
      .all(conversationId) as DatabaseRow[];
    return rows.map((row) => ({
      createdAt: asString(row, "created_at"),
      error: asNullableString(row, "error"),
      executionSnapshotJson: asNullableString(row, "execution_snapshot_json"),
      id: asString(row, "id"),
      modelId: asString(row, "model_id"),
      status: conversationRunStatusSchema.parse(asString(row, "status")),
      updatedAt: asString(row, "updated_at"),
    }));
  }

  public clearVolatileConversationHistory(conversationId: string): void {
    this.ctx.getConversation(conversationId);
    this.ctx.withTransaction(() => {
      this.ctx.database.prepare(
        "DELETE FROM conversation_timeline WHERE conversation_id = ?",
      ).run(conversationId);
      this.ctx.database.prepare(
        "DELETE FROM model_messages WHERE conversation_id = ?",
      ).run(conversationId);
      this.ctx.database.prepare(
        "DELETE FROM conversation_turn_summaries WHERE conversation_id = ?",
      ).run(conversationId);
    });
    this.projection.clearThreadLogProjection(conversationId);
  }
}
