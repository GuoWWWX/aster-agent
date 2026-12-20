import { createRequire } from "node:module";
import { mkdirSync, existsSync, statSync } from "node:fs";
import path from "node:path";
import { performance } from "node:perf_hooks";

import { DatabaseMigrationRunner } from "./database-migration-runner.js";
import { LANGGRAPH_CHECKPOINT_BLOBS_SCHEMA } from "./langgraph-checkpoint-schema.js";
import { migrateUnifiedGraphCheckpoints } from "./dedicated-checkpoint-migration.js";
import {
  CHECKPOINT_CHANNEL_REFERENCE_TYPE,
  CHECKPOINT_LIST_KEY_PAGE_SIZE,
  type CheckpointArguments,
  type CheckpointBytes,
  type CheckpointChannels,
  type CheckpointKey,
  type CheckpointKeyPage,
  type CheckpointLookup,
  type CheckpointOperation,
  type CheckpointPendingBytes,
  type CheckpointPendingWrite,
  type CheckpointRecord,
  type CheckpointResult,
  type CheckpointStorage,
  type CheckpointThread,
  type CheckpointWrite,
} from "./checkpoint-storage-types.js";

type SqliteModule = typeof import("node:sqlite");
type SqliteDatabase = InstanceType<SqliteModule["DatabaseSync"]>;
type DatabaseRow = Record<string, unknown>;
type CheckpointWriteCommand = { operation: () => void; resolve: () => void; reject: (error: Error) => void };

const requireNodeBuiltin = createRequire(__filename);
const { DatabaseSync } = requireNodeBuiltin("node:sqlite") as SqliteModule;
const MAX_CHECKPOINT_WRITES_PER_COMMIT = 8;
const CHECKPOINT_WRITE_BUDGET_MS = 8;

function asString(row: DatabaseRow, key: string): string {
  const value = row[key];
  if (typeof value !== "string") throw new Error(`Checkpoint column ${key} is invalid.`);
  return value;
}

function asBytes(row: DatabaseRow, key: string): Uint8Array {
  const value = row[key];
  if (!(value instanceof Uint8Array)) throw new Error(`Checkpoint column ${key} is not a blob.`);
  return value;
}

function transaction(database: SqliteDatabase, operation: () => void): void {
  database.exec("BEGIN IMMEDIATE;");
  try {
    operation();
    database.exec("COMMIT;");
  } catch (error) {
    try {
      database.exec("ROLLBACK;");
    } catch (rollbackError) {
      throw new AggregateError([error, rollbackError], "LangGraph Checkpoint transaction could not be rolled back.", { cause: rollbackError });
    }
    throw error;
  }
}

function operationError(error: unknown): Error {
  return error instanceof Error ? error : new Error("Checkpoint storage operation failed.", { cause: error });
}

function assertDistinctDatabaseFiles(target: string, source: string): void {
  const normalized = (file: string): string => process.platform === "win32" ? path.resolve(file).toLowerCase() : path.resolve(file);
  if (target === ":memory:" || source === ":memory:" || normalized(target) === normalized(source)) {
    throw new Error("The Graph checkpoint experiment must use a separate database file.");
  }
  if (existsSync(target) && existsSync(source)) {
    const left = statSync(target, { bigint: true }), right = statSync(source, { bigint: true });
    if (left.ino !== 0n && left.ino === right.ino && left.dev === right.dev) {
      throw new Error("The source and Graph checkpoint database refer to the same file.");
    }
  }
}

/** Sole SQLite owner for one Graph checkpoint store. Values entering it have already been serialized. */
export class SqliteCheckpointStorage implements CheckpointStorage {
  private readonly database: SqliteDatabase;
  private readonly responseByteLimit: number;
  private closed = false;
  private readonly checkpointWrites: CheckpointWriteCommand[] = [];
  private checkpointWriteTimer: NodeJS.Immediate | undefined;
  private readonly operations: { [K in CheckpointOperation]: (input: CheckpointArguments<K>) => CheckpointResult<K> | Promise<CheckpointResult<K>> } = {
    read: input => this.read(input),
    listKeys: input => this.listKeys(input),
    hasChannels: input => this.hasChannels(input),
    readChannels: input => this.readChannels(input),
    put: async input => { await this.put(input); return null; },
    putWrites: async input => { await this.putWrites(input); return null; },
    deleteThreads: async input => { await this.deleteThreads(input.threadIds); return null; },
  };

  public constructor(
    databasePath: string,
    options: { initializeSchema?: boolean; legacySourcePath?: string; workerByteLimit?: number } = {},
  ) {
    this.responseByteLimit = options.workerByteLimit ?? Infinity;
    if (options.legacySourcePath !== undefined) assertDistinctDatabaseFiles(databasePath, options.legacySourcePath);
    if (databasePath !== ":memory:") {
      mkdirSync(path.dirname(path.resolve(databasePath)), { recursive: true });
    }
    this.database = new DatabaseSync(databasePath);
    this.database.exec("PRAGMA foreign_keys = ON;");
    if (databasePath !== ":memory:") this.database.exec("PRAGMA journal_mode = WAL;");
    try {
      if (options.initializeSchema === false) {
        this.assertSchemaExists();
      } else {
        new DatabaseMigrationRunner(this.database).run([
        {
          name: "langgraph-checkpoint-v1",
          up: (database) => {
            database.exec(`
              CREATE TABLE IF NOT EXISTS langgraph_checkpoints (
                thread_id TEXT NOT NULL,
                checkpoint_ns TEXT NOT NULL,
                checkpoint_id TEXT NOT NULL,
                parent_checkpoint_id TEXT,
                checkpoint_type TEXT NOT NULL,
                checkpoint_blob BLOB NOT NULL,
                metadata_type TEXT NOT NULL,
                metadata_blob BLOB NOT NULL,
                created_at TEXT NOT NULL,
                PRIMARY KEY (thread_id, checkpoint_ns, checkpoint_id)
              );
              CREATE INDEX IF NOT EXISTS langgraph_checkpoints_thread_order
                ON langgraph_checkpoints(thread_id, checkpoint_ns, checkpoint_id DESC);
              CREATE TABLE IF NOT EXISTS langgraph_checkpoint_writes (
                thread_id TEXT NOT NULL,
                checkpoint_ns TEXT NOT NULL,
                checkpoint_id TEXT NOT NULL,
                task_id TEXT NOT NULL,
                write_idx INTEGER NOT NULL,
                channel TEXT NOT NULL,
                value_type TEXT NOT NULL,
                value_blob BLOB NOT NULL,
                created_at TEXT NOT NULL,
                PRIMARY KEY (thread_id, checkpoint_ns, checkpoint_id, task_id, write_idx),
                FOREIGN KEY (thread_id, checkpoint_ns, checkpoint_id)
                  REFERENCES langgraph_checkpoints(thread_id, checkpoint_ns, checkpoint_id)
                  ON DELETE CASCADE
              );
              CREATE INDEX IF NOT EXISTS langgraph_checkpoint_writes_order
                ON langgraph_checkpoint_writes(thread_id, checkpoint_ns, checkpoint_id, task_id, write_idx);
            `);
          },
          version: 1,
        },
        {
          name: "langgraph-writes-before-checkpoint",
          up: (database) => {
            database.exec(`
              DROP TABLE IF EXISTS langgraph_checkpoint_writes_v2;
              CREATE TABLE langgraph_checkpoint_writes_v2 (
                thread_id TEXT NOT NULL,
                checkpoint_ns TEXT NOT NULL,
                checkpoint_id TEXT NOT NULL,
                task_id TEXT NOT NULL,
                write_idx INTEGER NOT NULL,
                channel TEXT NOT NULL,
                value_type TEXT NOT NULL,
                value_blob BLOB NOT NULL,
                created_at TEXT NOT NULL,
                PRIMARY KEY (thread_id, checkpoint_ns, checkpoint_id, task_id, write_idx)
              );
              INSERT INTO langgraph_checkpoint_writes_v2
                (thread_id, checkpoint_ns, checkpoint_id, task_id, write_idx,
                 channel, value_type, value_blob, created_at)
              SELECT thread_id, checkpoint_ns, checkpoint_id, task_id, write_idx,
                     channel, value_type, value_blob, created_at
              FROM langgraph_checkpoint_writes;
              DROP TABLE langgraph_checkpoint_writes;
              ALTER TABLE langgraph_checkpoint_writes_v2 RENAME TO langgraph_checkpoint_writes;
              CREATE INDEX langgraph_checkpoint_writes_order
                ON langgraph_checkpoint_writes(
                  thread_id, checkpoint_ns, checkpoint_id, task_id, write_idx
                );
            `);
          },
          version: 2,
        },
        {
          name: "langgraph-versioned-channel-blobs",
          version: 3,
          up: database => { database.exec(LANGGRAPH_CHECKPOINT_BLOBS_SCHEMA); },
        },
        ]);
      }
      if (options.legacySourcePath !== undefined) migrateUnifiedGraphCheckpoints(this.database, options.legacySourcePath);
    } catch (error) {
      this.database.close();
      throw error;
    }
  }

  private assertSchemaExists(): void {
    const rows = this.database.prepare(
      `SELECT name FROM sqlite_master
       WHERE type = 'table' AND name IN (
         'langgraph_checkpoints', 'langgraph_checkpoint_writes', 'langgraph_checkpoint_blobs'
       )`,
    ).all() as DatabaseRow[];
    const tableNames = new Set(rows.map((row) => asString(row, "name")));
    if (
      !tableNames.has("langgraph_checkpoints")
      || !tableNames.has("langgraph_checkpoint_writes")
      || !tableNames.has("langgraph_checkpoint_blobs")
    ) {
      throw new Error("The unified Aster database is missing LangGraph checkpoint tables.");
    }
  }

  public async request<K extends CheckpointOperation>(operation: K, input: CheckpointArguments<K>): Promise<CheckpointResult<K>> {
    if (this.closed) throw new Error("Checkpoint saver is closed.");
    return await this.operations[operation](input);
  }

  public close(): void {
    if (this.closed) return;
    this.closed = true;
    if (this.checkpointWriteTimer !== undefined) clearImmediate(this.checkpointWriteTimer);
    for (const write of this.checkpointWrites.splice(0)) write.reject(new Error("Checkpoint saver is closed."));
    this.database.close();
  }

  /** Bound each synchronous WAL transaction; leave later requests queued in FIFO order. */
  private writeCheckpoint(operation: () => void): Promise<void> {
    if (this.closed) return Promise.reject(new Error("Checkpoint saver is closed."));
    return new Promise((resolve, reject) => {
      this.checkpointWrites.push({ operation, resolve, reject });
      this.scheduleCheckpointWrites();
    });
  }

  private scheduleCheckpointWrites(): void {
    if (this.checkpointWriteTimer !== undefined || this.checkpointWrites.length === 0) return;
    this.checkpointWriteTimer = setImmediate(() => {
      this.checkpointWriteTimer = undefined;
      const available = Math.min(this.checkpointWrites.length, MAX_CHECKPOINT_WRITES_PER_COMMIT);
      const failures = new Map<CheckpointWriteCommand, Error>();
      const budgetEnds = performance.now() + CHECKPOINT_WRITE_BUDGET_MS;
      let processed = 0;
      try {
        transaction(this.database, () => {
          while (processed < available && (processed === 0 || performance.now() < budgetEnds)) {
            const write = this.checkpointWrites[processed]!;
            processed += 1;
            this.database.exec("SAVEPOINT checkpoint_write;");
            try {
              write.operation();
              this.database.exec("RELEASE checkpoint_write;");
            } catch (error) {
              this.database.exec("ROLLBACK TO checkpoint_write; RELEASE checkpoint_write;");
              failures.set(write, operationError(error));
            }
          }
        });
      } catch (error) {
        // Failed transactions must not make a queued request appear successful.
        // Reject this selected cohort; anything beyond it has not been started.
        for (const write of this.checkpointWrites.splice(0, available)) write.reject(operationError(error));
        this.scheduleCheckpointWrites();
        return;
      }
      for (const write of this.checkpointWrites.splice(0, processed)) {
        const failure = failures.get(write);
        if (failure !== undefined) write.reject(failure);
        else write.resolve();
      }
      this.scheduleCheckpointWrites();
    });
  }

  private read(input: CheckpointLookup): CheckpointRecord | null {
    const { threadId, namespace, checkpointId } = input;
    const row = checkpointId === undefined
      ? this.database.prepare(
        `SELECT * FROM langgraph_checkpoints WHERE thread_id = ? AND checkpoint_ns = ?
         ORDER BY checkpoint_id DESC LIMIT 1`,
      ).get(threadId, namespace) as DatabaseRow | undefined
      : this.database.prepare(
        "SELECT * FROM langgraph_checkpoints WHERE thread_id = ? AND checkpoint_ns = ? AND checkpoint_id = ?",
      ).get(threadId, namespace, checkpointId) as DatabaseRow | undefined;
    if (row === undefined) return null;
    const id = asString(row, "checkpoint_id");
    const parentCheckpointId = row.parent_checkpoint_id === null ? null : asString(row, "parent_checkpoint_id");
    const checkpoint = { type: asString(row, "checkpoint_type"), value: asBytes(row, "checkpoint_blob") };
    const metadata = { type: asString(row, "metadata_type"), value: asBytes(row, "metadata_blob") };
    let bytes = this.budgeted(this.budgeted(0, checkpoint), metadata);
    const statement = this.database.prepare(
      `SELECT task_id, channel, value_type, value_blob FROM langgraph_checkpoint_writes
       WHERE thread_id = ? AND checkpoint_ns = ? AND checkpoint_id = ?
       ORDER BY task_id ASC, write_idx ASC`,
    );
    const pending: CheckpointPendingBytes[] = [];
    for (const write of statement.iterate(threadId, namespace, id) as Iterable<DatabaseRow>) {
      const channel = asString(write, "channel");
      const taskId = asString(write, "task_id");
      const value = this.resolveChannelValue(input, channel, write);
      bytes = this.budgeted(bytes + taskId.length * 2 + channel.length * 2, value);
      pending.push({ ...value, taskId, channel });
    }
    return { threadId, namespace, checkpointId: id, parentCheckpointId, checkpoint, metadata, pending };
  }

  private listKeys(input: CheckpointKeyPage): readonly CheckpointKey[] {
    const conditions: string[] = []; const values: Array<string | number> = [];
    for (const [column, value] of [
      ["thread_id", input.threadId], ["checkpoint_ns", input.namespace], ["checkpoint_id", input.checkpointId],
    ] as const) {
      if (value !== undefined) { conditions.push(`${column} = ?`); values.push(value); }
    }
    if (input.beforeCheckpointId !== undefined) {
      conditions.push("checkpoint_id < ?"); values.push(input.beforeCheckpointId);
    }
    if (input.cursor !== undefined) {
      const { checkpointId, threadId, namespace } = input.cursor;
      conditions.push("(checkpoint_id < ? OR (checkpoint_id = ? AND (thread_id > ? OR (thread_id = ? AND checkpoint_ns > ?))))");
      values.push(checkpointId, checkpointId, threadId, threadId, namespace);
    }
    const where = conditions.length === 0 ? "" : `WHERE ${conditions.join(" AND ")}`;
    values.push(CHECKPOINT_LIST_KEY_PAGE_SIZE);
    const rows = this.database.prepare(
      `SELECT thread_id, checkpoint_ns, checkpoint_id FROM langgraph_checkpoints ${where}
       ORDER BY checkpoint_id DESC, thread_id ASC, checkpoint_ns ASC LIMIT ?`,
    ).all(...values) as DatabaseRow[];
    return rows.map(row => ({ threadId: asString(row, "thread_id"), namespace: asString(row, "checkpoint_ns"), checkpointId: asString(row, "checkpoint_id") }));
  }

  private hasChannels(input: CheckpointChannels): readonly boolean[] {
    const exists = this.database.prepare(
      `SELECT 1 FROM langgraph_checkpoint_blobs
       WHERE thread_id = ? AND checkpoint_ns = ? AND channel = ? AND version = ?`,
    );
    return input.keys.map(key => exists.get(input.threadId, input.namespace, key.channel, key.version) !== undefined);
  }

  private readChannels(input: CheckpointChannels): readonly CheckpointBytes[] {
    let bytes = 0;
    return input.keys.map(({ channel, version }) => {
      const row = this.channelRow(input, channel, version);
      if (row === undefined) throw new Error("Checkpoint channel data is missing.");
      const value = this.resolveChannelValue(input, channel, row);
      bytes = this.budgeted(bytes, value);
      return value;
    });
  }

  private channelRow(input: CheckpointThread, channel: string, version: string): DatabaseRow | undefined {
    return this.database.prepare(
      `SELECT value_type, value_blob FROM langgraph_checkpoint_blobs
       WHERE thread_id = ? AND checkpoint_ns = ? AND channel = ? AND version = ?`,
    ).get(input.threadId, input.namespace, channel, version);
  }

  private resolveChannelValue(input: CheckpointThread, channel: string, row: DatabaseRow): CheckpointBytes {
    const type = asString(row, "value_type");
    const value = asBytes(row, "value_blob");
    if (type !== CHECKPOINT_CHANNEL_REFERENCE_TYPE) return { type, value };
    const source = this.channelRow(input, channel, new TextDecoder().decode(value));
    if (source === undefined || asString(source, "value_type") === CHECKPOINT_CHANNEL_REFERENCE_TYPE) {
      throw new Error("Checkpoint channel reference is invalid.");
    }
    return { type: asString(source, "value_type"), value: asBytes(source, "value_blob") };
  }

  private budgeted(previous: number, value: CheckpointBytes): number {
    const total = previous + 128 + value.type.length * 2 + value.value.byteLength;
    if (total > this.responseByteLimit) throw new Error("Checkpoint read exceeds the Worker response byte budget.");
    return total;
  }

  private put(input: CheckpointWrite): Promise<void> {
    return this.writeCheckpoint(() => {
      const insertBlob = this.database.prepare(
        `INSERT OR IGNORE INTO langgraph_checkpoint_blobs
         (thread_id, checkpoint_ns, channel, version, value_type, value_blob)
         VALUES (?, ?, ?, ?, ?, ?)`,
      );
      for (const blob of input.blobs) {
        insertBlob.run(input.threadId, input.namespace, blob.channel, blob.version, blob.type, blob.value);
      }
      this.database.prepare(
        `INSERT INTO langgraph_checkpoints
           (thread_id, checkpoint_ns, checkpoint_id, parent_checkpoint_id,
            checkpoint_type, checkpoint_blob, metadata_type, metadata_blob, created_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
         ON CONFLICT(thread_id, checkpoint_ns, checkpoint_id) DO UPDATE SET
           parent_checkpoint_id = excluded.parent_checkpoint_id,
           checkpoint_type = excluded.checkpoint_type,
           checkpoint_blob = excluded.checkpoint_blob,
           metadata_type = excluded.metadata_type,
           metadata_blob = excluded.metadata_blob,
           created_at = excluded.created_at`,
      ).run(input.threadId, input.namespace, input.checkpointId, input.parentCheckpointId,
        input.checkpoint.type, input.checkpoint.value, input.metadata.type, input.metadata.value, new Date().toISOString());
    });
  }

  private putWrites(input: CheckpointPendingWrite): Promise<void> {
    return this.writeCheckpoint(() => {
      const statement = this.database.prepare(
        `INSERT INTO langgraph_checkpoint_writes
           (thread_id, checkpoint_ns, checkpoint_id, task_id, write_idx,
            channel, value_type, value_blob, created_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
         ON CONFLICT(thread_id, checkpoint_ns, checkpoint_id, task_id, write_idx) DO UPDATE SET
           channel = excluded.channel,
           value_type = excluded.value_type,
           value_blob = excluded.value_blob,
           created_at = excluded.created_at
         WHERE excluded.write_idx < 0`,
      );
      const now = new Date().toISOString();
      for (const write of input.writes) {
        statement.run(input.threadId, input.namespace, input.checkpointId, input.taskId,
          write.mappedIndex, write.channel, write.type, write.value, now);
      }
    });
  }

  /** Older installations can retain unfinished graph state in the unified database. */
  public async deleteThreads(threadIds: readonly string[]): Promise<void> {
    if (this.closed) throw new Error("Checkpoint saver is closed.");
    if (threadIds.length === 0) return;
    if (threadIds.some(id => id.length === 0 || id.length > 512)) {
      throw new Error("Invalid checkpoint thread ID.");
    }
    return this.writeCheckpoint(() => {
      const deleteWrites = this.database.prepare("DELETE FROM langgraph_checkpoint_writes WHERE thread_id = ?");
      const deleteCheckpoints = this.database.prepare("DELETE FROM langgraph_checkpoints WHERE thread_id = ?");
      const deleteBlobs = this.database.prepare("DELETE FROM langgraph_checkpoint_blobs WHERE thread_id = ?");
      for (const threadId of threadIds) {
        deleteWrites.run(threadId);
        deleteCheckpoints.run(threadId);
        deleteBlobs.run(threadId);
      }
    });
  }
}
