import { getUserErrorMessage, type AgentClient } from "@agent/client";
import { IconButton, LoadingState, TooltipAnchor, showMessage } from "@agent/ui";
import { ChevronDown, ChevronRight, FileDiff, PanelRightOpen, RefreshCw } from "lucide-react";
import type { ConversationTimelineItem } from "@agent/protocol";
import { memo, useEffect, useLayoutEffect, useRef, useState, type ReactElement } from "react";

import { FileTypeIcon } from "@/shared/ui/file-type-icon.js";
import { createDiffPresentation, DiffView } from "../../../components/diff/diff-view.js";
import {
  WorkspaceFileContextMenu,
  type WorkspaceFileContextMenuTarget,
} from "../../../components/markdown/workspace-file-context-menu.js";
import { TextSelectionOverlay } from "../../../components/selection/selection-action-popover.js";
import { fileBaseName } from "../../../components/selection/text-selection-actions.js";
import { useWorkbenchUiStore } from "../../../stores/workbench-ui-store.js";
import { collectFileChangeReview, type ReviewedFileChange } from "../../chat/deliveries/task-file-change-summary.js";

const ReviewDiff = memo(function ReviewDiff({ diff }: { diff: string }) {
  return <DiffView fillHeight presentation={createDiffPresentation(diff)} />;
});

function ReviewedFileDiffList({
  active,
  agentClient,
  file,
  fillAvailableHeight = false,
}: {
  active: boolean;
  agentClient: AgentClient;
  file: ReviewedFileChange;
  fillAvailableHeight?: boolean;
}): ReactElement {
  const containerRef = useRef<HTMLDivElement | null>(null);
  return (
    <div
      ref={containerRef}
      className={fillAvailableHeight ? "flex min-h-0 flex-1 flex-col" : undefined}
    >
      <TextSelectionOverlay
        canSideAsk={false}
        containerRef={containerRef}
        enabled={active}
        sourceLabel={fileBaseName(file.path)}
        onCopy={async (text) => {
          try {
            await agentClient.writeClipboardText(text);
            showMessage({ id: "selection-copy", title: "已复制到剪贴板", type: "success" });
          } catch {
            showMessage({ id: "selection-copy", title: "无法复制到剪贴板", type: "error" });
          }
        }}
        onQuote={(text) => {
          useWorkbenchUiStore.getState().quoteTextToComposer({
            sourceDetail: file.path,
            sourceKind: "diff",
            sourceLabel: fileBaseName(file.path),
            text,
          });
        }}
      />
      {file.diffs.map((diff, index) => (
        <div
          key={index}
          className={fillAvailableHeight && file.diffs.length === 1 ? "flex min-h-0 flex-1 flex-col" : undefined}
        >
          {file.diffs.length > 1 ? (
            <div className="border-t border-[var(--app-border)] px-3 py-1 text-[length:var(--app-font-size-auxiliary)] text-[var(--app-muted-foreground)]">
              第 {index + 1} 次修改
            </div>
          ) : null}
          <ReviewDiff diff={diff} />
        </div>
      ))}
    </div>
  );
}

export function ConversationReviewWorkspace({
  agentClient,
  conversationId,
  runId,
  active,
  requestedFile,
  projectId,
  projectRootPath,
  onOpenFile,
}: {
  agentClient: AgentClient;
  conversationId: string;
  runId: string | null;
  active: boolean;
  requestedFile: { path: string; requestId: string } | null;
  projectId?: string | null | undefined;
  projectRootPath?: string | null | undefined;
  onOpenFile?: ((path: string) => void) | undefined;
}): ReactElement {
  const [files, setFiles] = useState<ReviewedFileChange[]>([]);
  const [error, setError] = useState<string | null>(null);
  const [loaded, setLoaded] = useState(false);
  const [revision, setRevision] = useState(0);
  const [contextMenu, setContextMenu] = useState<WorkspaceFileContextMenuTarget | null>(null);
  const requestedPath = requestedFile?.path;
  const requestId = requestedFile?.requestId;
  const [expandedRequestId, setExpandedRequestId] = useState(requestId);
  const [expanded, setExpanded] = useState<ReadonlySet<string>>(() => new Set(requestedPath === undefined ? [] : [requestedPath]));
  if (expandedRequestId !== requestId) {
    setExpandedRequestId(requestId);
    if (requestedPath !== undefined) setExpanded(current => new Set([...current, requestedPath]));
  }
  const rows = useRef(new Map<string, HTMLElement>());
  const locatedRequest = useRef<string | undefined>(undefined);

  useEffect(() => {
    if (!active) return;
    let disposed = false;
    let reading = false;
    let pending = false;
    const refresh = async (): Promise<void> => {
      if (reading) { pending = true; return; }
      reading = true;
      try {
        const pages: ConversationTimelineItem[][] = [];
        let beforeSequence: number | undefined;
        do {
          const page = await agentClient.listConversationTimelinePage({
            conversationId, reviewRunId: runId, limit: 120,
            ...(beforeSequence === undefined ? {} : { beforeSequence }),
          });
          if (disposed) return;
          pages.push(page.items);
          const next = page.nextBeforeSequence;
          if (!page.hasMore || next === null || (beforeSequence !== undefined && next >= beforeSequence)) break;
          beforeSequence = next;
        } while (!disposed);
        const next = collectFileChangeReview(pages.reverse().flat());
        setFiles(next); setError(null); setLoaded(true);
        setExpanded(current => current.size > 0 || next[0] === undefined ? current : new Set([next[0].path]));
      } catch (cause) {
        if (!disposed) { setError(getUserErrorMessage(cause, "无法读取对话变更。")); setLoaded(true); }
      } finally {
        reading = false;
        if (!disposed && pending) { pending = false; void refresh(); }
      }
    };
    void refresh();
    const unsubscribe = agentClient.onConversationRunEvent(event => {
      if (event.type === "run.finished"
        || (event.type === "tool.completed" && (event.tool.diff != null || event.fileChange))
        || (event.type === "tool.activity" && event.activity === "completed" && event.fileChange)) {
        if (event.conversationId === conversationId && (runId === null || event.runId === runId)) void refresh();
      }
    });
    return () => { disposed = true; unsubscribe(); };
  }, [active, agentClient, conversationId, revision, runId]);

  useLayoutEffect(() => {
    if (!active || requestedPath === undefined || locatedRequest.current === requestId
      || !files.some(file => file.path === requestedPath)) return;
    rows.current.get(requestedPath)?.scrollIntoView({ block: "start" });
    locatedRequest.current = requestId;
  }, [active, files, requestedPath, requestId]);

  const additions = files.reduce((total, file) => total + file.additions, 0);
  const deletions = files.reduce((total, file) => total + file.deletions, 0);
  const singleExpandedPath = expanded.size === 1 ? Array.from(expanded)[0] : undefined;

  return <section aria-label="对话文件审阅" className="flex h-full min-h-0 min-w-0 flex-1 flex-col bg-[var(--app-panel)] text-[var(--app-foreground)]">
    <header className="flex shrink-0 items-center gap-[5px] border-b border-[var(--app-border)] px-3 py-2 text-[length:var(--app-font-size-control)]">
      <FileDiff size={14} className="shrink-0" /><strong className="min-w-0 flex-1">本轮变更 · {files.length} 个文件</strong>
      <span className="text-[var(--app-status-success-fg)]">+{additions}</span><span className="text-[var(--app-destructive)]">-{deletions}</span>
      <IconButton label="刷新对话变更" size="compact" onClick={() => setRevision(value => value + 1)}><RefreshCw size={14} /></IconButton>
    </header>
    {error === null ? null : <p role="alert" className="m-0 p-2 text-[length:var(--app-font-size-body)] text-[var(--app-destructive)]">{error}</p>}
    <div className="flex min-h-0 flex-1 flex-col overflow-auto">
      {files.length === 0 ? loaded ? <p className="p-3 text-[length:var(--app-font-size-body)] text-[var(--app-muted-foreground)]">本轮没有可显示的文件变更。</p> : <LoadingState label="正在读取变更…" className="h-full" /> : null}
      {files.map(file => {
        const isExpanded = expanded.has(file.path);
        const fillAvailableHeight = isExpanded && singleExpandedPath === file.path;
        return (
          <article
            key={file.path}
            data-review-file={file.path}
            ref={element => { if (element === null) rows.current.delete(file.path); else rows.current.set(file.path, element); }}
            className={fillAvailableHeight ? "flex min-h-0 min-w-0 flex-1 flex-col border-b border-[var(--app-border)]" : "min-w-0 border-b border-[var(--app-border)]"}
          >
            <div
              className="flex w-full shrink-0 items-center gap-[4px] px-2 py-1 hover:bg-[var(--app-hover)]"
              onContextMenu={(event) => {
                event.preventDefault();
                event.stopPropagation();
                setContextMenu({ inWorkspace: true, path: file.path, x: event.clientX, y: event.clientY });
              }}
            >
              <button
                type="button"
                aria-expanded={isExpanded}
                onClick={() => setExpanded(current => {
                  const next = new Set(current); if (next.has(file.path)) next.delete(file.path); else next.add(file.path); return next;
                })}
                className="flex min-w-0 flex-1 items-center gap-[6px] rounded-[var(--app-radius)] border-0 bg-transparent px-1 py-1 text-left text-[length:var(--app-font-size-control)] focus-visible:outline-2 focus-visible:outline-[var(--app-focus-ring)]"
              >
                {isExpanded ? <ChevronDown size={15} className="shrink-0" /> : <ChevronRight size={15} className="shrink-0" />}
                <FileTypeIcon path={file.path} size={15} className="shrink-0" />
                <TooltipAnchor content={file.path} delay={300} interactive>
                  <span className="min-w-0 flex-1 truncate">{file.path}</span>
                </TooltipAnchor>
                <span className="shrink-0 text-[var(--app-status-success-fg)]">+{file.additions}</span>
                <span className="shrink-0 text-[var(--app-destructive)]">-{file.deletions}</span>
              </button>
              {onOpenFile === undefined ? null : (
                <IconButton
                  label="在右侧打开原文件"
                  tooltip="在右侧打开原文件"
                  size="compact"
                  variant="quiet"
                  className="shrink-0"
                  onClick={() => onOpenFile(file.path)}
                >
                  <PanelRightOpen aria-hidden="true" size={15} />
                </IconButton>
              )}
            </div>
            {isExpanded ? (
              <ReviewedFileDiffList
                active={active}
                agentClient={agentClient}
                file={file}
                fillAvailableHeight={fillAvailableHeight}
              />
            ) : null}
          </article>
        );
      })}
    </div>
    <WorkspaceFileContextMenu
      ariaLabel="审阅文件菜单"
      agentClient={agentClient}
      onDismiss={() => setContextMenu(null)}
      onOpenFile={onOpenFile === undefined ? undefined : (path) => onOpenFile(path)}
      openFileLabel="在右侧打开原文件"
      projectId={projectId}
      projectRootPath={projectRootPath}
      target={contextMenu}
    />
  </section>;
}
