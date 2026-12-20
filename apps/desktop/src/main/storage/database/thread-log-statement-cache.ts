import type { DatabaseSync, StatementSync } from "node:sqlite";

// SQLite prepares the same small set of statements thousands of times during a
// cold replay. Keep them only for the synchronous replay transaction, so no
// cached statement can outlive a schema change or a SQLite connection.
const MAX_REPLAY_STATEMENTS = 64;
const replayStatements = new WeakMap<DatabaseSync, Map<string, StatementSync>>();

export function withThreadLogReplayStatements(database: DatabaseSync, replay: () => void): void {
  if (replayStatements.has(database)) {
    replay();
    return;
  }
  replayStatements.set(database, new Map());
  try { replay(); } finally { replayStatements.delete(database); }
}

export function prepareThreadLogStatement(database: DatabaseSync, sql: string): StatementSync {
  const active = replayStatements.get(database);
  const existing = active?.get(sql);
  if (existing !== undefined) return existing;
  const prepared = database.prepare(sql);
  if (active !== undefined && active.size < MAX_REPLAY_STATEMENTS) active.set(sql, prepared);
  return prepared;
}
