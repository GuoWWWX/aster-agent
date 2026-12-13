import { fork, type ChildProcess } from "node:child_process";
import { mkdtemp, rm } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { build } from "esbuild";
import { expect, it } from "vitest";

// Exercise the future whole-runtime ownership boundary outside the desktop.
// The desktop service currently owns model requests and approved command launches.
it.runIf(process.platform === "win32")("keeps a parent responsive and never replays a committed command after child failure", async () => {
  const root = await mkdtemp(path.join(os.tmpdir(), "aster-runtime-fixture-"));
  const entry = path.join(root, "server.cjs");
  const resolve = (relative: string) => fileURLToPath(new URL(relative, import.meta.url));
  const children = new Set<ChildProcess>();
  const launch = (args: string[]) => {
    const child = fork(entry, args, {
      execArgv: [], serialization: "advanced", stdio: ["ignore", "ignore", "inherit", "ipc"],
      env: { ...process.env, NODE_PATH: [
        resolve("../node_modules"), resolve("../../../packages/core/node_modules"),
        resolve("../../../packages/protocol/node_modules"), resolve("../../../node_modules"),
      ].join(path.delimiter) },
    });
    children.add(child);
    child.once("close", () => children.delete(child));
    return child;
  };
  let beats = 0;
  let measuring = false;
  const timer = setInterval(() => { if (measuring) beats++; }, 5);
  try {
    await build({
      entryPoints: [resolve("./isolated-runtime-fixture.ts")], outfile: entry,
      platform: "node", format: "cjs", bundle: true, packages: "external",
      loader: { ".ps1": "text", ".md": "text", ".cs": "text" },
      alias: { "@agent/core": resolve("../../../packages/core/src/index.ts"),
        "@agent/protocol": resolve("../../../packages/protocol/src/index.ts") },
    });
    const child = launch([]);
    let approvals = 0;
    const result = await new Promise<{ id: string; status: string }>((resolveResult, reject) => {
      const deadline = setTimeout(() => reject(new Error("Fixture command timed out")), 20_000);
      child.once("error", reject);
      child.once("exit", () => { clearTimeout(deadline); reject(new Error("Early service exit")); });
      child.on("message", (message: { type: string; id: string; status: string }) => {
        if (message.type === "busy") measuring = true;
        if (message.type === "responsive") measuring = false;
        if (message.type === "approval") { approvals++; child.send("approve"); }
        if (message.type === "tool") resolveResult(message);
      });
    });
    expect(result.status).toBe("completed");
    expect(approvals).toBe(1);
    expect(beats).toBeGreaterThan(10);
    const stopped = new Promise<void>(resolveExit => child.once("exit", () => resolveExit()));
    child.kill();
    await stopped;
    for (const interrupted of [1, 0]) {
      const restored = launch(["restore", result.id]);
      const outcome = await new Promise<unknown>((resolveResult, reject) => {
        let message: unknown;
        restored.once("message", value => { message = value; });
        restored.once("error", reject);
        restored.once("close", code => code === 0 ? resolveResult(message) : reject(new Error("Recovery failed")));
      });
      expect(outcome).toEqual({ type: "restored", active: null, completed: 1, status: "failed", interrupted });
    }
  } finally {
    clearInterval(timer);
    await Promise.all([...children].map(child => new Promise<void>(resolveExit => {
      child.once("close", () => resolveExit());
      child.kill();
    })));
    await rm(root, { recursive: true, force: true, maxRetries: 3 });
  }
}, 45_000);
