import { useMemo, useState, type ReactElement } from "react";
import type {
  AgentProfile,
  AgentTeam,
  CreateTeamInstanceInput,
  TeamInstanceView,
  TeamWorkItemView,
} from "@agent/protocol";
import type { AgentClient } from "../../runtime/index.js";
import { WorkbenchPanel } from "../../components/layout/panel.js";
import { useErrorMessageToast } from "../../shared/ui/use-error-message-toast.js";
import { isRootUserConversation } from "./conversation-mode.js";
import {
  getTeamInstanceNavigatorGroups,
  groupSideConversationsByParent,
  type ProjectSession,
  type TeamInstanceNavigatorGroup,
} from "./project-session-model.js";
import type { ProjectTreeController } from "./use-project-tree.js";
import { useNavigatorExpansion } from "./use-navigator-expansion.js";
import { useProjectNavigatorDnd } from "./use-project-navigator-dnd.js";
import { useProjectNavigatorActions } from "./use-project-navigator-actions.js";
import { NavigatorEmpty } from "./navigator-empty.js";
import {
  filterVisiblePinnedSessions,
  filterVisibleProjects,
  filterVisibleTeamGroups,
  filterVisibleTemporarySessions,
  teamGroupMatchesQuery,
} from "./navigator-model.js";
import type {
  NavigatorSortOption,
  ProjectNavigatorLocateRequest,
} from "./navigator-types.js";
import { ProjectNavigatorDialogs } from "./project-navigator-dialogs.js";
import {
  ProjectNavigatorPinnedSection,
  ProjectNavigatorProjectsSection,
  ProjectNavigatorTeamsSection,
  ProjectNavigatorTemporarySection,
} from "./project-navigator-section.js";
import { ProjectNavigatorToolbar } from "./project-navigator-toolbar.js";
import "./project-navigator.css";

export type { ProjectNavigatorLocateRequest } from "./navigator-types.js";

type ProjectNavigatorProps = {
  agentClient?: AgentClient | undefined;
  onOpenGlobalSearch?: () => void;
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
  teamWorkItems: TeamWorkItemView[];
  tree: ProjectTreeController;
  onClearOperationError: () => void;
  onCopyText: (text: string) => Promise<void>;
  onOpenProjectDirectory?: (projectId: string) => Promise<void>;
  onCreateProjectSession: (projectId: string) => void;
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
    isTemporaryGroupExpanded,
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
  const normalizedQuery = query.trim().toLocaleLowerCase();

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
  const visibleTemporarySessions = useMemo(
    () => filterVisibleTemporarySessions(sessions, normalizedQuery, sortOption, sideConversationsByParent),
    [normalizedQuery, sessions, sideConversationsByParent, sortOption],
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
  const hasTemporaryGroup = visibleTemporarySessions.length > 0;
  const allNavigatorGroupsCollapsed =
    (!hasProjectsGroup || !isProjectsGroupExpanded)
    && (!hasTeamsGroup || !isTeamsGroupExpanded)
    && (!hasPinnedGroup || !isPinnedGroupExpanded)
    && (!hasTemporaryGroup || !isTemporaryGroupExpanded);
  const hasExpandableNavigatorGroups =
    hasProjectsGroup || hasTeamsGroup || hasPinnedGroup || hasTemporaryGroup;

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
    onKeepSession,
    onOpenContextMenu: actions.openContextMenu,
    onSelectSession,
    onSelectSideSession,
    onSetSessionArchived,
    onSetSessionPinned,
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
        onAddProject={() => void tree.addProject()}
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
                || visibleTemporarySessions.length > 0
              }
              isAddingProject={tree.isAddingProject}
              isCreatingSession={isCreatingSession}
              isProjectExpanded={isProjectExpanded}
              projectSessionLimits={projectSessionLimits}
              projectTeamGroupsByProjectId={projectTeamGroupsByProjectId}
              sessionsByProjectId={sessionsByProjectId}
              sortOption={sortOption}
              visibleProjects={visibleProjects}
              onAddProject={() => void tree.addProject()}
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
            <ProjectNavigatorTemporarySection
              {...sharedRowProps}
              expanded={isTemporaryGroupExpanded}
              hasSeparatedHeader={
                visibleProjects.length > 0 || visibleTeamGroups.length > 0
              }
              isCreatingSession={isCreatingSession}
              sessions={visibleTemporarySessions}
              onCreateTemporarySession={onCreateTemporarySession}
              onToggleGroup={() => toggleGroup("temporary")}
            />
          </>
        )}
      </div>

      <ProjectNavigatorDialogs
        actions={actions}
        canOpenDirectory={onOpenProjectDirectory !== undefined}
        projects={tree.projects}
        teams={teams}
      />
    </WorkbenchPanel>
  );
}
