import { memo, type MouseEvent, type ReactElement } from "react";
import type { TeamInstanceView } from "@agent/protocol";
import type { AgentClient } from "@agent/client";
import type {
  ProjectSession,
  TeamInstanceNavigatorGroup,
} from "../sessions/project-session-model.js";
import type {
  NavigatorContextMenu,
  NavigatorMenuTarget,
  ProjectNavigatorLocateRequest,
} from "./navigator-types.js";
import { SessionTreeItem } from "./navigator-session-tree-item.js";
import { TeamInstanceTreeItem } from "./navigator-team-tree-item.js";
import type { ProjectNavigatorDndController } from "./use-project-navigator-dnd.js";

// A selection outside this branch must not invalidate its buttons or children.
export function rowSelection(
  id: string | null | undefined,
  session: ProjectSession,
  children?: readonly ProjectSession[],
  teams?: readonly TeamInstanceNavigatorGroup[],
): string | null {
  if (id == null) return null;
  return session.id === id || children?.some((child) => child.id === id)
    || teams?.some((team) => team.members.some((member) => member.session?.id === id))
    ? id : null;
}

/** Renders a conversation row with drag-and-drop, menu highlight, and optional conversation teams. */
export const ProjectNavigatorConversationRow = memo(function ProjectNavigatorConversationRow({
  activeSessionId,
  activeSideSessionId = null,
  agentClient,
  contextMenu,
  getSessionDragProps,
  duplicateActive = false,
  expandedSessionIds,
  expandedTeamIds,
  groupIds,
  groupKey,
  locateRequest,
  normalizedQuery,
  requireMultipleForDrag = false,
  session,
  sideSessions,
  teamGroups,
  onCreateTeam,
  onKeepSession,
  onOpenContextMenu,
  onOpenTeamMember,
  onSelectSession,
  onSelectSideSession,
  onSetSessionArchived,
  onSetSessionPinned,
  onSetTeamInstanceArchived,
  onToggleSessionExpansion,
  onToggleTeamExpansion,
}: {
  activeSessionId: string | null;
  activeSideSessionId?: string | null | undefined;
  agentClient?: AgentClient | undefined;
  contextMenu: NavigatorContextMenu | null;
  getSessionDragProps: ProjectNavigatorDndController["getSessionDragProps"];
  duplicateActive?: boolean | undefined;
  expandedSessionIds: ReadonlySet<string>;
  expandedTeamIds?: ReadonlySet<string>;
  groupIds: readonly string[];
  groupKey: string;
  locateRequest: ProjectNavigatorLocateRequest | null;
  normalizedQuery: string;
  requireMultipleForDrag?: boolean;
  session: ProjectSession;
  sideSessions?: readonly ProjectSession[] | undefined;
  teamGroups?: readonly TeamInstanceNavigatorGroup[];
  onCreateTeam?: (sessionId: string) => void;
  onKeepSession?: ((sessionId: string) => void) | undefined;
  onOpenContextMenu: (event: MouseEvent, target: NavigatorMenuTarget) => void;
  onOpenTeamMember?: (
    teamInstanceId: string,
    agentId: string,
    session: ProjectSession | null,
  ) => void;
  onSelectSession: (sessionId: string) => void;
  onSelectSideSession?: ((session: ProjectSession) => void) | undefined;
  onSetSessionArchived: (sessionId: string, archived: boolean) => Promise<boolean>;
  onSetSessionPinned: (sessionId: string, pinned: boolean) => Promise<boolean>;
  onSetTeamInstanceArchived?: (
    teamInstanceId: string,
    archived: boolean,
  ) => Promise<boolean>;
  onToggleSessionExpansion: (sessionId: string) => void;
  onToggleTeamExpansion?: (instanceId: string) => void;
}): ReactElement {
  const dragProps = getSessionDragProps(
    session,
    groupKey,
    groupIds,
    requireMultipleForDrag,
  );
  const contextMenuSessionId = contextMenu?.target.kind === "session"
    ? contextMenu.target.session.id
    : null;

  return (
    <SessionTreeItem
      menuOpen={contextMenuSessionId === session.id}
      active={session.id === activeSessionId}
      activeSessionId={activeSessionId}
      activeSideSessionId={activeSideSessionId}
      agentClient={agentClient}
      contextMenuSessionId={contextMenuSessionId}
      located={locateRequest?.kind === "session" && locateRequest.id === session.id}
      locateRequest={locateRequest}
      normalizedQuery={normalizedQuery}
      draggable={dragProps.draggable}
      dragging={dragProps.dragging}
      dropPosition={dragProps.dropPosition}
      duplicateActive={duplicateActive}
      session={session}
      subagentsExpanded={
        normalizedQuery.length > 0 || expandedSessionIds.has(session.id)
      }
      onArchive={(archived) => void onSetSessionArchived(session.id, archived)}
      onArchiveSideSession={(sideId, archived) => void onSetSessionArchived(sideId, archived)}
      onContextMenu={(event) => onOpenContextMenu(event, { kind: "session", session })}
      onDragEnd={dragProps.onDragEnd}
      onDragOver={dragProps.onDragOver}
      onDragStart={dragProps.onDragStart}
      onDrop={dragProps.onDrop}
      onOpenSideContextMenu={(event, side) => onOpenContextMenu(event, { kind: "session", session: side })}
      onPin={(pinned) => void onSetSessionPinned(session.id, pinned)}
      onSelect={onSelectSession}
      onSelectSideSession={onSelectSideSession}
      onToggleSubagents={() => onToggleSessionExpansion(session.id)}
      {...(sideSessions === undefined ? {} : { sideSessions })}
      {...(onKeepSession === undefined ? {} : { onKeep: onKeepSession })}
      {...(teamGroups === undefined ? {} : { teamGroups })}
      {...(expandedTeamIds === undefined ? {} : { expandedTeamIds })}
      {...(onCreateTeam === undefined ? {} : { onCreateTeam: () => onCreateTeam(session.id) })}
      {...(onOpenTeamMember === undefined ? {} : { onOpenTeamMember })}
      {...(onToggleTeamExpansion === undefined ? {} : { onToggleTeam: onToggleTeamExpansion })}
      {...(onSetTeamInstanceArchived === undefined
        ? {}
        : {
            onArchiveTeam: (instance: TeamInstanceView) =>
              void onSetTeamInstanceArchived(instance.id, true),
          })}
      {...(teamGroups === undefined
        ? {}
        : {
            onOpenTeamMenu: (event: MouseEvent, instance: TeamInstanceView) =>
              onOpenContextMenu(event, { instance, kind: "team-instance" }),
          })}
    />
  );
});

/** Renders a team instance row with optional top-level drag reordering and member actions. */
export function ProjectNavigatorTeamRow({
  activeSessionId,
  agentClient,
  dnd,
  expandedTeamIds,
  group,
  groupIds,
  normalizedQuery,
  projectName = null,
  onOpenContextMenu,
  onOpenTeamMember,
  onSetTeamInstanceArchived,
  onToggleTeamExpansion,
}: {
  activeSessionId: string | null;
  agentClient?: AgentClient | undefined;
  dnd?: ProjectNavigatorDndController;
  expandedTeamIds: ReadonlySet<string>;
  group: TeamInstanceNavigatorGroup;
  groupIds?: readonly string[];
  normalizedQuery: string;
  projectName?: string | null;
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
  onToggleTeamExpansion: (instanceId: string) => void;
}): ReactElement {
  const dragProps = dnd !== undefined && groupIds !== undefined
    ? dnd.getTeamDragProps(group.instance, groupIds)
    : undefined;

  return (
    <TeamInstanceTreeItem
      activeSessionId={activeSessionId}
      agentClient={agentClient}
      expanded={
        normalizedQuery.length > 0 || expandedTeamIds.has(group.instance.id)
      }
      group={group}
      projectName={projectName}
      onArchive={() => void onSetTeamInstanceArchived(group.instance.id, true)}
      onContextMenu={(event) => onOpenContextMenu(event, {
        instance: group.instance,
        kind: "team-instance",
      })}
      onOpenMember={(agentId, session) =>
        onOpenTeamMember(group.instance.id, agentId, session)
      }
      onToggle={() => onToggleTeamExpansion(group.instance.id)}
      {...(dragProps ?? {})}
    />
  );
}
