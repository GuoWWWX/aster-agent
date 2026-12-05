import { Button, IconButton, LoadingState, TooltipAnchor } from "@agent/ui";
import { ChevronDown, ChevronRight, GitBranch, Minus, Plus } from "lucide-react";
import {
  useCallback,
  useEffect,
  useRef,
  useState,
  type KeyboardEvent,
  type PointerEvent as ReactPointerEvent,
  type ReactElement,
  type RefObject,
} from "react";

import type { GitFileDiff, GitReviewSnapshot, GitWorkingTreeChange } from "@agent/protocol";

import { FileTypeIcon } from "@/shared/ui/file-type-icon.js";
import { cn } from "../../lib/cn.js";
import { DiffViewer } from "./git-review-diff-pane.js";
import {
  COMMIT_PANEL_DEFAULT_HEIGHT,
  COMMIT_PANEL_MIN_HEIGHT,
  COMMIT_PANEL_MIN_REVIEW_HEIGHT,
  EXPANDED_DIFF_CONTEXT_LINES,
  allGitChangePathsSelected,
  changeLabel,
  changeLabelTone,
  clampCommitPanelHeight,
  splitPath,
} from "./git-review-selection.js";

/** Renders the working-tree tracked and untracked change groups with multi-select and inline diffs. */
export function GitReviewChangesPane({
  additions,
  changeButtonRefs,
  deletions,
  diff,
  diffContextLines,
  isBusy,
  isLoading,
  selectedPath,
  selectedPaths,
  snapshot,
  trackedChanges,
  trackedExpanded,
  untrackedChanges,
  untrackedExpanded,
  onChangeKeyboardSelection,
  onExpandDiffContext,
  onStageSelected,
  onToggleChangeGroupSelection,
  onToggleChangeSelection,
  onToggleDiff,
  onToggleTrackedExpanded,
  onToggleUntrackedExpanded,
  onUntrackSelected,
}: {
  additions: number;
  changeButtonRefs: RefObject<Map<string, HTMLButtonElement>>;
  deletions: number;
  diff: GitFileDiff | null;
  diffContextLines: number;
  isBusy: boolean;
  isLoading: boolean;
  selectedPath: string | null;
  selectedPaths: ReadonlySet<string>;
  snapshot: GitReviewSnapshot | null;
  trackedChanges: readonly GitWorkingTreeChange[];
  trackedExpanded: boolean;
  untrackedChanges: readonly GitWorkingTreeChange[];
  untrackedExpanded: boolean;
  onChangeKeyboardSelection: (event: KeyboardEvent<HTMLElement>, path: string) => void;
  onExpandDiffContext: () => void;
  onStageSelected: (paths: readonly string[]) => void;
  onToggleChangeGroupSelection: (paths: readonly string[]) => void;
  onToggleChangeSelection: (path: string) => void;
  onToggleDiff: (path: string) => void;
  onToggleTrackedExpanded: () => void;
  onToggleUntrackedExpanded: () => void;
  onUntrackSelected: (paths: readonly string[]) => void;
}): ReactElement {
  const selectedTrackedPaths = trackedChanges.filter((change) => selectedPaths.has(change.path)).map((change) => change.path);
  const selectedUntrackedPaths = untrackedChanges.filter((change) => selectedPaths.has(change.path)).map((change) => change.path);
  const allTrackedSelected = allGitChangePathsSelected(selectedPaths, trackedChanges.map((change) => change.path));
  const allUntrackedSelected = allGitChangePathsSelected(selectedPaths, untrackedChanges.map((change) => change.path));

  const renderChange = (change: GitWorkingTreeChange): ReactElement => {
    const path = splitPath(change.path);
    const expanded = selectedPath === change.path;
    const selected = selectedPaths.has(change.path);
    return (
      <div className="border-b border-[var(--app-border)] last:border-b-0" key={`${change.status}:${change.path}`}>
        <div
          className={cn(
            "group flex min-w-0 items-center gap-0 rounded-[var(--app-radius)] px-1 py-1 text-left hover:bg-[var(--app-hover)]",
            expanded && "bg-[var(--app-selection)] text-[var(--app-selection-foreground)]",
          )}
        >
          <IconButton
            className="size-6"
            label={expanded ? `收起 ${change.path}` : `展开 ${change.path}`}
            onClick={() => onToggleDiff(change.path)}
          >
            {expanded
              ? <ChevronDown aria-hidden="true" size={15} />
              : <ChevronRight aria-hidden="true" size={15} />}
          </IconButton>
          <input
            aria-label={selected ? `取消选择 ${change.path}` : `选择 ${change.path}`}
            checked={selected}
            className="ml-0.5 size-3 shrink-0 cursor-pointer accent-[var(--app-accent)] disabled:cursor-default"
            disabled={isBusy}
            type="checkbox"
            onChange={() => onToggleChangeSelection(change.path)}
            onKeyDown={(event) => onChangeKeyboardSelection(event, change.path)}
          />
          <button
            className="ml-2 flex min-w-0 flex-1 items-center gap-2 py-1 text-left outline-none focus-visible:ring-2 focus-visible:ring-[var(--app-focus-ring)]"
            ref={(element) => {
              if (element === null) changeButtonRefs.current.delete(change.path);
              else changeButtonRefs.current.set(change.path, element);
            }}
            type="button"
            onClick={(event) => {
              if (event.ctrlKey) {
                onToggleChangeSelection(change.path);
                return;
              }
              onToggleDiff(change.path);
            }}
            onKeyDown={(event) => onChangeKeyboardSelection(event, change.path)}
          >
            <FileTypeIcon className="shrink-0" path={change.path} size={16} />
            <TooltipAnchor content={change.path}>
              <span className="min-w-0 flex-1 truncate text-xs font-medium">{path.name}</span>
            </TooltipAnchor>
            {path.directory.length > 0 ? (
              <span className="git-review-change-directory min-w-0 max-w-[42%] truncate text-[length:var(--app-font-size-caption)] text-[var(--app-muted-foreground)]">{path.directory}</span>
            ) : null}
            <span className={cn("git-review-change-status shrink-0 text-[length:var(--app-font-size-caption)] font-medium", changeLabelTone(change))}>
              {changeLabel(change)}
            </span>
          </button>
          <span className="flex shrink-0 items-center gap-1.5 px-1 text-[length:var(--app-font-size-caption)]">
            {change.additions === null || change.deletions === null ? (
              <span className="text-[var(--app-muted-foreground)]">二进制</span>
            ) : (
              <>
                <span className="text-emerald-600 dark:text-emerald-400">+{change.additions}</span>
                <span className="text-red-600 dark:text-red-400">-{change.deletions}</span>
              </>
            )}
          </span>
        </div>
        {expanded ? (
          <div className="git-review-inline-diff">
            <DiffViewer
              diff={diff}
              expandedContext={diffContextLines >= EXPANDED_DIFF_CONTEXT_LINES}
              selectedPath={selectedPath}
              onExpandContext={onExpandDiffContext}
            />
          </div>
        ) : null}
      </div>
    );
  };

  return (
    <div className="git-review-change-pane min-h-0 flex-1 overflow-auto p-1.5">
      {snapshot === null || snapshot.changes.length === 0 ? (
        <div className="grid h-full place-items-center px-4 text-center text-xs text-[var(--app-muted-foreground)]">
          {isLoading ? <LoadingState label="正在读取变更…" className="w-full" /> : "工作区没有未提交变更"}
        </div>
      ) : (
        <div>
          <div className="flex h-9 items-center gap-1 px-1">
            <strong className="text-xs font-semibold">更改</strong>
            <span className="text-[length:var(--app-font-size-caption)] text-[var(--app-muted-foreground)]">{snapshot.changes.length} 个文件</span>
            <span className="ml-auto flex items-center gap-1.5 pr-1 text-[length:var(--app-font-size-caption)]">
              <span className="text-emerald-600 dark:text-emerald-400">+{additions}</span>
              <span className="text-red-600 dark:text-red-400">-{deletions}</span>
            </span>
          </div>
          <div className="ml-3 border-l border-[var(--app-border)] pl-1">
            {trackedChanges.length > 0 ? (
              <section aria-label="已跟踪更改">
                <div className="flex h-8 items-center gap-1">
                  <IconButton
                    className="size-6"
                    label={trackedExpanded ? "收起已跟踪更改" : "展开已跟踪更改"}
                    onClick={onToggleTrackedExpanded}
                  >
                    {trackedExpanded ? <ChevronDown aria-hidden="true" size={15} /> : <ChevronRight aria-hidden="true" size={15} />}
                  </IconButton>
                  <input
                    aria-label={allTrackedSelected ? "取消选择已跟踪更改" : "选择全部已跟踪更改"}
                    checked={allTrackedSelected}
                    className="ml-0.5 size-3 shrink-0 cursor-pointer accent-[var(--app-accent)] disabled:cursor-default"
                    disabled={isBusy}
                    ref={(element) => {
                      if (element !== null) element.indeterminate = selectedTrackedPaths.length > 0 && !allTrackedSelected;
                    }}
                    type="checkbox"
                    onChange={() => onToggleChangeGroupSelection(trackedChanges.map((change) => change.path))}
                  />
                  <button
                    className="ml-1 flex h-full min-w-0 flex-1 items-center gap-1 rounded-[var(--app-radius)] px-1 text-left text-xs font-medium hover:bg-[var(--app-hover)] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--app-focus-ring)]"
                    type="button"
                    onClick={onToggleTrackedExpanded}
                  >
                    <span>已跟踪更改</span>
                    <span className="text-[length:var(--app-font-size-caption)] font-normal text-[var(--app-muted-foreground)]">{trackedChanges.length} 个文件</span>
                  </button>
                  <IconButton
                    className="size-6 shrink-0"
                    disabled={isBusy || selectedTrackedPaths.length === 0}
                    label="取消跟踪已选文件（保留本地文件）"
                    onClick={() => onUntrackSelected(selectedTrackedPaths)}
                  >
                    <Minus aria-hidden="true" size={14} />
                  </IconButton>
                </div>
                {trackedExpanded ? <div className="ml-3">{trackedChanges.map(renderChange)}</div> : null}
              </section>
            ) : null}
            {untrackedChanges.length > 0 ? (
              <section aria-label="未跟踪文件">
                <div className="flex h-8 items-center gap-1">
                  <IconButton
                    className="size-6"
                    label={untrackedExpanded ? "收起未跟踪文件" : "展开未跟踪文件"}
                    onClick={onToggleUntrackedExpanded}
                  >
                    {untrackedExpanded ? <ChevronDown aria-hidden="true" size={15} /> : <ChevronRight aria-hidden="true" size={15} />}
                  </IconButton>
                  <input
                    aria-label={allUntrackedSelected ? "取消选择未跟踪文件" : "选择全部未跟踪文件"}
                    checked={allUntrackedSelected}
                    className="ml-0.5 size-3 shrink-0 cursor-pointer accent-[var(--app-accent)] disabled:cursor-default"
                    disabled={isBusy}
                    ref={(element) => {
                      if (element !== null) element.indeterminate = selectedUntrackedPaths.length > 0 && !allUntrackedSelected;
                    }}
                    type="checkbox"
                    onChange={() => onToggleChangeGroupSelection(untrackedChanges.map((change) => change.path))}
                  />
                  <button
                    className="ml-1 flex h-full min-w-0 flex-1 items-center gap-1 rounded-[var(--app-radius)] px-1 text-left text-xs font-medium hover:bg-[var(--app-hover)] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--app-focus-ring)]"
                    type="button"
                    onClick={onToggleUntrackedExpanded}
                  >
                    <span>未跟踪文件</span>
                    <span className="text-[length:var(--app-font-size-caption)] font-normal text-[var(--app-muted-foreground)]">{untrackedChanges.length} 个文件</span>
                  </button>
                  <IconButton
                    className="size-6 shrink-0"
                    disabled={isBusy || selectedUntrackedPaths.length === 0}
                    label="跟踪并暂存已选文件"
                    onClick={() => onStageSelected(selectedUntrackedPaths)}
                  >
                    <Plus aria-hidden="true" size={14} />
                  </IconButton>
                </div>
                {untrackedExpanded ? <div className="ml-3">{untrackedChanges.map(renderChange)}</div> : null}
              </section>
            ) : null}
          </div>
        </div>
      )}
    </div>
  );
}

/** Renders the resizable commit message card and commit/push actions. */
export function GitReviewCommitPanel({
  branch,
  commitMessage,
  commitMessageRef,
  isBusy,
  selectedCount,
  workspaceRef,
  onCommitMessageChange,
  onSubmitCommit,
}: {
  branch: string | null;
  commitMessage: string;
  commitMessageRef: RefObject<HTMLTextAreaElement | null>;
  isBusy: boolean;
  selectedCount: number;
  workspaceRef: RefObject<HTMLElement | null>;
  onCommitMessageChange: (value: string) => void;
  onSubmitCommit: (pushAfterCommit: boolean) => void;
}): ReactElement {
  const [commitPanelHeight, setCommitPanelHeight] = useState(COMMIT_PANEL_DEFAULT_HEIGHT);
  const [isCommitPanelResizing, setIsCommitPanelResizing] = useState(false);
  const resizeCleanupRef = useRef<(() => void) | null>(null);

  useEffect(() => () => resizeCleanupRef.current?.(), []);

  const getMaxHeight = useCallback((): number => (
    clampCommitPanelHeight(
      Number.POSITIVE_INFINITY,
      workspaceRef.current?.clientHeight ?? COMMIT_PANEL_DEFAULT_HEIGHT + COMMIT_PANEL_MIN_REVIEW_HEIGHT,
    )
  ), [workspaceRef]);

  const setClampedHeight = useCallback((height: number): void => {
    setCommitPanelHeight(clampCommitPanelHeight(
      height,
      workspaceRef.current?.clientHeight ?? COMMIT_PANEL_DEFAULT_HEIGHT + COMMIT_PANEL_MIN_REVIEW_HEIGHT,
    ));
  }, [workspaceRef]);

  const handleResizePointerDown = useCallback((event: ReactPointerEvent<HTMLDivElement>): void => {
    if (event.button !== 0) return;
    event.preventDefault();
    const originY = event.clientY;
    const baseHeight = commitPanelHeight;
    event.currentTarget.setPointerCapture(event.pointerId);
    setIsCommitPanelResizing(true);

    const stop = (): void => {
      window.removeEventListener("pointermove", move);
      window.removeEventListener("pointerup", stop);
      window.removeEventListener("pointercancel", stop);
      resizeCleanupRef.current = null;
      setIsCommitPanelResizing(false);
    };
    const move = (moveEvent: PointerEvent): void => {
      setClampedHeight(baseHeight - (moveEvent.clientY - originY));
    };

    resizeCleanupRef.current?.();
    resizeCleanupRef.current = stop;
    window.addEventListener("pointermove", move);
    window.addEventListener("pointerup", stop);
    window.addEventListener("pointercancel", stop);
  }, [commitPanelHeight, setClampedHeight]);

  const handleResizeKeyDown = useCallback((event: KeyboardEvent<HTMLDivElement>): void => {
    const step = 16;
    if (event.key === "Home") { event.preventDefault(); setClampedHeight(COMMIT_PANEL_MIN_HEIGHT); return; }
    if (event.key === "End") { event.preventDefault(); setClampedHeight(getMaxHeight()); return; }
    if (event.key === "ArrowUp") { event.preventDefault(); setClampedHeight(commitPanelHeight + step); return; }
    if (event.key === "ArrowDown") { event.preventDefault(); setClampedHeight(commitPanelHeight - step); }
  }, [commitPanelHeight, getMaxHeight, setClampedHeight]);

  const canCommit = selectedCount > 0 && commitMessage.trim().length > 0 && !isBusy;

  return (
    <>
      <div
        aria-label="调整提交卡片高度"
        aria-orientation="horizontal"
        className={cn(
          "git-review-commit-resizer group relative mx-[5px] h-[5px] flex-none cursor-row-resize outline-none focus-visible:bg-[var(--app-focus-ring)]/20",
          isCommitPanelResizing && "bg-[var(--app-accent)]/30",
        )}
        role="separator"
        tabIndex={0}
        onKeyDown={handleResizeKeyDown}
        onPointerDown={handleResizePointerDown}
      >
        <span aria-hidden="true" className="pointer-events-none absolute inset-x-0 top-1/2 h-px -translate-y-1/2 bg-[var(--app-accent)] opacity-0 group-hover:opacity-100 group-focus-visible:opacity-100" />
      </div>
      <footer
        className="git-review-commit-panel mx-[5px] mb-[5px] flex flex-none flex-col overflow-hidden rounded-[var(--app-radius)] border border-[var(--app-border)] bg-[var(--app-panel)] p-2.5"
        style={{ height: `${commitPanelHeight}px` }}
      >
        <div className="flex h-8 flex-none items-center gap-2 text-[length:var(--app-font-size-caption)] text-[var(--app-muted-foreground)]">
          <GitBranch aria-hidden="true" size={14} />
          <span className="min-w-0 flex-1 truncate">提交到 {branch ?? "当前分支"}</span>
          <span className="shrink-0">已选择 {selectedCount} 个文件</span>
        </div>
        <label className="sr-only" htmlFor="git-review-commit-message">提交说明</label>
        <textarea
          id="git-review-commit-message"
          ref={commitMessageRef}
          className="min-h-20 w-full flex-1 resize-none rounded-[var(--app-radius)] border border-[var(--app-border)] bg-[var(--app-background)] p-2 text-xs outline-none placeholder:text-[var(--app-muted-foreground)] focus-visible:ring-2 focus-visible:ring-[var(--app-focus-ring)]"
          placeholder="提交说明"
          value={commitMessage}
          onChange={(event) => onCommitMessageChange(event.target.value)}
        />
        <div className="mt-2 flex items-center gap-2">
          <Button variant="primary" disabled={!canCommit} onClick={() => onSubmitCommit(false)}>
            提交
          </Button>
          <Button variant="outline" disabled={!canCommit || branch === null} onClick={() => onSubmitCommit(true)}>
            提交并推送
          </Button>
        </div>
      </footer>
    </>
  );
}
