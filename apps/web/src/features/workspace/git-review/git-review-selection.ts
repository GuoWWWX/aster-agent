import type { GitWorkingTreeChange } from "@agent/protocol";

export type GitChangeKeyboardSelection = {
  anchorPath: string;
  focusPath: string;
  initiallySelectedPaths: ReadonlySet<string>;
};

export const DEFAULT_DIFF_CONTEXT_LINES = 3;
export const EXPANDED_DIFF_CONTEXT_LINES = 120;
export const COMMIT_PANEL_DEFAULT_HEIGHT = 208;
export const COMMIT_PANEL_MIN_HEIGHT = 155;
export const COMMIT_PANEL_MIN_REVIEW_HEIGHT = 150;
export const COMMIT_PANEL_MAX_HEIGHT = 480;

/** Clamps the commit card height so both the change list and commit box remain usable. */
export function clampCommitPanelHeight(height: number, workspaceHeight: number): number {
  const max = Math.max(
    COMMIT_PANEL_MIN_HEIGHT,
    Math.min(COMMIT_PANEL_MAX_HEIGHT, workspaceHeight - COMMIT_PANEL_MIN_REVIEW_HEIGHT),
  );
  return Math.min(max, Math.max(COMMIT_PANEL_MIN_HEIGHT, Math.round(height)));
}

/** Toggles selection for a single changed file path without disturbing other selections. */
export function toggleGitChangeSelection(
  selectedPaths: ReadonlySet<string>,
  path: string,
): Set<string> {
  const next = new Set(selectedPaths);
  if (next.has(path)) next.delete(path);
  else next.add(path);
  return next;
}

/** Returns true when every path in the group is currently selected. */
export function allGitChangePathsSelected(
  selectedPaths: ReadonlySet<string>,
  paths: readonly string[],
): boolean {
  return paths.length > 0 && paths.every((path) => selectedPaths.has(path));
}

/** Toggles all paths in a change group on or off together. */
export function toggleGitChangeGroupSelection(
  selectedPaths: ReadonlySet<string>,
  paths: readonly string[],
): Set<string> {
  const next = new Set(selectedPaths);
  const selectAll = !allGitChangePathsSelected(selectedPaths, paths);
  for (const path of paths) {
    if (selectAll) next.add(path);
    else next.delete(path);
  }
  return next;
}

/** Extends or retracts Ctrl+Arrow range selection within a single change group. */
export function extendGitChangeSelection(
  selectedPaths: ReadonlySet<string>,
  groupPaths: readonly string[],
  path: string,
  direction: -1 | 1,
  keyboardSelection: GitChangeKeyboardSelection | null,
): {
  keyboardSelection: GitChangeKeyboardSelection;
  nextPath: string | null;
  selectedPaths: Set<string>;
} {
  const currentIndex = groupPaths.indexOf(path);
  const canContinueSelection = keyboardSelection !== null
    && keyboardSelection.focusPath === path
    && groupPaths.includes(keyboardSelection.anchorPath)
    && groupPaths.includes(keyboardSelection.focusPath);
  const currentSelection = canContinueSelection
    ? keyboardSelection
    : {
        anchorPath: path,
        focusPath: path,
        initiallySelectedPaths: new Set(selectedPaths),
      };
  if (currentIndex === -1) {
    return {
      keyboardSelection: currentSelection,
      nextPath: null,
      selectedPaths: new Set(selectedPaths),
    };
  }

  const nextPath = groupPaths[currentIndex + direction] ?? null;
  if (nextPath === null) {
    return {
      keyboardSelection: currentSelection,
      nextPath: null,
      selectedPaths: new Set(selectedPaths),
    };
  }

  const anchorIndex = groupPaths.indexOf(currentSelection.anchorPath);
  const rangePaths = (start: number, end: number): readonly string[] => groupPaths.slice(
    Math.min(start, end),
    Math.max(start, end) + 1,
  );
  const previousRange = rangePaths(anchorIndex, currentIndex);
  const nextRange = new Set(rangePaths(anchorIndex, currentIndex + direction));
  const nextSelectedPaths = new Set(selectedPaths);
  for (const candidate of previousRange) {
    if (!nextRange.has(candidate) && !currentSelection.initiallySelectedPaths.has(candidate)) {
      nextSelectedPaths.delete(candidate);
    }
  }
  for (const candidate of nextRange) nextSelectedPaths.add(candidate);
  return {
    keyboardSelection: { ...currentSelection, focusPath: nextPath },
    nextPath,
    selectedPaths: nextSelectedPaths,
  };
}

/** Formats a working-tree change status code into a localized badge label. */
export function changeLabel(change: GitWorkingTreeChange): string {
  const status = change.status.trim();
  if (status.includes("?")) return "新增";
  if (status.includes("D")) return "删除";
  if (status.includes("R")) return "重命名";
  if (status.includes("A")) return "新增";
  return "修改";
}

/** Returns the semantic foreground color class for a working-tree change status badge. */
export function changeLabelTone(change: GitWorkingTreeChange): string {
  const label = changeLabel(change);
  if (label === "新增") return "text-emerald-600 dark:text-emerald-400";
  if (label === "删除") return "text-red-600 dark:text-red-400";
  return "text-[var(--app-accent)]";
}

/** Splits a POSIX relative path into its parent directory and filename. */
export function splitPath(path: string): { directory: string; name: string } {
  const separator = path.lastIndexOf("/");
  return separator === -1
    ? { directory: "", name: path }
    : { directory: path.slice(0, separator), name: path.slice(separator + 1) };
}
