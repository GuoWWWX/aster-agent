import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@agent/ui";
import {
  GitBranch,
  LayoutDashboard,
  MessageSquareText,
  Radio,
} from "lucide-react";
import type { ReactElement } from "react";
import type { ProjectSummary } from "@agent/protocol";
import type { AgentClient } from "../../runtime/agent-client.js";
import type { ProjectSession } from "../projects/project-session-model.js";
import { CollaborationGraph } from "./collaboration/collaboration-graph.js";
import { TeamOperations } from "./team-operations-panel.js";
import { TeamTaskTimeline } from "./team-task-timeline.js";
import { TeamWorkItemBoard } from "./team-work-item-board.js";
import { WorkItemInbox } from "./team-work-item-inbox.js";
import { WorkItemLifecyclePanel } from "./team-work-item-lifecycle-panel.js";
import {
  EmptyTeamWorkspace,
  ExecutionProgressPanel,
  TeamWorkItemStatusPanel,
} from "./team-work-item-panels.js";
import {
  EditTeamWorkItemDialog,
  NewTeamWorkItemDialog,
} from "./team-workspace-dialogs.js";
import { toProjectSession } from "./team-workspace-model.js";
import { useTeamWorkspaceActions } from "./use-team-workspace-actions.js";
import { useTeamWorkspaceRuntime } from "./use-team-workspace-runtime.js";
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
    setView: runtime.setView,
  });

  if (runtime.selectedTeam === undefined) return <EmptyTeamWorkspace />;

  const {
    acceptanceCount,
    completedCount,
    conversationActivities,
    draft,
    editingBoardWorkItem,
    editingItemId,
    error,
    filter,
    filteredWorkItems,
    instanceFilter,
    isSelectedWorkItemLifecycle,
    processingCount,
    projectFilter,
    projectWorkItems,
    queuedCount,
    runtimeItems,
    selectedCollaborationProjection,
    selectedExecution,
    selectedRuntimeWorkItem,
    selectedTeam,
    selectedWorkItem,
    teamInstances,
    teams,
    view,
  } = runtime;

  return (
    <section className="team-workspace" aria-labelledby="team-workspace-heading">
      <header className="team-command-header">
        <div>
          <h1 id="team-workspace-heading">{selectedTeam.name}</h1>
          <p className="team-command-header__description">
            持续接收项目任务，由管理 Agent 规划路径、调度成员并汇总交付。
          </p>
        </div>
        <div className="team-command-header__controls">
          <span className="team-live-badge" data-active={selectedTeam.enabled}>
            <Radio aria-hidden="true" size={12} />
            {selectedTeam.enabled ? "自动分发中" : "团队已停用"}
          </span>
          <Select
            value={selectedTeam.id}
            onValueChange={(id) => {
              runtime.setSelectedTeamId(id);
              runtime.setInstanceFilter("all");
            }}
          >
            <SelectTrigger aria-label="选择要查看的团队" className="team-runtime-select">
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              {teams.map((team) => (
                <SelectItem key={team.id} value={team.id}>{team.name}</SelectItem>
              ))}
            </SelectContent>
          </Select>
        </div>
      </header>

      <div className="team-workspace__toolbar team-command-panel team-command-panel__heading">
        <div className="team-view-switcher" role="tablist" aria-label="团队页面模式">
          <button
            aria-selected={view === "board"}
            role="tab"
            type="button"
            onClick={() => runtime.setView("board")}
          >
            <LayoutDashboard aria-hidden="true" size={12} />需求看板
          </button>
          <button
            aria-selected={view === "runtime"}
            role="tab"
            type="button"
            onClick={() => runtime.setView("runtime")}
          >
            <Radio aria-hidden="true" size={12} />任务与验收
          </button>
          <button
            aria-selected={view === "planning"}
            role="tab"
            type="button"
            onClick={() => runtime.setView("planning")}
          >
            <GitBranch aria-hidden="true" size={12} />执行规划
          </button>
          <button
            aria-selected={view === "context"}
            role="tab"
            type="button"
            onClick={() => runtime.setView("context")}
          >
            <MessageSquareText aria-hidden="true" size={12} />团队上下文
          </button>
        </div>
        <div className="ml-auto flex shrink-0 items-center gap-[5px]">
          <Select value={instanceFilter} onValueChange={runtime.setInstanceFilter}>
            <SelectTrigger
              aria-label="按团队实例筛选"
              className="h-[30px] w-[170px] text-[length:var(--app-font-size-control)]"
            >
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              <SelectItem value="all">全部团队实例</SelectItem>
              {teamInstances.map((instance) => (
                <SelectItem key={instance.id} value={instance.id}>
                  {instance.name} · {instance.projectId === null
                    ? "独立团队"
                    : projects.find((project) => project.id === instance.projectId)?.name ?? "项目"}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
          <Select value={projectFilter} onValueChange={runtime.setProjectFilter}>
            <SelectTrigger
              aria-label="按项目筛选"
              className="h-[30px] w-[150px] bg-[var(--app-panel)] text-[length:var(--app-font-size-control)]"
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
          <NewTeamWorkItemDialog
            defaultProjectId={
              projectFilter === "all" || projectFilter === "none" ? null : projectFilter
            }
            isSubmitting={actions.isSubmitting}
            projects={projects}
            teamInstances={teamInstances.filter(
              (instance) => instanceFilter === "all" || instance.id === instanceFilter,
            )}
            onSubmit={actions.createWorkItem}
          />
        </div>
      </div>

      {error === null ? null : (
        <div className="team-runtime-error" role="alert">{error}</div>
      )}

      <EditTeamWorkItemDialog
        isSubmitting={actions.isManagingWorkItem}
        item={editingBoardWorkItem}
        onClose={() => runtime.setEditingBoardWorkItemId(null)}
        onSubmit={actions.updateBoardWorkItem}
      />

      {view === "context" ? (
        <TeamTaskTimeline
          key={`${selectedTeam.id}:${instanceFilter}:${projectFilter}`}
          agentClient={agentClient}
          items={runtimeItems.filter(
            (item) =>
              (instanceFilter === "all" || item.teamInstanceId === instanceFilter)
              && (projectFilter === "all" || (item.projectId ?? "none") === projectFilter),
          )}
          onOpenTask={(id) => {
            runtime.setSelectedWorkItemId(id);
            runtime.setView("runtime");
          }}
          onOpenMember={(workItemId, conversationId) => {
            void agentClient.getTeamWorkItemExecution(workItemId).then((result) => {
              const member = result.agents.find(
                (agent) => agent.conversation.id === conversationId,
              );
              if (member !== undefined) onOpenConversation(toProjectSession(member.conversation));
            }).catch((reason) =>
              runtime.setError(reason instanceof Error ? reason.message : "成员对话打开失败。"),
            );
          }}
        />
      ) : view === "board" ? (
        <div className="team-command-layout team-command-layout--board">
          <TeamWorkItemBoard
            items={projectWorkItems}
            onDelete={actions.deleteBoardWorkItem}
            onEdit={runtime.setEditingBoardWorkItemId}
            onOpen={(workItemId) => {
              runtime.setSelectedWorkItemId(workItemId);
              runtime.setFilter("all");
              runtime.setView("runtime");
            }}
          />
        </div>
      ) : view === "planning" ? (
        <div className="team-command-layout team-command-layout--designer">
          {selectedCollaborationProjection === null ? (
            <div className="team-command-panel team-runtime-empty">
              选择任务后查看真实协作计划与通信
            </div>
          ) : (
            <CollaborationGraph
              projection={selectedCollaborationProjection}
              title={selectedWorkItem?.title ?? "Agent 协作计划与实时通信"}
              variant="full"
              onOpenConversation={(conversationId) => {
                const conversation = selectedExecution?.agents.find(
                  (participant) => participant.conversation.id === conversationId,
                )?.conversation;
                if (conversation !== undefined) {
                  onOpenConversation(
                    toProjectSession(conversation),
                    selectedRuntimeWorkItem?.sourceConversationId ?? undefined,
                  );
                }
              }}
              {...(onNavigateToConversation === undefined
                ? {}
                : { onNavigateToConversation })}
            />
          )}
        </div>
      ) : (
        <div className="team-command-layout team-command-layout--execution @min-[721px]:@max-[1080px]:content-start @min-[721px]:@max-[1080px]:grid-rows-[minmax(100%,auto)_auto]">
          <WorkItemInbox
            allowQueuedEditing
            acceptanceCount={acceptanceCount}
            completedCount={completedCount}
            draft={draft}
            editingItemId={editingItemId}
            filter={filter}
            items={filteredWorkItems}
            processingCount={processingCount}
            queuedCount={queuedCount}
            selectedId={selectedWorkItem?.id ?? null}
            onCancelEdit={() => {
              runtime.setEditingItemId(null);
              runtime.setDraft("");
            }}
            onDraftChange={runtime.setDraft}
            onEdit={(workItemId) => {
              const item = runtimeItems.find((candidate) => candidate.id === workItemId);
              if (item === undefined || item.status !== "queued") return;
              runtime.setSelectedWorkItemId(item.id);
              runtime.setEditingItemId(item.id);
              runtime.setDraft(item.requirement);
            }}
            onFilterChange={runtime.setFilter}
            onSelect={runtime.setSelectedWorkItemId}
            onSaveEdit={() => void actions.submitWorkItem()}
          />
          {selectedWorkItem === null ? (
            <main className="team-command-panel team-runtime-empty">未选择任务</main>
          ) : selectedRuntimeWorkItem === null ? (
            <main className="team-command-panel team-runtime-empty">无法加载真实执行状态</main>
          ) : (
            <div
              aria-label="任务详情"
              className="relative grid min-h-0 min-w-0 grid-rows-[145px_minmax(220px,280px)_minmax(320px,1fr)] gap-[5px] overflow-hidden @max-[720px]:min-h-full"
              data-team-runtime-layout="details"
            >
              <TeamWorkItemStatusPanel
                execution={selectedExecution}
                isPublishing={actions.publishingWorkItemId === selectedRuntimeWorkItem.id}
                item={selectedRuntimeWorkItem}
                onPublish={() => void actions.publishWorkItem()}
                projectName={
                  projects.find((project) => project.id === selectedRuntimeWorkItem.projectId)
                    ?.name ?? "未知项目"
                }
                projection={selectedCollaborationProjection}
                onOpenConversation={onOpenConversation}
                {...(onNavigateToConversation === undefined
                  ? {}
                  : { onNavigateToConversation })}
              />
              <div className="grid min-h-0" data-team-runtime-card="progress">
                {isSelectedWorkItemLifecycle ? (
                  <WorkItemLifecyclePanel
                    key={`${selectedWorkItem.id}-${selectedWorkItem.status}-${selectedWorkItem.acceptanceRound}`}
                    item={selectedWorkItem}
                    onApprove={(_action, acceptedCriteria) =>
                      void actions.acceptWorkItem(acceptedCriteria)
                    }
                    onClaim={() => void runtime.loadWorkItems()}
                    onFinishFinalization={() => void runtime.loadWorkItems()}
                    onRequestRework={(request) => void actions.requestRework(request)}
                  />
                ) : (
                  <ExecutionProgressPanel
                    execution={selectedExecution}
                    item={selectedRuntimeWorkItem}
                  />
                )}
              </div>
            </div>
          )}
          <TeamOperations
            activities={conversationActivities}
            execution={selectedExecution}
            item={selectedWorkItem}
            onOpenConversation={(conversation, timelineItemId) =>
              onOpenConversation(
                toProjectSession(conversation),
                selectedRuntimeWorkItem?.sourceConversationId ?? undefined,
                timelineItemId,
              )
            }
          />
        </div>
      )}
    </section>
  );
}
