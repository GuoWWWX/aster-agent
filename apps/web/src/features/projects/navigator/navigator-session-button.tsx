import { Archive, ArchiveRestore, MessageSquareText, MoreHorizontal, Scale } from "lucide-react";
import type { DragEvent, MouseEvent, ReactElement } from "react";
import { IconButton } from "@agent/ui";
import type { AgentClient } from "@agent/client";
import { isManagedTeamWorkItemSession } from "../sessions/conversation-mode.js";
import { isProjectSessionRunning as isSessionRunning, type ProjectSession } from "../sessions/project-session-model.js";
import { SessionStatusIndicator } from "./navigator-session-status.js";
import { SessionPreviewTooltip } from "./session-preview-tooltip.js";

export type SessionButtonProps = {
  agentClient?: AgentClient | undefined;
  duplicateActive?: boolean | undefined;
  menuOpen?: boolean;
  active: boolean;
  archived?: boolean;
  draggable: boolean;
  dragging: boolean;
  dropPosition: "after" | "before" | null;
  located: boolean;
  session: ProjectSession;
  onArchive: (archived: boolean) => void;
  onContextMenu: (event: MouseEvent) => void;
  onDragEnd: () => void;
  onDragOver: (event: DragEvent<HTMLDivElement>) => void;
  onDragStart: (event: DragEvent<HTMLDivElement>) => void;
  onDrop: (event: DragEvent<HTMLDivElement>) => void;
  onPin: (pinned: boolean) => void;
  onSelect: (sessionId: string) => void;
  onKeep?: (sessionId: string) => void;
};

export function SessionButton({
  active,
  agentClient,
  duplicateActive = false,
  menuOpen = false,
  archived = false,
  draggable,
  dragging,
  dropPosition,
  located,
  session,
  onArchive,
  onContextMenu,
  onDragEnd,
  onDragOver,
  onDragStart,
  onDrop,
  onSelect,
  onKeep,
}: SessionButtonProps & {
  onCreateTeam?: () => void;
}): ReactElement {
  const archiveDisabled = isSessionRunning(session) || (isManagedTeamWorkItemSession(session) && !archived);
  return (
    <div
      className="project-navigator__session-shell"
      data-menu-open={menuOpen}
      data-dragging={dragging}
      data-drop-position={dropPosition ?? undefined}
      data-pinned={session.isPinned}
      draggable={draggable}
      onDragEnd={onDragEnd}
      onDragOver={onDragOver}
      onDragStart={onDragStart}
      onDrop={onDrop}
    >
      <SessionPreviewTooltip agentClient={agentClient} session={session}>
        <button
          aria-current={active ? "page" : undefined}
          className="project-navigator__session"
          data-active={active}
          data-duplicate-active={duplicateActive ? "true" : undefined}
          data-located={located}
          data-navigator-key={`session:${session.id}`}
          data-run-status={session.lastRunStatus ?? "idle"}
          type="button"
          onClick={() => onSelect(session.id)}
          onDoubleClick={() => onKeep?.(session.id)}
          onContextMenu={onContextMenu}
        >
          {session.threadKind === "team_lead" ? (
            <Scale aria-label="Team Lead 对话" className="shrink-0" size={16} strokeWidth={1.7} />
          ) : (
            <MessageSquareText aria-hidden="true" className="shrink-0" size={16} strokeWidth={1.7} />
          )}
          <span className="project-navigator__session-title">{session.title}</span>
          <SessionStatusIndicator session={session} />
        </button>
      </SessionPreviewTooltip>
      <div className="project-navigator__session-actions">
        <IconButton
          iconMotion="lift"
          label={`${archived ? "取消归档" : "归档"} ${session.title}`}
          tooltip={archived ? "取消归档" : "归档"}
          disabled={archiveDisabled}
          onClick={(event) => {
            event.stopPropagation();
            onArchive(!archived);
          }}
        >
          {archived ? <ArchiveRestore aria-hidden="true" size={15} /> : <Archive aria-hidden="true" size={15} />}
        </IconButton>
        <IconButton iconMotion="pulse" label={`更多 ${session.title}`} tooltip="更多" aria-haspopup="menu" aria-expanded={menuOpen} onClick={(event) => {
          event.stopPropagation();
          onContextMenu(event);
        }}>
          <MoreHorizontal aria-hidden="true" size={15} />
        </IconButton>
      </div>
    </div>
  );
}
