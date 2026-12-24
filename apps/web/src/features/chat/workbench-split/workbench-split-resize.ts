import { beginLivePanelResizeSession } from "../../../components/layout/live-panel-resize.js";
import { MIN_PANE_WEIGHT, type SplitAxis } from "./workbench-split-model.js";

export function computeAdjacentWeightPair(
  initialLeft: number,
  initialRight: number,
  deltaRatio: number,
): { left: number; right: number; appliedDelta: number } {
  const combined = initialLeft + initialRight;
  const minWeight = Math.min(MIN_PANE_WEIGHT, combined / 2);
  const left = Math.max(minWeight, Math.min(combined - minWeight, initialLeft + deltaRatio));
  const right = combined - left;
  return {
    left,
    right,
    appliedDelta: left - initialLeft,
  };
}

function queryDirectChildByNodeId(container: HTMLElement, nodeId: string): HTMLElement | null {
  for (const child of Array.from(container.children)) {
    if (child instanceof HTMLElement && child.dataset.splitNodeId === nodeId) {
      return child;
    }
  }
  return null;
}

function queryTitlebarSplitGroup(paneId: string): HTMLElement | null {
  return document.querySelector<HTMLElement>(`[data-titlebar-split-pane-id="${paneId}"]`);
}

export function computeTitlebarSplitGroupWidths(options: {
  dividerPositions: readonly number[];
  groupsLeft: number;
  groupsWidth: number;
  lastPaneRight: number;
  minGroupWidth?: number;
}): number[] {
  const count = options.dividerPositions.length + 1;
  if (count <= 1 || options.groupsWidth <= 0) return [];
  const minGroup = Math.min(
    options.minGroupWidth ?? 88,
    Math.floor(options.groupsWidth / count),
  );
  const rawEnd = Math.round(options.lastPaneRight - options.groupsLeft);
  const end = Math.min(options.groupsWidth, Math.max(minGroup * count, rawEnd));

  const boundaries: number[] = [0];
  for (let i = 1; i < count; i += 1) {
    const prev = boundaries[i - 1]!;
    const lower = prev + minGroup;
    const upper = end - (count - i) * minGroup;
    const target = Math.round(options.dividerPositions[i - 1]! - options.groupsLeft);
    boundaries.push(Math.max(lower, Math.min(upper, target)));
  }
  boundaries.push(end);

  const widths: number[] = [];
  for (let i = 0; i < count; i += 1) {
    widths.push(Math.max(0, boundaries[i + 1]! - boundaries[i]!));
  }
  return widths;
}

export function applyTitlebarSplitGroupWidths(
  groupEls: readonly (HTMLElement | null)[],
  widths: readonly number[],
): void {
  const valid = widths.length >= 2 && widths.length === groupEls.length;
  for (let i = 0; i < groupEls.length; i += 1) {
    const el = groupEls[i];
    if (el === null || el === undefined) continue;
    if (!valid) {
      el.style.removeProperty("--titlebar-split-group-width");
      delete el.dataset.alignedWidth;
      continue;
    }
    el.style.setProperty("--titlebar-split-group-width", `${widths[i]!}px`);
    el.dataset.alignedWidth = "true";
  }
}

export function clearRowOneTitlebarSplitGroupAlignment(doc: Document = document): void {
  const groupEls = doc.querySelectorAll<HTMLElement>("[data-titlebar-split-pane-id]");
  for (const el of groupEls) {
    el.style.removeProperty("--titlebar-split-group-width");
    delete el.dataset.alignedWidth;
  }
}

/** Aligns top-edge split panes' DOM columns with AppTitlebar tab groups. */
export function syncTopEdgeTitlebarSplitGroups(rootElement: HTMLElement | null): void {
  if (rootElement === null || rootElement.dataset.splitMode !== "true") {
    clearRowOneTitlebarSplitGroupAlignment();
    return;
  }
  const paneEls = Array.from(
    rootElement.querySelectorAll<HTMLElement>('.workbench-split-pane[data-top-edge="true"]'),
  );
  const groupsEl = document.querySelector<HTMLElement>(".app-titlebar__split-groups");
  const groupEls = paneEls.map((paneEl) => {
    const paneId = paneEl.dataset.paneId;
    return paneId === undefined ? null : queryTitlebarSplitGroup(paneId);
  });
  if (paneEls.length < 2 || groupsEl === null || groupEls.some((el) => el === null)) {
    clearRowOneTitlebarSplitGroupAlignment();
    return;
  }

  const groupsRect = groupsEl.getBoundingClientRect();
  const paneRects = paneEls.map((el) => el.getBoundingClientRect());
  if (groupsRect.width <= 0 || paneRects.some((rect) => rect.width <= 0)) {
    clearRowOneTitlebarSplitGroupAlignment();
    return;
  }

  const widths = computeTitlebarSplitGroupWidths({
    dividerPositions: paneRects.slice(0, -1).map((rect) => rect.right),
    groupsLeft: groupsRect.left,
    groupsWidth: groupsRect.width,
    lastPaneRight: paneRects[paneRects.length - 1]!.right,
  });
  applyTitlebarSplitGroupWidths(groupEls, widths);
}

function computeRowDividerPositions(options: {
  rowLeft: number;
  rowWidth: number;
  weights: readonly number[];
  minWidths: readonly number[];
}): number[] {
  const count = options.weights.length;
  if (count <= 1) return [];
  const availableWidth = Math.max(0, options.rowWidth - (count - 1));
  const resolvedWidths = new Array<number>(count).fill(0);
  const frozen = new Array<boolean>(count).fill(false);
  let remainingWidth = availableWidth;

  for (let pass = 0; pass < count; pass += 1) {
    let unfrozenWeightSum = 0;
    for (let i = 0; i < count; i += 1) {
      if (!frozen[i]) unfrozenWeightSum += Math.max(0, options.weights[i]!);
    }
    let frozeAny = false;
    for (let i = 0; i < count; i += 1) {
      if (frozen[i]) continue;
      const ratio = unfrozenWeightSum > 0
        ? Math.max(0, options.weights[i]!) / unfrozenWeightSum
        : 1 / count;
      const candidate = ratio * remainingWidth;
      const minW = options.minWidths[i] ?? 0;
      if (candidate < minW) {
        resolvedWidths[i] = minW;
        remainingWidth = Math.max(0, remainingWidth - minW);
        frozen[i] = true;
        frozeAny = true;
      }
    }
    if (!frozeAny) {
      for (let i = 0; i < count; i += 1) {
        if (frozen[i]) continue;
        const ratio = unfrozenWeightSum > 0
          ? Math.max(0, options.weights[i]!) / unfrozenWeightSum
          : 1 / count;
        resolvedWidths[i] = ratio * remainingWidth;
      }
      break;
    }
  }

  const dividerPositions: number[] = [];
  let cursorX = options.rowLeft;
  for (let i = 0; i < count - 1; i += 1) {
    cursorX += resolvedWidths[i]!;
    dividerPositions.push(cursorX);
    cursorX += 1;
  }
  return dividerPositions;
}

export type FoldSide = "first" | "second";

// Overshoot the existing 12% limit deliberately. For tiny panes keep the
// threshold reachable even if the divider is already near the window edge.
const FOLD_OVERSHOOT_PX = 32;

function foldSide(raw: number, total: number, pxPerWeight: number, wasFolded: FoldSide | null): FoldSide | null {
  const limit = Math.min(MIN_PANE_WEIGHT, total / 2) * pxPerWeight;
  const threshold = limit - Math.min(FOLD_OVERSHOOT_PX, limit / 2);
  if (raw * pxPerWeight <= threshold + (wasFolded === "first" ? 8 : 0)) return "first";
  if ((total - raw) * pxPerWeight <= threshold + (wasFolded === "second" ? 8 : 0)) return "second";
  return null;
}

/** Runs live pointer resizing between two adjacent children of any horizontal or vertical split branch. */
export function startSplitChildrenResizeSession(options: {
  axis: SplitAxis;
  branchElement: HTMLElement;
  branchWeightSum: number;
  divider: HTMLElement;
  event: Pick<PointerEvent, "clientX" | "clientY" | "pointerId">;
  firstChildId: string;
  firstChildIndex: number;
  firstChildWeight: number;
  hasAnyTopEdgePane: boolean;
  rootElement: HTMLElement;
  secondChildId: string;
  secondChildIndex: number;
  secondChildWeight: number;
  siblingWeights: readonly number[];
  topEdgePaneIdsForChildren?: readonly string[] | undefined;
  folded: FoldSide | null;
  onCommit: (deltaRatio: number, folded: FoldSide | null) => void;
}): (() => void) | null {
  const isHorizontal = options.axis === "horizontal";
  const branchRect = options.branchElement.getBoundingClientRect();
  const branchSpan = isHorizontal ? branchRect.width : branchRect.height;
  if (branchSpan <= 0) return null;

  const firstChildEl = queryDirectChildByNodeId(options.branchElement, options.firstChildId);
  const secondChildEl = queryDirectChildByNodeId(options.branchElement, options.secondChildId);

  const topEdgeIds = isHorizontal ? options.topEdgePaneIdsForChildren : undefined;
  const firstTitlebarId = topEdgeIds?.[options.firstChildIndex];
  const secondTitlebarId = topEdgeIds?.[options.secondChildIndex];
  const firstTitlebarEl = firstTitlebarId === undefined ? null : queryTitlebarSplitGroup(firstTitlebarId);
  const secondTitlebarEl = secondTitlebarId === undefined ? null : queryTitlebarSplitGroup(secondTitlebarId);

  const groupsEl = topEdgeIds !== undefined && topEdgeIds.length >= 2
    ? document.querySelector<HTMLElement>(".app-titlebar__split-groups")
    : null;
  const groupsRect = groupsEl?.getBoundingClientRect() ?? null;
  const rowGroupEls = topEdgeIds !== undefined && groupsRect !== null && groupsRect.width > 0
    ? topEdgeIds.map(queryTitlebarSplitGroup)
    : null;
  const childMinWidths = topEdgeIds !== undefined && rowGroupEls !== null
    ? Array.from(options.branchElement.children)
        .filter((child): child is HTMLElement => child instanceof HTMLElement && child.dataset.splitNodeId !== undefined)
        .map((el) => {
          const parsed = Number.parseFloat(getComputedStyle(el).minWidth);
          return Number.isFinite(parsed) ? parsed : 0;
        })
    : null;

  const originCoord = isHorizontal ? options.event.clientX : options.event.clientY;
  const total = options.firstChildWeight + options.secondChildWeight;
  const start = options.folded === "first" ? 0 : options.folded === "second" ? total : options.firstChildWeight;
  const pxPerWeight = branchSpan / options.branchWeightSum;
  const initialFlex = [firstChildEl, secondChildEl, firstTitlebarEl, secondTitlebarEl]
    .map(element => ({ element, flex: element?.style.flex ?? "" }));
  const titlebarFlex = initialFlex.slice(2);
  let folded = options.folded;
  let moved = false;
  let appliedDelta = 0;

  options.rootElement.dataset.splitResizing = "true";

  return beginLivePanelResizeSession({
    axis: isHorizontal ? "x" : "y",
    divider: options.divider,
    initialSize: start,
    liveResizeId: isHorizontal ? "workbench-split-cols" : "workbench-split-rows",
    pointerId: options.event.pointerId,
    onMove: (moveEvent) => {
      const currentCoord = isHorizontal ? moveEvent.clientX : moveEvent.clientY;
      const distance = currentCoord - originCoord;
      if (!moved && Math.abs(distance) < 3) return;
      moved = true;
      const raw = start + distance / pxPerWeight;
      folded = foldSide(raw, total, pxPerWeight, folded);
      const next = folded === null
        ? computeAdjacentWeightPair(options.firstChildWeight, options.secondChildWeight, raw - options.firstChildWeight)
        : { left: folded === "first" ? 0 : total, right: folded === "second" ? 0 : total, appliedDelta: 0 };
      appliedDelta = next.appliedDelta;
      const firstFlex = `${next.left} 1 0px`;
      const secondFlex = `${next.right} 1 0px`;
      if (firstChildEl !== null) firstChildEl.style.flex = firstFlex;
      if (secondChildEl !== null) secondChildEl.style.flex = secondFlex;

      if (folded !== null) {
        // Leave tab groups accessible while a pane is folded.
        for (const { element, flex } of titlebarFlex) if (element) element.style.flex = flex;
        return next.left;
      }
      if (isHorizontal) {
        if (firstTitlebarEl !== null) firstTitlebarEl.style.flex = firstFlex;
        if (secondTitlebarEl !== null) secondTitlebarEl.style.flex = secondFlex;

        if (
          topEdgeIds !== undefined
          && groupsRect !== null
          && groupsRect.width > 0
          && rowGroupEls !== null
          && childMinWidths !== null
          && rowGroupEls.every((el) => el !== null)
        ) {
          const weights = options.siblingWeights.map((weight, index) => (
            index === options.firstChildIndex
              ? next.left
              : index === options.secondChildIndex
                ? next.right
                : weight
          ));
          const dividerPositions = computeRowDividerPositions({
            rowLeft: branchRect.left,
            rowWidth: branchRect.width,
            weights,
            minWidths: childMinWidths,
          });
          const widths = computeTitlebarSplitGroupWidths({
            dividerPositions,
            groupsLeft: groupsRect.left,
            groupsWidth: groupsRect.width,
            lastPaneRight: branchRect.right,
          });
          applyTitlebarSplitGroupWidths(rowGroupEls, widths);
        } else if (options.hasAnyTopEdgePane) {
          syncTopEdgeTitlebarSplitGroups(options.rootElement);
        }
      }
      return next.left;
    },
    onEnd: (_size, released) => {
      delete options.rootElement.dataset.splitResizing;
      if (!released || folded !== null || options.folded !== null) {
        for (const { element, flex } of initialFlex) if (element) element.style.flex = flex;
      }
      if (released && (options.folded !== null || folded !== null || appliedDelta !== 0)) {
        options.onCommit(appliedDelta, moved ? folded : null);
      } else if (isHorizontal && options.hasAnyTopEdgePane) {
        syncTopEdgeTitlebarSplitGroups(options.rootElement);
      }
    },
  });
}
