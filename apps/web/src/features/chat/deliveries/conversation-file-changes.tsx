import { useEffect, useId, useRef, useState, type ReactElement } from "react";
import { ChevronDown, ChevronUp, FileDiff } from "lucide-react";
import { cn, Popover, PopoverContent, TooltipAnchor } from "@agent/ui";
import { FileTypeIcon } from "@/shared/ui/file-type-icon.js";
import {
  useAgentMarkdownWorkspace,
  type AgentMarkdownWorkspaceContextValue,
} from "../../../components/markdown/agent-markdown.js";
import {
  WorkspaceFileContextMenu,
  type WorkspaceFileContextMenuTarget,
} from "../../../components/markdown/workspace-file-context-menu.js";
import type { TaskFileChange, TaskFileChangeSummary } from "./task-file-change-summary.js";

function ChangeStats({ additions, deletions }: Pick<TaskFileChange, "additions" | "deletions">): ReactElement {
  return <span className="inline-flex shrink-0 gap-[5px] whitespace-nowrap tabular-nums"><span className="text-[var(--app-status-success-fg)]">+{additions}</span><span className="text-[var(--app-destructive)]">-{deletions}</span></span>;
}
const rowClass = "flex w-full min-w-0 items-center gap-[6px] rounded-[var(--app-radius)] border-0 bg-transparent px-2 py-1.5 text-left text-[length:var(--app-font-size-control)] text-[var(--app-foreground)] hover:bg-[var(--app-hover)] focus-visible:outline-2 focus-visible:outline-[var(--app-focus-ring)]";

export function ConversationChangesBadge({
  summary,
  joined = false,
  onReview,
  workspace,
}: {
  summary: TaskFileChangeSummary;
  joined?: boolean;
  onReview: (path?: string) => void;
  workspace?: AgentMarkdownWorkspaceContextValue;
}): ReactElement {
  const inheritedWorkspace = useAgentMarkdownWorkspace();
  const resolvedWorkspace = workspace ?? inheritedWorkspace;
  const [open, setOpen] = useState(false);
  const [contextMenu, setContextMenu] = useState<WorkspaceFileContextMenuTarget | null>(null);
  const contextMenuOpenRef = useRef(false);
  const anchor = useRef<HTMLButtonElement>(null);
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const id = useId();
  const cancelClose = (): void => { if (timer.current !== null) { clearTimeout(timer.current); timer.current = null; } };
  const scheduleClose = (): void => {
    if (contextMenuOpenRef.current) return;
    cancelClose();
    timer.current = setTimeout(() => {
      if (!contextMenuOpenRef.current) setOpen(false);
    }, 200);
  };
  const show = (): void => { cancelClose(); setOpen(true); };
  useEffect(() => () => { if (timer.current !== null) clearTimeout(timer.current); }, []);

  return <>
    <Popover
      open={open}
      onOpenChange={(nextOpen) => {
        if (!nextOpen && contextMenuOpenRef.current) return;
        setOpen(nextOpen);
      }}
    >
      <button ref={anchor} type="button" data-conversation-change-summary data-joined={joined ? "true" : undefined} aria-controls={open ? id : undefined} aria-expanded={open} aria-haspopup="dialog"
        aria-label={`查看 ${summary.files.length} 个文件的改动`} onPointerEnter={show} onPointerLeave={scheduleClose} onFocus={show} onBlur={scheduleClose}
        onClick={() => { cancelClose(); setOpen(false); onReview(); }}
        className={cn("inline-flex min-h-8 shrink-0 items-center gap-[5px] whitespace-nowrap border border-[var(--app-border)] bg-[var(--app-panel)] px-2 py-1 text-[length:var(--app-font-size-control)] font-medium text-[var(--app-foreground)] hover:bg-[var(--app-hover)] focus-visible:outline-2 focus-visible:outline-[var(--app-focus-ring)]", joined ? "rounded-none border-0 border-l" : "rounded-[var(--app-radius-pill)]")}>
        <span>{summary.files.length} 个文件已更改</span><ChangeStats additions={summary.additions} deletions={summary.deletions} />
      </button>
      <PopoverContent id={id} side="top" align="center" sideOffset={5} aria-label="文件改动列表" data-conversation-change-popover="true" onPointerEnter={cancelClose} onPointerLeave={scheduleClose} onFocusCapture={cancelClose} onBlurCapture={scheduleClose}
        anchor={anchor} initialFocus={false} finalFocus={false} data-native-overlay-interactive="false"
        className="max-h-[min(320px,45vh)] w-[min(320px,calc(100vw-20px))] overflow-y-auto rounded-[var(--app-radius-large)] border border-[var(--app-border)] bg-[var(--app-panel)] p-[5px] shadow-lg">
        {summary.files.map(file => (
          <TooltipAnchor content={file.path} delay={300} interactive key={file.path}>
            <button
              className={rowClass}
              type="button"
              onClick={() => { setOpen(false); onReview(file.path); }}
              onContextMenu={(event) => {
                event.preventDefault();
                event.stopPropagation();
                cancelClose();
                contextMenuOpenRef.current = true;
                setContextMenu({ inWorkspace: true, path: file.path, x: event.clientX, y: event.clientY });
              }}
            >
              <FileTypeIcon path={file.path} size={15} className="shrink-0" />
              <span className="min-w-0 flex-1 truncate">{file.path}</span>
              <ChangeStats additions={file.additions} deletions={file.deletions} />
            </button>
          </TooltipAnchor>
        ))}
      </PopoverContent>
    </Popover>
    <WorkspaceFileContextMenu
      ariaLabel="改动文件菜单"
      agentClient={resolvedWorkspace.agentClient}
      onDismiss={() => {
        contextMenuOpenRef.current = false;
        setContextMenu(null);
      }}
      onOpenFile={resolvedWorkspace.onOpenFile === undefined
        ? undefined
        : (path, reveal) => {
            contextMenuOpenRef.current = false;
            setOpen(false);
            if (reveal === undefined) resolvedWorkspace.onOpenFile?.(path);
            else resolvedWorkspace.onOpenFile?.(path, reveal);
          }}
      onOpenReview={(path) => {
        contextMenuOpenRef.current = false;
        setOpen(false);
        onReview(path);
      }}
      projectId={resolvedWorkspace.projectId}
      projectRootPath={resolvedWorkspace.projectRootPath}
      target={contextMenu}
    />
  </>;
}

export function ConversationChangesCard({
  summary,
  onReview,
  workspace,
}: {
  summary: TaskFileChangeSummary;
  onReview: (path?: string) => void;
  workspace?: AgentMarkdownWorkspaceContextValue;
}): ReactElement {
  const inheritedWorkspace = useAgentMarkdownWorkspace();
  const resolvedWorkspace = workspace ?? inheritedWorkspace;
  const [expanded, setExpanded] = useState(false);
  const [contextMenu, setContextMenu] = useState<WorkspaceFileContextMenuTarget | null>(null);
  const filesId = useId();

  return <section data-run-file-changes className="chat-message-group overflow-hidden rounded-[var(--app-radius-large)] border border-[var(--app-border)] bg-[var(--app-panel)] text-[var(--app-foreground)]" data-role="assistant" aria-label="本轮文件改动">
    <header className={cn("flex min-w-0 items-center gap-[5px] p-2", expanded ? "border-b border-[var(--app-border)]" : "")}>
      <button
        type="button"
        data-change-card-toggle="true"
        aria-controls={filesId}
        aria-expanded={expanded}
        onClick={() => setExpanded(value => !value)}
        className="flex min-w-0 flex-1 items-center gap-[6px] rounded-[var(--app-radius)] border-0 bg-transparent px-1 py-0.5 text-left text-[length:var(--app-font-size-body)] text-[var(--app-foreground)] hover:bg-[var(--app-hover)] focus-visible:outline-2 focus-visible:outline-[var(--app-focus-ring)]"
      >
        <FileDiff size={16} className="shrink-0" aria-hidden="true" />
        <span className="min-w-0 truncate font-medium">已编辑 {summary.files.length} 个文件</span>
        <ChangeStats additions={summary.additions} deletions={summary.deletions} />
        {expanded
          ? <ChevronUp size={16} className="shrink-0 text-[var(--app-muted-foreground)]" aria-hidden="true" />
          : <ChevronDown size={16} className="shrink-0 text-[var(--app-muted-foreground)]" aria-hidden="true" />}
      </button>
      <button type="button" onClick={() => onReview()} className="shrink-0 rounded-[var(--app-radius)] border border-[var(--app-border)] bg-transparent px-2 py-1 text-[length:var(--app-font-size-control)] hover:bg-[var(--app-hover)] focus-visible:outline-2 focus-visible:outline-[var(--app-focus-ring)]">查看变更</button>
    </header>
    {expanded ? (
      <div id={filesId} className="max-h-72 overflow-y-auto p-[5px]">
        {summary.files.map(file => (
          <TooltipAnchor content={file.path} delay={300} interactive key={file.path}>
            <button
              type="button"
              data-changed-file={file.path}
              className={rowClass}
              onClick={() => onReview(file.path)}
              onContextMenu={(event) => {
                event.preventDefault();
                event.stopPropagation();
                setContextMenu({ inWorkspace: true, path: file.path, x: event.clientX, y: event.clientY });
              }}
            >
              <FileTypeIcon path={file.path} size={15} className="shrink-0" />
              <span className="min-w-0 flex-1 truncate">{file.path}</span>
              <ChangeStats additions={file.additions} deletions={file.deletions} />
            </button>
          </TooltipAnchor>
        ))}
      </div>
    ) : null}
    <WorkspaceFileContextMenu
      ariaLabel="本轮改动文件菜单"
      agentClient={resolvedWorkspace.agentClient}
      onDismiss={() => setContextMenu(null)}
      onOpenFile={resolvedWorkspace.onOpenFile}
      onOpenReview={(path) => onReview(path)}
      projectId={resolvedWorkspace.projectId}
      projectRootPath={resolvedWorkspace.projectRootPath}
      target={contextMenu}
    />
  </section>;
}
