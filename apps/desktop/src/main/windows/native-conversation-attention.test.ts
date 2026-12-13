import { randomUUID } from "node:crypto";
import { EventEmitter } from "node:events";
import { afterEach, expect, it, vi } from "vitest";
import { conversationToolItemSchema, DEFAULT_AGENT_DIRECTORY_CONFIGURATION, IPC_CHANNELS, userQuestionSchema } from "@agent/protocol";
import type { BrowserWindow } from "electron";
import { AgentDatabase } from "../storage/agent-database.js";
const fixture = vi.hoisted(() => ({ notifications: [] as { emitter: EventEmitter; title: string; body: string; close: () => void }[], badge: vi.fn(), image: vi.fn((data: Buffer) => data) }));
vi.mock("electron", () => ({
  app: { setBadgeCount: fixture.badge }, nativeImage: { createFromBuffer: fixture.image },
  Notification: class extends EventEmitter {
    public static isSupported(): boolean { return true; }
    public constructor(input: { title: string; body: string }) { super(); fixture.notifications.push({ ...input, emitter: this, close: () => this.close() }); }
    public show(): void {}
    public close(): void { this.emit("close"); }
  },
}));
vi.mock("@agent/core", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@agent/core")>()),
  reportMainError: vi.fn(),
  toMainAgentError: (error: unknown) => error,
}));
import { attachNativeConversationAttention } from "./native-conversation-attention.js";
import { publishConversationAttentionEvent } from "./conversation-attention.js";
afterEach(() => { vi.useRealTimers(); vi.clearAllMocks(); fixture.notifications.length = 0; });

it("reads only requested sources, unread results and their still-visible parents", () => {
  const db = new AgentDatabase(":memory:");
  try {
    const root = db.createConversation(null);
    const side = db.forkConversation(root.id, "side");
    const child = db.forkConversation(root.id, "subagent");
    const unrelated = db.createConversation(null);
    const run = db.createRunWithUserMessage(side.id, "checked", "fixture");
    db.finishRun(run.runId, "completed", null);
    const read = (ids: string[], unread: boolean) =>
      new Set(db.listAttentionConversations(ids, unread).map(item => item.id));
    expect(read([], true)).toEqual(new Set([root.id, side.id]));
    expect(read([child.id], false)).toEqual(new Set([root.id, child.id]));
    expect(read([child.id], true)).toEqual(new Set([root.id, side.id, child.id]));
    db.markConversationResultViewed(side.id);
    expect(read([], true)).toEqual(new Set());
    expect(read([unrelated.id], false)).toEqual(new Set([unrelated.id]));
  } finally {
    db.close();
  }
});

it("keeps ordinary run and tool bursts off the synchronous conversation directory path", () => {
  vi.useFakeTimers();
  const database = new AgentDatabase(":memory:");
  const window = { isDestroyed: () => false, setOverlayIcon: vi.fn() };
  const full = vi.spyOn(database, "listConversationHierarchy");
  const approvals = vi.spyOn(database, "listAwaitingApprovalConversationIds");
  const dispose = attachNativeConversationAttention(window as unknown as BrowserWindow, database);
  try {
    approvals.mockClear();
    for (let i = 0; i < 10; i++) {
      const conversation = database.createConversation(null);
      const conversationId = conversation.id;
      const runId = randomUUID();
      publishConversationAttentionEvent({ type: "conversation.updated", conversation });
      publishConversationAttentionEvent({ type: "run.started", conversationId, runId, modelId: "fixture" });
      const tool = conversationToolItemSchema.parse({
        kind: "tool", id: randomUUID(), conversationId, runId, name: "read_file", arguments: "{}",
        createdAt: new Date().toISOString(), result: null, diff: null, batchId: null, status: "running",
      });
      publishConversationAttentionEvent({ type: "tool.started", tool, conversationId, runId });
      publishConversationAttentionEvent({ type: "tool.completed", tool: { ...tool, status: "completed" }, conversationId, runId });
    }
    expect(full).not.toHaveBeenCalled();
    expect(approvals).not.toHaveBeenCalled();
    vi.advanceTimersByTime(150);
    expect(approvals).toHaveBeenCalledOnce();
    expect(full).not.toHaveBeenCalled();
    publishConversationAttentionEvent({ type: "conversation.updated", conversation: database.createConversation(null) });
    dispose();
    vi.advanceTimersByTime(500);
    expect(approvals).toHaveBeenCalledOnce();
  } finally {
    dispose();
    database.close();
  }
});
it("uses native overlay and notification APIs, restores the window and routes the click to the conversation", () => {
  vi.useFakeTimers();
  const database = new AgentDatabase(":memory:"); const conversation = database.createConversation(null);
  const run = database.createRunWithUserMessage(conversation.id, "test", "fixture"); database.finishRun(run.runId, "completed", null);
  const window = { isDestroyed: () => false, isMinimized: () => true, setOverlayIcon: vi.fn(), restore: vi.fn(), show: vi.fn(), focus: vi.fn(), webContents: { send: vi.fn() } };
  const dispose = attachNativeConversationAttention(window as unknown as BrowserWindow, database);
  if (process.platform === "win32") expect(window.setOverlayIcon).toHaveBeenCalledWith(expect.any(Buffer), "1 个未读对话");
  publishConversationAttentionEvent({ type: "run.finished", conversationId: conversation.id, runId: run.runId, status: "completed", error: null });
  vi.advanceTimersByTime(350);
  expect(fixture.notifications[0]).toMatchObject({ title: database.getConversation(conversation.id).title, body: "对话已完成。" });
  fixture.notifications[0]?.emitter.emit("click");
  expect(window.restore).toHaveBeenCalledOnce(); expect(window.show).toHaveBeenCalledOnce(); expect(window.focus).toHaveBeenCalledOnce();
  expect(window.webContents.send).toHaveBeenCalledWith(IPC_CHANNELS.conversationRunEvent, { type: "notification.activated", conversationId: conversation.id });
  dispose(); publishConversationAttentionEvent({ type: "run.finished", conversationId: conversation.id, runId: crypto.randomUUID(), status: "completed", error: null });
  vi.runAllTimers(); expect(fixture.notifications).toHaveLength(1); database.close();
});

it.runIf(process.platform === "win32")("uses live tool and question state for native actions even when the app is minimized", async () => {
  vi.useFakeTimers();
  const database = new AgentDatabase(":memory:");
  const { id: conversationId } = database.createConversation(null);
  const { runId } = database.createRunWithUserMessage(conversationId, "test", "fixture");
  const win = { isDestroyed: () => false, setOverlayIcon: vi.fn(), focus: vi.fn(), webContents: { send: vi.fn() } };
  const execute = vi.fn(() => Promise.resolve());
  const dispose = attachNativeConversationAttention(win as unknown as BrowserWindow, database, undefined, { execute });
  try {
    const tool = conversationToolItemSchema.parse({
      id: randomUUID(), createdAt: new Date().toISOString(), kind: "tool", name: "run_command",
      arguments: JSON.stringify({ command: "pnpm test" }), diff: null, result: null, status: "running", runId, conversationId,
    });
    database.appendToolStarted(tool);
    const approval = { ...tool, status: "awaiting_approval" as const };
    database.updateTool(approval);
    publishConversationAttentionEvent({ type: "tool.approval_requested", tool: approval, runId, conversationId });
    await vi.advanceTimersByTimeAsync(350);
    const first = fixture.notifications[0]!;
    expect(first.body).toContain("pnpm test");
    expect(first).not.toHaveProperty("icon");
    first.emitter.emit("action", { actionIndex: 1 });
    expect(execute).toHaveBeenCalledExactlyOnceWith({ command: "approvals.resolve",
      input: { runId, toolId: tool.id, scope: "once", approved: true } });
    database.updateTool(tool);
    publishConversationAttentionEvent({ type: "tool.started", tool, runId, conversationId });
    const question = userQuestionSchema.parse({
      id: randomUUID(), runId, conversationId, displayConversationId: conversationId, sourceTitle: "门店", toolCallId: "request",
      questions: [{ id: "mode", title: "选择方式", question: "需要哪种配送方式？", options: [{ label: "自提" }] }],
      status: "pending", answers: null, viewed: false, createdAt: new Date().toISOString(), answeredAt: null,
    });
    database.applyUserQuestionProjectionEvent(conversationId, { type: "user_question_updated", payload: { question } });
    publishConversationAttentionEvent({ type: "user_question.updated", reason: "created", conversationId, question });
    await vi.advanceTimersByTimeAsync(350);
    expect(fixture.notifications[1]?.body).toContain("需要哪种配送方式");
    fixture.notifications[1]?.emitter.emit("reply", { reply: "送到门口" });
    expect(execute).toHaveBeenLastCalledWith({ command: "user_questions.answer",
      input: { questionId: question.id, answers: { mode: "送到门口" } } });
    expect(win.focus).not.toHaveBeenCalled();
  } finally {
    dispose();
    database.close();
  }
});

it("excludes hidden team coordinators and syncs badge count when team chat messages are read", () => {
  vi.useFakeTimers();
  const database = new AgentDatabase(":memory:");
  database.syncTeamDirectory(structuredClone(DEFAULT_AGENT_DIRECTORY_CONFIGURATION));
  const instance = database.createTeamInstance({ teamId: "default-team", scope: "global" });
  const lead = database.createConversation(null, { teamId: instance.teamId, threadKind: "team_lead" });
  database.bindTeamExecutionConversation({
    conversationId: lead.id, teamId: instance.teamId,
    teamInstanceId: instance.id, projectId: null, sourceConversationId: null,
  });
  database.setTeamInstanceRoot(instance.id, lead.id);

  const coordinator = database.createConversation(null);
  database.collaboration.bindCoordinatorConversation(instance.id, "default-agent", coordinator.id);
  const run = database.createRunWithUserMessage(coordinator.id, "route", "fixture");
  database.finishRun(run.runId, "completed", null);

  const window = { isDestroyed: () => false, isMinimized: () => false, setOverlayIcon: vi.fn(), restore: vi.fn(), show: vi.fn(), focus: vi.fn(), webContents: { send: vi.fn() } };
  const dispose = attachNativeConversationAttention(window as unknown as BrowserWindow, database);
  if (process.platform === "win32") expect(window.setOverlayIcon).toHaveBeenLastCalledWith(null, "0 个未读对话");
  else expect(fixture.badge).toHaveBeenLastCalledWith(0);

  publishConversationAttentionEvent({ type: "run.finished", conversationId: coordinator.id, runId: run.runId, status: "completed", error: null });
  vi.advanceTimersByTime(350);
  expect(fixture.notifications).toHaveLength(0);

  const message = database.collaboration.postMessage(
    { teamInstanceId: instance.id, content: "群聊最新回复", intent: "notify", requestId: randomUUID() },
    lead.id,
  );
  publishConversationAttentionEvent({ type: "collaboration.changed", conversationId: lead.id, teamInstanceId: instance.id });
  if (process.platform === "win32") expect(window.setOverlayIcon).toHaveBeenLastCalledWith(expect.any(Buffer), "1 个未读对话");
  else expect(fixture.badge).toHaveBeenLastCalledWith(1);

  database.collaboration.markRead({ teamInstanceId: instance.id, throughSequence: message.sequence }, null);
  publishConversationAttentionEvent({ type: "collaboration.changed", conversationId: lead.id, teamInstanceId: instance.id });
  if (process.platform === "win32") expect(window.setOverlayIcon).toHaveBeenLastCalledWith(null, "0 个未读对话");
  else expect(fixture.badge).toHaveBeenLastCalledWith(0);

  dispose();
  database.close();
});
