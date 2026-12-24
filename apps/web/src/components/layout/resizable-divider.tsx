import {
  useEffect,
  useRef,
  type KeyboardEvent,
  type PointerEvent as ReactPointerEvent,
  type ReactElement,
} from "react";
import { flushSync } from "react-dom";

import { cn } from "@agent/ui";
import { beginLivePanelResizeSession } from "./live-panel-resize.js";
import "./resizable-divider.css";

export const RESIZABLE_PANEL_COLLAPSE_THRESHOLD = 24;

export type ResizeDirection = "from-start" | "from-end";
export type ResizeOrientation = "vertical" | "horizontal";

export function clampResizablePanelWidth(
  width: number,
  min: number,
  max: number,
): number {
  return Math.min(max, Math.max(min, Math.round(width)));
}

export function getResizedPanelWidth(
  baseWidth: number,
  delta: number,
  direction: ResizeDirection,
): number {
  return direction === "from-start" ? baseWidth + delta : baseWidth - delta;
}

export type ResizeCollapseTransition = "collapse" | "expand" | null;

export function getResizeCollapseTransition(
  width: number,
  min: number,
  threshold: number,
  isCollapsed: boolean,
): ResizeCollapseTransition {
  if (!isCollapsed && width <= min - threshold) return "collapse";
  if (isCollapsed && width >= min + threshold) return "expand";
  return null;
}

type ResizableDividerProps = {
  ariaLabel: string;
  className?: string;
  collapsed?: boolean;
  collapseThreshold?: number;
  collapsible?: boolean;
  defaultSize?: number;
  keyboardStep?: number;
  direction: ResizeDirection;
  getMax?: () => number;
  liveResizeId?: string;
  max: number;
  min: number;
  orientation?: ResizeOrientation;
  onCollapsedChange?: (isCollapsed: boolean) => void;
  onCommitResize?: (width: number) => void;
  onDraggingChange?: (isDragging: boolean) => void;
  onPreviewResize?: (width: number) => void;
  onResize?: (width: number) => void;
  size: number;
};

/** A zero-layout divider with a generous hit area and hover-only indicator. */
export function ResizableDivider({
  ariaLabel,
  className,
  collapsed = false,
  collapseThreshold = RESIZABLE_PANEL_COLLAPSE_THRESHOLD,
  collapsible = true,
  defaultSize,
  keyboardStep = 16,
  direction,
  getMax,
  liveResizeId,
  max,
  min,
  orientation = "vertical",
  onCollapsedChange,
  onCommitResize,
  onDraggingChange,
  onPreviewResize,
  onResize,
  size,
}: ResizableDividerProps): ReactElement {
  const cleanupRef = useRef<(() => void) | null>(null);

  useEffect(
    () => () => cleanupRef.current?.(),
    [],
  );

  function handlePointerDown(event: ReactPointerEvent<HTMLDivElement>): void {
    if (event.button !== 0) return;

    event.preventDefault();
    const divider = event.currentTarget;
    const axis = orientation === "horizontal" ? "y" : "x";
    const resolvedMax = getMax ? getMax() : max;
    let baseWidth = collapsed ? min : Math.min(size, resolvedMax);
    let origin = axis === "x" ? event.clientX : event.clientY;
    let collapsedDuringDrag = collapsed;

    cleanupRef.current?.();
    onDraggingChange?.(true);

    cleanupRef.current = beginLivePanelResizeSession({
      axis,
      divider,
      initialSize: baseWidth,
      mouse: axis === "x" && direction === "from-end" && !collapsed && event.pointerType === "mouse"
        ? { originX: origin, min, max: resolvedMax } : undefined,
      liveResizeId,
      pointerId: event.pointerId,
      onMove: (moveEvent) => {
        const pointerCoord = axis === "x" ? moveEvent.clientX : moveEvent.clientY;
        const nextWidth = getResizedPanelWidth(
          baseWidth,
          pointerCoord - origin,
          direction,
        );

        const transition = collapsible ? getResizeCollapseTransition(
          nextWidth,
          min,
          collapseThreshold,
          collapsedDuringDrag,
        ) : null;
        if (transition === "collapse") {
          collapsedDuringDrag = true;
          flushSync(() => {
            (onPreviewResize ?? onResize)?.(min);
            onCollapsedChange?.(true);
          });
          return min;
        }

        if (transition === "expand") {
          collapsedDuringDrag = false;
          origin = pointerCoord;
          baseWidth = min;
          flushSync(() => {
            (onPreviewResize ?? onResize)?.(min);
            onCollapsedChange?.(false);
          });
          return min;
        }

        if (collapsedDuringDrag) {
          return null;
        }

        const latestWidth = clampResizablePanelWidth(nextWidth, min, resolvedMax);
        if (onPreviewResize !== undefined) {
          onPreviewResize(latestWidth);
        } else {
          flushSync(() => onResize?.(latestWidth));
        }
        return latestWidth;
      },
      onEnd: (finalSize) => {
        cleanupRef.current = null;
        onCommitResize?.(finalSize);
        onDraggingChange?.(false);
      },
    });
  }

  function handleKeyDown(event: KeyboardEvent<HTMLDivElement>): void {
    const resolvedMax = getMax ? getMax() : max;
    const step = keyboardStep;
    const grow = direction === "from-start" ? step : -step;
    const commit = onCommitResize ?? onResize;

    if (event.key === "Home") {
      event.preventDefault();
      commit?.(defaultSize ?? min);
      return;
    }

    if (event.key === "End") {
      event.preventDefault();
      commit?.(resolvedMax);
      return;
    }

    if (orientation === "vertical" && (event.key === "ArrowLeft" || event.key === "ArrowRight")) {
      event.preventDefault();
      const amount = event.key === "ArrowRight" ? grow : -grow;
      commit?.(clampResizablePanelWidth(Math.min(size, resolvedMax) + amount, min, resolvedMax));
      return;
    }

    if (orientation === "horizontal" && (event.key === "ArrowUp" || event.key === "ArrowDown")) {
      event.preventDefault();
      const amount = event.key === "ArrowDown" ? grow : -grow;
      commit?.(clampResizablePanelWidth(Math.min(size, resolvedMax) + amount, min, resolvedMax));
    }
  }

  const commitDoubleClick = onCommitResize ?? onResize;

  return (
    <div
      aria-label={ariaLabel}
      aria-orientation={orientation}
      aria-valuemin={min}
      aria-valuemax={max}
      aria-valuenow={size}
      className={cn("resizable-divider", className)}
      data-collapsed={String(collapsed)}
      data-direction={direction}
      data-orientation={orientation}
      role="separator"
      tabIndex={0}
      onKeyDown={handleKeyDown}
      onPointerDown={handlePointerDown}
      onDoubleClick={
        defaultSize === undefined || commitDoubleClick === undefined
          ? undefined
          : () => commitDoubleClick(defaultSize)
      }
    >
      <span aria-hidden="true" className="resizable-divider__grip" />
    </div>
  );
}
