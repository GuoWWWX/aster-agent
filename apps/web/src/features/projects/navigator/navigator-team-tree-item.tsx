import { Archive, ChevronRight, MoreHorizontal, Send, UsersRound } from "lucide-react";
import type { DragEvent, MouseEvent, ReactElement } from "react";
import { CollapsibleSection, TooltipAnchor } from "@agent/ui";
import { beginWorkbenchDrag, clearActiveWorkbenchDrag } from "@/shared/ui/conversation-drag.js";
import type { AgentClient } from "@agent/client";
import { useIsActivityPageEnabled } from "../../../shared/extensions/index.js";
import { useWorkbenchUiStore } from "../../../stores/workbench-ui-store.js";
import { teamChatTabId } from "../../chat/workbench-split/workbench-tabs.js";
import { AgentAvatar } from "../../team/avatar/agent-avatar.js";
import {
  isProjectSessionRunning as isSessionRunning,
  type ProjectSession,
  type TeamInstanceNavigatorGroup,
} from "../sessions/project-session-model.js";
import { SessionStatusIndicator } from "./navigator-session-status.js";
import { SessionPreviewTooltip } from "./session-preview-tooltip.js";

export function TeamInstanceTreeItem({
  activeSessionId,
  agentClient,
  draggable,
  dragging,
  dropPosition,
  expanded,
  group,
  onArchive,
  onContextMenu,
  onDragEnd,
  onDragOver,
  onDragStart,
  onDrop,
  onOpenMember,
  onToggle,
  projectName = null,
}: {
  activeSessionId: string | null;
  agentClient?: AgentClient | undefined;
  draggable?: boolean;
  dragging?: boolean;
  dropPosition?: "after" | "before" | null;
  expanded: boolean;
  group: TeamInstanceNavigatorGroup;
  onArchive?: () => void;
  onContextMenu: (event: MouseEvent) => void;
  onDragEnd?: () => void;
  onDragOver?: (event: DragEvent<HTMLDivElement>) => void;
  onDragStart?: (event: DragEvent<HTMLButtonElement>) => void;
  onDrop?: (event: DragEvent<HTMLDivElement>) => void;
  onOpenMember: (agentId: string, session: ProjectSession | null) => void;
  onToggle: () => void;
  projectName?: string | null;
}): ReactElement {
  const isTaskBoardEnabled = useIsActivityPageEnabled("team");
  const runningMemberCount = group.members.filter(({ session }) =>
    session !== null && isSessionRunning(session),
  ).length;
  const canDragTeam = draggable ?? !group.instance.isArchived;
  const handleTeamDragStart = onDragStart ?? ((event: DragEvent<HTMLButtonElement>) => {
    event.dataTransfer.effectAllowed = "copyMove";
    event.dataTransfer.setData("text/plain", `team-instance:${group.instance.id}`);
    beginWorkbenchDrag(event.dataTransfer, {
      kind: "tab",
      tabId: teamChatTabId(group.instance.id),
      title: `${group.instance.name} · 群聊`,
    });
  });
  const handleTeamDragEnd = onDragEnd ?? clearActiveWorkbenchDrag;
  return (
    <div className="project-navigator__session-branch">
      <div
        className="project-navigator__session-branch-row"
        data-dragging={dragging === true}
        data-drop-position={dropPosition ?? undefined}
        onContextMenu={onContextMenu}
        onDragOver={onDragOver}
        onDrop={onDrop}
      >
        <button
          aria-expanded={expanded}
          aria-label={`${expanded ? "收起" : "展开"} ${group.instance.name}`}
          className="project-navigator__session-toggle"
          type="button"
          onClick={onToggle}
        >
          <ChevronRight aria-hidden="true" size={13} />
        </button>
        <div className="project-navigator__session-shell">
          <TooltipAnchor
            content={`${group.instance.name}${projectName === null ? "" : ` · ${projectName}`} · ${group.team.name}`}
            delay={320}
            interactive
          >
            <button
              aria-label={`打开团队 ${group.instance.name} 群聊`}
              className="project-navigator__session project-navigator__team-instance-session"
              data-enabled={group.team.enabled}
              draggable={canDragTeam}
              type="button"
              onClick={() => useWorkbenchUiStore.getState().openTeamChat({ instanceId: group.instance.id })}
              onDragEnd={handleTeamDragEnd}
              onDragStart={handleTeamDragStart}
            >
              <UsersRound aria-hidden="true" className="shrink-0" size={16} strokeWidth={1.7} />
              <span className="project-navigator__session-title">
                {group.instance.name}{projectName === null ? "" : ` · ${projectName}`}
              </span>
              <span className="project-navigator__subagent-count" data-running={runningMemberCount > 0}>
                {group.members.length}
              </span>
            </button>
          </TooltipAnchor>
          <div className="project-navigator__session-actions">
            {isTaskBoardEnabled ? (
              <TooltipAnchor content="打开团队任务看板" delay={260}>
                <button aria-label={`给团队 ${group.instance.name} 发任务`} type="button" onClick={event => {
                  event.stopPropagation();
                  useWorkbenchUiStore.getState().openTeamWorkspace({ teamId: group.instance.teamId, instanceId: group.instance.id });
                }}><Send aria-hidden="true" size={13} /></button>
              </TooltipAnchor>
            ) : null}
            {onArchive === undefined ? null : (
              <TooltipAnchor content="归档团队" delay={260}>
                <button
                  aria-label={`归档团队 ${group.instance.name}`}
                  type="button"
                  onClick={(event) => {
                    event.stopPropagation();
                    onArchive();
                  }}
                >
                  <Archive aria-hidden="true" size={13} />
                </button>
              </TooltipAnchor>
            )}
            <TooltipAnchor content="更多" delay={260}>
              <button aria-label={`更多 ${group.instance.name}`} type="button" onClick={(event) => {
                event.stopPropagation();
                onContextMenu(event);
              }}>
                <MoreHorizontal aria-hidden="true" size={13} />
              </button>
            </TooltipAnchor>
          </div>
        </div>
      </div>
      <CollapsibleSection open={expanded}>
        <div className="project-navigator__subagents project-navigator__team-members">
          {group.members.length === 0 ? (
            <p className="project-navigator__team-empty">
              {group.instance.scope === "conversation" ? "尚未启用成员" : "暂无成员"}
            </p>
          ) : group.members.map(({ profile, session }) => {
            const configuredRole = group.team.memberConfigurations[profile.id]?.role.trim();
            const role = configuredRole === undefined || configuredRole.length === 0
              ? profile.role
              : configuredRole;
            const memberButton = (
              <button
                aria-current={session?.id === activeSessionId ? "page" : undefined}
                aria-label={`打开 ${profile.name} 的团队对话`}
                className="project-navigator__team-member"
                data-active={session?.id === activeSessionId}
                data-navigator-key={session === null ? undefined : `session:${session.id}`}
                draggable={session !== null && !session.isArchived}
                key={session === null ? profile.id : undefined}
                title={session === null ? `打开 ${profile.name} 的团队对话` : undefined}
                type="button"
                onClick={() => onOpenMember(profile.id, session)}
                onDragEnd={session === null ? undefined : () => clearActiveWorkbenchDrag()}
                onDragStart={session === null ? undefined : (event) => {
                  event.dataTransfer.effectAllowed = "copyMove";
                  event.dataTransfer.setData("text/plain", `session:${session.id}`);
                  const title = session.title.trim().length > 0 ? session.title : profile.name;
                  beginWorkbenchDrag(event.dataTransfer, {
                    kind: "conversation",
                    tabId: session.id,
                    title,
                    conversation: {
                      id: session.id,
                      projectId: session.projectId,
                      teamId: session.teamId,
                      threadKind: session.threadKind,
                      title,
                    },
                  });
                }}
              >
                <AgentAvatar avatar={profile.avatar} size="compact" status={profile.status} />
                <span className="project-navigator__team-member-copy">
                  <span className="project-navigator__team-member-name">{profile.name}</span>
                  <span className="project-navigator__team-member-role">
                    {profile.id === group.team.leadAgentId ? `负责人 · ${role}` : role}
                  </span>
                </span>
                {session === null ? null : <SessionStatusIndicator session={session} />}
              </button>
            );
            return session === null ? memberButton : (
              <SessionPreviewTooltip agentClient={agentClient} key={session.id} session={session}>
                {memberButton}
              </SessionPreviewTooltip>
            );
          })}
        </div>
      </CollapsibleSection>
    </div>
  );
}
