import { useCallback, useEffect, useEffectEvent, useMemo, useRef, useState } from "react";
import type {
  ConversationRunEvent,
  ConversationTimelineItem,
  ProjectSummary,
  TeamCollaborationProjection,
  TeamInstanceView,
  TeamWorkItemExecutionView,
  TeamWorkItemView,
} from "@agent/protocol";
import type { AgentClient } from "@agent/client";
import { useAgentDirectoryStore } from "../../../stores/agent-directory-store.js";
import { useWorkbenchUiStore } from "../../../stores/workbench-ui-store.js";
import { createTeamRefreshQueue } from "../team-refresh-queue.js";
import { applyCollaborationAssistantDelta } from "../collaboration/collaboration-graph.js";
import type { TeamConversationActivity } from "./team-operations-panel.js";
import { matchesWorkItemFilter } from "./team-work-item-lifecycle.js";
import type { WorkItemFilter } from "./team-work-item-inbox.js";
import {
  buildTeamConversationActivities,
  isLifecyclePanelStatus,
  toPrototypeWorkItem,
  type TeamWorkspaceView,
} from "./team-workspace-model.js";

/** Owns team workspace query loading, live run event syncing, and derived selection state. */
export function useTeamWorkspaceRuntime({
  agentClient,
  projects,
}: {
  agentClient: AgentClient;
  projects: readonly ProjectSummary[];
}) {
  const teams = useAgentDirectoryStore((state) => state.teams);
  const teamTarget = useWorkbenchUiStore((state) => state.teamWorkspaceTarget);
  const [selectedTeamId, setSelectedTeamId] = useState(teamTarget?.teamId ?? teams[0]?.id ?? "");
  const [runtimeItems, setRuntimeItems] = useState<TeamWorkItemView[]>([]);
  const [teamInstances, setTeamInstances] = useState<TeamInstanceView[]>([]);
  const [execution, setExecution] = useState<TeamWorkItemExecutionView | null>(null);
  const [conversationActivities, setConversationActivities] = useState<
    TeamConversationActivity[]
  >([]);
  const [collaborationProjections, setCollaborationProjections] = useState<
    ReadonlyMap<string, TeamCollaborationProjection>
  >(new Map());
  const [selectedWorkItemId, setSelectedWorkItemId] = useState("");
  const [filter, setFilter] = useState<WorkItemFilter>("all");
  const [draft, setDraft] = useState("");
  const [editingItemId, setEditingItemId] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [editingBoardWorkItemId, setEditingBoardWorkItemId] = useState<string | null>(null);
  const [projectFilter, setProjectFilter] = useState("all");
  const [instanceFilter, setInstanceFilter] = useState(teamTarget?.instanceId ?? "all");
  const [view, setView] = useState<TeamWorkspaceView>("board");
  const [previousTeamTarget, setPreviousTeamTarget] = useState(teamTarget);

  if (previousTeamTarget !== teamTarget) {
    setPreviousTeamTarget(teamTarget);
    if (teamTarget !== null) {
      setSelectedTeamId(teamTarget.teamId);
      setInstanceFilter(teamTarget.instanceId);
      setView("board");
    }
  }

  const selectedTeam = teams.find((team) => team.id === selectedTeamId) ?? teams[0];
  const runtimeItemsById = useMemo(
    () => new Map(runtimeItems.map((item) => [item.id, item])),
    [runtimeItems],
  );
  const workItems = useMemo(
    () => runtimeItems.map((item) => toPrototypeWorkItem(item, projects)),
    [projects, runtimeItems],
  );
  const projectWorkItems = useMemo(
    () => workItems.filter(
      (item) =>
        (projectFilter === "all" || (item.projectId ?? "none") === projectFilter)
        && (instanceFilter === "all"
          || runtimeItemsById.get(item.id)?.teamInstanceId === instanceFilter),
    ),
    [projectFilter, instanceFilter, workItems, runtimeItemsById],
  );
  const selectedWorkItem = selectedWorkItemId.length === 0
    ? null
    : projectWorkItems.find((item) => item.id === selectedWorkItemId) ?? null;
  const selectedRuntimeWorkItem = selectedWorkItem === null
    ? null
    : runtimeItemsById.get(selectedWorkItem.id) ?? null;
  const editingBoardWorkItem = editingBoardWorkItemId === null
    ? null
    : runtimeItemsById.get(editingBoardWorkItemId) ?? null;
  const isSelectedWorkItemLifecycle = selectedWorkItem !== null
    && isLifecyclePanelStatus(selectedWorkItem.status);
  const selectedExecution = execution?.workItemId === selectedRuntimeWorkItem?.id
    ? execution
    : null;
  const selectedCollaborationProjection = selectedRuntimeWorkItem === null
    ? null
    : collaborationProjections.get(selectedRuntimeWorkItem.id) ?? null;

  const activeTeamIdRef = useRef<string | null>(selectedTeam?.id ?? null);
  const workItemsRequestIdRef = useRef(0);
  const activeExecutionWorkItemIdRef = useRef<string | null>(null);
  const executionRequestIdRef = useRef(0);
  const conversationActivityRequestIdRef = useRef(0);
  const projectionRequestIdRef = useRef(0);

  const filteredWorkItems = useMemo(
    () => projectWorkItems.filter((item) => matchesWorkItemFilter(item, filter)),
    [filter, projectWorkItems],
  );

  useEffect(() => {
    let cancelled = false;
    queueMicrotask(() => {
      if (cancelled) return;
      setSelectedTeamId((current) => (
        teams.some((team) => team.id === current) ? current : teams[0]?.id ?? ""
      ));
    });
    return () => {
      cancelled = true;
    };
  }, [teams]);

  useEffect(() => {
    activeTeamIdRef.current = selectedTeam?.id ?? null;
    workItemsRequestIdRef.current += 1;
    executionRequestIdRef.current += 1;
    conversationActivityRequestIdRef.current += 1;
    let cancelled = false;
    queueMicrotask(() => {
      if (cancelled) return;
      setRuntimeItems([]);
      setTeamInstances([]);
      setExecution(null);
      setConversationActivities([]);
      setCollaborationProjections(new Map());
      setSelectedWorkItemId("");
      setEditingItemId(null);
      setDraft("");
      setError(null);
      setEditingBoardWorkItemId(null);
      setProjectFilter("all");
    });
    return () => {
      cancelled = true;
    };
  }, [selectedTeam?.id]);

  useEffect(() => {
    activeExecutionWorkItemIdRef.current = selectedRuntimeWorkItem?.id ?? null;
    executionRequestIdRef.current += 1;
  }, [selectedRuntimeWorkItem?.id]);

  const loadWorkItems = useCallback(async (): Promise<void> => {
    const teamId = selectedTeam?.id;
    const requestId = ++workItemsRequestIdRef.current;
    if (teamId === undefined) return;
    try {
      const items = await agentClient.listTeamWorkItems({ teamId });
      if (
        requestId !== workItemsRequestIdRef.current
        || activeTeamIdRef.current !== teamId
      ) return;
      setRuntimeItems(items);
      setSelectedWorkItemId((current) => (
        current.length > 0 && items.some((item) => item.id === current) ? current : ""
      ));
      setError(null);
    } catch (reason) {
      if (
        requestId !== workItemsRequestIdRef.current
        || activeTeamIdRef.current !== teamId
      ) return;
      setError(reason instanceof Error ? reason.message : "团队任务加载失败。");
    }
  }, [agentClient, selectedTeam]);

  const loadTeamInstances = useCallback(async (): Promise<void> => {
    const teamId = selectedTeam?.id;
    if (teamId === undefined) return;
    try {
      const instances = await agentClient.listTeamInstances({ includeArchived: false });
      if (activeTeamIdRef.current !== teamId) return;
      setTeamInstances(instances.filter((instance) => (
        instance.teamId === teamId && instance.scope !== "conversation"
      )));
    } catch (reason) {
      if (activeTeamIdRef.current !== teamId) return;
      setTeamInstances([]);
      setError(reason instanceof Error ? reason.message : "团队实例加载失败。");
    }
  }, [agentClient, selectedTeam?.id]);

  const loadExecution = useCallback(async (): Promise<void> => {
    const workItemId = selectedRuntimeWorkItem?.id;
    const requestId = ++executionRequestIdRef.current;
    if (workItemId === undefined) {
      setExecution(null);
      return;
    }
    try {
      const nextExecution = await agentClient.getTeamWorkItemExecution(workItemId);
      if (
        requestId !== executionRequestIdRef.current
        || activeExecutionWorkItemIdRef.current !== workItemId
      ) return;
      setExecution(nextExecution);
    } catch (reason) {
      if (
        requestId !== executionRequestIdRef.current
        || activeExecutionWorkItemIdRef.current !== workItemId
      ) return;
      setExecution(null);
      setError(reason instanceof Error ? reason.message : "团队成员执行谱系加载失败。");
    }
  }, [agentClient, selectedRuntimeWorkItem?.id]);

  const loadSelectedProjection = useCallback(async (): Promise<void> => {
    const id = selectedRuntimeWorkItem?.id;
    if (id === undefined) return;
    const request = ++projectionRequestIdRef.current;
    try {
      const projection = await agentClient.getTeamCollaborationProjection(id);
      if (request !== projectionRequestIdRef.current || activeExecutionWorkItemIdRef.current !== id) return;
      setCollaborationProjections(new Map([[id, projection]]));
    } catch {
      // The team board can still render without the selected execution graph.
    }
  }, [agentClient, selectedRuntimeWorkItem?.id]);

  const loadConversationActivities = useCallback(async (): Promise<void> => {
    const workItemId = selectedRuntimeWorkItem?.id;
    const currentExecution = selectedExecution;
    const requestId = ++conversationActivityRequestIdRef.current;
    if (
      workItemId === undefined
      || currentExecution === null
      || currentExecution.agents.length === 0
    ) {
      setConversationActivities([]);
      return;
    }
    const entries = await Promise.all(currentExecution.agents.map(async (member) => {
      try {
        const page = await agentClient.listConversationTimelinePage({
          conversationId: member.conversation.id,
          limit: 120,
        });
        return [member.conversation.id, page.items] as const;
      } catch {
        return [member.conversation.id, [] as ConversationTimelineItem[]] as const;
      }
    }));
    if (
      requestId !== conversationActivityRequestIdRef.current
      || activeExecutionWorkItemIdRef.current !== workItemId
    ) return;
    setConversationActivities(buildTeamConversationActivities(
      currentExecution,
      new Map(entries),
    ));
  }, [agentClient, selectedExecution, selectedRuntimeWorkItem?.id]);

  useEffect(() => {
    const timeout = window.setTimeout(() => void loadWorkItems(), 0);
    return () => window.clearTimeout(timeout);
  }, [loadWorkItems]);

  useEffect(() => {
    const timeout = window.setTimeout(() => void loadTeamInstances(), 0);
    return () => window.clearTimeout(timeout);
  }, [loadTeamInstances]);

  useEffect(() => {
    const timeout = window.setTimeout(() => void loadExecution(), 0);
    return () => window.clearTimeout(timeout);
  }, [loadExecution]);

  useEffect(() => {
    const timeout = window.setTimeout(() => void loadConversationActivities(), 0);
    return () => window.clearTimeout(timeout);
  }, [loadConversationActivities]);

  useEffect(() => {
    const timeout = window.setTimeout(() => void loadSelectedProjection(), 0);
    return () => window.clearTimeout(timeout);
  }, [loadSelectedProjection]);

  const graphStreamScope = selectedRuntimeWorkItem === null ? "" : [
    ...(selectedRuntimeWorkItem.executionConversationId
      ? [selectedRuntimeWorkItem.executionConversationId]
      : []),
    ...(selectedExecution?.agents.map((member) => member.conversation.id) ?? []),
  ].sort().join(",");
  useEffect(
    () => agentClient.onConversationRunEvent(() => {}, graphStreamScope === "" ? [] : graphStreamScope.split(",")),
    [agentClient, graphStreamScope],
  );

  const teamConversationIds = useMemo(() => new Set([
    ...teamInstances.flatMap(instance => instance.rootConversationId === null ? [] : [instance.rootConversationId]),
    ...runtimeItems.flatMap(item => [
      ...(item.executionConversationId === null ? [] : [item.executionConversationId]),
      ...(item.participantConversationIds ?? []),
    ]),
  ]), [runtimeItems, teamInstances]);

  const selectedConversationIds = useMemo(() => new Set([
    ...(selectedRuntimeWorkItem?.executionConversationId == null ? [] : [selectedRuntimeWorkItem.executionConversationId]),
    ...(selectedRuntimeWorkItem?.participantConversationIds ?? []),
    ...(selectedExecution?.agents.map(member => member.conversation.id) ?? []),
  ]), [selectedRuntimeWorkItem, selectedExecution]);

  const classifyEvent = useEffectEvent((event: ConversationRunEvent) => {
    if (event.type === "assistant.delta" && selectedRuntimeWorkItem !== null && selectedConversationIds.has(event.conversationId)) {
      setCollaborationProjections((current) => {
        const projection = current.get(selectedRuntimeWorkItem.id);
        if (projection === undefined) return current;
        const updated = applyCollaborationAssistantDelta(projection, event, selectedRuntimeWorkItem.id);
        return updated === projection ? current : new Map([[selectedRuntimeWorkItem.id, updated]]);
      });
      return null;
    }
    if (event.type === "conversation.updated") {
      const teamChanged = selectedTeam !== undefined && event.conversation.teamId === selectedTeam.id;
      const detailChanged = selectedRuntimeWorkItem !== null
        && (event.conversation.teamWorkItemId === selectedRuntimeWorkItem.id || selectedConversationIds.has(event.conversation.id));
      return teamChanged || detailChanged ? { board: true, execution: detailChanged, activity: false } : null;
    }
    if (event.type === "collaboration.changed") {
      if (event.reason === "read") return null;
      const detailChanged = selectedConversationIds.has(event.conversationId);
      const teamChanged = teamConversationIds.has(event.conversationId)
        || teamInstances.some(instance => instance.id === event.teamInstanceId);
      return teamChanged || detailChanged ? { board: teamChanged, execution: detailChanged, activity: false } : null;
    }
    if (event.type === "run.started" || event.type === "run.finished" || event.type === "task_list.updated") {
      const detailChanged = selectedConversationIds.has(event.conversationId);
      return detailChanged || teamConversationIds.has(event.conversationId)
        ? { board: true, execution: detailChanged, activity: false } : null;
    }
    return (event.type === "tool.completed" || (event.type === "tool.activity" && event.activity === "completed"))
      && selectedConversationIds.has(event.conversationId)
      ? { board: false, execution: false, activity: true } : null;
  });

  const refreshForEvents = useEffectEvent(async (board: boolean, executionChanged: boolean, activity: boolean) => {
    await Promise.all([
      ...(board ? [loadWorkItems()] : []),
      ...(executionChanged ? [loadExecution(), loadSelectedProjection()] : []),
      ...(activity && !executionChanged ? [loadConversationActivities(), loadSelectedProjection()] : []),
    ]);
  });

  useEffect(() => {
    let board = false;
    let executionChanged = false;
    let activity = false;
    const queue = createTeamRefreshQueue(async () => {
      const next = [board, executionChanged, activity] as const;
      board = executionChanged = activity = false;
      await refreshForEvents(...next);
    });
    const unsubscribe = agentClient.onConversationRunEvent(event => {
      const change = classifyEvent(event);
      if (change === null) return;
      board ||= change.board;
      executionChanged ||= change.execution;
      activity ||= change.activity;
      void queue.request().catch(() => undefined);
    });
    return () => { unsubscribe(); queue.dispose(); };
  }, [agentClient]);

  return {
    activeTeamIdRef,
    conversationActivities,
    draft,
    editingBoardWorkItem,
    editingItemId,
    error,
    filter,
    filteredWorkItems,
    instanceFilter,
    isSelectedWorkItemLifecycle,
    projectFilter,
    projectWorkItems,
    runtimeItems,
    selectedCollaborationProjection,
    selectedExecution,
    selectedRuntimeWorkItem,
    selectedTeam,
    selectedWorkItem,
    teamInstances,
    teams,
    view,
    queuedCount: projectWorkItems.filter((item) => item.status === "queued").length,
    processingCount: projectWorkItems.filter((item) => matchesWorkItemFilter(item, "processing")).length,
    acceptanceCount: projectWorkItems.filter((item) => item.status === "awaiting_acceptance").length,
    completedCount: projectWorkItems.filter((item) => item.status === "completed").length,
    loadExecution,
    loadTeamInstances,
    loadWorkItems,
    setDraft,
    setEditingBoardWorkItemId,
    setEditingItemId,
    setError,
    setFilter,
    setInstanceFilter,
    setProjectFilter,
    setRuntimeItems,
    setSelectedTeamId,
    setSelectedWorkItemId,
    setView,
  };
}
