import { describe, expect, it, vi } from "vitest";
import type { ConversationTimelinePage } from "@agent/protocol";
import type { AgentClient } from "@agent/client";
import {
  fetchLatestConversationTimelinePage,
  getCachedConversationTimelinePage,
  INITIAL_TIMELINE_PAGE_SIZE,
  prefetchConversationTimeline,
  rememberConversationTimelinePage,
} from "./conversation-timeline-cache.js";

function createPage(id: string): ConversationTimelinePage {
  return {
    hasMore: false,
    items: [
      {
        attachments: [],
        content: `message-${id}`,
        conversationId: "conv-1",
        createdAt: "2026-12-05T00:00:00.000Z",
        id: `item-${id}`,
        kind: "message",
        modelId: null,
        role: "assistant",
        runId: null,
        status: "completed",
      },
    ],
    nextAfterSequence: null,
    nextBeforeSequence: null,
  };
}

describe("conversation-timeline-cache", () => {
  it("deduplicates concurrent fetches and returns isolated clones from LRU cache", async () => {
    const listConversationTimelinePage = vi.fn(() => Promise.resolve(createPage("1")));
    const client = { listConversationTimelinePage } as unknown as AgentClient;

    const [first, second] = await Promise.all([
      fetchLatestConversationTimelinePage(client, "conv-1", {
        sessionUpdatedAt: "2026-12-05T00:00:01.000Z",
      }),
      fetchLatestConversationTimelinePage(client, "conv-1"),
    ]);

    expect(listConversationTimelinePage).toHaveBeenCalledTimes(1);
    expect(listConversationTimelinePage).toHaveBeenCalledWith({
      conversationId: "conv-1",
      limit: INITIAL_TIMELINE_PAGE_SIZE,
    });
    expect(first.items).toHaveLength(1);
    expect(second.items[0]?.id).toBe("item-1");

    first.items.pop();
    const cached = getCachedConversationTimelinePage(client, "conv-1");
    expect(cached?.items).toHaveLength(1);
  });

  it("skips prefetch when fresh and refreshes when sessionUpdatedAt changes", async () => {
    let callCount = 0;
    const listConversationTimelinePage = vi.fn(() => Promise.resolve(createPage(String(++callCount))));
    const client = { listConversationTimelinePage } as unknown as AgentClient;

    await prefetchConversationTimeline(client, "conv-2", "t1");
    await prefetchConversationTimeline(client, "conv-2", "t1");
    expect(listConversationTimelinePage).toHaveBeenCalledTimes(1);

    await prefetchConversationTimeline(client, "conv-2", "t2");
    expect(listConversationTimelinePage).toHaveBeenCalledTimes(2);
    expect(getCachedConversationTimelinePage(client, "conv-2")?.items[0]?.id).toBe("item-2");
  });

  it("evicts least recently used entries beyond 48 conversations", () => {
    const client = {} as AgentClient;
    for (let index = 0; index < 49; index += 1) {
      rememberConversationTimelinePage(client, `conv-${index}`, createPage(String(index)));
      if (index === 0) {
        rememberConversationTimelinePage(client, "conv-keep", createPage("keep"));
      }
      if (index === 25) {
        expect(getCachedConversationTimelinePage(client, "conv-keep")?.items[0]?.id).toBe("item-keep");
      }
    }
    expect(getCachedConversationTimelinePage(client, "conv-0")).toBeNull();
    expect(getCachedConversationTimelinePage(client, "conv-keep")?.items[0]?.id).toBe("item-keep");
  });

  it("swallows prefetch errors without polluting the cache", async () => {
    const listConversationTimelinePage = vi.fn(() =>
      Promise.reject(new Error("transient error")),
    );
    const client = { listConversationTimelinePage } as unknown as AgentClient;

    await expect(prefetchConversationTimeline(client, "conv-err")).resolves.toBeUndefined();
    expect(getCachedConversationTimelinePage(client, "conv-err")).toBeNull();
  });
});
