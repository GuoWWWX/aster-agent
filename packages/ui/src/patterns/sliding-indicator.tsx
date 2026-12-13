import { m, useReducedMotion } from "motion/react";
import {
  useCallback,
  useEffect,
  useRef,
  useState,
  type ReactElement,
  type RefObject,
} from "react";

import { cn } from "../lib/cn.js";

export type SlidingActiveIndicatorProps = {
  activeKey: string | null;
  className?: string | undefined;
  containerRef: RefObject<HTMLElement | null>;
  contentRef?: RefObject<HTMLElement | null> | undefined;
  layoutKey?: string | number | undefined;
  targetSelector: string;
};

type IndicatorRect = {
  height: number;
  width: number;
  x: number;
  y: number;
};

type IndicatorState = IndicatorRect & {
  animate: boolean;
};

const HIDDEN_ANCESTOR_SELECTOR =
  '.ui-collapsible-grid[data-open="false"], [data-ui-collapsible-panel][data-state="closed"], [data-slot="collapsible-panel"][data-state="closed"], [data-ui-collapsible][data-state="closed"], [hidden], [inert], [aria-hidden="true"]';

const INSTANT_TRANSITION = { duration: 0 } as const;
const SPRING_TRANSITION = {
  type: "spring",
  stiffness: 420,
  damping: 34,
  mass: 0.72,
} as const;

function measureRelativeRect(
  container: HTMLElement,
  target: HTMLElement,
): IndicatorRect | null {
  if (target.closest(HIDDEN_ANCESTOR_SELECTOR) !== null) return null;
  const width = target.offsetWidth;
  const height = target.offsetHeight;
  if (width <= 0 || height <= 0) return null;
  const containerRect = container.getBoundingClientRect();
  const targetRect = target.getBoundingClientRect();
  if (targetRect.width <= 0 || targetRect.height <= 0) {
    return null;
  }
  const containerOriginLeft = containerRect.left + container.clientLeft;
  const containerOriginTop = containerRect.top + container.clientTop;
  const centerX =
    targetRect.left - containerOriginLeft + container.scrollLeft + targetRect.width / 2;
  const centerY =
    targetRect.top - containerOriginTop + container.scrollTop + targetRect.height / 2;
  return {
    height,
    width,
    x: Math.round((centerX - width / 2) * 2) / 2,
    y: Math.round((centerY - height / 2) * 2) / 2,
  };
}

function findVisibleTarget(
  container: HTMLElement,
  targetSelector: string,
): { rect: IndicatorRect; target: HTMLElement } | null {
  const candidates = container.querySelectorAll<HTMLElement>(targetSelector);
  for (const candidate of candidates) {
    const rect = measureRelativeRect(container, candidate);
    if (rect !== null) {
      return { rect, target: candidate };
    }
  }
  return null;
}

/**
 * Reusable spring-animated sliding active pill compatible with LazyMotion strict mode.
 * Measures the active element's untransformed bounds relative to `containerRef` so
 * selection glides smoothly between items without interrupting rapid layout changes.
 */
export function SlidingActiveIndicator({
  activeKey,
  className,
  containerRef,
  contentRef,
  layoutKey,
  targetSelector,
}: SlidingActiveIndicatorProps): ReactElement | null {
  const reducedMotion = useReducedMotion();
  const prevActiveKeyRef = useRef<string | null | undefined>(undefined);
  const hasVisibleRectRef = useRef(false);
  const [rect, setRect] = useState<IndicatorState | null>(null);

  const measure = useCallback(
    (shouldAnimate: boolean): void => {
      const container = containerRef.current;
      if (container === null) return;
      const next = activeKey === null ? null : findVisibleTarget(container, targetSelector)?.rect ?? null;
      if (next === null) {
        hasVisibleRectRef.current = false;
        container.removeAttribute("data-sliding-indicator");
        setRect((prev) => (prev === null ? prev : null));
        return;
      }
      const animate = shouldAnimate && hasVisibleRectRef.current;
      hasVisibleRectRef.current = true;
      if (!container.hasAttribute("data-sliding-indicator")) {
        container.setAttribute("data-sliding-indicator", "active");
      }
      setRect((prev) => {
        if (
          prev !== null
          && prev.x === next.x
          && prev.y === next.y
          && prev.width === next.width
          && prev.height === next.height
        ) {
          return prev;
        }
        return { ...next, animate };
      });
    },
    [activeKey, containerRef, targetSelector],
  );

  // The container belongs to the parent. Its ref is attached after child
  // layout effects on the first mount.
  useEffect(() => {
    const container = containerRef.current;
    if (container === null) return;
    const changed = prevActiveKeyRef.current !== undefined && prevActiveKeyRef.current !== activeKey;
    prevActiveKeyRef.current = activeKey;
    if (activeKey === null) {
      measure(false);
      return;
    }

    // Reading offsets while the new pane is being committed forces layout of
    // the whole window. The initial ResizeObserver delivery already has layout.
    let animate = changed;
    let disposed = false;
    const update = (): void => {
      if (disposed) return;
      measure(animate);
      animate = false;
    };
    const observer = typeof ResizeObserver === "undefined" ? null : new ResizeObserver(update);
    if (!changed || observer === null) update();
    if (observer !== null) {
      observer.observe(container);
      if (contentRef?.current != null) observer.observe(contentRef.current);
      for (const candidate of container.querySelectorAll<HTMLElement>(targetSelector)) {
        observer.observe(candidate);
      }
    }
    // Scrolling moves the pointer across many rows. Their color, opacity and
    // icon transitions cannot change the location of the selected row.
    const onTransitionEnd = (event: TransitionEvent): void => {
      if (event.propertyName === "opacity" || event.propertyName === "color"
        || event.propertyName === "background-color" || event.propertyName === "transform"
        || event.propertyName === "scale" || event.propertyName === "box-shadow") return;
      update();
    };
    container.addEventListener("transitionend", onTransitionEnd);
    return () => {
      disposed = true;
      observer?.disconnect();
      container.removeEventListener("transitionend", onTransitionEnd);
    };
  }, [activeKey, containerRef, contentRef, layoutKey, measure, targetSelector]);

  useEffect(() => {
    const container = containerRef.current;
    return () => {
      container?.removeAttribute("data-sliding-indicator");
    };
  }, [containerRef]);

  if (rect === null) return null;

  return (
    <m.span
      aria-hidden="true"
      data-slot="sliding-active-indicator"
      initial={false}
      animate={{ height: rect.height, width: rect.width, x: rect.x, y: rect.y }}
      transition={
        !rect.animate || reducedMotion === true ? INSTANT_TRANSITION : SPRING_TRANSITION
      }
      style={{ willChange: "transform, width, height" }}
      className={cn("pointer-events-none absolute top-0 left-0 z-0", className)}
    />
  );
}
