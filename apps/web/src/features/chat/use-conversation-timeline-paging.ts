import {
  useCallback,
  useEffect,
  useRef,
  useState,
  type RefObject,
} from "react";
import type { ConversationSearchResult, ConversationTimelineItem } from "@agent/protocol";
import type { AgentClient } from "../../runtime/index.js";
import {
  fetchLatestConversationTimelinePage,
  getCachedConversationTimelinePage,
  rememberConversationTimelinePage,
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

export { TIMELINE_PAGE_SIZE };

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
  const [isLoadingOlderTimeline, setIsLoadingOlderTimeline] = useState(false);

  const sessionUpdatedAtRef = useRef(sessionUpdatedAt);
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

  useEffect(() => {
    sessionUpdatedAtRef.current = sessionUpdatedAt;
  }, [sessionUpdatedAt]);

  useEffect(() => {
    timelineRef.current = timeline;
    if (
      !timelinePagingInitializedRef.current
      || timelineAfterSequenceRef.current !== null
      || timeline.length > TIMELINE_PAGE_SIZE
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
        nextBeforeSequence: timelineBeforeSequenceRef.current,
      },
      sessionUpdatedAtRef.current,
    );
  }, [agentClient, sessionId, timeline, timelineHasMore]);

  const loadTimeline = useCallback(async (forceLatest = false): Promise<void> => {
    const attempt = async (force: boolean): Promise<void> => {
      if (!force && timelineAfterSequenceRef.current !== null) return;
      const conversationId = sessionId;
      const requestId = ++timelineLoadRequestIdRef.current;
      const timelineRevision = timelineRevisionRef.current;
      let retryAfterConcurrentEvent = false;
      try {
        const page = await fetchLatestConversationTimelinePage(agentClient, conversationId, {
          forceRefresh: force || timelinePagingInitializedRef.current,
          ...(sessionUpdatedAtRef.current === undefined
            ? {}
            : { sessionUpdatedAt: sessionUpdatedAtRef.current }),
        });
        if (shouldApplyTimelineLoad(
          requestId,
          timelineLoadRequestIdRef.current,
          timelineRevision,
          timelineRevisionRef.current,
        )) {
          const initializesPaging = !timelinePagingInitializedRef.current;
          const resetsPaging = force || shouldResetTimelinePaging(timelineRef.current, page.items);
          timelineRevisionRef.current += 1;
          setTimeline((current) => {
            const nextTimeline = mergeLatestTimelinePage(current, page.items, resetsPaging);
            timelineRef.current = nextTimeline;
            return nextTimeline;
          });
          if (initializesPaging || resetsPaging) {
            timelinePagingInitializedRef.current = true;
            timelineBeforeSequenceRef.current = page.nextBeforeSequence;
            timelineAfterSequenceRef.current = page.nextAfterSequence ?? null;
            setTimelineHasMore(page.hasMore);
          }
        } else if (
          requestId === timelineLoadRequestIdRef.current
          && timelineRevision !== timelineRevisionRef.current
        ) {
          retryAfterConcurrentEvent = true;
        }
      } catch {
        if (requestId === timelineLoadRequestIdRef.current) {
          setOperationError("无法加载对话记录");
        }
      } finally {
        if (requestId === timelineLoadRequestIdRef.current) {
          if (retryAfterConcurrentEvent) {
            void Promise.resolve().then(() => attempt(false));
          } else {
            setIsLoadingTimeline(false);
          }
        }
      }
    };
    return attempt(forceLatest);
  }, [agentClient, sessionId, setOperationError]);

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
      const previousScrollHeight = messages.scrollHeight;
      const previousScrollTop = messages.scrollTop;
      const navigationRequest = timelineRevealRequestRef.current;
      try {
        const page = await agentClient.listConversationTimelinePage({
          beforeSequence,
          conversationId: sessionId,
          limit: TIMELINE_PAGE_SIZE,
        });
        if (navigationRequest !== timelineRevealRequestRef.current) return;
        timelineBeforeSequenceRef.current = page.nextBeforeSequence;
        setTimelineHasMore(page.hasMore);
        timelineRevisionRef.current += 1;
        setTimeline((current) => {
          const next = prependTimelinePage(current, page.items);
          timelineRef.current = next;
          return next;
        });
        window.requestAnimationFrame(() => {
          const currentMessages = messagesRef.current;
          if (currentMessages !== messages) return;
          currentMessages.scrollTop = previousScrollTop
            + currentMessages.scrollHeight
            - previousScrollHeight;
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
  ): Promise<void> => {
    const revealRequest = ++timelineRevealRequestRef.current;
    const existingLoad = timelineOlderLoadPromiseRef.current;
    if (existingLoad !== null) await existingLoad;
    if (
      revealRequest !== timelineRevealRequestRef.current
      || result.conversationId !== sessionId
      || timelineRef.current.some((item) => item.id === result.itemId)
    ) return;
    const operation = (async (): Promise<void> => {
      timelineLoadingOlderRef.current = true;
      setIsLoadingOlderTimeline(true);
      try {
        ++timelineLoadRequestIdRef.current;
        const page = await agentClient.listConversationTimelinePage({
          aroundItemId: result.itemId,
          conversationId: sessionId,
          limit: TIMELINE_PAGE_SIZE,
        });
        if (revealRequest !== timelineRevealRequestRef.current) return;
        shouldStickToBottomRef.current = false;
        timelineBeforeSequenceRef.current = page.nextBeforeSequence;
        timelineAfterSequenceRef.current = page.nextAfterSequence ?? null;
        setTimelineHasMore(page.hasMore);
        timelineRevisionRef.current += 1;
        timelineRef.current = page.items;
        setTimeline(page.items);
      } finally {
        timelineLoadingOlderRef.current = false;
        setIsLoadingOlderTimeline(false);
      }
    })();
    timelineOlderLoadPromiseRef.current = operation;
    try {
      await operation;
    } catch {
      setOperationError("无法加载搜索结果所在的对话记录");
    } finally {
      if (timelineOlderLoadPromiseRef.current === operation) {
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
          limit: TIMELINE_PAGE_SIZE,
        });
        if (navigationRequest !== timelineRevealRequestRef.current) return;
        timelineAfterSequenceRef.current = page.nextAfterSequence ?? null;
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
    timelineAfterSequenceRef,
    timelineRef,
    timelineRevealRequestRef,
    timelineRevisionRef,
  };
}
