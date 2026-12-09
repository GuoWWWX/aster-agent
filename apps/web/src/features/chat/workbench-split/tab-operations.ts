import { moveTabId } from "@/shared/ui/tab-order.js";
import { closeConversationTab } from "./conversation-tabs.js";
import { isFunctionTab } from "./workbench-tabs.js";
import {
  allPanes,
  createSinglePaneLayout,
  findPane,
  isSplitLayout,
  normalizeSplitTree,
  totalPaneCount,
  withNodeWeight,
} from "./tree.js";
import type {
  WorkbenchPane,
  WorkbenchSplitLayout,
  WorkbenchSplitNode,
} from "./types.js";

export function focusPane(
  layout: WorkbenchSplitLayout,
  paneId: string,
): WorkbenchSplitLayout {
  if (layout.focusedPaneId === paneId || findPane(layout, paneId) === null) {
    return layout;
  }
  return { ...layout, focusedPaneId: paneId };
}

function addTabToPaneState(
  pane: WorkbenchPane,
  tabId: string,
  keep: boolean,
): WorkbenchPane {
  if (pane.tabs.ids.includes(tabId)) {
    const nextPreviewId = keep && pane.tabs.previewId === tabId ? null : pane.tabs.previewId;
    if (pane.activeTabId === tabId && nextPreviewId === pane.tabs.previewId) return pane;
    return {
      ...pane,
      activeTabId: tabId,
      tabs: nextPreviewId === pane.tabs.previewId
        ? pane.tabs
        : { ...pane.tabs, previewId: nextPreviewId },
    };
  }
  if (!keep && !isFunctionTab(tabId)) {
    const nextIds = pane.tabs.previewId !== null
      ? pane.tabs.ids.map((id) => (id === pane.tabs.previewId ? tabId : id))
      : [...pane.tabs.ids, tabId];
    return {
      ...pane,
      activeTabId: tabId,
      tabs: { ids: nextIds, previewId: tabId },
    };
  }
  return {
    ...pane,
    activeTabId: tabId,
    tabs: { ...pane.tabs, ids: [...pane.tabs.ids, tabId] },
  };
}

function mapPaneInNode(
  node: WorkbenchSplitNode,
  paneId: string,
  updater: (pane: WorkbenchPane) => WorkbenchPane,
): WorkbenchSplitNode {
  if (node.kind === "pane") {
    if (node.pane.id !== paneId) return node;
    const updated = updater(node.pane);
    return updated === node.pane ? node : { kind: "pane", pane: updated };
  }
  let changed = false;
  const nextChildren = node.children.map((child) => {
    const nextChild = mapPaneInNode(child, paneId, updater);
    if (nextChild !== child) changed = true;
    return nextChild;
  });
  return changed ? { ...node, children: nextChildren } : node;
}

function updatePaneInLayout(
  layout: WorkbenchSplitLayout,
  paneId: string,
  updater: (pane: WorkbenchPane) => WorkbenchPane,
): WorkbenchSplitLayout {
  const nextRoot = mapPaneInNode(layout.root, paneId, updater);
  return nextRoot === layout.root ? layout : { ...layout, root: nextRoot };
}

export function openTabInPane(
  layout: WorkbenchSplitLayout,
  paneId: string,
  tabId: string,
  options: { keep?: boolean; focus?: boolean } = {},
): WorkbenchSplitLayout {
  if (findPane(layout, paneId) === null) return layout;
  const keep = options.keep ?? true;
  const focus = options.focus ?? true;
  const updated = updatePaneInLayout(layout, paneId, (pane) => addTabToPaneState(pane, tabId, keep));
  return focus && updated.focusedPaneId !== paneId
    ? { ...updated, focusedPaneId: paneId }
    : updated;
}

function removePaneFromNode(node: WorkbenchSplitNode, paneId: string): WorkbenchSplitNode | null {
  if (node.kind === "pane") {
    return node.pane.id === paneId ? null : node;
  }
  let changed = false;
  const nextChildren: WorkbenchSplitNode[] = [];
  for (const child of node.children) {
    const nextChild = removePaneFromNode(child, paneId);
    if (nextChild !== child) changed = true;
    if (nextChild !== null) nextChildren.push(nextChild);
  }
  if (!changed) return node;
  if (nextChildren.length === 0) return null;
  return { ...node, children: nextChildren };
}

export function closePane(
  layout: WorkbenchSplitLayout,
  paneId: string,
): WorkbenchSplitLayout {
  const panes = allPanes(layout);
  if (panes.length <= 1) return layout;
  const targetIndex = panes.findIndex((pane) => pane.id === paneId);
  if (targetIndex < 0) return layout;

  const nextFocusedId = layout.focusedPaneId === paneId
    ? (panes[targetIndex - 1] ?? panes[targetIndex + 1])?.id ?? layout.focusedPaneId
    : layout.focusedPaneId;

  const pruned = removePaneFromNode(layout.root, paneId);
  const normalized = pruned === null ? null : normalizeSplitTree(pruned);
  if (normalized === null) return createSinglePaneLayout();
  return {
    focusedPaneId: nextFocusedId,
    root: withNodeWeight(normalized, 1),
  };
}

export function closeTabInPane(
  layout: WorkbenchSplitLayout,
  paneId: string,
  tabId: string,
): { layout: WorkbenchSplitLayout; nextFocusedActiveId: string | null } {
  const pane = findPane(layout, paneId);
  if (pane === null) {
    const focused = findPane(layout, layout.focusedPaneId);
    return { layout, nextFocusedActiveId: focused?.activeTabId ?? null };
  }
  const result = closeConversationTab(pane.tabs.ids, tabId, pane.activeTabId);
  if (result.openIds.length === 0 && isSplitLayout(layout)) {
    const nextLayout = closePane(layout, paneId);
    const nextFocused = findPane(nextLayout, nextLayout.focusedPaneId);
    return {
      layout: nextLayout,
      nextFocusedActiveId: nextFocused?.activeTabId ?? null,
    };
  }
  const nextLayout = updatePaneInLayout(layout, paneId, (current) => ({
    ...current,
    activeTabId: result.nextActiveId,
    tabs: {
      ids: result.openIds,
      previewId: current.tabs.previewId === tabId ? null : current.tabs.previewId,
    },
  }));
  const nextFocused = findPane(nextLayout, nextLayout.focusedPaneId);
  return {
    layout: nextLayout,
    nextFocusedActiveId: nextFocused?.activeTabId ?? null,
  };
}

export function closeOtherTabsInPane(
  layout: WorkbenchSplitLayout,
  paneId: string,
  tabId: string,
): WorkbenchSplitLayout {
  const pane = findPane(layout, paneId);
  if (pane === null || !pane.tabs.ids.includes(tabId)) return layout;
  return updatePaneInLayout(layout, paneId, (current) => ({
    ...current,
    activeTabId: tabId,
    tabs: {
      ids: [tabId],
      previewId: current.tabs.previewId === tabId ? tabId : null,
    },
  }));
}

export function closeAllTabsInPane(
  layout: WorkbenchSplitLayout,
  paneId: string,
): WorkbenchSplitLayout {
  if (isSplitLayout(layout)) return closePane(layout, paneId);
  return updatePaneInLayout(layout, paneId, (current) => ({
    ...current,
    activeTabId: null,
    tabs: { ids: [], previewId: null },
  }));
}

export function keepTabInPane(
  layout: WorkbenchSplitLayout,
  paneId: string,
  tabId: string,
): WorkbenchSplitLayout {
  return updatePaneInLayout(layout, paneId, (pane) => (
    pane.tabs.previewId === tabId
      ? { ...pane, tabs: { ...pane.tabs, previewId: null } }
      : pane
  ));
}

export function moveTabInPane(
  layout: WorkbenchSplitLayout,
  paneId: string,
  source: string,
  target: string,
  side: "before" | "after",
): WorkbenchSplitLayout {
  return updatePaneInLayout(layout, paneId, (pane) => {
    const nextIds = moveTabId(pane.tabs.ids, source, target, side);
    if (nextIds === pane.tabs.ids) return pane;
    return { ...pane, tabs: { ...pane.tabs, ids: nextIds } };
  });
}

export function detachTabFromSourcePane(
  layout: WorkbenchSplitLayout,
  sourcePaneId: string | undefined,
  tabId: string,
  preserveFocusedPaneId: string,
): WorkbenchSplitLayout {
  if (sourcePaneId === undefined) return layout;
  const sourcePane = findPane(layout, sourcePaneId);
  if (sourcePane === null || !sourcePane.tabs.ids.includes(tabId)) return layout;
  if (sourcePane.tabs.ids.length <= 1) {
    if (totalPaneCount(layout) <= 1) return layout;
    const closed = closePane(layout, sourcePaneId);
    return findPane(closed, preserveFocusedPaneId) !== null
      ? { ...closed, focusedPaneId: preserveFocusedPaneId }
      : closed;
  }
  const result = closeConversationTab(sourcePane.tabs.ids, tabId, sourcePane.activeTabId);
  return updatePaneInLayout(layout, sourcePaneId, (pane) => ({
    ...pane,
    activeTabId: result.nextActiveId,
    tabs: {
      ids: result.openIds,
      previewId: pane.tabs.previewId === tabId ? null : pane.tabs.previewId,
    },
  }));
}
