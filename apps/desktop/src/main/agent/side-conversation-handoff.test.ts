import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { ConversationRunEvent, SendConversationMessageInput } from "@agent/protocol";
import { ModelResponseError, ProjectRegistry, type ModelProviderAdapter } from "@agent/core";
import { AgentRuntime } from "./agent-runtime.js";
import { ProjectToolRegistry } from "../tools/project-tool-registry.js";
import { AgentDatabase } from "../storage/agent-database.js";
import { activeTaskListContextMessage } from "./task-list-context.js";
import { startSideHandoff, resolveHandoffSource } from "./side-conversation-handoff.js";

describe("side conversation handoff", () => {
  let db: AgentDatabase;
  let parent: string;
  beforeEach(() => {
    db = new AgentDatabase(":memory:");
    parent = db.createConversation(null).id;
  });
  afterEach(() => db.close());

  function dispatch(source: Parameters<typeof startSideHandoff>[2], reject = false) {
    let input: SendConversationMessageInput | undefined;
    let publish: (event: ConversationRunEvent) => void = () => {};
    const runId = crypto.randomUUID();
    const child = startSideHandoff(db, parent, source, () => db.forkConversation(parent, "side"), {
      sendMessage: (message, emit, options) => {
        if (reject) throw new Error("provider unavailable");
        input = message;
        publish = emit;
        const accepted = { runId, userMessage: {} as never };
        options?.beforeRunScheduled?.(accepted);
        return { ...accepted, kind: "started" };
      },
    }, id => db.deletePendingMessage(id), vi.fn(), vi.fn(), vi.fn(), error => { throw error; });
    return { input, child, retry: () => publish({
      type: "model.retry_updated", conversationId: child.id, runId,
      retry: { id: crypto.randomUUID(), kind: "model_retry", conversationId: child.id, runId, attempt: 2,
        maxAttempts: 5, reason: "响应未完成", status: "retrying", retryInMs: 2000,
        createdAt: child.createdAt, updatedAt: child.createdAt },
    }), finish: (status: "completed" | "failed" | "cancelled" = "completed") => publish({ type: "run.finished", conversationId: child.id,
      status, runId, error: null }) };
  }

  it("persists the selected task, observes completion and rejects stale or repeated clicks", () => {
    const list = db.createTaskList(parent, [
      { status: "pending", title: "检查地图", description: "对照路口 [计划](plan.md#L9-L19)" },
      { status: "pending", title: "另外一件事" },
    ]);
    const source = { kind: "task" as const, taskId: list.tasks[0]!.id, updatedAt: list.updatedAt };
    expect(() => resolveHandoffSource(db, parent, { ...source, updatedAt: "stale" })).toThrow();
    const { input, child, finish } = dispatch(source);
    expect(child.parentConversationId).toBe(parent);
    expect(input?.content).toContain("对照路口");
    expect(input?.content).toContain("plan.md#L9-L19");
    expect(input?.content).toContain("核对验收条件");
    expect(input?.content).not.toContain("另外一件事");
    expect(db.getTaskList(parent)?.tasks[0]?.delegatedConversationId).toBe(child.id);
    expect(activeTaskListContextMessage(db.getTaskList(parent))?.content).toContain(child.id);
    expect(() => dispatch(source)).toThrow();
    expect(db.listConversationForks(parent)).toHaveLength(1);
    finish();
    expect(db.getTaskList(parent)?.tasks[0]).toMatchObject({ status: "pending", delegation: { status: "returned" } });
    const notices = db.listUnreadAgentMessages(parent);
    expect(notices.map(item => item.senderConversationId)).toEqual([child.id, child.id]);
    expect(notices.every(item => item.autoWake === false && item.handoff === true)).toBe(true);
    expect(notices.every(item => !item.content.includes(child.id))).toBe(true);
    expect(db.listContextMessages(parent).at(-1)?.content).toContain("核验结果");
  });

  it("shows retry progress, distinguishes a stop and ignores late events after reassignment", () => {
    const list = db.createTaskList(parent, [{ status: "pending", title: "检查结果" }]);
    const source = { kind: "task" as const, taskId: list.tasks[0]!.id, updatedAt: list.updatedAt };
    const first = dispatch(source);
    first.retry();
    expect(db.getTaskList(parent)?.tasks[0]?.delegation).toEqual({ status: "retrying", attempt: 2, maxAttempts: 5 });
    first.finish("cancelled");
    const stopped = db.getTaskList(parent)!;
    expect(stopped.tasks[0]).toMatchObject({ status: "failed", delegation: { status: "stopped" } });
    const next = dispatch({ ...source, updatedAt: stopped.updatedAt });
    first.retry();
    expect(db.getTaskList(parent)?.tasks[0]?.delegation).toBeUndefined();
    expect(db.getTaskList(parent)?.tasks[0]?.delegatedConversationId).toBe(next.child.id);
  });

  it("allows a failed child to be retried without a late result overwriting a different task", () => {
    const list = db.createTaskList(parent, [{ status: "pending", title: "检查结果" }]);
    const source = { kind: "task" as const, taskId: list.tasks[0]!.id, updatedAt: list.updatedAt };
    const first = dispatch(source);
    first.finish("failed");
    const failed = db.getTaskList(parent)!;
    expect(failed.tasks[0]?.status).toBe("failed");
    const next = dispatch({ ...source, updatedAt: failed.updatedAt });
    expect(db.getTaskList(parent)?.tasks[0]?.delegatedConversationId).toBe(next.child.id);
    db.updateTaskList(parent, [{ status: "pending", title: "下一轮任务" }]);
    next.finish("cancelled");
    expect(db.getTaskList(parent)?.tasks[0]?.status).toBe("pending");
  });

  it("preserves the original input on failure, then withdraws only the accepted queue item", () => {
    const original = { conversationId: parent, content: "review", deliveryMode: "queue" as const,
      referencedProjectPaths: ["doc/a.md"] };
    const first = db.enqueuePendingMessage(original);
    const second = db.enqueuePendingMessage({ ...original, content: "other" });
    const source = { kind: "queue" as const, pendingMessageId: first.id };
    expect(() => dispatch(source, true)).toThrow("provider unavailable");
    expect(db.listPendingMessages(parent)).toEqual([first, second]);
    const { child, input } = dispatch(source);
    expect(input).toMatchObject({ ...original, conversationId: child.id });
    expect(db.listPendingMessages(parent)).toEqual([second]);
    expect(() => dispatch(source)).toThrow();
  });

  it("copies pending attachment metadata under a fresh child id and keeps the shared bytes referenced", () => {
    const id = crypto.randomUUID();
    db.createConversationAttachment({
      contextTokens: 12, conversationId: parent, createdAt: new Date().toISOString(),
      extractedTextPath: null, id, kind: "file", messageId: null, mimeType: "text/plain", name: "notes.txt",
      pendingMessageId: null, projectPath: null, sizeBytes: 24, source: "upload",
      storedPath: "D:\\managed\\notes.txt", truncated: false,
    });
    const queued = db.enqueuePendingMessage({ content: "", conversationId: parent, attachmentIds: [id] });
    const { input, child } = dispatch({ kind: "queue", pendingMessageId: queued.id });
    const copyId = input!.attachmentIds![0]!;
    expect(copyId).not.toBe(id);
    expect(db.getConversationAttachment(child.id, copyId)).toMatchObject({ name: "notes.txt", pendingMessageId: null });
    expect(db.isConversationAttachmentFileReferencedOutside("D:\\managed\\notes.txt", [id])).toBe(true);
  });

  it("recovers a side task after an interrupted stream without replaying the task or waking the parent", async () => {
    const projects = new ProjectRegistry(db);
    const completeTurn = vi.fn<ModelProviderAdapter["completeTurn"]>()
      .mockRejectedValueOnce(new ModelResponseError("private upstream details", "socket_interrupted"))
      .mockResolvedValue({ content: "核对完成", finishReason: "stop", toolCalls: [] });
    const runtime = new AgentRuntime(db, { getConfiguration: () => ({
      apiKey: "test", apiFormat: "openai-responses", baseUrl: "https://example.test/v1",
      modelId: "test-model", reasoningOptions: [],
    }) }, projects, new ProjectToolRegistry(projects), { completeTurn });
    try {
      const list = db.createTaskList(parent, [{ title: "核对两行文本", status: "pending" }]);
      const events: ConversationRunEvent[] = [];
      const child = runtime.handoffToSideConversation(parent,
        { kind: "task", taskId: list.tasks[0]!.id, updatedAt: list.updatedAt },
        () => db.forkConversation(parent, "side"), event => events.push(event));
      await vi.waitFor(() => expect(db.getConversation(child.id).lastRunStatus).toBe("completed"), { timeout: 4000 });
      expect(completeTurn).toHaveBeenCalledTimes(2);
      expect(completeTurn.mock.calls[0]?.[0].preferHttp).toBeUndefined();
      expect(completeTurn.mock.calls[1]?.[0].preferHttp).toBe(true);
      expect(events.filter(event => event.type === "model.retry_updated").map(event => event.retry.reason))
        .toEqual(["模型连接在响应完成前中断，改用 HTTP 重试。", "模型连接在响应完成前中断，改用 HTTP 重试。"]);
      expect(db.getTaskList(parent)?.tasks[0]?.delegation).toEqual({ status: "returned" });
      expect(db.getConversation(parent).activeRunId).toBeNull();
      expect(db.listConversationForks(parent)).toHaveLength(1);
    } finally {
      await runtime.stopAllRuns();
    }
  });

  it("runs exactly one real runtime turn in a side chat and leaves the parent idle", async () => {
    const projects = new ProjectRegistry(db);
    const completeTurn = vi.fn<ModelProviderAdapter["completeTurn"]>(input => {
      input.onTextDelta("已处理");
      return Promise.resolve({ content: "已处理", finishReason: "stop", toolCalls: [] });
    });
    const runtime = new AgentRuntime(db, { getConfiguration: () => ({
      apiKey: "test", apiFormat: "openai-chat-completions", baseUrl: "https://example.test/v1",
      modelId: "test-model", reasoningOptions: [],
    }) }, projects, new ProjectToolRegistry(projects), { completeTurn });
    try {
      const source = db.enqueuePendingMessage({ conversationId: parent, content: "只调查这个问题" });
      const events: ConversationRunEvent[] = [];
      const child = runtime.handoffToSideConversation(parent, { kind: "queue", pendingMessageId: source.id },
        () => db.forkConversation(parent, "side"), event => events.push(event));
      expect(db.listPendingMessages(parent)).toEqual([]);
      await vi.waitFor(() => expect(db.getConversation(child.id).lastRunStatus).toBe("completed"));
      expect(completeTurn).toHaveBeenCalledTimes(1);
      expect(db.getConversation(parent).activeRunId).toBeNull();
      expect(events.filter(event => event.type === "agent_message.received")).toHaveLength(2);
      expect(db.listUnreadAgentMessages(parent).at(-1)?.content).toContain("核验");
    } finally {
      await runtime.stopAllRuns();
    }
  });

  it("rejects a different owner and promoted messages before forking", () => {
    const outside = db.createConversation(null);
    const other = db.enqueuePendingMessage({ conversationId: outside.id, content: "outside" });
    const steer = db.enqueuePendingMessage({ conversationId: parent, content: "now", deliveryMode: "steer" });
    for (const message of [other, steer]) {
      expect(() => dispatch({ kind: "queue", pendingMessageId: message.id })).toThrow();
    }
    expect(db.listConversationForks(parent)).toEqual([]);
  });
});
