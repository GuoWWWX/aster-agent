import { IconButton } from "@agent/ui";
import { X } from "lucide-react";
import {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  type KeyboardEvent,
  type ReactElement,
} from "react";

import type { GitFileDiff, GitOperationInput, GitReviewSnapshot } from "@agent/protocol";

import { getUserErrorMessage, type AgentClient } from "@agent/client";
import type { GitReviewCache } from "./git-review-cache.js";
import { GitReviewChangesPane, GitReviewCommitPanel } from "./git-review-changes-pane.js";
import { GitReviewCreateBranchDialog, GitReviewDiffPane } from "./git-review-diff-pane.js";
import {
  DEFAULT_DIFF_CONTEXT_LINES,
  EXPANDED_DIFF_CONTEXT_LINES,
  extendGitChangeSelection,
  toggleGitChangeGroupSelection,
  toggleGitChangeSelection,
  type GitChangeKeyboardSelection,
} from "./git-review-selection.js";
import { GitReviewToolbar } from "./git-review-toolbar.js";

import "./git-review-workspace.css";

export {
  EXPANDED_DIFF_CONTEXT_LINES,
  allGitChangePathsSelected,
  clampCommitPanelHeight,
  extendGitChangeSelection,
  toggleGitChangeGroupSelection,
  toggleGitChangeSelection,
  type GitChangeKeyboardSelection,
} from "./git-review-selection.js";

type ReviewDialog = "branch" | null;

/** Coordinates Git status, branch management, multi-file selection, diff viewing, and commits. */
export function GitReviewWorkspace({
  active,
  agentClient,
  gitReviewCache,
  projectId,
  requestedFile = null,
}: {
  active: boolean;
  agentClient: AgentClient;
  gitReviewCache: GitReviewCache;
  projectId: string;
  requestedFile?: { path: string; requestId: number } | null;
}): ReactElement {
  const [dialog, setDialog] = useState<ReviewDialog>(null);
  const [branchName, setBranchName] = useState("");
  const [branchPickerOpen, setBranchPickerOpen] = useState(false);
  const [branchMenu, setBranchMenu] = useState<string | null>(null);
  const [branchQuery, setBranchQuery] = useState("");
  const [branchStartPoint, setBranchStartPoint] = useState<string | null>(null);
  const [commitMessage, setCommitMessage] = useState("");
  const [diff, setDiff] = useState<GitFileDiff | null>(null);
  const [diffContextLines, setDiffContextLines] = useState(DEFAULT_DIFF_CONTEXT_LINES);
  const [error, setError] = useState<string | null>(null);
  const [isLoading, setIsLoading] = useState(() => gitReviewCache.peekSnapshot(projectId) === null);
  const [operation, setOperation] = useState<string | null>(null);
  const [keyboardSelection, setKeyboardSelection] = useState<GitChangeKeyboardSelection | null>(null);
  const [selectedPath, setSelectedPath] = useState<string | null>(null);
  const [selectedPaths, setSelectedPaths] = useState<Set<string>>(() => new Set());
  const [snapshot, setSnapshot] = useState<GitReviewSnapshot | null>(() => (
    gitReviewCache.peekSnapshot(projectId)
  ));
  const [toolbarMenuOpen, setToolbarMenuOpen] = useState(false);
  const [overlayOwner, setOverlayOwner] = useState({ active, projectId });
  if (overlayOwner.active !== active || overlayOwner.projectId !== projectId) {
    setOverlayOwner({ active, projectId });
    setBranchPickerOpen(false);
    setBranchMenu(null);
    setToolbarMenuOpen(false);
    setBranchQuery("");
    setDialog(null);
  }
  const [trackedExpanded, setTrackedExpanded] = useState(true);
  const [untrackedExpanded, setUntrackedExpanded] = useState(true);
  const commitMessageRef = useRef<HTMLTextAreaElement | null>(null);
  const diffRequestRef = useRef(0);
  const handledRequestedFileIdRef = useRef<number | null>(null);
  const selectedPathRef = useRef<string | null>(null);
  const workspaceRef = useRef<HTMLElement | null>(null);
  const changeButtonRefs = useRef(new Map<string, HTMLButtonElement>());

  const requestDiff = useCallback((
    path: string,
    contextLines = DEFAULT_DIFF_CONTEXT_LINES,
  ): Promise<GitFileDiff> => (
    gitReviewCache.getFileDiff(projectId, path, contextLines)
  ), [gitReviewCache, projectId]);

  const loadDiff = useCallback(async (
    path: string | null,
    contextLines = DEFAULT_DIFF_CONTEXT_LINES,
  ): Promise<void> => {
    const request = diffRequestRef.current + 1;
    diffRequestRef.current = request;
    selectedPathRef.current = path;
    setSelectedPath(path);
    setDiffContextLines(contextLines);
    if (path === null) {
      setDiff(null);
      return;
    }
    const cached = gitReviewCache.peekFileDiff(projectId, path, contextLines);
    setDiff(cached);
    if (cached !== null) return;
    try {
      const next = await requestDiff(path, contextLines);
      if (diffRequestRef.current === request) setDiff(next);
    } catch (reason) {
      if (diffRequestRef.current === request) {
        setError(getUserErrorMessage(reason, "无法读取文件差异。"));
      }
    }
  }, [gitReviewCache, projectId, requestDiff]);

  useEffect(() => {
    if (
      !active
      || requestedFile === null
      || handledRequestedFileIdRef.current === requestedFile.requestId
    ) return;
    handledRequestedFileIdRef.current = requestedFile.requestId;
    void loadDiff(requestedFile.path);
  }, [active, loadDiff, requestedFile]);

  const applySnapshot = useCallback((next: GitReviewSnapshot): void => {
    setSnapshot(next);
    setKeyboardSelection(null);
    setSelectedPaths((current) => {
      const availablePaths = new Set(next.changes.map((change) => change.path));
      const retainedPaths = new Set([...current].filter((path) => availablePaths.has(path)));
      return retainedPaths.size === current.size ? current : retainedPaths;
    });
    const currentPath = selectedPathRef.current;
    const path = currentPath !== null && next.changes.some((change) => change.path === currentPath)
      ? currentPath
      : null;
    void loadDiff(path);
  }, [loadDiff]);

  const toggleDiff = useCallback((path: string): void => {
    if (selectedPath === path) {
      diffRequestRef.current += 1;
      selectedPathRef.current = null;
      setSelectedPath(null);
      setDiff(null);
      setDiffContextLines(DEFAULT_DIFF_CONTEXT_LINES);
      return;
    }
    void loadDiff(path);
  }, [loadDiff, selectedPath]);

  const expandDiffContext = useCallback((): void => {
    if (selectedPath === null || diffContextLines >= EXPANDED_DIFF_CONTEXT_LINES) return;
    void loadDiff(selectedPath, EXPANDED_DIFF_CONTEXT_LINES);
  }, [diffContextLines, loadDiff, selectedPath]);

  const refresh = useCallback(async (): Promise<void> => {
    setIsLoading(true);
    setError(null);
    try {
      await gitReviewCache.refreshProject(projectId, { invalidateDiffs: true });
    } catch (reason) {
      setError(getUserErrorMessage(reason, "无法读取 Git 变更。"));
    } finally {
      setIsLoading(false);
    }
  }, [gitReviewCache, projectId]);

  const runOperation = useCallback(async (input: GitOperationInput): Promise<boolean> => {
    setOperation(input.action);
    setError(null);
    try {
      const next = await agentClient.runGitOperation(input);
      gitReviewCache.replaceSnapshot(projectId, next, { invalidateDiffs: true });
      return true;
    } catch (reason) {
      setError(getUserErrorMessage(reason, "Git 操作失败。"));
      return false;
    } finally {
      setOperation(null);
    }
  }, [agentClient, gitReviewCache, projectId]);

  useEffect(() => {
    if (!active) return;
    let disposed = false;
    let received: GitReviewSnapshot | null = null;
    const receive = (next: GitReviewSnapshot): void => {
      if (disposed || next === received) return;
      received = next;
      applySnapshot(next);
    };
    const unsubscribe = gitReviewCache.subscribe(projectId, receive);
    const load = (): void => {
      void gitReviewCache.warmProject(projectId).then(receive).catch((reason: unknown) => {
        if (!disposed) setError(getUserErrorMessage(reason, "无法读取 Git 变更。"));
      }).finally(() => {
        if (!disposed) setIsLoading(false);
      });
    };
    load();
    window.addEventListener("focus", load);
    return () => {
      disposed = true;
      unsubscribe();
      window.removeEventListener("focus", load);
    };
  }, [active, applySnapshot, gitReviewCache, projectId]);

  const trackedChanges = snapshot?.changes.filter((change) => !change.status.trim().includes("?")) ?? [];
  const untrackedChanges = snapshot?.changes.filter((change) => change.status.trim().includes("?")) ?? [];
  const selectedChangePaths = useMemo(
    () => snapshot?.changes.filter((change) => selectedPaths.has(change.path)).map((change) => change.path) ?? [],
    [selectedPaths, snapshot?.changes],
  );
  const additions = snapshot?.changes.reduce((total, change) => total + (change.additions ?? 0), 0) ?? 0;
  const deletions = snapshot?.changes.reduce((total, change) => total + (change.deletions ?? 0), 0) ?? 0;
  const isBusy = operation !== null;
  const selectedChange = snapshot?.changes.find((change) => change.path === selectedPath) ?? null;

  const focusCommitMessage = useCallback((): void => {
    setBranchPickerOpen(false);
    requestAnimationFrame(() => commitMessageRef.current?.focus());
  }, []);

  const openCreateBranchDialog = useCallback((startPoint: string | null = snapshot?.branch ?? null): void => {
    setBranchPickerOpen(false);
    setBranchMenu(null);
    setBranchName("");
    setBranchStartPoint(startPoint);
    setDialog("branch");
  }, [snapshot?.branch]);

  const submitCommit = useCallback(async (pushAfterCommit: boolean): Promise<void> => {
    const message = commitMessage.trim();
    if (message.length === 0 || selectedChangePaths.length === 0) return;
    const committed = await runOperation({ action: "commit", message, paths: selectedChangePaths, projectId });
    if (!committed) return;
    setCommitMessage("");
    setSelectedPaths(new Set());
    if (pushAfterCommit) await runOperation({ action: "push", projectId });
  }, [commitMessage, projectId, runOperation, selectedChangePaths]);

  const stageSelected = useCallback(async (paths: readonly string[]): Promise<void> => {
    if (paths.length === 0) return;
    await runOperation({ action: "stageFiles", paths: [...paths], projectId });
  }, [projectId, runOperation]);

  const untrackSelected = useCallback(async (paths: readonly string[]): Promise<void> => {
    if (paths.length === 0) return;
    await runOperation({ action: "untrackFiles", paths: [...paths], projectId });
  }, [projectId, runOperation]);

  const toggleChangeSelection = (path: string): void => {
    const wasSelected = selectedPaths.has(path);
    setKeyboardSelection(wasSelected ? null : {
      anchorPath: path,
      focusPath: path,
      initiallySelectedPaths: new Set(selectedPaths),
    });
    setSelectedPaths((current) => toggleGitChangeSelection(current, path));
  };

  const toggleChangeGroupSelection = (paths: readonly string[]): void => {
    setKeyboardSelection(null);
    setSelectedPaths((current) => toggleGitChangeGroupSelection(current, paths));
  };

  const handleChangeKeyboardSelection = (event: KeyboardEvent<HTMLElement>, path: string): void => {
    if (isBusy || !event.ctrlKey || (event.key !== "ArrowUp" && event.key !== "ArrowDown")) return;
    event.preventDefault();
    const groupPaths = (trackedChanges.some((change) => change.path === path)
      ? trackedChanges
      : untrackedChanges
    ).map((change) => change.path);
    const selection = extendGitChangeSelection(
      selectedPaths,
      groupPaths,
      path,
      event.key === "ArrowUp" ? -1 : 1,
      keyboardSelection,
    );
    setSelectedPaths(selection.selectedPaths);
    setKeyboardSelection(selection.keyboardSelection);
    if (selection.nextPath !== null) {
      const targetPath = selection.nextPath;
      requestAnimationFrame(() => changeButtonRefs.current.get(targetPath)?.focus());
    }
  };

  return (
    <section ref={workspaceRef} className="git-review-workspace flex h-full min-h-0 w-full flex-col bg-[var(--app-panel)]" aria-label="Git 审阅">
      <GitReviewToolbar
        active={active}
        branchMenu={branchMenu}
        branchPickerOpen={branchPickerOpen}
        branchQuery={branchQuery}
        isBusy={isBusy}
        isLoading={isLoading}
        snapshot={snapshot}
        toolbarMenuOpen={toolbarMenuOpen}
        onBranchMenuChange={setBranchMenu}
        onBranchPickerOpenChange={(open) => {
          setBranchPickerOpen(open);
          if (!open) {
            setBranchMenu(null);
            setBranchQuery("");
          }
        }}
        onBranchQueryChange={setBranchQuery}
        onCopyBranchName={(name) => {
          void agentClient.writeClipboardText(name).catch((reason: unknown) => {
            setError(getUserErrorMessage(reason, "无法复制分支名称。"));
          });
        }}
        onFocusCommitMessage={focusCommitMessage}
        onOpenCreateBranchDialog={openCreateBranchDialog}
        onPull={() => void runOperation({ action: "pull", projectId })}
        onPush={() => void runOperation({ action: "push", projectId })}
        onRefresh={() => void refresh()}
        onSwitchBranch={(branch) => void runOperation({ action: "switchBranch", branch, projectId })}
        onToolbarMenuOpenChange={setToolbarMenuOpen}
      />

      {error !== null ? (
        <div className="mx-2.5 mt-2 flex items-start gap-1 rounded-[var(--app-radius)] bg-red-500/10 px-3 py-2 text-xs text-red-600 dark:text-red-400" role="alert">
          <span className="min-w-0 flex-1 break-words">{error}</span>
          <IconButton className="shrink-0" label="关闭错误提示" size="compact" onClick={() => setError(null)}><X aria-hidden="true" size={14} /></IconButton>
        </div>
      ) : null}

      {snapshot !== null && !snapshot.isRepository ? (
        <div className="grid flex-1 place-items-center px-6 text-center text-sm text-[var(--app-muted-foreground)]">
          当前项目目录不是 Git 仓库。
        </div>
      ) : (
        <div className="git-review-content flex min-h-0 flex-1 flex-col">
          <div className="git-review-main min-h-0 flex-1">
            <GitReviewChangesPane
              additions={additions}
              changeButtonRefs={changeButtonRefs}
              deletions={deletions}
              diff={diff}
              diffContextLines={diffContextLines}
              isBusy={isBusy}
              isLoading={isLoading}
              selectedPath={selectedPath}
              focusPath={keyboardSelection?.focusPath ?? selectedPath}
              selectedPaths={selectedPaths}
              snapshot={snapshot}
              trackedChanges={trackedChanges}
              trackedExpanded={trackedExpanded}
              untrackedChanges={untrackedChanges}
              untrackedExpanded={untrackedExpanded}
              onChangeKeyboardSelection={handleChangeKeyboardSelection}
              onExpandDiffContext={expandDiffContext}
              onStageSelected={(paths) => void stageSelected(paths)}
              onToggleChangeGroupSelection={toggleChangeGroupSelection}
              onToggleChangeSelection={toggleChangeSelection}
              onToggleDiff={toggleDiff}
              onToggleTrackedExpanded={() => setTrackedExpanded((value) => !value)}
              onToggleUntrackedExpanded={() => setUntrackedExpanded((value) => !value)}
              onUntrackSelected={(paths) => void untrackSelected(paths)}
            />
            <GitReviewDiffPane
              agentClient={agentClient}
              diff={diff}
              expandedContext={diffContextLines >= EXPANDED_DIFF_CONTEXT_LINES}
              selectedChange={selectedChange}
              selectedPath={selectedPath}
              onExpandContext={expandDiffContext}
            />
          </div>
          <GitReviewCommitPanel
            branch={snapshot?.branch ?? null}
            commitMessage={commitMessage}
            commitMessageRef={commitMessageRef}
            isBusy={isBusy}
            selectedCount={selectedChangePaths.length}
            workspaceRef={workspaceRef}
            onCommitMessageChange={setCommitMessage}
            onSubmitCommit={(pushAfterCommit) => void submitCommit(pushAfterCommit)}
          />
        </div>
      )}

      <GitReviewCreateBranchDialog
        branchName={branchName}
        branchStartPoint={branchStartPoint}
        branches={snapshot?.branches ?? []}
        isBusy={isBusy}
        open={active && dialog === "branch"}
        onBranchNameChange={setBranchName}
        onBranchStartPointChange={setBranchStartPoint}
        onCreateBranch={() => void runOperation({
          action: "createBranch",
          branch: branchName,
          projectId,
          ...(branchStartPoint === null ? {} : { startPoint: branchStartPoint }),
        }).then((ok) => {
          if (ok) {
            setBranchName("");
            setBranchStartPoint(null);
            setDialog(null);
          }
        })}
        onOpenChange={(open) => setDialog(open ? "branch" : null)}
      />
    </section>
  );
}
