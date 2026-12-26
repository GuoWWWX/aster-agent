import { controlPreviewSchema } from "@agent/protocol";
import { randomUUID } from "node:crypto";
import { conversationAgentMessageItemSchema, conversationTaskListSchema, conversationTimelineItemSchema, conversationToolItemSchema, type ConversationAgentMessageItem, type ConversationRunFileChange, type ConversationSummary, type ConversationTaskList, type ConversationTimelineItem, type ConversationTimelinePage, type ConversationTimelinePageInput } from "@agent/protocol";
import type { SendAgentMessageInput, SubagentTask } from "../conversation-storage-contracts.js";
import { runFileChangesFromTool, agentMessageModelContent, subagentResultSummaryContent, teamWorkItemResultContent } from "../agent-message-content.js";
import { type DatabaseRow, asString, asNullableString, asNumber, parseJson } from "../database-row.js";
import { toSubagentTask } from "../conversation-row-mappers.js";
import type { TaskListTaskInput, AgentDatabaseContext } from "./context.js";

function preserveTaskHandoff(task: TaskListTaskInput, previous: TaskListTaskInput | undefined) {
  const delegatedConversationId = task.delegatedConversationId
    ?? (previous?.title === task.title ? previous.delegatedConversationId : undefined);
  if (!delegatedConversationId) return {};
  const delegation = task.delegatedConversationId !== undefined ? task.delegation
    : previous?.status === task.status ? previous.delegation : undefined;
  return { delegatedConversationId, ...(delegation ? { delegation } : {}) };
}

export class SubagentsAndMessagesStore {
  public constructor(
    private readonly ctx: AgentDatabaseContext,
  ) {}

  public createSubagentTask(input: {
    childConversationId: string;
    parentConversationId: string;
    sourceRunId: string;
    task: string;
    title: string;
  }): SubagentTask {
    const parent = this.ctx.getConversation(input.parentConversationId);
    const child = this.ctx.getConversation(input.childConversationId);
    if (child.parentConversationId !== parent.id) {
      throw new Error("The Subagent conversation does not belong to the parent conversation.");
    }
    const sourceRun = this.ctx.database
      .prepare("SELECT conversation_id FROM runs WHERE id = ?")
      .get(input.sourceRunId) as DatabaseRow | undefined;
    if (sourceRun === undefined || asString(sourceRun, "conversation_id") !== parent.id) {
      throw new Error("The Subagent task source run does not belong to the parent conversation.");
    }
    const id = randomUUID();
    const now = new Date().toISOString();
    this.ctx.database
      .prepare(
        `INSERT INTO subagent_tasks
           (id, parent_conversation_id, child_conversation_id, source_run_id,
            target_run_id, title, task, status, result, error, result_message_id,
            created_at, updated_at, completed_at)
         VALUES (?, ?, ?, ?, NULL, ?, ?, 'queued', NULL, NULL, NULL, ?, ?, NULL)`
      )
      .run(
        id,
        parent.id,
        child.id,
        input.sourceRunId,
        input.title,
        input.task,
        now,
        now
      );
    return this.getSubagentTask(id);
  }

  public assignSubagentTaskRun(taskId: string, targetRunId: string): SubagentTask {
    const task = this.getSubagentTask(taskId);
    const run = this.ctx.database
      .prepare("SELECT conversation_id FROM runs WHERE id = ?")
      .get(targetRunId) as DatabaseRow | undefined;
    if (run === undefined || asString(run, "conversation_id") !== task.childConversationId) {
      throw new Error("The Subagent run does not belong to the task conversation.");
    }
    const now = new Date().toISOString();
    const update = this.ctx.database
      .prepare(
        `UPDATE subagent_tasks
         SET target_run_id = ?, status = 'running', updated_at = ?
         WHERE id = ? AND status = 'queued' AND target_run_id IS NULL`
      )
      .run(targetRunId, now, taskId);
    if (update.changes !== 1) throw new Error("The Subagent task has already started.");
    return this.getSubagentTask(taskId);
  }

  public getSubagentTask(taskId: string): SubagentTask {
    const row = this.ctx.database
      .prepare("SELECT * FROM subagent_tasks WHERE id = ?")
      .get(taskId) as DatabaseRow | undefined;
    if (row === undefined) throw new Error("Subagent task was not found.");
    return toSubagentTask(row);
  }

  public listSubagentTasks(parentConversationId: string): SubagentTask[] {
    this.ctx.assertConversationAvailable(parentConversationId);
    const rows = this.ctx.database
      .prepare(
        `SELECT * FROM subagent_tasks
         WHERE parent_conversation_id = ? ORDER BY created_at ASC`
      )
      .all(parentConversationId) as DatabaseRow[];
    return rows.map(toSubagentTask);
  }

  public endSubagent(parentConversationId: string, childConversationId: string): SubagentTask {
    return this.ctx.withProjectionTransaction(() => {
      const task = this.ctx.database
        .prepare(
          `SELECT * FROM subagent_tasks
           WHERE parent_conversation_id = ? AND child_conversation_id = ? LIMIT 1`,
        )
        .get(parentConversationId, childConversationId) as DatabaseRow | undefined;
      if (task === undefined) {
        throw new Error("The Subagent conversation does not belong to this parent conversation.");
      }
      const current = toSubagentTask(task);
      if (current.status === "ended") return current;
      const child = this.ctx.getConversation(childConversationId);
      if (child.activeRunId !== null || current.status === "queued" || current.status === "running") {
        throw new Error("A running Subagent cannot be ended.");
      }
      if (this.ctx.listPendingMessages(childConversationId).length > 0
        || this.listUnreadAgentMessages(childConversationId).some(message => message.deliveryMode === "queue")) {
        throw new Error("A Subagent with pending assignments cannot be ended.");
      }
      const now = new Date().toISOString();
      const update = this.ctx.database.prepare(
        `UPDATE subagent_tasks SET status = 'ended', updated_at = ?
         WHERE id = ? AND status NOT IN ('queued', 'running', 'ended')`,
      ).run(now, current.id);
      if (update.changes !== 1) {
        throw new Error("The Subagent state changed before it could be ended.");
      }
      this.ctx.database.prepare(
        "UPDATE conversations SET updated_at = ? WHERE id = ?",
      ).run(now, childConversationId);
      return this.getSubagentTask(current.id);
    });
  }

  public listRunFileChanges(
    conversationId: string,
    runId: string,
  ): ConversationRunFileChange[] {
    const run = this.ctx.database.prepare(
      "SELECT 1 AS present FROM runs WHERE id = ? AND conversation_id = ?",
    ).get(runId, conversationId);
    if (run === undefined) throw new Error("The Run does not belong to the conversation.");
    const rows = this.ctx.database.prepare(
      `SELECT payload_json FROM conversation_timeline
       WHERE conversation_id = ? AND run_id = ? AND kind = 'tool'
       ORDER BY sequence ASC`,
    ).all(conversationId, runId) as DatabaseRow[];
    const changesByPath = new Map<string, ConversationRunFileChange>();
    for (const row of rows) {
      const parsed = conversationToolItemSchema.safeParse(
        parseJson(asString(row, "payload_json"), "tool timeline item"),
      );
      if (!parsed.success) continue;
      for (const change of runFileChangesFromTool(parsed.data)) {
        changesByPath.set(change.path, change);
      }
    }
    return [...changesByPath.values()].slice(0, 50);
  }

  public countActiveSubagentTasksInExecutionTree(rootConversationId: string): number {
    this.ctx.assertConversationAvailable(rootConversationId);
    const row = this.ctx.database.prepare(
      `WITH RECURSIVE execution_tree(conversation_id) AS (
         SELECT ?
         UNION
         SELECT task.child_conversation_id
         FROM subagent_tasks AS task
         JOIN execution_tree AS parent
           ON parent.conversation_id = task.parent_conversation_id
       )
       SELECT COUNT(*) AS count
       FROM subagent_tasks
       WHERE parent_conversation_id IN (SELECT conversation_id FROM execution_tree)
         AND (
           status IN ('queued', 'running')
           OR EXISTS (
             SELECT 1 FROM runs AS active_subagent_runs
             WHERE active_subagent_runs.conversation_id = subagent_tasks.child_conversation_id
               AND active_subagent_runs.status IN ('queued', 'running')
           )
         )`,
    ).get(rootConversationId) as DatabaseRow;
    return asNumber(row, "count");
  }

  public hasSubagentTaskForTargetRun(runId: string): boolean {
    return this.ctx.database
      .prepare("SELECT 1 AS present FROM subagent_tasks WHERE target_run_id = ? LIMIT 1")
      .get(runId) !== undefined;
  }

  public listUndeliveredSubagentTasks(): SubagentTask[] {
    const rows = this.ctx.database
      .prepare(
        `SELECT * FROM subagent_tasks
         WHERE status IN ('completed', 'failed', 'cancelled')
           AND result_message_id IS NULL
         ORDER BY completed_at ASC, created_at ASC`
      )
      .all() as DatabaseRow[];
    return rows.map(toSubagentTask);
  }

  public completeSubagentTaskByRun(input: {
    error: string | null;
    result: string | null;
    status: "completed" | "failed" | "cancelled";
    targetRunId: string;
  }): SubagentTask | null {
    return this.ctx.withProjectionTransaction(() => this.completeSubagentTaskByRunInTransaction(input));
  }

  public deliverSubagentTaskResult(taskId: string, autoWake = true): ConversationAgentMessageItem | null {
    return this.ctx.withProjectionTransaction(() => this.deliverSubagentTaskResultInTransaction(taskId, autoWake));
  }

  public deliverTeamWorkItemResult(input: {
    autoWake?: boolean;
    error: string | null;
    executionConversationId: string;
    resultSummary: string | null;
    runId: string;
    sourceConversationId: string;
    status: "completed" | "failed";
    title: string;
    workItemId: string;
  }): ConversationAgentMessageItem | null {
    return this.ctx.withTransaction(() => this.deliverTeamWorkItemResultInTransaction(input));
  }

  private deliverTeamWorkItemResultInTransaction(input: {
    autoWake?: boolean;
    error: string | null;
    executionConversationId: string;
    resultSummary: string | null;
    runId: string;
    sourceConversationId: string;
    status: "completed" | "failed";
    title: string;
    workItemId: string;
  }): ConversationAgentMessageItem | null {
    if (
      !this.ctx.hasConversation(input.executionConversationId)
      || !this.ctx.hasConversation(input.sourceConversationId)
      || input.executionConversationId === input.sourceConversationId
    ) {
      return null;
    }
    const sender = this.ctx.getConversation(input.executionConversationId);
    const target = this.ctx.getConversation(input.sourceConversationId);
    if (target.isArchived || target.subagentTaskStatus === "ended") {
      return null;
    }
    const rows = this.ctx.database
      .prepare(
        `SELECT payload_json FROM conversation_agent_messages
         WHERE sender_conversation_id = ? AND target_conversation_id = ?`,
      )
      .all(sender.id, target.id) as DatabaseRow[];
    for (const row of rows) {
      const existing = conversationAgentMessageItemSchema.parse(
        parseJson(asString(row, "payload_json"), "Agent message"),
      );
      if (existing.messageType === "task_result" && existing.runId === input.runId) {
        return null;
      }
    }
    const now = new Date().toISOString();
    const message = conversationAgentMessageItemSchema.parse({
      ...(input.autoWake === false ? { autoWake: false } : {}),
      content: teamWorkItemResultContent(input),
      conversationId: target.id,
      createdAt: now,
      executionError: input.error,
      executionStatus: input.status,
      fileChanges: this.listRunFileChanges(sender.id, input.runId),
      id: randomUUID(),
      kind: "agent_message",
      messageType: "task_result",
      readAt: null,
      runId: input.runId,
      senderConversationId: sender.id,
      senderTitle: this.agentMessageSenderTitle(sender),
      status: "unread",
      summaryStatus: input.resultSummary?.trim() ? "provided" : "missing",
      taskId: null,
    });
    this.persistAgentMessage(message, false);
    return message;
  }

  public completeSubagentTaskByRunInTransaction(input: {
    error: string | null;
    result: string | null;
    status: "completed" | "failed" | "cancelled";
    targetRunId: string;
  }): SubagentTask | null {
    const row = this.ctx.database
      .prepare("SELECT id FROM subagent_tasks WHERE target_run_id = ?")
      .get(input.targetRunId) as DatabaseRow | undefined;
    if (row === undefined) return null;
    const taskId = asString(row, "id");
    const current = this.getSubagentTask(taskId);
    if (current.status !== "queued" && current.status !== "running") return current;
    const now = new Date().toISOString();
    const update = this.ctx.database
      .prepare(
        `UPDATE subagent_tasks
         SET status = ?, result = ?, error = ?, updated_at = ?, completed_at = ?
         WHERE id = ? AND status IN ('queued', 'running')`
      )
      .run(input.status, input.result, input.error, now, now, taskId);
    if (update.changes !== 1) {
      throw new Error("The Subagent task changed before completion could be committed.");
    }
    return this.getSubagentTask(taskId);
  }

  public deliverSubagentTaskResultInTransaction(
    taskId: string,
    autoWake = true,
  ): ConversationAgentMessageItem | null {
    const task = this.getSubagentTask(taskId);
    if (
      task.resultMessageId !== null
      || (task.status !== "completed" && task.status !== "failed" && task.status !== "cancelled")
    ) {
      return null;
    }
    const sender = this.ctx.getConversation(task.childConversationId);
    const target = this.ctx.getConversation(task.parentConversationId);
    const now = new Date().toISOString();
    const fullContent = task.status === "completed"
      ? task.result?.trim() || "Subagent 本轮执行已结束，未提供总结。可按 conversationId 和 runId 读取本轮记录，或要求该 Subagent 补充说明；结束不代表任务已验收。"
      : task.status === "cancelled"
        ? `Subagent 任务已取消：${task.error?.trim() || "未提供原因。"}`
        : `Subagent 任务失败：${task.error?.trim() || "未提供错误信息。"}`;
    const content = subagentResultSummaryContent({
      content: fullContent,
      status: task.status,
    });
    const message = conversationAgentMessageItemSchema.parse({
      ...(autoWake ? {} : { autoWake: false }),
      executionStatus: task.status,
      summaryStatus: task.result?.trim() ? "provided" : "missing",
      executionError: task.error,
      content,
      conversationId: target.id,
      createdAt: now,
      fileChanges: task.targetRunId === null
        ? []
        : this.listRunFileChanges(sender.id, task.targetRunId),
      id: randomUUID(),
      kind: "agent_message",
      messageType: "task_result",
      readAt: null,
      runId: task.targetRunId,
      senderConversationId: sender.id,
      senderTitle: sender.title,
      status: "unread",
      taskId: task.id
    });

    this.persistAgentMessage(message, false);
    const update = this.ctx.database
      .prepare(
        `UPDATE subagent_tasks SET result_message_id = ?, updated_at = ?
         WHERE id = ? AND result_message_id IS NULL`
      )
      .run(message.id, now, task.id);
    if (update.changes !== 1) {
      throw new Error("The Subagent result changed before delivery could be committed.");
    }
    return message;
  }

  public getTimelineItem(conversationId: string, id: string): ConversationTimelineItem | null {
    this.ctx.assertConversationAvailable(conversationId);
    const row = this.ctx.database.prepare(`SELECT t.payload_json, r.created_at AS run_created_at,
      r.status AS run_status, r.updated_at AS run_completed_at FROM conversation_timeline t
      LEFT JOIN runs r ON r.id = t.run_id WHERE t.conversation_id = ? AND t.id = ?`).get(conversationId, id);
    return row === undefined ? null : this.toConversationTimelineItem(row);
  }

  public getLatestRunAssistantMessageId(conversationId: string, runId: string): string | null {
    const row = this.ctx.database.prepare(`
      SELECT id FROM conversation_timeline
      WHERE run_id = ? AND conversation_id = ? AND kind = 'message'
        AND json_extract(payload_json, '$.role') = 'assistant'
      ORDER BY sequence DESC LIMIT 1
    `).get(runId, conversationId);
    return row === undefined ? null : asString(row, "id");
  }

  public windowHistory(conversationId: string) {
    this.ctx.assertConversationAvailable(conversationId);
    const rows = this.ctx.database.prepare(
      `SELECT json_extract(payload_json, '$.controlPreview') AS preview
       FROM conversation_timeline WHERE sequence IN (
         SELECT MAX(sequence) FROM conversation_timeline WHERE conversation_id = ? AND kind = 'tool'
         AND json_extract(payload_json, '$.controlPreview.source') = 'computer_use' GROUP BY run_id
       ) ORDER BY sequence DESC`,
    ).all(conversationId);
    return rows.map(row => controlPreviewSchema.parse(JSON.parse(String(row.preview))));
  }

  public listTimeline(conversationId: string, runId?: string): ConversationTimelineItem[] {
    this.ctx.assertConversationAvailable(conversationId);
    const rows = this.ctx.database
      .prepare(
        `SELECT conversation_timeline.payload_json,
                runs.created_at AS run_created_at,
                runs.status AS run_status,
                runs.updated_at AS run_completed_at
         FROM conversation_timeline
         LEFT JOIN runs ON runs.id = conversation_timeline.run_id
         WHERE conversation_timeline.conversation_id = ?
           AND (? IS NULL OR conversation_timeline.run_id = ?)
         ORDER BY conversation_timeline.sequence ASC`
      )
      .all(conversationId, runId ?? null, runId ?? null) as DatabaseRow[];
    return rows.map((row) => this.toConversationTimelineItem(row));
  }

  public listTimelinePage(input: ConversationTimelinePageInput): ConversationTimelinePage {
    this.ctx.assertConversationAvailable(input.conversationId);
    const rows = this.ctx.database
      .prepare(
        `SELECT conversation_timeline.sequence, conversation_timeline.payload_json,
                runs.created_at AS run_created_at,
                runs.status AS run_status,
                runs.updated_at AS run_completed_at
         FROM conversation_timeline
         LEFT JOIN runs ON runs.id = conversation_timeline.run_id
         WHERE conversation_timeline.conversation_id = ?
           AND (? IS NULL OR conversation_timeline.sequence < ?)
         ORDER BY conversation_timeline.sequence DESC
         LIMIT ?`,
      )
      .all(
        input.conversationId,
        input.beforeSequence ?? null,
        input.beforeSequence ?? null,
        input.limit + 1,
      ) as DatabaseRow[];
    const hasMore = rows.length > input.limit;
    const selectedRows = rows.slice(0, input.limit);
    const oldestSelectedRow = selectedRows.at(-1);
    return {
      hasMore,
      items: selectedRows
        .map((row) => this.toConversationTimelineItem(row))
        .reverse(),
      nextBeforeSequence: hasMore
        && oldestSelectedRow !== undefined
        ? asNumber(oldestSelectedRow, "sequence")
        : null,
    };
  }


  /**
   * Narrow active-state views for status badges and actual pending child approvals.
   * Never traverse a background timeline or ship its committed tool payloads.
   */
  public listActiveToolPage(input: ConversationTimelinePageInput): ConversationTimelinePage {
    this.ctx.assertConversationAvailable(input.conversationId);
    const activity = input.view === "active_tools";
    const selectPayload = activity
      ? `json_object('id', timeline.id, 'conversationId', timeline.conversation_id,
          'runId', timeline.run_id, 'createdAt', timeline.created_at, 'kind', 'tool',
          'name', json_extract(timeline.payload_json, '$.name'),
          'status', json_extract(timeline.payload_json, '$.status'),
          'arguments', '', 'result', NULL, 'diff', NULL)`
      : "timeline.payload_json";
    const participants = activity
      ? "runs.conversation_id = ?"
      : `runs.conversation_id IN (
           SELECT id FROM conversations
           WHERE parent_conversation_id = ? AND thread_kind = 'subagent' AND deletion_pending = 0
         )`;
    const statuses = activity ? "('running', 'awaiting_approval')" : "('awaiting_approval')";
    const rows = this.ctx.database.prepare(
      `SELECT ${selectPayload} AS payload_json
         FROM runs
         JOIN conversation_timeline AS timeline ON timeline.run_id = runs.id
         WHERE ${participants} AND runs.status IN ('queued', 'running') AND timeline.kind = 'tool'
           AND json_extract(timeline.payload_json, '$.status') IN ${statuses}
         ORDER BY timeline.sequence DESC
         LIMIT ?`,
    ).all(input.conversationId, input.limit) as DatabaseRow[];
    return { hasMore: false, items: rows.map(row => this.toConversationTimelineItem(row)).reverse(), nextBeforeSequence: null };
  }

  private toConversationTimelineItem(row: DatabaseRow): ConversationTimelineItem {
    const item = conversationTimelineItemSchema.parse(
      parseJson(asString(row, "payload_json"), "timeline item"),
    );
    if (item.kind === "agent_message") {
      return this.withCurrentAgentMessageSenderTitle(item);
    }
    const hasRunDuration = (item.kind === "message" && item.role === "assistant" && item.runId !== null)
      || (item.kind === "model_retry" && item.status !== "retrying");
    if (!hasRunDuration) return item;

    const runStatus = asNullableString(row, "run_status");
    const runCreatedAt = asNullableString(row, "run_created_at");
    const runCompletedAt = asNullableString(row, "run_completed_at");
    if (
      runStatus === null
      || runCreatedAt === null
      || runCompletedAt === null
      || (runStatus !== "completed" && runStatus !== "failed" && runStatus !== "cancelled")
    ) {
      return item;
    }

    return conversationTimelineItemSchema.parse({
      ...item,
      completedAt: runCompletedAt,
      durationMs: Math.max(0, Date.parse(runCompletedAt) - Date.parse(runCreatedAt)),
    });
  }

  public sendAgentMessage(input: SendAgentMessageInput): ConversationAgentMessageItem {
    return this.sendAgentMessages([input])[0]!;
  }

  public sendAgentMessages(inputs: SendAgentMessageInput[]): ConversationAgentMessageItem[] {
    const messages = inputs.map(input => this.createAgentMessage(input));
    this.ctx.withProjectionTransaction(() => {
      for (const message of messages) this.persistAgentMessage(message);
    });
    return messages;
  }

  private createAgentMessage(input: SendAgentMessageInput): ConversationAgentMessageItem {
    const sender = this.ctx.getConversation(input.senderConversationId);
    const target = this.ctx.getConversation(input.targetConversationId);
    if (sender.id === target.id) {
      throw new Error("An Agent cannot send a message to its own conversation.");
    }
    if (target.isArchived && input.messageType !== "agent_result") {
      throw new Error("An archived conversation cannot receive Agent messages.");
    }
    if (target.subagentTaskStatus === "ended") {
      throw new Error("An ended Subagent conversation is read-only.");
    }
    const now = new Date().toISOString();
    const message = conversationAgentMessageItemSchema.parse({
      content: input.content,
      conversationId: target.id,
      ...(input.handoff ? { handoff: true } : {}),
      ...(input.executionStatus === undefined ? {} : { executionStatus: input.executionStatus }),
      ...(input.summaryStatus === undefined ? {} : { summaryStatus: input.summaryStatus }),
      ...(input.executionError === undefined ? {} : { executionError: input.executionError }),
      createdAt: now,
      fileChanges: input.fileChanges ?? [],
      id: input.id ?? randomUUID(),
      kind: "agent_message",
      ...(input.autoWake === false ? { autoWake: false } : {}),
      ...(input.deliveryMode === undefined ? {} : { deliveryMode: input.deliveryMode }),
      messageType: input.messageType ?? "message",
      readAt: null,
      replyInstruction: input.replyInstruction ?? null,
      runId: input.runId,
      senderConversationId: sender.id,
      senderTitle: this.agentMessageSenderTitle(sender),
      status: "unread",
      taskId: input.taskId ?? null
    });

    return message;
  }

  public persistAgentMessage(
    message: ConversationAgentMessageItem,
    includeInTimeline = true
  ): void {
    this.ctx.database
      .prepare(
        `INSERT INTO conversation_agent_messages
           (id, sender_conversation_id, target_conversation_id, status,
            payload_json, created_at, read_at)
         VALUES (?, ?, ?, 'unread', ?, ?, NULL)`
      )
      .run(
        message.id,
        message.senderConversationId,
        message.conversationId,
        JSON.stringify(message),
        message.createdAt
      );
    if (includeInTimeline) this.ctx.runEvents.insertTimelineItem(message);
    if (message.deliveryMode !== "queue") this.ctx.runEvents.insertModelMessage({
      attachmentIds: [], content: agentMessageModelContent(message),
      conversationId: message.conversationId, role: "user", runId: null,
      toolCallId: null, toolCalls: [],
    });
    this.ctx.database
      .prepare(
        `UPDATE conversations
         SET updated_at = ?, has_unread_result = 1
         WHERE id = ?`
      )
      .run(message.createdAt, message.conversationId);
  }

  public listUnreadAgentMessages(
    conversationId: string,
    senderConversationId?: string
  ): ConversationAgentMessageItem[] {
    this.ctx.assertConversationAvailable(conversationId);
    const rows = senderConversationId === undefined
      ? this.ctx.database
          .prepare(
            `SELECT payload_json FROM conversation_agent_messages
             WHERE target_conversation_id = ? AND status = 'unread'
             ORDER BY created_at ASC LIMIT 50`
          )
          .all(conversationId) as DatabaseRow[]
      : this.ctx.database
          .prepare(
            `SELECT payload_json FROM conversation_agent_messages
             WHERE target_conversation_id = ? AND sender_conversation_id = ?
               AND status = 'unread'
             ORDER BY created_at ASC LIMIT 50`
          )
          .all(conversationId, senderConversationId) as DatabaseRow[];
    return rows.map((row) => this.withCurrentAgentMessageSenderTitle(
      conversationAgentMessageItemSchema.parse(
        parseJson(asString(row, "payload_json"), "Agent message")
      ),
    ));
  }

  public listConversationIdsWithUnreadAgentMessages(): string[] {
    const rows = this.ctx.database
      .prepare(
        `SELECT DISTINCT target_conversation_id
         FROM conversation_agent_messages
         WHERE status = 'unread' ORDER BY created_at ASC`
      )
      .all() as DatabaseRow[];
    return rows.map((row) => asString(row, "target_conversation_id"));
  }

  public listAgentReplyRecoveries(): { trigger: ConversationAgentMessageItem; runId: string }[] {
    const messages = (this.ctx.database.prepare("SELECT payload_json FROM conversation_agent_messages").all() as DatabaseRow[])
      .map((row) => conversationAgentMessageItemSchema.parse(parseJson(asString(row, "payload_json"), "Agent message")));
    const delivered = new Set(messages.filter((message) => message.messageType === "agent_result")
      .map((message) => `${message.senderConversationId}:${message.runId}:${message.conversationId}`));
    const pending = new Map<string, { trigger: ConversationAgentMessageItem; runId: string }>();
    for (const trigger of messages) {
      const runId = trigger.consumedByRunId;
      if (trigger.messageType !== "message" || runId === undefined || !this.ctx.hasConversation(trigger.senderConversationId)) continue;
      const key = `${trigger.conversationId}:${runId}:${trigger.senderConversationId}`;
      if (delivered.has(key)) continue;
      const row = this.ctx.database.prepare("SELECT status FROM runs WHERE id = ? AND conversation_id = ?").get(runId, trigger.conversationId) as DatabaseRow | undefined;
      if (row !== undefined && (row.status === "completed" || row.status === "failed" || row.status === "cancelled")) pending.set(key, { trigger, runId });
    }
    return [...pending.values()];
  }

  public markAgentMessagesRead(messageIds: readonly string[], consumedByRunId?: string): void {
    if (messageIds.length === 0) return;
    const now = new Date().toISOString();
    this.ctx.withProjectionTransaction(() => {
      const readStoredMessage = this.ctx.database.prepare(
        "SELECT payload_json FROM conversation_agent_messages WHERE id = ?"
      );
      const updateStoredMessage = this.ctx.database.prepare(
        `UPDATE conversation_agent_messages
         SET status = 'read', payload_json = ?, read_at = ? WHERE id = ?`
      );
      const updateTimeline = this.ctx.database.prepare(
        "UPDATE conversation_timeline SET payload_json = ? WHERE id = ? AND kind = 'agent_message'"
      );
      for (const messageId of messageIds) {
        const row = readStoredMessage.get(messageId) as DatabaseRow | undefined;
        if (row === undefined) continue;
        const current = conversationAgentMessageItemSchema.parse(
          parseJson(asString(row, "payload_json"), "Agent message")
        );
        if (current.status === "read") continue;
        const read = conversationAgentMessageItemSchema.parse({
          ...current,
          ...(consumedByRunId === undefined ? {} : { consumedByRunId }),
          readAt: now,
          status: "read"
        });
        updateStoredMessage.run(JSON.stringify(read), now, messageId);
        updateTimeline.run(JSON.stringify(read), messageId);
        if (current.deliveryMode === "queue") this.ctx.runEvents.insertModelMessage({
          attachmentIds: [], content: agentMessageModelContent(read),
          conversationId: read.conversationId, role: "user", runId: consumedByRunId ?? null,
          toolCallId: null, toolCalls: [],
        });
      }
    });
  }

  public getTaskList(conversationId: string): ConversationTaskList | null {
    this.ctx.assertConversationAvailable(conversationId);
    if (this.ctx.volatileConversationProjectionActive) {
      const taskList = this.ctx.taskLists.get(conversationId);
      return taskList === undefined || taskList.status === "closed" ? null : structuredClone(taskList);
    }
    const row = this.ctx.database
      .prepare(
        "SELECT payload_json FROM conversation_task_lists WHERE conversation_id = ?"
      )
      .get(conversationId) as DatabaseRow | undefined;
    if (row === undefined) return null;
    const taskList = conversationTaskListSchema.parse(
      parseJson(asString(row, "payload_json"), "conversation task list")
    );
    if (taskList.status === "closed") {
      this.ctx.database
        .prepare("DELETE FROM conversation_task_lists WHERE conversation_id = ?")
        .run(conversationId);
      return null;
    }
    return taskList;
  }

  public createTaskList(
    conversationId: string,
    tasks: ReadonlyArray<TaskListTaskInput>
  ): ConversationTaskList {
    const previous = this.getTaskList(conversationId);
    if (previous?.status === "active") {
      throw new Error("An active task list already exists for this conversation.");
    }
    return this.saveActiveTaskList(conversationId, tasks, null);
  }

  public updateTaskList(
    conversationId: string,
    tasks: ReadonlyArray<TaskListTaskInput>
  ): ConversationTaskList {
    const previous = this.getTaskList(conversationId);
    return this.saveActiveTaskList(conversationId, tasks, previous);
  }

  public closeTaskList(conversationId: string): void {
    this.deleteTaskList(conversationId);
  }

  public deleteTaskList(conversationId: string): void {
    const now = new Date().toISOString();
    this.ctx.withProjectionTransaction(() => {
      if (this.getTaskList(conversationId) === null) {
        throw new Error("Task list was not found.");
      }
      this.ctx.writeTaskListProjection(conversationId, null);
      this.ctx.runEvents.touchConversation(conversationId, now);
    });
  }

  private saveActiveTaskList(
    conversationId: string,
    tasks: ReadonlyArray<TaskListTaskInput>,
    previous: ConversationTaskList | null
  ): ConversationTaskList {
    const now = new Date().toISOString();
    const taskList = conversationTaskListSchema.parse({
      closedAt: null,
      conversationId,
      createdAt: previous?.createdAt ?? now,
      status: "active",
      tasks: tasks.map((task, index) => ({
        ...preserveTaskHandoff(task, previous?.tasks[index]),
        description: task.description ?? null,
        id:
          previous?.tasks[index]?.title === task.title
            ? previous.tasks[index].id
            : randomUUID(),
        reason: task.reason ?? null,
        status: task.status,
        title: task.title
      })),
      updatedAt: now
    });
    this.persistTaskList(taskList, now);
    return taskList;
  }

  private persistTaskList(taskList: ConversationTaskList, now: string): void {
    this.ctx.withProjectionTransaction(() => {
      this.ctx.writeTaskListProjection(taskList.conversationId, taskList);
      this.ctx.runEvents.touchConversation(taskList.conversationId, now);
    });
  }

  public hasStableTeamParticipantTitle(conversation: ConversationSummary): boolean {
    return conversation.teamId !== null
      && this.ctx.getTeamExecutionConversationIdForParticipant(conversation.id) !== null;
  }

  private agentMessageSenderTitle(conversation: ConversationSummary): string {
    const teamExecutionConversationId = this.ctx.getTeamExecutionConversationIdForParticipant(
      conversation.id,
    );
    if (teamExecutionConversationId === null) return conversation.title;
    const agent = this.ctx.getConversationAgentBinding(conversation.id);
    if (agent === null) return conversation.title;
    const instanceRow = this.ctx.database.prepare(
      `SELECT name FROM team_instances
       WHERE root_conversation_id = ? AND deleted_at IS NULL
       ORDER BY created_at ASC LIMIT 1`,
    ).get(teamExecutionConversationId) as DatabaseRow | undefined;
    if (instanceRow === undefined) return agent.name;
    return `${agent.name} · ${asString(instanceRow, "name")}`.slice(0, 200);
  }

  private withCurrentAgentMessageSenderTitle(
    message: ConversationAgentMessageItem,
  ): ConversationAgentMessageItem {
    const senderIsReadable = this.ctx.database
      .prepare(
        `SELECT 1 AS present FROM conversations
         WHERE id = ? AND deletion_pending = 0 LIMIT 1`,
      )
      .get(message.senderConversationId) !== undefined;
    if (!senderIsReadable) return message;
    const senderTitle = this.agentMessageSenderTitle(
      this.ctx.getConversation(message.senderConversationId),
    );
    if (senderTitle === message.senderTitle) return message;
    return conversationAgentMessageItemSchema.parse({ ...message, senderTitle });
  }
}
