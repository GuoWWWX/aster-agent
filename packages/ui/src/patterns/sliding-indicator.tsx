import { m, useReducedMotion } from "motion/react";
import {
  useCallback,
  useEffect,
  useLayoutEffect,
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
  const width = target.offsetWidth;
  const height = target.offsetHeight;
  if (width <= 0 || height <= 0) return null;
  if (target.closest(HIDDEN_ANCESTOR_SELECTOR) !== null) {
    return null;
  }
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
      container.setAttribute("data-sliding-indicator", "active");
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

  useLayoutEffect(() => {
    if (containerRef.current === null) return;
    const keyChanged =
      prevActiveKeyRef.current !== undefined && prevActiveKeyRef.current !== activeKey;
    prevActiveKeyRef.current = activeKey;
    measure(keyChanged);
  }, [activeKey, containerRef, layoutKey, measure]);

  useEffect(() => {
    if (containerRef.current === null) return;
    if (prevActiveKeyRef.current === undefined) {
      prevActiveKeyRef.current = activeKey;
      measure(false);
    } else if (!hasVisibleRectRef.current && activeKey !== null) {
      measure(false);
    }
  }, [activeKey, containerRef, layoutKey, measure]);

  useEffect(() => {
    const container = containerRef.current;
    if (container === null) return undefined;

    const handleTransitionEnd = (): void => {
      measure(false);
    };
    container.addEventListener("transitionend", handleTransitionEnd);

    let observer: ResizeObserver | null = null;
    if (typeof ResizeObserver !== "undefined") {
      observer = new ResizeObserver(() => measure(false));
      observer.observe(container);
      const contentNode = contentRef?.current;
      if (contentNode !== null && contentNode !== undefined) {
        observer.observe(contentNode);
      }
      const match =
        activeKey === null ? null : findVisibleTarget(container, targetSelector);
      if (match !== null) {
        observer.observe(match.target);
      }
    }

    return () => {
      observer?.disconnect();
      container.removeEventListener("transitionend", handleTransitionEnd);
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
