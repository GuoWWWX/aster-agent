import { describe, expect, it } from "vitest";
import {
  allOpenTabIds,
  allPanes,
  applySplitPreset,
  closePane,
  closeTabInPane,
  createSinglePaneLayout,
  detectActiveSplitPreset,
  dropTabOnNode,
  dropTabOnPane,
  findPane,
  isSplitLayout,
  MAX_SPLIT_PANES,
  MIN_PANE_WEIGHT,
  openTabInPane,
  reconcileSplitLayout,
  resizeSplitChildren,
  resolveConversationSplitDropZone,
  resolvePaneDropZone,
  splitNode,
  splitPane,
  splitVerticalTrackCount,
  topEdgePanes,
  totalPaneCount,
} from "./workbench-split-model.js";

describe("workbench split model", () => {
  it("supports unlimited nested horizontal and vertical splits up to MAX_SPLIT_PANES and unwraps cleanly", () => {
    let layout = createSinglePaneLayout({ ids: ["a"], previewId: null }, "a");
    expect(isSplitLayout(layout)).toBe(false);

    // 1 -> 2 left/right -> 3 columns
    layout = splitPane(layout, "pane-1", "right", "b");
    layout = splitPane(layout, layout.focusedPaneId, "right", "c");
    expect(layout.root.kind).toBe("split");
    if (layout.root.kind === "split") {
      expect(layout.root.direction).toBe("horizontal");
      expect(layout.root.children).toHaveLength(3);
      // Splitting pane-2 halves its 0.5 share while preserving pane-1's 0.5 share.
      expect(allPanes(layout).map((pane) => pane.weight)).toEqual([0.5, 0.25, 0.25]);
    }

    // Split the 3rd column vertically into top & bottom: A | B | (C / D)
    const paneCId = allPanes(layout)[2]!.id;
    layout = splitPane(layout, paneCId, "bottom", "d");
    expect(totalPaneCount(layout)).toBe(4);
    expect(topEdgePanes(layout).map((pane) => pane.id)).toEqual(["pane-1", "pane-2", paneCId]);
    expect(splitVerticalTrackCount(layout)).toBe(2);

    // Continue splitting the bottom-right pane vertically again AND horizontally!
    const paneDId = layout.focusedPaneId;
    layout = splitPane(layout, paneDId, "bottom", "e");
    expect(totalPaneCount(layout)).toBe(5);
    expect(splitVerticalTrackCount(layout)).toBe(3);

    const paneEId = layout.focusedPaneId;
    layout = splitPane(layout, paneEId, "left", "f");
    expect(totalPaneCount(layout)).toBe(6);
    expect(topEdgePanes(layout).map((pane) => pane.id)).toEqual(["pane-1", "pane-2", paneCId]);

    // Closing nested panes unwraps redundant single-child split containers cleanly.
    const paneFId = layout.focusedPaneId;
    layout = closePane(layout, paneFId);
    layout = closePane(layout, paneEId);
    layout = closePane(layout, paneDId);
    expect(totalPaneCount(layout)).toBe(3);
    expect(splitVerticalTrackCount(layout)).toBe(1);
    expect(layout.root.kind === "split" && layout.root.direction).toBe("horizontal");

    // Verify MAX_SPLIT_PANES cap.
    while (totalPaneCount(layout) < MAX_SPLIT_PANES) {
      layout = splitPane(layout, layout.focusedPaneId, "bottom", `tab-${totalPaneCount(layout) + 1}`);
    }
    expect(totalPaneCount(layout)).toBe(MAX_SPLIT_PANES);
    const capped = splitPane(layout, layout.focusedPaneId, "right", "overflow");
    expect(totalPaneCount(capped)).toBe(MAX_SPLIT_PANES);
    expect(findPane(capped, layout.focusedPaneId)?.activeTabId).toBe("overflow");

    // Moving a sole-tab pane at MAX_SPLIT_PANES still splits target while closing source.
    const soleSource = allPanes(layout).find((pane) => pane.tabs.ids.length === 1 && pane.id !== layout.focusedPaneId)!;
    const movedAtCap = dropTabOnPane(layout, layout.focusedPaneId, "left", soleSource.activeTabId!, soleSource.id);
    expect(totalPaneCount(movedAtCap)).toBe(MAX_SPLIT_PANES);
    expect(findPane(movedAtCap, soleSource.id)).toBeNull();
  });

  it("applies layout presets (1x2, 1x3, 2x1, 2x2) and merges unique tabs cleanly back to single", () => {
    let layout = createSinglePaneLayout({ ids: ["a", "b", "c"], previewId: "c" }, "a");
    expect(detectActiveSplitPreset(layout)).toBe("single");

    const cols2 = applySplitPreset(layout, "cols-2");
    expect(detectActiveSplitPreset(cols2)).toBe("cols-2");
    expect(allPanes(cols2).map((pane) => pane.activeTabId)).toEqual(["a", "b"]);

    const grid2x2 = applySplitPreset(cols2, "grid-2x2");
    expect(detectActiveSplitPreset(grid2x2)).toBe("grid-2x2");
    expect(totalPaneCount(grid2x2)).toBe(4);
    expect(topEdgePanes(grid2x2)).toHaveLength(2);
    expect(splitVerticalTrackCount(grid2x2)).toBe(2);
    expect(allPanes(grid2x2).map((pane) => pane.activeTabId)).toEqual(["a", "b", "c", null]);

    const cols3 = applySplitPreset(grid2x2, "cols-3");
    expect(detectActiveSplitPreset(cols3)).toBe("cols-3");
    expect(totalPaneCount(cols3)).toBe(3);

    const rows2 = applySplitPreset(cols3, "rows-2");
    expect(detectActiveSplitPreset(rows2)).toBe("rows-2");
    expect(splitVerticalTrackCount(rows2)).toBe(2);

    layout = applySplitPreset(grid2x2, "single");
    expect(isSplitLayout(layout)).toBe(false);
    expect(detectActiveSplitPreset(layout)).toBe("single");
    expect(allOpenTabIds(layout)).toEqual(["a", "b", "c"]);
    expect(allPanes(layout)[0]?.activeTabId).toBe("a");
  });

  it("moves tabs across panes, collapses empty split panes on close, and keeps non-focused panes reconciled", () => {
    let layout = createSinglePaneLayout({ ids: ["a", "b"], previewId: null }, "a");
    layout = dropTabOnPane(layout, "pane-1", "right", "b", "pane-1");
    expect(totalPaneCount(layout)).toBe(2);
    expect(findPane(layout, "pane-1")?.tabs.ids).toEqual(["a"]);
    const pane2Id = allPanes(layout)[1]!.id;
    expect(findPane(layout, pane2Id)?.tabs.ids).toEqual(["b"]);

    layout = dropTabOnPane(layout, "pane-1", "center", "c");
    expect(findPane(layout, "pane-1")?.activeTabId).toBe("c");

    // Deleting/archiving "b" removes it from pane 2 cleanly without touching pane 1.
    const reconciled = reconcileSplitLayout(layout, ["a", "c"], "c");
    expect(findPane(reconciled, pane2Id)?.activeTabId).toBeNull();

    // Closing the sole tab of a split pane collapses that pane cleanly.
    const closed = closeTabInPane(layout, pane2Id, "b");
    expect(totalPaneCount(closed.layout)).toBe(1);
    expect(closed.nextFocusedActiveId).toBe("c");

    // Closing a vertical split collapses back cleanly.
    const twoRows = splitPane(layout, "pane-1", "bottom", "d");
    const row2PaneId = twoRows.focusedPaneId;
    const afterCloseRow2 = closePane(twoRows, row2PaneId);
    expect(splitVerticalTrackCount(afterCloseRow2)).toBe(1);
  });

  it("clamps child resize weights safely in nested branches and resolves drop geometry cleanly", () => {
    const layout = applySplitPreset(
      openTabInPane(createSinglePaneLayout({ ids: ["a"], previewId: null }, "a"), "pane-1", "b"),
      "grid-2x2",
    );
    expect(layout.root.kind).toBe("split");
    if (layout.root.kind !== "split") return;
    const row1Branch = layout.root.children[0]!;
    const row2Branch = layout.root.children[1]!;
    expect(row1Branch.kind).toBe("split");
    if (row1Branch.kind !== "split" || row2Branch.kind !== "split") return;

    const resizedCols = resizeSplitChildren(
      layout,
      row1Branch.id,
      row1Branch.children[0]!.kind === "pane" ? row1Branch.children[0]!.pane.id : "",
      row1Branch.children[1]!.kind === "pane" ? row1Branch.children[1]!.pane.id : "",
      -0.9,
    );
    const updatedRow1 = resizedCols.root.kind === "split" ? resizedCols.root.children[0] : null;
    expect(updatedRow1?.kind).toBe("split");
    if (updatedRow1?.kind === "split") {
      expect(updatedRow1.children[0]!.kind === "pane" && updatedRow1.children[0]!.pane.weight).toBeCloseTo(MIN_PANE_WEIGHT, 5);
      expect(updatedRow1.children[1]!.kind === "pane" && updatedRow1.children[1]!.pane.weight).toBeCloseTo(1 - MIN_PANE_WEIGHT, 5);
    }

    const resizedRows = resizeSplitChildren(
      resizedCols,
      layout.root.id,
      row1Branch.id,
      row2Branch.id,
      0.9,
    );
    if (resizedRows.root.kind === "split") {
      const r0 = resizedRows.root.children[0]!;
      const r1 = resizedRows.root.children[1]!;
      expect(r0.kind === "split" && r0.weight).toBeCloseTo(1 - MIN_PANE_WEIGHT, 5);
      expect(r1.kind === "split" && r1.weight).toBeCloseTo(MIN_PANE_WEIGHT, 5);
    }

    const rect = { left: 0, top: 0, width: 400, height: 300 };
    expect(resolvePaneDropZone(rect, 380, 150, { canSplitHorizontal: true, canSplitVertical: true })).toBe("right");
    expect(resolvePaneDropZone(rect, 20, 150, { canSplitHorizontal: true, canSplitVertical: true })).toBe("left");
    expect(resolvePaneDropZone(rect, 200, 10, { canSplitHorizontal: true, canSplitVertical: true })).toBe("top");
    expect(resolvePaneDropZone(rect, 200, 290, { canSplitHorizontal: true, canSplitVertical: true })).toBe("bottom");
    expect(resolvePaneDropZone(rect, 200, 150, { canSplitHorizontal: true, canSplitVertical: true })).toBe("center");
    expect(resolvePaneDropZone(rect, 200, 290, { canSplitHorizontal: true, canSplitVertical: false })).toBe("center");
  });

  it("maps conversation drags into generous 4-way split zones while keeping composer reserved for @mention", () => {
    const pane = { left: 0, top: 0, width: 800, height: 600 };
    const composer = { left: 120, top: 470, right: 680, bottom: 580, width: 560, height: 110 };

    // Left / right / top / lower-above-composer quadrants work smoothly without hugging extreme edges.
    expect(resolveConversationSplitDropZone(pane, composer, 140, 240, { canSplitHorizontal: true, canSplitVertical: true })).toBe("left");
    expect(resolveConversationSplitDropZone(pane, composer, 650, 240, { canSplitHorizontal: true, canSplitVertical: true })).toBe("right");
    expect(resolveConversationSplitDropZone(pane, composer, 400, 90, { canSplitHorizontal: true, canSplitVertical: true })).toBe("top");
    expect(resolveConversationSplitDropZone(pane, composer, 400, 390, { canSplitHorizontal: true, canSplitVertical: true })).toBe("bottom");

    // Composer surface yields null so @mention handles it; side/bottom margins around composer still split.
    expect(resolveConversationSplitDropZone(pane, composer, 400, 520, { canSplitHorizontal: true, canSplitVertical: true })).toBeNull();
    expect(resolveConversationSplitDropZone(pane, composer, 40, 520, { canSplitHorizontal: true, canSplitVertical: true })).toBe("left");
    expect(resolveConversationSplitDropZone(pane, composer, 740, 520, { canSplitHorizontal: true, canSplitVertical: true })).toBe("right");
    expect(resolveConversationSplitDropZone(pane, composer, 400, 592, { canSplitHorizontal: true, canSplitVertical: true })).toBe("bottom");

    // Short stacked pane with composer top at +60px still resolves vertical quadrants above composer cleanly.
    const shortPane = { left: 0, top: 300, width: 400, height: 220 };
    const shortComposer = { left: 40, top: 430, right: 360, bottom: 510, width: 320, height: 80 };
    expect(resolveConversationSplitDropZone(shortPane, shortComposer, 200, 315, { canSplitHorizontal: true, canSplitVertical: true })).toBe("top");
    expect(resolveConversationSplitDropZone(shortPane, shortComposer, 200, 415, { canSplitHorizontal: true, canSplitVertical: true })).toBe("bottom");

    // When split cap is reached, vertical split degrades cleanly to center.
    expect(resolveConversationSplitDropZone(pane, composer, 400, 240, { canSplitHorizontal: true, canSplitVertical: false })).toBe("center");
  });

  it("wraps existing horizontal and vertical branches for full-span cross-branch splits", () => {
    const horizontal = splitPane(
      createSinglePaneLayout({ ids: ["a"], previewId: null }, "a"),
      "pane-1",
      "right",
      "b",
    );
    expect(horizontal.root.kind).toBe("split");
    if (horizontal.root.kind !== "split") return;

    const withFullBottom = dropTabOnNode(horizontal, horizontal.root.id, "bottom", "c");
    expect(withFullBottom.root.kind).toBe("split");
    if (withFullBottom.root.kind !== "split") return;
    expect(withFullBottom.root.direction).toBe("vertical");
    expect(withFullBottom.root.children).toHaveLength(2);
    expect(withFullBottom.root.children[0]?.kind).toBe("split");
    expect(withFullBottom.root.children[1]?.kind).toBe("pane");
    expect(withFullBottom.root.children[1]?.kind === "pane" && withFullBottom.root.children[1].pane.activeTabId).toBe("c");

    const vertical = splitPane(
      createSinglePaneLayout({ ids: ["a"], previewId: null }, "a"),
      "pane-1",
      "bottom",
      "b",
    );
    if (vertical.root.kind !== "split") return;
    const withFullLeft = splitNode(vertical, vertical.root.id, "left", "c");
    expect(withFullLeft.root.kind).toBe("split");
    if (withFullLeft.root.kind !== "split") return;
    expect(withFullLeft.root.direction).toBe("horizontal");
    expect(withFullLeft.root.children[0]?.kind).toBe("pane");
    expect(withFullLeft.root.children[1]?.kind).toBe("split");

    const movedOut = dropTabOnNode(horizontal, horizontal.root.id, "top", "b", "pane-2");
    expect(totalPaneCount(movedOut)).toBe(2);
    expect(movedOut.root.kind).toBe("split");
    if (movedOut.root.kind === "split") {
      expect(movedOut.root.direction).toBe("vertical");
      expect(allPanes(movedOut).map((pane) => pane.activeTabId)).toEqual(["b", "a"]);
    }
  });
});
