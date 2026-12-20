import { CollapsibleSection, IconButton, TooltipAnchor } from "@agent/ui";
import {
  ChevronDown,
  ChevronRight,
  MoreHorizontal,
  SquarePen,
} from "lucide-react";
import { memo, useEffect, useLayoutEffect, useMemo, useRef, useState, type CSSProperties, type MouseEvent, type ReactElement } from "react";
import type { ProjectSummary, TeamInstanceScope } from "@agent/protocol";
import type { AgentClient } from "@agent/client";
import { useChatCallback } from "../../chat/session/use-chat-callback.js";
import { projectAccent } from "../../../components/layout/project-accent.js";
import { ProjectAccentMark } from "../../../components/layout/project-accent-mark.js";
import { useProjectAccentStore } from "../../../components/layout/project-accent-store.js";
import { FolderIcon } from "../../../shared/ui/folder-icon.js";
import {
  isProjectSessionRunning as isSessionRunning,
  type ProjectSession,
  type TeamInstanceNavigatorGroup,
} from "../sessions/project-session-model.js";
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
  rowSelection,
} from "./project-navigator-conversation-row.js";
import type { ProjectNavigatorDndController } from "./use-project-navigator-dnd.js";

const EMPTY_TEAM_GROUPS: readonly TeamInstanceNavigatorGroup[] = [];
const EMPTY_PROJECT_SESSIONS: readonly ProjectSession[] = [];
const EMPTY_SESSION_IDS: readonly string[] = [];
const COLLAPSED_PROJECT_WARM_MS = 1200;

/** Renders a single project tree row along with its expanded project teams and conversations. */
export const ProjectNavigatorProjectItem = memo(function ProjectNavigatorProjectItem({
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
  onToggleProjectExpansion: (projectId: string, isExpanded?: boolean) => void;
  onToggleSessionExpansion: (sessionId: string) => void;
  onToggleTeamExpansion: (instanceId: string) => void;
}): ReactElement {
  const canAnimateCollapse = typeof Element !== "undefined"
    && typeof Element.prototype.getAnimations === "function";
  const [keepContent, setKeepContent] = useState(isExpanded);
  if (isExpanded && !keepContent) {
    setKeepContent(true);
  } else if (!isExpanded && keepContent && !canAnimateCollapse) {
    setKeepContent(false);
  }

  useEffect(() => {
    if (isExpanded || !keepContent || !canAnimateCollapse) {
      return undefined;
    }
    const timer = window.setTimeout(() => {
      setKeepContent(false);
    }, COLLAPSED_PROJECT_WARM_MS);
    return () => {
      window.clearTimeout(timer);
    };
  }, [canAnimateCollapse, isExpanded, keepContent]);

  const createTeam = useChatCallback((sessionId: string) =>
    onCreateTeam("conversation", project.id, sessionId));
  const openTeamMember = useChatCallback(onOpenTeamMember);
  const setTeamArchived = useChatCallback(onSetTeamInstanceArchived);

  const { matchingIds, matchingSessions } = useMemo(() => {
    if (!keepContent) {
      return { matchingIds: EMPTY_SESSION_IDS, matchingSessions: EMPTY_PROJECT_SESSIONS };
    }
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
    return { matchingSessions, matchingIds: matchingSessions.map((candidate) => candidate.id) };
  }, [keepContent, normalizedQuery, projectSessions, sideConversationsByParent, sortOption]);
  const visibleSessions = useMemo(() => {
    return normalizedQuery.length > 0
      ? matchingSessions
      : matchingSessions.filter((session, index) => {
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
        });
  }, [activeSessionId, activeSideSessionId, locateRequest, matchingSessions, normalizedQuery,
    sessionLimit, sideConversationsByParent]);
  const hiddenSessionCount = matchingSessions.length - visibleSessions.length;
  const customAccentColor = useProjectAccentStore((state) => state.overrides[project.id]);
  const located = locateRequest?.kind === "project" && locateRequest.id === project.id;
  const handlers = useRef({ onToggleProjectExpansion, onOpenContextMenu, onOpenProjectActionsMenu, onCreateProjectSession });
  useLayoutEffect(() => {
    handlers.current = { onToggleProjectExpansion, onOpenContextMenu, onOpenProjectActionsMenu, onCreateProjectSession };
  });
  const projectHeader = useMemo(() => {
    const folderAccent = projectAccent(project, allProjects, customAccentColor);
    return <>
      <TooltipAnchor content={isExpanded ? "收起会话" : "展开会话"} delay={260}>
        <button
          aria-expanded={isExpanded}
          aria-label={isExpanded ? `收起 ${project.name}` : `展开 ${project.name}`}
          className="project-navigator__project-toggle"
          type="button"
          onClick={() => handlers.current.onToggleProjectExpansion(project.id)}
        >
          <ChevronRight aria-hidden="true" size={14} />
        </button>
      </TooltipAnchor>
      <TooltipAnchor content={project.rootPath} delay={320} interactive side="bottom">
        <button
          className="project-navigator__project-button"
          data-located={located}
          data-navigator-key={`project:${project.id}`}
          type="button"
          onClick={() => handlers.current.onToggleProjectExpansion(project.id)}
          onContextMenu={(event) =>
            handlers.current.onOpenContextMenu(event, { kind: "project", project })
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
            <FolderIcon name={project.name} open={isExpanded} size={16} />
            {folderAccent === null ? null : (
              <span className="project-navigator__folder-badge">
                <ProjectAccentMark end={folderAccent[1]} size={8} start={folderAccent[0]} />
              </span>
            )}
          </span>
          <span>{project.name}</span>
        </button>
      </TooltipAnchor>
      <div className="project-navigator__project-actions">
        <TooltipAnchor content="新建对话" delay={260} disabled={isCreatingSession}>
          <button
            aria-label={`在 ${project.name} 中新建对话`}
            disabled={isCreatingSession}
            type="button"
            onClick={() => handlers.current.onCreateProjectSession(project.id)}
          >
            <SquarePen aria-hidden="true" size={15} />
          </button>
        </TooltipAnchor>
        <IconButton
          label={`更多 ${project.name}`}
          onClick={(event) => handlers.current.onOpenProjectActionsMenu(event, project)}
        >
          <MoreHorizontal aria-hidden="true" size={15} />
        </IconButton>
      </div>
    </>;
  }, [allProjects, customAccentColor, isCreatingSession, isExpanded, located, project]);

  return (
    <li className="project-navigator__project" data-pinned={project.isPinned === true}>
      <div
        className="project-navigator__project-row"
        {...dnd.getProjectRowDragProps(project, projectGroupIds)}
      >
        {projectHeader}
      </div>

      <CollapsibleSection open={isExpanded}>
        {keepContent ? (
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
              visibleSessions.map((session) => {
                const children = sideConversationsByParent.get(session.id);
                const teams = conversationTeamGroupsBySourceId.get(session.id) ?? EMPTY_TEAM_GROUPS;
                return <ProjectNavigatorConversationRow
                  key={session.id}
                  activeSessionId={rowSelection(activeSessionId, session, children, teams)}
                  activeSideSessionId={rowSelection(activeSideSessionId, session, children)}
                  agentClient={agentClient}
                  contextMenu={contextMenu}
                  getSessionDragProps={dnd.getSessionDragProps}
                  expandedSessionIds={expandedSessionIds}
                  expandedTeamIds={expandedTeamIds}
                  groupIds={matchingIds}
                  groupKey={`session:project:${project.id}`}
                  locateRequest={locateRequest}
                  normalizedQuery={normalizedQuery}
                  session={session}
                  sideSessions={children}
                  teamGroups={teams}
                  onCreateTeam={createTeam}
                  onKeepSession={onKeepSession}
                  onOpenContextMenu={onOpenContextMenu}
                  onOpenTeamMember={openTeamMember}
                  onSelectSession={onSelectSession}
                  onSelectSideSession={onSelectSideSession}
                  onSetSessionArchived={onSetSessionArchived}
                  onSetSessionPinned={onSetSessionPinned}
                  onSetTeamInstanceArchived={setTeamArchived}
                  onToggleSessionExpansion={onToggleSessionExpansion}
                  onToggleTeamExpansion={onToggleTeamExpansion}
                />;
              })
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
        ) : null}
      </CollapsibleSection>
    </li>
  );
});
