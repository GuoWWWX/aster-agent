import { randomUUID } from "node:crypto";
import { inflateSync } from "node:zlib";
import { afterEach, describe, expect, it, vi } from "vitest";
import { computerAccessRequestSchema, userQuestionSchema, type ConversationToolItem } from "@agent/protocol";
import { AgentDatabase } from "../storage/agent-database.js";
import { ConversationAttention, notificationPreview } from "./conversation-attention.js";
import { unreadBadgePng } from "./unread-badge.js";

const mockTool = (conversationId: string, status: ConversationToolItem["status"]): ConversationToolItem => ({
  id: randomUUID(),
  conversationId,
  runId: randomUUID(),
  status,
  arguments: "{}",
  batchId: null,
  createdAt: new Date().toISOString(),
  diff: null,
  kind: "tool",
  name: "run_command",
  result: null,
});

afterEach(() => vi.useRealTimers());
describe("ConversationAttention", () => {
  it("counts conversations once, ignores child completion and suppresses content acknowledged in the foreground", () => {
    vi.useFakeTimers();
    const database = new AgentDatabase(":memory:");
    const root = { ...database.createConversation(null), hasUnreadResult: true };
    const child = { ...database.forkConversation(root.id, "subagent"), hasUnreadResult: true };
    const question = userQuestionSchema.parse({ id: randomUUID(), conversationId: child.id, displayConversationId: root.id, runId: randomUUID(), toolCallId: "ask", sourceTitle: "测试代理",
      questions: [{ id: "scope", title: "范围", question: "需要覆盖哪些页面？" }], status: "pending", answers: null, createdAt: new Date().toISOString(), answeredAt: null, viewed: false });
    const badge = vi.fn(); const notify = vi.fn();
    const attention = new ConversationAttention({ conversations: () => [root, child], questions: () => [question], result: () => "**已完成**\n检查。", badge, notify, onError: vi.fn() });
    expect(badge).toHaveBeenLastCalledWith(1);
    const event = { type: "run.finished" as const, conversationId: root.id, runId: randomUUID(), status: "completed" as const, error: null };
    attention.handle(event); root.hasUnreadResult = false; question.viewed = true;
    attention.handle({ type: "conversation.updated", conversation: root });
    vi.advanceTimersByTime(350); expect(notify).not.toHaveBeenCalled(); expect(badge).toHaveBeenLastCalledWith(0);
    root.hasUnreadResult = true; attention.handle({ ...event, runId: randomUUID() });
    attention.handle({ ...event, conversationId: child.id, runId: randomUUID() });
    vi.advanceTimersByTime(350); expect(notify).toHaveBeenCalledTimes(1);
    expect(notify).toHaveBeenLastCalledWith(root.title, "已完成 检查。", root.id);
    question.viewed = false; attention.handle({ type: "user_question.updated", conversationId: root.id, question, reason: "created" });
    vi.advanceTimersByTime(350); expect(notify).toHaveBeenLastCalledWith(`${root.title} · 测试代理`, "需要覆盖哪些页面？", root.id);
    attention.dispose(); database.close();
  });

  it("ignores hidden backend coordinators for badge counts and desktop notifications", () => {
    vi.useFakeTimers();
    const database = new AgentDatabase(":memory:");
    const coordinator = {
      ...database.createConversation(null),
      title: "默认 Agent · 后台协调",
      coordinationTeamInstanceId: randomUUID(),
      hasUnreadResult: true,
    };
    const question = userQuestionSchema.parse({
      id: randomUUID(),
      conversationId: coordinator.id,
      displayConversationId: coordinator.id,
      runId: randomUUID(),
      toolCallId: "ask",
      sourceTitle: "后台协调",
      questions: [{ id: "q", title: "确认", question: "是否继续？" }],
      status: "pending",
      answers: null,
      createdAt: new Date().toISOString(),
      answeredAt: null,
      viewed: false,
    });
    const badge = vi.fn();
    const notify = vi.fn();
    const attention = new ConversationAttention({
      conversations: () => [coordinator],
      questions: () => [question],
      awaitingApprovalConversationIds: () => [coordinator.id],
      result: () => "已协调",
      badge,
      notify,
      onError: vi.fn(),
    });
    expect(badge).toHaveBeenLastCalledWith(0);
    attention.handle({ type: "run.finished", conversationId: coordinator.id, runId: randomUUID(), status: "completed", error: null });
    attention.handle({ type: "user_question.updated", conversationId: coordinator.id, question, reason: "created" });
    vi.advanceTimersByTime(350);
    expect(notify).not.toHaveBeenCalled();
    expect(badge).toHaveBeenLastCalledWith(0);
    attention.dispose();
    database.close();
  });

  it("rolls side unreads and approvals up to roots, ignores subagent unreads, and tracks team chats", () => {
    const database = new AgentDatabase(":memory:");
    const root = database.createConversation(null);
    const side = { ...database.forkConversation(root.id, "side"), hasUnreadResult: true };
    const subagent = { ...database.forkConversation(root.id, "subagent"), hasUnreadResult: true };
    const isolatedSubagent = { ...database.createConversation(null), threadKind: "subagent" as const, hasUnreadResult: true };
    const secondRoot = database.createConversation(null);
    let approvals: string[] = [];
    let unreadTeams: string[] = [];
    const badge = vi.fn();
    const attention = new ConversationAttention({
      conversations: () => [root, side, subagent, isolatedSubagent, secondRoot],
      questions: () => [],
      awaitingApprovalConversationIds: () => approvals,
      unreadTeamInstanceIds: () => unreadTeams,
      result: () => null,
      badge,
      notify: vi.fn(),
      onError: vi.fn(),
    });
    // Only side rolls up to root; subagent and isolatedSubagent unreads are excluded.
    expect(badge).toHaveBeenLastCalledWith(1);

    // Deduplicate pending approval on subagent against unread side on same root; add team chat.
    const teamId = randomUUID();
    approvals = [subagent.id];
    unreadTeams = [teamId];
    attention.handle({ type: "tool.approval_requested", conversationId: subagent.id, runId: randomUUID(), tool: mockTool(subagent.id, "awaiting_approval") });
    expect(badge).toHaveBeenLastCalledWith(2);

    // run.started clearing side unread leaves approval + team chat (2); clearing approval drops to 1.
    side.hasUnreadResult = false;
    attention.handle({ type: "run.started", conversationId: side.id, modelId: "gpt-6-luna", runId: randomUUID() });
    expect(badge).toHaveBeenLastCalledWith(2);

    approvals = [];
    attention.handle({ type: "tool.started", conversationId: subagent.id, runId: randomUUID(), tool: mockTool(subagent.id, "running") });
    expect(badge).toHaveBeenLastCalledWith(1);

    // Clearing unread team chat via collaboration.changed drops badge to 0.
    unreadTeams = [];
    attention.handle({ type: "collaboration.changed", conversationId: secondRoot.id, teamInstanceId: teamId });
    expect(badge).toHaveBeenLastCalledWith(0);

    // Approval on secondRoot clears cleanly on tool.completed / run.finished.
    approvals = [secondRoot.id];
    attention.handle({ type: "tool.approval_requested", conversationId: secondRoot.id, runId: randomUUID(), tool: mockTool(secondRoot.id, "awaiting_approval") });
    expect(badge).toHaveBeenLastCalledWith(1);
    approvals = [];
    attention.handle({ type: "tool.completed", conversationId: secondRoot.id, runId: randomUUID(), tool: mockTool(secondRoot.id, "completed") });
    expect(badge).toHaveBeenLastCalledWith(0);

    attention.dispose();
    database.close();
  });

  it("contains OS failures and disposes pending notifications", () => {
    vi.useFakeTimers(); const database = new AgentDatabase(":memory:"); const conversation = { ...database.createConversation(null), hasUnreadResult: true };
    const error = vi.fn(); const notify = vi.fn();
    const attention = new ConversationAttention({ conversations: () => [conversation], questions: () => [], result: () => "done", badge: () => { throw new Error("OS unavailable"); }, notify, onError: error });
    expect(error).toHaveBeenCalledTimes(1);
    attention.handle({ type: "run.finished", conversationId: conversation.id, runId: randomUUID(), status: "completed", error: null });
    attention.dispose(); vi.runAllTimers(); expect(notify).not.toHaveBeenCalled(); database.close();
  });
  it("produces bounded previews and decodable transparent number badges", () => {
    expect(notificationPreview(`<think>private</think> **完成** ${"x".repeat(500)}`)).toHaveLength(300);
    for (const count of [1, 12, 99, 100]) {
      const png = unreadBadgePng(count);
      expect(png.subarray(0, 8)).toEqual(Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]));
      expect(png.readUInt32BE(16)).toBe(32); expect(png.readUInt32BE(20)).toBe(32);
      const idatOffset = png.indexOf("IDAT"); const length = png.readUInt32BE(idatOffset - 4);
      const pixels = inflateSync(png.subarray(idatOffset + 4, idatOffset + 4 + length));
      expect(pixels).toHaveLength(32 * 129); expect(pixels[4]).toBe(0);
      expect(pixels.includes(255)).toBe(true);
    }
    expect(unreadBadgePng(1)).not.toEqual(unreadBadgePng(12));
  });

  it("tracks pending computer access requests in badges and notifications until resolved or cancelled", () => {
    vi.useFakeTimers();
    const database = new AgentDatabase(":memory:");
    const root = database.createConversation(null);
    const badge = vi.fn();
    const notify = vi.fn();
    const request = computerAccessRequestSchema.parse({
      id: randomUUID(),
      conversationId: root.id,
      displayConversationId: root.id,
      sourceTitle: "主对话",
      runId: null,
      application: { id: randomUUID(), name: "画图", executablePath: "C:\\Windows\\System32\\mspaint.exe", enabled: true },
      iconDataUrl: null,
      status: "pending",
      decision: null,
      createdAt: new Date().toISOString(),
    });
    let accessRequests = [request];

    const attention = new ConversationAttention({
      conversations: () => [root],
      questions: () => [],
      computerAccessRequests: () => accessRequests,
      result: () => null,
      badge,
      notify,
      onError: vi.fn(),
    });
    expect(badge).toHaveBeenLastCalledWith(1);

    attention.handle({
      type: "computer_access.updated",
      conversationId: root.id,
      request,
      reason: "created",
    });
    vi.advanceTimersByTime(350);
    expect(notify).toHaveBeenCalledWith(root.title, "电脑控制请求访问「画图」，点击前往授权", root.id);

    accessRequests = [];
    attention.handle({
      type: "computer_access.updated",
      conversationId: root.id,
      request: { ...request, status: "resolved", decision: "session" },
      reason: "resolved",
    });
    expect(badge).toHaveBeenLastCalledWith(0);
    attention.dispose();
    database.close();
  });
});
