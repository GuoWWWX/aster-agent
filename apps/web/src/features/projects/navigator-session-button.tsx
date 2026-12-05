import { Archive, ArchiveRestore, MessageSquareText, MoreHorizontal, Scale } from "lucide-react";
import { useEffect, useRef, type DragEvent, type MouseEvent, type ReactElement } from "react";
import { IconButton } from "@agent/ui";
import type { AgentClient } from "../../runtime/index.js";
import { prefetchConversationTimeline } from "../chat/conversation-timeline-cache.js";
import { isManagedTeamWorkItemSession } from "./conversation-mode.js";
import { isProjectSessionRunning as isSessionRunning, type ProjectSession } from "./project-session-model.js";
import { SessionStatusIndicator } from "./navigator-session-status.js";
import { SessionPreviewTooltip } from "./session-preview-tooltip.js";

export type SessionButtonProps = {
  agentClient?: AgentClient | undefined;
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
  const prefetchTimerRef = useRef<number | null>(null);

  useEffect(() => () => {
    if (prefetchTimerRef.current !== null) {
      window.clearTimeout(prefetchTimerRef.current);
      prefetchTimerRef.current = null;
    }
  }, []);

  const clearPrefetchTimer = (): void => {
    if (prefetchTimerRef.current !== null) {
      window.clearTimeout(prefetchTimerRef.current);
      prefetchTimerRef.current = null;
    }
  };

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
      onPointerEnter={() => {
        if (active || agentClient === undefined) return;
        clearPrefetchTimer();
        prefetchTimerRef.current = window.setTimeout(() => {
          prefetchTimerRef.current = null;
          void prefetchConversationTimeline(agentClient, session.id, session.updatedAt);
        }, 90);
      }}
      onPointerLeave={clearPrefetchTimer}
      onPointerDown={() => {
        clearPrefetchTimer();
        if (!active && agentClient !== undefined) {
          void prefetchConversationTimeline(agentClient, session.id, session.updatedAt);
        }
      }}
    >
      <SessionPreviewTooltip agentClient={agentClient} session={session}>
        <button
          aria-current={active ? "page" : undefined}
          className="project-navigator__session"
          data-active={active}
          data-located={located}
          data-navigator-key={`session:${session.id}`}
          data-run-status={session.lastRunStatus ?? "idle"}
          type="button"
          onClick={() => onSelect(session.id)}
          onDoubleClick={() => onKeep?.(session.id)}
          onContextMenu={onContextMenu}
        >
          {session.threadKind === "team_lead" ? (
            <Scale aria-label="Team Lead 对话" size={14} />
          ) : (
            <MessageSquareText aria-hidden="true" size={14} />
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
