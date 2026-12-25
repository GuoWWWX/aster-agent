import { startTransition, useCallback, useEffect, useEffectEvent, useLayoutEffect, useMemo, useRef, useState, type RefObject, type SetStateAction } from "react";
import { createStore } from "zustand/vanilla";
import { createProgressUsageRefresh } from "../session/schedule-context-usage.js";
import { createScrollStreamDelivery } from "./scroll-stream-delivery.js";
import { createLiveReplyStore, createReplyBuffer } from "./live-reply.js";
import { observeHiddenConversation } from "../../../shared/conversation-events.js";
import type {
  ConversationPendingMessage,
  ConversationTaskList,
  ConversationTimelineItem,
  ConversationTimelinePage,
} from "@agent/protocol";
import type { AgentClient } from "@agent/client";
import type { ProjectSession } from "../../projects/sessions/project-session-model.js";
import type { LiveToolOutputs } from "./live-tool-outputs.js";
import {
  collectSubagentPendingApprovals,
  createRestoredRunProgresses,
  handleRunEvent,
  type ModelActivity,
  type RunProgress,
  type SubagentPendingApproval,
} from "./conversation-run-progress.js";
import { scheduleConversationRead } from "../session/schedule-context-usage.js";
import { upsertTimelineItem } from "./conversation-timeline-projection.js";
import { appendAssistantDelta, completeStreamingAssistantMessages } from "./conversation-timeline-state.js";

const EMPTY_SUBAGENT_SESSIONS: ProjectSession[] = [];
const DETAILS_CONFIRMATION_TIMEOUT_MS = 100;

export function useConversationTimelineSession({
  active,
  agentClient,
  contextUsageDirtyRef,
  groupInstanceId,
  inactiveTimelineDirtyRef,
  loadContextUsage,
  loadTimeline,
  relatedSessions,
  session,
  setTimeline,
  timeline,
  timelineAfterSequenceRef,
  timelineRef,
  timelineRevisionRef,
}: {
  active: boolean;
  agentClient: AgentClient;
  contextUsageDirtyRef: RefObject<boolean>;
  groupInstanceId: string | undefined;
  inactiveTimelineDirtyRef: RefObject<boolean>;
  loadContextUsage: () => void;
  loadTimeline: (forceLatest?: boolean, forceRefresh?: boolean, confirmed?: ConversationTimelinePage["sourceWatermark"]) => Promise<void>;
  relatedSessions: readonly ProjectSession[];
  session: ProjectSession;
  setTimeline: (updater: (current: ConversationTimelineItem[]) => ConversationTimelineItem[]) => void;
  timeline: readonly ConversationTimelineItem[];
  timelineAfterSequenceRef: RefObject<number | null>;
  timelineRef: RefObject<ConversationTimelineItem[]>;
  timelineRevisionRef: RefObject<number>;
}) {
  const [activeRunId, setActiveRunId] = useState<string | null>(session.activeRunId);
  const activeRunIdRef = useRef<string | null>(activeRunId);
  useEffect(() => {
    activeRunIdRef.current = activeRunId;
  }, [activeRunId]);
  const [activeSubagentCount, setActiveSubagentCount] = useState(
    session.activeSubagentCount ?? 0,
  );
  const [isCancelling, setIsCancelling] = useState(false);
  // Keep terminal chunks local to the timeline. A replace (not merge) also
  // drops completed command buffers when the run handler removes their keys.
  const [liveReply] = useState(createLiveReplyStore);
  const [liveToolOutputs] = useState(() => createStore<LiveToolOutputs>(() => ({})));
  const setLiveToolOutputs = useCallback((next: SetStateAction<LiveToolOutputs>) => {
    liveToolOutputs.setState(next, true);
  }, [liveToolOutputs]);
  const [modelActivity, setModelActivity] = useState<ModelActivity | null>(null);
  const [runProgresses, setRunProgresses] = useState<RunProgress[]>(() =>
    createRestoredRunProgresses(session.activeRunId),
  );
  const [taskList, setTaskList] = useState<ConversationTaskList | null>(null);
  const [pendingMessages, setPendingMessages] = useState<ConversationPendingMessage[]>([]);
  const [pendingQueuePaused, setPendingQueuePaused] = useState(true);
  const [subagentApprovals, setSubagentApprovals] = useState<SubagentPendingApproval[]>([]);
  const [approvalRefresh, setApprovalRefresh] = useState(0);
  const initialTimelineConversation = useRef<string | null>(null);
  const resolvedChildToolIds = useRef(new Set<string>());
  const finishedChildRunIds = useRef(new Set<string>());
  const dismissedSubagentApprovalIdsRef = useRef(new Set<string>());
  const detailReadyRevision = useRef(0);
  const cancelInitialDetails = useRef<(() => void) | null>(null);
  // Changing the draft, model, or loading state changes loadContextUsage.
  // A new stream subscription would replay the same run and refetch every page.
  const refreshUsage = useEffectEvent(loadContextUsage);

  const subagentSessions = useMemo(() => {
    const filtered = relatedSessions.filter((candidate) =>
      candidate.parentConversationId === session.id
      && candidate.threadKind === "subagent"
    );
    return filtered.length === 0 ? EMPTY_SUBAGENT_SESSIONS : filtered;
  }, [relatedSessions, session.id]);

  const activeSubagentRunKey = useMemo(
    () => subagentSessions
      .filter((subagent) => subagent.activeRunId !== null)
      .map((subagent) => `${subagent.id}:${subagent.activeRunId ?? ""}`)
      .sort()
      .join(","),
    [subagentSessions],
  );
  const currentSubagentSessions = useEffectEvent(() => subagentSessions);

  const subagentConversationIds = useMemo(
    () => new Set([session, ...relatedSessions]
      .filter((candidate) => candidate.threadKind === "subagent")
      .map((candidate) => candidate.id)),
    [relatedSessions, session],
  );

  useEffect(() => {
    if (!active) return;
    let disposed = false;
    if (activeSubagentRunKey === "") {
      void Promise.resolve().then(() => {
        if (!disposed) {
          setSubagentApprovals((current) => current.length === 0 ? current : []);
        }
      });
      return () => {
        disposed = true;
      };
    }

    // The parent may need the exact pending approval, never its children's transcripts.
    void agentClient.listConversationTimelinePage({
      conversationId: session.id,
      limit: 64,
      view: "child_approvals",
    }).then((page) => {
      if (disposed) return;
      const byChild = new Map<string, ConversationTimelineItem[]>();
      for (const item of page.items) {
        const items = byChild.get(item.conversationId) ?? [];
        items.push(item);
        byChild.set(item.conversationId, items);
      }
      const approvals = collectSubagentPendingApprovals(currentSubagentSessions(), byChild)
        .filter((approval) => !dismissedSubagentApprovalIdsRef.current.has(approval.tool.id)
          && !resolvedChildToolIds.current.has(approval.tool.id)
          && !finishedChildRunIds.current.has(approval.tool.runId));
      setSubagentApprovals(approvals);
    }).catch(() => {
      // Keep any previously displayed approval on a transient transport error.
    });

    return () => {
      disposed = true;
    };
  }, [active, activeSubagentRunKey, agentClient, approvalRefresh, session.id]);

  const loadTaskList = useCallback(async (): Promise<void> => {
    if (groupInstanceId !== undefined) return;
    try {
      setTaskList(await agentClient.getConversationTaskList({ conversationId: session.id }));
    } catch {
      setTaskList(null);
    }
  }, [agentClient, session.id, groupInstanceId]);

  const loadPendingMessages = useCallback(async (): Promise<void> => {
    if (groupInstanceId !== undefined) return;
    try {
      const [messages, paused] = await Promise.all([
        agentClient.listConversationPendingMessages({ conversationId: session.id }),
        agentClient.getConversationPendingQueuePaused({ conversationId: session.id }),
      ]);
      setPendingMessages(current => messages.length === 0 && current.length === 0 ? current : messages);
      setPendingQueuePaused(paused);
    } catch {
      setPendingMessages([]);
    }
  }, [agentClient, session.id, groupInstanceId]);

  useEffect(() => {
    if (!active || groupInstanceId !== undefined || initialTimelineConversation.current === session.id) return;
    initialTimelineConversation.current = session.id;
    // The reactivation effect owns the read if this tab changed before its first activation.
    if (!inactiveTimelineDirtyRef.current) void Promise.resolve().then(() => loadTimeline());
  }, [active, loadTimeline, groupInstanceId, inactiveTimelineDirtyRef, session.id]);

  useEffect(() => {
    if (!active || groupInstanceId !== undefined || !inactiveTimelineDirtyRef.current) return;
    // Clients without subscription confirmations still refresh immediately.
    if (detailReadyRevision.current === 0) {
      inactiveTimelineDirtyRef.current = false;
      void loadTimeline();
    }
    let cancelled = false;
    const nextActiveRunId = session.activeRunId;
    const nextActiveSubagentCount = session.activeSubagentCount ?? 0;
    void Promise.resolve().then(() => {
      if (cancelled) return;
      activeRunIdRef.current = nextActiveRunId;
      setActiveRunId(nextActiveRunId);
      setActiveSubagentCount(nextActiveSubagentCount);
      if (nextActiveRunId === null) {
        setIsCancelling(false);
        setModelActivity(null);
        setRunProgresses([]);
        setLiveToolOutputs({});
        setTimeline((current) => {
          const next = completeStreamingAssistantMessages(current);
          timelineRef.current = next;
          return next;
        });
      }
    });
    refreshUsage();
    return () => {
      cancelled = true;
    };
  }, [
    active,
    groupInstanceId,
    inactiveTimelineDirtyRef,
    loadTimeline,
    session.activeRunId,
    session.activeSubagentCount,
    setLiveToolOutputs,
    setTimeline,
    timelineRef,
  ]);

  useEffect(() => {
    if (!active || groupInstanceId !== undefined) return;
    // A hidden tab may have received only a status tick. Let the desktop
    // confirm its cursor before reading the same page again. Keep it dirty
    // across quick switches until the confirmation or fallback actually runs.
    const hydrate = () => {
      cancelInitialDetails.current = null;
      if (inactiveTimelineDirtyRef.current) {
        inactiveTimelineDirtyRef.current = false;
        void loadTimeline();
      }
      void loadTaskList();
      void loadPendingMessages();
    };
    let cancel: () => void;
    if (inactiveTimelineDirtyRef.current) {
      const timer = setTimeout(hydrate, DETAILS_CONFIRMATION_TIMEOUT_MS);
      cancel = () => clearTimeout(timer);
    } else {
      cancel = scheduleConversationRead(hydrate);
    }
    cancelInitialDetails.current = cancel;
    return () => {
      cancel();
      cancelInitialDetails.current = null;
    };
  }, [active, groupInstanceId, inactiveTimelineDirtyRef, loadTaskList, loadPendingMessages, loadTimeline]);

  const sessionRunSyncKey = `${session.id}:${session.activeRunId ?? ""}:${session.activeSubagentCount ?? 0}`;
  useLayoutEffect(() => {
    if (Object.keys(liveToolOutputs.getState()).length > 0) setLiveToolOutputs({});
  }, [liveToolOutputs, sessionRunSyncKey, setLiveToolOutputs]);
  const [prevSessionRunSyncKey, setPrevSessionRunSyncKey] = useState(sessionRunSyncKey);
  if (prevSessionRunSyncKey !== sessionRunSyncKey) {
    setPrevSessionRunSyncKey(sessionRunSyncKey);
    setActiveRunId(session.activeRunId);
    setActiveSubagentCount(session.activeSubagentCount ?? 0);
    setIsCancelling(false);
    setModelActivity((current) => current?.runId === session.activeRunId ? current : null);
    setRunProgresses(createRestoredRunProgresses(session.activeRunId));
  }

  const syncedRunProgresses = useMemo(() => {
    const runId = session.activeRunId;
    if (runId === null || timeline.length === 0) return runProgresses;
    const startedAt = timeline
      .filter((item) => "runId" in item && item.runId === runId)
      .map((item) => Date.parse(item.createdAt))
      .filter(Number.isFinite)
      .sort((left, right) => left - right)[0];
    if (startedAt === undefined) return runProgresses;
    return runProgresses.map((progress) =>
      progress.runId === runId && progress.startedAt !== startedAt
        ? { ...progress, startedAt }
        : progress,
    );
  }, [runProgresses, session.activeRunId, timeline]);

  const reloadDetails = useEffectEvent((confirmed: ConversationTimelinePage["sourceWatermark"]) => {
    cancelInitialDetails.current?.();
    cancelInitialDetails.current = null;
    inactiveTimelineDirtyRef.current = false;
    // The source cursor covers persisted items. Live output is replayed separately.
    if (confirmed) void loadTimeline(false, true, confirmed);
    else void loadTimeline(false, true);
    void loadTaskList();
    void loadPendingMessages();
  });

  const reconcileLatest = useEffectEvent((includeTasks: boolean) => {
    void loadTimeline();
    if (includeTasks) void loadTaskList();
  });

  useEffect(() => {
    if (active || groupInstanceId !== undefined) return;
    return observeHiddenConversation(agentClient, session.id, subagentSessions, () => {
      inactiveTimelineDirtyRef.current = true;
      contextUsageDirtyRef.current = true;
    });
  }, [active, agentClient, contextUsageDirtyRef, groupInstanceId, inactiveTimelineDirtyRef, session.id, subagentSessions]);

  useEffect(() => {
    if (!active || groupInstanceId !== undefined) return;
    let disposed = false;
    let reconcileScheduled = false;
    let reconcileTaskList = false;
    const terminalRuns = new Set<string>();
    const scheduleReconcile = (terminalRunId: string | null = null): void => {
      if (terminalRunId !== null) {
        if (terminalRuns.has(terminalRunId)) return;
        terminalRuns.add(terminalRunId);
        if (terminalRuns.size > 16) terminalRuns.delete(terminalRuns.values().next().value!);
        reconcileTaskList = true;
      }
      if (reconcileScheduled) return;
      reconcileScheduled = true;
      // Batch same-turn event bursts, but do not delay newly visible messages
      // or final turn metadata until a wall-clock timer fires.
      queueMicrotask(() => {
        if (disposed) return;
        reconcileScheduled = false;
        const includeTasks = reconcileTaskList;
        reconcileTaskList = false;
        reconcileLatest(includeTasks);
      });
    };
    const markResolved = (ids: Set<string>, id: string): void => {
      ids.add(id);
      if (ids.size > 128) ids.delete(ids.values().next().value!);
    };
    const removeResolvedTool = (id: string) => {
      markResolved(resolvedChildToolIds.current, id);
      setSubagentApprovals((current) => current.some((approval) => approval.tool.id === id)
        ? current.filter((approval) => approval.tool.id !== id) : current);
    };
    const reply = createReplyBuffer(liveReply, event => {
      setTimeline(current => {
        // A history jump or an authoritative completion can replace the page
        // while text is pending. Do not resurrect a row on the replacement page.
        const tail = current.at(-1);
        if (tail?.kind !== "message" || tail.status !== "streaming"
          || tail.id !== event.messageId || tail.runId !== event.runId) return current;
        const next = appendAssistantDelta(current, event);
        timelineRef.current = next;
        return next;
      });
    }, (): boolean => delivery.isScrolling());
    const pendingUsage = createProgressUsageRefresh(() => refreshUsage(), () => delivery.isScrolling());
    const delivery = createScrollStreamDelivery(session.id, (event) => {
      // First-token latency is included in the next completed usage snapshot.
      if (event.type === "model.first_token_received") return;
      if (event.type === "assistant.delta" && event.conversationId === session.id
        && timelineAfterSequenceRef.current === null) {
        if (reply.append(event, timelineRef.current.at(-1))) return;
      } else if ((event.type === "conversation.updated" && event.conversation.id === session.id
        && (event.conversation.activeRunId === null || event.conversation.activeRunId !== activeRunIdRef.current))
        || ("conversationId" in event && event.conversationId === session.id && event.type !== "tool.output_delta")) {
        reply.boundary();
      }
      if (event.type === "conversation.details_ready") {
        if (event.conversationId !== session.id || event.revision <= detailReadyRevision.current) return;
        detailReadyRevision.current = event.revision;
        // Subscribe first, then request a fresh authoritative page. Completion or
        // edits made while this tab was hidden may have sent no detailed event.
        reloadDetails(event.sourceWatermark);
        return;
      }
      const sourceSubagent = "conversationId" in event
        ? currentSubagentSessions().find((candidate) => candidate.id === event.conversationId)
        : undefined;
      if (event.type === "tool.activity") {
        if (sourceSubagent !== undefined) {
          if (event.activity === "approval_requested") {
            resolvedChildToolIds.current.delete(event.tool.id);
            setApprovalRefresh((value) => value + 1);
          } else removeResolvedTool(event.tool.id);
        }
        return;
      }
      if (event.type === "tool.approval_requested" && sourceSubagent !== undefined) {
        resolvedChildToolIds.current.delete(event.tool.id);
        setSubagentApprovals((current) => [
          ...current.filter((approval) => approval.tool.id !== event.tool.id),
          {
            childAvatarIcon: sourceSubagent.avatarIcon ?? null,
            childConversationId: sourceSubagent.id,
            childTitle: sourceSubagent.title,
            tool: event.tool,
          },
        ]);
      }
      if (
        (event.type === "tool.started" || event.type === "tool.completed")
        && sourceSubagent !== undefined
      ) {
        removeResolvedTool(event.tool.id);
      }
      if (event.type === "run.finished" && sourceSubagent !== undefined) {
        markResolved(finishedChildRunIds.current, event.runId);
        setSubagentApprovals((current) => current.filter((approval) =>
          approval.childConversationId !== sourceSubagent.id
          || approval.tool.runId !== event.runId
        ));
      }
      if (event.type === "task_list.updated" && event.conversationId === session.id) {
        setTaskList(event.taskList);
        return;
      }
      if (event.type === "pending_messages.updated" && event.conversationId === session.id) {
        const consumedMessages = event.consumedMessages;
        if (consumedMessages !== undefined) {
          timelineRevisionRef.current += 1;
          setTimeline((current) => {
            const next = consumedMessages.reduce(upsertTimelineItem, current);
            timelineRef.current = next;
            return next;
          });
        }
        setPendingMessages(event.pendingMessages);
        if (event.queuePaused !== undefined) setPendingQueuePaused(event.queuePaused);
        if (consumedMessages !== undefined) scheduleReconcile();
        return;
      }
      if (event.type === "conversation.updated") {
        if (event.conversation.id === session.id) {
          const previousRunId = activeRunIdRef.current;
          const nextActiveRunId = event.conversation.activeRunId;
          activeRunIdRef.current = nextActiveRunId;
          setActiveRunId(nextActiveRunId);
          setActiveSubagentCount(event.conversation.activeSubagentCount);
          if (nextActiveRunId === null) {
            setIsCancelling(false);
            setModelActivity((current) => (current === null ? current : null));
            setRunProgresses((current) => (current.length === 0 ? current : []));
            setLiveToolOutputs((current) => (Object.keys(current).length === 0 ? current : {}));
            if (previousRunId !== null) {
              setTimeline((current) => {
                const next = completeStreamingAssistantMessages(current);
                timelineRef.current = next;
                return next;
              });
              timelineRevisionRef.current += 1;
              scheduleReconcile(previousRunId);
            }
          }
        }
        return;
      }
      if (event.type === "conversation.open_requested" || event.conversationId !== session.id) {
        return;
      }
      if (event.type === "collaboration.changed" && session.coordinationTeamInstanceId !== undefined
        && session.coordinationTeamInstanceId === event.teamInstanceId) {
        timelineRevisionRef.current += 1;
        scheduleReconcile();
        return;
      }

      if (event.type === "run.started") {
        activeRunIdRef.current = event.runId;
      } else if (event.type === "run.finished" && activeRunIdRef.current === event.runId) {
        activeRunIdRef.current = null;
      }

      if (event.type !== "assistant.delta" && event.type !== "assistant.reasoning_delta" && event.type !== "tool.output_delta") {
        timelineRevisionRef.current += 1;
      }
      const applyEvent = () => handleRunEvent(
        event,
        timelineAfterSequenceRef.current === null ? setTimeline : () => undefined,
        setActiveRunId,
        setIsCancelling,
        timelineRef,
        setModelActivity,
        setRunProgresses,
        setLiveToolOutputs,
      );
      // Text is part of the same render as the initial page. Urgent deltas can
      // otherwise repeatedly interrupt the still-uncommitted page transition.
      const progress = event.type === "tool.started" || event.type === "tool.completed" || event.type === "model.request_started";
      if (progress || event.type === "assistant.delta" || event.type === "assistant.reasoning_delta") {
        startTransition(applyEvent);
      } else {
        applyEvent();
      }
      if (event.type === "run.started") {
        reconcileLatest(false);
      }
      if (event.type === "run.finished") {
        scheduleReconcile(event.runId);
      }
      if (
        event.type !== "assistant.delta"
        && event.type !== "assistant.reasoning_delta"
        && event.type !== "tool.output_delta"
        && event.type !== "model.retry_updated"
        && event.type !== "computer_access.updated"
        && event.type !== "browser.wait"
      ) {
        contextUsageDirtyRef.current = true;
        if (progress) pendingUsage.schedule(event.type === "tool.started");
        else {
          pendingUsage.cancel();
          refreshUsage();
        }
      }
    });
    const dispose = agentClient.onConversationRunEvent(delivery.receive, [session.id]);
    return () => {
      disposed = true;
      dispose();
      delivery.dispose();
      pendingUsage.cancel();
      reply.boundary();
    };
  }, [
    active,
    agentClient,
    contextUsageDirtyRef,
    liveReply,
    groupInstanceId,
    session.coordinationTeamInstanceId,
    session.id,
    setLiveToolOutputs,
    setTimeline,
    timelineAfterSequenceRef,
    timelineRef,
    timelineRevisionRef,
  ]);

  return {
    activeRunId,
    activeSubagentCount,
    dismissedSubagentApprovalIdsRef,
    isCancelling,
    liveReply,
    liveToolOutputs,
    modelActivity,
    pendingMessages,
    pendingQueuePaused,
    runProgresses: syncedRunProgresses,
    setIsCancelling,
    setActiveRunId,
    setModelActivity,
    setPendingMessages,
    setPendingQueuePaused,
    setRunProgresses,
    setSubagentApprovals,
    setTaskList,
    subagentApprovals,
    subagentConversationIds,
    subagentSessions,
    taskList,
  };
}
