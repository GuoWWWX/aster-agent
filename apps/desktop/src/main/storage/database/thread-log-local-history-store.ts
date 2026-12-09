import { createHash } from "node:crypto";
import {
  STAGED_REPLAY_MAX_PROJECTION_BYTES, STAGED_REPLAY_MAX_ROWS, threadLogReplayStageUri,
  type ThreadLogLocalHistoryRows, type ThreadLogStagedHistory,
} from "../thread-log-local-replay.js";
import type { AgentDatabaseContext } from "./context.js";

/** Transfer UTF-8 directly from a private, in-memory SQLite projection; no second history file. */
const TABLES = {
  timeline: { table: "conversation_timeline", columns: ["id", "run_id", "kind", "payload_json", "created_at"], order: "sequence", count: "timelineCount" },
  messages: { table: "model_messages", columns: ["id", "run_id", "role", "content", "tool_calls_json", "tool_call_id", "attachment_ids_json", "provider_state_json", "created_at"], order: "sequence", count: "messagesCount" },
  summaries: { table: "conversation_turn_summaries", columns: ["run_id", "covered_through_sequence", "summary", "created_at"], order: "run_id", count: "summariesCount" },
} as const;
const MAX_PROJECTION_BYTES = 12 * 1_024 * 1_024;

function runFacts(ctx: AgentDatabaseContext, conversationId: string): string | null {
  // Compact checkpoints may preserve Run state not reproduced by an older
  // parser. Compare every ordered fact without shipping any Run text.
  const rows = ctx.database.prepare(
    "SELECT id, status, model_id, CASE WHEN length(CAST(error AS BLOB))<=8192 THEN error ELSE NULL END AS error," +
    " length(CAST(error AS BLOB)) AS error_bytes FROM temp.runs WHERE conversation_id = ? ORDER BY id LIMIT 6001",
  ).iterate(conversationId);
  const hash = createHash("sha256");
  let bytes = 0;
  let count = 0;
  for (const row of rows) {
    if (++count > 6000 || Number(row.error_bytes) > 8192) return null;
    const value = JSON.stringify([row.id, row.status, row.model_id, row.error, ctx.terminalResults.get(String(row.id)) ?? null]);
    bytes += Buffer.byteLength(value) + 1;
    if (bytes > 512 * 1_024) return null;
    hash.update(value).update("\n");
  }
  return hash.digest("hex");
}

const tableEntries = Object.entries(TABLES) as [keyof typeof TABLES, (typeof TABLES)[keyof typeof TABLES]][];

function historyFacts(ctx: AgentDatabaseContext, id: string): Pick<ThreadLogStagedHistory, "terminalRuns" | "checkpoint"> | null {
  const terminalRuns = runFacts(ctx, id);
  if (terminalRuns === null) return null;
  const storedCheckpoint = ctx.getContextCheckpoint(id);
  if (storedCheckpoint === null) return { terminalRuns, checkpoint: null };
  if (Buffer.byteLength(storedCheckpoint.summary) > 128 * 1_024) return null;
  const anchor = ctx.database.prepare(
    "SELECT id FROM temp.model_messages WHERE conversation_id = ? AND sequence = ?",
  ).get(id, storedCheckpoint.coveredThroughSequence)?.id;
  return typeof anchor !== "string" ? null : { terminalRuns, checkpoint: {
    messageId: anchor, createdAt: storedCheckpoint.createdAt, summary: storedCheckpoint.summary, updatedAt: storedCheckpoint.updatedAt,
  } };
}

export function readLocalThreadHistory(ctx: AgentDatabaseContext, id: string): ThreadLogLocalHistoryRows | null {
  const encode = ({ table, columns, order }: (typeof TABLES)[keyof typeof TABLES]) => {
    const rows = ctx.database.prepare(
      "SELECT " + columns.join(",") + " FROM temp." + table + " WHERE conversation_id = ? ORDER BY " + order,
    ).all(id);
    return { count: rows.length, body: new TextEncoder().encode(JSON.stringify(rows.map(row => columns.map(column => row[column])))) };
  };
  const timeline = encode(TABLES.timeline);
  const messages = encode(TABLES.messages);
  const summaries = encode(TABLES.summaries);
  if (timeline.body.byteLength + messages.body.byteLength + summaries.body.byteLength > MAX_PROJECTION_BYTES) return null;
  const facts = historyFacts(ctx, id);
  return facts === null ? null : {
    ...facts, timeline: timeline.body, timelineCount: timeline.count, messages: messages.body,
    messagesCount: messages.count, summaries: summaries.body, summariesCount: summaries.count,
  };
}

/** Keep both history tables and event cursors invisible until every ownership guard succeeds. */
export function publishLocalThreadHistory(ctx: AgentDatabaseContext, id: string, rows: ThreadLogLocalHistoryRows): boolean {
  if (!ctx.volatileConversationProjectionActive
    || rows.timeline.byteLength + rows.messages.byteLength + rows.summaries.byteLength > MAX_PROJECTION_BYTES) return false;
  if (!canPublish(ctx, id, rows)) return false;
  ctx.withTransaction(() => {
    for (const [key, { table, columns, count }] of tableEntries) {
      const fields = columns.map((_column, index) => "value->>" + index);
      const inserted = ctx.database.prepare(
        "INSERT INTO temp." + table + "(conversation_id," + columns.join(",") + ")" +
        " SELECT ?," + fields.join(",") + " FROM json_each(CAST(? AS TEXT)) ORDER BY key",
      ).run(id, rows[key]);
      // SQLite stores an empty array correctly. Any malformed native operation
      // throws before both tables are visible, through this same transaction.
      if (Number(inserted.changes) !== rows[count]) throw new Error("Invalid isolated history cardinality.");
    }
    publishCheckpoint(ctx, id, rows);
  });
  return true;
}

function canPublish(ctx: AgentDatabaseContext, id: string, rows: ThreadLogStagedHistory): boolean {
  const occupied = ctx.database.prepare(
    "SELECT 1 FROM temp.conversation_timeline WHERE conversation_id = ?" +
    " UNION ALL SELECT 1 FROM temp.model_messages WHERE conversation_id = ?" +
    " UNION ALL SELECT 1 FROM temp.conversation_turn_summaries WHERE conversation_id = ?" +
    " UNION ALL SELECT 1 FROM temp.conversation_pending_messages WHERE conversation_id = ?" +
    " UNION ALL SELECT 1 FROM temp.subagent_tasks WHERE child_conversation_id = ? OR parent_conversation_id = ?" +
    " UNION ALL SELECT 1 FROM temp.conversation_agent_messages WHERE target_conversation_id = ? OR sender_conversation_id = ?" +
    " UNION ALL SELECT 1 FROM temp.conversation_attachments WHERE conversation_id = ? LIMIT 1",
  ).get(id, id, id, id, id, id, id, id, id);
  if (occupied !== undefined || runFacts(ctx, id) !== rows.terminalRuns) return false;

  const checkpoint = ctx.getContextCheckpoint(id);
  if (checkpoint !== null && (rows.checkpoint === null || checkpoint.createdAt !== rows.checkpoint.createdAt
    || checkpoint.summary !== rows.checkpoint.summary || checkpoint.updatedAt !== rows.checkpoint.updatedAt)) return false;

  return true;
}

function publishCheckpoint(ctx: AgentDatabaseContext, id: string, rows: ThreadLogStagedHistory): void {
  if (rows.checkpoint !== null) {
    const sequence = ctx.database.prepare("SELECT sequence FROM temp.model_messages WHERE id = ? AND conversation_id = ?")
      .get(rows.checkpoint.messageId, id)?.sequence;
    if (typeof sequence !== "number") throw new Error("Isolated history checkpoint is missing its boundary.");
    ctx.projectPreparedContextCheckpoint({
      conversationId: id, coveredThroughSequence: sequence, createdAt: rows.checkpoint.createdAt,
      summary: rows.checkpoint.summary, updatedAt: rows.checkpoint.updatedAt,
    });
  }
}

const stageName = "aster_local_replay";

/** Export only one owner's indexed rows into a bounded, private, in-memory database. */
export function writeStagedLocalThreadHistory(ctx: AgentDatabaseContext, id: string, token: string): ThreadLogStagedHistory | null {
  const facts = historyFacts(ctx, id);
  if (facts === null) return null;
  const counts = { messagesCount: 0, summariesCount: 0, timelineCount: 0 };
  let bytes = 0;
  for (const [, { table, columns, count }] of tableEntries) {
    const width = columns.map(column => "coalesce(length(CAST(" + column + " AS BLOB)),0)").join("+");
    const stats = ctx.database.prepare(
      "SELECT count(*) AS total, coalesce(sum(" + width + "),0) AS bytes FROM temp." + table + " WHERE conversation_id = ?",
    ).get(id);
    counts[count] = Number(stats?.total);
    bytes += Number(stats?.bytes);
    if (counts[count] > STAGED_REPLAY_MAX_ROWS || bytes > STAGED_REPLAY_MAX_PROJECTION_BYTES) return null;
  }

  ctx.database.prepare("ATTACH DATABASE ? AS " + stageName).run(threadLogReplayStageUri(token));
  try {
    if (ctx.database.location(stageName) !== null) return null;
    ctx.withTransaction(() => {
      for (const [key, { table, columns, order }] of tableEntries) {
        ctx.database.prepare("CREATE TABLE " + stageName + "." + key + " AS SELECT " + columns.join(",")
          + " FROM temp." + table + " WHERE conversation_id = ? ORDER BY " + order).run(id);
      }
      ctx.database.prepare("CREATE TABLE " + stageName + ".ready AS SELECT ? AS token, ? AS owner").run(token, id);
    });
  } finally { ctx.database.exec("DETACH DATABASE " + stageName); }
  return { ...facts, ...counts };
}

/** The stage is read after its Worker transaction closes; Main's normal TEMP views stay authoritative. */
export function publishStagedLocalThreadHistory(ctx: AgentDatabaseContext, id: string, token: string, rows: ThreadLogStagedHistory,
  sourceStillCurrent: () => boolean): boolean {
  if (!ctx.volatileConversationProjectionActive || !canPublish(ctx, id, rows)) return false;
  ctx.database.prepare("ATTACH DATABASE ? AS " + stageName).run(threadLogReplayStageUri(token));
  try {
    if (ctx.database.location(stageName) !== null
      || ctx.database.prepare("SELECT 1 FROM " + stageName + ".sqlite_master WHERE type = 'table' AND name = 'ready'").get() === undefined
      || ctx.database.prepare("SELECT 1 FROM " + stageName + ".ready WHERE token = ? AND owner = ?").get(token, id) === undefined) return false;
    const stale = new Error("Source changed before staged history committed.");
    try {
      ctx.withTransaction(() => {
        for (const [key, { table, columns, count }] of tableEntries) {
          const listed = columns.join(",");
          const inserted = ctx.database.prepare("INSERT INTO temp." + table + "(conversation_id," + listed + ")"
            + " SELECT ?," + listed + " FROM " + stageName + "." + key + " ORDER BY rowid").run(id);
          if (Number(inserted.changes) !== rows[count]) throw new Error("Invalid staged history cardinality.");
        }
        publishCheckpoint(ctx, id, rows);
        if (!sourceStillCurrent()) throw stale;
      });
      return true;
    } catch (error) {
      if (error === stale) return false;
      throw error;
    }
  } finally { ctx.database.exec("DETACH DATABASE " + stageName); }
}
