// @vitest-environment jsdom
import { act, useRef } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { MockAgentClient } from "@agent/client";
import { useConversationTimelinePaging } from "./use-conversation-timeline-paging.js";

type PagingHandle = ReturnType<typeof useConversationTimelinePaging>;

let root: Root | null = null;
let container: HTMLDivElement;

beforeEach(() => {
  Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });
  vi.useFakeTimers();
  container = document.createElement("div");
  document.body.append(container);
  root = createRoot(container);
});

afterEach(() => {
  act(() => {
    root?.unmount();
  });
  root = null;
  container.remove();
  vi.useRealTimers();
  vi.restoreAllMocks();
});

function PagingHarness({
  agentClient,
  onReady,
  sessionId,
}: {
  agentClient: MockAgentClient;
  onReady: (handle: PagingHandle) => void;
  sessionId: string;
}) {
  const messagesRef = useRef<HTMLDivElement | null>(null);
  const shouldStickToBottomRef = useRef(true);
  const handle = useConversationTimelinePaging({
    agentClient,
    messagesRef,
    sessionId,
    setOperationError: vi.fn(),
    shouldStickToBottomRef,
  });
  onReady(handle);
  return null;
}

describe("useConversationTimelinePaging", () => {
  it("rechecks the authoritative page at a subscription barrier without replacing an unchanged timeline", async () => {
    const client = new MockAgentClient();
    let handle!: PagingHandle;
    let sequence = 11;
    const read = vi.spyOn(client, "listConversationTimelinePage").mockImplementation(() => Promise.resolve({
      hasMore: false, items: [], nextBeforeSequence: null, sourceWatermark: { generation: 1, sequence },
    }));
    act(() => root?.render(<PagingHarness agentClient={client} sessionId="same" onReady={next => { handle = next; }} />));
    await act(() => handle.loadTimeline());
    const first = handle.timeline;
    await act(() => handle.loadTimeline(false, true, { generation: 1, sequence }));
    expect(read).toHaveBeenCalledOnce();
    expect(handle.timeline).toBe(first);
    await act(() => handle.loadTimeline(false, true));
    expect(read).toHaveBeenCalledTimes(2);
    expect(handle.timeline).toBe(first);
    handle.timelineRevisionRef.current++;
    await act(() => handle.loadTimeline(false, true, { generation: 1, sequence }));
    expect(read).toHaveBeenCalledTimes(3);
    expect(handle.timeline).not.toBe(first);
    const refreshed = handle.timeline;
    sequence++;
    await act(() => handle.loadTimeline(false, true, { generation: 1, sequence }));
    expect(read).toHaveBeenCalledTimes(4);
    expect(handle.timeline).not.toBe(refreshed);
  });

  it("caps concurrent-revision retries with timer backoff and settles loading state", async () => {
    const client = new MockAgentClient();
    let handle!: PagingHandle;

    const listSpy = vi.spyOn(client, "listConversationTimelinePage").mockImplementation(() => {
      handle.timelineRevisionRef.current += 1;
      return Promise.resolve({
        hasMore: false,
        items: [],
        nextBeforeSequence: null,
      });
    });

    act(() => {
      root?.render(
        <PagingHarness
          agentClient={client}
          sessionId="conv-retry"
          onReady={(next) => {
            handle = next;
          }}
        />,
      );
    });

    await act(async () => {
      await handle.loadTimeline();
      await Promise.resolve();
    });
    expect(listSpy).toHaveBeenCalledTimes(1);

    await act(async () => {
      await vi.advanceTimersByTimeAsync(150);
    });
    expect(listSpy).toHaveBeenCalledTimes(2);

    await act(async () => {
      await vi.advanceTimersByTimeAsync(300);
    });
    expect(listSpy).toHaveBeenCalledTimes(3);

    await act(async () => {
      await vi.advanceTimersByTimeAsync(450);
    });
    expect(listSpy).toHaveBeenCalledTimes(4);

    // Must not schedule a 4th retry (total stays at 1 initial + 3 retries = 4).
    await act(async () => {
      await vi.advanceTimersByTimeAsync(5_000);
    });
    expect(listSpy).toHaveBeenCalledTimes(4);
    expect(handle.isLoadingTimeline).toBe(false);
  });

  it("cancels queued concurrent retry timers when unmounted", async () => {
    const client = new MockAgentClient();
    let handle!: PagingHandle;

    const listSpy = vi.spyOn(client, "listConversationTimelinePage").mockImplementation(() => {
      handle.timelineRevisionRef.current += 1;
      return Promise.resolve({
        hasMore: false,
        items: [],
        nextBeforeSequence: null,
      });
    });

    act(() => {
      root?.render(
        <PagingHarness
          agentClient={client}
          sessionId="conv-unmount"
          onReady={(next) => {
            handle = next;
          }}
        />,
      );
    });

    await act(async () => {
      await handle.loadTimeline();
      await Promise.resolve();
    });
    expect(listSpy).toHaveBeenCalledTimes(1);

    act(() => {
      root?.unmount();
    });
    root = null;

    await act(async () => {
      await vi.advanceTimersByTimeAsync(2_000);
    });
    expect(listSpy).toHaveBeenCalledTimes(1);
  });
});
