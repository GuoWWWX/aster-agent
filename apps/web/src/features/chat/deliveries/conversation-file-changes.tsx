import { useEffect, useId, useRef, useState, type ReactElement } from "react";
import { ChevronDown, ChevronUp, FileDiff } from "lucide-react";
import { cn, Popover, PopoverContent, TooltipAnchor } from "@agent/ui";
import { joinProjectAbsolutePath } from "../../../components/markdown/workspace-file-link.js";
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
function ChangedFileRow({ file, workspace, onReview, onMenu, onClose }: {
  file: TaskFileChange;
  workspace: AgentMarkdownWorkspaceContextValue;
  onReview: (path: string) => void;
  onMenu: (target: WorkspaceFileContextMenuTarget) => void;
  onClose?: () => void;
}): ReactElement {
  const { path } = file;
  return <div data-changed-file={path}
    className="flex min-w-0 items-center gap-[6px] px-2 py-1 text-[length:var(--app-font-size-control)]">
    <FileTypeIcon path={path} size={15} className="shrink-0" />
    <TooltipAnchor content={joinProjectAbsolutePath(workspace.projectRootPath, path) ?? path} delay={300} interactive>
      <button type="button" data-change-name aria-label={workspace.onOpenFile ? "打开文件 " + path : path}
        aria-disabled={!workspace.onOpenFile}
        className="min-w-0 truncate py-0.5 text-left hover:underline aria-disabled:no-underline aria-disabled:cursor-default"
        onClick={event => {
          event.stopPropagation();
          if (!workspace.onOpenFile) return;
          onClose?.();
          workspace.onOpenFile(path);
        }}
        onContextMenu={event => {
          event.preventDefault();
          event.stopPropagation();
          onMenu({ inWorkspace: true, path, x: event.clientX, y: event.clientY });
        }}>{path}</button>
    </TooltipAnchor>
    <TooltipAnchor content="查看此文件的变更" delay={300} interactive>
      <button type="button" data-change-review aria-label={"查看变更 " + path}
        className="ml-auto inline-flex shrink-0 items-center rounded-[var(--app-radius)] px-1 py-0.5 hover:bg-[var(--app-hover)]"
        onClick={event => {
          event.stopPropagation();
          onClose?.();
          onReview(path);
        }}><ChangeStats additions={file.additions} deletions={file.deletions} /></button>
    </TooltipAnchor>
  </div>;
}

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
          <ChangedFileRow key={file.path} file={file} workspace={resolvedWorkspace} onReview={onReview}
            onClose={() => { cancelClose(); setOpen(false); }}
            onMenu={target => {
              cancelClose();
              contextMenuOpenRef.current = true;
              setContextMenu(target);
            }} />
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
      onPreview={resolvedWorkspace.onOpenFile && (path => {
        contextMenuOpenRef.current = false;
        setOpen(false);
        resolvedWorkspace.onOpenFile?.(path, { preview: true });
      })}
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
        className="group/change-toggle flex min-w-0 flex-1 items-center gap-[6px] rounded-[var(--app-radius)] border-0 bg-transparent px-1 py-0.5 text-left text-[length:var(--app-font-size-body)] text-[var(--app-muted-foreground)] hover:bg-transparent focus-visible:outline-2 focus-visible:outline-[var(--app-focus-ring)]"
      >
        <FileDiff size={16} className="shrink-0" aria-hidden="true" />
        <span className="min-w-0 truncate font-medium transition-colors group-hover/change-toggle:text-[var(--app-foreground)] group-focus-visible/change-toggle:text-[var(--app-foreground)]">已编辑 {summary.files.length} 个文件</span>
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
          <ChangedFileRow key={file.path} file={file} workspace={resolvedWorkspace} onReview={onReview} onMenu={setContextMenu} />
        ))}
      </div>
    ) : null}
    <WorkspaceFileContextMenu
      ariaLabel="本轮改动文件菜单"
      agentClient={resolvedWorkspace.agentClient}
      onDismiss={() => setContextMenu(null)}
      onOpenFile={resolvedWorkspace.onOpenFile}
      onPreview={resolvedWorkspace.onOpenFile && (path => resolvedWorkspace.onOpenFile?.(path, { preview: true }))}
      onOpenReview={(path) => onReview(path)}
      projectId={resolvedWorkspace.projectId}
      projectRootPath={resolvedWorkspace.projectRootPath}
      target={contextMenu}
    />
  </section>;
}
