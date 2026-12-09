import type { WorkbenchDragPayload } from "@/shared/ui/conversation-drag.js";
import {
  resolveConversationSplitDropZone,
  resolvePaneDropZone,
  type PaneDropZone,
  type SplitDirection,
  type WorkbenchPane,
} from "./workbench-split-model.js";

export type WorkbenchDropTarget =
  | { kind: "pane"; paneId: string; zone: PaneDropZone }
  | { kind: "branch"; branchId: string; zone: SplitDirection };

const BRANCH_RECT_TOLERANCE_PX = 4;
const BRANCH_SEAM_HALF_WIDTH_PX = 36;
const BRANCH_OUTER_EDGE_BAND_PX = 24;

function domDepth(element: Element): number {
  let depth = 0;
  let current = element.parentElement;
  while (current !== null) {
    depth += 1;
    current = current.parentElement;
  }
  return depth;
}

/** Resolves a full-span branch split target near sibling divider seams or branch outer edges. */
export function resolveBranchSpanDropTarget(options: {
  rootElement: HTMLElement;
  clientX: number;
  clientY: number;
  canSplit: boolean;
}): { kind: "branch"; branchId: string; zone: SplitDirection } | null {
  if (!options.canSplit) return null;
  const { clientX, clientY, rootElement } = options;

  const branches = Array.from(
    rootElement.querySelectorAll<HTMLElement>(".workbench-split-branch[data-split-id]"),
  )
    .map((element) => ({
      branchId: element.dataset.splitId ?? "",
      depth: domDepth(element),
      direction: element.dataset.splitDirection,
      element,
      rect: element.getBoundingClientRect(),
    }))
    .filter((entry) => (
      entry.branchId.length > 0
      && (entry.direction === "horizontal" || entry.direction === "vertical")
      && entry.rect.width > 0
      && entry.rect.height > 0
      && clientX >= entry.rect.left - BRANCH_RECT_TOLERANCE_PX
      && clientX <= entry.rect.right + BRANCH_RECT_TOLERANCE_PX
      && clientY >= entry.rect.top - BRANCH_RECT_TOLERANCE_PX
      && clientY <= entry.rect.bottom + BRANCH_RECT_TOLERANCE_PX
    ))
    .sort((left, right) => right.depth - left.depth);

  for (const branch of branches) {
    const dividers = Array.from(branch.element.children).filter(
      (child): child is HTMLElement => child.classList.contains("workbench-split-divider"),
    );
    for (const divider of dividers) {
      const dividerRect = divider.getBoundingClientRect();
      if (dividerRect.width <= 0 && dividerRect.height <= 0) continue;
      if (branch.direction === "horizontal") {
        const dividerCenterX = (dividerRect.left + dividerRect.right) / 2;
        if (Math.abs(clientX - dividerCenterX) <= BRANCH_SEAM_HALF_WIDTH_PX) {
          const branchCenterY = (branch.rect.top + branch.rect.bottom) / 2;
          return {
            kind: "branch",
            branchId: branch.branchId,
            zone: clientY < branchCenterY ? "top" : "bottom",
          };
        }
      } else {
        const dividerCenterY = (dividerRect.top + dividerRect.bottom) / 2;
        if (Math.abs(clientY - dividerCenterY) <= BRANCH_SEAM_HALF_WIDTH_PX) {
          const branchCenterX = (branch.rect.left + branch.rect.right) / 2;
          return {
            kind: "branch",
            branchId: branch.branchId,
            zone: clientX < branchCenterX ? "left" : "right",
          };
        }
      }
    }
  }

  for (const branch of branches) {
    if (branch.direction === "horizontal") {
      if (branch.rect.bottom - clientY <= BRANCH_OUTER_EDGE_BAND_PX) {
        return { kind: "branch", branchId: branch.branchId, zone: "bottom" };
      }
      if (clientY - branch.rect.top <= BRANCH_OUTER_EDGE_BAND_PX) {
        return { kind: "branch", branchId: branch.branchId, zone: "top" };
      }
    } else {
      if (clientX - branch.rect.left <= BRANCH_OUTER_EDGE_BAND_PX) {
        return { kind: "branch", branchId: branch.branchId, zone: "left" };
      }
      if (branch.rect.right - clientX <= BRANCH_OUTER_EDGE_BAND_PX) {
        return { kind: "branch", branchId: branch.branchId, zone: "right" };
      }
    }
  }

  return null;
}

const DROPPABLE_COMPOSER_SELECTOR =
  '.conversation-workspace__composer-surface[data-mention-droppable="true"], .conversation-workspace__composer[data-mention-droppable="true"]';
const DROPPABLE_COMPOSER_SURFACE_SELECTOR =
  '.conversation-workspace__composer-surface[data-mention-droppable="true"]';
const HIDDEN_ANCESTOR_SELECTOR = '[aria-hidden="true"], .hidden';

function distanceSquaredToRect(rect: DOMRect, x: number, y: number): number {
  const dx = x < rect.left ? rect.left - x : x > rect.right ? x - rect.right : 0;
  const dy = y < rect.top ? rect.top - y : y > rect.bottom ? y - rect.bottom : 0;
  return dx * dx + dy * dy;
}

/** Finds the active, non-hidden composer surface inside a pane for @mention hit-testing. */
export function findVisibleComposerSurface(paneElement: HTMLElement): HTMLElement | null {
  const candidates = Array.from(
    paneElement.querySelectorAll<HTMLElement>(DROPPABLE_COMPOSER_SURFACE_SELECTOR),
  ).filter((candidate) => candidate.closest(HIDDEN_ANCESTOR_SELECTOR) === null);

  if (candidates.length === 0) return null;

  for (const candidate of candidates) {
    const rect = candidate.getBoundingClientRect();
    if (rect.width > 0 && rect.height > 0) return candidate;
  }
  return candidates[0] ?? null;
}

export function isTargetInsideDroppableComposer(
  target: EventTarget | null,
  payload: WorkbenchDragPayload | null,
): boolean {
  return (
    payload?.kind === "conversation"
    && target instanceof Element
    && target.closest(DROPPABLE_COMPOSER_SELECTOR) !== null
  );
}

export function isTargetInsidePaneBar(target: EventTarget | null): boolean {
  return target instanceof Element && target.closest(".workbench-split-pane__bar") !== null;
}

/** Resolves the hovered split pane, falling back to the nearest pane when dragging across dividers or edges. */
export function resolveTargetPaneElement(
  rootElement: HTMLElement,
  target: EventTarget | null,
  clientX: number,
  clientY: number,
): HTMLElement | null {
  if (rootElement.dataset.splitMode !== "true") return rootElement;

  if (target instanceof Element) {
    const direct = target.closest<HTMLElement>("[data-pane-id]");
    if (direct !== null && rootElement.contains(direct)) return direct;
  }

  const paneElements = Array.from(rootElement.querySelectorAll<HTMLElement>("[data-pane-id]"));
  if (paneElements.length === 0) return null;

  let bestPane: HTMLElement | null = null;
  let bestDistance = Number.POSITIVE_INFINITY;
  for (const paneElement of paneElements) {
    const rect = paneElement.getBoundingClientRect();
    if (rect.width <= 0 || rect.height <= 0) continue;
    const distance = distanceSquaredToRect(rect, clientX, clientY);
    if (distance < bestDistance) {
      bestDistance = distance;
      bestPane = paneElement;
    }
  }
  return bestPane ?? paneElements[0] ?? null;
}

/** Resolves 4-way split or center drop zones consistently across single, split, empty, and non-chat panes. */
export function resolveEffectivePaneDropZone(options: {
  paneElement: HTMLElement;
  pane: WorkbenchPane;
  payload: WorkbenchDragPayload;
  clientX: number;
  clientY: number;
  canSplitHorizontal: boolean;
  canSplitVertical: boolean;
}): PaneDropZone | null {
  const paneBounds = options.paneElement.getBoundingClientRect();

  if (options.pane.activeTabId === null) {
    return resolvePaneDropZone(paneBounds, options.clientX, options.clientY, {
      canSplitHorizontal: options.canSplitHorizontal,
      canSplitVertical: options.canSplitVertical,
    });
  }

  const surface = options.payload.kind === "conversation"
    ? findVisibleComposerSurface(options.paneElement)
    : null;
  return resolveConversationSplitDropZone(
    paneBounds,
    surface?.getBoundingClientRect() ?? null,
    options.clientX,
    options.clientY,
    {
      canSplitHorizontal: options.canSplitHorizontal,
      canSplitVertical: options.canSplitVertical,
    },
  );
}
