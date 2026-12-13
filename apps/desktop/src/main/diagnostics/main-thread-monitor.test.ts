import { mkdtemp, readFile, rm } from "node:fs/promises";
import { build } from "esbuild";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { setTimeout as wait } from "node:timers/promises";
import { expect, it } from "vitest";
import { inMainStage, monitorMainThread } from "./main-thread-monitor.js";

it("records the blocked outer scope without needing the main event loop to recover first", async () => {
  const directory = await mkdtemp(path.join(os.tmpdir(), "aster-stall-"));
  const worker = path.join(directory, "monitor.cjs");
  const report = path.join(directory, "last-main-stall.json");
  try {
    await build({
      entryPoints: [fileURLToPath(new URL("./main-thread-monitor-worker.ts", import.meta.url))],
      outfile: worker, bundle: true, platform: "node", format: "cjs",
    });
    const stop = monitorMainThread(worker, report);
    try {
      await wait(800);
      await expect(readFile(report)).rejects.toMatchObject({ code: "ENOENT" });
      // Only block this Vitest process. The reporter runs on its own thread.
      inMainStage("dispatch", () => {
        expect(() => inMainStage("badge", () => { throw new Error("fixture"); })).toThrow("fixture");
        Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 4_600);
      });
      const record = JSON.parse(await readFile(report, "utf8")) as Record<string, unknown>;
      expect(Object.keys(record).sort()).toEqual(["detectedAt", "missedHeartbeatMs", "stage"]);
      expect(record.detectedAt).toBeTypeOf("string");
      expect(record.missedHeartbeatMs).toBeGreaterThanOrEqual(3_000);
      expect(record.stage).toBe("dispatch");
    } finally {
      stop();
    }
  } finally {
    await rm(directory, { force: true, recursive: true, maxRetries: 3 });
  }
}, 15_000);
