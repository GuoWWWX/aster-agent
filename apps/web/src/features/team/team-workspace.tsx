import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@agent/ui";
import {
  LayoutDashboard,
  List,
  PanelsTopLeft,
  Search,
} from "lucide-react";
import { useState, type ReactElement } from "react";
import type { ProjectSummary } from "@agent/protocol";
import type { AgentClient } from "@agent/client";
import type { ProjectSession } from "../projects/sessions/project-session-model.js";
import {
  TeamWorkItemBoard,
  type BoardPriorityFilter,
} from "./work-items/team-work-item-board.js";
import { TeamWorkItemDrawer } from "./work-items/team-work-item-drawer.js";
import { EmptyTeamWorkspace } from "./work-items/team-work-item-panels.js";
import {
  DEFAULT_TEAM_WORK_ITEM_SORT,
  TeamWorkItemSortButton,
  type TeamWorkItemSort,
} from "./work-items/team-work-item-sort.js";
import {
  DeleteTeamWorkItemDialog,
  EditTeamWorkItemDialog,
  NewTeamWorkItemDialog,
} from "./work-items/team-workspace-dialogs.js";
import { workItemTitleFromRequirement } from "./work-items/team-workspace-model.js";
import { useTeamWorkspaceActions } from "./work-items/use-team-workspace-actions.js";
import { useTeamWorkspaceRuntime } from "./work-items/use-team-workspace-runtime.js";
import "./team-workspace.css";

export function TeamWorkspace({
  agentClient,
  onOpenConversation,
  onNavigateToConversation,
  projects,
}: {
  agentClient: AgentClient;
  onOpenConversation: (
    conversation: ProjectSession,
    sourceConversationId?: string,
    timelineItemId?: string,
  ) => void;
  onNavigateToConversation?: (conversationId: string) => void;
  projects: readonly ProjectSummary[];
}): ReactElement {
  const [query, setQuery] = useState("");
  const [priority, setPriority] = useState<BoardPriorityFilter>("all");
  const [sort, setSort] = useState<TeamWorkItemSort>(DEFAULT_TEAM_WORK_ITEM_SORT);
  const [drawerDeleteTargetId, setDrawerDeleteTargetId] = useState<string | null>(null);

  const runtime = useTeamWorkspaceRuntime({ agentClient, projects });
  const actions = useTeamWorkspaceActions({
    activeTeamIdRef: runtime.activeTeamIdRef,
    agentClient,
    draft: runtime.draft,
    editingItemId: runtime.editingItemId,
    selectedRuntimeWorkItem: runtime.selectedRuntimeWorkItem,
    selectedTeamId: runtime.selectedTeam?.id,
    selectedWorkItem: runtime.selectedWorkItem,
    loadExecution: runtime.loadExecution,
    loadWorkItems: runtime.loadWorkItems,
    setDraft: runtime.setDraft,
    setEditingBoardWorkItemId: runtime.setEditingBoardWorkItemId,
    setEditingItemId: runtime.setEditingItemId,
    setError: runtime.setError,
    setFilter: runtime.setFilter,
    setProjectFilter: runtime.setProjectFilter,
    setRuntimeItems: runtime.setRuntimeItems,
    setSelectedWorkItemId: runtime.setSelectedWorkItemId,
  });

  if (runtime.selectedTeam === undefined) return <EmptyTeamWorkspace />;

  const {
    conversationActivities,
    editingBoardWorkItem,
    error,
    instanceFilter,
    projectFilter,
    projectWorkItems,
    selectedCollaborationProjection,
    selectedExecution,
    selectedRuntimeWorkItem,
    selectedTeam,
    selectedWorkItem,
    teamInstances,
    teams,
    view,
  } = runtime;

  const filteredInstances = teamInstances.filter(
    (instance) => instanceFilter === "all" || instance.id === instanceFilter,
  );
  const quickAddInstance = filteredInstances.find(
    (instance) =>
      projectFilter !== "all"
      && projectFilter !== "none"
      && instance.projectId === projectFilter,
  ) ?? filteredInstances[0] ?? null;

  const handleQuickAdd = async (text: string): Promise<void> => {
    let targetInstance = quickAddInstance;
    const requestedProjectId = projectFilter === "all" || projectFilter === "none"
      ? null
      : projectFilter;
    if (targetInstance === null) {
      targetInstance = await agentClient.createTeamInstance({
        ...(requestedProjectId === null ? {} : { projectId: requestedProjectId }),
        scope: requestedProjectId === null ? "global" : "project",
        teamId: selectedTeam.id,
      });
      void runtime.loadTeamInstances();
    }
    const resolvedProjectId = targetInstance.scope === "project"
      ? targetInstance.projectId
      : requestedProjectId;
    await actions.createWorkItem({
      acceptanceCriteria: [],
      priority: "normal",
      projectId: resolvedProjectId,
      requirement: text,
      teamInstanceId: targetInstance.id,
      title: workItemTitleFromRequirement(text),
    });
  };

  const drawerDeleteTarget = drawerDeleteTargetId === null
    ? null
    : projectWorkItems.find((candidate) => candidate.id === drawerDeleteTargetId) ?? null;

  return (
    <section className="team-workspace" aria-labelledby="team-workspace-heading">
      <header className="team-workspace__toolbar team-command-panel flex min-w-0 flex-wrap items-center gap-2 px-3 py-2">
        <div className="flex min-w-0 items-center gap-2">
          <PanelsTopLeft aria-hidden="true" className="shrink-0 text-[var(--app-accent)]" size={16} />
          <h1
            id="team-workspace-heading"
            className="m-0 whitespace-nowrap text-[length:var(--app-font-size-subtitle)] font-semibold text-[var(--app-foreground)]"
          >
            任务看板
          </h1>
          <span className="rounded-[var(--app-radius-small)] bg-[var(--app-panel-subtle)] px-1.5 py-0.5 text-[length:var(--app-font-size-caption)] tabular-nums text-[var(--app-muted-foreground)]">
            {projectWorkItems.length}
          </span>
        </div>

        <div className="flex flex-wrap items-center gap-1.5">
          {teams.length > 1 ? (
            <Select
              value={selectedTeam.id}
              onValueChange={(id) => {
                runtime.setSelectedTeamId(id);
                runtime.setInstanceFilter("all");
              }}
            >
              <SelectTrigger aria-label="选择要查看的团队" className="h-[30px] w-[132px] text-[length:var(--app-font-size-control)]">
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                {teams.map((team) => (
                  <SelectItem key={team.id} value={team.id}>{team.name}</SelectItem>
                ))}
              </SelectContent>
            </Select>
          ) : null}

          <Select value={projectFilter} onValueChange={runtime.setProjectFilter}>
            <SelectTrigger
              aria-label="按项目筛选"
              className="h-[30px] w-[140px] bg-[var(--app-panel)] text-[length:var(--app-font-size-control)]"
            >
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              <SelectItem value="all">全部项目</SelectItem>
              <SelectItem value="none">独立工作区</SelectItem>
              {projects.map((project) => (
                <SelectItem key={project.id} value={project.id}>{project.name}</SelectItem>
              ))}
            </SelectContent>
          </Select>

          {teamInstances.length > 1 ? (
            <Select value={instanceFilter} onValueChange={runtime.setInstanceFilter}>
              <SelectTrigger
                aria-label="按团队实例筛选"
                className="h-[30px] w-[150px] text-[length:var(--app-font-size-control)]"
              >
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value="all">全部实例</SelectItem>
                {teamInstances.map((instance) => (
                  <SelectItem key={instance.id} value={instance.id}>
                    {instance.name}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          ) : null}
        </div>

        <div className="ml-auto flex min-w-0 flex-wrap items-center gap-1.5">
          <label className="flex h-[30px] w-[190px] max-w-full items-center gap-1.5 rounded-[var(--app-radius)] border border-[var(--app-border)] bg-[var(--app-panel-subtle)] px-2 focus-within:border-[var(--app-focus-ring)]">
            <Search aria-hidden="true" className="shrink-0 text-[var(--app-muted-foreground)]" size={13} />
            <input
              aria-label="搜索看板任务"
              className="min-w-0 flex-1 bg-transparent text-[length:var(--app-font-size-control)] text-[var(--app-foreground)] outline-none placeholder:text-[var(--app-muted-foreground)]"
              placeholder="搜索任务…"
              value={query}
              onChange={(event) => setQuery(event.currentTarget.value)}
            />
          </label>

          <Select value={priority} onValueChange={(value) => setPriority(value as BoardPriorityFilter)}>
            <SelectTrigger aria-label="按优先级过滤看板任务" className="h-[30px] w-[104px] bg-[var(--app-panel)] text-[length:var(--app-font-size-control)]">
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              <SelectItem value="all">全部优先级</SelectItem>
              <SelectItem value="high">P1 · 高</SelectItem>
              <SelectItem value="normal">P2 · 普通</SelectItem>
              <SelectItem value="low">P3 · 低</SelectItem>
            </SelectContent>
          </Select>

          <TeamWorkItemSortButton
            ariaLabel="排序看板任务"
            value={sort}
            onChange={setSort}
          />

          <div className="team-view-switcher" role="tablist" aria-label="看板视图模式">
            <button
              aria-selected={view === "board"}
              role="tab"
              type="button"
              onClick={() => runtime.setView("board")}
            >
              <LayoutDashboard aria-hidden="true" size={12} />看板
            </button>
            <button
              aria-selected={view === "list"}
              role="tab"
              type="button"
              onClick={() => runtime.setView("list")}
            >
              <List aria-hidden="true" size={12} />列表
            </button>
          </div>

          <NewTeamWorkItemDialog
            defaultProjectId={
              projectFilter === "all" || projectFilter === "none" ? null : projectFilter
            }
            isSubmitting={actions.isSubmitting}
            projects={projects}
            teamInstances={filteredInstances}
            onSubmit={actions.createWorkItem}
          />
        </div>
      </header>

      {error === null ? null : (
        <div className="team-runtime-error" role="alert">{error}</div>
      )}

      <EditTeamWorkItemDialog
        isSubmitting={actions.isManagingWorkItem}
        item={editingBoardWorkItem}
        onClose={() => runtime.setEditingBoardWorkItemId(null)}
        onSubmit={actions.updateBoardWorkItem}
      />

      <DeleteTeamWorkItemDialog
        isDeleting={actions.isManagingWorkItem}
        target={drawerDeleteTarget}
        onCancel={() => setDrawerDeleteTargetId(null)}
        onConfirm={() => {
          if (drawerDeleteTarget === null) return;
          void actions.deleteBoardWorkItem(drawerDeleteTarget.id).then(() => {
            setDrawerDeleteTargetId(null);
          });
        }}
      />

      <div className="flex min-h-0 flex-1 gap-2 overflow-hidden @max-[900px]:flex-col">
        <div className="min-h-0 min-w-0 flex-1">
          <TeamWorkItemBoard
            items={projectWorkItems}
            priority={priority}
            publishingWorkItemId={actions.publishingWorkItemId}
            query={query}
            quickAddDisabled={actions.isSubmitting}
            selectedId={selectedWorkItem?.id ?? null}
            showToolbar={false}
            sort={sort}
            viewMode={view}
            onDelete={actions.deleteBoardWorkItem}
            onEdit={runtime.setEditingBoardWorkItemId}
            onOpen={(workItemId) => runtime.setSelectedWorkItemId(workItemId)}
            onPublish={(workItemId) => void actions.publishWorkItem(workItemId)}
            onQuickAdd={handleQuickAdd}
          />
        </div>

        {selectedWorkItem !== null && selectedRuntimeWorkItem !== null ? (
          <TeamWorkItemDrawer
            key={selectedRuntimeWorkItem.id}
            activities={conversationActivities}
            execution={selectedExecution}
            isPublishing={actions.publishingWorkItemId === selectedRuntimeWorkItem.id}
            item={selectedRuntimeWorkItem}
            projectName={
              selectedRuntimeWorkItem.projectId === null
                ? "独立工作区"
                : projects.find((project) => project.id === selectedRuntimeWorkItem.projectId)?.name ?? "未知项目"
            }
            projection={selectedCollaborationProjection}
            prototype={selectedWorkItem}
            onAccept={actions.acceptWorkItem}
            onClose={() => runtime.setSelectedWorkItemId("")}
            onDelete={() => setDrawerDeleteTargetId(selectedRuntimeWorkItem.id)}
            onEdit={() => runtime.setEditingBoardWorkItemId(selectedRuntimeWorkItem.id)}
            onOpenConversation={onOpenConversation}
            onPublish={() => void actions.publishWorkItem(selectedRuntimeWorkItem.id)}
            onRequestRework={actions.requestRework}
            {...(onNavigateToConversation === undefined ? {} : { onNavigateToConversation })}
          />
        ) : null}
      </div>
    </section>
  );
}
