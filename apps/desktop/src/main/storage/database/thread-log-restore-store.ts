import { conversationMessageItemSchema, conversationRunStatusSchema, conversationTaskListSchema, type ConversationToolItem } from "@agent/protocol";
import { conversationTurnSummarySchema, type ThreadLogProjectionEvent, threadLogSubagentTaskSchema, threadLogPendingMessagesSchema, runExecutionSnapshotSchema } from "../conversation-storage-contracts.js";
import { agentMessageModelContent } from "../agent-message-content.js";
import { type DatabaseRow, asNullableString, asNumber } from "../database-row.js";
import { readProjectionString, readProjectionIsoDate, readProjectionTool, readProjectionAgentMessage, threadLogUserMessage } from "../thread-log-projection-readers.js";
import { terminalReceiptSummary, serializeRunExecutionSnapshot, type AgentDatabaseContext } from "./context.js";
import type { ThreadLogProjectionStore } from "./thread-log-projection-store.js";
import type { ThreadLogMaterializers } from "./thread-log-materializers.js";
import { prepareThreadLogStatement, withThreadLogReplayStatements } from "./thread-log-statement-cache.js";

export class ThreadLogRestoreStore {
  public constructor(
    private readonly ctx: AgentDatabaseContext,
    private readonly projection: ThreadLogProjectionStore,
    private readonly materializers: ThreadLogMaterializers,
  ) {}

  private prepare(sql: string) { return prepareThreadLogStatement(this.ctx.database, sql); }

  public restoreThreadLogBusinessEvents(
    conversationId: string,
    events: readonly ThreadLogProjectionEvent[],
    replayIntoExistingState = false,
    skipUnavailableDependencies = false,
  ): boolean {
    this.ctx.getConversation(conversationId);
    if (events.some((event) => event.type === "legacy_snapshot_imported")) return false;
    const existing = this.prepare(
        `SELECT
           (SELECT COUNT(*) FROM runs WHERE conversation_id = ?) AS run_count,
           (SELECT COUNT(*) FROM conversation_timeline WHERE conversation_id = ?) AS timeline_count,
           (SELECT COUNT(*) FROM model_messages WHERE conversation_id = ?) AS message_count,
           (SELECT COUNT(*) FROM conversation_agent_messages WHERE target_conversation_id = ?) AS agent_message_count`,
      )
      .get(conversationId, conversationId, conversationId, conversationId) as DatabaseRow;
    if (
      !replayIntoExistingState && (asNumber(existing, "timeline_count") > 0
      || asNumber(existing, "message_count") > 0)
    ) {
      return false;
    }

    const startedTools = new Map<string, ConversationToolItem>();
    this.ctx.withTransaction(() => withThreadLogReplayStatements(this.ctx.database, () => {
      for (const event of events) {
        const payload = event.payload;
        if (this.projection.materializeCollaborationControl(conversationId, event)) continue;
        if (event.type === "conversation_result_viewed") {
          this.ctx.markConversationResultViewed(conversationId);
          continue;
        }
        if (event.type === "conversation_properties_changed") {
          this.projection.materializeThreadLogConversationProperties(conversationId, payload);
          continue;
        }
        if (event.type === "run_queued") {
          this.materializers.materializeThreadLogQueuedRun(conversationId, event);
          continue;
        }

        if (event.type === "run_replaced") {
          this.materializers.materializeThreadLogReplacedRun(conversationId, event);
          continue;
        }

        if (event.type === "run_terminal") {
          this.materializers.materializeThreadLogTerminalRun(conversationId, event);
          continue;
        }

        if (event.type === "run_started") {
          this.materializers.materializeThreadLogStartedRun(conversationId, event);
          continue;
        }

        if (event.type === "run_created") {
          const runId = readProjectionString(payload, "runId");
          const modelId = readProjectionString(payload, "modelId");
          if (runId === null || modelId === null) continue;
          const executionSnapshot = runExecutionSnapshotSchema.safeParse(payload.executionSnapshot);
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
              readProjectionIsoDate(payload, "createdAt") ?? event.createdAt,
              event.createdAt,
              executionSnapshot.success
                ? serializeRunExecutionSnapshot(executionSnapshot.data)
                : null,
            );
          continue;
        }

        if (event.type === "group_message") {
          const message = conversationMessageItemSchema.parse(payload.message);
          if (message.conversationId !== conversationId || message.runId !== null) throw new Error("Group context belongs to another conversation.");
          message.groupSource = conversationMessageItemSchema.shape.groupSource.parse({ teamInstanceId: payload.teamInstanceId,
            messageId: payload.groupMessageId, senderConversationId: payload.senderConversationId ?? null, senderName: payload.senderName ?? "用户" });
          this.ctx.runEvents.insertThreadLogTimeline(message);
          this.ctx.runEvents.insertThreadLogModelMessage({ attachmentIds: [], content: message.content, conversationId, eventId: event.eventId,
            role: message.role, runId: null, toolCallId: null, toolCalls: [], createdAt: message.createdAt });
          continue;
        }
        if (
          (event.type === "user_message" || event.type === "user_message_replaced")
          && event.payload.writeAhead !== true
        ) {
          const message = threadLogUserMessage(payload, conversationId, event.createdAt);
          if (message === null) continue;
          if (event.type === "user_message_replaced") {
            const supersededRunId = readProjectionString(payload, "previousRunId");
            if (supersededRunId !== null) {
              this.prepare("DELETE FROM conversation_timeline WHERE conversation_id = ? AND run_id = ?")
                .run(conversationId, supersededRunId);
              this.prepare("DELETE FROM model_messages WHERE conversation_id = ? AND run_id = ?")
                .run(conversationId, supersededRunId);
            }
          }
          this.ctx.runEvents.insertThreadLogTimeline(message);
          this.ctx.runEvents.insertThreadLogModelMessage({
            attachmentIds: message.attachments.map((attachment) => attachment.id),
            content: readProjectionString(payload, "modelContent") ?? message.content,
            conversationId,
            eventId: event.eventId,
            role: "user",
            runId: message.runId,
            toolCallId: null,
            toolCalls: [],
            createdAt: message.createdAt,
          });
          this.ctx.runEvents.touchConversation(conversationId, message.createdAt);
          continue;
        }

        if (event.type === "assistant_message") {
          this.materializers.materializeThreadLogAssistantMessage(conversationId, event);
          continue;
        }

        if (event.type === "model_retry_updated") {
          this.materializers.materializeThreadLogModelRetry(conversationId, event);
          continue;
        }

        if (event.type === "tool_call_requested") {
          const tool = readProjectionTool(payload, "tool");
          if (tool === null) continue;
          startedTools.set(tool.id, tool);
          this.ctx.runEvents.insertThreadLogTimeline(tool);
          continue;
        }

        if (event.type === "tool_result") {
          const tool = readProjectionTool(payload, "tool")
            ?? startedTools.get(readProjectionString(payload, "toolId") ?? "")
            ?? null;
          if (tool !== null) {
            this.prepare("UPDATE conversation_timeline SET payload_json = ?, created_at = ? WHERE id = ?")
              .run(JSON.stringify(tool), tool.createdAt, tool.id);
            this.ctx.runEvents.insertThreadLogTimeline(tool);
          }
          const content = readProjectionString(payload, "content");
          const runId = readProjectionString(payload, "runId");
          const toolCallId = readProjectionString(payload, "toolCallId");
          if (content !== null && toolCallId !== null) {
            this.ctx.runEvents.insertThreadLogModelMessage({
              attachmentIds: [],
              content,
              conversationId,
              createdAt: tool?.createdAt ?? event.createdAt,
              eventId: event.eventId,
              role: "tool",
              runId,
              toolCallId,
              toolCalls: [],
            });
          }
          continue;
        }

        if (event.type === "tool_approval_requested") {
          const toolId = readProjectionString(payload, "toolId");
          if (toolId !== null) this.ctx.runEvents.markThreadLogToolAwaitingApproval(conversationId, toolId);
          continue;
        }

        if (event.type === "tool_approval_decided") {
          const tool = readProjectionTool(payload, "tool");
          if (tool !== null && tool.status === "running") {
            this.ctx.runEvents.markThreadLogToolRunning(conversationId, tool);
          }
          continue;
        }

        if (event.type === "tool_approval_expired") {
          const tool = readProjectionTool(payload, "tool");
          if (tool !== null && tool.status === "cancelled") {
            this.ctx.runEvents.expireThreadLogToolApproval(conversationId, tool);
          }
          continue;
        }

        if (event.type === "agent_message") {
          const message = readProjectionAgentMessage(payload, "message");
          if (message === null) continue;
          if (!this.ctx.hasConversation(message.senderConversationId)) {
            // Keep startup resilient when an archived/deleted child
            // conversation is no longer present locally.
            if (!skipUnavailableDependencies) {
              throw new Error("ThreadLog Agent message source conversation is unavailable.");
            }
            continue;
          }
          const storedMessage = this.prepare(
            "SELECT 1 AS present FROM conversation_agent_messages WHERE id = ?",
          ).get(message.id);
          if (storedMessage === undefined) {
            this.ctx.persistAgentMessage(message);
          } else {
            this.ctx.runEvents.insertThreadLogTimeline(message);
            if (message.deliveryMode !== "queue") this.ctx.runEvents.insertThreadLogModelMessage({
              attachmentIds: [],
              content: agentMessageModelContent(message),
              conversationId,
              createdAt: message.createdAt,
              eventId: event.eventId,
              role: "user",
              runId: null,
              toolCallId: null,
              toolCalls: [],
            });
          }
          if (message.messageType === "task_result" && message.taskId !== null) {
            const linked = this.prepare(
                `UPDATE subagent_tasks
                 SET result_message_id = ?, updated_at = ?
                 WHERE id = ?
                   AND parent_conversation_id = ?
                   AND child_conversation_id = ?
                   AND result_message_id IS NULL`,
              )
              .run(
                message.id,
                message.createdAt,
                message.taskId,
                conversationId,
                message.senderConversationId,
              );
            if (linked.changes !== 1) {
              const task = this.prepare(
                  `SELECT result_message_id FROM subagent_tasks
                   WHERE id = ?
                     AND parent_conversation_id = ?
                     AND child_conversation_id = ?`,
                )
                .get(
                  message.taskId,
                  conversationId,
                  message.senderConversationId,
                ) as DatabaseRow | undefined;
              if (task === undefined || asNullableString(task, "result_message_id") !== message.id) {
                // The task may have been deleted independently. Do not let a
                // stale result event prevent unrelated conversations loading.
                if (!skipUnavailableDependencies) {
                  throw new Error("ThreadLog Subagent result message has no matching task.");
                }
                continue;
              }
            }
          }
          continue;
        }

        if (event.type === "agent_message_read") {
          const messageId = readProjectionString(payload, "messageId");
          if (messageId !== null) {
            try {
              this.materializers.markThreadLogAgentMessageRead(conversationId, messageId, event.createdAt);
            } catch (error) {
              if (!skipUnavailableDependencies) throw error;
            }
          }
          continue;
        }

        if (event.type === "pending_messages_updated") {
          const snapshot = threadLogPendingMessagesSchema.safeParse({
            pendingMessages: payload.pendingMessages,
          });
          if (snapshot.success) {
            this.materializers.replaceThreadLogPendingMessages(conversationId, snapshot.data.pendingMessages);
          }
          continue;
        }

        if (event.type === "pending_message_cancelled") {
          if (payload.writeAhead === true) {
            this.materializers.materializeThreadLogPendingMessageCancellation(conversationId, event);
          }
          continue;
        }

        if (event.type === "task_list_updated") {
          if (payload.taskList === null) {
            this.ctx.writeTaskListProjection(conversationId, null);
            continue;
          }
          const taskList = conversationTaskListSchema.safeParse(payload.taskList);
          if (!taskList.success || taskList.data.conversationId !== conversationId) continue;
          this.ctx.writeTaskListProjection(conversationId, taskList.data);
          continue;
        }

        if (event.type === "user_message" && event.payload.writeAhead === true) {
          this.materializers.materializeThreadLogPendingMessageConsumption(conversationId, event);
          continue;
        }

        if (event.type === "turn_summary_updated") {
          const turnSummary = conversationTurnSummarySchema.safeParse(payload.turnSummary);
          if (!turnSummary.success || turnSummary.data.conversationId !== conversationId) continue;
          this.prepare(
            `INSERT INTO conversation_turn_summaries
               (run_id, conversation_id, covered_through_sequence, summary, created_at)
             VALUES (?, ?, ?, ?, ?)
             ON CONFLICT(run_id) DO UPDATE SET
               covered_through_sequence = excluded.covered_through_sequence,
               summary = excluded.summary`,
          ).run(
            turnSummary.data.runId,
            turnSummary.data.conversationId,
            turnSummary.data.coveredThroughSequence,
            turnSummary.data.summary,
            turnSummary.data.createdAt,
          );
          continue;
        }

        if (
          event.type === "subagent_task_created"
          || event.type === "subagent_task_completed"
          || event.type === "subagent_task_ended"
        ) {
          const task = threadLogSubagentTaskSchema.safeParse(payload.task);
          if (!task.success || task.data.parentConversationId !== conversationId) continue;
          if (
            !this.ctx.hasConversation(task.data.childConversationId)
            || !this.materializers.runExists(task.data.sourceRunId)
            || (task.data.targetRunId !== null && !this.materializers.runExists(task.data.targetRunId))
          ) {
            // A deleted/partial Subagent history must not prevent the rest of
            // the conversation (and the desktop) from starting. Keep the
            // event in ThreadLog for inspection, but omit the orphaned
            // relational projection until its dependencies can be restored.
            if (!skipUnavailableDependencies) {
              throw new Error("ThreadLog Subagent task dependencies are unavailable.");
            }
            continue;
          }
          this.prepare(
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
                 result_message_id = COALESCE(excluded.result_message_id, subagent_tasks.result_message_id),
                 updated_at = excluded.updated_at,
                 completed_at = excluded.completed_at`,
            )
            .run(
              task.data.id,
              task.data.parentConversationId,
              task.data.childConversationId,
              task.data.sourceRunId,
              task.data.targetRunId,
              task.data.title,
              task.data.task,
              task.data.status,
              task.data.result,
              task.data.error,
              task.data.resultMessageId,
              task.data.createdAt,
              task.data.updatedAt,
              task.data.completedAt,
            );
          // Parent history can contain an old running task after the child has
          // already finished. Rehydration must preserve the child's durable Run.
          this.prepare(
            `UPDATE subagent_tasks
             SET status = runs.status,
                 result = COALESCE(subagent_tasks.result, ?),
                 error = runs.error,
                 updated_at = runs.updated_at,
                 completed_at = runs.updated_at
             FROM runs
             WHERE subagent_tasks.id = ?
               AND subagent_tasks.target_run_id = runs.id
               AND subagent_tasks.child_conversation_id = runs.conversation_id
               AND subagent_tasks.status IN ('queued', 'running')
               AND runs.status IN ('completed', 'failed', 'cancelled')`,
          ).run(
            task.data.targetRunId === null ? null : this.ctx.terminalResults.get(task.data.targetRunId) ?? null,
            task.data.id,
          );
          continue;
        }

        if (event.type === "runtime_activity_updated") {
          this.materializers.materializeThreadLogRuntimeActivity(conversationId, event);
          continue;
        }

        if (event.type === "context_checkpoint") {
          const coveredThroughSequence = typeof payload.coveredThroughContextSequence === "number"
            ? this.ctx.resolveContextCheckpointSequence(conversationId, payload.coveredThroughContextSequence)
            : payload.coveredThroughSequence;
          const summary = readProjectionString(payload, "summary");
          if (
            typeof coveredThroughSequence === "number"
            && Number.isSafeInteger(coveredThroughSequence)
            && coveredThroughSequence > 0
            && summary !== null
          ) {
            this.prepare(
                `INSERT INTO conversation_context_checkpoints
                   (conversation_id, covered_through_sequence, summary, created_at, updated_at)
                 VALUES (?, ?, ?, ?, ?)
                 ON CONFLICT(conversation_id) DO UPDATE SET
                   covered_through_sequence = excluded.covered_through_sequence,
                   summary = excluded.summary,
                   updated_at = excluded.updated_at`,
              )
              .run(
                conversationId,
                coveredThroughSequence,
                summary,
                readProjectionIsoDate(payload, "createdAt") ?? event.createdAt,
                readProjectionIsoDate(payload, "updatedAt") ?? event.createdAt,
              );
          }
          continue;
        }

        if (event.type === "run_finished") {
          const runId = readProjectionString(payload, "runId");
          const status = conversationRunStatusSchema.safeParse(payload.status);
          if (runId === null || !status.success || status.data === "queued" || status.data === "running") {
            continue;
          }
          this.ctx.writeTerminalResult(runId, terminalReceiptSummary(readProjectionString(payload, "result")));
          this.prepare("UPDATE runs SET status = ?, error = ?, updated_at = ? WHERE id = ?")
            .run(status.data, readProjectionString(payload, "error"), event.createdAt, runId);
          this.prepare("UPDATE conversations SET has_unread_result = ?, updated_at = ? WHERE id = ?")
            .run(Number(status.data === "completed" || status.data === "failed"), event.createdAt, conversationId);
          this.prepare(
              `UPDATE subagent_tasks
               SET status = ?, result = ?, error = ?, updated_at = ?, completed_at = ?
               WHERE target_run_id = ?`,
            )
            .run(
              status.data,
              readProjectionString(payload, "result"),
              readProjectionString(payload, "error"),
              event.createdAt,
              event.createdAt,
              runId,
            );
        }
      }
      this.ctx.runEvents.expirePendingToolApprovalsForTerminalRunsInTransaction();
      this.ctx.runEvents.interruptRunningToolsForTerminalRunsInTransaction();
    }));
    return true;
  }
}
