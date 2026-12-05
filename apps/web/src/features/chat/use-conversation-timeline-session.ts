import { useCallback, useEffect, useMemo, useRef, useState, type RefObject } from "react";
import type {
  ConversationPendingMessage,
  ConversationTaskList,
  ConversationTimelineItem,
  UserQuestion,
} from "@agent/protocol";
import type { AgentClient } from "../../runtime/index.js";
import type { ProjectSession } from "../projects/project-session-model.js";
import type { LiveToolOutput } from "./command-tool-result-model.js";
import {
  collectSubagentPendingApprovals,
  createRestoredRunProgresses,
  handleRunEvent,
  type ModelActivity,
  type RunProgress,
  type SubagentPendingApproval,
} from "./conversation-run-progress.js";
import { upsertTimelineItem } from "./conversation-timeline-projection.js";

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
  loadTimeline: (forceLatest?: boolean) => Promise<void>;
  relatedSessions: readonly ProjectSession[];
  session: ProjectSession;
  setTimeline: (updater: (current: ConversationTimelineItem[]) => ConversationTimelineItem[]) => void;
  timeline: readonly ConversationTimelineItem[];
  timelineAfterSequenceRef: RefObject<number | null>;
  timelineRef: RefObject<ConversationTimelineItem[]>;
  timelineRevisionRef: RefObject<number>;
}) {
  const [activeRunId, setActiveRunId] = useState<string | null>(session.activeRunId);
  const [activeSubagentCount, setActiveSubagentCount] = useState(
    session.activeSubagentCount ?? 0,
  );
  const [isCancelling, setIsCancelling] = useState(false);
  const [liveToolOutputs, setLiveToolOutputs] = useState<Record<string, LiveToolOutput>>({});
  const [modelActivity, setModelActivity] = useState<ModelActivity | null>(null);
  const [runProgresses, setRunProgresses] = useState<RunProgress[]>(() =>
    createRestoredRunProgresses(session.activeRunId),
  );
  const [taskList, setTaskList] = useState<ConversationTaskList | null>(null);
  const [pendingMessages, setPendingMessages] = useState<ConversationPendingMessage[]>([]);
  const [pendingQueuePaused, setPendingQueuePaused] = useState(true);
  const [subagentApprovals, setSubagentApprovals] = useState<SubagentPendingApproval[]>([]);
  const dismissedSubagentApprovalIdsRef = useRef(new Set<string>());
  const [userQuestionState, setUserQuestionState] = useState<{
    conversationId: string;
    questions: UserQuestion[];
  }>({ conversationId: session.id, questions: [] });
  const userQuestions = userQuestionState.conversationId === session.id
    ? userQuestionState.questions
    : [];

  const subagentSessions = useMemo(
    () => relatedSessions.filter((candidate) =>
      candidate.parentConversationId === session.id
      && candidate.threadKind === "subagent"
    ),
    [relatedSessions, session.id],
  );

  const subagentConversationIds = useMemo(
    () => new Set([session, ...relatedSessions]
      .filter((candidate) => candidate.threadKind === "subagent")
      .map((candidate) => candidate.id)),
    [relatedSessions, session],
  );

  useEffect(() => {
    let disposed = false;
    void agentClient.listUserQuestions({ conversationId: session.id }).then((questions) => {
      if (!disposed) setUserQuestionState({ conversationId: session.id, questions });
    }).catch(() => undefined);
    const unsubscribe = agentClient.onConversationRunEvent((event) => {
      if (event.type !== "user_question.updated" || event.question.displayConversationId !== session.id) return;
      setUserQuestionState((current) => {
        const base = current.conversationId === session.id ? current.questions : [];
        return {
          conversationId: session.id,
          questions: [event.question, ...base.filter((question) => question.id !== event.question.id)],
        };
      });
    });
    return () => { disposed = true; unsubscribe(); };
  }, [agentClient, session.id]);

  useEffect(() => {
    if (!active) return;
    let disposed = false;
    const activeSubagents = subagentSessions.filter((subagent) => subagent.activeRunId !== null);
    if (activeSubagents.length === 0) {
      void Promise.resolve().then(() => {
        if (!disposed) {
          setSubagentApprovals((current) => current.length === 0 ? current : []);
        }
      });
      return () => {
        disposed = true;
      };
    }

    void Promise.all(activeSubagents.map(async (subagent) => {
      try {
        const page = await agentClient.listConversationTimelinePage({
          conversationId: subagent.id,
          limit: 200,
        });
        return [subagent.id, page.items] as const;
      } catch {
        return [subagent.id, [] as ConversationTimelineItem[]] as const;
      }
    })).then((entries) => {
      if (disposed) return;
      setSubagentApprovals(collectSubagentPendingApprovals(
        activeSubagents,
        new Map(entries),
      ).filter((approval) => !dismissedSubagentApprovalIdsRef.current.has(approval.tool.id)));
    });

    return () => {
      disposed = true;
    };
  }, [active, agentClient, subagentSessions]);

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
      setPendingMessages(messages);
      setPendingQueuePaused(paused);
    } catch {
      setPendingMessages([]);
    }
  }, [agentClient, session.id, groupInstanceId]);

  useEffect(() => {
    if (groupInstanceId === undefined) void Promise.resolve().then(() => loadTimeline());
  }, [loadTimeline, groupInstanceId]);

  useEffect(() => {
    if (!active || groupInstanceId !== undefined || !inactiveTimelineDirtyRef.current) return;
    inactiveTimelineDirtyRef.current = false;
    void loadTimeline();
    void loadTaskList();
    void loadContextUsage();
    void loadPendingMessages();
  }, [
    active,
    groupInstanceId,
    inactiveTimelineDirtyRef,
    loadContextUsage,
    loadPendingMessages,
    loadTaskList,
    loadTimeline,
  ]);

  useEffect(() => {
    void Promise.resolve().then(loadTaskList);
  }, [loadTaskList]);

  useEffect(() => {
    void Promise.resolve().then(loadPendingMessages);
  }, [loadPendingMessages]);

  const sessionRunSyncKey = `${session.id}:${session.activeRunId ?? ""}`;
  const [prevSessionRunSyncKey, setPrevSessionRunSyncKey] = useState(sessionRunSyncKey);
  if (prevSessionRunSyncKey !== sessionRunSyncKey) {
    setPrevSessionRunSyncKey(sessionRunSyncKey);
    setActiveRunId(session.activeRunId);
    setIsCancelling(false);
    setModelActivity((current) => current?.runId === session.activeRunId ? current : null);
    setRunProgresses(createRestoredRunProgresses(session.activeRunId));
    setLiveToolOutputs({});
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

  useEffect(() => {
    if (groupInstanceId !== undefined) return;
    return agentClient.onConversationRunEvent((event) => {
      if (!active) {
        if ("conversationId" in event && (event.conversationId === session.id || subagentSessions.some(item => item.id === event.conversationId))) {
          inactiveTimelineDirtyRef.current = true;
          contextUsageDirtyRef.current = true;
        }
        return;
      }
      const sourceSubagent = "conversationId" in event
        ? subagentSessions.find((candidate) => candidate.id === event.conversationId)
        : undefined;
      if (event.type === "tool.approval_requested" && sourceSubagent !== undefined) {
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
        setSubagentApprovals((current) =>
          current.filter((approval) => approval.tool.id !== event.tool.id)
        );
      }
      if (event.type === "run.finished" && sourceSubagent !== undefined) {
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
        void loadTimeline();
        return;
      }
      if (event.type === "conversation.updated") {
        if (event.conversation.id === session.id) {
          setActiveRunId(event.conversation.activeRunId);
          setActiveSubagentCount(event.conversation.activeSubagentCount);
        }
        return;
      }
      if (event.type === "conversation.open_requested" || event.conversationId !== session.id) {
        return;
      }
      if (event.type === "collaboration.changed" && session.coordinationTeamInstanceId !== undefined
        && session.coordinationTeamInstanceId === event.teamInstanceId) {
        timelineRevisionRef.current += 1;
        void loadTimeline();
        return;
      }

      timelineRevisionRef.current += 1;
      handleRunEvent(
        event,
        timelineAfterSequenceRef.current === null ? setTimeline : () => undefined,
        setActiveRunId,
        setIsCancelling,
        timelineRef,
        setModelActivity,
        setRunProgresses,
        setLiveToolOutputs,
      );
      if (event.type === "run.started") {
        void loadTimeline();
      }
      if (event.type === "run.finished") {
        void loadTimeline();
        void loadTaskList();
      }
      if (
        event.type !== "assistant.delta"
        && event.type !== "assistant.reasoning_delta"
        && event.type !== "tool.output_delta"
        && event.type !== "model.retry_updated"
      ) {
        contextUsageDirtyRef.current = true;
        void loadContextUsage();
      }
    }, active ? [session.id] : []);
  }, [
    active,
    agentClient,
    contextUsageDirtyRef,
    groupInstanceId,
    inactiveTimelineDirtyRef,
    loadContextUsage,
    loadTaskList,
    loadTimeline,
    session.coordinationTeamInstanceId,
    session.id,
    setTimeline,
    subagentSessions,
    timelineAfterSequenceRef,
    timelineRef,
    timelineRevisionRef,
  ]);

  return {
    activeRunId,
    activeSubagentCount,
    dismissedSubagentApprovalIdsRef,
    isCancelling,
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
    userQuestions,
  };
}
