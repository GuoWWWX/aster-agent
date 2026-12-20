import { inMainStage } from "../diagnostics/main-thread-monitor.js";

// A node per accepted dispatch keeps FIFO admission O(1), even with many conversations.
type DispatchEntry = { execute: () => void; next: DispatchEntry | null };

function dispatchCancellationError(signal: AbortSignal): Error {
  const reason: unknown = signal.reason;
  return reason instanceof Error ? reason : new DOMException("Runtime dispatch was cancelled.", "AbortError");
}

/**
 * Allows one synchronous Runtime admission/start per loop turn. Ready parents are
 * served FIFO; a Tool batch must finish each durable spawn before submitting its
 * next one. The queue releases immediately when a run reaches its first await:
 * it does not throttle in-flight provider requests or hold a database transaction.
 */
export class RuntimeDispatchQueue {
  private head: DispatchEntry | null = null;

  private tail: DispatchEntry | null = null;

  private scheduled = false;

  public enqueue(execute: () => void): void {
    const entry: DispatchEntry = { execute, next: null };
    if (this.tail === null) {
      this.head = entry;
    } else {
      this.tail.next = entry;
    }
    this.tail = entry;
    if (this.scheduled) return;
    this.scheduled = true;
    setImmediate(() => this.advance());
  }

  public invoke<T>(signal: AbortSignal, execute: () => T): Promise<T> {
    if (signal.aborted) return Promise.reject(dispatchCancellationError(signal));
    return new Promise<T>((resolve, reject) => {
      const onAbort = () => reject(dispatchCancellationError(signal));
      signal.addEventListener("abort", onAbort, { once: true });
      this.enqueue(() => {
        signal.removeEventListener("abort", onAbort);
        if (signal.aborted) {
          reject(dispatchCancellationError(signal));
          return;
        }
        // Do not race cancellation with the synchronous durable mutation
        // once it has started: its record becomes the authority.
        try {
          resolve(execute());
        } catch (error) {
          reject(error instanceof Error ? error : new Error("Runtime dispatch failed.", { cause: error }));
        }
      });
    });
  }

  private advance(): void {
    const entry = this.head;
    if (entry === null) {
      this.scheduled = false;
      return;
    }
    this.head = entry.next;
    if (this.head === null) this.tail = null;
    try {
      inMainStage("dispatch", entry.execute);
    } finally {
      // Register from the check phase, not in a microtask loop, so timers and
      // IPC get a poll opportunity before the next callback starts.
      if (this.head === null) this.scheduled = false;
      else setImmediate(() => this.advance());
    }
  }
}
