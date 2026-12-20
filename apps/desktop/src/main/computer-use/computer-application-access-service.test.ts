import { randomUUID } from "node:crypto";
import { describe, expect, it, vi } from "vitest";
import type { ConversationRunEvent, ConversationSummary } from "@agent/protocol";
import { ComputerApplicationAccessService } from "./computer-application-access-service.js";

const application = {
  id: "11111111-1111-4111-8111-111111111111",
  name: "mspaint",
  executablePath: "C:\\Windows\\System32\\mspaint.exe",
  enabled: true,
};

function makeConversation(
  id: string,
  title: string,
  parentConversationId: string | null = null,
): ConversationSummary {
  const now = new Date().toISOString();
  return {
    id,
    title,
    activeRunId: null,
    activeSubagentCount: 0,
    hasUnreadResult: false,
    agentId: null,
    archivedAt: null,
    createdAt: now,
    isArchived: false,
    isPinned: false,
    lastRunStatus: "completed",
    modelSelection: null,
    parentConversationId,
    pinOrder: null,
    projectId: null,
    teamId: null,
    teamWorkItemId: null,
    threadKind: parentConversationId === null ? "agent" : "subagent",
    updatedAt: now,
    workspaceRootPath: null,
  };
}

describe("ComputerApplicationAccessService", () => {
  it("routes requests inline with software icon, resolves subagent root, and clears on response", async () => {
    const rootId = randomUUID();
    const childId = randomUUID();
    const runId = randomUUID();
    const conversations = new Map<string, ConversationSummary>([
      [rootId, makeConversation(rootId, "主对话")],
      [childId, makeConversation(childId, "绘图子代理", rootId)],
    ]);
    const events: ConversationRunEvent[] = [];
    const service = new ComputerApplicationAccessService({
      conversation: (id) => conversations.get(id) ?? null,
      emit: (event) => events.push(event),
      loadIcon: vi.fn().mockResolvedValue("data:image/png;base64,aGVsbG8="),
    });

    const controller = new AbortController();
    const decisionPromise = service.request(application, controller.signal, {
      conversationId: childId,
      runId,
    });

    await vi.waitFor(() => expect(service.list(rootId)).toHaveLength(1));
    const pending = service.list(rootId)[0]!;
    expect(pending.displayConversationId).toBe(rootId);
    expect(pending.conversationId).toBe(childId);
    expect(pending.sourceTitle).toBe("绘图子代理");
    expect(pending.iconDataUrl).toBe("data:image/png;base64,aGVsbG8=");
    expect(service.list(childId)).toHaveLength(1);
    expect(events[0]).toMatchObject({
      type: "computer_access.updated",
      conversationId: rootId,
      reason: "created",
    });

    const resolved = service.respond({ requestId: pending.id, decision: "permanent" });
    expect(resolved.status).toBe("resolved");
    expect(resolved.decision).toBe("permanent");
    await expect(decisionPromise).resolves.toBe("permanent");
    expect(service.list(rootId)).toEqual([]);
    expect(events[1]).toMatchObject({
      type: "computer_access.updated",
      conversationId: rootId,
      reason: "resolved",
    });
  });

  it("drops invalid icons gracefully, denies missing conversation context, and cancels on abort or cancelAll", async () => {
    const conversationId = randomUUID();
    const events: ConversationRunEvent[] = [];
    const service = new ComputerApplicationAccessService({
      conversation: () => makeConversation(conversationId, "画图测试"),
      emit: (event) => events.push(event),
      loadIcon: vi.fn().mockResolvedValue("https://not-a-data-url.example/icon.png"),
    });

    await expect(service.request(application, new AbortController().signal)).resolves.toBe("deny");
    expect(service.list()).toEqual([]);

    const abort = new AbortController();
    const abortedRequest = service.request(application, abort.signal, { conversationId });
    await vi.waitFor(() => expect(service.list(conversationId)).toHaveLength(1));
    expect(service.list(conversationId)[0]?.iconDataUrl).toBeNull();

    abort.abort(new Error("aborted"));
    await expect(abortedRequest).rejects.toThrow("aborted");
    expect(service.list(conversationId)).toEqual([]);
    expect(events.at(-1)).toMatchObject({ type: "computer_access.updated", reason: "cancelled" });

    const stoppedRequest = service.request(application, new AbortController().signal, { conversationId });
    await vi.waitFor(() => expect(service.list(conversationId)).toHaveLength(1));
    const pendingId = service.list(conversationId)[0]!.id;
    service.cancelAll();
    await expect(stoppedRequest).rejects.toThrow("电脑控制已停止");
    expect(() => service.respond({ requestId: pendingId, decision: "session" })).toThrow();
  });
});
