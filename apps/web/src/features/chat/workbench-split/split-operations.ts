import { isFunctionTab } from "./workbench-tabs.js";
import { detachTabFromSourcePane, openTabInPane } from "./tab-operations.js";
import {
  findNodeInTree,
  findPane,
  nextPaneId,
  nextSplitId,
  normalizeSplitTree,
  splitNodeId,
  splitNodeWeight,
  totalPaneCount,
  withNodeWeight,
} from "./tree.js";
import {
  MAX_SPLIT_PANES,
  MIN_PANE_WEIGHT,
  type PaneDropZone,
  type SplitAxis,
  type SplitDirection,
  type WorkbenchPane,
  type WorkbenchSplitBranch,
  type WorkbenchSplitLayout,
  type WorkbenchSplitLeaf,
  type WorkbenchSplitNode,
} from "./types.js";

function replaceNodeWithBranch(
  node: WorkbenchSplitNode,
  targetNodeId: string,
  replacement: WorkbenchSplitBranch,
): WorkbenchSplitNode {
  if (splitNodeId(node) === targetNodeId) {
    return replacement;
  }
  if (node.kind === "pane") {
    return node;
  }
  let changed = false;
  const nextChildren = node.children.map((child) => {
    const nextChild = replaceNodeWithBranch(child, targetNodeId, replacement);
    if (nextChild !== child) changed = true;
    return nextChild;
  });
  return changed ? { ...node, children: nextChildren } : node;
}

export function splitNode(
  layout: WorkbenchSplitLayout,
  targetNodeId: string,
  direction: SplitDirection,
  tabId: string | null,
  options: { sourcePaneId?: string | undefined; keep?: boolean | undefined } = {},
): WorkbenchSplitLayout {
  const targetNode = findNodeInTree(layout.root, targetNodeId);
  if (targetNode === null) return layout;

  const keep = options.keep ?? true;
  const sourcePane = options.sourcePaneId === undefined
    ? null
    : findPane(layout, options.sourcePaneId);
  const shouldDetachSource = options.sourcePaneId !== undefined
    && tabId !== null
    && sourcePane !== null
    && (targetNode.kind === "split" || options.sourcePaneId !== targetNodeId || sourcePane.tabs.ids.length > 1);
  const willCloseSource = shouldDetachSource && sourcePane !== null && sourcePane.tabs.ids.length <= 1;

  if (totalPaneCount(layout) >= MAX_SPLIT_PANES && !willCloseSource) {
    if (targetNode.kind === "pane" && tabId !== null) {
      const opened = openTabInPane(layout, targetNodeId, tabId, { keep, focus: true });
      return shouldDetachSource
        ? detachTabFromSourcePane(opened, options.sourcePaneId, tabId, targetNodeId)
        : opened;
    }
    return layout;
  }

  const createdPane: WorkbenchPane = {
    id: nextPaneId(layout),
    tabs: {
      ids: tabId === null ? [] : [tabId],
      previewId: tabId !== null && !keep && !isFunctionTab(tabId) ? tabId : null,
    },
    activeTabId: tabId,
    weight: 0.5,
  };

  const axis: SplitAxis = direction === "left" || direction === "right" ? "horizontal" : "vertical";
  const createdLeaf: WorkbenchSplitLeaf = { kind: "pane", pane: createdPane };
  const existingNode = withNodeWeight(targetNode, 0.5);
  const branch: WorkbenchSplitBranch = {
    kind: "split",
    id: nextSplitId(layout),
    direction: axis,
    weight: splitNodeWeight(targetNode),
    children: direction === "left" || direction === "top"
      ? [createdLeaf, existingNode]
      : [existingNode, createdLeaf],
  };

  const replaced = replaceNodeWithBranch(layout.root, targetNodeId, branch);
  const normalized = normalizeSplitTree(replaced) ?? layout.root;
  const nextLayout: WorkbenchSplitLayout = {
    focusedPaneId: createdPane.id,
    root: withNodeWeight(normalized, 1),
  };
  return shouldDetachSource && tabId !== null
    ? detachTabFromSourcePane(nextLayout, options.sourcePaneId, tabId, createdPane.id)
    : nextLayout;
}

export function splitPane(
  layout: WorkbenchSplitLayout,
  targetPaneId: string,
  direction: SplitDirection,
  tabId: string | null,
  options: { sourcePaneId?: string | undefined; keep?: boolean | undefined } = {},
): WorkbenchSplitLayout {
  return splitNode(layout, targetPaneId, direction, tabId, options);
}

export function dropTabOnNode(
  layout: WorkbenchSplitLayout,
  targetNodeId: string,
  zone: PaneDropZone,
  tabId: string,
  sourcePaneId?: string,
): WorkbenchSplitLayout {
  if (zone !== "center") {
    return splitNode(layout, targetNodeId, zone, tabId, { sourcePaneId, keep: true });
  }
  const targetNode = findNodeInTree(layout.root, targetNodeId);
  if (targetNode?.kind !== "pane") return layout;
  const opened = openTabInPane(layout, targetNodeId, tabId, { keep: true, focus: true });
  if (sourcePaneId === undefined || sourcePaneId === targetNodeId) return opened;
  return detachTabFromSourcePane(opened, sourcePaneId, tabId, targetNodeId);
}

export function dropTabOnPane(
  layout: WorkbenchSplitLayout,
  targetPaneId: string,
  zone: PaneDropZone,
  tabId: string,
  sourcePaneId?: string,
): WorkbenchSplitLayout {
  return dropTabOnNode(layout, targetPaneId, zone, tabId, sourcePaneId);
}

function resizeBranchInNode(
  node: WorkbenchSplitNode,
  splitId: string,
  firstChildId: string,
  secondChildId: string,
  deltaRatio: number,
): WorkbenchSplitNode {
  if (node.kind === "pane") return node;
  if (node.id === splitId) {
    const firstIndex = node.children.findIndex((child) => splitNodeId(child) === firstChildId);
    const secondIndex = node.children.findIndex((child) => splitNodeId(child) === secondChildId);
    if (firstIndex < 0 || secondIndex < 0 || firstIndex === secondIndex) return node;
    const first = node.children[firstIndex]!;
    const second = node.children[secondIndex]!;
    const combined = splitNodeWeight(first) + splitNodeWeight(second);
    const minWeight = Math.min(MIN_PANE_WEIGHT, combined / 2);
    const nextFirst = Math.max(
      minWeight,
      Math.min(combined - minWeight, splitNodeWeight(first) + deltaRatio),
    );
    const nextSecond = combined - nextFirst;
    return {
      ...node,
      children: node.children.map((child, index) => (
        index === firstIndex
          ? withNodeWeight(child, nextFirst)
          : index === secondIndex
            ? withNodeWeight(child, nextSecond)
            : child
      )),
    };
  }

  let changed = false;
  const nextChildren = node.children.map((child) => {
    const nextChild = resizeBranchInNode(child, splitId, firstChildId, secondChildId, deltaRatio);
    if (nextChild !== child) changed = true;
    return nextChild;
  });
  return changed ? { ...node, children: nextChildren } : node;
}

export function resizeSplitChildren(
  layout: WorkbenchSplitLayout,
  splitId: string,
  firstChildId: string,
  secondChildId: string,
  deltaRatio: number,
): WorkbenchSplitLayout {
  if (!Number.isFinite(deltaRatio) || deltaRatio === 0) return layout;
  const nextRoot = resizeBranchInNode(layout.root, splitId, firstChildId, secondChildId, deltaRatio);
  return nextRoot === layout.root ? layout : { ...layout, root: nextRoot };
}

export function resolvePaneDropZone(
  bounds: Pick<DOMRect, "left" | "top" | "width" | "height">,
  clientX: number,
  clientY: number,
  options: { canSplitHorizontal: boolean; canSplitVertical: boolean },
): PaneDropZone {
  if (bounds.width <= 0 || bounds.height <= 0) return "center";
  const rx = Math.max(0, Math.min(1, (clientX - bounds.left) / bounds.width));
  const ry = Math.max(0, Math.min(1, (clientY - bounds.top) / bounds.height));

  const candidates: Array<{ zone: SplitDirection; dist: number }> = [];
  if (options.canSplitHorizontal && rx < 0.34) {
    candidates.push({ zone: "left", dist: rx });
  }
  if (options.canSplitHorizontal && rx > 0.66) {
    candidates.push({ zone: "right", dist: 1 - rx });
  }
  if (options.canSplitVertical && ry < 0.32) {
    candidates.push({ zone: "top", dist: ry });
  }
  if (options.canSplitVertical && ry > 0.68) {
    candidates.push({ zone: "bottom", dist: 1 - ry });
  }
  if (candidates.length === 0) return "center";
  candidates.sort((left, right) => left.dist - right.dist);
  return candidates[0]!.zone;
}

/** Resolves 4-way split zones across the conversation area while reserving the composer box for @mentions. */
export function resolveConversationSplitDropZone(
  paneBounds: Pick<DOMRect, "left" | "top" | "width" | "height">,
  composerBounds: Pick<DOMRect, "left" | "top" | "right" | "bottom" | "width" | "height"> | null,
  clientX: number,
  clientY: number,
  options: { canSplitHorizontal: boolean; canSplitVertical: boolean },
): PaneDropZone | null {
  if (paneBounds.width <= 0 || paneBounds.height <= 0) return null;

  const hasComposer = composerBounds !== null && composerBounds.width > 0 && composerBounds.height > 0;
  if (hasComposer) {
    if (
      clientX >= composerBounds.left
      && clientX <= composerBounds.right
      && clientY >= composerBounds.top
      && clientY <= composerBounds.bottom
    ) {
      return null;
    }
    if (clientY >= composerBounds.top) {
      if (clientY > composerBounds.bottom && options.canSplitVertical) {
        return "bottom";
      }
      if (clientX < composerBounds.left && options.canSplitHorizontal) {
        return "left";
      }
      if (clientX > composerBounds.right && options.canSplitHorizontal) {
        return "right";
      }
      if (options.canSplitVertical) {
        return "bottom";
      }
    }
  }

  const effectiveBottom =
    hasComposer && composerBounds.top > paneBounds.top + 40
      ? composerBounds.top
      : paneBounds.top + paneBounds.height;
  const effectiveHeight = Math.max(1, effectiveBottom - paneBounds.top);
  const rx = Math.max(0, Math.min(1, (clientX - paneBounds.left) / paneBounds.width));
  const ry = Math.max(0, Math.min(1, (clientY - paneBounds.top) / effectiveHeight));

  if (options.canSplitHorizontal && options.canSplitVertical) {
    const sectors: Array<{ zone: SplitDirection; dist: number }> = [
      { zone: "left", dist: rx },
      { zone: "right", dist: 1 - rx },
      { zone: "top", dist: ry },
      { zone: "bottom", dist: 1 - ry },
    ];
    sectors.sort((left, right) => left.dist - right.dist);
    return sectors[0]!.zone;
  }

  if (options.canSplitHorizontal) {
    if (rx < 0.36) return "left";
    if (rx > 0.64) return "right";
    return "center";
  }

  if (options.canSplitVertical) {
    if (ry < 0.38) return "top";
    if (ry > 0.62) return "bottom";
    return "center";
  }

  return "center";
}
