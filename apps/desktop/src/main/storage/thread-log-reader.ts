import path from "node:path";
import { Worker } from "node:worker_threads";
import type { ThreadLog } from "./thread-log.js";
import type {
  ThreadLogReadIndexLoader,
  ThreadLogReadIndexes,
  ThreadLogReadPriority,
} from "./thread-log-read-index.js";
import type { ThreadLogReaderResponse } from "./thread-log-reader-worker.js";

const MAX_READER_WORKERS = 2;
const MAX_READER_QUEUE_LENGTH = 32;

type QueuedRead = {
  key: string;
  root: string;
  conversationId: string;
  priority: ThreadLogReadPriority;
  resolve: (snapshot: ThreadLogReadIndexes | null) => void;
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
    if (this.highQueue.length + this.lowQueue.length >= MAX_READER_QUEUE_LENGTH) {
      return Promise.reject(new Error("Conversation reader queue is full."));
    }
    const promise = new Promise<ThreadLogReadIndexes | null>((resolve, reject) => {
      const item: QueuedRead = { key, root, conversationId, priority, resolve, reject };
      this.queuedByKey.set(key, item);
      if (priority === "high") {
        this.highQueue.push(item);
      } else {
        this.lowQueue.push(item);
      }
    });
    this.pending.set(key, promise);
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
    const next = this.highQueue.shift() ?? this.lowQueue.shift();
    if (next !== undefined) {
      this.queuedByKey.delete(next.key);
    }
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
      if (response.ok) current.resolve(response.snapshot);
      else if (response.error === "THREAD_LOG_READER_INCOMPLETE") current.resolve(null);
      else current.reject(new Error(response.error));
      this.drain();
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
