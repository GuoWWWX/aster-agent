import { Worker } from "node:worker_threads";

export const stages = [
  "unattributed", "dispatch", "journal", "badge", "event-delivery", "command-launch", "model-start",
] as const;

type Stage = (typeof stages)[number];
let state: Int32Array | undefined;

// Measure synchronous work only. A pending network request is not a hung main thread.
export function inMainStage<T>(stage: Stage, work: () => T): T {
  const current = state;
  if (!current) return work();
  const previous = Atomics.exchange(current, 1, stages.indexOf(stage));
  try {
    return work();
  } finally {
    Atomics.store(current, 1, previous);
  }
}

/** The reporter must stay able to write when Electron's main event loop stops. */
export function monitorMainThread(workerPath: string, reportPath: string): () => void {
  const shared = new Int32Array(new SharedArrayBuffer(2 * Int32Array.BYTES_PER_ELEMENT));
  let worker: Worker;
  try {
    worker = new Worker(workerPath, { workerData: { shared, reportPath } });
  } catch {
    console.warn("Main thread monitor unavailable.");
    return () => {};
  }
  state = shared;
  const beat = setInterval(() => { Atomics.add(shared, 0, 1); }, 500);
  beat.unref();
  function clear(): void {
    clearInterval(beat);
    if (state === shared) state = undefined;
  }
  worker.on("error", () => console.warn("Main thread monitor stopped unexpectedly."));
  worker.once("exit", clear);
  worker.unref();
  return () => {
    clear();
    void worker.terminate();
  };
}
