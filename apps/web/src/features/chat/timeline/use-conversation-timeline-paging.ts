import {
  startTransition,
  useCallback,
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
  type RefObject,
} from "react";
import type { ConversationSearchResult, ConversationTimelineItem, ConversationTimelinePage } from "@agent/protocol";
import type { AgentClient } from "@agent/client";
import {
  fetchLatestConversationTimelinePage,
  getCachedConversationTimelinePage,
  INITIAL_TIMELINE_PAGE_SIZE,
  OLDER_TIMELINE_PAGE_SIZE,
  rememberConversationTimelinePage,
  TIMELINE_LOCATE_MOUNT_LIMIT,
  TIMELINE_PAGE_SIZE,
} from "./conversation-timeline-cache.js";
import {
  mergeLatestTimelinePage,
  prependTimelinePage,
} from "./conversation-timeline-projection.js";
import {
  shouldApplyTimelineLoad,
  shouldResetTimelinePaging,
} from "./conversation-timeline-state.js";

const MAX_CONCURRENT_TIMELINE_RETRIES = 3;
const CONCURRENT_TIMELINE_RETRY_BASE_MS = 150;

export { INITIAL_TIMELINE_PAGE_SIZE, OLDER_TIMELINE_PAGE_SIZE, TIMELINE_PAGE_SIZE };

export function useConversationTimelinePaging({
  agentClient,
  messagesRef,
  sessionId,
  sessionUpdatedAt,
  setOperationError,
  shouldStickToBottomRef,
}: {
  agentClient: AgentClient;
  messagesRef: RefObject<HTMLDivElement | null>;
  sessionId: string;
  sessionUpdatedAt?: string | undefined;
  setOperationError: (error: string | null) => void;
  shouldStickToBottomRef: RefObject<boolean>;
}) {
  const [initialCachedPage] = useState(() =>
    getCachedConversationTimelinePage(agentClient, sessionId),
  );
  const [isLoadingTimeline, setIsLoadingTimeline] = useState(initialCachedPage === null);
  const [timeline, setTimeline] = useState<ConversationTimelineItem[]>(
    () => initialCachedPage?.items ?? [],
  );
  const [timelineHasMore, setTimelineHasMore] = useState(
    () => initialCachedPage?.hasMore ?? false,
  );
  const [timelineHasNewer, setTimelineHasNewer] = useState(
    () => (initialCachedPage?.nextAfterSequence ?? null) !== null,
  );
  const [timelineAnchorId, setTimelineAnchorId] = useState<string | null>(null);
  const [isLoadingOlderTimeline, setIsLoadingOlderTimeline] = useState(false);

  const sessionUpdatedAtRef = useRef(sessionUpdatedAt);
  const timelineWatermarkRef = useRef(initialCachedPage?.sourceWatermark);
  const timelineRef = useRef<ConversationTimelineItem[]>(initialCachedPage?.items ?? []);
  const inactiveTimelineDirtyRef = useRef(false);
  const timelineBeforeSequenceRef = useRef<number | null>(
    initialCachedPage?.nextBeforeSequence ?? null,
  );
  const timelineAfterSequenceRef = useRef<number | null>(
    initialCachedPage?.nextAfterSequence ?? null,
  );
  const timelineRevealRequestRef = useRef(0);
  const timelineLoadingOlderRef = useRef(false);
  const timelineOlderLoadPromiseRef = useRef<Promise<void> | null>(null);
  const timelinePagingInitializedRef = useRef(initialCachedPage !== null);
  const timelineLoadRequestIdRef = useRef(0);
  const timelineRevisionRef = useRef(0);
  const lastAppliedPageRevision = useRef<number | null>(null);
  const isMountedRef = useRef(true);
  const timelineRetryTimerRef = useRef<number | null>(null);
  const clearPendingTimelineRetry = useCallback((): void => {
    if (timelineRetryTimerRef.current !== null) {
      window.clearTimeout(timelineRetryTimerRef.current);
      timelineRetryTimerRef.current = null;
    }
  }, []);

  useEffect(() => {
    isMountedRef.current = true;
    return () => {
      isMountedRef.current = false;
      timelineLoadRequestIdRef.current += 1;
      clearPendingTimelineRetry();
    };
  }, [clearPendingTimelineRetry, sessionId]);
  const pendingOlderScrollRef = useRef<{
    messages: HTMLDivElement;
    previousScrollHeight: number;
    previousScrollTop: number;
  } | null>(null);

  useEffect(() => {
    sessionUpdatedAtRef.current = sessionUpdatedAt;
  }, [sessionUpdatedAt]);

  useLayoutEffect(() => {
    const pending = pendingOlderScrollRef.current;
    if (pending === null) return;
    pendingOlderScrollRef.current = null;
    if (messagesRef.current !== pending.messages) return;
    pending.messages.scrollTop =
      pending.previousScrollTop
      + pending.messages.scrollHeight
      - pending.previousScrollHeight;
  }, [messagesRef, timeline]);

  useEffect(() => {
    timelineRef.current = timeline;
    if (
      !timelinePagingInitializedRef.current
      || timelineAfterSequenceRef.current !== null
      || timeline.length > INITIAL_TIMELINE_PAGE_SIZE
    ) {
      return;
    }
    rememberConversationTimelinePage(
      agentClient,
      sessionId,
      {
        hasMore: timelineHasMore,
        items: timeline,
        nextAfterSequence: null,
        ...(timelineWatermarkRef.current === undefined ? {} : { sourceWatermark: timelineWatermarkRef.current }),
        nextBeforeSequence: timelineBeforeSequenceRef.current,
      },
      sessionUpdatedAtRef.current,
    );
  }, [agentClient, sessionId, timeline, timelineHasMore]);

  const loadTimeline = useCallback(async (
    forceLatest = false, forceRefresh = false, confirmed?: ConversationTimelinePage["sourceWatermark"],
  ): Promise<void> => {
    const shown = timelineWatermarkRef.current;
    if (!forceLatest && confirmed && shown && confirmed.generation === shown.generation
      && confirmed.sequence === shown.sequence && lastAppliedPageRevision.current === timelineRevisionRef.current) return;
    clearPendingTimelineRetry();
    if (forceLatest) setTimelineAnchorId(null);
    const attempt = async (force: boolean, retryCount = 0): Promise<void> => {
      if (!isMountedRef.current) return;
      if (!force && timelineAfterSequenceRef.current !== null) return;
      const conversationId = sessionId;
      const requestId = ++timelineLoadRequestIdRef.current;
      const timelineRevision = timelineRevisionRef.current;
      let retryAfterConcurrentEvent = false;
      try {
        const page = await fetchLatestConversationTimelinePage(agentClient, conversationId, {
          forceRefresh: force || forceRefresh || timelinePagingInitializedRef.current,
          confirmed: !force && retryCount === 0 ? confirmed : undefined,
          ...(sessionUpdatedAtRef.current === undefined
            ? {}
            : { sessionUpdatedAt: sessionUpdatedAtRef.current }),
        });
        if (!isMountedRef.current) return;
        const source = page.sourceWatermark;
        // An unversioned retry after run.started can lag the accepted send acknowledgement.
        if (!force && retryCount > 0 && !source && page.items.length === 0 && timelineRef.current.length > 0) return;
        const current = timelineWatermarkRef.current;
        if (source !== undefined && current !== undefined && source.generation === current.generation && source.sequence < current.sequence) return;
        if (shouldApplyTimelineLoad(
          requestId,
          timelineLoadRequestIdRef.current,
          timelineRevision,
          timelineRevisionRef.current,
        )) {
          // Without an earlier confirmation, recheck the page but avoid a
          // second commit when both the journal and local revision still match.
          if (!force && source && current && source.generation === current.generation
            && source.sequence === current.sequence && lastAppliedPageRevision.current === timelineRevision) return;
          timelineWatermarkRef.current = source;
          const initializesPaging = !timelinePagingInitializedRef.current;
          const resetsPaging = force || shouldResetTimelinePaging(timelineRef.current, page.items);
          timelineRevisionRef.current += 1;
          lastAppliedPageRevision.current = timelineRevisionRef.current;
          const nextAfterSequence = page.nextAfterSequence ?? null;
          if (initializesPaging || resetsPaging) {
            timelinePagingInitializedRef.current = true;
            timelineBeforeSequenceRef.current = page.nextBeforeSequence;
            timelineAfterSequenceRef.current = nextAfterSequence;
          }
          startTransition(() => {
            setTimeline((current) => {
              const nextTimeline = mergeLatestTimelinePage(current, page.items, resetsPaging);
              timelineRef.current = nextTimeline;
              return nextTimeline;
            });
            if (initializesPaging || resetsPaging) {
              setTimelineHasMore(page.hasMore);
              setTimelineHasNewer(nextAfterSequence !== null);
            }
          });
        } else if (
          requestId === timelineLoadRequestIdRef.current
          && timelineRevision !== timelineRevisionRef.current
          && retryCount < MAX_CONCURRENT_TIMELINE_RETRIES
        ) {
          retryAfterConcurrentEvent = true;
        }
      } catch {
        if (isMountedRef.current && requestId === timelineLoadRequestIdRef.current) {
          setOperationError("无法加载对话记录");
        }
      } finally {
        if (isMountedRef.current && requestId === timelineLoadRequestIdRef.current) {
          if (retryAfterConcurrentEvent) {
            clearPendingTimelineRetry();
            const nextRetryCount = retryCount + 1;
            timelineRetryTimerRef.current = window.setTimeout(() => {
              timelineRetryTimerRef.current = null;
              if (!isMountedRef.current || requestId !== timelineLoadRequestIdRef.current) return;
              void attempt(false, nextRetryCount);
            }, CONCURRENT_TIMELINE_RETRY_BASE_MS * nextRetryCount);
          } else {
            startTransition(() => {
              setIsLoadingTimeline(false);
            });
          }
        }
      }
    };
    return attempt(forceLatest);
  }, [agentClient, clearPendingTimelineRetry, sessionId, setOperationError]);

  const loadOlderTimeline = useCallback(async (): Promise<void> => {
    const existingLoad = timelineOlderLoadPromiseRef.current;
    if (existingLoad !== null) return existingLoad;
    const beforeSequence = timelineBeforeSequenceRef.current;
    const messages = messagesRef.current;
    if (
      beforeSequence === null
      || messages === null
      || timelineLoadingOlderRef.current
      || !timelineHasMore
    ) return;
    const operation = (async (): Promise<void> => {
      timelineLoadingOlderRef.current = true;
      setIsLoadingOlderTimeline(true);
      const navigationRequest = timelineRevealRequestRef.current;
      try {
        const page = await agentClient.listConversationTimelinePage({
          beforeSequence,
          conversationId: sessionId,
          limit: OLDER_TIMELINE_PAGE_SIZE,
        });
        if (navigationRequest !== timelineRevealRequestRef.current) return;
        timelineBeforeSequenceRef.current = page.nextBeforeSequence;
        setTimelineHasMore(page.hasMore);
        timelineRevisionRef.current += 1;
        // The user can keep scrolling while IPC is in flight. Compensate only
        // for the prepend, never rewind to the position at request time.
        pendingOlderScrollRef.current = {
          messages,
          previousScrollHeight: messages.scrollHeight,
          previousScrollTop: messages.scrollTop,
        };
        setTimeline((current) => {
          const next = prependTimelinePage(current, page.items);
          timelineRef.current = next;
          return next;
        });
      } catch {
        setOperationError("无法加载更早的对话记录");
      } finally {
        timelineLoadingOlderRef.current = false;
        setIsLoadingOlderTimeline(false);
      }
    })();
    timelineOlderLoadPromiseRef.current = operation;
    try {
      await operation;
    } finally {
      if (timelineOlderLoadPromiseRef.current === operation) {
        timelineOlderLoadPromiseRef.current = null;
      }
    }
  }, [agentClient, messagesRef, sessionId, setOperationError, timelineHasMore]);

  const revealTimelineSearchResult = useCallback(async (
    result: Pick<ConversationSearchResult, "conversationId" | "itemId">,
  ): Promise<boolean> => {
    if (result.conversationId !== sessionId) return false;
    const revealRequest = ++timelineRevealRequestRef.current;
    const existingLoad = timelineOlderLoadPromiseRef.current;
    if (existingLoad !== null) await existingLoad.catch(() => undefined);
    if (revealRequest !== timelineRevealRequestRef.current) return false;
    shouldStickToBottomRef.current = false;
    if (
      timelineRef.current.length <= TIMELINE_LOCATE_MOUNT_LIMIT
      && timelineRef.current.some((item) => item.id === result.itemId)
    ) {
      setTimelineAnchorId(result.itemId);
      return true;
    }

    // Cached does not mean cheap to mount. Seek a bounded page and keep
    // both cursors for navigation around this point in the conversation.
    const operation = (async (): Promise<boolean> => {
      timelineLoadingOlderRef.current = true;
      setIsLoadingOlderTimeline(true);
      try {
        ++timelineLoadRequestIdRef.current;
        const page = await agentClient.listConversationTimelinePage({
          aroundItemId: result.itemId,
          conversationId: sessionId,
          limit: OLDER_TIMELINE_PAGE_SIZE,
        });
        if (revealRequest !== timelineRevealRequestRef.current) return false;
        if (!page.items.some((item) => item.id === result.itemId)) throw new Error("Timeline anchor is unavailable.");
        setTimelineAnchorId(result.itemId);
        const nextAfterSequence = page.nextAfterSequence ?? null;
        timelineBeforeSequenceRef.current = page.nextBeforeSequence;
        timelineAfterSequenceRef.current = nextAfterSequence;
        setTimelineHasMore(page.hasMore);
        setTimelineHasNewer(nextAfterSequence !== null);
        timelineRevisionRef.current += 1;
        timelineRef.current = page.items;
        setTimeline(page.items);
        return true;
      } finally {
        timelineLoadingOlderRef.current = false;
        setIsLoadingOlderTimeline(false);
      }
    })();
    const settled = operation.then(() => undefined, () => undefined);
    timelineOlderLoadPromiseRef.current = settled;
    try {
      return await operation;
    } catch {
      if (revealRequest === timelineRevealRequestRef.current) setOperationError("无法加载搜索结果所在的对话记录");
      return false;
    } finally {
      if (timelineOlderLoadPromiseRef.current === settled) {
        timelineOlderLoadPromiseRef.current = null;
      }
    }
  }, [agentClient, sessionId, setOperationError, shouldStickToBottomRef]);

  const loadNewerTimeline = useCallback(async (): Promise<void> => {
    const afterSequence = timelineAfterSequenceRef.current;
    if (afterSequence === null || timelineLoadingOlderRef.current) return;
    const operation = (async () => {
      timelineLoadingOlderRef.current = true;
      const navigationRequest = timelineRevealRequestRef.current;
      try {
        const page = await agentClient.listConversationTimelinePage({
          afterSequence,
          conversationId: sessionId,
          limit: OLDER_TIMELINE_PAGE_SIZE,
        });
        if (navigationRequest !== timelineRevealRequestRef.current) return;
        const nextAfterSequence = page.nextAfterSequence ?? null;
        timelineAfterSequenceRef.current = nextAfterSequence;
        setTimelineHasNewer(nextAfterSequence !== null);
        timelineRevisionRef.current += 1;
        setTimeline((current) => {
          const next = mergeLatestTimelinePage(current, page.items);
          timelineRef.current = next;
          return next;
        });
      } catch {
        setOperationError("无法加载后续的对话记录");
      } finally {
        timelineLoadingOlderRef.current = false;
      }
    })();
    timelineOlderLoadPromiseRef.current = operation;
    try {
      await operation;
    } finally {
      if (timelineOlderLoadPromiseRef.current === operation) {
        timelineOlderLoadPromiseRef.current = null;
      }
    }
  }, [agentClient, sessionId, setOperationError]);

  const searchConversationTimeline = useCallback(
    (query: string, beforeSequence?: number) => agentClient.searchConversations({
      ...(beforeSequence === undefined ? {} : { beforeSequence }),
      conversationId: sessionId,
      limit: 100,
      query,
    }),
    [agentClient, sessionId],
  );

  return {
    inactiveTimelineDirtyRef,
    isLoadingOlderTimeline,
    isLoadingTimeline,
    loadNewerTimeline,
    loadOlderTimeline,
    loadTimeline,
    revealTimelineSearchResult,
    searchConversationTimeline,
    setTimeline,
    timeline,
    timelineAnchorId,
    timelineAfterSequenceRef,
    timelineHasMore,
    timelineHasNewer,
    timelineRef,
    timelineRevealRequestRef,
    timelineRevisionRef,
  };
}
