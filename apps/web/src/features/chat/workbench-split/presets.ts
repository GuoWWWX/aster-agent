import {
  allOpenTabIds,
  allPanes,
  createSinglePaneLayout,
  findPane,
} from "./tree.js";
import type {
  SplitLayoutPreset,
  WorkbenchPane,
  WorkbenchSplitLayout,
  WorkbenchSplitNode,
} from "./types.js";

function buildPaneSlot(
  id: string,
  tabIds: string[],
  activeTabId: string | null,
  previewId: string | null,
  weight: number,
): WorkbenchPane {
  const uniqueIds = [...new Set(tabIds)];
  const resolvedActive = activeTabId !== null && uniqueIds.includes(activeTabId)
    ? activeTabId
    : uniqueIds[0] ?? null;
  const resolvedPreview = previewId !== null && uniqueIds.includes(previewId) ? previewId : null;
  return {
    id,
    tabs: { ids: uniqueIds, previewId: resolvedPreview },
    activeTabId: resolvedActive,
    weight,
  };
}

export function applySplitPreset(
  layout: WorkbenchSplitLayout,
  preset: SplitLayoutPreset,
): WorkbenchSplitLayout {
  const existingPanes = allPanes(layout);
  const focusedPane = findPane(layout, layout.focusedPaneId) ?? existingPanes[0];

  if (preset === "single") {
    const mergedIds = allOpenTabIds(layout);
    const activeTabId = focusedPane?.activeTabId ?? mergedIds[0] ?? null;
    const previewId = focusedPane?.tabs.previewId !== null
      && focusedPane?.tabs.previewId !== undefined
      && mergedIds.includes(focusedPane.tabs.previewId)
      ? focusedPane.tabs.previewId
      : null;
    return createSinglePaneLayout({ ids: mergedIds, previewId }, activeTabId);
  }

  const slotCounts: Record<Exclude<SplitLayoutPreset, "single">, { rows: number; cols: number }> = {
    "cols-2": { rows: 1, cols: 2 },
    "cols-3": { rows: 1, cols: 3 },
    "rows-2": { rows: 2, cols: 1 },
    "grid-2x2": { rows: 2, cols: 2 },
  };
  const { rows: rowCount, cols: colCount } = slotCounts[preset];
  const totalSlots = rowCount * colCount;

  const basePanes: WorkbenchPane[] = [];
  const usedActiveIds = new Set<string>();
  for (let index = 0; index < Math.min(existingPanes.length, totalSlots); index += 1) {
    const source = existingPanes[index]!;
    basePanes.push({ ...source, tabs: { ...source.tabs, ids: [...source.tabs.ids] } });
    if (source.activeTabId !== null) usedActiveIds.add(source.activeTabId);
  }

  if (existingPanes.length > totalSlots && basePanes.length > 0) {
    const sinkIndex = basePanes.length - 1;
    const sink = basePanes[sinkIndex]!;
    const merged = [...sink.tabs.ids];
    for (let index = totalSlots; index < existingPanes.length; index += 1) {
      for (const id of existingPanes[index]!.tabs.ids) {
        if (!merged.includes(id)) merged.push(id);
      }
    }
    basePanes[sinkIndex] = buildPaneSlot(
      sink.id,
      merged,
      sink.activeTabId,
      sink.tabs.previewId,
      sink.weight,
    );
  }

  const secondaryTabs: string[] = [];
  for (const pane of basePanes) {
    for (const id of pane.tabs.ids) {
      if (id !== pane.activeTabId && !usedActiveIds.has(id) && !secondaryTabs.includes(id)) {
        secondaryTabs.push(id);
      }
    }
  }

  const finalPanes: WorkbenchPane[] = [...basePanes];
  let createdCount = 0;
  while (finalPanes.length < totalSlots) {
    createdCount += 1;
    const candidateId = `pane-${existingPanes.length + createdCount}`;
    const uniqueId = finalPanes.some((pane) => pane.id === candidateId)
      ? `pane-slot-${finalPanes.length + 1}`
      : candidateId;
    const promoted = secondaryTabs.shift() ?? null;
    if (promoted !== null) {
      for (let i = 0; i < basePanes.length; i += 1) {
        const owner = finalPanes[i]!;
        if (owner.activeTabId !== promoted && owner.tabs.ids.includes(promoted)) {
          finalPanes[i] = buildPaneSlot(
            owner.id,
            owner.tabs.ids.filter((id) => id !== promoted),
            owner.activeTabId,
            owner.tabs.previewId,
            owner.weight,
          );
        }
      }
    }
    finalPanes.push(
      buildPaneSlot(
        uniqueId,
        promoted === null ? [] : [promoted],
        promoted,
        null,
        1 / colCount,
      ),
    );
  }

  const focusedStillExists = finalPanes.some((pane) => pane.id === layout.focusedPaneId);
  const focusedId = focusedStillExists ? layout.focusedPaneId : (finalPanes[0]?.id ?? "pane-1");

  if (rowCount === 1) {
    return {
      focusedPaneId: focusedId,
      root: {
        kind: "split",
        id: "split-1",
        direction: "horizontal",
        weight: 1,
        children: finalPanes.map((pane) => ({
          kind: "pane",
          pane: { ...pane, weight: 1 / colCount },
        })),
      },
    };
  }

  if (colCount === 1) {
    return {
      focusedPaneId: focusedId,
      root: {
        kind: "split",
        id: "split-1",
        direction: "vertical",
        weight: 1,
        children: finalPanes.map((pane) => ({
          kind: "pane",
          pane: { ...pane, weight: 1 / rowCount },
        })),
      },
    };
  }

  const rowNodes: WorkbenchSplitNode[] = [];
  for (let r = 0; r < rowCount; r += 1) {
    const slice = finalPanes.slice(r * colCount, (r + 1) * colCount);
    rowNodes.push({
      kind: "split",
      id: `split-${r + 2}`,
      direction: "horizontal",
      weight: 1 / rowCount,
      children: slice.map((pane) => ({
        kind: "pane",
        pane: { ...pane, weight: 1 / colCount },
      })),
    });
  }
  return {
    focusedPaneId: focusedId,
    root: {
      kind: "split",
      id: "split-1",
      direction: "vertical",
      weight: 1,
      children: rowNodes,
    },
  };
}

export function detectActiveSplitPreset(layout: WorkbenchSplitLayout): SplitLayoutPreset | null {
  const { root } = layout;
  if (root.kind === "pane") return "single";
  if (root.direction === "horizontal" && root.children.every((child) => child.kind === "pane")) {
    if (root.children.length === 2) return "cols-2";
    if (root.children.length === 3) return "cols-3";
    return null;
  }
  if (root.direction === "vertical" && root.children.length === 2) {
    const [first, second] = root.children;
    if (first?.kind === "pane" && second?.kind === "pane") return "rows-2";
    if (
      first?.kind === "split"
      && second?.kind === "split"
      && first.direction === "horizontal"
      && second.direction === "horizontal"
      && first.children.length === 2
      && second.children.length === 2
      && first.children.every((child) => child.kind === "pane")
      && second.children.every((child) => child.kind === "pane")
    ) {
      return "grid-2x2";
    }
  }
  return null;
}
