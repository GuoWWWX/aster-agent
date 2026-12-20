import {
  startTransition,
  useCallback,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type RefObject,
} from "react";
import type { TimelineDisplayItem } from "./conversation-timeline-projection.js";
import { TIMELINE_LOCATE_MOUNT_LIMIT } from "./conversation-timeline-cache.js";

export const INITIAL_VISIBLE_DISPLAY_ITEMS = 4;
export const BACKGROUND_BUFFER_STEP = 2;
export const BACKGROUND_BUFFER_MAX_VISIBLE_ITEMS = 18;
export const SCROLL_REVEAL_STEP = 8;

export type ProgressiveWindowState = {
  sessionId: string;
  visibleCount: number;
  expandedForSearch: boolean;
  openedAtTail: boolean;
  lastTotalCount: number;
  lastHeadId: string | null;
  lastTailId: string | null;
};

export type ProgressiveWindowInput = {
  sessionId: string;
  displayTimeline: readonly TimelineDisplayItem[];
  locateTimelineItemId: string | null;
  timelineHasNewer: boolean;
  timelineHasMore: boolean;
};

export function createProgressiveWindowState(sessionId: string): ProgressiveWindowState {
  return {
    sessionId,
    visibleCount: INITIAL_VISIBLE_DISPLAY_ITEMS,
    expandedForSearch: false,
    openedAtTail: false,
    lastTotalCount: 0,
    lastHeadId: null,
    lastTailId: null,
  };
}

export function computeProgressiveWindowRange(
  totalCount: number,
  visibleCount: number,
): { hiddenTopCount: number; startIndex: number } {
  const startIndex = Math.max(0, totalCount - Math.max(0, visibleCount));
  return {
    hiddenTopCount: startIndex,
    startIndex,
  };
}

export function advanceProgressiveWindowState(
  state: ProgressiveWindowState,
  input: ProgressiveWindowInput,
): ProgressiveWindowState {
  const totalCount = input.displayTimeline.length;
  const headId = input.displayTimeline[0]?.id ?? null;
  const tailId = input.displayTimeline.at(-1)?.id ?? null;
  const needsSearchExpansion = totalCount <= TIMELINE_LOCATE_MOUNT_LIMIT
    && (input.locateTimelineItemId !== null || input.timelineHasNewer);
  const sessionChanged = state.sessionId !== input.sessionId;
  const base = sessionChanged ? createProgressiveWindowState(input.sessionId) : state;

  let nextVisibleCount = base.visibleCount;
  const nextExpandedForSearch = needsSearchExpansion || (base.expandedForSearch && totalCount <= TIMELINE_LOCATE_MOUNT_LIMIT);

  if (nextExpandedForSearch) {
    nextVisibleCount = Math.max(base.visibleCount, totalCount);
  } else if (base.lastTotalCount === 0) {
    // A long final answer can occupy the whole viewport. Measure it before
    // activating more Markdown workers and DOM for the preceding answers.
    const tail = input.displayTimeline.at(-1);
    if (tail?.kind === "message" && tail.role === "assistant" && tail.content.length >= 3_000) {
      nextVisibleCount = 1;
    }
  } else if (!sessionChanged && totalCount > base.lastTotalCount) {
    const addedCount = totalCount - base.lastTotalCount;
    if (base.lastTotalCount > 0 && (headId !== base.lastHeadId || tailId !== base.lastTailId)) {
      // A page read can return dozens of messages and expanded tools at once.
      // Only mount a small group above the reader. Live appends stay immediate.
      const prepended = headId !== base.lastHeadId && tailId === base.lastTailId;
      const reveal = prepended ? Math.min(addedCount, INITIAL_VISIBLE_DISPLAY_ITEMS) : addedCount;
      nextVisibleCount = Math.max(base.visibleCount + reveal, INITIAL_VISIBLE_DISPLAY_ITEMS);
    }
  }

  if (
    !sessionChanged
    && nextVisibleCount === state.visibleCount
    && nextExpandedForSearch === state.expandedForSearch
    && totalCount === state.lastTotalCount
    && headId === state.lastHeadId
    && tailId === state.lastTailId
  ) {
    return state;
  }

  return {
    sessionId: input.sessionId,
    visibleCount: nextVisibleCount,
    expandedForSearch: nextExpandedForSearch,
    // Keep the initial alignment through the last top-up. Sending new messages
    // in a short thread must not change where its first message sits.
    openedAtTail: base.lastTotalCount === 0
      ? totalCount > nextVisibleCount || input.timelineHasMore
      : base.openedAtTail,
    lastTotalCount: totalCount,
    lastHeadId: headId,
    lastTailId: tailId,
  };
}

type PendingScrollCompensation = {
  messages: HTMLDivElement;
  previousScrollHeight: number;
  previousScrollTop: number;
};

/**
 * Renders only a tail window on first mount so tab switches stay responsive,
 * gently buffers a small amount during idle frames, and reveals/fetches older
 * items only when the user scrolls up toward the top.
 */
export function useProgressiveTimelineWindow({
  active,
  displayTimeline,
  isLoadingTimeline,
  loadOlderTimeline,
  locateTimelineItemId,
  messagesRef,
  sessionId,
  shouldStickToBottomRef,
  timelineHasMore,
  timelineHasNewer,
}: {
  active: boolean;
  displayTimeline: readonly TimelineDisplayItem[];
  isLoadingTimeline: boolean;
  loadOlderTimeline: () => Promise<void>;
  locateTimelineItemId: string | null;
  messagesRef: RefObject<HTMLDivElement | null>;
  sessionId: string;
  shouldStickToBottomRef: RefObject<boolean>;
  timelineHasMore: boolean;
  timelineHasNewer: boolean;
}) {
  const [state, setState] = useState<ProgressiveWindowState>(() =>
    advanceProgressiveWindowState(createProgressiveWindowState(sessionId), {
      sessionId,
      displayTimeline,
      locateTimelineItemId,
      timelineHasMore,
      timelineHasNewer,
    }),
  );

  const nextState = advanceProgressiveWindowState(state, {
    sessionId,
    displayTimeline,
    locateTimelineItemId,
    timelineHasMore,
    timelineHasNewer,
  });
  if (nextState !== state) {
    setState(nextState);
  }

  const totalCount = displayTimeline.length;
  const { hiddenTopCount, startIndex } = computeProgressiveWindowRange(
    totalCount,
    nextState.visibleCount,
  );
  const visibleDisplayTimeline = useMemo(
    () => (hiddenTopCount === 0 ? displayTimeline : displayTimeline.slice(startIndex)),
    [displayTimeline, hiddenTopCount, startIndex],
  );

  const didBackgroundTopUpSessionRef = useRef<string | null>(null);
  const pendingScrollCompensationRef = useRef<PendingScrollCompensation | null>(null);

  useLayoutEffect(() => {
    const pending = pendingScrollCompensationRef.current;
    if (pending === null) return;
    pendingScrollCompensationRef.current = null;
    if (messagesRef.current !== pending.messages || shouldStickToBottomRef.current) return;
    const delta = pending.messages.scrollHeight - pending.previousScrollHeight;
    if (delta !== 0) {
      pending.messages.scrollTop = pending.previousScrollTop + delta;
    }
  }, [hiddenTopCount, messagesRef, shouldStickToBottomRef]);

  useEffect(() => {
    if (!active || isLoadingTimeline || nextState.expandedForSearch) return;

    const canReveal = hiddenTopCount > 0 && nextState.visibleCount < BACKGROUND_BUFFER_MAX_VISIBLE_ITEMS;
    const canFetch = hiddenTopCount === 0 && timelineHasMore && didBackgroundTopUpSessionRef.current !== sessionId;
    if (!canReveal && !canFetch) return;

    // An idle callback may run while the first page still consists of short
    // Markdown placeholders. Avoid filling the same space with older messages
    // until the page settles, and yield to scrolling anywhere in the workbench.
    const started = performance.now();
    let lastWheel = -Infinity;
    let timeout: number | undefined;
    let disposed = false;
    const markWheel = (event: WheelEvent): void => {
      // A wheel inside this chat can itself be a request for more history.
      if (event.target instanceof Node && messagesRef.current?.contains(event.target)) return;
      lastWheel = performance.now();
    };
    const fill = (): void => {
      window.removeEventListener("wheel", markWheel, true);
      const messages = messagesRef.current;
      if (disposed || !messages || !shouldStickToBottomRef.current) return;
      const now = performance.now();
      // Offscreen placeholders may never activate. A busy Markdown host, however,
      // is already loading. Its temporary height cannot tell us whether to fetch.
      const pending = now - started < 500 ? "[data-markdown-pending]" : ".agent-markdown[data-markdown-pending]";
      if (now - lastWheel < 80 || messages.querySelector(pending)) {
        window.addEventListener("wheel", markWheel, { capture: true, passive: true });
        timeout = window.setTimeout(fill, 80);
        return;
      }
      if (messages.clientHeight <= 0 || messages.scrollHeight >= messages.clientHeight * (canReveal ? 2 : 1.25)) return;
      if (canReveal) {
        const target = Math.min(totalCount, BACKGROUND_BUFFER_MAX_VISIBLE_ITEMS,
          nextState.visibleCount + BACKGROUND_BUFFER_STEP);
        startTransition(() => {
          setState((current) => current.sessionId !== sessionId || current.expandedForSearch || current.visibleCount >= target
            ? current : { ...current, visibleCount: target });
        });
      } else if (didBackgroundTopUpSessionRef.current !== sessionId) {
        didBackgroundTopUpSessionRef.current = sessionId;
        void loadOlderTimeline();
      }
    };
    window.addEventListener("wheel", markWheel, { capture: true, passive: true });
    const idle = typeof window.requestIdleCallback === "function"
      ? window.requestIdleCallback(fill, { timeout: 180 }) : undefined;
    if (idle === undefined) timeout = window.setTimeout(fill, 60);
    return () => {
      disposed = true;
      if (idle !== undefined) window.cancelIdleCallback(idle);
      window.clearTimeout(timeout);
      window.removeEventListener("wheel", markWheel, true);
    };
  }, [
    active,
    hiddenTopCount,
    isLoadingTimeline,
    loadOlderTimeline,
    messagesRef,
    nextState.expandedForSearch,
    nextState.visibleCount,
    sessionId,
    shouldStickToBottomRef,
    timelineHasMore,
    totalCount,
  ]);

  const loadOlderOrRevealBuffered = useCallback(async (): Promise<void> => {
    if (hiddenTopCount > 0) {
      const messages = messagesRef.current;
      if (messages !== null && !shouldStickToBottomRef.current) {
        pendingScrollCompensationRef.current = {
          messages,
          previousScrollHeight: messages.scrollHeight,
          previousScrollTop: messages.scrollTop,
        };
      }
      setState((current) => {
        if (current.sessionId !== sessionId) return current;
        const nextVisible = Math.min(totalCount, current.visibleCount + SCROLL_REVEAL_STEP);
        if (nextVisible <= current.visibleCount) return current;
        return { ...current, visibleCount: nextVisible };
      });
      return;
    }
    if (timelineHasMore) {
      await loadOlderTimeline();
    }
  }, [
    hiddenTopCount,
    loadOlderTimeline,
    messagesRef,
    sessionId,
    shouldStickToBottomRef,
    timelineHasMore,
    totalCount,
  ]);

  return {
    alignTail: nextState.openedAtTail && !timelineHasNewer && locateTimelineItemId === null,
    hasMoreHistory: hiddenTopCount > 0 || timelineHasMore,
    hiddenTopCount,
    loadOlderOrRevealBuffered,
    visibleDisplayTimeline,
  };
}
