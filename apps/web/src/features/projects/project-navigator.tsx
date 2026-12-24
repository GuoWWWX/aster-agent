import { SlidingActiveIndicator } from "@agent/ui";
import { useMemo, useRef, useState, type ReactElement } from "react";
import type {
  AgentProfile,
  AgentTeam,
  ConversationSummary,
  CreateTeamInstanceInput,
  TeamInstanceView,
  TeamNavigationWorkItem,
} from "@agent/protocol";
import { getUserErrorMessage, type AgentClient } from "@agent/client";
import { useChatCallback } from "../chat/session/use-chat-callback.js";
import { WorkbenchPanel } from "../../components/layout/panel.js";
import { useErrorMessageToast } from "../../shared/ui/use-error-message-toast.js";
import { isRootUserConversation } from "./sessions/conversation-mode.js";
import {
  getTeamInstanceNavigatorGroups,
  groupSideConversationsByParent,
  type ProjectSession,
  type TeamInstanceNavigatorGroup,
} from "./sessions/project-session-model.js";
import type { ProjectTreeController } from "./tree/use-project-tree.js";
import { useNavigatorExpansion } from "./navigator/use-navigator-expansion.js";
import { useProjectNavigatorDnd } from "./navigator/use-project-navigator-dnd.js";
import { useProjectNavigatorActions } from "./navigator/use-project-navigator-actions.js";
import { NavigatorEmpty } from "./navigator/navigator-empty.js";
import {
  filterVisibleAllConversations,
  filterVisiblePinnedSessions,
  filterVisibleProjects,
  filterVisibleTeamGroups,
  teamGroupMatchesQuery,
} from "./navigator/navigator-model.js";
import type {
  NavigatorSortOption,
  ProjectNavigatorLocateRequest,
} from "./navigator/navigator-types.js";
import { ProjectNavigatorAllConversationsSection } from "./navigator/project-navigator-all-conversations.js";
import { ProjectEditorDialog, type ProjectEditorDialogState } from "./navigator/project-editor-dialog.js";
import { ProjectNavigatorDialogs } from "./navigator/project-navigator-dialogs.js";
import {
  ProjectNavigatorPinnedSection,
  ProjectNavigatorProjectsSection,
  ProjectNavigatorTeamsSection,
} from "./navigator/project-navigator-section.js";
import { ProjectNavigatorToolbar } from "./navigator/project-navigator-toolbar.js";
import { ProjectNavigatorCompanionsSection } from "../companions/project-navigator-companions-section.js";
import { useCompanionsStore } from "../companions/use-companions-store.js";
import "./project-navigator.css";

export type { ProjectNavigatorLocateRequest } from "./navigator/navigator-types.js";

type ProjectNavigatorProps = {
  agentClient?: AgentClient | undefined;
  onOpenGlobalSearch?: () => void;
  canSplitDown?: boolean;
  canSplitRight?: boolean;
  onOpenSessionInSplit?: (sessionId: string, direction: "right" | "bottom") => void;
  activeSessionId: string | null;
  activeSideSessionId?: string | null;
  agents: AgentProfile[];
  isCreatingSession: boolean;
  isLoadingSessions: boolean;
  locateRequest: ProjectNavigatorLocateRequest | null;
  operationError: string | null;
  sessions: ProjectSession[];
  teamInstances: TeamInstanceView[];
  teams: AgentTeam[];
  teamWorkItems: TeamNavigationWorkItem[];
  tree: ProjectTreeController;
  onClearOperationError: () => void;
  onCopyText: (text: string) => Promise<void>;
  onOpenProjectDirectory?: (projectId: string) => Promise<void>;
  onCreateProjectSession: (projectId: string) => void;
  onCreateSideSession?: ((parentSessionId: string) => Promise<void> | void) | undefined;
  onCreateTemporarySession: () => void;
  onDeleteSession: (sessionId: string) => Promise<boolean>;
  onCreateTeamInstance: (input: CreateTeamInstanceInput) => Promise<boolean>;
  onDeleteTeamInstance: (teamInstanceId: string) => Promise<boolean>;
  onOpenTeamMember: (
    teamInstanceId: string,
    agentId: string,
    session: ProjectSession | null,
  ) => void;
  onRenameTeamInstance: (
    teamInstanceId: string,
    name: string,
    projectId?: string | null,
  ) => Promise<boolean>;
  onRemoveProject: (projectId: string) => Promise<boolean>;
  onRenameProject: (projectId: string, name: string) => Promise<boolean>;
  onRenameSession: (sessionId: string, title: string) => Promise<boolean>;
  onReorderSessions: (sessionIds: string[]) => Promise<boolean>;
  onSetSessionProject: (sessionId: string, projectId: string | null) => Promise<boolean>;
  onReorderTeamInstances: (teamInstanceIds: string[]) => Promise<boolean>;
  onSelectSession: (sessionId: string) => void;
  onUpsertSession?: ((conversation: ConversationSummary) => void) | undefined;
  onSelectSideSession?: (session: ProjectSession) => void;
  onKeepSession?: (sessionId: string) => void;
  onSetSessionArchived: (sessionId: string, archived: boolean) => Promise<boolean>;
  onSetSessionPinned: (sessionId: string, pinned: boolean) => Promise<boolean>;
  onSetTeamInstanceArchived: (
    teamInstanceId: string,
    archived: boolean,
  ) => Promise<boolean>;
};

export function ProjectNavigator({
  agentClient,
  onOpenGlobalSearch,
  canSplitDown,
  canSplitRight,
  onOpenSessionInSplit,
  activeSessionId,
  activeSideSessionId = null,
  agents,
  isCreatingSession,
  isLoadingSessions,
  locateRequest,
  operationError,
  sessions,
  teamInstances,
  teams,
  teamWorkItems,
  tree,
  onClearOperationError,
  onCopyText,
  onOpenProjectDirectory,
  onCreateProjectSession,
  onCreateSideSession,
  onCreateTeamInstance,
  onCreateTemporarySession,
  onDeleteTeamInstance,
  onDeleteSession,
  onOpenTeamMember,
  onRemoveProject,
  onRenameProject,
  onRenameSession,
  onRenameTeamInstance,
  onReorderSessions,
  onSetSessionProject,
  onReorderTeamInstances,
  onSelectSession,
  onUpsertSession,
  onSelectSideSession,
  onKeepSession,
  onSetSessionArchived,
  onSetSessionPinned,
  onSetTeamInstanceArchived,
}: ProjectNavigatorProps): ReactElement {
  const activeProjectId = tree.activeProject?.id ?? null;
  const {
    bodyRef,
    projectSessionLimits,
    expandedSessionIds,
    expandedTeamIds,
    isProjectsGroupExpanded,
    isTeamsGroupExpanded,
    isPinnedGroupExpanded,
    isAllConversationsGroupExpanded,
    isProjectExpanded,
    toggleProjectExpansion,
    toggleSessionExpansion,
    toggleTeamExpansion,
    toggleGroup,
    setAllExpanded,
    revealProject,
    showMoreProjectSessions,
  } = useNavigatorExpansion({ activeProjectId, isLoadingSessions, locateRequest, sessions });
  const [query, setQuery] = useState("");
  const [sortOption, setSortOption] = useState<NavigatorSortOption>("custom");
  const [projectEditor, setProjectEditor] = useState<ProjectEditorDialogState | null>(null);
  const normalizedQuery = query.trim().toLocaleLowerCase();
  const bodyContentRef = useRef<HTMLDivElement>(null);

  const openCreateProjectDialog = (): void => {
    tree.clearOperationError();
    setProjectEditor({ kind: "create" });
  };

  const handleMoveSessionToProject = useChatCallback(
    (session: ProjectSession, projectId: string | null): void => {
      if (session.projectId === projectId) return;
      void onSetSessionProject(session.id, projectId).then((moved) => {
        if (moved) revealProject(projectId);
      });
    },
  );

  const dnd = useProjectNavigatorDnd({
    normalizedQuery,
    sortOption,
    sessions,
    onReorderProjects: (projectIds) => tree.reorderProjects(projectIds),
    onReorderSessions,
    onReorderTeamInstances,
    onSetSessionProject,
    onSessionMoved: revealProject,
  });

  const actions = useProjectNavigatorActions({
    sessions,
    teams,
    onCopyText,
    onCreateTeamInstance,
    onDeleteSession,
    onDeleteTeamInstance,
    onOpenProjectDirectory,
    onRemoveProject,
    onRenameProject,
    onRenameSession,
    onRenameTeamInstance,
    onSetProjectPinned: (projectId, pinned) => tree.setProjectPinned(projectId, pinned),
    onSetProjectTeamsInNavigator: (projectId, showTeamsInNavigator) =>
      tree.setProjectTeamsInNavigator(projectId, showTeamsInNavigator),
    onSetSessionArchived,
    onSetSessionPinned,
    onSetTeamInstanceArchived,
  });

  const projectNamesById = useMemo(
    () => new Map(tree.projects.map((project) => [project.id, project.name])),
    [tree.projects],
  );
  const sideConversationsByParent = useMemo(
    () => groupSideConversationsByParent(sessions),
    [sessions],
  );
  const teamInstanceGroups = useMemo(
    () => getTeamInstanceNavigatorGroups(
      teamInstances,
      teams,
      sessions,
      agents,
      teamWorkItems,
    ),
    [agents, sessions, teamInstances, teamWorkItems, teams],
  );
  const sessionsByProjectId = useMemo(() => {
    const grouped = new Map<string, ProjectSession[]>();
    for (const session of sessions) {
      if (
        session.isArchived
        || session.isPinned
        || session.projectId === null
        || !isRootUserConversation(session)
      ) {
        continue;
      }
      const list = grouped.get(session.projectId);
      if (list === undefined) grouped.set(session.projectId, [session]);
      else list.push(session);
    }
    return grouped;
  }, [sessions]);
  const { conversationTeamGroupsBySourceId, projectTeamGroupsByProjectId } = useMemo(() => {
    const byProject = new Map<string, TeamInstanceNavigatorGroup[]>();
    const byConversation = new Map<string, TeamInstanceNavigatorGroup[]>();
    for (const group of teamInstanceGroups) {
      if (!teamGroupMatchesQuery(group, normalizedQuery)) continue;
      if (group.instance.scope === "project" && group.instance.projectId !== null) {
        const list = byProject.get(group.instance.projectId);
        if (list === undefined) byProject.set(group.instance.projectId, [group]);
        else list.push(group);
      } else if (
        group.instance.scope === "conversation"
        && group.instance.sourceConversationId !== null
      ) {
        const list = byConversation.get(group.instance.sourceConversationId);
        if (list === undefined) byConversation.set(group.instance.sourceConversationId, [group]);
        else list.push(group);
      }
    }
    return {
      conversationTeamGroupsBySourceId: byConversation,
      projectTeamGroupsByProjectId: byProject,
    };
  }, [normalizedQuery, teamInstanceGroups]);
  const visiblePinnedSessions = useMemo(
    () => filterVisiblePinnedSessions(sessions, normalizedQuery, sortOption, sideConversationsByParent),
    [normalizedQuery, sessions, sideConversationsByParent, sortOption],
  );
  const companions = useCompanionsStore((state) => state.companions);
  const companionConversationIds = useMemo(
    () => new Set(companions.map((c) => c.conversationId).filter((id): id is string => id !== null)),
    [companions],
  );
  const sessionsById = useMemo(
    () => new Map(sessions.map((session) => [session.id, session])),
    [sessions],
  );
  const visibleAllConversations = useMemo(
    () => filterVisibleAllConversations(sessions, normalizedQuery, sideConversationsByParent)
      .filter((session) => !companionConversationIds.has(session.id)),
    [companionConversationIds, normalizedQuery, sessions, sideConversationsByParent],
  );
  const visibleProjects = useMemo(
    () => filterVisibleProjects(
      tree.projects,
      sessions,
      teamInstanceGroups,
      normalizedQuery,
      sortOption,
      sideConversationsByParent,
    ),
    [normalizedQuery, sessions, sideConversationsByParent, sortOption, teamInstanceGroups, tree.projects],
  );
  const visibleTeamGroups = useMemo(
    () => filterVisibleTeamGroups(
      teamInstanceGroups,
      projectNamesById,
      normalizedQuery,
      sortOption,
    ),
    [normalizedQuery, projectNamesById, sortOption, teamInstanceGroups],
  );

  const hasPinnedGroup = visiblePinnedSessions.length > 0;
  const hasProjectsGroup = visibleProjects.length > 0;
  const hasTeamsGroup = visibleTeamGroups.length > 0 || normalizedQuery.length === 0;
  const hasAllConversationsGroup = visibleAllConversations.length > 0;
  const allNavigatorGroupsCollapsed =
    (!hasProjectsGroup || !isProjectsGroupExpanded)
    && (!hasTeamsGroup || !isTeamsGroupExpanded)
    && (!hasPinnedGroup || !isPinnedGroupExpanded)
    && (!hasAllConversationsGroup || !isAllConversationsGroupExpanded);
  const hasExpandableNavigatorGroups =
    hasProjectsGroup || hasTeamsGroup || hasPinnedGroup || hasAllConversationsGroup;

  const primaryVisibleSessionIds = useMemo(() => {
    const ids = new Set<string>();
    if (isPinnedGroupExpanded) {
      for (const session of visiblePinnedSessions) ids.add(session.id);
    }
    if (isProjectsGroupExpanded) {
      for (const project of visibleProjects) {
        if (!isProjectExpanded(project.id)) continue;
        const list = sessionsByProjectId.get(project.id) ?? [];
        for (const session of list) {
          if (!session.isPinned) ids.add(session.id);
        }
      }
    }
    return ids;
  }, [
    isPinnedGroupExpanded,
    isProjectExpanded,
    isProjectsGroupExpanded,
    sessionsByProjectId,
    visiblePinnedSessions,
    visibleProjects,
  ]);

  const sharedRowProps = {
    agentClient,
    activeSessionId,
    activeSideSessionId,
    contextMenu: actions.contextMenu,
    dnd,
    expandedSessionIds,
    locateRequest,
    normalizedQuery,
    sideConversationsByParent,
    onKeepSession: useChatCallback(onKeepSession),
    onOpenContextMenu: useChatCallback(actions.openContextMenu),
    onSelectSession: useChatCallback(onSelectSession),
    onSelectSideSession: useChatCallback(onSelectSideSession),
    onSetSessionArchived: useChatCallback(onSetSessionArchived),
    onSetSessionPinned: useChatCallback(onSetSessionPinned),
    onToggleSessionExpansion: toggleSessionExpansion,
  };

  const navigatorError = actions.menuError ?? tree.operationError ?? operationError;
  useErrorMessageToast(
    navigatorError,
    () => {
      tree.clearOperationError();
      actions.clearMenuError();
      onClearOperationError();
    },
    "navigator",
  );

  const projectLayoutSignature = visibleProjects
    .map(
      (project) =>
        `${project.id}:${isProjectExpanded(project.id) ? "1" : "0"}:${projectSessionLimits[project.id] ?? 0}`,
    )
    .join(",");
  const expandedSessionIdsKey = [...expandedSessionIds].sort().join(",");
  const expandedTeamIdsKey = [...expandedTeamIds].sort().join(",");

  return (
    <WorkbenchPanel
      className="project-navigator"
      aria-labelledby="project-navigator-heading"
    >
      <ProjectNavigatorToolbar
        allNavigatorGroupsCollapsed={allNavigatorGroupsCollapsed}
        canAddProjects={tree.canAddProjects}
        canSort={tree.projects.length > 0 || sessions.length > 0}
        hasExpandableNavigatorGroups={hasExpandableNavigatorGroups}
        isAddingProject={tree.isAddingProject}
        isCreatingSession={isCreatingSession}
        query={query}
        sortOption={sortOption}
        onAddProject={openCreateProjectDialog}
        onCreateSession={() => {
          if (activeProjectId === null) onCreateTemporarySession();
          else onCreateProjectSession(activeProjectId);
        }}
        onOpenGlobalSearch={onOpenGlobalSearch}
        onQueryChange={setQuery}
        onSortChange={setSortOption}
        onToggleExpandAll={() => {
          setAllExpanded(
            allNavigatorGroupsCollapsed,
            tree.projects.map((project) => project.id),
            teamInstanceGroups,
          );
        }}
      />

      <div className="project-navigator__body" ref={bodyRef}>
        {tree.isLoadingProjects || isLoadingSessions ? (
          <NavigatorEmpty label="正在读取项目…" loading />
        ) : (
          <>
            <SlidingActiveIndicator
              activeKey={activeSessionId}
              className="project-navigator__active-indicator"
              containerRef={bodyRef}
              contentRef={bodyContentRef}
              layoutKey={`${normalizedQuery}:${sortOption}:${companions.length}:${sessions.length}:${visibleProjects.length}:${visibleAllConversations.length}:${isPinnedGroupExpanded}:${isProjectsGroupExpanded}:${isTeamsGroupExpanded}:${isAllConversationsGroupExpanded}:${projectLayoutSignature}:${expandedSessionIdsKey}:${expandedTeamIdsKey}:${primaryVisibleSessionIds.size}`}
              targetSelector='.project-navigator__session:not([data-side-conversation="true"]):not([data-duplicate-active="true"])[data-active="true"], .project-navigator__session[data-side-conversation="true"][data-main-active="true"], .project-navigator__team-member[data-active="true"]'
            />
            <div className="project-navigator__body-content" ref={bodyContentRef}>
              <ProjectNavigatorCompanionsSection
                activeSessionId={activeSessionId}
                agentClient={agentClient}
                normalizedQuery={normalizedQuery}
                projects={tree.projects}
                sessionsById={sessionsById}
                onSelectSession={onSelectSession}
                onUpsertSession={onUpsertSession}
              />
              <ProjectNavigatorPinnedSection
                {...sharedRowProps}
                expanded={isPinnedGroupExpanded}
                hasProjects={visibleProjects.length > 0}
                sessions={visiblePinnedSessions}
                onToggleGroup={() => toggleGroup("pinned")}
              />
              <ProjectNavigatorProjectsSection
                {...sharedRowProps}
                allProjects={tree.projects}
                canAddProjects={tree.canAddProjects}
                conversationTeamGroupsBySourceId={conversationTeamGroupsBySourceId}
                expanded={isProjectsGroupExpanded}
                expandedTeamIds={expandedTeamIds}
                hasOtherVisibleItems={
                  visiblePinnedSessions.length > 0
                  || visibleTeamGroups.length > 0
                  || visibleAllConversations.length > 0
                }
                isAddingProject={tree.isAddingProject}
                isCreatingSession={isCreatingSession}
                isProjectExpanded={isProjectExpanded}
                projectSessionLimits={projectSessionLimits}
                projectTeamGroupsByProjectId={projectTeamGroupsByProjectId}
                sessionsByProjectId={sessionsByProjectId}
                sortOption={sortOption}
                visibleProjects={visibleProjects}
                onAddProject={openCreateProjectDialog}
                onCreateProjectSession={onCreateProjectSession}
                onCreateTeam={actions.openCreateTeamDialog}
                onOpenProjectActionsMenu={actions.openProjectActionsMenu}
                onOpenTeamMember={onOpenTeamMember}
                onSetTeamInstanceArchived={onSetTeamInstanceArchived}
                onShowMoreProjectSessions={showMoreProjectSessions}
                onToggleGroup={() => toggleGroup("projects")}
                onToggleProjectExpansion={toggleProjectExpansion}
                onToggleTeamExpansion={toggleTeamExpansion}
              />
              <ProjectNavigatorTeamsSection
                activeSessionId={activeSessionId}
                agentClient={agentClient}
                dnd={dnd}
                expanded={isTeamsGroupExpanded}
                expandedTeamIds={expandedTeamIds}
                normalizedQuery={normalizedQuery}
                projectNamesById={projectNamesById}
                teams={teams}
                visibleTeamGroups={visibleTeamGroups}
                onCreateTeam={() => actions.openCreateTeamDialog("global", null, null)}
                onOpenContextMenu={actions.openContextMenu}
                onOpenTeamMember={onOpenTeamMember}
                onSetTeamInstanceArchived={onSetTeamInstanceArchived}
                onToggleGroup={() => toggleGroup("teams")}
                onToggleTeamExpansion={toggleTeamExpansion}
              />
              <ProjectNavigatorAllConversationsSection
                {...sharedRowProps}
                expanded={isAllConversationsGroupExpanded}
                hasSeparatedHeader={
                  visibleProjects.length > 0 || visibleTeamGroups.length > 0
                }
                isCreatingSession={isCreatingSession}
                primaryVisibleSessionIds={primaryVisibleSessionIds}
                scrollContainerRef={bodyRef}
                sessions={visibleAllConversations}
                onCreateTemporarySession={onCreateTemporarySession}
                onToggleGroup={() => toggleGroup("all")}
              />
            </div>
          </>
        )}
      </div>

      <ProjectNavigatorDialogs
        actions={actions}
        canOpenDirectory={onOpenProjectDirectory !== undefined}
        canSplitDown={canSplitDown}
        canSplitRight={canSplitRight}
        isCreatingSession={isCreatingSession}
        onCreateSideSession={onCreateSideSession}
        onEditProject={(project) => {
          tree.clearOperationError();
          setProjectEditor({ kind: "edit", project });
        }}
        onMoveSessionToProject={handleMoveSessionToProject}
        onOpenSessionInSplit={onOpenSessionInSplit}
        projects={tree.projects}
        teams={teams}
      />
      <ProjectEditorDialog
        state={projectEditor}
        onCancel={() => setProjectEditor(null)}
        onPickDirectories={() => tree.pickProjectDirectories()}
        onSubmit={async ({ name, projectId, rootPaths }) => {
          try {
            if (projectId === undefined) {
              await tree.createProject({ ...(name === undefined ? {} : { name }), rootPaths });
            } else {
              await tree.updateProject({ ...(name === undefined ? {} : { name }), projectId, rootPaths });
            }
            setProjectEditor(null);
            return null;
          } catch (error) {
            return getUserErrorMessage(error, projectId === undefined ? "创建项目失败" : "更新项目失败");
          }
        }}
      />
    </WorkbenchPanel>
  );
}
