import { quoteSqliteIdentifier } from "../sqlite-schema-identifiers.js";
import { randomUUID } from "node:crypto";
import type { ConversationDeletionTask, QueuedRunRecovery } from "../conversation-storage-contracts.js";
import { type DatabaseRow, asString, asNullableString, asBoolean, parseStoredStringArray } from "../database-row.js";
import { toConversationDeletionTask } from "../conversation-row-mappers.js";
import { parseRunExecutionSnapshot, type AgentDatabaseContext } from "./context.js";

export class ConversationDeletionStore {
  public constructor(
    private readonly ctx: AgentDatabaseContext,
  ) {}

  public createConversationDeletionTask(conversationId: string): ConversationDeletionTask {
    const existingTask = this.listIncompleteConversationDeletionTasks().find((task) =>
      task.conversationIds.includes(conversationId)
    );
    if (existingTask !== undefined) {
      this.ctx.assertConversationTeamsCanBeDeleted(existingTask.conversationIds);
      return existingTask;
    }

    const conversation = this.ctx.getConversation(conversationId);
    if (conversation.teamWorkItemId !== null) {
      throw new Error("Managed Team WorkItem conversations are retained by their WorkItem lifecycle.");
    }
    if (this.ctx.isTeamMemberConversation(conversationId)) {
      throw new Error("Team member conversations are retained by their Team lifecycle.");
    }
    const conversationRows = this.ctx.database
      .prepare(
        `WITH RECURSIVE conversation_tree(id, depth) AS (
           SELECT id, 0 FROM conversations WHERE id = ?
           UNION ALL
           SELECT conversations.id, conversation_tree.depth + 1
           FROM conversations
           JOIN conversation_tree
             ON conversations.parent_conversation_id = conversation_tree.id
         )
         SELECT conversations.id, conversations.deletion_pending
         FROM conversations
         JOIN conversation_tree ON conversation_tree.id = conversations.id
         ORDER BY conversation_tree.depth ASC, conversations.rowid ASC`
      )
      .all(conversationId) as DatabaseRow[];
    if (conversationRows.length === 0) throw new Error("Conversation was not found.");
    if (conversationRows.some((row) => asBoolean(row, "deletion_pending"))) {
      throw new Error("A child conversation is already pending deletion.");
    }
    const conversationIds = conversationRows.map((row) => asString(row, "id"));
    const placeholders = conversationIds.map(() => "?").join(", ");
    const activeRun = this.ctx.database
      .prepare(
        `SELECT 1 AS present FROM runs
         WHERE conversation_id IN (${placeholders})
           AND status IN ('queued', 'running')
         LIMIT 1`
      )
      .get(...conversationIds);
    if (activeRun !== undefined) {
      throw new Error("A running conversation cannot be deleted.");
    }
    const fileRows = this.ctx.database
      .prepare(
        `SELECT stored_path, extracted_text_path
         FROM conversation_attachments
         WHERE conversation_id IN (${placeholders})`
      )
      .all(...conversationIds) as DatabaseRow[];
    const filePaths = [...new Set(fileRows.flatMap((row) => [
      asString(row, "stored_path"),
      ...(asNullableString(row, "extracted_text_path") === null
        ? []
        : [asString(row, "extracted_text_path")]),
    ]))];
    const now = new Date().toISOString();
    const task: ConversationDeletionTask = {
      conversationIds,
      createdAt: now,
      filePaths,
      id: randomUUID(),
      lastError: null,
      retryCount: 0,
      rootConversationId: conversationId,
      status: "pending",
      updatedAt: now,
    };

    return this.ctx.withTransaction(() => {
      this.ctx.assertConversationTeamsCanBeDeleted(conversationIds);
      this.ctx.database.prepare(
        `INSERT INTO conversation_deletion_tasks
           (id, root_conversation_id, conversation_ids_json, file_paths_json,
            status, retry_count, last_error, created_at, updated_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      ).run(
        task.id,
        task.rootConversationId,
        JSON.stringify(task.conversationIds),
        JSON.stringify(task.filePaths),
        task.status,
        task.retryCount,
        task.lastError,
        task.createdAt,
        task.updatedAt,
      );
      const result = this.ctx.database.prepare(
        `UPDATE conversations SET deletion_pending = 1
         WHERE id IN (${placeholders}) AND deletion_pending = 0`,
      ).run(...conversationIds);
      if (result.changes !== conversationIds.length) {
        throw new Error("Conversation deletion state changed while creating the task.");
      }
      return task;
    });
  }

  public listRunIdsForConversations(conversationIds: readonly string[]): string[] {
    if (conversationIds.length === 0) return [];
    const placeholders = conversationIds.map(() => "?").join(", ");
    const rows = this.ctx.database.prepare(
      `SELECT id FROM runs WHERE conversation_id IN (${placeholders}) ORDER BY created_at ASC, rowid ASC`,
    ).all(...conversationIds) as DatabaseRow[];
    return rows.map((row) => asString(row, "id"));
  }

  public listQueuedRunRecoveries(): QueuedRunRecovery[] {
    const rows = this.ctx.database.prepare(
      `SELECT runs.id, runs.conversation_id, runs.model_id,
              runs.execution_snapshot_json,
              model_messages.content, model_messages.attachment_ids_json
       FROM runs
       JOIN model_messages
         ON model_messages.run_id = runs.id
        AND model_messages.role = 'user'
       WHERE runs.status = 'queued'
       ORDER BY runs.created_at ASC, runs.rowid ASC, model_messages.sequence ASC`,
    ).all() as DatabaseRow[];
    const seen = new Set<string>();
    return rows.flatMap((row) => {
      const runId = asString(row, "id");
      if (seen.has(runId)) return [];
      seen.add(runId);
      return [{
        attachmentIds: parseStoredStringArray(
          asString(row, "attachment_ids_json"),
          "queued Run attachment identifiers",
        ),
        content: asString(row, "content"),
        conversationId: asString(row, "conversation_id"),
        executionSnapshot: parseRunExecutionSnapshot(
          asNullableString(row, "execution_snapshot_json"),
        ),
        modelId: asString(row, "model_id"),
        runId,
      }];
    });
  }

  public listIncompleteConversationDeletionTasks(): ConversationDeletionTask[] {
    const rows = this.ctx.database.prepare(
      `SELECT id, root_conversation_id, conversation_ids_json, file_paths_json,
              status, retry_count, last_error, created_at, updated_at
       FROM conversation_deletion_tasks
       ORDER BY created_at ASC, rowid ASC`,
    ).all() as DatabaseRow[];
    return rows.map(toConversationDeletionTask);
  }

  public cancelPendingConversationDeletion(taskId: string): void {
    const task = this.getConversationDeletionTask(taskId);
    if (task === null || task.status !== "pending" || task.retryCount !== 0) {
      throw new Error("Conversation cleanup has already started.");
    }
    this.ctx.withTransaction(() => {
      const placeholders = task.conversationIds.map(() => "?").join(", ");
      this.ctx.database.prepare(`UPDATE conversations SET deletion_pending = 0 WHERE id IN (${placeholders})`)
        .run(...task.conversationIds);
      this.ctx.database.prepare("DELETE FROM conversation_deletion_tasks WHERE id = ?").run(taskId);
    });
  }

  public beginConversationDeletionTask(taskId: string): ConversationDeletionTask | null {
    return this.ctx.withTransaction(() => {
      const task = this.getConversationDeletionTask(taskId);
      if (task === null) return null;
      this.ctx.assertConversationTeamsCanBeDeleted(task.conversationIds);
      const now = new Date().toISOString();
      const result = this.ctx.database.prepare(
        `UPDATE conversation_deletion_tasks
         SET status = 'running', retry_count = retry_count + 1,
             last_error = NULL, updated_at = ?
         WHERE id = ?`,
      ).run(now, taskId);
      return result.changes === 0 ? null : this.getConversationDeletionTask(taskId);
    });
  }

  public failConversationDeletionTask(taskId: string, error: string): void {
    this.ctx.database.prepare(
      `UPDATE conversation_deletion_tasks
       SET status = 'failed', last_error = ?, updated_at = ?
       WHERE id = ?`,
    ).run(error.slice(0, 4_000), new Date().toISOString(), taskId);
  }

  public completeConversationDeletionTask(taskId: string): void {
    const task = this.getConversationDeletionTask(taskId);
    if (task === null) return;
    const placeholders = task.conversationIds.map(() => "?").join(", ");
    const runIds = this.listRunIdsForConversations(task.conversationIds);
    const runPlaceholders = runIds.map(() => "?").join(", ");
    const agentMessageIds = (this.ctx.database.prepare(
      `SELECT id FROM conversation_agent_messages
       WHERE sender_conversation_id IN (${placeholders})
          OR target_conversation_id IN (${placeholders})`,
    ).all(...task.conversationIds, ...task.conversationIds) as DatabaseRow[])
      .map((row) => asString(row, "id"));
    const messagePlaceholders = agentMessageIds.map(() => "?").join(", ");
    this.ctx.withTransaction(() => {
      this.ctx.database.prepare(
        `UPDATE teams SET coordinator_conversation_id = NULL
         WHERE coordinator_conversation_id IN (${placeholders})`,
      ).run(...task.conversationIds);
      this.ctx.database.prepare(
        `UPDATE team_work_items
         SET source_conversation_id = CASE
               WHEN source_conversation_id IN (${placeholders}) THEN NULL
               ELSE source_conversation_id END,
             execution_conversation_id = CASE
               WHEN execution_conversation_id IN (${placeholders}) THEN NULL
               ELSE execution_conversation_id END
         WHERE source_conversation_id IN (${placeholders})
            OR execution_conversation_id IN (${placeholders})`,
      ).run(
        ...task.conversationIds,
        ...task.conversationIds,
        ...task.conversationIds,
        ...task.conversationIds,
      );
      if (runIds.length > 0) {
        this.ctx.database.prepare(
          `UPDATE team_work_items SET active_run_id = NULL
           WHERE active_run_id IN (${runPlaceholders})`,
        ).run(...runIds);
        this.ctx.database.prepare(
          `DELETE FROM team_work_item_collaboration_outputs
           WHERE run_id IN (${runPlaceholders})`,
        ).run(...runIds);
      }
      this.ctx.database.prepare(
        `DELETE FROM team_execution_conversations
         WHERE source_conversation_id IN (${placeholders})
            OR conversation_id IN (${placeholders})`,
      ).run(...task.conversationIds, ...task.conversationIds);
      this.ctx.database.prepare(
        `DELETE FROM team_member_conversations
         WHERE team_execution_conversation_id IN (${placeholders})
            OR conversation_id IN (${placeholders})`,
      ).run(...task.conversationIds, ...task.conversationIds);
      this.ctx.database.prepare(
        `DELETE FROM team_work_item_member_assignments
         WHERE member_conversation_id IN (${placeholders})`,
      ).run(...task.conversationIds);
      if (agentMessageIds.length > 0) {
        this.ctx.database.prepare(
          `DELETE FROM team_work_item_member_assignments
           WHERE message_id IN (${messagePlaceholders})`,
        ).run(...agentMessageIds);
      }
      const instanceDeletedAt = new Date().toISOString();
      this.ctx.database.prepare(
        `UPDATE team_instances
         SET source_conversation_id = NULL, root_conversation_id = NULL,
             archived_at = COALESCE(archived_at, ?), deleted_at = COALESCE(deleted_at, ?), updated_at = ?
         WHERE source_conversation_id IN (${placeholders})`,
      ).run(instanceDeletedAt, instanceDeletedAt, instanceDeletedAt, ...task.conversationIds);
      this.ctx.database.prepare(
        `UPDATE team_instances SET root_conversation_id = NULL
         WHERE root_conversation_id IN (${placeholders})`,
      ).run(...task.conversationIds);
      this.ctx.database.prepare(
        `DELETE FROM team_collaboration_plans
         WHERE created_by_conversation_id IN (${placeholders})`,
      ).run(...task.conversationIds);
      this.ctx.database.prepare(
        `UPDATE team_collaboration_plan_nodes SET conversation_id = NULL
         WHERE conversation_id IN (${placeholders})`,
      ).run(...task.conversationIds);
      this.ctx.database.prepare(
        `DELETE FROM team_work_item_collaboration_outputs
         WHERE conversation_id IN (${placeholders})`,
      ).run(...task.conversationIds);

      this.ctx.database.prepare(
        `DELETE FROM conversation_agent_messages
         WHERE sender_conversation_id IN (${placeholders})
            OR target_conversation_id IN (${placeholders})`,
      ).run(...task.conversationIds, ...task.conversationIds);
      this.ctx.database.prepare(
        `DELETE FROM subagent_tasks
         WHERE parent_conversation_id IN (${placeholders})
            OR child_conversation_id IN (${placeholders})`,
      ).run(...task.conversationIds, ...task.conversationIds);
      for (const id of task.conversationIds) { this.ctx.collaboration.cancelPending(id); this.ctx.writeTaskListProjection(id, null); }
      for (const tableName of [
        "conversation_timeline",
        "model_messages",
        "conversation_pending_messages",
        "conversation_attachments",
        "conversation_context_checkpoints",
        "conversation_turn_summaries",
        "runs",
      ]) {
        this.ctx.database.prepare(
          `DELETE FROM ${quoteSqliteIdentifier(tableName)}
           WHERE conversation_id IN (${placeholders})`,
        ).run(...task.conversationIds);
      }
      this.ctx.database.prepare(
        `DELETE FROM conversations WHERE id IN (${placeholders})`,
      ).run(...task.conversationIds);
      this.ctx.database.prepare("DELETE FROM conversation_deletion_tasks WHERE id = ?")
        .run(task.id);
    });
    for (const runId of runIds) this.ctx.writeTerminalResult(runId, undefined);
    for (const id of task.conversationIds) {
      this.ctx.writeExecutionPaused(id, false);
      this.ctx.clearThreadLogProjection(id);
    }
  }

  private getConversationDeletionTask(taskId: string): ConversationDeletionTask | null {
    const row = this.ctx.database.prepare(
      `SELECT id, root_conversation_id, conversation_ids_json, file_paths_json,
              status, retry_count, last_error, created_at, updated_at
       FROM conversation_deletion_tasks WHERE id = ?`,
    ).get(taskId) as DatabaseRow | undefined;
    return row === undefined ? null : toConversationDeletionTask(row);
  }
}
