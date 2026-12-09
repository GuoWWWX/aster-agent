import { randomUUID } from "node:crypto";
import { EventEmitter } from "node:events";
import { afterEach, expect, it, vi } from "vitest";
import { DEFAULT_AGENT_DIRECTORY_CONFIGURATION, IPC_CHANNELS } from "@agent/protocol";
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
