import { afterEach, describe, expect, it, vi } from "vitest";

import { MockAgentClient } from "@agent/client";
import { conversationActivityRows } from "../../chat/session/conversation-activity.js";
import { updateSideSessionsForRunEvent, upsertSideSession } from "../right-sidebar-workspace.js";

afterEach(() => {
  vi.useRealTimers();
});

describe("sidebar conversation run projection", () => {
  it("notifies sidebar and activity views when a completed result is viewed while retaining live Runs", async () => {
    vi.useFakeTimers();
    const client = new MockAgentClient();
    const conversation = await client.createConversation({ projectId: null });
    await client.sendConversationMessage({ content: "检查", conversationId: conversation.id });
    await vi.advanceTimersByTimeAsync(800);
    const completed = (await client.listConversations())[0]!;
    let sidebar = upsertSideSession([], completed);
    const running = await client.createConversation({ projectId: null });
    await client.sendConversationMessage({ content: "继续检查", conversationId: running.id });
    const live = (await client.listConversations()).find(({ id }) => id === running.id)!;
    sidebar = upsertSideSession(sidebar, live);
    const updated = vi.fn();
    const unsubscribe = client.onConversationRunEvent((event) => {
      if (event.type !== "conversation.updated") return;
      updated(event);
      sidebar = updateSideSessionsForRunEvent(sidebar, event);
    });
    expect(conversationActivityRows(sidebar, {})).toHaveLength(2);
    await client.markConversationResultViewed({ conversationId: completed.id });
    expect(updated).toHaveBeenCalledExactlyOnceWith({
      type: "conversation.updated",
      conversation: { ...completed, hasUnreadResult: false },
    });
    expect(sidebar.find(({ id }) => id === completed.id)?.hasUnreadResult).toBe(false);
    expect(conversationActivityRows(sidebar, {}).map(({ session }) => session.id)).toEqual([live.id]);
    expect(sidebar.find(({ id }) => id === live.id)?.activeRunId).toBe(live.activeRunId);
    unsubscribe();
  });
});
