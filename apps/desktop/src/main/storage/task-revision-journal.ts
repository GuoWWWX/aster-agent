import { createHash } from "node:crypto";
import { closeSync, fstatSync, fsyncSync, ftruncateSync, lstatSync, mkdirSync, openSync, readSync, writeSync } from "node:fs";
import path from "node:path";
import type { DatabaseSync } from "node:sqlite";
import { z } from "zod";
import { taskContextSchema, type TaskContext } from "@agent/protocol";
import type { ConversationDirectories } from "./conversation-directories.js";

const indexFields = taskContextSchema.pick({
  id: true, revision: true, ownerConversationId: true, updatedAt: true, status: true,
  mergedIntoId: true, teamInstanceId: true, workItemId: true, projectId: true,
});
const metadata = indexFields.strip();
const recordSchema = z.object({ version: z.literal(1), owner: z.string().uuid(), task: taskContextSchema });
const pointerSchema = indexFields.extend({
  offset: z.number().int().nonnegative(), length: z.number().int().positive().max(1_048_576),
  sha256: z.string().length(64),
});

function readBytes(fd: number, offset: number, length: number): Buffer {
  const bytes = Buffer.alloc(length);
  let read = 0;
  while (read < length) {
    const n = readSync(fd, bytes, read, length - read, offset + read);
    if (!n) throw new Error("Truncated task journal.");
    read += n;
  }
  return bytes;
}

type Pointer = z.infer<typeof pointerSchema>;

const digest = (bytes: Buffer) => createHash("sha256").update(bytes).digest("hex");

function copyTask(task: TaskContext): TaskContext {
  return task.keywords ? { ...task, keywords: [...task.keywords] } : { ...task };
}

/** The existing SQLite transaction publishes a revision only after its bytes are
 * durable and verified. Readers never consume an uncommitted suffix. */
export class TaskRevisionJournal {
  constructor(private readonly db: DatabaseSync, private readonly directories: ConversationDirectories | null) {}

  private open(owner: string, mode: "read" | "create" | "update"): number {
    if (!this.directories) throw new Error("Task journal directory unavailable.");
    const dir = this.directories.resolve(owner);
    let parent = this.directories.root;
    for (const component of path.relative(parent, dir).split(path.sep)) {
      parent = path.join(parent, component);
      const entry = lstatSync(parent, { throwIfNoEntry: false });
      if (entry && !entry.isDirectory()) throw new Error("Invalid conversation directory for task journal.");
    }
    if (mode === "create") mkdirSync(dir, { recursive: true });
    const file = path.join(dir, "tasks.jsonl");
    const stat = lstatSync(file, { throwIfNoEntry: false });
    if (stat && (!stat.isFile() || stat.nlink !== 1)) throw new Error("Invalid task journal file.");
    // Windows append handles cannot truncate a rolled-back first write.
    return openSync(file, mode === "read" ? "r" : mode === "create" && !stat ? "wx+" : "r+", 0o600);
  }

  // List results are projections of immutable revisions. A new revision or
  // checksum changes the key. Detail reads and migration always check disk.
  private readonly listed = new Map<string, TaskContext>();

  forList(json: string): TaskContext {
    if (!this.directories) return this.read(json);
    const task = this.listed.get(json);
    if (!task) return this.read(json);
    this.listed.delete(json);
    this.listed.set(json, task);
    return copyTask(task);
  }

  read(json: string): TaskContext {
    const stored: unknown = JSON.parse(json);
    if (!this.directories) return taskContextSchema.parse(stored);
    this.listed.delete(json);
    const ref = pointerSchema.parse(stored);
    const fd = this.open(ref.ownerConversationId, "read");
    try { return this.readAt(fd, json, ref); }
    finally { closeSync(fd); }
  }

  private readAt(fd: number, json: string, ref: Pointer): TaskContext {
    const bytes = readBytes(fd, ref.offset, ref.length);
    if (digest(bytes) !== ref.sha256) throw new Error("Task journal checksum mismatch.");
    const record = recordSchema.parse(JSON.parse(bytes.toString("utf8")));
    if (record.owner !== ref.ownerConversationId
      || JSON.stringify(metadata.parse(record.task)) !== JSON.stringify(metadata.parse(ref))) {
      throw new Error("Task journal index mismatch.");
    }
    const task = record.task;
    this.listed.set(json, copyTask(task));
    if (this.listed.size > 512) this.listed.delete(this.listed.keys().next().value!);
    return task;
  }

  // Search order is irrelevant: SQL sorts the matched revisions. Visit cache
  // hits first so a scan larger than the cache cannot evict its own next hits.
  *forSearch(payloads: readonly string[]): Generator<TaskContext> {
    const pending = new Map<string, { json: string; ref: Pointer }[]>();
    for (const json of payloads) {
      if (!this.directories || this.listed.has(json)) {
        yield this.forList(json);
        continue;
      }
      const ref = pointerSchema.parse(JSON.parse(json));
      const group = pending.get(ref.ownerConversationId) ?? [];
      group.push({ json, ref });
      pending.set(ref.ownerConversationId, group);
    }
    for (const [owner, group] of pending) {
      // Release each handle before yielding to the desktop event loop.
      for (let i = 0; i < group.length; i += 16) {
        const fd = this.open(owner, "read");
        let tasks: TaskContext[];
        try { tasks = group.slice(i, i + 16).map(({ json, ref }) => this.readAt(fd, json, ref)); }
        finally { closeSync(fd); }
        yield* tasks;
      }
    }
  }

  append(task: TaskContext, migrating = false): string {
    if (!this.directories) return JSON.stringify(task);
    const { ownerConversationId } = task;
    // Serialize appenders with the surrounding SQLite write transaction, even on the first revision.
    this.db.exec("UPDATE task_activity SET revision=revision WHERE 0");
    const row = this.db.prepare(`SELECT payload_json FROM task_activity
      WHERE kind='revision' AND container_id=? ORDER BY sequence DESC LIMIT 1`).get(ownerConversationId);
    const last = row && pointerSchema.parse(JSON.parse(String(row.payload_json)));
    const offset = last ? last.offset + last.length : 0;
    const prefix = Buffer.from('{"version":1,"owner":"' + ownerConversationId + '","task":');
    const bytes = Buffer.from(JSON.stringify({ version: 1, owner: ownerConversationId, task }) + "\n");
    const ref = JSON.stringify({ ...metadata.parse(task), offset, length: bytes.length, sha256: digest(bytes) });
    const fd = this.open(ownerConversationId, last ? "update" : "create");
    try {
      const size = fstatSync(fd).size;
      if (size < offset) throw new Error("Truncated task journal.");
      if (size > offset) {
        // The previous transaction may have rolled back after writing this file.
        // Never adopt or truncate an unrelated file.
        const tail = readBytes(fd, offset, Math.min(bytes.length, size - offset));
        if (bytes.equals(tail)) {
          // A retry after a rolled-back migration can reuse the exact bytes.
          fsyncSync(fd);
          return ref;
        }
        const incomplete = tail.length < bytes.length && bytes.subarray(0, tail.length).equals(tail);
        if (!tail.subarray(0, prefix.length).equals(prefix) || (migrating && !incomplete)) {
          throw new Error("Unexpected task journal suffix.");
        }
        ftruncateSync(fd, offset);
      }
      let written = 0;
      while (written < bytes.length) {
        const n = writeSync(fd, bytes, written, bytes.length - written, offset + written);
        if (!n) throw new Error("Incomplete task journal write.");
        written += n;
      }
      fsyncSync(fd);
      if (!bytes.equals(readBytes(fd, offset, bytes.length))) throw new Error("Task journal write verification failed.");
      return ref;
    } finally { closeSync(fd); }
  }

  migrate(): void {
    this.db.exec("CREATE INDEX task_file_tail ON task_activity(container_id, sequence DESC) WHERE kind='revision'");
    if (!this.directories) return;
    const page = this.db.prepare(`SELECT sequence, task_id, revision, payload_json FROM task_activity
      WHERE kind='revision' AND sequence > ? ORDER BY sequence LIMIT 128`);
    const update = this.db.prepare("UPDATE task_activity SET container_id=?, payload_json=? WHERE sequence=?");
    let cursor = 0;
    for (;;) {
      const rows = page.all(cursor);
      if (!rows.length) break;
      for (const row of rows) {
        const task = taskContextSchema.parse(JSON.parse(String(row.payload_json)));
        if (task.id !== row.task_id || task.revision !== row.revision) throw new Error("Task revision identity mismatch.");
        const ref = this.append(task, true);
        if (JSON.stringify(this.read(ref)) !== JSON.stringify(task)) throw new Error("Task migration verification failed.");
        cursor = Number(row.sequence);
        update.run(task.ownerConversationId, ref, cursor);
      }
    }
  }
}
