import { Buffer } from "node:buffer";
import { realpathSync, statSync } from "node:fs";
import path from "node:path";
import { DatabaseSync, type SQLOutputValue } from "node:sqlite";

const IMPORT_VERSION = 1;
const IMPORT_TABLE = "unified_checkpoint_import";
const CHECKPOINT_TABLES = [
  {
    name: "langgraph_checkpoints",
    columns: ["thread_id", "checkpoint_ns", "checkpoint_id", "parent_checkpoint_id", "checkpoint_type",
      "checkpoint_blob", "metadata_type", "metadata_blob", "created_at"],
    keys: ["thread_id", "checkpoint_ns", "checkpoint_id"],
  },
  {
    name: "langgraph_checkpoint_writes",
    columns: ["thread_id", "checkpoint_ns", "checkpoint_id", "task_id", "write_idx", "channel",
      "value_type", "value_blob", "created_at"],
    keys: ["thread_id", "checkpoint_ns", "checkpoint_id", "task_id", "write_idx"],
  },
  {
    name: "langgraph_checkpoint_blobs",
    columns: ["thread_id", "checkpoint_ns", "channel", "version", "value_type", "value_blob"],
    keys: ["thread_id", "checkpoint_ns", "channel", "version"],
  },
] as const;

type Table = (typeof CHECKPOINT_TABLES)[number];
type Row = Record<string, SQLOutputValue>;

function existsAsTable(database: DatabaseSync, name: string): boolean {
  return database.prepare("SELECT 1 FROM sqlite_schema WHERE name = ? AND type = 'table'").get(name) !== undefined;
}

function alreadyImported(target: DatabaseSync): boolean {
  if (!existsAsTable(target, IMPORT_TABLE)) return false;
  const versions = target.prepare("SELECT version FROM unified_checkpoint_import ORDER BY version LIMIT 2").all();
  if (versions.length === 0) return false;
  if (versions.length !== 1 || versions[0]?.version !== IMPORT_VERSION) {
    throw new Error("Unsupported unified graph checkpoint import version.");
  }
  return true;
}

function assertDistinctFile(target: DatabaseSync, sourcePath: string): void {
  const destination = target.location();
  if (destination === null) return;
  const source = statSync(sourcePath, { bigint: true });
  const output = statSync(destination, { bigint: true });
  if ((source.ino !== 0n && source.ino === output.ino && source.dev === output.dev)
    || path.relative(realpathSync.native(sourcePath), realpathSync.native(destination)) === "") {
    throw new Error("The unified and dedicated graph checkpoint databases must be different files.");
  }
}

function assertEmpty(target: DatabaseSync, table: Table): void {
  if (target.prepare("SELECT 1 FROM " + table.name + " LIMIT 1").get() !== undefined) {
    throw new Error("Dedicated graph checkpoint database contains unverified data: " + table.name);
  }
}

function equality(left: SQLOutputValue, right: SQLOutputValue | undefined): boolean {
  if (left instanceof Uint8Array) {
    return right instanceof Uint8Array
      && Buffer.from(left.buffer, left.byteOffset, left.byteLength)
        .equals(Buffer.from(right.buffer, right.byteOffset, right.byteLength));
  }
  return left === right;
}

function value(row: Row, column: string): SQLOutputValue {
  const entry = row[column];
  if (entry === undefined) throw new Error("Missing graph checkpoint column: " + column);
  return entry;
}

function count(database: DatabaseSync, table: Table): bigint {
  const statement = database.prepare("SELECT COUNT(*) AS total FROM " + table.name);
  statement.setReadBigInts(true);
  const total = statement.get()?.total;
  if (typeof total !== "bigint") throw new Error("Could not verify graph checkpoint row count.");
  return total;
}

function copyAndVerify(source: DatabaseSync, target: DatabaseSync, table: Table): void {
  const columns = table.columns.join(", ");
  const select = source.prepare("SELECT " + columns + " FROM " + table.name);
  select.setReadBigInts(true);
  // SQLite reads an empty BLOB as a zero-length view whose native pointer can
  // bind back as SQL NULL. Validate blob type, then rebuild that exact empty value.
  const insert = target.prepare("INSERT INTO " + table.name + " (" + columns + ") VALUES ("
    + table.columns.map(column => column.endsWith("_blob") ? "COALESCE(?, zeroblob(0))" : "?").join(", ") + ")");
  const find = target.prepare("SELECT " + columns + " FROM " + table.name + " WHERE "
    + table.keys.map(key => key + " = ?").join(" AND "));
  find.setReadBigInts(true);
  let copied = 0n;
  for (const row of select.iterate()) {
    const original = table.columns.map(column => {
      const entry = value(row, column);
      if (column.endsWith("_blob") && !(entry instanceof Uint8Array)) {
        throw new Error("Invalid graph checkpoint blob: " + column);
      }
      return entry;
    });
    const change = insert.run(...original).changes;
    if (change !== 1 && change !== 1n) throw new Error("Graph checkpoint import did not insert exactly one row.");
    const saved = find.get(...table.keys.map(key => value(row, key)));
    if (saved === undefined || !table.columns.every((column, index) => equality(original[index]!, saved[column]))) {
      throw new Error("Graph checkpoint import byte verification failed: " + table.name);
    }
    copied += 1n;
  }
  if (count(source, table) !== copied || count(target, table) !== copied) {
    throw new Error("Graph checkpoint import count mismatch: " + table.name);
  }
}

/**
 * Copies the last unified checkpoint snapshot once. The original never receives
 * any DDL or writes. A distinct destination file owns all future checkpoints.
 * Run before admitting any checkpoint requests.
 */
export function migrateUnifiedGraphCheckpoints(target: DatabaseSync, sourcePath: string): void {
  if (alreadyImported(target)) return;
  assertDistinctFile(target, sourcePath);
  const source = new DatabaseSync(sourcePath, { readOnly: true });
  try {
    source.exec("BEGIN");
    target.exec("BEGIN IMMEDIATE");
    try {
      if (!alreadyImported(target)) {
        for (const table of CHECKPOINT_TABLES) assertEmpty(target, table);
        const [checkpoints, writes, blobs] = CHECKPOINT_TABLES;
        for (const table of [checkpoints, writes]) {
          if (!existsAsTable(source, table.name)) {
            throw new Error("Unified graph checkpoint database is missing " + table.name + ".");
          }
        }
        const hasBlobs = existsAsTable(source, blobs.name);
        if (!hasBlobs && (
          source.prepare("SELECT 1 FROM langgraph_checkpoints WHERE checkpoint_type LIKE 'channels-v1:%' LIMIT 1").get() !== undefined
          || source.prepare("SELECT 1 FROM langgraph_checkpoint_writes WHERE value_type = 'channel-ref-v1' LIMIT 1").get() !== undefined
        )) {
          throw new Error("Unified graph checkpoint database has references but no channel blob table.");
        }
        for (const table of hasBlobs ? CHECKPOINT_TABLES : [checkpoints, writes]) {
          copyAndVerify(source, target, table);
        }
        target.exec("CREATE TABLE IF NOT EXISTS unified_checkpoint_import (version INTEGER PRIMARY KEY, applied_at TEXT NOT NULL)");
        const marker = target.prepare("INSERT INTO unified_checkpoint_import VALUES (?, ?)")
          .run(IMPORT_VERSION, new Date().toISOString());
        if ((marker.changes !== 1 && marker.changes !== 1n) || !alreadyImported(target)) {
          throw new Error("Unified graph checkpoint import marker could not be committed.");
        }
      }
      source.exec("COMMIT");
      target.exec("COMMIT");
    } catch (error) {
      try {
        target.exec("ROLLBACK");
      } catch (rollbackError) {
        throw new AggregateError([error, rollbackError], "Unified graph checkpoint import and rollback failed.", { cause: rollbackError });
      }
      throw error;
    }
  } finally {
    source.close();
  }
}
