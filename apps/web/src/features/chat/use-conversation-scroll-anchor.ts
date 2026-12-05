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
} from "../../components/layout/live-panel-resize.js";
import {
  isConversationScrolledToBottom,
  scrollConversationToBottom,
} from "./conversation-scroll.js";

const DEFAULT_COMPOSER_CLEARANCE_PX = 120;
const TIMELINE_PREFETCH_VIEWPORTS = 1.5;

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
  ) => Promise<void>;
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
  const [isScrolledAwayFromBottom, setIsScrolledAwayFromBottom] = useState(false);
  const [disclosureRevision, setDisclosureRevision] = useState(0);

  const isReturningToBottomRef = useRef(false);
  const lastKnownScrollTopRef = useRef<number | null>(null);
  const programmaticScrollTopRef = useRef<number | null>(null);
  const locatedTimelineRequestIdRef = useRef<number | null>(null);
  const locatedTimelineLoadRequestRef = useRef<number | null>(null);

  const handleMessagesScroll = useCallback((): void => {
    const messages = messagesRef.current;
    if (messages === null || !active) return;
    if (messages.scrollTop === programmaticScrollTopRef.current) return;
    programmaticScrollTopRef.current = null;
    lastKnownScrollTopRef.current = messages.scrollTop;
    const isAtBottom = timelineAfterSequenceRef.current === null && isConversationScrolledToBottom(messages);
    if (isReturningToBottomRef.current) {
      isReturningToBottomRef.current = !isAtBottom;
      shouldStickToBottomRef.current = true;
      setIsScrolledAwayFromBottom(!isAtBottom);
      return;
    }
    shouldStickToBottomRef.current = isAtBottom;
    setIsScrolledAwayFromBottom(!isAtBottom);
    const prefetchDistance = Math.max(
      600,
      messages.clientHeight * TIMELINE_PREFETCH_VIEWPORTS,
    );
    if (messages.scrollTop <= prefetchDistance) void loadOlderTimeline();
    if (messages.scrollHeight - messages.clientHeight - messages.scrollTop <= prefetchDistance) void loadNewerTimeline();
  }, [
    active,
    loadNewerTimeline,
    loadOlderTimeline,
    messagesRef,
    shouldStickToBottomRef,
    timelineAfterSequenceRef,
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
    // Capture the position before child disclosure state changes grow the timeline.
    shouldStickToBottomRef.current = timelineAfterSequenceRef.current === null
      && isConversationScrolledToBottom(messages);
    setDisclosureRevision((current) => current + 1);
  }, [active, messagesRef, shouldStickToBottomRef, timelineAfterSequenceRef]);

  const handleHtmlGalleryResize = useCallback((): void => {
    const messages = messagesRef.current;
    if (!active || messages === null || !shouldStickToBottomRef.current || timelineAfterSequenceRef.current !== null) return;
    scrollConversationToBottom(messages);
    lastKnownScrollTopRef.current = programmaticScrollTopRef.current = messages.scrollTop;
  }, [active, messagesRef, shouldStickToBottomRef, timelineAfterSequenceRef]);

  useLayoutEffect(() => {
    const overlay = composerOverlayRef.current;
    if (overlay === null) return;

    let pendingMeasure = false;
    const updateHeight = (): void => {
      const nextHeight = Math.ceil(overlay.getBoundingClientRect().height);
      if (nextHeight <= 0) return;
      setComposerOverlayHeight((current) => current === nextHeight ? current : nextHeight);
    };
    updateHeight();
    if (typeof ResizeObserver === "undefined") return;

    const observer = new ResizeObserver(() => {
      if (isWorkbenchPanelResizing()) {
        pendingMeasure = true;
        return;
      }
      pendingMeasure = false;
      updateHeight();
    });
    observer.observe(overlay);
    const unsubscribeResizeEnd = subscribeWorkbenchPanelResizeEnd(() => {
      if (!pendingMeasure) return;
      pendingMeasure = false;
      updateHeight();
    });
    return () => {
      observer.disconnect();
      unsubscribeResizeEnd();
    };
  }, [composerOverlayRef]);

  useLayoutEffect(() => {
    const messages = messagesRef.current;
    if (!active || isLoadingTimeline || messages === null) return;
    const savedScrollTop = lastKnownScrollTopRef.current;
    const shouldRestoreBottom = savedScrollTop === null || shouldStickToBottomRef.current;
    const restoreScrollPosition = (): void => {
      if (lastKnownScrollTopRef.current !== savedScrollTop) return;
      if (shouldRestoreBottom) {
        scrollConversationToBottom(messages);
      } else {
        messages.scrollLeft = 0;
        messages.scrollTop = savedScrollTop;
      }
      lastKnownScrollTopRef.current = programmaticScrollTopRef.current = messages.scrollTop;
      const isAtBottom = isConversationScrolledToBottom(messages);
      shouldStickToBottomRef.current = isAtBottom;
      setIsScrolledAwayFromBottom(!isAtBottom);
    };
    // Keep geometry reads out of the React commit when revealing a cached page.
    const animationFrame = window.requestAnimationFrame(restoreScrollPosition);
    return () => window.cancelAnimationFrame(animationFrame);
  }, [active, isLoadingTimeline, messagesRef, shouldStickToBottomRef]);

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

  useLayoutEffect(() => {
    const messages = messagesRef.current;
    if (!active || messages === null || !shouldStickToBottomRef.current) return;

    const scrollToBottom = (): void => {
      if (shouldStickToBottomRef.current) {
        scrollConversationToBottom(messages);
        lastKnownScrollTopRef.current = programmaticScrollTopRef.current = messages.scrollTop;
      }
    };
    const animationFrame = window.requestAnimationFrame(scrollToBottom);
    return () => window.cancelAnimationFrame(animationFrame);
  }, [
    active,
    composerOverlayHeight,
    disclosureRevision,
    isLoadingTimeline,
    messagesRef,
    modelActivity,
    operationError,
    pendingMessages,
    shouldStickToBottomRef,
    taskList,
    timeline,
  ]);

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
  };
}
