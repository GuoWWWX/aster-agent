// @vitest-environment jsdom
import { act, useEffect, useRef } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { TimelineDisplayItem } from "./conversation-timeline-projection.js";
import {
  advanceProgressiveWindowState,
  createProgressiveWindowState,
  BACKGROUND_BUFFER_MAX_VISIBLE_ITEMS,
  INITIAL_VISIBLE_DISPLAY_ITEMS,
  useProgressiveTimelineWindow,
} from "./use-progressive-timeline-window.js";

let root: Root | undefined;

beforeEach(() => {
  Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });
});

afterEach(() => {
  act(() => root?.unmount());
  root = undefined;
  document.body.replaceChildren();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
  vi.useRealTimers();
});

function makeMessages(count: number, conversationId = "conv-1"): TimelineDisplayItem[] {
  return Array.from({ length: count }, (_, index) => ({
    attachments: [],
    completedAt: null,
    content: `msg-${index}`,
    conversationId,
    createdAt: "2026-12-06T00:00:00.000Z",
    durationMs: null,
    id: `${conversationId}-item-${index}`,
    kind: "message" as const,
    modelId: null,
    role: index % 2 === 0 ? ("user" as const) : ("assistant" as const),
    runId: null,
    status: "completed" as const,
  }));
}

function Harness({
  active = true,
  clientHeight = 0,
  displayTimeline,
  isLoadingTimeline = false,
  loadOlderTimeline,
  locateTimelineItemId = null,
  onSnapshot,
  scrollHeight = 0,
  sessionId = "conv-1",
  timelineHasMore = false,
}: {
  active?: boolean;
  clientHeight?: number;
  displayTimeline: readonly TimelineDisplayItem[];
  isLoadingTimeline?: boolean;
  loadOlderTimeline: () => Promise<void>;
  locateTimelineItemId?: string | null;
  onSnapshot: (snapshot: ReturnType<typeof useProgressiveTimelineWindow>) => void;
  scrollHeight?: number;
  sessionId?: string;
  timelineHasMore?: boolean;
}) {
  const messagesRef = useRef<HTMLDivElement | null>(null);
  const shouldStickToBottomRef = useRef(true);
  useEffect(() => {
    const node = messagesRef.current;
    if (node === null) return;
    Object.defineProperties(node, {
      clientHeight: { configurable: true, value: clientHeight },
      scrollHeight: { configurable: true, value: scrollHeight },
    });
  }, [clientHeight, scrollHeight]);
  const result = useProgressiveTimelineWindow({
    active,
    displayTimeline,
    isLoadingTimeline,
    loadOlderTimeline,
    locateTimelineItemId,
    messagesRef,
    sessionId,
    shouldStickToBottomRef,
    timelineHasMore,
    timelineHasNewer: false,
  });
  useEffect(() => {
    onSnapshot(result);
  });
  return (
    <div
      ref={messagesRef}
      data-visible-count={result.visibleDisplayTimeline.length}
    />
  );
}

describe("useProgressiveTimelineWindow", () => {
  it("opens a large final answer alone but keeps search targets accessible", () => {
    const items = makeMessages(24);
    const tail = items.at(-1)!;
    if (tail.kind !== "message") throw new Error("Expected a message");
    tail.content = "example ".repeat(500);
    root = createRoot(document.body.appendChild(document.createElement("div")));
    let state!: ReturnType<typeof useProgressiveTimelineWindow>;
    const show = (locateTimelineItemId: string | null) => act(() => root?.render(
      <Harness displayTimeline={items} loadOlderTimeline={vi.fn()} locateTimelineItemId={locateTimelineItemId}
        onSnapshot={next => { state = next; }} />,
    ));
    show(null);
    expect(state.visibleDisplayTimeline).toEqual([tail]);
    expect(state.hasMoreHistory).toBe(true);
    show(items[0]!.id);
    expect(state.visibleDisplayTimeline).toEqual(items);
  });

  it("keeps the bottom alignment while filling a partially mounted history and resets for a short thread", async () => {
    root = createRoot(document.body.appendChild(document.createElement("div")));
    let state!: ReturnType<typeof useProgressiveTimelineWindow>;
    const show = (id: string, count: number, more = false, locate: string | null = null) => {
      act(() => root?.render(
        <Harness displayTimeline={makeMessages(count, id)} sessionId={id} timelineHasMore={more}
          locateTimelineItemId={locate} loadOlderTimeline={vi.fn(async () => {})}
          onSnapshot={next => { state = next; }} />,
      ));
    };
    show("history", 0);
    show("history", 12);
    expect(state.alignTail).toBe(true);
    await act(async () => { await state.loadOlderOrRevealBuffered(); });
    expect(state.hiddenTopCount).toBe(0);
    expect(state.alignTail).toBe(true);
    show("history", 12, false, "history-item-1");
    expect(state.alignTail).toBe(false);
    show("paged", 2, true);
    expect(state.alignTail).toBe(true);
    show("new", 2);
    expect(state.alignTail).toBe(false);
    show("new", 6);
    expect(state.alignTail).toBe(false);
  });

  it("renders only the tail screen first, buffers gently in background up to limit, and reveals before IPC on scroll-up", async () => {
    vi.useFakeTimers();
    const idleCallbacks: IdleRequestCallback[] = [];
    vi.stubGlobal("requestIdleCallback", (callback: IdleRequestCallback) => {
      idleCallbacks.push(callback);
      return idleCallbacks.length;
    });
    vi.stubGlobal("cancelIdleCallback", vi.fn());

    const items = makeMessages(24);
    const loadOlderTimeline = vi.fn(async () => {});
    let latest!: ReturnType<typeof useProgressiveTimelineWindow>;

    const container = document.createElement("div");
    document.body.append(container);
    root = createRoot(container);

    act(() => {
      root?.render(
        <Harness
          clientHeight={800}
          scrollHeight={600}
          displayTimeline={items}
          loadOlderTimeline={loadOlderTimeline}
          onSnapshot={(snapshot) => { latest = snapshot; }}
          timelineHasMore
        />,
      );
    });

    expect(latest.visibleDisplayTimeline.map((item) => item.id)).toEqual(
      items.slice(24 - INITIAL_VISIBLE_DISPLAY_ITEMS).map((item) => item.id),
    );
    expect(latest.hiddenTopCount).toBe(24 - INITIAL_VISIBLE_DISPLAY_ITEMS);
    expect(loadOlderTimeline).not.toHaveBeenCalled();

    // Flush idle background buffering until it stops at BACKGROUND_BUFFER_MAX_VISIBLE_ITEMS.
    while (idleCallbacks.length > 0) {
      const nextCallback = idleCallbacks.shift()!;
      act(() => {
        nextCallback({ didTimeout: false, timeRemaining: () => 50 });
      });
    }

    expect(latest.visibleDisplayTimeline).toHaveLength(BACKGROUND_BUFFER_MAX_VISIBLE_ITEMS);
    expect(latest.hiddenTopCount).toBe(24 - BACKGROUND_BUFFER_MAX_VISIBLE_ITEMS);
    expect(loadOlderTimeline).not.toHaveBeenCalled();

    // First scroll-up trigger reveals the remaining buffered items without calling IPC.
    await act(async () => {
      await latest.loadOlderOrRevealBuffered();
    });
    expect(latest.visibleDisplayTimeline).toHaveLength(24);
    expect(latest.hiddenTopCount).toBe(0);
    expect(loadOlderTimeline).not.toHaveBeenCalled();

    // Second scroll-up trigger fetches older history page once local buffer is exhausted.
    await act(async () => {
      await latest.loadOlderOrRevealBuffered();
    });
    expect(loadOlderTimeline).toHaveBeenCalledTimes(1);
  });

  it("waits for the first page and wheel input to settle before measuring an underfilled viewport", () => {
    vi.useFakeTimers();
    const idle: IdleRequestCallback[] = [];
    vi.stubGlobal("requestIdleCallback", (fn: IdleRequestCallback) => idle.push(fn));
    vi.stubGlobal("cancelIdleCallback", vi.fn());
    const container = document.createElement("div");
    root = createRoot(container);
    const items = makeMessages(24);
    act(() => root?.render(<Harness clientHeight={700} scrollHeight={480}
      sessionId="conv-1" displayTimeline={items} loadOlderTimeline={vi.fn()}
      onSnapshot={() => undefined} />));
    const view = container.querySelector<HTMLElement>("[data-visible-count]")!;
    const pending = document.createElement("div");
    pending.dataset.markdownPending = "";
    view.appendChild(pending);
    act(() => idle[0]!({ didTimeout: false, timeRemaining: () => 50 }));
    expect(Number(view.dataset.visibleCount)).toBe(INITIAL_VISIBLE_DISPLAY_ITEMS);
    pending.className = "agent-markdown";
    act(() => { vi.advanceTimersByTime(800); });
    expect(Number(view.dataset.visibleCount)).toBe(INITIAL_VISIBLE_DISPLAY_ITEMS);
    pending.remove();
    vi.advanceTimersByTime(50);
    window.dispatchEvent(new WheelEvent("wheel", { deltaY: 56 }));
    act(() => { vi.advanceTimersByTime(40); });
    expect(Number(view.dataset.visibleCount)).toBe(INITIAL_VISIBLE_DISPLAY_ITEMS);
    act(() => { vi.advanceTimersByTime(90); });
    expect(Number(view.dataset.visibleCount)).toBeGreaterThan(INITIAL_VISIBLE_DISPLAY_ITEMS);
  });

  it("stops mounting history when the viewport is full and cancels queued work on hide", () => {
    const idle: IdleRequestCallback[] = [];
    const cancel = vi.fn();
    vi.stubGlobal("requestIdleCallback", (fn: IdleRequestCallback) => idle.push(fn));
    vi.stubGlobal("cancelIdleCallback", cancel);
    const items = makeMessages(24);
    const loadOlder = vi.fn(() => Promise.resolve());
    let windowState!: ReturnType<typeof useProgressiveTimelineWindow>;
    root = createRoot(document.createElement("div"));
    const render = (active: boolean, sessionId: string) => act(() => {
      root?.render(<Harness active={active} clientHeight={700} scrollHeight={1500}
        sessionId={sessionId} displayTimeline={items} loadOlderTimeline={loadOlder}
        onSnapshot={next => { windowState = next; }} />);
    });
    render(true, "full");
    act(() => idle[0]!({ didTimeout: false, timeRemaining: () => 50 }));
    expect(windowState.visibleDisplayTimeline).toHaveLength(INITIAL_VISIBLE_DISPLAY_ITEMS);
    expect(idle).toHaveLength(1);
    render(true, "next");
    render(false, "next");
    expect(cancel).toHaveBeenCalledWith(2);
    expect(loadOlder).not.toHaveBeenCalled();
  });

  it("performs at most one gentle top-up when viewport is visibly underfilled, and skips when clientHeight is zero", async () => {
    const items = makeMessages(4);
    const loadOlderTimeline = vi.fn(async () => {});
    let latest!: ReturnType<typeof useProgressiveTimelineWindow>;

    const container = document.createElement("div");
    document.body.append(container);
    root = createRoot(container);

    // Zero clientHeight (e.g. jsdom default): never auto-fetch in background.
    act(() => {
      root?.render(
        <Harness
          clientHeight={0}
          displayTimeline={items}
          loadOlderTimeline={loadOlderTimeline}
          onSnapshot={(snapshot) => { latest = snapshot; }}
          scrollHeight={0}
          timelineHasMore
        />,
      );
    });
    await act(async () => {
      await new Promise((resolve) => setTimeout(resolve, 100));
    });
    expect(loadOlderTimeline).not.toHaveBeenCalled();

    // Real underfilled viewport: tops up once when clientHeight > 0 && scrollHeight < 1.25 * clientHeight.
    const idleCallbacks: IdleRequestCallback[] = [];
    vi.stubGlobal("requestIdleCallback", (callback: IdleRequestCallback) => {
      idleCallbacks.push(callback);
      return idleCallbacks.length;
    });
    vi.stubGlobal("cancelIdleCallback", vi.fn());

    act(() => {
      root?.render(
        <Harness
          clientHeight={800}
          displayTimeline={items}
          loadOlderTimeline={loadOlderTimeline}
          onSnapshot={(snapshot) => { latest = snapshot; }}
          sessionId="conv-underfilled"
          scrollHeight={500}
          timelineHasMore
        />,
      );
    });
    expect(idleCallbacks).toHaveLength(1);
    act(() => {
      idleCallbacks.shift()!({ didTimeout: false, timeRemaining: () => 50 });
    });
    expect(loadOlderTimeline).toHaveBeenCalledTimes(1);
    expect(idleCallbacks).toHaveLength(0);

    // Exposes all items immediately when locateTimelineItemId is set.
    const manyItems = makeMessages(20, "conv-locate");
    act(() => {
      root?.render(
        <Harness
          displayTimeline={manyItems}
          loadOlderTimeline={loadOlderTimeline}
          locateTimelineItemId="conv-locate-item-2"
          onSnapshot={(snapshot) => { latest = snapshot; }}
          sessionId="conv-locate"
        />,
      );
    });
    expect(latest.visibleDisplayTimeline).toHaveLength(20);
    expect(latest.hiddenTopCount).toBe(0);
  });
});

it("mounts a bounded slice of a fetched page without hiding new messages", () => {
  const items = makeMessages(56);
  const input = { sessionId: "conv-1", timelineHasMore: false, timelineHasNewer: false, locateTimelineItemId: null };
  const initial = advanceProgressiveWindowState(createProgressiveWindowState(input.sessionId), {
    ...input, displayTimeline: items.slice(32),
  });
  const prepended = advanceProgressiveWindowState(initial, { ...input, displayTimeline: items });
  expect(prepended.visibleCount).toBe(initial.visibleCount + INITIAL_VISIBLE_DISPLAY_ITEMS);
  const appended = advanceProgressiveWindowState(prepended, {
    ...input, displayTimeline: [...items, ...makeMessages(6, "next")],
  });
  expect(appended.visibleCount).toBe(prepended.visibleCount + 6);
});
