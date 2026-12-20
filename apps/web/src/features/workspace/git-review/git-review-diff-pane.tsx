import {
  Button,
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
  LoadingState,
  showMessage,
  TooltipAnchor,
} from "@agent/ui";
import { useRef, type ReactElement } from "react";

import type { GitFileDiff, GitReviewSnapshot, GitWorkingTreeChange } from "@agent/protocol";

import { createDiffPresentation, DiffView } from "../../../components/diff/diff-view.js";
import { TextSelectionOverlay } from "../../../components/selection/selection-action-popover.js";
import { fileBaseName } from "../../../components/selection/text-selection-actions.js";
import type { AgentClient } from "@agent/client";
import { useWorkbenchUiStore } from "../../../stores/workbench-ui-store.js";
import { FileTypeIcon } from "@/shared/ui/file-type-icon.js";
import { cn } from "@agent/ui";

async function copySelectedDiffText(
  agentClient: AgentClient | undefined,
  text: string,
): Promise<void> {
  try {
    if (agentClient !== undefined) {
      await agentClient.writeClipboardText(text);
    } else if (typeof navigator !== "undefined" && navigator.clipboard !== undefined) {
      await navigator.clipboard.writeText(text);
    } else {
      throw new Error("clipboard unavailable");
    }
    showMessage({ id: "selection-copy", title: "已复制到剪贴板", type: "success" });
  } catch {
    showMessage({ id: "selection-copy", title: "无法复制到剪贴板", type: "error" });
  }
}

/** Renders a single file diff inline or in the side-by-side preview pane. */
export function DiffViewer({
  agentClient,
  diff,
  expandedContext,
  onExpandContext,
  pane = false,
  selectedPath,
}: {
  agentClient?: AgentClient | undefined;
  diff: GitFileDiff | null;
  expandedContext: boolean;
  onExpandContext: () => void;
  pane?: boolean;
  selectedPath: string | null;
}): ReactElement {
  const diffBodyRef = useRef<HTMLDivElement | null>(null);
  const viewerClassName = cn(
    "git-review-diff-viewer border-t border-[var(--app-border)]",
    pane && "git-review-diff-viewer--pane",
  );
  if (selectedPath === null) {
    return <></>;
  }
  if (diff === null) {
    return <LoadingState label="正在读取差异…" compact className={cn(viewerClassName, "h-20")} />;
  }
  if (diff.content.length === 0) {
    return <div className={cn(viewerClassName, "grid h-20 place-items-center text-xs text-[var(--app-muted-foreground)]")}>该文件没有可显示的文本差异</div>;
  }
  return (
    <div className={viewerClassName} ref={diffBodyRef}>
      <TextSelectionOverlay
        canSideAsk={false}
        containerRef={diffBodyRef}
        enabled
        sourceLabel={fileBaseName(selectedPath)}
        onCopy={(text) => copySelectedDiffText(agentClient, text)}
        onQuote={(text) => {
          useWorkbenchUiStore.getState().quoteTextToComposer({
            sourceDetail: selectedPath,
            sourceKind: "diff",
            sourceLabel: fileBaseName(selectedPath),
            text,
          });
        }}
      />
      <DiffView
        presentation={createDiffPresentation(diff.content)}
        {...(expandedContext ? {} : { onExpandContext })}
      />
      {diff.truncated ? <div className="px-3 py-2 text-xs text-amber-600">差异内容过大，已截断显示。</div> : null}
    </div>
  );
}

/** Renders the wide-layout right-side diff pane and header metadata. */
export function GitReviewDiffPane({
  agentClient,
  diff,
  expandedContext,
  selectedChange,
  selectedPath,
  onExpandContext,
}: {
  agentClient?: AgentClient | undefined;
  diff: GitFileDiff | null;
  expandedContext: boolean;
  selectedChange: GitWorkingTreeChange | null;
  selectedPath: string | null;
  onExpandContext: () => void;
}): ReactElement {
  return (
    <aside className="git-review-diff-pane min-h-0" aria-label="文件差异">
      <div className="flex h-9 min-w-0 flex-none items-center gap-2 border-b border-[var(--app-border)] px-2.5">
        {selectedChange === null ? (
          <span className="text-xs font-medium text-[var(--app-muted-foreground)]">文件差异</span>
        ) : (
          <>
            <FileTypeIcon className="shrink-0" path={selectedChange.path} size={16} />
            <TooltipAnchor content={selectedChange.path} delay={300} interactive>
              <span className="min-w-0 flex-1 truncate text-xs font-medium">{selectedChange.path}</span>
            </TooltipAnchor>
            {selectedChange.additions === null || selectedChange.deletions === null ? (
              <span className="shrink-0 text-[length:var(--app-font-size-caption)] text-[var(--app-muted-foreground)]">二进制</span>
            ) : (
              <span className="flex shrink-0 items-center gap-1.5 text-[length:var(--app-font-size-caption)]">
                <span className="text-emerald-600 dark:text-emerald-400">+{selectedChange.additions}</span>
                <span className="text-red-600 dark:text-red-400">-{selectedChange.deletions}</span>
              </span>
            )}
          </>
        )}
      </div>
      {selectedPath === null ? (
        <div className="grid min-h-0 flex-1 place-items-center px-5 text-center text-xs text-[var(--app-muted-foreground)]">
          从左侧选择文件查看差异
        </div>
      ) : (
        <DiffViewer
          agentClient={agentClient}
          diff={diff}
          expandedContext={expandedContext}
          pane
          selectedPath={selectedPath}
          onExpandContext={onExpandContext}
        />
      )}
    </aside>
  );
}

/** Modal dialog for creating and checking out a new Git branch. */
export function GitReviewCreateBranchDialog({
  branchName,
  branchStartPoint,
  branches,
  isBusy,
  open,
  onBranchNameChange,
  onBranchStartPointChange,
  onCreateBranch,
  onOpenChange,
}: {
  branchName: string;
  branchStartPoint: string | null;
  branches: GitReviewSnapshot["branches"];
  isBusy: boolean;
  open: boolean;
  onBranchNameChange: (value: string) => void;
  onBranchStartPointChange: (value: string | null) => void;
  onCreateBranch: () => void;
  onOpenChange: (open: boolean) => void;
}): ReactElement {
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="gap-4 p-4">
        <DialogHeader>
          <DialogTitle>新建分支</DialogTitle>
          <DialogDescription>未提交的修改会保留在工作区。</DialogDescription>
        </DialogHeader>
        <div className="grid gap-1.5">
          <label className="text-xs font-medium" htmlFor="git-review-branch-name">分支名称</label>
          <input
            autoFocus
            id="git-review-branch-name"
            className="h-8 rounded-[var(--app-radius)] border border-[var(--app-border)] bg-[var(--app-background)] px-2 text-xs outline-none placeholder:text-[var(--app-muted-foreground)] focus-visible:ring-2 focus-visible:ring-[var(--app-focus-ring)]"
            placeholder="例如 feature/settings-search"
            value={branchName}
            onChange={(event) => onBranchNameChange(event.target.value)}
          />
        </div>
        <div className="grid gap-1.5">
          <label className="text-xs font-medium" htmlFor="git-review-branch-start-point">起点</label>
          <select
            className="h-8 rounded-[var(--app-radius)] border border-[var(--app-border)] bg-[var(--app-background)] px-2 text-xs outline-none focus-visible:ring-2 focus-visible:ring-[var(--app-focus-ring)]"
            id="git-review-branch-start-point"
            value={branchStartPoint ?? ""}
            onChange={(event) => onBranchStartPointChange(event.target.value || null)}
          >
            {branches.map((branch) => <option key={branch.name} value={branch.name}>{branch.name}</option>)}
          </select>
        </div>
        <label className="flex items-center gap-2 text-xs">
          <input checked className="size-4 accent-[var(--app-accent)]" disabled type="checkbox" />
          创建后立即切换到新分支
        </label>
        <DialogFooter>
          <Button variant="outline" onClick={() => onOpenChange(false)}>
            取消
          </Button>
          <Button
            variant="primary"
            disabled={branchName.trim().length === 0 || isBusy}
            onClick={onCreateBranch}
          >
            创建分支
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
