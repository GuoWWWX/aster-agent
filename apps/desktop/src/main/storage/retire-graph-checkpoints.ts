import { randomUUID } from "node:crypto";
import { closeSync, fsyncSync, openSync, renameSync, rmSync } from "node:fs";
import { DatabaseSync } from "node:sqlite";
import { quoteSqliteIdentifier } from "./sqlite-schema-identifiers.js";

const retiredTables = [
  "langgraph_checkpoint_writes",
  "langgraph_checkpoint_blobs",
  "langgraph_checkpoints",
] as const;

/** v36 already holds BEGIN IMMEDIATE. A separate reader sees the complete pre-upgrade WAL snapshot. */
export function retireGraphCheckpoints(database: DatabaseSync): boolean {
  const file = database.prepare("PRAGMA database_list").all().find(row => row.name === "main")?.file;
  const tables = retiredTables.filter(table =>
    database.prepare("SELECT 1 FROM sqlite_schema WHERE type = 'table' AND name = ?").get(table) !== undefined,
  );
  const persistent = typeof file === "string" && file.length > 0;
  const populated = tables.some(table =>
    database.prepare(`SELECT 1 FROM main.${quoteSqliteIdentifier(table)} LIMIT 1`).get() !== undefined,
  );
  if (persistent && populated) archiveBeforeRetirement(file, tables);
  for (const table of tables) database.exec(`DROP TABLE main.${quoteSqliteIdentifier(table)}`);
  database.prepare("DELETE FROM storage_imports WHERE source_kind = ?").run("langgraph-checkpoints");
  return persistent && populated;
}

function archiveBeforeRetirement(file: string, tables: readonly string[]): void {
  const archive = `${file}.before-v36-${randomUUID()}.bak`;
  const temporary = `${archive}.tmp`;
  const reader = new DatabaseSync(file, { readOnly: true });
  try {
    // Copy only allocated pages. A plain file copy can miss committed WAL data.
    reader.prepare("VACUUM main INTO ?").run(temporary);
    const copy = new DatabaseSync(temporary, { readOnly: true });
    try {
      if (copy.prepare("PRAGMA quick_check(1)").get()?.quick_check !== "ok") {
        throw new Error("Pre-upgrade database backup did not pass SQLite validation.");
      }
      for (const table of tables) {
        const count = `SELECT COUNT(*) AS n FROM main.${quoteSqliteIdentifier(table)}`;
        if (copy.prepare(count).get()?.n !== reader.prepare(count).get()?.n) {
          throw new Error("Incomplete pre-upgrade checkpoint backup.");
        }
      }
    } finally { copy.close(); }
    const descriptor = openSync(temporary, "r+");
    try { fsyncSync(descriptor); } finally { closeSync(descriptor); }
    renameSync(temporary, archive);
  } finally {
    reader.close();
    rmSync(temporary, { force: true });
  }
}
