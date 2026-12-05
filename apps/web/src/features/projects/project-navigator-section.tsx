import { CollapsibleSection, Spinner } from "@agent/ui";
import { Clock3, Folders, Pin, Plus, SquarePen, UsersRound } from "lucide-react";
import type { MouseEvent, ReactElement } from "react";
import type { AgentTeam, ProjectSummary, TeamInstanceScope } from "@agent/protocol";
import type { AgentClient } from "../../runtime/index.js";
import type {
  ProjectSession,
  TeamInstanceNavigatorGroup,
} from "./project-session-model.js";
import { NavigatorEmpty } from "./navigator-empty.js";
import { NavigatorGroupHeader } from "./navigator-group-header.js";
import type {
  NavigatorContextMenu,
  NavigatorMenuTarget,
  NavigatorSortOption,
  ProjectNavigatorLocateRequest,
} from "./navigator-types.js";
import {
  ProjectNavigatorConversationRow,
  ProjectNavigatorTeamRow,
} from "./project-navigator-conversation-row.js";
import { ProjectNavigatorProjectItem } from "./project-navigator-project-item.js";
import type { ProjectNavigatorDndController } from "./use-project-navigator-dnd.js";

const EMPTY_PROJECT_SESSIONS: readonly ProjectSession[] = [];
const EMPTY_TEAM_GROUPS: readonly TeamInstanceNavigatorGroup[] = [];

type ConversationRowSharedProps = {
  agentClient?: AgentClient | undefined;
  activeSessionId: string | null;
  activeSideSessionId?: string | null | undefined;
  contextMenu: NavigatorContextMenu | null;
  dnd: ProjectNavigatorDndController;
  expandedSessionIds: ReadonlySet<string>;
  locateRequest: ProjectNavigatorLocateRequest | null;
  normalizedQuery: string;
  sideConversationsByParent: ReadonlyMap<string, readonly ProjectSession[]>;
  onKeepSession?: ((sessionId: string) => void) | undefined;
  onOpenContextMenu: (event: MouseEvent, target: NavigatorMenuTarget) => void;
  onSelectSession: (sessionId: string) => void;
  onSelectSideSession?: ((session: ProjectSession) => void) | undefined;
  onSetSessionArchived: (sessionId: string, archived: boolean) => Promise<boolean>;
  onSetSessionPinned: (sessionId: string, pinned: boolean) => Promise<boolean>;
  onToggleSessionExpansion: (sessionId: string) => void;
};

export function ProjectNavigatorPinnedSection({
  expanded,
  hasProjects,
  sessions,
  onToggleGroup,
  ...rowProps
}: ConversationRowSharedProps & {
  expanded: boolean;
  hasProjects: boolean;
  sessions: readonly ProjectSession[];
  onToggleGroup: () => void;
}): ReactElement | null {
  if (sessions.length === 0) return null;
  const groupIds = sessions.map((candidate) => candidate.id);

  return (
    <section
      className={`project-navigator__pinned${
        hasProjects ? " project-navigator__pinned--separated" : ""
      }`}
      aria-label="置顶对话"
    >
      <NavigatorGroupHeader
        expanded={expanded}
        icon={<Pin aria-hidden="true" size={15} />}
        label="置顶"
        onToggle={onToggleGroup}
      />
      <CollapsibleSection open={expanded}>
        <div className="project-navigator__sessions">
          {sessions.map((session) => (
            <ProjectNavigatorConversationRow
              {...rowProps}
              key={session.id}
              groupIds={groupIds}
              groupKey="session:pinned"
              requireMultipleForDrag
              session={session}
              sideSessions={rowProps.sideConversationsByParent.get(session.id)}
            />
          ))}
        </div>
      </CollapsibleSection>
    </section>
  );
}

export function ProjectNavigatorProjectsSection({
  allProjects,
  canAddProjects,
  conversationTeamGroupsBySourceId,
  expanded,
  expandedTeamIds,
  hasOtherVisibleItems,
  isAddingProject,
  isCreatingSession,
  isProjectExpanded,
  projectSessionLimits,
  projectTeamGroupsByProjectId,
  sessionsByProjectId,
  sortOption,
  visibleProjects,
  onAddProject,
  onCreateProjectSession,
  onCreateTeam,
  onOpenProjectActionsMenu,
  onOpenTeamMember,
  onSetTeamInstanceArchived,
  onShowMoreProjectSessions,
  onToggleGroup,
  onToggleProjectExpansion,
  onToggleTeamExpansion,
  ...rowProps
}: ConversationRowSharedProps & {
  allProjects: readonly ProjectSummary[];
  canAddProjects: boolean;
  conversationTeamGroupsBySourceId: ReadonlyMap<string, readonly TeamInstanceNavigatorGroup[]>;
  expanded: boolean;
  expandedTeamIds: ReadonlySet<string>;
  hasOtherVisibleItems: boolean;
  isAddingProject: boolean;
  isCreatingSession: boolean;
  isProjectExpanded: (projectId: string) => boolean;
  projectSessionLimits: Record<string, number>;
  projectTeamGroupsByProjectId: ReadonlyMap<string, readonly TeamInstanceNavigatorGroup[]>;
  sessionsByProjectId: ReadonlyMap<string, readonly ProjectSession[]>;
  sortOption: NavigatorSortOption;
  visibleProjects: readonly ProjectSummary[];
  onAddProject: () => void;
  onCreateProjectSession: (projectId: string) => void;
  onCreateTeam: (
    scope: TeamInstanceScope,
    projectId: string | null,
    sourceConversationId: string | null,
  ) => void;
  onOpenProjectActionsMenu: (
    event: MouseEvent<HTMLButtonElement>,
    project: ProjectSummary,
  ) => void;
  onOpenTeamMember: (
    teamInstanceId: string,
    agentId: string,
    session: ProjectSession | null,
  ) => void;
  onSetTeamInstanceArchived: (
    teamInstanceId: string,
    archived: boolean,
  ) => Promise<boolean>;
  onShowMoreProjectSessions: (projectId: string, limit: number) => void;
  onToggleGroup: () => void;
  onToggleProjectExpansion: (projectId: string, isExpanded: boolean) => void;
  onToggleTeamExpansion: (instanceId: string) => void;
}): ReactElement | null {
  if (allProjects.length === 0) {
    if (hasOtherVisibleItems) return null;
    return canAddProjects ? (
      <NavigatorEmpty
        actionLabel="添加项目"
        label="添加项目，或使用上方按钮开启临时对话。"
        onAction={onAddProject}
      />
    ) : (
      <NavigatorEmpty label="使用上方按钮开启临时对话。" />
    );
  }

  if (visibleProjects.length === 0) {
    if (hasOtherVisibleItems) return null;
    return <NavigatorEmpty label="没有匹配的项目、团队或对话。" />;
  }

  return (
    <section className="project-navigator__project-group" aria-label="项目">
      <NavigatorGroupHeader
        action={{
          disabled: !canAddProjects || isAddingProject,
          icon: isAddingProject ? (
            <Spinner aria-hidden="true" size={15} />
          ) : (
            <Plus aria-hidden="true" size={15} />
          ),
          label: isAddingProject ? "正在打开项目" : "打开或添加项目",
          onClick: onAddProject,
        }}
        expanded={expanded}
        icon={<Folders aria-hidden="true" size={15} />}
        label="项目"
        onToggle={onToggleGroup}
      />
      <CollapsibleSection open={expanded}>
        <ul className="project-navigator__projects" aria-label="项目列表">
          {visibleProjects.map((project) => (
            <ProjectNavigatorProjectItem
              {...rowProps}
              key={project.id}
              allProjects={allProjects}
              conversationTeamGroupsBySourceId={conversationTeamGroupsBySourceId}
              expandedTeamIds={expandedTeamIds}
              isCreatingSession={isCreatingSession}
              isExpanded={isProjectExpanded(project.id)}
              project={project}
              projectGroupIds={visibleProjects
                .filter((candidate) => candidate.isPinned === project.isPinned)
                .map((candidate) => candidate.id)}
              projectSessions={sessionsByProjectId.get(project.id) ?? EMPTY_PROJECT_SESSIONS}
              projectTeamGroups={project.showTeamsInNavigator === true
                ? (projectTeamGroupsByProjectId.get(project.id) ?? EMPTY_TEAM_GROUPS)
                : EMPTY_TEAM_GROUPS}
              sessionLimit={projectSessionLimits[project.id] ?? 5}
              sortOption={sortOption}
              onCreateProjectSession={onCreateProjectSession}
              onCreateTeam={onCreateTeam}
              onOpenProjectActionsMenu={onOpenProjectActionsMenu}
              onOpenTeamMember={onOpenTeamMember}
              onSetTeamInstanceArchived={onSetTeamInstanceArchived}
              onShowMoreProjectSessions={onShowMoreProjectSessions}
              onToggleProjectExpansion={onToggleProjectExpansion}
              onToggleTeamExpansion={onToggleTeamExpansion}
            />
          ))}
        </ul>
      </CollapsibleSection>
    </section>
  );
}

export function ProjectNavigatorTeamsSection({
  activeSessionId,
  agentClient,
  dnd,
  expanded,
  expandedTeamIds,
  normalizedQuery,
  projectNamesById,
  teams,
  visibleTeamGroups,
  onCreateTeam,
  onOpenContextMenu,
  onOpenTeamMember,
  onSetTeamInstanceArchived,
  onToggleGroup,
  onToggleTeamExpansion,
}: {
  activeSessionId: string | null;
  agentClient?: AgentClient | undefined;
  dnd: ProjectNavigatorDndController;
  expanded: boolean;
  expandedTeamIds: ReadonlySet<string>;
  normalizedQuery: string;
  projectNamesById: ReadonlyMap<string, string>;
  teams: readonly AgentTeam[];
  visibleTeamGroups: readonly TeamInstanceNavigatorGroup[];
  onCreateTeam: () => void;
  onOpenContextMenu: (event: MouseEvent, target: NavigatorMenuTarget) => void;
  onOpenTeamMember: (
    teamInstanceId: string,
    agentId: string,
    session: ProjectSession | null,
  ) => void;
  onSetTeamInstanceArchived: (
    teamInstanceId: string,
    archived: boolean,
  ) => Promise<boolean>;
  onToggleGroup: () => void;
  onToggleTeamExpansion: (instanceId: string) => void;
}): ReactElement | null {
  if (visibleTeamGroups.length === 0 && normalizedQuery.length > 0) return null;
  const teamIds = visibleTeamGroups.map((candidate) => candidate.instance.id);

  return (
    <section className="project-navigator__team-group" aria-label="团队">
      <NavigatorGroupHeader
        action={{
          disabled: teams.length === 0,
          icon: <Plus aria-hidden="true" size={15} />,
          label: teams.length === 0 ? "请先在设置中配置团队模板" : "创建团队",
          onClick: onCreateTeam,
        }}
        expanded={expanded}
        icon={<UsersRound aria-hidden="true" size={15} />}
        label="团队"
        onToggle={onToggleGroup}
      />
      <CollapsibleSection open={expanded}>
        <div className="project-navigator__sessions" aria-label="团队列表">
          {visibleTeamGroups.length === 0 ? (
            <p className="project-navigator__team-empty">尚未创建团队</p>
          ) : (
            visibleTeamGroups.map((group) => (
              <ProjectNavigatorTeamRow
                key={group.instance.id}
                activeSessionId={activeSessionId}
                agentClient={agentClient}
                dnd={dnd}
                expandedTeamIds={expandedTeamIds}
                group={group}
                groupIds={teamIds}
                normalizedQuery={normalizedQuery}
                projectName={
                  group.instance.projectId === null
                    ? null
                    : projectNamesById.get(group.instance.projectId) ?? null
                }
                onOpenContextMenu={onOpenContextMenu}
                onOpenTeamMember={onOpenTeamMember}
                onSetTeamInstanceArchived={onSetTeamInstanceArchived}
                onToggleTeamExpansion={onToggleTeamExpansion}
              />
            ))
          )}
        </div>
      </CollapsibleSection>
    </section>
  );
}

export function ProjectNavigatorTemporarySection({
  expanded,
  hasSeparatedHeader,
  isCreatingSession,
  sessions,
  onCreateTemporarySession,
  onToggleGroup,
  ...rowProps
}: ConversationRowSharedProps & {
  expanded: boolean;
  hasSeparatedHeader: boolean;
  isCreatingSession: boolean;
  sessions: readonly ProjectSession[];
  onCreateTemporarySession: () => void;
  onToggleGroup: () => void;
}): ReactElement | null {
  if (sessions.length === 0 && rowProps.normalizedQuery.length > 0) return null;
  const groupIds = sessions.map((candidate) => candidate.id);

  return (
    <section
      className={`project-navigator__temporary${
        hasSeparatedHeader ? " project-navigator__temporary--separated" : ""
      }`}
      aria-label="临时对话"
      {...rowProps.dnd.getTemporaryDropProps()}
    >
      <NavigatorGroupHeader
        action={{
          disabled: isCreatingSession,
          icon: <SquarePen aria-hidden="true" size={15} />,
          label: isCreatingSession ? "正在创建临时对话" : "新建临时对话",
          onClick: onCreateTemporarySession,
        }}
        expanded={expanded}
        icon={<Clock3 aria-hidden="true" size={15} />}
        label="临时"
        onToggle={onToggleGroup}
      />
      <CollapsibleSection open={expanded && sessions.length > 0}>
        <div className="project-navigator__sessions">
          {sessions.map((session) => (
            <ProjectNavigatorConversationRow
              {...rowProps}
              key={session.id}
              groupIds={groupIds}
              groupKey="session:temporary"
              session={session}
              sideSessions={rowProps.sideConversationsByParent.get(session.id)}
            />
          ))}
        </div>
      </CollapsibleSection>
    </section>
  );
}
