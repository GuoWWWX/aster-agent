import { randomUUID } from "node:crypto";
import { DatabaseSync } from "node:sqlite";
import path from "node:path";
import { Worker } from "node:worker_threads";
import type { ConversationTimelinePage } from "@agent/protocol";
import { sameThreadLogSource } from "./thread-log-contracts.js";
import type { ThreadLogTimelinePageSelection } from "./thread-log-timeline.js";
import type { ThreadLog, ThreadLogContextMessage, ThreadLogScanCursor, ThreadLogSourceSignature } from "./thread-log.js";
import type {
  ThreadLogReadIndexLoader,
  ThreadLogReadIndexes,
  ThreadLogReplaySnapshot,
  ThreadLogReadPriority,
  UsageHistory,
} from "./thread-log-read-index.js";
import type { ThreadLogReaderOperation, ThreadLogReaderResponse, ThreadLogReaderResult } from "./thread-log-reader-worker.js";

import { threadLogReplayStageUri, type ThreadLogStagedReplayManifest } from "./thread-log-local-replay.js";

const MAX_READER_WORKERS = 2;
const MAX_READER_QUEUE_LENGTH = 32;

type QueuedRead = {
  key: string;
  root: string;
  conversationId: string;
  priority: ThreadLogReadPriority;
  operation: ThreadLogReaderOperation;
  resolve: (result: ThreadLogReaderResult) => void;
  reject: (error: Error) => void;
};

type ActiveRead = QueuedRead & {
  requestId: number;
};

type WorkerSlot = {
  worker: Worker;
  active: ActiveRead | undefined;
};

/** Bounded multi-worker pool for cold thread log reads with priority scheduling. */
export class ThreadLogReader implements ThreadLogReadIndexLoader {
  private readonly slots: WorkerSlot[] = [];
  private readonly highQueue: QueuedRead[] = [];
  private readonly lowQueue: QueuedRead[] = [];
  private readonly pending = new Map<string, Promise<ThreadLogReadIndexes | null>>();
  private readonly queuedByKey = new Map<string, QueuedRead>();
  private sequence = 0;
  private jobSequence = 0;
  private disposed = false;

  public constructor(private readonly workerPath: string) {}

  public warmUp(): void {
    if (this.disposed || this.slots.length > 0) return;
    try {
      const slot = this.createSlot();
      slot.worker.unref();
    } catch {
      // Warm-up failure is non-fatal; explicit read() surfaces launch errors.
    }
  }

  public read(
    log: ThreadLog,
    conversationId: string,
    options?: { priority?: ThreadLogReadPriority },
  ): Promise<ThreadLogReadIndexes | null> {
    if (this.disposed) return Promise.reject(new Error("Conversation reader has stopped."));
    const priority = options?.priority ?? "high";
    const root = path.dirname(path.dirname(log.getPath(conversationId)));
    const key = `${root}:${conversationId}`;
    const existing = this.pending.get(key);
    if (existing !== undefined) {
      if (priority === "high") {
        this.promoteQueuedRead(key);
      }
      return existing;
    }
    const promise = this.enqueue(key, root, conversationId, priority, { kind: "index" }, "index");
    this.pending.set(key, promise);
    void promise.catch(() => { if (this.pending.get(key) === promise) this.pending.delete(key); });
    return promise;
  }

  /** A cold mutation needs a validated EOF, not a second copy of the timeline. */
  public async readAppendCursor(log: ThreadLog, conversationId: string, source: ThreadLogSourceSignature): Promise<ThreadLogScanCursor | null> {
    const root = path.dirname(path.dirname(log.getPath(conversationId)));
    if (this.pending.has(`${root}:${conversationId}`)) {
      const snapshot = await this.read(log, conversationId);
      return snapshot && sameThreadLogSource(source, snapshot.source) ? snapshot.context.cursor : null;
    }
    return this.enqueue("cursor:" + ++this.jobSequence, root, conversationId, "high", { kind: "cursor" }, "cursor");
  }

  public async readUsageHistory(log: ThreadLog, conversationId: string): Promise<UsageHistory | undefined> {
    const source = log.getSourceSignature(conversationId);
    if (!source || source.sizeBytes <= 64 * 1024) return undefined;
    const selection = log.selectUncoveredContext(conversationId);
    if (!selection) return undefined;
    const { records, ...info } = selection;
    const root = path.dirname(path.dirname(log.getPath(conversationId)));
    const messages: ThreadLogContextMessage[] = [];
    // Keep foreground timeline reads ahead of each usage batch. The limit is
    // on source bytes, with at least one complete record per request.
    for (let start = 0; start < records.length;) {
      let end = start;
      let bytes = 0;
      while (end < records.length && end - start < 256) {
        const length = records[end]!.record.length;
        if (end > start && bytes + length > 2 * 1024 * 1024) break;
        bytes += length;
        end++;
      }
      const batch = await this.enqueue("usage:" + ++this.jobSequence, root, conversationId, "low",
        { kind: "usage", records: records.slice(start, end) }, "usage");
      if (!sameThreadLogSource(source, log.getSourceSignature(conversationId))) return undefined;
      messages.push(...batch);
      start = end;
    }
    return { conversationId, source, context: { ...info, messages } };
  }

  public readPage(log: ThreadLog, selection: ThreadLogTimelinePageSelection): Promise<ConversationTimelinePage> {
    const root = path.dirname(path.dirname(log.getPath(selection.conversationId)));
    return this.enqueue("page:" + ++this.jobSequence, root, selection.conversationId, "high", { kind: "page", selection }, "page");
  }

  public readReplay(log: ThreadLog, conversationId: string, projectLocalHistory = false): Promise<ThreadLogReplaySnapshot | null> {
    const root = path.dirname(path.dirname(log.getPath(conversationId)));
    return this.enqueue("replay:" + ++this.jobSequence, root, conversationId, "high", { kind: "replay", projectLocalHistory }, "replay");
  }

  public async withStagedReplay(log: ThreadLog, conversationId: string,
    publish: (token: string, manifest: ThreadLogStagedReplayManifest) => boolean): Promise<boolean | null> {
    if (this.disposed) throw new Error("Conversation reader has stopped.");
    const root = path.dirname(path.dirname(log.getPath(conversationId)));
    const token = randomUUID();
    // Keep the private memory stage alive until atomic publication or failure.
    // This connection has no access to the authoritative Main database.
    const stage = new DatabaseSync(threadLogReplayStageUri(token));
    try {
      if (stage.location() !== null) return null;
      const manifest = await this.enqueue("staged:" + ++this.jobSequence, root, conversationId,
        "high", { kind: "staged-replay", token }, "staged-replay");
      if (this.disposed) throw new Error("Conversation reader has stopped.");
      return manifest === null ? null : publish(token, manifest);
    } finally { stage.close(); }
  }

  private enqueue(key: string, root: string, conversationId: string, priority: ThreadLogReadPriority, operation: ThreadLogReaderOperation,
    kind: "index"): Promise<ThreadLogReadIndexes | null>;
  private enqueue(key: string, root: string, conversationId: string, priority: ThreadLogReadPriority, operation: ThreadLogReaderOperation,
    kind: "cursor"): Promise<ThreadLogScanCursor | null>;
  private enqueue(key: string, root: string, conversationId: string, priority: ThreadLogReadPriority, operation: ThreadLogReaderOperation,
    kind: "page"): Promise<ConversationTimelinePage>;
  private enqueue(key: string, root: string, conversationId: string, priority: ThreadLogReadPriority, operation: ThreadLogReaderOperation,
    kind: "usage"): Promise<ThreadLogContextMessage[]>;
  private enqueue(key: string, root: string, conversationId: string, priority: ThreadLogReadPriority, operation: ThreadLogReaderOperation,
    kind: "replay"): Promise<ThreadLogReplaySnapshot | null>;
  private enqueue(key: string, root: string, conversationId: string, priority: ThreadLogReadPriority, operation: ThreadLogReaderOperation,
    kind: "staged-replay"): Promise<ThreadLogStagedReplayManifest | null>;
  private enqueue(key: string, root: string, conversationId: string, priority: ThreadLogReadPriority, operation: ThreadLogReaderOperation,
    kind: ThreadLogReaderResult["kind"]): Promise<ThreadLogReaderResult["value"]> {
    if (this.disposed) return Promise.reject(new Error("Conversation reader has stopped."));
    if (this.highQueue.length + this.lowQueue.length >= MAX_READER_QUEUE_LENGTH) {
      return Promise.reject(new Error("Conversation reader queue is full."));
    }
    const promise = new Promise<ThreadLogReaderResult["value"]>((resolve, reject) => {
      const item: QueuedRead = { key, root, conversationId, priority, operation, reject, resolve(result) {
        if (result.kind !== kind) reject(new Error("Unexpected Conversation reader response."));
        else resolve(result.value);
      } };
      this.queuedByKey.set(key, item);
      (priority === "high" ? this.highQueue : this.lowQueue).push(item);
    });
    this.drain();
    return promise;
  }

  public async dispose(): Promise<void> {
    this.disposed = true;
    const slots = this.slots.splice(0);
    const error = new Error("Conversation reader has stopped.");
    for (const slot of slots) {
      slot.active?.reject(error);
      slot.active = undefined;
    }
    this.rejectQueued(error);
    this.pending.clear();
    await Promise.all(slots.map((slot) => slot.worker.terminate()));
  }

  private promoteQueuedRead(key: string): void {
    const queued = this.queuedByKey.get(key);
    if (queued === undefined || queued.priority === "high") return;
    const index = this.lowQueue.indexOf(queued);
    if (index < 0) return;
    this.lowQueue.splice(index, 1);
    queued.priority = "high";
    this.highQueue.push(queued);
  }

  private dequeueNextRead(): QueuedRead | undefined {
    const stagesHistory = (read?: QueuedRead): boolean =>
      read?.operation.kind === "staged-replay" || (read?.operation.kind === "replay" && read.operation.projectLocalHistory);
    const localReplayBusy = this.slots.some(slot => stagesHistory(slot.active));
    const take = (queue: QueuedRead[]): QueuedRead | undefined => {
      const index = localReplayBusy ? queue.findIndex(read => !stagesHistory(read)) : 0;
      return index < 0 ? undefined : queue.splice(index, 1)[0];
    };
    // A slow cold replay must not occupy every worker and delay timeline
    // pages for other conversations. Leave the other slot available.
    const next = take(this.highQueue) ?? take(this.lowQueue);
    if (next !== undefined) this.queuedByKey.delete(next.key);
    return next;
  }

  private drain(): void {
    if (this.disposed) return;
    while (true) {
      const slot = this.findOrCreateIdleSlot();
      if (slot === undefined) break;
      const next = this.dequeueNextRead();
      if (next === undefined) {
        this.updateWorkerRefs();
        break;
      }
      const active: ActiveRead = { ...next, requestId: ++this.sequence };
      slot.active = active;
      slot.worker.ref();
      try {
        slot.worker.postMessage({
          ...active.operation,
          requestId: active.requestId,
          root: active.root,
          conversationId: active.conversationId,
        });
      } catch (error) {
        slot.active = undefined;
        this.pending.delete(active.key);
        active.reject(error instanceof Error ? error : new Error("Conversation reader failed to post job."));
      }
    }
    this.updateWorkerRefs();
  }

  private findOrCreateIdleSlot(): WorkerSlot | undefined {
    const idleSlot = this.slots.find((slot) => slot.active === undefined);
    if (idleSlot !== undefined) return idleSlot;
    if (this.slots.length >= MAX_READER_WORKERS) return undefined;
    if (this.highQueue.length === 0 && this.lowQueue.length === 0) return undefined;
    try {
      return this.createSlot();
    } catch (error) {
      const normalized = error instanceof Error ? error : new Error("Conversation reader could not start.");
      if (this.slots.length === 0) {
        this.rejectQueued(normalized);
        this.pending.clear();
      }
      return undefined;
    }
  }

  private createSlot(): WorkerSlot {
    const worker = new Worker(this.workerPath, { resourceLimits: { maxOldGenerationSizeMb: 256 } });
    const slot: WorkerSlot = { worker, active: undefined };
    this.slots.push(slot);
    worker.on("message", (response: ThreadLogReaderResponse) => {
      if (!this.isActiveSlot(slot) || slot.active?.requestId !== response.requestId) return;
      const current = slot.active;
      slot.active = undefined;
      this.pending.delete(current.key);
      if (response.ok) current.resolve(response.result);
      else if (response.error === "THREAD_LOG_READER_INCOMPLETE" && current.operation.kind === "cursor") {
        current.resolve({ kind: "cursor", value: null });
      } else if (response.error === "THREAD_LOG_READER_INCOMPLETE" && current.operation.kind === "index") {
        current.resolve({ kind: "index", value: null });
      } else if (response.error === "THREAD_LOG_READER_INCOMPLETE" && current.operation.kind === "replay") {
        // Only the owning ThreadLog may repair an interrupted write on disk.
        current.resolve({ kind: "replay", value: null });
      } else if (response.error === "THREAD_LOG_READER_INCOMPLETE" && current.operation.kind === "staged-replay") {
        current.resolve({ kind: "staged-replay", value: null });
      } else current.reject(new Error(response.error));
      // Wait for the completed stage's synchronous publication callback and
      // lease cleanup before admitting a second native materialization.
      if (current.operation.kind === "staged-replay") queueMicrotask(() => this.drain());
      else this.drain();
    });
    worker.on("error", (error: unknown) => {
      this.handleSlotFailure(slot, error instanceof Error ? error : new Error("Conversation reader failed."));
    });
    worker.on("exit", (code) => {
      this.handleSlotFailure(slot, new Error(`Conversation reader exited (${code}).`));
    });
    return slot;
  }

  private isActiveSlot(slot: WorkerSlot): boolean {
    return !this.disposed && this.slots.includes(slot);
  }

  private handleSlotFailure(slot: WorkerSlot, error: Error): void {
    const index = this.slots.indexOf(slot);
    if (index < 0) return;
    this.slots.splice(index, 1);
    const active = slot.active;
    slot.active = undefined;
    if (active !== undefined) {
      this.pending.delete(active.key);
      active.reject(error);
    }
    this.drain();
  }

  private updateWorkerRefs(): void {
    for (const slot of this.slots) {
      if (slot.active !== undefined) slot.worker.ref();
      else slot.worker.unref();
    }
  }

  private rejectQueued(error: Error): void {
    for (const item of this.highQueue.splice(0)) item.reject(error);
    for (const item of this.lowQueue.splice(0)) item.reject(error);
    this.queuedByKey.clear();
  }
}
