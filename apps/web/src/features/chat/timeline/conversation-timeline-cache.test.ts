import { describe, expect, it, vi } from "vitest";
import type { ConversationTimelinePage } from "@agent/protocol";
import type { AgentClient } from "@agent/client";
import {
  fetchLatestConversationTimelinePage,
  getCachedConversationTimelinePage,
  INITIAL_TIMELINE_PAGE_SIZE,
  prefetchConversationTimeline,
  rememberConversationTimelinePage,
  startSelectedTimelineRead,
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
  it.each([
    [{ generation: 2, sequence: 9 }, 1],
    [{ generation: 2, sequence: 10 }, 1],
    [{ generation: 2, sequence: 8 }, 2],
    [{ generation: 1, sequence: 11 }, 2],
    [undefined, 2],
  ] as const)("verifies a pending page against a stream barrier %j", async (sourceWatermark, calls) => {
    const confirmed = { generation: 2, sequence: 9 };
    const read = vi.fn()
      .mockResolvedValueOnce({ ...createPage("pending"), sourceWatermark })
      .mockResolvedValueOnce({ ...createPage("new"), sourceWatermark: confirmed });
    const client = { listConversationTimelinePage: read } as unknown as AgentClient;
    const pending = fetchLatestConversationTimelinePage(client, "conv-1");
    const latest = fetchLatestConversationTimelinePage(client, "conv-1", { forceRefresh: true, confirmed });
    await pending;
    const page = await latest;
    expect(read).toHaveBeenCalledTimes(calls);
    expect(page.items[0]?.id).toBe(calls === 1 ? "item-pending" : "item-new");
    expect(getCachedConversationTimelinePage(client, "conv-1")?.items[0]?.id).toBe(page.items[0]?.id);
  });

  it("retries a failed read once at the confirmed barrier", async () => {
    const read = vi.fn().mockRejectedValueOnce(new Error("offline")).mockResolvedValueOnce(createPage("retry"));
    const client = { listConversationTimelinePage: read } as unknown as AgentClient;
    const pending = fetchLatestConversationTimelinePage(client, "conv-1");
    const retried = fetchLatestConversationTimelinePage(client, "conv-1", {
      forceRefresh: true, confirmed: { generation: 1, sequence: 9 },
    });
    await expect(pending).rejects.toThrow("offline");
    expect((await retried).items[0]?.id).toBe("item-retry");
    expect(read).toHaveBeenCalledTimes(2);
  });

  it("starts a cold selection before mount and consumes its result only for the same revision", async () => {
    let sequence = 0;
    const listConversationTimelinePage = vi.fn(() => Promise.resolve(createPage(String(++sequence))));
    const client = { listConversationTimelinePage } as unknown as AgentClient;
    startSelectedTimelineRead(client, "first", "t1");
    expect(listConversationTimelinePage).toHaveBeenCalledOnce();
    await Promise.resolve();
    expect(getCachedConversationTimelinePage(client, "first")).toBeNull();
    const first = await fetchLatestConversationTimelinePage(client, "first", { sessionUpdatedAt: "t1" });
    expect(first.items[0]?.id).toBe("item-1");
    startSelectedTimelineRead(client, "first", "t1");
    expect(listConversationTimelinePage).toHaveBeenCalledOnce();
    startSelectedTimelineRead(client, "second", "old");
    const second = await fetchLatestConversationTimelinePage(client, "second", { sessionUpdatedAt: "new" });
    expect(second.items[0]?.id).toBe("item-3");
    startSelectedTimelineRead(client, "third", "t1");
    const third = await fetchLatestConversationTimelinePage(client, "third", { sessionUpdatedAt: "t1", forceRefresh: true });
    expect(third.items[0]?.id).toBe("item-5");
  });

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
