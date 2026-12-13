import { writeFileSync } from "node:fs";
import { performance } from "node:perf_hooks";
import { workerData } from "node:worker_threads";
import { stages } from "./main-thread-monitor.js";

const { shared, reportPath } = workerData as { shared: Int32Array; reportPath: string };
let lastBeat = Atomics.load(shared, 0);
let lastPoll = performance.now();
let lastProgress = lastPoll;
let reported = false;

setInterval(() => {
  const now = performance.now();
  const beat = Atomics.load(shared, 0);
  // After machine sleep or a long pause of this worker there is no evidence
  // that the main process alone stopped responding.
  if (beat !== lastBeat || now - lastPoll > 2_000) {
    lastBeat = beat;
    lastProgress = now;
    reported = false;
  }
  lastPoll = now;
  if (reported || now - lastProgress < 3_000) return;
  reported = true;
  const stage = stages[Atomics.load(shared, 1)] ?? "unattributed";
  try {
    // One fixed-size local record, no paths, conversation IDs or content.
    writeFileSync(reportPath, JSON.stringify({
      detectedAt: new Date().toISOString(), stage, missedHeartbeatMs: Math.round(now - lastProgress),
    }) + "\n", { mode: 0o600 });
  } catch {
    // A read-only profile must not affect the running application.
  }
}, 500);
