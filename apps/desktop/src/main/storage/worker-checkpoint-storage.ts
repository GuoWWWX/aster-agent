import { Worker } from "node:worker_threads";
import type {
  CheckpointArguments,
  CheckpointOperation,
  CheckpointResult,
  CheckpointStorage,
} from "./checkpoint-storage-types.js";

export const CHECKPOINT_WORKER_MESSAGE_BYTES = 64 * 1024 * 1024;
export const CHECKPOINT_WORKER_REQUEST_LIMIT = 160;
const MAX_IN_FLIGHT_BYTES = 160 * 1024 * 1024;
const STARTUP_TIMEOUT_MS = 120_000;
const COMMAND_TIMEOUT_MS = 60_000;
const MAX_PAYLOAD_NODES = 65_536;
const MAX_PAYLOAD_DEPTH = 64;

export type CheckpointWorkerOptions = { databasePath: string; legacySourcePath?: string };
export type CheckpointWorkerRequest =
  | { kind: "request"; id: number; operation: CheckpointOperation; args: unknown; largeResult: boolean }
  | { kind: "release_result"; id: number }
  | { kind: "close" };
export type CheckpointWorkerResponse =
  | { kind: "ready" }
  | { kind: "startup_failed"; message: string }
  | { kind: "result"; id: number; result: unknown; largeResult: boolean }
  | { kind: "operation_failed"; id: number; message: string; largeResult: boolean }
  | { kind: "closed" };

type Payload =
  | undefined | null | boolean | number | string | Uint8Array
  | Payload[] | { [key: string]: Payload };

function plainFields(value: unknown): [string, unknown][] {
  if (value === null || typeof value !== "object") throw new Error("Unexpected Graph checkpoint RPC value.");
  const prototype: unknown = Object.getPrototypeOf(value);
  if (prototype !== null && prototype !== Object.prototype) throw new Error("Graph checkpoint RPC requires plain values.");
  return Object.entries(value);
}

/** Upper-bound the body before copying or taking transport ownership of any bytes. */
export function checkpointPayloadSize(input: unknown): number {
  let bytes = 0;
  let nodes = 0;
  const visit = (value: unknown, depth: number): void => {
    bytes += 32;
    if (++nodes > MAX_PAYLOAD_NODES || depth > MAX_PAYLOAD_DEPTH) throw new Error("Graph checkpoint RPC is too complex.");
    if (typeof value === "string") bytes += value.length * 3;
    else if (value instanceof Uint8Array) bytes += value.byteLength;
    else if (Array.isArray(value)) {
      for (const child of value as unknown[]) visit(child, depth + 1);
    } else if (value !== null && typeof value === "object") {
      for (const [name, child] of plainFields(value)) {
        bytes += name.length * 3;
        visit(child, depth + 1);
      }
    } else if (value !== null && value !== undefined && typeof value !== "number" && typeof value !== "boolean") {
      throw new Error("Unexpected Graph checkpoint RPC value.");
    }
    if (bytes > CHECKPOINT_WORKER_MESSAGE_BYTES) throw new Error("Graph checkpoint RPC payload exceeds the byte limit.");
  };
  visit(input, 0);
  return bytes;
}

export function copyCheckpointPayload(input: unknown): { payload: Payload; transfers: ArrayBuffer[] } {
  const transfers: ArrayBuffer[] = [];
  const copy = (value: unknown): Payload => {
    if (value instanceof Uint8Array) {
      // Even a complete view can have other owners. Transfer only a newly owned
      // backing buffer, never a pooled Buffer, slice, or caller-owned view.
      const owned = new Uint8Array(value);
      transfers.push(owned.buffer);
      return owned;
    }
    if (Array.isArray(value)) return (value as unknown[]).map(copy);
    if (value !== null && typeof value === "object") {
      return Object.fromEntries(plainFields(value).map(([key, child]) => [key, copy(child)]));
    }
    if (value === undefined || value === null || typeof value === "boolean" || typeof value === "number" || typeof value === "string") return value;
    throw new Error("Unexpected Graph checkpoint RPC value.");
  };
  return { payload: copy(input), transfers };
}

type Pending = {
  bytes: number;
  timer: ReturnType<typeof setTimeout>;
  settled: Promise<unknown>;
  resolve: (value: unknown) => void;
  reject: (error: Error) => void;
};

export class WorkerCheckpointStorage implements CheckpointStorage {
  private readonly worker: Worker;
  private readonly ready = Promise.withResolvers<void>();
  private readonly shutdown = Promise.withResolvers<void>();
  private readonly pending = new Map<number, Pending>();
  private startupTimer: ReturnType<typeof setTimeout> | undefined;
  private closeTimer: ReturnType<typeof setTimeout> | undefined;
  private closeTask: Promise<void> | undefined;
  private termination: Promise<number> | undefined;
  private failure: Error | undefined;
  private inFlightBytes = 0;
  private nextId = 0;
  private stopped = false;
  private started = false;
  private closeAcknowledged = false;

  private constructor(workerPath: string, options: CheckpointWorkerOptions) {
    this.worker = new Worker(workerPath, {
      workerData: { databasePath: options.databasePath,
        ...(options.legacySourcePath === undefined ? {} : { legacySourcePath: options.legacySourcePath }) },
    });
    // Failures can arrive before the caller asks to close.
    void this.shutdown.promise.catch(() => undefined);
    this.worker.on("message", (frame: CheckpointWorkerResponse) => this.receive(frame));
    this.worker.on("messageerror", (failure: Error) => this.fail(failure));
    this.worker.on("error", (failure: Error) => this.fail(failure));
    this.worker.on("exit", (code: number) => {
      if (this.closeAcknowledged && code === 0 && this.failure === undefined) {
        clearTimeout(this.closeTimer);
        this.shutdown.resolve();
      } else {
        this.fail(new Error(`Graph checkpoint Worker exited unexpectedly (code ${code}).`), false);
      }
    });
    this.startupTimer = setTimeout(
      () => this.fail(new Error("Graph checkpoint Worker startup timed out.")), STARTUP_TIMEOUT_MS,
    );
  }

  public static async open(workerPath: string, options: CheckpointWorkerOptions): Promise<WorkerCheckpointStorage> {
    const storage = new WorkerCheckpointStorage(workerPath, options);
    try {
      await storage.ready.promise;
      return storage;
    } catch (error) {
      await storage.termination?.catch(() => undefined);
      throw error;
    }
  }

  public async request<K extends CheckpointOperation>(operation: K, args: CheckpointArguments<K>): Promise<CheckpointResult<K>> {
    if (this.failure !== undefined) throw this.failure;
    if (!this.started || this.stopped) throw new Error("Graph checkpoint Worker is closed.");
    if (this.pending.size >= CHECKPOINT_WORKER_REQUEST_LIMIT) throw new Error("Graph checkpoint Worker queue is full.");
    const bytes = checkpointPayloadSize(args);
    if (this.inFlightBytes + bytes > MAX_IN_FLIGHT_BYTES) throw new Error("Graph checkpoint Worker byte queue is full.");
    const { payload, transfers } = copyCheckpointPayload(args);
    const id = ++this.nextId;
    const result = Promise.withResolvers<unknown>();
    const timer = setTimeout(() => this.fail(new Error("Graph checkpoint Worker operation timed out.")), COMMAND_TIMEOUT_MS);
    this.pending.set(id, { bytes, timer, settled: result.promise, resolve: result.resolve, reject: result.reject });
    this.inFlightBytes += bytes;
    this.worker.ref();
    try {
      const frame: CheckpointWorkerRequest = { kind: "request", id, operation, args: payload, largeResult: hasLargeResult(operation) };
      this.worker.postMessage(frame, transfers);
    } catch (error) {
      this.fail(error instanceof Error ? error : new Error("Unable to send Graph checkpoint RPC.", { cause: error }));
    }
    return await result.promise as CheckpointResult<K>;
  }

  public close(): Promise<void> {
    this.stopped = true;
    this.closeTask ??= this.finishClose();
    return this.closeTask;
  }

  private async finishClose(): Promise<void> {
    this.worker.ref();
    await Promise.allSettled([...this.pending.values()].map(item => item.settled));
    if (this.failure !== undefined) {
      await this.termination?.catch(() => undefined);
      throw this.failure;
    }
    this.closeTimer = setTimeout(() => this.fail(new Error("Graph checkpoint Worker did not close.")), COMMAND_TIMEOUT_MS);
    try {
      this.worker.postMessage({ kind: "close" } satisfies CheckpointWorkerRequest);
    } catch (error) {
      this.fail(error instanceof Error ? error : new Error("Unable to close Graph checkpoint Worker.", { cause: error }));
    }
    try { await this.shutdown.promise; }
    finally { await this.termination?.catch(() => undefined); }
  }

  private receive(frame: CheckpointWorkerResponse): void {
    if (this.failure !== undefined) return;
    if (frame === null || typeof frame !== "object") {
      this.fail(new Error("Invalid Graph checkpoint Worker response."));
      return;
    }
    if (frame.kind === "ready" && !this.started) {
      clearTimeout(this.startupTimer);
      this.started = true;
      this.worker.unref();
      this.ready.resolve();
      return;
    }
    if (frame.kind === "startup_failed" && !this.started) {
      this.fail(new Error(frame.message));
      return;
    }
    if (frame.kind === "closed" && this.stopped && this.pending.size === 0) {
      this.closeAcknowledged = true;
      return;
    }
    if (frame.kind !== "operation_failed" && frame.kind !== "result") {
      this.fail(new Error("Invalid Graph checkpoint Worker response phase."));
      return;
    }
    const item = this.pending.get(frame.id);
    if (item === undefined) {
      this.fail(new Error("Unexpected Graph checkpoint Worker result."));
      return;
    }
    if (frame.largeResult) {
      try { this.worker.postMessage({ kind: "release_result", id: frame.id } satisfies CheckpointWorkerRequest); }
      catch (error) {
        this.fail(error instanceof Error ? error : new Error("Unable to release Graph checkpoint result.", { cause: error }));
        return;
      }
    }
    this.pending.delete(frame.id);
    this.inFlightBytes -= item.bytes;
    clearTimeout(item.timer);
    if (frame.kind === "operation_failed") item.reject(new Error(frame.message));
    else item.resolve(frame.result);
    if (this.pending.size === 0 && !this.stopped) this.worker.unref();
  }

  private fail(cause: Error, terminate = true): void {
    if (this.failure !== undefined) return;
    this.failure = this.started
      ? new Error("Graph checkpoint Worker stopped; a pending commit may have persisted. Requests were not replayed.", { cause })
      : cause;
    this.stopped = true;
    clearTimeout(this.startupTimer);
    clearTimeout(this.closeTimer);
    this.ready.reject(this.failure);
    this.shutdown.reject(this.failure);
    for (const item of this.pending.values()) {
      clearTimeout(item.timer);
      item.reject(this.failure);
    }
    this.pending.clear();
    this.inFlightBytes = 0;
    if (terminate) {
      this.termination = this.worker.terminate();
      void this.termination.catch(() => undefined);
    }
  }
}

/** Persisted row/byte reads must acquire a reply credit; writes can share one commit. */
export function hasLargeResult(operation: CheckpointOperation): boolean {
  return operation === "read" || operation === "readChannels";
}
