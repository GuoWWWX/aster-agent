import { Archive, ArchiveRestore, MessageSquareText, MoreHorizontal, Scale } from "lucide-react";
import { memo, useLayoutEffect, useRef, type DragEvent, type MouseEvent, type ReactElement, type RefObject } from "react";
import { shallow } from "zustand/vanilla/shallow";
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

type SessionButtonViewProps = Pick<SessionButtonProps,
  "active" | "agentClient" | "duplicateActive" | "menuOpen" | "archived" | "draggable"
  | "dragging" | "dropPosition" | "located" | "session"
> & { handlers: RefObject<SessionButtonProps> };

export function SessionButton(props: SessionButtonProps & { onCreateTeam?: () => void }): ReactElement {
  // Row actions capture the current drag group, menu and tab selection. Keep the
  // committed handlers fresh without rebuilding every tooltip on each switch.
  const handlers = useRef<SessionButtonProps>(props);
  useLayoutEffect(() => { handlers.current = props; });
  return (
    <SessionButtonView
      active={props.active}
      agentClient={props.agentClient}
      archived={props.archived ?? false}
      draggable={props.draggable}
      dragging={props.dragging}
      dropPosition={props.dropPosition}
      duplicateActive={props.duplicateActive}
      handlers={handlers}
      located={props.located}
      menuOpen={props.menuOpen ?? false}
      session={props.session}
    />
  );
}

const SessionButtonView = memo(function SessionButtonView({
  active,
  agentClient,
  duplicateActive = false,
  menuOpen = false,
  archived = false,
  draggable,
  dragging,
  dropPosition,
  handlers,
  located,
  session,
}: SessionButtonViewProps): ReactElement {
  const archiveDisabled = isSessionRunning(session) || (isManagedTeamWorkItemSession(session) && !archived);
  return (
    <div
      className="project-navigator__session-shell"
      data-menu-open={menuOpen}
      data-dragging={dragging}
      data-drop-position={dropPosition ?? undefined}
      data-pinned={session.isPinned}
      draggable={draggable}
      onDragEnd={() => handlers.current.onDragEnd()}
      onDragOver={(event) => handlers.current.onDragOver(event)}
      onDragStart={(event) => handlers.current.onDragStart(event)}
      onDrop={(event) => handlers.current.onDrop(event)}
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
          onClick={() => handlers.current.onSelect(session.id)}
          onDoubleClick={() => handlers.current.onKeep?.(session.id)}
          onContextMenu={(event) => handlers.current.onContextMenu(event)}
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
            handlers.current.onArchive(!archived);
          }}
        >
          {archived ? <ArchiveRestore aria-hidden="true" size={15} /> : <Archive aria-hidden="true" size={15} />}
        </IconButton>
        <IconButton iconMotion="pulse" label={`更多 ${session.title}`} tooltip="更多" aria-haspopup="menu" aria-expanded={menuOpen} onClick={(event) => {
          event.stopPropagation();
          handlers.current.onContextMenu(event);
        }}>
          <MoreHorizontal aria-hidden="true" size={15} />
        </IconButton>
      </div>
    </div>
  );
}, ({ session: previous, ...before }, { session: next, ...after }) =>
  shallow(previous, next) && shallow(before, after),
);
