import { mkdtemp, rm, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { performance } from "node:perf_hooks";
import { expect, it } from "vitest";

import { ProjectRegistry, type ModelProviderAdapter } from "@agent/core";
import { AgentDatabase } from "../src/main/storage/agent-database.js";
import { NodeSqliteCheckpointSaver } from "../src/main/storage/node-sqlite-checkpoint-saver.js";
import { ThreadLog } from "../src/main/storage/thread-log.js";
import { EventProjector } from "../src/main/storage/event-projector.js";
import { ProjectToolRegistry } from "../src/main/tools/project-tool-registry.js";
import { AgentRuntime } from "../src/main/agent/agent-runtime.js";

type Scenario = "text" | "reads" | "approvals";
function median(samples: number[]): number {
  const sorted = samples.slice().sort((a, b) => a - b);
  const mid = Math.floor(sorted.length / 2);
  return sorted.length % 2 === 0 ? (sorted[mid - 1]! + sorted[mid]!) / 2 : sorted[mid]!;
}

async function sample(scenario: Scenario, Runtime: typeof AgentRuntime) {
  const root = await mkdtemp(path.join(os.tmpdir(), "aster-runtime-perf-"));
  const dbPath = path.join(root, "bench.sqlite");
  const database = new AgentDatabase(dbPath);
  const saver = new NodeSqliteCheckpointSaver(dbPath, { initializeSchema: false });
  try {
    const projects = new ProjectRegistry(database);
    const project = await projects.registerDirectory(root);
    const conversation = database.createConversation(project.id);
    const log = new ThreadLog(path.join(root, "threads"));
    const rounds = scenario === "text" ? 0 : scenario === "reads" ? 3 : 1;
    const width = scenario === "reads" ? 8 : 4;
    const calls = Array.from({ length: rounds * width }, (_, i) => ({
      name: scenario === "reads" ? "read_file" : "write_file",
      arguments: JSON.stringify({ path: "sample-" + i + ".txt", ...(scenario === "reads" ? {} : { content: "ok" }) }),
      id: "call_" + i,
    }));
    if (scenario === "reads") {
      const content = "0123456789abcdef\n".repeat(960);
      await Promise.all(calls.map((_, i) => writeFile(path.join(root, "sample-" + i + ".txt"), content)));
    }
    let turns = 0;
    let approvals = 0;
    let completed = 0;
    let deltas = 0;
    const adapter: ModelProviderAdapter = {
      completeTurn(input) {
        const turn = turns++;
        if (turn < rounds) return Promise.resolve({
          content: "", finishReason: "tool_calls", toolCalls: calls.slice(turn * width, (turn + 1) * width),
        });
        for (let i = 0; i < 16; i++) input.onTextDelta("abcd");
        return Promise.resolve({ content: "abcd".repeat(16), finishReason: "stop", toolCalls: [] });
      },
    };
    const runtime = new Runtime(database, {
      getConfiguration: () => ({ apiFormat: "openai-chat-completions", apiKey: "fixture",
        baseUrl: "https://example.test/v1", modelId: "fixture", reasoningOptions: [] }),
    }, projects, new ProjectToolRegistry(projects), adapter,
      undefined, undefined, null, null, null, null, saver, undefined, null, log, new EventProjector(database, log));
    let longest = 0;
    const cpu = process.cpuUsage();
    const start = performance.now();
    let last = start;
    const observe = () => {
      const now = performance.now();
      longest = Math.max(longest, now - last);
      last = now;
    };
    const timer = setInterval(observe, 5);
    let status: string;
    try {
      status = await new Promise<string>(resolve => {
        runtime.sendMessage({ conversationId: conversation.id, content: "benchmark", permissionMode: "ask_before_changes" }, event => {
          if (event.type === "tool.approval_requested") {
            approvals++;
            runtime.approveToolChange({
              approved: true, runId: event.runId, scope: "once", toolId: event.tool.id,
            });
          }
          if (event.type === "tool.completed" && event.tool.status === "completed") completed++;
          if (event.type === "assistant.delta") deltas++;
          if (event.type === "run.finished") resolve(event.status);
        });
      });
      await runtime.stopAllRuns();
      observe();
    } finally {
      clearInterval(timer);
    }
    const elapsed = performance.now() - start;
    const usage = process.cpuUsage(cpu);
    expect({ status, turns, approvals, completed, deltas }).toEqual({
      status: "completed", turns: rounds + 1, approvals: scenario === "approvals" ? 4 : 0,
      completed: calls.length, deltas: 16,
    });
    return { elapsed, cpu: (usage.system + usage.user) / 1000, longest };
  } finally {
    saver.close();
    database.close();
    await rm(root, { force: true, recursive: true, maxRetries: 3 });
  }
}

// Set ASTER_RUNTIME_BASELINE to a trusted local checkout with its dependencies installed.
const baseline = process.env.ASTER_RUNTIME_BASELINE;
const originalModule: typeof import("../src/main/agent/agent-runtime.js") | undefined = baseline
  ? await import(/* @vite-ignore */ path.resolve(baseline, "apps/desktop/src/main/agent/agent-runtime.ts").replaceAll("\\", "/"))
  : undefined;
const original = originalModule?.AgentRuntime;
type Sample = Awaited<ReturnType<typeof sample>>;

for (const scenario of ["text", "reads", "approvals"] as const) {
  it("measures local AgentRuntime " + scenario, async () => {
    const before: Sample[] = [];
    const after: Sample[] = [];
    if (original) await sample(scenario, original);
    await sample(scenario, AgentRuntime);
    // Alternate order so the same implementation does not always run against colder caches.
    for (let i = 0; i < 12; i++) {
      if (original && i % 2 === 0) before.push(await sample(scenario, original));
      after.push(await sample(scenario, AgentRuntime));
      if (original && i % 2 !== 0) before.push(await sample(scenario, original));
    }
    for (const [name, samples] of [["old", before], ["new", after]] as const) {
      if (samples.length === 0) continue;
      const ms = (key: keyof Sample) => median(samples.map(item => item[key])).toFixed(1);
      console.log(scenario, name, "median ms", ms("elapsed"), "CPU ms", ms("cpu"),
        "max timer gap ms", ms("longest"), "samples", samples.map(item => Math.round(item.elapsed)).join(","));
    }
    if (original) console.log("wins", after.filter((item, i) => item.elapsed < before[i]!.elapsed).length);
  }, 180_000);
}
