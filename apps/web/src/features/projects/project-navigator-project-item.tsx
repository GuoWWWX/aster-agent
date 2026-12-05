import { CollapsibleSection, IconButton } from "@agent/ui";
import {
  ChevronDown,
  ChevronRight,
  Folder,
  FolderOpen,
  MoreHorizontal,
  SquarePen,
} from "lucide-react";
import type { CSSProperties, MouseEvent, ReactElement } from "react";
import type { ProjectSummary, TeamInstanceScope } from "@agent/protocol";
import type { AgentClient } from "../../runtime/index.js";
import { projectAccent } from "../../components/layout/project-accent.js";
import {
  isProjectSessionRunning as isSessionRunning,
  type ProjectSession,
  type TeamInstanceNavigatorGroup,
} from "./project-session-model.js";
import {
  sessionTreeMatchesQuery,
  sortNavigatorItems,
} from "./navigator-model.js";
import { hasUnreadSessionResult } from "./navigator-session-status.js";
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
import type { ProjectNavigatorDndController } from "./use-project-navigator-dnd.js";

const EMPTY_TEAM_GROUPS: readonly TeamInstanceNavigatorGroup[] = [];

/** Renders a single project tree row along with its expanded project teams and conversations. */
export function ProjectNavigatorProjectItem({
  activeSessionId,
  activeSideSessionId = null,
  agentClient,
  allProjects,
  contextMenu,
  conversationTeamGroupsBySourceId,
  dnd,
  expandedSessionIds,
  expandedTeamIds,
  isCreatingSession,
  isExpanded,
  locateRequest,
  normalizedQuery,
  project,
  projectGroupIds,
  projectSessions,
  projectTeamGroups,
  sessionLimit,
  sideConversationsByParent,
  sortOption,
  onCreateProjectSession,
  onCreateTeam,
  onKeepSession,
  onOpenContextMenu,
  onOpenProjectActionsMenu,
  onOpenTeamMember,
  onSelectSession,
  onSelectSideSession,
  onSetSessionArchived,
  onSetSessionPinned,
  onSetTeamInstanceArchived,
  onShowMoreProjectSessions,
  onToggleProjectExpansion,
  onToggleSessionExpansion,
  onToggleTeamExpansion,
}: {
  activeSessionId: string | null;
  activeSideSessionId?: string | null | undefined;
  agentClient?: AgentClient | undefined;
  allProjects: readonly ProjectSummary[];
  contextMenu: NavigatorContextMenu | null;
  conversationTeamGroupsBySourceId: ReadonlyMap<string, readonly TeamInstanceNavigatorGroup[]>;
  dnd: ProjectNavigatorDndController;
  expandedSessionIds: ReadonlySet<string>;
  expandedTeamIds: ReadonlySet<string>;
  isCreatingSession: boolean;
  isExpanded: boolean;
  locateRequest: ProjectNavigatorLocateRequest | null;
  normalizedQuery: string;
  project: ProjectSummary;
  projectGroupIds: readonly string[];
  projectSessions: readonly ProjectSession[];
  projectTeamGroups: readonly TeamInstanceNavigatorGroup[];
  sessionLimit: number;
  sideConversationsByParent: ReadonlyMap<string, readonly ProjectSession[]>;
  sortOption: NavigatorSortOption;
  onCreateProjectSession: (projectId: string) => void;
  onCreateTeam: (
    scope: TeamInstanceScope,
    projectId: string | null,
    sourceConversationId: string | null,
  ) => void;
  onKeepSession?: ((sessionId: string) => void) | undefined;
  onOpenContextMenu: (event: MouseEvent, target: NavigatorMenuTarget) => void;
  onOpenProjectActionsMenu: (
    event: MouseEvent<HTMLButtonElement>,
    project: ProjectSummary,
  ) => void;
  onOpenTeamMember: (
    teamInstanceId: string,
    agentId: string,
    session: ProjectSession | null,
  ) => void;
  onSelectSession: (sessionId: string) => void;
  onSelectSideSession?: ((session: ProjectSession) => void) | undefined;
  onSetSessionArchived: (sessionId: string, archived: boolean) => Promise<boolean>;
  onSetSessionPinned: (sessionId: string, pinned: boolean) => Promise<boolean>;
  onSetTeamInstanceArchived: (
    teamInstanceId: string,
    archived: boolean,
  ) => Promise<boolean>;
  onShowMoreProjectSessions: (projectId: string, limit: number) => void;
  onToggleProjectExpansion: (projectId: string, isExpanded: boolean) => void;
  onToggleSessionExpansion: (sessionId: string) => void;
  onToggleTeamExpansion: (instanceId: string) => void;
}): ReactElement {
  const sortedProjectSessions = sortNavigatorItems(
    projectSessions,
    sortOption,
    (session) => session.title,
  );
  const matchingSessions =
    normalizedQuery.length === 0
      ? sortedProjectSessions
      : sortedProjectSessions.filter((session) =>
          sessionTreeMatchesQuery(
            session,
            normalizedQuery,
            sideConversationsByParent.get(session.id),
          ),
        );
  const visibleSessions = normalizedQuery.length > 0
    ? matchingSessions
    : matchingSessions.filter(
        (session, index) => {
          const childSides = sideConversationsByParent.get(session.id) ?? [];
          const hasVisibleChildSide = childSides.some((child) =>
            isSessionRunning(child)
            || hasUnreadSessionResult(child)
            || child.id === activeSideSessionId
            || (locateRequest?.kind === "session" && locateRequest.id === child.id),
          );
          return index < sessionLimit
            || isSessionRunning(session)
            || hasUnreadSessionResult(session)
            || session.id === activeSessionId
            || hasVisibleChildSide
            || (locateRequest?.kind === "session" && locateRequest.id === session.id);
        },
      );
  const hiddenSessionCount = matchingSessions.length - visibleSessions.length;
  const folderAccent = projectAccent(project, allProjects);
  const matchingIds = matchingSessions.map((candidate) => candidate.id);

  return (
    <li className="project-navigator__project" data-pinned={project.isPinned === true}>
      <div
        className="project-navigator__project-row"
        {...dnd.getProjectRowDragProps(project, projectGroupIds)}
      >
        <button
          aria-expanded={isExpanded}
          aria-label={isExpanded ? `收起 ${project.name}` : `展开 ${project.name}`}
          className="project-navigator__project-toggle"
          title={isExpanded ? "收起会话" : "展开会话"}
          type="button"
          onClick={() => onToggleProjectExpansion(project.id, isExpanded)}
        >
          <ChevronRight aria-hidden="true" size={14} />
        </button>
        <button
          className="project-navigator__project-button"
          data-located={
            locateRequest?.kind === "project" && locateRequest.id === project.id
          }
          data-navigator-key={`project:${project.id}`}
          title={project.rootPath}
          type="button"
          onClick={() => onToggleProjectExpansion(project.id, isExpanded)}
          onContextMenu={(event) =>
            onOpenContextMenu(event, { kind: "project", project })
          }
        >
          <span
            className="project-navigator__folder-icon"
            aria-hidden="true"
            style={{
              "--project-folder-accent-start": folderAccent?.[0],
              "--project-folder-accent-end": folderAccent?.[1],
            } as CSSProperties}
          >
            {isExpanded ? <FolderOpen size={16} /> : <Folder size={16} />}
          </span>
          <span>{project.name}</span>
        </button>
        <div className="project-navigator__project-actions">
          <button
            aria-label={`在 ${project.name} 中新建对话`}
            disabled={isCreatingSession}
            title="新建对话"
            type="button"
            onClick={() => onCreateProjectSession(project.id)}
          >
            <SquarePen aria-hidden="true" size={15} />
          </button>
          <IconButton
            label={`更多 ${project.name}`}
            onClick={(event) => onOpenProjectActionsMenu(event, project)}
          >
            <MoreHorizontal aria-hidden="true" size={15} />
          </IconButton>
        </div>
      </div>

      <CollapsibleSection open={isExpanded}>
        <div className="project-navigator__sessions">
          {projectTeamGroups.map((group) => (
            <ProjectNavigatorTeamRow
              key={group.instance.id}
              activeSessionId={activeSessionId}
              agentClient={agentClient}
              expandedTeamIds={expandedTeamIds}
              group={group}
              normalizedQuery={normalizedQuery}
              onOpenContextMenu={onOpenContextMenu}
              onOpenTeamMember={onOpenTeamMember}
              onSetTeamInstanceArchived={onSetTeamInstanceArchived}
              onToggleTeamExpansion={onToggleTeamExpansion}
            />
          ))}
          {visibleSessions.length === 0
            && projectTeamGroups.length === 0
            && normalizedQuery.length === 0 ? (
            <button
              className="project-navigator__start-session"
              disabled={isCreatingSession}
              type="button"
              onClick={() => onCreateProjectSession(project.id)}
            >
              <SquarePen aria-hidden="true" size={14} />
              <span>开始新会话</span>
            </button>
          ) : (
            visibleSessions.map((session) => (
              <ProjectNavigatorConversationRow
                key={session.id}
                activeSessionId={activeSessionId}
                activeSideSessionId={activeSideSessionId}
                agentClient={agentClient}
                contextMenu={contextMenu}
                dnd={dnd}
                expandedSessionIds={expandedSessionIds}
                expandedTeamIds={expandedTeamIds}
                groupIds={matchingIds}
                groupKey={`session:project:${project.id}`}
                locateRequest={locateRequest}
                normalizedQuery={normalizedQuery}
                session={session}
                sideSessions={sideConversationsByParent.get(session.id)}
                teamGroups={conversationTeamGroupsBySourceId.get(session.id) ?? EMPTY_TEAM_GROUPS}
                onCreateTeam={() =>
                  onCreateTeam("conversation", project.id, session.id)
                }
                onKeepSession={onKeepSession}
                onOpenContextMenu={onOpenContextMenu}
                onOpenTeamMember={onOpenTeamMember}
                onSelectSession={onSelectSession}
                onSelectSideSession={onSelectSideSession}
                onSetSessionArchived={onSetSessionArchived}
                onSetSessionPinned={onSetSessionPinned}
                onSetTeamInstanceArchived={onSetTeamInstanceArchived}
                onToggleSessionExpansion={onToggleSessionExpansion}
                onToggleTeamExpansion={onToggleTeamExpansion}
              />
            ))
          )}
          {hiddenSessionCount > 0 ? (
            <button
              type="button"
              className="project-navigator__start-session"
              onClick={() =>
                onShowMoreProjectSessions(project.id, sessionLimit * 2)
              }
            >
              <ChevronDown aria-hidden="true" size={14} />
              <span>显示更多（还有 {hiddenSessionCount} 条）</span>
            </button>
          ) : null}
        </div>
      </CollapsibleSection>
    </li>
  );
}
