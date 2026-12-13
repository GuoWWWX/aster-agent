// Isolated test fixture only. No Electron window and no access to the desktop profile.
import path from "node:path";
import { ProjectRegistry, type ModelProviderAdapter } from "@agent/core";
import { AgentRuntime } from "../src/main/agent/agent-runtime.js";
import { AgentDatabase } from "../src/main/storage/agent-database.js";
import { ConversationLifecycleService } from "../src/main/storage/conversation-lifecycle-service.js";
import { EventProjector } from "../src/main/storage/event-projector.js";
import { ThreadLog } from "../src/main/storage/thread-log.js";
import { ProjectToolRegistry } from "../src/main/tools/project-tool-registry.js";

const root = __dirname;
if (!process.send || !path.basename(root).startsWith("aster-runtime-fixture-")) {
  throw new Error("This fixture must run in a test directory over private IPC.");
}
const db = new AgentDatabase(path.join(root, "test.sqlite"));
db.activateVolatileConversationProjection();
const log = new ThreadLog(path.join(root, "history"));
const projector = new EventProjector(db, log);

function recover(id: string): void {
  projector.projectAllConversationLogs();
  const interrupted = db.interruptRecoveredThreadLogRuns();
  for (const item of interrupted) {
    log.journal.record(item.conversationId, item.event, event => projector.projectEvent(item.conversationId, event));
  }
  const conversation = db.getConversation(id);
  const tools = db.listTimeline(id).filter(item => item.kind === "tool");
  db.close();
  process.send?.({
    type: "restored", active: conversation.activeRunId, status: conversation.lastRunStatus,
    completed: tools.filter(tool => tool.status === "completed").length, interrupted: interrupted.length,
  });
  process.disconnect?.();
}

async function start(): Promise<void> {
  const lifecycle = new ConversationLifecycleService(db, log, projector);
  const projects = new ProjectRegistry(db);
  const project = await projects.registerDirectory(root);
  const conversation = lifecycle.createConversation(project.id);
  let turn = 0;
  const model: ModelProviderAdapter = {
    async completeTurn(input) {
      if (turn++ > 0) {
        // Simulate a provider still working when the host terminates this child.
        await new Promise<void>(resolve => input.signal.addEventListener("abort", () => resolve(), { once: true }));
        input.signal.throwIfAborted();
      }
      return { content: "", finishReason: "tool_calls", toolCalls: [{
        name: "run_command", id: "read_only_check",
        arguments: JSON.stringify({ command: "Write-Output fixture", yieldTimeMs: 10000 }),
      }] };
    },
  };
  const runtime = new AgentRuntime(db, {
    getConfiguration: () => ({ apiFormat: "openai-chat-completions", modelId: "fixture",
      apiKey: "fixture", baseUrl: "https://fixture.invalid/v1", reasoningOptions: [] }),
  }, projects, new ProjectToolRegistry(projects), model, undefined, undefined, null, null, null, null,
  null, undefined, null, log, projector, null, null, null, null, null, {}, lifecycle);
  process.on("disconnect", () => { void runtime.stopAllRuns().finally(() => process.exit(0)); });
  process.send?.({ type: "busy" });
  Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 1_500);
  process.send?.({ type: "responsive" });
  runtime.sendMessage({
    conversationId: conversation.id, content: "Run one read-only check", permissionMode: "request_approval",
  }, event => {
    if (event.type === "tool.approval_requested") {
      process.once("message", decision => {
        runtime.approveToolChange({ approved: decision === "approve", scope: "once",
          runId: event.runId, toolId: event.tool.id });
      });
      process.send?.({ type: "approval" });
    }
    if (event.type === "tool.completed") {
      process.send?.({ type: "tool", id: conversation.id, status: event.tool.status });
    }
  });
}

if (process.argv[2] === "restore") recover(process.argv[3]!);
else void start();
