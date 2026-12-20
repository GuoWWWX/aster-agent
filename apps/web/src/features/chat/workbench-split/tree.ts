import {
  isFunctionTab,
  reconcileWorkbenchTabs,
  type WorkbenchTabs,
} from "./workbench-tabs.js";
import {
  MAX_SPLIT_PANES,
  type WorkbenchPane,
  type WorkbenchSplitLayout,
  type WorkbenchSplitNode,
} from "./types.js";

export function splitNodeId(node: WorkbenchSplitNode): string {
  return node.kind === "pane" ? node.pane.id : node.id;
}

export function splitNodeWeight(node: WorkbenchSplitNode): number {
  return node.kind === "pane" ? node.pane.weight : node.weight;
}

export function withNodeWeight(node: WorkbenchSplitNode, weight: number): WorkbenchSplitNode {
  if (splitNodeWeight(node) === weight) return node;
  return node.kind === "pane"
    ? { kind: "pane", pane: { ...node.pane, weight } }
    : { ...node, weight };
}

function normalizeNodeWeights(nodes: readonly WorkbenchSplitNode[]): WorkbenchSplitNode[] {
  if (nodes.length === 0) return [];
  const total = nodes.reduce((sum, node) => {
    const w = splitNodeWeight(node);
    return sum + (w > 0 ? w : 0);
  }, 0);
  if (total <= 0) {
    const equal = 1 / nodes.length;
    return nodes.map((node) => withNodeWeight(node, equal));
  }
  return nodes.map((node) => withNodeWeight(node, splitNodeWeight(node) / total));
}

export function normalizeSplitTree(node: WorkbenchSplitNode): WorkbenchSplitNode | null {
  if (node.kind === "pane") return node;
  const normalizedChildren = node.children
    .map(normalizeSplitTree)
    .filter((child): child is WorkbenchSplitNode => child !== null);
  if (normalizedChildren.length === 0) return null;
  if (normalizedChildren.length === 1) {
    return withNodeWeight(normalizedChildren[0]!, node.weight);
  }

  const flattened: WorkbenchSplitNode[] = [];
  for (const child of normalizedChildren) {
    if (child.kind === "split" && child.direction === node.direction) {
      const scaled = normalizeNodeWeights(child.children);
      for (const grandChild of scaled) {
        flattened.push(withNodeWeight(grandChild, splitNodeWeight(grandChild) * child.weight));
      }
    } else {
      flattened.push(child);
    }
  }
  return {
    ...node,
    children: normalizeNodeWeights(flattened),
  };
}

function nextNumericId(existingIds: readonly string[], prefix: string): string {
  let max = 0;
  for (const id of existingIds) {
    if (!id.startsWith(prefix)) continue;
    const parsed = Number.parseInt(id.slice(prefix.length), 10);
    if (Number.isFinite(parsed) && parsed > max) max = parsed;
  }
  return `${prefix}${max + 1}`;
}

function collectIds(
  node: WorkbenchSplitNode,
  paneIds: string[],
  splitIds: string[],
): void {
  if (node.kind === "pane") {
    paneIds.push(node.pane.id);
    return;
  }
  splitIds.push(node.id);
  for (const child of node.children) collectIds(child, paneIds, splitIds);
}

export function nextPaneId(layout: WorkbenchSplitLayout): string {
  const paneIds: string[] = [];
  collectIds(layout.root, paneIds, []);
  return nextNumericId(paneIds, "pane-");
}

export function nextSplitId(layout: WorkbenchSplitLayout): string {
  const splitIds: string[] = [];
  collectIds(layout.root, [], splitIds);
  return nextNumericId(splitIds, "split-");
}

function collectPanes(node: WorkbenchSplitNode, out: WorkbenchPane[]): void {
  if (node.kind === "pane") {
    out.push(node.pane);
    return;
  }
  for (const child of node.children) collectPanes(child, out);
}

export function allPanes(layout: WorkbenchSplitLayout): WorkbenchPane[] {
  const panes: WorkbenchPane[] = [];
  collectPanes(layout.root, panes);
  return panes;
}

export function collectTopEdgePanes(node: WorkbenchSplitNode): WorkbenchPane[] {
  if (node.kind === "pane") return [node.pane];
  if (node.direction === "horizontal") {
    return node.children.flatMap(collectTopEdgePanes);
  }
  const firstChild = node.children[0];
  return firstChild === undefined ? [] : collectTopEdgePanes(firstChild);
}

export function topEdgePanes(layout: WorkbenchSplitLayout): WorkbenchPane[] {
  return collectTopEdgePanes(layout.root);
}

function nodeVerticalTracks(node: WorkbenchSplitNode): number {
  if (node.kind === "pane") return 1;
  if (node.direction === "vertical") {
    return node.children.reduce((sum, child) => sum + nodeVerticalTracks(child), 0);
  }
  return Math.max(1, ...node.children.map(nodeVerticalTracks));
}

export function splitVerticalTrackCount(layout: WorkbenchSplitLayout): number {
  return nodeVerticalTracks(layout.root);
}

export function createSinglePaneLayout(
  initialTabs: WorkbenchTabs = { ids: [], previewId: null },
  activeTabId: string | null = initialTabs.ids[0] ?? null,
): WorkbenchSplitLayout {
  return {
    focusedPaneId: "pane-1",
    root: {
      kind: "pane",
      pane: {
        id: "pane-1",
        tabs: initialTabs,
        activeTabId,
        weight: 1,
      },
    },
  };
}

function countPanes(node: WorkbenchSplitNode): number {
  if (node.kind === "pane") return 1;
  return node.children.reduce((sum, child) => sum + countPanes(child), 0);
}

export function totalPaneCount(layout: WorkbenchSplitLayout): number {
  return countPanes(layout.root);
}

export function canSplitMore(layout: WorkbenchSplitLayout): boolean {
  return totalPaneCount(layout) < MAX_SPLIT_PANES;
}

export function isSplitLayout(layout: WorkbenchSplitLayout): boolean {
  return totalPaneCount(layout) > 1;
}

export function findNodeInTree(node: WorkbenchSplitNode, nodeId: string): WorkbenchSplitNode | null {
  if (splitNodeId(node) === nodeId) return node;
  if (node.kind === "pane") return null;
  for (const child of node.children) {
    const found = findNodeInTree(child, nodeId);
    if (found !== null) return found;
  }
  return null;
}

function findPaneInNode(node: WorkbenchSplitNode, paneId: string): WorkbenchPane | null {
  if (node.kind === "pane") {
    return node.pane.id === paneId ? node.pane : null;
  }
  for (const child of node.children) {
    const found = findPaneInNode(child, paneId);
    if (found !== null) return found;
  }
  return null;
}

export function findPane(
  layout: WorkbenchSplitLayout,
  paneId: string,
): WorkbenchPane | null {
  return findPaneInNode(layout.root, paneId);
}

export function allOpenTabIds(layout: WorkbenchSplitLayout): string[] {
  const seen = new Set<string>();
  const ordered: string[] = [];
  for (const pane of allPanes(layout)) {
    for (const id of pane.tabs.ids) {
      if (seen.has(id)) continue;
      seen.add(id);
      ordered.push(id);
    }
  }
  return ordered;
}

function resolveFocusedPaneActiveId(
  tabs: WorkbenchTabs,
  focusedActiveId: string | null,
): string | null {
  if (focusedActiveId === null) return null;
  if (tabs.ids.includes(focusedActiveId)) return focusedActiveId;
  return tabs.ids[0] ?? null;
}

function reconcileNode(
  node: WorkbenchSplitNode,
  effectiveFocusedId: string,
  availableIds: readonly string[],
  available: ReadonlySet<string>,
  focusedActiveId: string | null,
): WorkbenchSplitNode {
  if (node.kind === "pane") {
    const { pane } = node;
    if (pane.id === effectiveFocusedId) {
      const nextTabs = reconcileWorkbenchTabs(pane.tabs, availableIds, focusedActiveId);
      const nextActiveId = resolveFocusedPaneActiveId(nextTabs, focusedActiveId);
      if (nextTabs === pane.tabs && nextActiveId === pane.activeTabId) return node;
      return { kind: "pane", pane: { ...pane, tabs: nextTabs, activeTabId: nextActiveId } };
    }
    const nextIds = pane.tabs.ids.filter((id) => isFunctionTab(id) || available.has(id));
    const nextPreviewId = pane.tabs.previewId !== null && nextIds.includes(pane.tabs.previewId)
      ? pane.tabs.previewId
      : null;
    const nextActiveId = pane.activeTabId !== null && nextIds.includes(pane.activeTabId)
      ? pane.activeTabId
      : nextIds[0] ?? null;
    const tabsSame = nextPreviewId === pane.tabs.previewId
      && nextIds.length === pane.tabs.ids.length
      && nextIds.every((id, index) => id === pane.tabs.ids[index]);
    if (tabsSame && nextActiveId === pane.activeTabId) return node;
    return {
      kind: "pane",
      pane: {
        ...pane,
        tabs: tabsSame ? pane.tabs : { ids: nextIds, previewId: nextPreviewId },
        activeTabId: nextActiveId,
      },
    };
  }

  let changed = false;
  const nextChildren = node.children.map((child) => {
    const nextChild = reconcileNode(child, effectiveFocusedId, availableIds, available, focusedActiveId);
    if (nextChild !== child) changed = true;
    return nextChild;
  });
  return changed ? { ...node, children: nextChildren } : node;
}

export function reconcileSplitLayout(
  layout: WorkbenchSplitLayout,
  availableIds: readonly string[],
  focusedActiveId: string | null,
): WorkbenchSplitLayout {
  const panes = allPanes(layout);
  if (panes.length === 0) {
    return reconcileSplitLayout(createSinglePaneLayout(), availableIds, focusedActiveId);
  }
  const focusedExists = findPane(layout, layout.focusedPaneId) !== null;
  const effectiveFocusedId = focusedExists ? layout.focusedPaneId : panes[0]!.id;
  const available = new Set(availableIds);
  const nextRoot = reconcileNode(layout.root, effectiveFocusedId, availableIds, available, focusedActiveId);
  if (effectiveFocusedId === layout.focusedPaneId && nextRoot === layout.root) return layout;
  return { focusedPaneId: effectiveFocusedId, root: nextRoot };
}
