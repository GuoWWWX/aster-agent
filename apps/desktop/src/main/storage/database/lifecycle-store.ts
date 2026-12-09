import { quoteSqliteIdentifier } from "../sqlite-schema-identifiers.js";
import { createVolatileConversationProjectionSchema } from "../conversation-projection-schema.js";
import { existsSync } from "node:fs";
import path from "node:path";
import { z } from "zod";
import { conversationAgentMessageItemSchema, conversationModelRetryItemSchema, conversationToolItemSchema } from "@agent/protocol";
import { agentMessageModelContent } from "../agent-message-content.js";
import { type DatabaseRow, asString, asNullableString, parseJson } from "../database-row.js";
import { JSONL_CONVERSATION_STORAGE_IMPORT_KIND, JSONL_CONVERSATION_STORAGE_IMPORT_IDENTITY, PERSISTED_CONVERSATION_TABLES, TEAM_TABLES_WITH_CONVERSATION_REFERENCES, escapeRegExp, isJsonlConversationStorageFinalizedDatabase, type AgentDatabaseContext } from "./context.js";
import type { ThreadLogEventInput } from "../thread-log.js";

export class LifecycleStore {
  public constructor(
    private readonly ctx: AgentDatabaseContext,
  ) {}

  public activateVolatileConversationProjection(): void {
    if (this.ctx.volatileConversationProjectionActive) return;
    this.ctx.database.exec("PRAGMA temp_store = MEMORY;");
    createVolatileConversationProjectionSchema(this.ctx.database);
    this.ctx.volatileConversationProjectionActive = true;
  }

  public isJsonlConversationStorageFinalized(): boolean {
    return isJsonlConversationStorageFinalizedDatabase(this.ctx.database);
  }

  public finalizeJsonlConversationStorage(): void {
    if (this.isJsonlConversationStorageFinalized()) return;
    if (!this.ctx.volatileConversationProjectionActive) {
      throw new Error("Volatile Conversation projection must be active before finalization.");
    }

    this.ctx.database.exec("PRAGMA foreign_keys = OFF;");
    try {
      this.ctx.database.exec("BEGIN IMMEDIATE;");
      for (const tableName of TEAM_TABLES_WITH_CONVERSATION_REFERENCES) {
        this.rebuildPersistentTableWithoutConversationForeignKeys(tableName);
      }
      for (const tableName of PERSISTED_CONVERSATION_TABLES) {
        this.ctx.database.exec(`DROP TABLE IF EXISTS main.${quoteSqliteIdentifier(tableName)};`);
      }
      this.ctx.database.prepare(
        `INSERT INTO main.storage_imports (source_kind, source_identity, completed_at)
         VALUES (?, ?, ?)`,
      ).run(
        JSONL_CONVERSATION_STORAGE_IMPORT_KIND,
        JSONL_CONVERSATION_STORAGE_IMPORT_IDENTITY,
        new Date().toISOString(),
      );
      this.ctx.database.exec("COMMIT;");
    } catch (error) {
      this.ctx.database.exec("ROLLBACK;");
      throw error;
    } finally {
      this.ctx.database.exec("PRAGMA foreign_keys = ON;");
    }

    const foreignKeyViolations = this.ctx.database.prepare("PRAGMA main.foreign_key_check;").all();
    if (foreignKeyViolations.length > 0) {
      throw new Error("JSONL Conversation storage migration left invalid SQLite relationships.");
    }
    if (this.ctx.databasePath !== ":memory:") {
      this.ctx.database.exec("PRAGMA wal_checkpoint(TRUNCATE);");
      this.ctx.database.exec("VACUUM;");
    }
  }

  private rebuildPersistentTableWithoutConversationForeignKeys(tableName: string): void {
    const row = this.ctx.database.prepare(
      `SELECT sql FROM main.sqlite_master WHERE type = 'table' AND name = ?`,
    ).get(tableName) as DatabaseRow | undefined;
    if (row === undefined) return;
    const originalSql = asNullableString(row, "sql");
    if (originalSql === null || !/\bREFERENCES\s+(conversations|runs|conversation_agent_messages)\b/i.test(originalSql)) {
      return;
    }

    const replacementName = `__jsonl_${tableName}`;
    const createPrefix = new RegExp(
      `^(CREATE\\s+TABLE\\s+(?:IF\\s+NOT\\s+EXISTS\\s+)?)` +
      `(?:${escapeRegExp(tableName)}|"${escapeRegExp(tableName)}"|\\[${escapeRegExp(tableName)}\\])`,
      "i",
    );
    const createSql = originalSql
      .replace(createPrefix, `$1${quoteSqliteIdentifier(replacementName)}`)
      .replace(
        /\s+REFERENCES\s+(?:conversations|runs|conversation_agent_messages)\s*\([^)]*\)(?:\s+ON\s+DELETE\s+(?:CASCADE|SET\s+NULL|RESTRICT|NO\s+ACTION))?/gi,
        "",
      );
    if (createSql === originalSql) {
      throw new Error(`Could not detach Conversation foreign keys from ${tableName}.`);
    }

    const columns = this.ctx.database.prepare(
      `PRAGMA main.table_info(${quoteSqliteIdentifier(tableName)})`,
    ).all() as DatabaseRow[];
    const columnList = columns
      .map((column) => quoteSqliteIdentifier(asString(column, "name")))
      .join(", ");
    const indexes = this.ctx.database.prepare(
      `SELECT sql FROM main.sqlite_master
       WHERE type = 'index' AND tbl_name = ? AND sql IS NOT NULL
       ORDER BY name ASC`,
    ).all(tableName) as DatabaseRow[];

    this.ctx.database.exec(`DROP TABLE IF EXISTS main.${quoteSqliteIdentifier(replacementName)};`);
    this.ctx.database.exec(createSql);
    this.ctx.database.exec(
      `INSERT INTO main.${quoteSqliteIdentifier(replacementName)} (${columnList})
       SELECT ${columnList} FROM main.${quoteSqliteIdentifier(tableName)};`,
    );
    this.ctx.database.exec(`DROP TABLE main.${quoteSqliteIdentifier(tableName)};`);
    this.ctx.database.exec(
      `ALTER TABLE main.${quoteSqliteIdentifier(replacementName)}
       RENAME TO ${quoteSqliteIdentifier(tableName)};`,
    );
    for (const index of indexes) {
      this.ctx.database.exec(asString(index, "sql"));
    }
  }

  public importLegacyCheckpointDatabases(databasePaths: readonly string[]): void {
    for (const databasePath of databasePaths) {
      if (!existsSync(databasePath)) continue;
      if (
        this.ctx.databasePath !== ":memory:"
        && path.resolve(databasePath) === path.resolve(this.ctx.databasePath)
      ) continue;
      const sourceIdentity = path.resolve(databasePath);
      const alreadyImported = this.ctx.database.prepare(
        `SELECT 1 AS present FROM storage_imports
         WHERE source_kind = 'langgraph-checkpoints' AND source_identity = ?`,
      ).get(sourceIdentity);
      if (alreadyImported !== undefined) continue;

      this.ctx.database.prepare("ATTACH DATABASE ? AS legacy_checkpoints").run(databasePath);
      try {
        const rows = this.ctx.database.prepare(
          `SELECT name FROM legacy_checkpoints.sqlite_master
           WHERE type = 'table' AND name IN (
             'langgraph_checkpoints', 'langgraph_checkpoint_writes', 'langgraph_checkpoint_blobs'
           )`,
        ).all() as DatabaseRow[];
        const tableNames = new Set(rows.map((row) => asString(row, "name")));
        if (
          !tableNames.has("langgraph_checkpoints")
          || !tableNames.has("langgraph_checkpoint_writes")
        ) {
          throw new Error(`Legacy checkpoint database has an incompatible schema: ${databasePath}`);
        }

        this.ctx.withTransaction(() => {
          this.ctx.database.exec(`
            INSERT OR IGNORE INTO langgraph_checkpoints (
              thread_id, checkpoint_ns, checkpoint_id, parent_checkpoint_id,
              checkpoint_type, checkpoint_blob, metadata_type, metadata_blob, created_at
            )
            SELECT
              thread_id, checkpoint_ns, checkpoint_id, parent_checkpoint_id,
              checkpoint_type, checkpoint_blob, metadata_type, metadata_blob, created_at
            FROM legacy_checkpoints.langgraph_checkpoints;

            INSERT OR IGNORE INTO langgraph_checkpoint_writes (
              thread_id, checkpoint_ns, checkpoint_id, task_id, write_idx,
              channel, value_type, value_blob, created_at
            )
            SELECT
              thread_id, checkpoint_ns, checkpoint_id, task_id, write_idx,
              channel, value_type, value_blob, created_at
            FROM legacy_checkpoints.langgraph_checkpoint_writes;
          `);
          if (tableNames.has("langgraph_checkpoint_blobs")) {
            this.ctx.database.exec(`
              INSERT OR IGNORE INTO langgraph_checkpoint_blobs
                (thread_id, checkpoint_ns, channel, version, value_type, value_blob)
              SELECT thread_id, checkpoint_ns, channel, version, value_type, value_blob
              FROM legacy_checkpoints.langgraph_checkpoint_blobs;
            `);
          }
          this.ctx.database.prepare(
            `INSERT INTO storage_imports (source_kind, source_identity, completed_at)
             VALUES ('langgraph-checkpoints', ?, ?)`,
          ).run(sourceIdentity, new Date().toISOString());
        });
      } finally {
        this.ctx.database.exec("DETACH DATABASE legacy_checkpoints;");
      }
    }
  }

  public interruptRecoveredThreadLogRuns(): {
    conversationId: string;
    event: ThreadLogEventInput;
  }[] {
    const events: { conversationId: string; event: ThreadLogEventInput }[] = [];
    // A child may have durably finished before its parent receipt was appended.
    const recoverableTasks = this.ctx.database.prepare("SELECT target_run_id FROM subagent_tasks WHERE status IN ('queued', 'running') AND target_run_id IS NOT NULL").all() as DatabaseRow[];
    for (const task of recoverableTasks) {
      const runId = asString(task, "target_run_id");
      const conversationId = this.ctx.getRunConversationId(runId);
      if (conversationId === null) continue;
      const run = this.ctx.getConversationRunOutcome(conversationId, runId);
      if (run !== null && (run.status === "completed" || run.status === "failed" || run.status === "cancelled")) {
        const completed = this.ctx.completeSubagentTaskByRun({ targetRunId: runId, status: run.status, result: run.result, error: run.error });
        if (completed !== null) events.push({ conversationId: completed.parentConversationId,
          event: { type: "subagent_task_completed", payload: { task: completed } } });
      }
    }
    const runs = this.ctx.database.prepare(
      "SELECT id, conversation_id FROM runs WHERE status IN ('queued', 'running')",
    ).all() as DatabaseRow[];
    const tasks = this.ctx.database.prepare(
      "SELECT id FROM subagent_tasks WHERE status IN ('queued', 'running')",
    ).all() as DatabaseRow[];
    this.interruptUnfinishedRuns();
    for (const row of runs) {
      const runId = asString(row, "id");
      const conversationId = asString(row, "conversation_id");
      const run = this.ctx.database.prepare("SELECT status, error FROM runs WHERE id = ?").get(runId) as DatabaseRow;
      if (run.status !== "failed") continue;
      events.push({ conversationId, event: {
        type: "run_finished", payload: { runId, status: "failed", error: run.error, result: null },
      } });
      const timeline = this.ctx.database.prepare(
        "SELECT payload_json FROM conversation_timeline WHERE run_id = ? AND kind IN ('tool', 'model_retry')",
      ).all(runId) as DatabaseRow[];
      for (const item of timeline) {
        const value = parseJson(asString(item, "payload_json"), "recovered timeline item");
        const tool = conversationToolItemSchema.safeParse(value);
        if (tool.success && tool.data.status === "cancelled") events.push({ conversationId, event: {
          type: "tool_approval_expired", payload: { tool: tool.data },
        } });
        const retry = conversationModelRetryItemSchema.safeParse(value);
        if (retry.success && retry.data.status === "failed") events.push({ conversationId, event: {
          type: "model_retry_updated", payload: { retry: retry.data },
        } });
      }
    }
    for (const row of tasks) {
      const task = this.ctx.getSubagentTask(asString(row, "id"));
      events.push({ conversationId: task.parentConversationId, event: {
        type: "subagent_task_completed", payload: { task },
      } });
      if (task.resultMessageId === null) continue;
      const stored = this.ctx.database.prepare(
        "SELECT payload_json FROM conversation_timeline WHERE id = ?",
      ).get(task.resultMessageId) as DatabaseRow | undefined;
      if (stored === undefined) continue;
      const message = conversationAgentMessageItemSchema.parse(parseJson(asString(stored, "payload_json"), "recovered result"));
      events.push({ conversationId: task.parentConversationId, event: {
        type: "agent_message", payload: { message, content: message.content, modelContent: agentMessageModelContent(message) },
      } });
    }
    // A yielded ToolCall is complete while its process receipt is still
    // running. After restart that process session can no longer be controlled.
    const commands = this.ctx.database.prepare(
      `SELECT payload_json FROM conversation_timeline
       WHERE kind = 'tool' AND json_extract(payload_json, '$.name') = 'run_command'`,
    ).all() as DatabaseRow[];
    for (const row of commands) {
      const current = conversationToolItemSchema.parse(parseJson(asString(row, "payload_json"), "command tool"));
      if (current.result === null) continue;
      let receipt: unknown;
      try { receipt = JSON.parse(current.result); } catch { continue; }
      const parsed = z.object({ value: z.object({ status: z.literal("running") }).passthrough() }).passthrough().safeParse(receipt);
      if (!parsed.success) continue;
      const tool = conversationToolItemSchema.parse({
        ...current,
        status: "cancelled",
        result: JSON.stringify({ ...parsed.data, ok: false, value: {
          ...parsed.data.value, status: "cancelled", completedAt: new Date().toISOString(), exitCode: null,
          error: "Command session was interrupted by application shutdown; it will not be replayed automatically.",
        } }),
      });
      this.ctx.updateTool(tool);
      events.push({ conversationId: tool.conversationId, event: {
        type: "runtime_activity_updated", payload: { tool, toolId: tool.id, runId: tool.runId, writeAhead: true },
      } });
    }
    return events;
  }

  public interruptUnfinishedRuns(): void {
    this.ctx.withTransaction(() => {
      const interruptedRunError = "Application stopped before the run finished.";
      const taskRows = this.ctx.database
        .prepare(
          `SELECT id FROM subagent_tasks
           WHERE status IN ('queued', 'running')`
        )
        .all() as DatabaseRow[];
      const now = new Date().toISOString();
      this.ctx.database.exec(
        `UPDATE conversations
         SET has_unread_result = 1
         WHERE id IN (SELECT conversation_id FROM runs WHERE status IN ('queued', 'running'))`
      );
      this.ctx.database
        .prepare(
          `UPDATE runs
           SET status = 'failed', error = ?, updated_at = ?
           WHERE status = 'running'
              OR (
                status = 'queued'
                AND (
                  NOT EXISTS (
                    SELECT 1 FROM model_messages
                    WHERE model_messages.run_id = runs.id
                      AND model_messages.role = 'user'
                  )
                  OR id IN (
                    SELECT target_run_id FROM subagent_tasks WHERE target_run_id IS NOT NULL
                  )
                  OR EXISTS (
                    SELECT 1 FROM team_work_items
                    WHERE team_work_items.execution_conversation_id = runs.conversation_id
                  )
                  OR EXISTS (
                    SELECT 1 FROM conversations
                    WHERE conversations.id = runs.conversation_id
                      AND conversations.thread_kind = 'subagent'
                  )
                )
              )`
        )
        .run(interruptedRunError, now);
      const interruptedRunRows = this.ctx.database
        .prepare(
          `SELECT id FROM runs
           WHERE status = 'failed' AND error = ?`,
        )
        .all(interruptedRunError) as DatabaseRow[];
      if (interruptedRunRows.length > 0) {
        const interruptedRunIds = interruptedRunRows.map((row) => asString(row, "id"));
        const placeholders = interruptedRunIds.map(() => "?").join(", ");
        const retryRows = this.ctx.database
          .prepare(
            `SELECT payload_json FROM conversation_timeline
             WHERE kind = 'model_retry' AND run_id IN (${placeholders})`,
          )
          .all(...interruptedRunIds) as DatabaseRow[];
        for (const row of retryRows) {
          const retry = conversationModelRetryItemSchema.parse(
            parseJson(asString(row, "payload_json"), "model retry timeline item"),
          );
          if (retry.status !== "retrying") continue;
          this.ctx.runEvents.upsertModelRetryInTransaction({
            ...retry,
            retryInMs: null,
            status: "failed",
            updatedAt: now,
          });
        }
      }
      this.ctx.runEvents.expirePendingToolApprovalsForTerminalRunsInTransaction();
      this.ctx.database
        .prepare(
          `UPDATE subagent_tasks
           SET status = 'failed', error = 'Application stopped before the Subagent finished.',
               updated_at = ?, completed_at = ?
           WHERE status IN ('queued', 'running')`
        )
        .run(now, now);
      for (const row of taskRows) {
        this.ctx.deliverSubagentTaskResultInTransaction(asString(row, "id"), false);
      }
      this.ctx.runEvents.interruptRunningToolsForTerminalRunsInTransaction();
    });
  }
}
