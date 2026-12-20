import { Archive, ChevronRight, MessageSquareText, MoreHorizontal } from "lucide-react";
import type { MouseEvent, ReactElement } from "react";
import { CollapsibleSection, IconButton, TooltipAnchor } from "@agent/ui";
import type { TeamInstanceView } from "@agent/protocol";
import { beginWorkbenchDrag, clearActiveWorkbenchDrag } from "@/shared/ui/conversation-drag.js";
import { prefetchConversationTimeline } from "../../chat/timeline/conversation-timeline-cache.js";
import {
  isProjectSessionRunning as isSessionRunning,
  type ProjectSession,
  type TeamInstanceNavigatorGroup,
} from "../sessions/project-session-model.js";
import { SessionButton, type SessionButtonProps } from "./navigator-session-button.js";
import { SessionStatusIndicator } from "./navigator-session-status.js";
import { SessionPreviewTooltip } from "./session-preview-tooltip.js";
import { TeamInstanceTreeItem } from "./navigator-team-tree-item.js";
import type { ProjectNavigatorLocateRequest } from "./navigator-types.js";

function toggleLabel(
  expanded: boolean,
  title: string,
  sideCount: number,
  teamCount: number,
): { ariaLabel: string; hint: string } {
  const action = expanded ? "收起" : "展开";
  if (sideCount > 0 && teamCount > 0) {
    return { ariaLabel: `${action} ${title} 的子项`, hint: `${sideCount} 个子对话，${teamCount} 个对话团队` };
  }
  if (sideCount > 0) {
    return { ariaLabel: `${action} ${title} 的子对话`, hint: `${sideCount} 个子对话` };
  }
  return { ariaLabel: `${action} ${title} 的对话团队`, hint: `${teamCount} 个对话团队` };
}

export function SessionTreeItem({
  activeSessionId,
  activeSideSessionId = null,
  agentClient,
  contextMenuSessionId = null,
  expandedTeamIds = new Set<string>(),
  locateRequest = null,
  normalizedQuery = "",
  sideSessions = [],
  subagentsExpanded,
  teamGroups = [],
  onArchiveSideSession,
  onArchiveTeam,
  onCreateTeam,
  onOpenSideContextMenu,
  onOpenTeamMember,
  onOpenTeamMenu,
  onSelectSideSession,
  onToggleTeam,
  onToggleSubagents,
  ...buttonProps
}: SessionButtonProps & {
  activeSessionId: string | null;
  activeSideSessionId?: string | null | undefined;
  contextMenuSessionId?: string | null | undefined;
  expandedTeamIds?: ReadonlySet<string>;
  locateRequest?: ProjectNavigatorLocateRequest | null;
  normalizedQuery?: string;
  sideSessions?: readonly ProjectSession[];
  subagentsExpanded: boolean;
  teamGroups?: readonly TeamInstanceNavigatorGroup[];
  onArchiveSideSession?: ((sessionId: string, archived: boolean) => void) | undefined;
  onArchiveTeam?: (instance: TeamInstanceView) => void;
  onCreateTeam?: () => void;
  onOpenSideContextMenu?: ((event: MouseEvent, session: ProjectSession) => void) | undefined;
  onOpenTeamMember?: (
    teamInstanceId: string,
    agentId: string,
    session: ProjectSession | null,
  ) => void;
  onOpenTeamMenu?: (event: MouseEvent, instance: TeamInstanceView) => void;
  onSelectSideSession?: ((session: ProjectSession) => void) | undefined;
  onToggleTeam?: (instanceId: string) => void;
  onToggleSubagents: () => void;
}): ReactElement {
  const parentMatchesQuery = normalizedQuery.length === 0
    || buttonProps.session.title.toLocaleLowerCase().includes(normalizedQuery);
  const visibleSideSessions = normalizedQuery.length === 0 || parentMatchesQuery
    ? sideSessions
    : sideSessions.filter((side) => side.title.toLocaleLowerCase().includes(normalizedQuery));
  const hasExpandableContent = visibleSideSessions.length > 0 || teamGroups.length > 0;
  const label = toggleLabel(
    subagentsExpanded,
    buttonProps.session.title,
    visibleSideSessions.length,
    teamGroups.length,
  );

  return (
    <div className="project-navigator__session-branch">
      <div className="project-navigator__session-branch-row">
        {hasExpandableContent ? (
          <TooltipAnchor content={label.hint} delay={260}>
            <button
              aria-expanded={subagentsExpanded}
              aria-label={label.ariaLabel}
              className="project-navigator__session-toggle"
              type="button"
              onClick={onToggleSubagents}
            >
              <ChevronRight aria-hidden="true" size={13} />
            </button>
          </TooltipAnchor>
        ) : (
          <span aria-hidden="true" className="project-navigator__session-toggle-spacer" />
        )}
        <SessionButton
          {...buttonProps}
          agentClient={agentClient}
          {...(onCreateTeam === undefined ? {} : { onCreateTeam })}
        />
      </div>
      {hasExpandableContent ? <CollapsibleSection open={subagentsExpanded}>
        <div
          className="project-navigator__subagents"
          role="group"
          aria-label={visibleSideSessions.length > 0 ? "子对话与团队" : "对话团队"}
        >
          {visibleSideSessions.map((side) => {
            const isSideMainActive = side.id === activeSessionId;
            const isSideActive = isSideMainActive || side.id === activeSideSessionId;
            const isSideLocated = locateRequest?.kind === "session" && locateRequest.id === side.id;
            const isSideRunning = isSessionRunning(side);
            return (
              <div
                className="project-navigator__session-shell project-navigator__session-shell--side"
                data-menu-open={contextMenuSessionId === side.id}
                draggable={!side.isArchived}
                key={side.id}
                onDragEnd={() => clearActiveWorkbenchDrag()}
                onDragStart={(event) => {
                  if ((event.target as Element).closest(".project-navigator__session-actions") !== null) {
                    event.preventDefault();
                    return;
                  }
                  event.dataTransfer.effectAllowed = "copyMove";
                  event.dataTransfer.setData("text/plain", `session:${side.id}`);
                  beginWorkbenchDrag(event.dataTransfer, {
                    kind: "conversation",
                    tabId: side.id,
                    title: side.title,
                    conversation: {
                      id: side.id,
                      projectId: side.projectId,
                      teamId: side.teamId,
                      threadKind: side.threadKind,
                      title: side.title,
                    },
                  });
                }}
                onPointerDown={() => {
                  if (!isSideActive && agentClient !== undefined) {
                    void prefetchConversationTimeline(agentClient, side.id, side.updatedAt);
                  }
                }}
              >
                <SessionPreviewTooltip agentClient={agentClient} session={side}>
                  <button
                    aria-current={isSideActive ? "page" : undefined}
                    className="project-navigator__session project-navigator__session--side"
                    data-active={isSideActive}
                    data-located={isSideLocated}
                    data-main-active={isSideMainActive ? "true" : undefined}
                    data-navigator-key={`session:${side.id}`}
                    data-run-status={side.lastRunStatus ?? "idle"}
                    data-side-conversation="true"
                    type="button"
                    onClick={() => (onSelectSideSession ? onSelectSideSession(side) : buttonProps.onSelect(side.id))}
                    onContextMenu={(event) => onOpenSideContextMenu?.(event, side)}
                  >
                    <MessageSquareText aria-hidden="true" className="shrink-0" size={16} strokeWidth={1.7} />
                    <span className="project-navigator__session-title">{side.title}</span>
                    <SessionStatusIndicator session={side} />
                  </button>
                </SessionPreviewTooltip>
                <div className="project-navigator__session-actions">
                  <IconButton
                    disabled={isSideRunning}
                    iconMotion="lift"
                    label={`归档 ${side.title}`}
                    tooltip="归档"
                    onClick={(event) => {
                      event.stopPropagation();
                      onArchiveSideSession?.(side.id, true);
                    }}
                  >
                    <Archive aria-hidden="true" size={14} />
                  </IconButton>
                  <IconButton
                    aria-expanded={contextMenuSessionId === side.id}
                    aria-haspopup="menu"
                    iconMotion="pulse"
                    label={`更多 ${side.title}`}
                    tooltip="更多"
                    onClick={(event) => {
                      event.stopPropagation();
                      onOpenSideContextMenu?.(event, side);
                    }}
                  >
                    <MoreHorizontal aria-hidden="true" size={14} />
                  </IconButton>
                </div>
              </div>
            );
          })}
          {onCreateTeam === undefined
            || onOpenTeamMember === undefined
            || onOpenTeamMenu === undefined
            || onToggleTeam === undefined
            ? null
            : teamGroups.map((group) => (
              <TeamInstanceTreeItem
                activeSessionId={activeSessionId}
                agentClient={agentClient}
                expanded={expandedTeamIds.has(group.instance.id)}
                group={group}
                key={group.instance.id}
                {...(onArchiveTeam === undefined
                  ? {}
                  : { onArchive: () => onArchiveTeam(group.instance) })}
                onContextMenu={(event) => onOpenTeamMenu(event, group.instance)}
                onOpenMember={(agentId, session) =>
                  onOpenTeamMember(group.instance.id, agentId, session)}
                onToggle={() => onToggleTeam(group.instance.id)}
              />
            ))}
        </div>
      </CollapsibleSection> : null}
    </div>
  );
}
