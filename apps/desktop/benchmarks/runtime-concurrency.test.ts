import { randomUUID } from "node:crypto";
import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { performance } from "node:perf_hooks";
import { fileURLToPath } from "node:url";
import { setTimeout as wait } from "node:timers/promises";
import { expect, it, vi } from "vitest";
import type { BrowserWindow } from "electron";

import { ProjectRegistry, type ModelProviderAdapter } from "@agent/core";
import { conversationSummarySchema, type ConversationRunEvent } from "@agent/protocol";
import { AgentServer } from "../src/main/agent-server/agent-server.js";
import { ModelAdapterRegistry } from "../src/main/model/model-adapter-registry.js";
import { startBenchmarkModel } from "./loopback-model.js";
import { AgentRuntime } from "../src/main/agent/agent-runtime.js";
import { ConversationControl } from "../src/main/control/conversation-control.js";
import { ApplicationSettingsStore } from "../src/main/settings/application-settings-store.js";
import { SettingsJsoncFile } from "../src/main/settings/settings-jsonc-file.js";
import { AgentDatabase } from "../src/main/storage/agent-database.js";
import { ConversationLifecycleService } from "../src/main/storage/conversation-lifecycle-service.js";
import { EventProjector } from "../src/main/storage/event-projector.js";
import { ThreadLog } from "../src/main/storage/thread-log.js";
import { ProjectToolRegistry } from "../src/main/tools/project-tool-registry.js";

import { attachNativeConversationAttention } from "../src/main/windows/native-conversation-attention.js";
import { publishConversationAttentionEvent } from "../src/main/windows/conversation-attention.js";

vi.mock("electron", () => ({
  app: { setBadgeCount: () => {} },
  nativeImage: { createFromBuffer: (data: Buffer) => data },
  Notification: class { static isSupported(): boolean { return false; } },
}));

const count = 10;
// Default to local file reads. Opt in to actual PowerShell processes on Windows.
const commands = process.platform === "win32" && process.env.ASTER_BENCH_COMMANDS === "1";

const mode = process.env.ASTER_BENCH_EXECUTION ?? "retry";
it("measures ten concurrent conversations and three tool turns per conversation", async () => {
  if (!["retry", "inline", "server"].includes(mode)) throw new Error("Unknown execution mode");
  const service = mode === "server"
    ? new AgentServer(fileURLToPath(new URL("../dist/main/agent-server.cjs", import.meta.url)))
    : undefined;
  const adapter = mode === "inline" ? new ModelAdapterRegistry() : undefined;
  const root = await mkdtemp(path.join(os.tmpdir(), "aster-ten-runs-"));
  const database = new AgentDatabase(path.join(root, "test.sqlite"));
  const api = mode === "retry" ? undefined : await startBenchmarkModel(commands);
  try {
    const starting = performance.now();
    if (service) await service.start();
    const startupMs = Math.round(performance.now() - starting);
    // Keep the desktop attention path active. A runtime-only benchmark misses
    // the cost of badge and notification queries on a populated workspace.
    database.activateVolatileConversationProjection();
    const oldOutput = "x".repeat(32 * 1024);
    for (let i = 0; i < 835; i++) {
      const old = database.createConversation(null);
      const run = database.createRunWithUserMessage(old.id, "history", "fixture");
      database.appendToolStarted({
        id: randomUUID(), conversationId: old.id, runId: run.runId, kind: "tool",
        name: "read_file", arguments: "{}", createdAt: new Date().toISOString(),
        result: oldOutput, status: "completed", batchId: null, diff: null,
      });
      database.finishRun(run.runId, "completed", null);
      database.markConversationResultViewed(old.id);
    }
    const log = new ThreadLog(path.join(root, "threads"));
    const projector = new EventProjector(database, log);
    const lifecycle = new ConversationLifecycleService(database, log, projector);
    const projects = new ProjectRegistry(database);
    const settings = new SettingsJsoncFile(path.join(root, "settings.jsonc"));
    const application = new ApplicationSettingsStore(settings);
    application.ensureFile();
    // Exercise full-document JSONC costs with a synthetic 160 KiB settings file.
    settings.writeValues([{ key: "fixture", value: Array.from({ length: 860 }, (_, id) => ({
      id, type: "plugin", enabled: true, description: "a".repeat(130),
    })) }]);

    const turns = new Map<string, number>();
    const ready = Promise.withResolvers<void>();
    const model: ModelProviderAdapter = {
      async completeTurn(input) {
        const key = input.cacheKey;
        if (!key) throw new Error("Missing conversation cache key");
        const turn = turns.get(key);
        if (turn === undefined) {
          turns.set(key, 0);
          if (turns.size === count) ready.resolve();
          await ready.promise;
          throw new Error("Simulated connection timed out");
        }
        turns.set(key, turn + 1);
        await wait(18);
        if (turn < 3) {
          const args = commands ? { command: "Write-Output " + (turn + 1) } : { path: "sample.txt" };
          return { content: "", finishReason: "tool_calls", toolCalls: [{
            name: commands ? "run_command" : "read_file", arguments: JSON.stringify(args), id: "call_" + turn,
          }] };
        }
        for (let i = 0; i < 20; i++) input.onTextDelta("abcd");
        return { content: "abcd".repeat(20), finishReason: "stop", toolCalls: [] };
      },
    };
    const tools = new ProjectToolRegistry(projects, undefined, null, service?.launch);
    const runtime = new AgentRuntime(database, {
      getConfiguration: () => ({ apiFormat: "openai-chat-completions", apiKey: "fixture",
        baseUrl: api?.baseUrl ?? "https://fixture.invalid/v1", modelId: api ? "gpt-4o" : "fixture", reasoningOptions: [] }),
    }, projects, tools, service ?? adapter ?? model, undefined, undefined, null, null,
    { getConfiguration: () => application.getConfiguration().agentDirectory },
    null, null, undefined, application, log, projector, null, null, null, null, null,
    { progressiveToolDisclosure: true }, lifecycle);

    const finished = Promise.withResolvers<void>();
    const completed = new Set<string>();
    const successfulCalls = new Map<string, number>();
    let deltas = 0;
    let retries = 0;
    let approvalsRequested = 0;
    const emit = (event: ConversationRunEvent) => {
      publishConversationAttentionEvent(event);
      if (event.type === "tool.approval_requested") {
        approvalsRequested++;
        runtime.approveToolChange({ approved: true, runId: event.runId, toolId: event.tool.id, scope: "once" });
      }
      if (event.type === "model.retry_updated" && event.retry.status === "retrying") retries++;
      if (event.type === "tool.completed" && event.tool.status === "completed") {
        successfulCalls.set(event.conversationId, (successfulCalls.get(event.conversationId) ?? 0) + 1);
      }
      if (event.type === "assistant.delta") deltas++;
      if (event.type === "run.finished") {
        if (event.status !== "completed") finished.reject(new Error("Run ended with status " + event.status));
        completed.add(event.conversationId);
        if (completed.size === count) finished.resolve();
      }
    };
    const control = new ConversationControl(database, lifecycle, runtime, projector, application,
      { sendExecutionGuidance: (input, listener) => runtime.sendMessage(input, listener) }, emit,
      { resolveSelection: selection => selection, saveConfiguration: () => { throw new Error("Unused"); },
        getStatus: () => { throw new Error("Unused"); } });
    const ids: string[] = [];
    for (let i = 0; i < count; i++) {
      const workspace = path.join(root, "workspace-" + i);
      await mkdir(workspace);
      await writeFile(path.join(workspace, "sample.txt"), "fixture");
      const project = await projects.registerDirectory(workspace);
      const result = await control.execute({ command: "conversations.create", input: { projectId: project.id } });
      const id = conversationSummarySchema.parse(result).id;
      if (api) lifecycle.setConversationPermissionMode(id, "request_approval");
      ids.push(id);
    }

    const window = { isDestroyed: () => false, setOverlayIcon: () => {}, webContents: { send: () => {} } };
    const list = vi.spyOn(database, "listConversationHierarchy");
    const approvals = vi.spyOn(database, "listAwaitingApprovalConversationIds");
    const detach = attachNativeConversationAttention(window as unknown as BrowserWindow, database);
    const gaps: number[] = [];
    const start = performance.now();
    let last = start;
    const tick = () => {
      const now = performance.now();
      gaps.push(now - last);
      last = now;
    };
    const timer = setInterval(tick, 5);
    try {
      await Promise.all(ids.map((conversationId, i) => control.execute({
        command: "messages.send", input: { conversationId, content: api ? "test-case-" + (i + 1) : "Run three local checks" },
      })));
      await finished.promise;
      tick();
    } finally {
      clearInterval(timer);
      detach();
      ready.resolve();
      await runtime.stopAllRuns();
      await tools.dispose();
    }
    console.log(JSON.stringify({
      mode, startupMs, approvalsRequested, commands, elapsedMs: Math.round(last - start), peakGapMs: Math.round(Math.max(...gaps)),
      above50ms: gaps.filter(gap => gap >= 50).length, above200ms: gaps.filter(gap => gap >= 200).length,
      retries, deltas, completed: completed.size,
      hierarchyReads: list.mock.calls.length, approvalReads: approvals.mock.calls.length,
    }));
    expect(list).not.toHaveBeenCalled();
    expect(retries).toBe(api ? 0 : count);
    if (api && commands) expect(approvalsRequested).toBe(count * 3);
    expect(deltas).toBe(20 * count);
    for (const id of ids) expect(successfulCalls.get(id)).toBe(3);
  } finally {
    await service?.dispose();
    adapter?.dispose();
    api?.close();
    database.close();
    await rm(root, { recursive: true, force: true, maxRetries: 3 });
  }
}, 90_000);
