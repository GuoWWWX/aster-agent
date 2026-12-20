import { createHash, randomUUID } from "node:crypto";
import { closeSync, existsSync, fstatSync, openSync, readSync, renameSync, rmSync } from "node:fs";
import { DatabaseSync } from "node:sqlite";
import type { ThreadLog } from "./thread-log.js";
import {
  sameThreadLogSource, threadLogEventSchema, threadLogHeaderSchema, threadLogSourceSignature,
  type ThreadLogEvent, type ThreadLogSourceSignature,
} from "./thread-log-contracts.js";
import { threadLogStartupStateSchema } from "./conversation-storage-contracts.js";

type Checkpoint = NonNullable<ReturnType<ThreadLog["readLatestStateCheckpoint"]>>;
type Entry = {
  id: string;
  source: ThreadLogSourceSignature;
  bytes: number;
  eventId: string;
  digest: string;
  projectId: string | null;
  parentId: string | null;
  threadKind: string;
  title: string;
  sortOrder: number;
  pinned: number;
  archivedAt: string | null;
  updatedAt: string;
};

const MAX_CHECKPOINT_BYTES = 1_048_576 + 1024;
const MAX_PREFETCH_BYTES = 16 * 1024 * 1024;
const digest = (text: string) => createHash("sha256").update(text).digest("hex");

/** Disposable catalog. Only the validated final JSONL record supplies restart data. */
export class ConversationStartupIndex {
  private entries = new Map<string, Entry>();

  public constructor(private readonly filename: string) {}

  public load(log: ThreadLog, ids: readonly string[]): Map<string, Checkpoint> {
    const hits = new Map<string, Checkpoint>();
    this.entries.clear();
    if (!existsSync(this.filename)) return hits;
    const wanted = new Set(ids);
    let remaining = MAX_PREFETCH_BYTES;
    try {
      const db = new DatabaseSync(this.filename, { readOnly: true });
      try {
        for (const row of db.prepare(
          "SELECT id, signature, event_id, checkpoint_bytes FROM catalog ORDER BY pinned DESC, sort_order, updated_at DESC",
        ).iterate()) {
          if (typeof row.id !== "string" || !wanted.has(row.id) || typeof row.checkpoint_bytes !== "number"
            || row.checkpoint_bytes > remaining || typeof row.event_id !== "string" || typeof row.signature !== "string") continue;
          const checkpoint = readFinalCheckpoint(log, row.id, row.signature, row.event_id, row.checkpoint_bytes);
          if (checkpoint === null) continue;
          hits.set(row.id, checkpoint);
          remaining -= row.checkpoint_bytes;
          this.remember(checkpoint.event, checkpoint.source, JSON.stringify(checkpoint.event.payload));
        }
      } finally { db.close(); }
    } catch {
      // The cache may be absent, stale or damaged. The caller will replay the actual logs.
      hits.clear();
      this.entries.clear();
    }
    return hits;
  }

  public unchanged(log: ThreadLog, id: string, serialized: string): boolean {
    const entry = this.entries.get(id);
    if (!entry) return false;
    if (entry.digest === digest(serialized) && sameThreadLogSource(entry.source, log.getSourceSignature(id))) return true;
    this.entries.delete(id);
    return false;
  }

  public remember(event: ThreadLogEvent, source: ThreadLogSourceSignature, serialized: string): void {
    const state = threadLogStartupStateSchema.safeParse(event.payload);
    if (!state.success || state.data.conversation.id !== event.conversationId) return;
    const conversation = state.data.conversation;
    this.entries.set(conversation.id, {
      id: conversation.id, source, eventId: event.eventId, digest: digest(serialized),
      bytes: Buffer.byteLength(JSON.stringify(event)) + 1,
      projectId: conversation.projectId, parentId: conversation.parentConversationId, threadKind: conversation.threadKind,
      title: conversation.title, sortOrder: state.data.sortOrder ?? 0, pinned: Number(conversation.isPinned),
      archivedAt: conversation.archivedAt, updatedAt: conversation.updatedAt,
    });
  }

  public forget(id: string): void {
    this.entries.delete(id);
  }

  /** Replace a complete snapshot only after SQLite has closed, never over a live database handle. */
  public publish(ids: readonly string[]): void {
    const tmp = `${this.filename}.${randomUUID()}.tmp`;
    try {
      const db = new DatabaseSync(tmp);
      try {
        db.exec(`PRAGMA journal_mode = MEMORY;
          CREATE TABLE catalog (
            id TEXT PRIMARY KEY, project_id TEXT, parent_id TEXT, thread_kind TEXT NOT NULL,
            title TEXT NOT NULL, sort_order INTEGER NOT NULL, pinned INTEGER NOT NULL, archived_at TEXT,
            updated_at TEXT NOT NULL, signature TEXT NOT NULL, event_id TEXT NOT NULL, checkpoint_bytes INTEGER NOT NULL
          );
          CREATE INDEX catalog_project ON catalog(project_id, parent_id, pinned DESC, sort_order, updated_at DESC);
          BEGIN;`);
        const insert = db.prepare("INSERT INTO catalog VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)");
        for (const id of ids) {
          const row = this.entries.get(id);
          if (row) insert.run(id, row.projectId, row.parentId, row.threadKind, row.title, row.sortOrder, row.pinned,
            row.archivedAt, row.updatedAt, JSON.stringify(row.source), row.eventId, row.bytes);
        }
        db.exec("COMMIT");
      } finally { db.close(); }
      renameSync(tmp, this.filename);
    } catch (error) {
      console.warn("Could not refresh the optional conversation index.", error);
    } finally {
      try { rmSync(tmp, { force: true }); } catch { /* Not a published index. */ }
    }
  }
}

function readFinalCheckpoint(
  log: ThreadLog, id: string, signature: string, eventId: string, bytes: number,
): Checkpoint | null {
  if (!Number.isSafeInteger(bytes) || bytes <= 1 || bytes > MAX_CHECKPOINT_BYTES) return null;
  try {
    const fd = openSync(log.getPath(id), "r");
    try {
      const source = threadLogSourceSignature(fstatSync(fd));
      if (JSON.stringify(source) !== signature || bytes >= source.sizeBytes) return null;
      const prefix = Buffer.allocUnsafe(Math.min(512, source.sizeBytes));
      if (readSync(fd, prefix, 0, prefix.length, 0) !== prefix.length) return null;
      const end = prefix.indexOf(10);
      if (end < 0) return null;
      const header = threadLogHeaderSchema.parse(JSON.parse(prefix.toString("utf8", 0, end)));
      const tail = Buffer.allocUnsafe(bytes + 1);
      if (header.conversationId !== id || readSync(fd, tail, 0, tail.length, source.sizeBytes - tail.length) !== tail.length
        || tail[0] !== 10 || tail[bytes] !== 10) return null;
      const event = threadLogEventSchema.parse(JSON.parse(tail.toString("utf8", 1, bytes)));
      if (event.type !== "state_checkpoint" || event.conversationId !== id || event.eventId !== eventId) return null;
      return { source, event, cursor: { header, offset: source.sizeBytes, sequence: event.sequence, generation: 0 } };
    } finally { closeSync(fd); }
  } catch { return null; }
}
