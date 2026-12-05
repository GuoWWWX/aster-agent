import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import type {
  ConversationTimelineItem,
  ProjectSummary,
  TeamCollaborationProjection,
  TeamInstanceView,
  TeamWorkItemExecutionView,
  TeamWorkItemView,
} from "@agent/protocol";
import type { AgentClient } from "../../runtime/agent-client.js";
import { useAgentDirectoryStore } from "../../stores/agent-directory-store.js";
import { useWorkbenchUiStore } from "../../stores/workbench-ui-store.js";
import { applyCollaborationAssistantDelta } from "./collaboration/collaboration-graph.js";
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
  const selectedWorkItem = projectWorkItems.find((item) => item.id === selectedWorkItemId)
    ?? projectWorkItems[0]
    ?? null;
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
        items.some((item) => item.id === current) ? current : items[0]?.id ?? ""
      ));
      setError(null);
      const projectionEntries = await Promise.all(items.map(async (item) => {
        try {
          const projection = await agentClient.getTeamCollaborationProjection(item.id);
          return [item.id, projection] as const;
        } catch {
          return null;
        }
      }));
      if (
        requestId !== workItemsRequestIdRef.current
        || activeTeamIdRef.current !== teamId
      ) return;
      setCollaborationProjections(new Map(
        projectionEntries.filter(
          (entry): entry is readonly [string, TeamCollaborationProjection] => entry !== null,
        ),
      ));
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

  const graphStreamScope = view === "board" ? "" : [
    ...(selectedRuntimeWorkItem?.executionConversationId
      ? [selectedRuntimeWorkItem.executionConversationId]
      : []),
    ...(selectedExecution?.agents.map((member) => member.conversation.id) ?? []),
  ].sort().join(",");
  useEffect(
    () => agentClient.onConversationRunEvent(() => {}, graphStreamScope === "" ? [] : graphStreamScope.split(",")),
    [agentClient, graphStreamScope],
  );

  useEffect(() => agentClient.onConversationRunEvent((event) => {
    if (event.type === "assistant.delta") {
      if (view === "board" || selectedRuntimeWorkItem === null) return;
      setCollaborationProjections((current) => {
        const projection = current.get(selectedRuntimeWorkItem.id);
        if (projection === undefined) return current;
        const updated = applyCollaborationAssistantDelta(
          projection,
          event,
          selectedRuntimeWorkItem.id,
        );
        if (updated === projection) return current;
        const next = new Map(current);
        next.set(selectedRuntimeWorkItem.id, updated);
        return next;
      });
      return;
    }
    if (
      event.type !== "conversation.updated"
      && event.type !== "run.started"
      && event.type !== "run.finished"
      && event.type !== "task_list.updated"
      && event.type !== "tool.completed"
    ) return;
    const conversationId = event.type === "conversation.updated"
      ? event.conversation.id
      : event.conversationId;
    const executionConversationIds = new Set([
      selectedRuntimeWorkItem?.executionConversationId,
      ...(selectedExecution?.agents.map((member) => member.conversation.id) ?? []),
    ]);
    const isAwaitingExecutionDiscovery = selectedRuntimeWorkItem !== null
      && (selectedRuntimeWorkItem.status === "queued"
        || selectedRuntimeWorkItem.status === "running"
        || selectedRuntimeWorkItem.status === "reviewing")
      && (selectedExecution === null || selectedExecution.agents.length === 0);
    const canDiscoverExecution = isAwaitingExecutionDiscovery && (
      event.type === "run.started"
      || event.type === "run.finished"
      || (event.type === "conversation.updated" && event.conversation.teamId === selectedTeam?.id)
    );
    const isSelectedExecutionConversation = event.type === "conversation.updated"
      && event.conversation.teamWorkItemId === selectedRuntimeWorkItem?.id;
    if (
      !executionConversationIds.has(conversationId)
      && !isSelectedExecutionConversation
      && !canDiscoverExecution
    ) return;
    void loadWorkItems();
    void loadExecution();
    void loadConversationActivities();
    if (event.type === "run.finished") {
      window.setTimeout(() => {
        void loadWorkItems();
        void loadExecution();
        void loadConversationActivities();
      }, 100);
    }
  }), [
    agentClient,
    selectedExecution,
    loadExecution,
    loadConversationActivities,
    loadWorkItems,
    selectedRuntimeWorkItem,
    selectedTeam?.id,
    view,
  ]);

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
