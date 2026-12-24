import {
  useCallback,
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
  type MouseEvent,
  type RefObject,
} from "react";
import type {
  ConversationPendingMessage,
  ConversationSearchResult,
  ConversationTaskList,
  ConversationTimelineItem,
} from "@agent/protocol";
import type { ModelActivity } from "./conversation-run-progress.js";
import {
  isWorkbenchPanelResizing,
  subscribeWorkbenchPanelResizeEnd,
} from "../../../components/layout/live-panel-resize.js";
import {
  DEFAULT_BOTTOM_THRESHOLD_PX,
  isConversationScrolledToBottom,
  scrollConversationToBottom,
} from "./conversation-scroll.js";
import { TIMELINE_LOCATE_MOUNT_LIMIT } from "./conversation-timeline-cache.js";

const DEFAULT_COMPOSER_CLEARANCE_PX = 120;
const TIMELINE_PREFETCH_VIEWPORTS = 0.65;

function measureOverlayHeight(overlay: HTMLElement): number {
  return Math.max(
    Math.ceil(overlay.offsetHeight),
    Math.ceil(overlay.getBoundingClientRect().height),
  );
}

export function useConversationScrollAnchor({
  active,
  composerOverlayRef,
  hasUnreadResult,
  isLoadingTimeline,
  loadNewerTimeline,
  loadOlderTimeline,
  loadTimeline,
  locateTimelineItem,
  messagesRef,
  modelActivity,
  onViewed,
  operationError,
  pendingMessages,
  revealTimelineSearchResult,
  sessionId,
  shouldStickToBottomRef,
  taskList,
  timeline,
  timelineAfterSequenceRef,
  timelineRevealRequestRef,
}: {
  active: boolean;
  composerOverlayRef: RefObject<HTMLDivElement | null>;
  hasUnreadResult: boolean;
  isLoadingTimeline: boolean;
  loadNewerTimeline: () => Promise<void>;
  loadOlderTimeline: () => Promise<void>;
  loadTimeline: (forceLatest?: boolean) => Promise<void>;
  locateTimelineItem: { id: string; requestId: number } | null;
  messagesRef: RefObject<HTMLDivElement | null>;
  modelActivity: ModelActivity | null;
  onViewed: (() => void) | undefined;
  operationError: string | null;
  pendingMessages: readonly ConversationPendingMessage[];
  revealTimelineSearchResult: (
    result: Pick<ConversationSearchResult, "conversationId" | "itemId">,
  ) => Promise<unknown>;
  sessionId: string;
  shouldStickToBottomRef: RefObject<boolean>;
  taskList: ConversationTaskList | null;
  timeline: readonly ConversationTimelineItem[];
  timelineAfterSequenceRef: RefObject<number | null>;
  timelineRevealRequestRef: RefObject<number>;
}) {
  const [composerOverlayHeight, setComposerOverlayHeight] = useState(
    DEFAULT_COMPOSER_CLEARANCE_PX,
  );
  const [isScrolledAwayFromBottom, publishScrolledAway] = useState(false);
  const scrolledAway = useRef(false);
  const setIsScrolledAwayFromBottom = useCallback((away: boolean) => {
    if (scrolledAway.current === away) return;
    scrolledAway.current = away;
    publishScrolledAway(away);
  }, []);
  const [disclosureRevision, setDisclosureRevision] = useState(0);

  const isReturningToBottomRef = useRef(false);
  const lastKnownScrollTopRef = useRef<number | null>(null);
  const lastKnownScrollHeightRef = useRef(0);
  const lastKnownClientHeightRef = useRef(0);
  const programmaticScrollTopRef = useRef<number | null>(null);
  const lastScrollInput = useRef(-Infinity);
  const locatedTimelineRequestIdRef = useRef<number | null>(null);
  const locatedTimelineLoadRequestRef = useRef<number | null>(null);
  const previousOverlayHeightRef = useRef(DEFAULT_COMPOSER_CLEARANCE_PX);
  const pendingBottomSnapFrameRef = useRef<number | null>(null);

  const syncScrollMetrics = useCallback((messages: HTMLDivElement): void => {
    lastKnownScrollTopRef.current = messages.scrollTop;
    lastKnownScrollHeightRef.current = messages.scrollHeight;
    lastKnownClientHeightRef.current = messages.clientHeight;
  }, []);

  const snapScrollToBottom = useCallback((messages: HTMLDivElement): void => {
    scrollConversationToBottom(messages);
    programmaticScrollTopRef.current = messages.scrollTop;
    syncScrollMetrics(messages);
  }, [syncScrollMetrics]);

  useEffect(() => {
    const messages = messagesRef.current;
    if (!active || !messages) return;
    // Chromium can clamp scrollTop when a Markdown placeholder shrinks, then
    // deliver that scroll after the next block grows. Only input in this
    // viewport should interrupt tail following during those layout changes.
    const record = () => { lastScrollInput.current = performance.now(); };
    const wheel = (event: WheelEvent) => {
      record();
      if (event.ctrlKey || event.deltaY >= 0 || Math.abs(event.deltaX) > -event.deltaY) return;
      // Stop a queued bottom snap before the browser delivers the scroll event.
      // Nested terminals, code blocks and editors have their own scroll position.
      if (event.target instanceof Element && event.target.closest("pre, .cm-scroller, .xterm-viewport, textarea")) return;
      if (lastKnownScrollHeightRef.current <= lastKnownClientHeightRef.current) return;
      isReturningToBottomRef.current = false;
      shouldStickToBottomRef.current = false;
      programmaticScrollTopRef.current = null;
    };
    const drag = (event: PointerEvent) => { if (event.buttons !== 0) record(); };
    const options = { passive: true, capture: true };
    messages.addEventListener("wheel", wheel, options);
    messages.addEventListener("touchmove", record, options);
    messages.addEventListener("pointerdown", record, options);
    messages.addEventListener("pointermove", drag, options);
    messages.addEventListener("keydown", record, options);
    return () => {
      messages.removeEventListener("wheel", wheel, true);
      messages.removeEventListener("touchmove", record, true);
      messages.removeEventListener("pointerdown", record, true);
      messages.removeEventListener("pointermove", drag, true);
      messages.removeEventListener("keydown", record, true);
    };
  }, [active, messagesRef, shouldStickToBottomRef]);

  const handleMessagesScroll = useCallback((): void => {
    const messages = messagesRef.current;
    if (messages === null || !active) return;
    const previousScrollTop = lastKnownScrollTopRef.current;
    const previousScrollHeight = lastKnownScrollHeightRef.current;
    const previousClientHeight = lastKnownClientHeightRef.current;
    const threshold = !shouldStickToBottomRef.current && performance.now() - lastScrollInput.current < 250
      ? 1 : DEFAULT_BOTTOM_THRESHOLD_PX;
    const isAtBottom = timelineAfterSequenceRef.current === null && isConversationScrolledToBottom(messages, threshold);
    const layoutChangedWhileStuck =
      shouldStickToBottomRef.current
      && !isAtBottom
      && timelineAfterSequenceRef.current === null
      && previousScrollHeight > 0
      && previousScrollTop !== null
      && (messages.scrollHeight > previousScrollHeight + 1 || messages.clientHeight < previousClientHeight - 1)
      && (Math.abs(messages.scrollTop - previousScrollTop) <= 2
        || (performance.now() - lastScrollInput.current > 250
          && previousScrollHeight - previousClientHeight - previousScrollTop <= 2));
    if (layoutChangedWhileStuck) {
      snapScrollToBottom(messages);
      setIsScrolledAwayFromBottom(false);
      return;
    }
    if (messages.scrollTop === programmaticScrollTopRef.current) {
      lastKnownScrollHeightRef.current = messages.scrollHeight;
      lastKnownClientHeightRef.current = messages.clientHeight;
      return;
    }
    programmaticScrollTopRef.current = null;
    syncScrollMetrics(messages);
    if (isReturningToBottomRef.current) {
      isReturningToBottomRef.current = !isAtBottom;
      shouldStickToBottomRef.current = true;
      setIsScrolledAwayFromBottom(!isAtBottom);
      return;
    }
    shouldStickToBottomRef.current = isAtBottom;
    setIsScrolledAwayFromBottom(!isAtBottom);
    const prefetchDistance = Math.max(
      280,
      messages.clientHeight * TIMELINE_PREFETCH_VIEWPORTS,
    );
    const canScroll = messages.scrollHeight > messages.clientHeight + 24;
    if (canScroll && !isAtBottom && messages.scrollTop <= prefetchDistance) void loadOlderTimeline();
    if (canScroll && messages.scrollHeight - messages.clientHeight - messages.scrollTop <= prefetchDistance) void loadNewerTimeline();
  }, [
    active,
    setIsScrolledAwayFromBottom,
    loadNewerTimeline,
    loadOlderTimeline,
    messagesRef,
    shouldStickToBottomRef,
    snapScrollToBottom,
    syncScrollMetrics,
    timelineAfterSequenceRef,
  ]);

  const pinToBottom = useCallback((): void => {
    shouldStickToBottomRef.current = true;
    isReturningToBottomRef.current = false;
    setIsScrolledAwayFromBottom(false);
    const messages = messagesRef.current;
    if (!active || messages === null) return;
    if (timelineAfterSequenceRef.current !== null) {
      ++timelineRevealRequestRef.current;
      void loadTimeline(true);
      return;
    }
    snapScrollToBottom(messages);
    window.requestAnimationFrame(() => {
      const current = messagesRef.current;
      if (current === null || !shouldStickToBottomRef.current || timelineAfterSequenceRef.current !== null) return;
      snapScrollToBottom(current);
    });
  }, [
    active,
    setIsScrolledAwayFromBottom,
    loadTimeline,
    messagesRef,
    shouldStickToBottomRef,
    snapScrollToBottom,
    timelineAfterSequenceRef,
    timelineRevealRequestRef,
  ]);

  const handleScrollToBottom = useCallback((): void => {
    const messages = messagesRef.current;
    if (messages === null) return;
    isReturningToBottomRef.current = true;
    shouldStickToBottomRef.current = true;
    if (timelineAfterSequenceRef.current !== null) {
      ++timelineRevealRequestRef.current;
      void loadTimeline(true);
      return;
    }
    messages.scrollTo({
      behavior: "smooth",
      left: 0,
      top: messages.scrollHeight,
    });
  }, [
    loadTimeline,
    messagesRef,
    shouldStickToBottomRef,
    timelineAfterSequenceRef,
    timelineRevealRequestRef,
  ]);

  const handleTimelineDisclosureInteraction = useCallback((event: MouseEvent<HTMLDivElement>): void => {
    const messages = messagesRef.current;
    if (!active || messages === null || !(event.target instanceof Element)) return;
    const disclosure = event.target.closest("button[aria-expanded]");
    if (disclosure === null || !messages.contains(disclosure)) return;
    // Opening a completed run starts reading at its header, even at the tail.
    // Release follow before the first panel resize or any queued bottom snap.
    if (disclosure.matches('.conversation-run-activity > button[aria-expanded="false"]:enabled')) {
      isReturningToBottomRef.current = false;
      shouldStickToBottomRef.current = false;
      programmaticScrollTopRef.current = messages.scrollTop;
      return;
    }
    // Capture the position before child disclosure state changes grow the timeline.
    shouldStickToBottomRef.current = timelineAfterSequenceRef.current === null
      && isConversationScrolledToBottom(messages);
    setDisclosureRevision((current) => current + 1);
  }, [active, messagesRef, shouldStickToBottomRef, timelineAfterSequenceRef]);

  const handleHtmlGalleryResize = useCallback((): void => {
    const messages = messagesRef.current;
    if (!active || messages === null || !shouldStickToBottomRef.current || timelineAfterSequenceRef.current !== null) return;
    snapScrollToBottom(messages);
  }, [active, messagesRef, shouldStickToBottomRef, snapScrollToBottom, timelineAfterSequenceRef]);

  useLayoutEffect(() => {
    const overlay = composerOverlayRef.current;
    if (!active || overlay === null) return;

    // Border-box notifications include padding and arrive after layout. A
    // hidden retained editor must not invalidate layout on every DOM mutation.
    if (typeof ResizeObserver !== "undefined") {
      let disposed = false;
      const observer = new ResizeObserver(([entry]) => {
        if (disposed || !entry) return;
        const height = Math.ceil(entry.borderBoxSize?.[0]?.blockSize ?? measureOverlayHeight(overlay));
        if (height > 0) setComposerOverlayHeight(current => current === height ? current : height);
      });
      observer.observe(overlay, { box: "border-box" });
      return () => { disposed = true; observer.disconnect(); };
    }

    let measureFrame: number | null = null;
    const updateHeight = (): void => {
      const nextHeight = measureOverlayHeight(overlay);
      if (nextHeight <= 0) return;
      setComposerOverlayHeight((current) => current === nextHeight ? current : nextHeight);
    };
    const scheduleMeasure = (): void => {
      updateHeight();
      if (measureFrame !== null) return;
      measureFrame = window.requestAnimationFrame(() => {
        measureFrame = null;
        updateHeight();
      });
    };
    updateHeight();

    const mutationObserver = typeof MutationObserver === "undefined"
      ? null
      : new MutationObserver(scheduleMeasure);
    mutationObserver?.observe(overlay, { childList: true, subtree: true, characterData: true });
    overlay.addEventListener("animationend", scheduleMeasure);
    overlay.addEventListener("transitionend", scheduleMeasure);
    const unsubscribeResizeEnd = subscribeWorkbenchPanelResizeEnd(scheduleMeasure);
    return () => {
      if (measureFrame !== null) window.cancelAnimationFrame(measureFrame);
      mutationObserver?.disconnect();
      overlay.removeEventListener("animationend", scheduleMeasure);
      overlay.removeEventListener("transitionend", scheduleMeasure);
      unsubscribeResizeEnd();
    };
  }, [active, composerOverlayRef]);

  useLayoutEffect(() => {
    const messages = messagesRef.current;
    if (!active || isLoadingTimeline || messages === null) return;
    const savedScrollTop = lastKnownScrollTopRef.current;
    const shouldRestoreBottom = savedScrollTop === null || shouldStickToBottomRef.current;
    const restoreScrollPosition = (): void => {
      if (lastKnownScrollTopRef.current !== savedScrollTop) return;
      if (shouldRestoreBottom) {
        snapScrollToBottom(messages);
      } else {
        messages.scrollLeft = 0;
        messages.scrollTop = savedScrollTop;
        programmaticScrollTopRef.current = messages.scrollTop;
        syncScrollMetrics(messages);
      }
      const isAtBottom = isConversationScrolledToBottom(messages);
      shouldStickToBottomRef.current = isAtBottom;
      setIsScrolledAwayFromBottom(!isAtBottom);
    };
    if (typeof ResizeObserver !== "undefined") {
      let disposed = false;
      const observer = new ResizeObserver(() => {
        if (disposed || messages.clientHeight === 0) return;
        observer.disconnect();
        restoreScrollPosition();
        disposed = true;
      });
      observer.observe(messages);
      return () => { disposed = true; observer.disconnect(); };
    }
    if (messages.clientHeight > 0) {
      restoreScrollPosition();
      return;
    }
    const animationFrame = window.requestAnimationFrame(restoreScrollPosition);
    return () => window.cancelAnimationFrame(animationFrame);
  }, [active, isLoadingTimeline, messagesRef, setIsScrolledAwayFromBottom, shouldStickToBottomRef, snapScrollToBottom, syncScrollMetrics]);

  const markVisibleResult = useCallback((): void => {
    const messages = messagesRef.current;
    if (active && !isLoadingTimeline && hasUnreadResult
      && document.visibilityState === "visible" && document.hasFocus() && messages !== null
      && messages.clientHeight > 0 && isConversationScrolledToBottom(messages)) onViewed?.();
  }, [active, hasUnreadResult, isLoadingTimeline, messagesRef, onViewed]);

  useEffect(() => {
    if (!active || isLoadingTimeline || !hasUnreadResult) return;
    const frame = window.requestAnimationFrame(markVisibleResult);
    window.addEventListener("focus", markVisibleResult);
    document.addEventListener("visibilitychange", markVisibleResult);
    return () => {
      window.cancelAnimationFrame(frame);
      window.removeEventListener("focus", markVisibleResult);
      document.removeEventListener("visibilitychange", markVisibleResult);
    };
  }, [active, hasUnreadResult, isLoadingTimeline, isScrolledAwayFromBottom, markVisibleResult]);

  useEffect(() => () => {
    if (pendingBottomSnapFrameRef.current !== null) {
      window.cancelAnimationFrame(pendingBottomSnapFrameRef.current);
      pendingBottomSnapFrameRef.current = null;
    }
  }, [active]);

  useLayoutEffect(() => {
    const overlayHeightDelta = composerOverlayHeight - previousOverlayHeightRef.current;
    previousOverlayHeightRef.current = composerOverlayHeight;
    const messages = messagesRef.current;
    if (!active || messages === null || timelineAfterSequenceRef.current !== null) return;
    if (
      overlayHeightDelta > 0
      && !shouldStickToBottomRef.current
      && isConversationScrolledToBottom(messages, DEFAULT_BOTTOM_THRESHOLD_PX + overlayHeightDelta)
    ) {
      shouldStickToBottomRef.current = true;
    }
    if (!shouldStickToBottomRef.current) return;

    if (overlayHeightDelta > 0 && messages.scrollHeight > messages.clientHeight) {
      snapScrollToBottom(messages);
      setIsScrolledAwayFromBottom(false);
    }
    // Tool status and model events often change no geometry. The layout
    // observer below already follows the tail when a tool row actually grows.
    if (overlayHeightDelta === 0 && timeline.at(-1)?.kind === "tool" && typeof ResizeObserver !== "undefined") return;
    if (pendingBottomSnapFrameRef.current === null) {
      pendingBottomSnapFrameRef.current = window.requestAnimationFrame(() => {
        pendingBottomSnapFrameRef.current = null;
        const currentMessages = messagesRef.current;
        if (
          currentMessages === null
          || !shouldStickToBottomRef.current
          || timelineAfterSequenceRef.current !== null
        ) {
          return;
        }
        snapScrollToBottom(currentMessages);
        setIsScrolledAwayFromBottom(false);
      });
    }
  }, [
    active,
    setIsScrolledAwayFromBottom,
    composerOverlayHeight,
    disclosureRevision,
    isLoadingTimeline,
    messagesRef,
    modelActivity,
    operationError,
    pendingMessages,
    shouldStickToBottomRef,
    snapScrollToBottom,
    taskList,
    timeline,
    timelineAfterSequenceRef,
  ]);

  useLayoutEffect(() => {
    const messages = messagesRef.current;
    if (!active || messages === null || typeof ResizeObserver === "undefined") return;
    let pendingFollow = false;
    const stickIfFollowing = (): void => {
      if (!shouldStickToBottomRef.current || timelineAfterSequenceRef.current !== null) {
        if (messages.clientHeight > 0) {
          // Collapsing back to the tail may not fire a scroll event. Rejoin
          // only at the actual bottom, never partway through the animation.
          const atTail = timelineAfterSequenceRef.current === null && isConversationScrolledToBottom(messages, 1);
          if (scrolledAway.current && atTail) shouldStickToBottomRef.current = true;
          setIsScrolledAwayFromBottom(!atTail);
        }
        return;
      }
      if (isWorkbenchPanelResizing()) {
        pendingFollow = true;
        return;
      }
      pendingFollow = false;
      snapScrollToBottom(messages);
      setIsScrolledAwayFromBottom(false);
    };
    const resizeObserver = new ResizeObserver(stickIfFollowing);
    const observedResizeTargets = new WeakSet<Element>();
    const observedContentsWrappers = new WeakSet<Element>();
    let mutationObserver: MutationObserver | null = null;
    const observeLayoutElement = (element: Element): void => {
      if (element.classList.contains("contents")) {
        if (!observedContentsWrappers.has(element)) {
          observedContentsWrappers.add(element);
          mutationObserver?.observe(element, { childList: true });
        }
        for (const child of Array.from(element.children)) {
          observeLayoutElement(child);
        }
        return;
      }
      if (!observedResizeTargets.has(element)) {
        observedResizeTargets.add(element);
        resizeObserver.observe(element);
      }
    };
    if (typeof MutationObserver !== "undefined") {
      mutationObserver = new MutationObserver((records) => {
        for (const record of records) {
          for (const node of Array.from(record.addedNodes)) {
            if (node instanceof Element) observeLayoutElement(node);
          }
        }
        // New children are observed above. Let ResizeObserver align them
        // after layout instead of forcing layout from this mutation microtask.
      });
    }
    observeLayoutElement(messages);
    for (const child of Array.from(messages.children)) {
      observeLayoutElement(child);
    }
    mutationObserver?.observe(messages, { childList: true });
    const unsubscribeResizeEnd = subscribeWorkbenchPanelResizeEnd(() => {
      if (!pendingFollow) return;
      pendingFollow = false;
      if (shouldStickToBottomRef.current && timelineAfterSequenceRef.current === null) {
        snapScrollToBottom(messages);
        setIsScrolledAwayFromBottom(false);
      }
    });
    return () => {
      resizeObserver.disconnect();
      mutationObserver?.disconnect();
      unsubscribeResizeEnd();
    };
  }, [active, isLoadingTimeline, messagesRef, setIsScrolledAwayFromBottom, shouldStickToBottomRef, snapScrollToBottom, timelineAfterSequenceRef]);

  useEffect(() => {
    if (locateTimelineItem === null || isLoadingTimeline
      || locatedTimelineLoadRequestRef.current === locateTimelineItem.requestId) return;
    locatedTimelineLoadRequestRef.current = locateTimelineItem.requestId;
    void revealTimelineSearchResult({ conversationId: sessionId, itemId: locateTimelineItem.id });
  }, [isLoadingTimeline, locateTimelineItem, revealTimelineSearchResult, sessionId]);

  useLayoutEffect(() => {
    if (
      locateTimelineItem === null
      || isLoadingTimeline
      || timeline.length > TIMELINE_LOCATE_MOUNT_LIMIT
      || locatedTimelineRequestIdRef.current === locateTimelineItem.requestId
    ) return;
    const messages = messagesRef.current;
    if (messages === null) return;
    const anchor = Array.from(messages.querySelectorAll<HTMLElement>(
      "[data-conversation-timeline-item]",
    )).find((candidate) => (
      candidate.dataset.conversationTimelineItem === locateTimelineItem.id
    ));
    if (anchor === undefined) return;
    const target = anchor.firstElementChild instanceof HTMLElement
      ? anchor.firstElementChild
      : anchor;
    shouldStickToBottomRef.current = false;
    if (typeof target.scrollIntoView === "function") {
      target.scrollIntoView({ behavior: "smooth", block: "center" });
    }
    locatedTimelineRequestIdRef.current = locateTimelineItem.requestId;
  }, [isLoadingTimeline, locateTimelineItem, messagesRef, shouldStickToBottomRef, timeline]);

  return {
    composerOverlayHeight,
    handleHtmlGalleryResize,
    handleMessagesScroll,
    handleScrollToBottom,
    handleTimelineDisclosureInteraction,
    isScrolledAwayFromBottom,
    markVisibleResult,
    pinToBottom,
  };
}
