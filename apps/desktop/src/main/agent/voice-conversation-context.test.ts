import { afterEach, expect, it, vi } from "vitest";
import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { CompanionController } from "../companions/companion-controller.js";
import { CompanionStore } from "../companions/companion-store.js";
import { createCompanionToolPlugin } from "../companions/companion-tool-plugin.js";
import { ThreadLog } from "../storage/thread-log.js";
import { EventProjector } from "../storage/event-projector.js";
import { ConversationLifecycleService } from "../storage/conversation-lifecycle-service.js";
import { AgentDatabase } from "../storage/agent-database.js";
import { ProjectRegistry } from "@agent/core";
import { ProjectToolRegistry } from "../tools/project-tool-registry.js";
import type { CompleteTurnInput, ModelTurnResult } from "@agent/core";
import type { ConversationAgentBinding, ConversationRunEvent, SendConversationMessageInput } from "@agent/protocol";
import { AgentRuntime } from "./agent-runtime.js";

const cleanups: Array<() => Promise<void>> = [];
afterEach(async () => { for (const cleanup of cleanups.splice(0)) await cleanup(); });
function fixture(answer?: (input: CompleteTurnInput) => ModelTurnResult, threadRoot?: string, generateTurnSummaries = false, onRunFinished?: () => Promise<void>) {
  const db = new AgentDatabase(":memory:");
  const projects = new ProjectRegistry(db);
  const tools = new ProjectToolRegistry(projects);
  const requests: CompleteTurnInput[] = [];
  const events: ConversationRunEvent[] = [];
  const log = threadRoot ? new ThreadLog(threadRoot) : null;
  const projector = log ? new EventProjector(db, log) : null;
  const lifecycle = log && projector ? new ConversationLifecycleService(db, log, projector) : null;
  let companions: CompanionController | null = null;
  const plugin = createCompanionToolPlugin({ getController: () => companions, getScheduledTasks: () => null, projects });
  const runtime = new AgentRuntime(db, { getConfiguration: () => ({
    apiKey: "test", apiFormat: "openai-chat-completions", baseUrl: "https://fixture.invalid/v1",
    modelId: "fixture", reasoningOptions: [{ kind: "effort", value: "low" }, { kind: "effort", value: "high" }],
  }) }, projects, tools, { completeTurn: input => {
    requests.push(input);
    const result = answer?.(input) ?? { content: "答：" + input.messages.findLast(m => m.role === "user")?.content, finishReason: "stop", toolCalls: [] };
    if (result.content) input.onTextDelta(result.content);
    return Promise.resolve(result);
  } }, undefined, undefined, null, null, null, null, null, undefined, null, log, projector,
  null, null, null, null, null, {
    generateTurnSummaries, toolPlugins: [{ ...plugin, ...(onRunFinished ? { onRunFinished } : {}) }],
    companionBindingFor: cid => companions?.getConversationAgentBinding(cid),
  }, lifecycle);
  function openCompanion() {
    if (!lifecycle || !threadRoot) throw Error("Companion fixture requires thread storage");
    companions ??= new CompanionController({
      store: new CompanionStore(path.join(path.dirname(threadRoot), "companions.json")),
      database: db, lifecycle, runtime, projects,
      credentials: { getStatus: () => ({
        configured: false, baseUrl: null, modelId: null, providerId: null, models: [], recentSelection: null,
        supportsStreaming: true, supportsTools: true,
      }) },
      emitConversationRunEvent: () => undefined, reportError: error => { throw error; },
    });
    const profile = companions.getState().companions[0]!;
    return { profile, session: companions.ensureConversation({ id: profile.id }) };
  }
  const createConversation = (projectId: string | null) => (lifecycle ?? db).createConversation(projectId).id;
  const id = createConversation(null);
  cleanups.push(async () => { await runtime.stopAllRuns(); await tools.dispose(); db.close(); });
  async function send(content: string, voice = true, conversationId = id, agent?: ConversationAgentBinding) {
    const input: SendConversationMessageInput = { conversationId, content, ...(agent ? { agent } : {}), permissionMode: "full_access", reasoning: { kind: "effort", value: "high" }, ...(voice ? { inputSource: "voice" } : {}) };
    const start = requests.length;
    await new Promise<void>((resolve, reject) => {
      runtime.sendMessage(input, event => {
        events.push(event);
        if (event.type === "run.finished") {
          if (event.status !== "completed") reject(new Error(event.error ?? event.status));
          else resolve();
        }
      });
    });
    await vi.waitFor(() => expect(db.getConversation(conversationId).activeRunId).toBeNull());
    return requests.slice(start);
  }
  return { db, id, send, events, projects, createConversation, openCompanion, runtime };
}


it("accepts repeated spoken interruptions during cleanup and runs only the surviving follow-up", async () => {
  const root = await mkdtemp(path.join(os.tmpdir(), "aster-voice-interrupt-"));
  cleanups.push(() => rm(root, { recursive: true, force: true }));
  let release!: () => void;
  const cleanup = new Promise<void>(resolve => { release = resolve; });
  const f = fixture(undefined, path.join(root, "threads"), false, () => cleanup);
  const events: ConversationRunEvent[] = [];
  const emit = (event: ConversationRunEvent): void => { events.push(event); };
  const send = (content: string) => {
    const accepted = f.runtime.sendMessage({ content, conversationId: f.id, inputSource: "voice", deliveryMode: "steer" }, emit);
    if (accepted.kind !== "started") throw Error("expected a fresh turn");
    return accepted.runId;
  };
  let last: string;
  try {
    const first = send("检查丢包率");
    let acknowledged = false;
    const cancelled = f.runtime.cancelConversation(f.id, emit).then(() => { acknowledged = true; });
    await vi.waitFor(() => expect(events).toContainEqual(expect.objectContaining({ type: "run.finished", runId: first, status: "cancelled" })));
    expect(acknowledged).toBe(false);
    const second = send("延迟是多少？");
    void f.runtime.cancelConversation(f.id, emit);
    last = send("确定吗？");
    expect(events.filter(e => e.type === "run.started" && (e.runId === second || e.runId === last))).toHaveLength(0);
    expect(f.db.getConversationRunOutcome(f.id, second)?.status).toBe("cancelled");
    release();
    await cancelled;
    expect(acknowledged).toBe(true);
  } finally { release(); }
  await vi.waitFor(() => expect(events).toContainEqual(expect.objectContaining({ type: "run.finished", runId: last, status: "completed" })));
  expect(events.filter(e => e.type === "run.started" && e.runId === last)).toHaveLength(1);
  expect(f.db.listTimeline(f.id).filter(item => item.kind === "message" && item.role === "user" && item.content === "确定吗？")).toHaveLength(1);
  expect(f.db.listPendingMessages(f.id)).toEqual([]);
});

it("keeps the same session history, system instructions, tool list and reasoning for speech and typing", async () => {
  const f = fixture();
  const first = "请记住设计细节：" + "素材".repeat(550) + "，车架配色用琥珀色。";
  const [typed] = await f.send(first, false);
  await f.send("第二轮用语音补充：车轮逆时针转。");
  await f.send("第三轮讨论背景", false);
  await f.send("第四轮讨论速度", false);
  const [spoken, ...extra] = await f.send("刚才那个怎么弄？");
  expect(extra).toHaveLength(0);
  expect(spoken!.tools).toEqual(typed!.tools);
  expect(spoken!.reasoning).toEqual(typed!.reasoning);
  expect(spoken!.maxOutputTokens).toBe(typed!.maxOutputTokens);
  expect(spoken!.messages).toEqual(expect.arrayContaining([
    expect.objectContaining({ role: "user", content: first }),
    expect.objectContaining({ role: "user", content: "第二轮用语音补充：车轮逆时针转。" }),
    expect.objectContaining({ role: "assistant", content: "答：第三轮讨论背景" }),
  ]));
  expect(spoken!.messages.filter(m => m.role === "user" && m.content === "刚才那个怎么弄？")).toHaveLength(1);
  expect(spoken!.messages.some(m => m.role === "system" && m.content.includes("You are an independent Agent."))).toBe(true);
  const [greeting] = await f.send("你好");
  expect(greeting!.tools).toEqual(typed!.tools);
  expect(f.db.listTimeline(f.id).some(i => i.kind === "tool" || (i.kind === "message" && i.content === "我来处理。"))).toBe(false);
});

it("restores an existing companion binding, then keeps its identity, scoped tools and history across both input modes", async () => {
  const root = await mkdtemp(path.join(os.tmpdir(), "aster-voice-companion-"));
  cleanups.push(() => rm(root, { force: true, recursive: true }));
  const f = fixture(undefined, path.join(root, "threads"));
  const { profile, session } = f.openCompanion();
  const fallback = { id: "default-agent", name: "默认 Agent", role: "其他角色", instructions: "错误的角色说明", isDefault: true, avatarIcon: null };
  f.db.bindConversationAgent(session.id, fallback);
  expect(f.openCompanion().session.agentId).toBe(profile.id);
  f.db.bindConversationAgent(session.id, fallback);
  const [typed] = await f.send("请记住蓝色车架", false, session.id, fallback);
  const [spoken] = await f.send("我刚说了什么？", true, session.id, fallback);
  expect(f.db.getConversationAgentBinding(session.id)?.id).toBe(profile.id);
  for (const request of [typed!, spoken!]) {
    expect(request.tools.some(tool => tool.name === "manage_companion_watchers")).toBe(true);
    const system = request.messages.filter(m => m.role === "system").map(m => m.content).join("\n");
    expect(system).toContain("常驻全局助手身份：" + profile.name);
    expect(system).not.toContain(fallback.instructions);
    if (profile.instructions) expect(system).toContain(profile.instructions);
  }
  expect(spoken!.messages.some(m => m.role === "user" && m.content === "请记住蓝色车架")).toBe(true);
  const queued = f.db.enqueuePendingMessage({ conversationId: session.id, content: "接着说", inputSource: "voice", agent: fallback });
  await new Promise<void>((resolve, reject) => {
    f.runtime.promotePendingMessage(queued.id, e => {
      if (e.type === "run.finished") {
        if (e.status === "completed") resolve(); else reject(Error(e.error ?? e.status));
      }
    });
  });
  expect(f.db.getConversationAgentBinding(session.id)?.id).toBe(profile.id);
  const [ordinary] = await f.send("你好", true, f.id, fallback);
  expect(ordinary!.tools.some(tool => tool.name === "manage_companion_watchers")).toBe(false);
  expect(f.db.getConversationAgentBinding(f.id)?.id).toBe(fallback.id);
});

it("persists a voice turn's summary using the same policy as a typed turn", async () => {
  const f = fixture(undefined, undefined, true);
  for (const [text, voice] of [["车架改成蓝色", false], ["车把保持黑色", true]] as const) {
    await f.send(text, voice);
    const run = f.events.findLast(e => e.type === "run.finished");
    expect(run?.type).toBe("run.finished");
    await vi.waitFor(() => expect(f.db.getConversationTurnSummary(run!.runId)?.summary).toContain(text));
  }
});

it("continues a typed project task from an implicit spoken request, executes tools and remembers their result", async () => {
  const root = await mkdtemp(path.join(os.tmpdir(), "aster-voice-project-"));
  cleanups.push(() => rm(root, { force: true, recursive: true }));
  const f = fixture(input => {
    // Runtime progress reminders can follow a tool result without changing the user's request.
    const turns = input.messages.filter(message => !message.runtimeProgress);
    const question = turns.findLast(m => m.role === "user")?.content;
    const last = turns.at(-1);
    if (question !== "你自己弄啊。") return { content: "明白。", finishReason: "stop", toolCalls: [] };
    if (!input.tools.some(t => t.name === "read_file") || !input.tools.some(t => t.name === "write_file")) {
      return { content: "缺少项目工具。", finishReason: "stop", toolCalls: [] };
    }
    if (last?.role !== "tool") return { content: "", finishReason: "tool_calls", toolCalls: [
      { id: "voice-read", name: "read_file", arguments: '{"path":"brief.txt"}' },
    ] };
    if (last.toolCallId === "voice-read") {
      expect(last.content).toContain("pelican-proof-42");
      return { content: "", finishReason: "tool_calls", toolCalls: [
        { id: "voice-write", name: "write_file", arguments: '{"path":"pelican.svg","content":"<svg><title>pelican-proof-42</title></svg>"}' },
      ] };
    }
    return { content: "已写好 pelican.svg。", finishReason: "stop", toolCalls: [] };
  }, path.join(root, "threads"));
  await writeFile(path.join(root, "brief.txt"), "pelican-proof-42");
  const project = await f.projects.registerDirectory(root);
  const id = f.createConversation(project.id);
  await f.send("按 brief.txt 完成骑车鹈鹕动画，写到 pelican.svg。", false, id);
  await f.send("你自己弄啊。", true, id);
  expect(await readFile(path.join(root, "pelican.svg"), "utf8")).toContain("pelican-proof-42");
  const completed = f.db.listTimeline(id).filter(i => i.kind === "tool" && i.status === "completed");
  expect(completed.map(i => i.kind === "tool" && i.name)).toEqual(["read_file", "write_file"]);
  const [next] = await f.send("刚才读到了什么？", true, id);
  expect(next!.messages.some(m => m.role === "tool" && m.content.includes("pelican-proof-42"))).toBe(true);
  expect(next!.messages.filter(m => m.role === "assistant").map(m => m.content)).toContain("已写好 pelican.svg。");
});
