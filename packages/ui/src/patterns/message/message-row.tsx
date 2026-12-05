import { ChevronDown, CircleAlert, CircleCheck, Info, TriangleAlert, X } from "lucide-react";
import {
  animate,
  m,
  useMotionValue,
  useTransform,
  type MotionStyle,
  type Transition,
} from "motion/react";
import {
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
  type PointerEvent as ReactPointerEvent,
  type ReactElement,
} from "react";
import {
  dismissMessage,
  getMessageExitVector,
  type AppMessage,
  type MessageType,
} from "./message-store.js";

const MESSAGE_ICONS: Record<MessageType, typeof Info> = {
  error: CircleAlert,
  info: Info,
  success: CircleCheck,
  warning: TriangleAlert,
};

const ENTER_SPRING: Transition = { type: "spring", stiffness: 450, damping: 25, mass: 0.72 };
const BOUNCE_SPRING: Transition = { type: "spring", stiffness: 480, damping: 16, mass: 0.62 };
const RESET_SPRING: Transition = { type: "spring", stiffness: 520, damping: 22, mass: 0.65 };

function defaultDurationMs(type: MessageType): number {
  if (type === "error") return 6_000;
  if (type === "warning") return 4_000;
  return 2_800;
}

function rubberBand(delta: number, limit = 24): number {
  const sign = delta < 0 ? -1 : 1;
  return sign * limit * (1 - Math.exp(-Math.abs(delta) / 90));
}

const slotVariants = {
  initial: { opacity: 0, scale: 0.95, y: -40 },
  animate: ({ index, reduced, stacked }: { index: number; reduced: boolean; stacked: boolean }) => {
    const depth = Math.min(index, 2);
    return {
      opacity: stacked ? (index > 2 ? 0 : Math.max(0.56, 1 - depth * 0.22)) : 1,
      scale: stacked ? 1 - depth * 0.045 : 1,
      transition: reduced ? { duration: 0 } : ENTER_SPRING,
      y: stacked ? depth * 7 : 0,
    };
  },
  exit: ({ id, reduced }: { id: string; reduced: boolean }) => {
    if (reduced) {
      return { opacity: 0, transition: { duration: 0 } };
    }
    const vector = getMessageExitVector(id);
    if (vector !== undefined) {
      return {
        opacity: 0,
        rotate: vector.rotate,
        scale: 0.94,
        transition: { duration: 0.2, ease: [0.32, 0.72, 0, 1] as const },
        x: vector.x,
        y: vector.y,
      };
    }
    return {
      opacity: 0,
      scale: 0.96,
      transition: { duration: 0.18, ease: [0.4, 0, 1, 1] as const },
      y: -18,
    };
  },
};

type DragGestureState = {
  active: boolean;
  lastTime: number;
  lastX: number;
  lastY: number;
  pointerId: number;
  pointerType: string;
  startX: number;
  startY: number;
  vx: number;
  vy: number;
};

export type MessageRowProps = {
  expanded: boolean;
  hasStack: boolean;
  index: number;
  item: AppMessage;
  onDraggingChange: (dragging: boolean) => void;
  onFrontHeight?: ((height: number) => void) | undefined;
  onToggleExpand: (hasDetails: boolean) => void;
  paused: boolean;
  reduced: boolean;
  widened: boolean;
};

/** Single animated, stackable and swipe-dismissible top message row. */
export function MessageRow({
  expanded,
  hasStack,
  index,
  item,
  onDraggingChange,
  onFrontHeight,
  onToggleExpand,
  paused,
  reduced,
  widened,
}: MessageRowProps): ReactElement {
  const Icon = MESSAGE_ICONS[item.type];
  const stacked = index > 0 && !expanded;
  const remainingRef = useRef(0);
  const cardRef = useRef<HTMLDivElement>(null);
  const titleRef = useRef<HTMLSpanElement>(null);
  const suppressClickRef = useRef(false);
  const [dragging, setDragging] = useState(false);
  const [overflowing, setOverflowing] = useState(false);

  const dragX = useMotionValue(0);
  const dragY = useMotionValue(0);
  const dragRotate = useTransform(dragX, [-220, 0, 220], [-6, 0, 6]);
  const dragOpacity = useTransform([dragX, dragY], ([x, y]: number[]) => {
    const distance = Math.hypot(x ?? 0, Math.min(0, y ?? 0) * 1.45);
    return Math.max(0.28, 1 - distance / 230);
  });

  const dragStateRef = useRef<DragGestureState | null>(null);

  useEffect(() => {
    remainingRef.current = item.duration ?? defaultDurationMs(item.type);
  }, [item]);

  useLayoutEffect(() => {
    if (widened || stacked) return;
    const element = titleRef.current;
    if (element === null) return;
    const checkOverflow = (): void => {
      setOverflowing(element.scrollWidth > element.clientWidth + 1);
    };
    checkOverflow();
    if (typeof ResizeObserver === "undefined") return;
    const observer = new ResizeObserver(checkOverflow);
    observer.observe(element);
    return () => observer.disconnect();
  }, [widened, stacked, item.title]);

  const hasDetails = Boolean(item.description?.trim()) || item.title.includes("\n") || overflowing;
  const canInteractClick = hasDetails || hasStack || widened;

  useEffect(() => {
    if (paused || dragging || remainingRef.current <= 0) return;
    const startedAt = performance.now();
    const timer = window.setTimeout(() => dismissMessage(item.id), Math.max(200, remainingRef.current));
    return () => {
      window.clearTimeout(timer);
      remainingRef.current = Math.max(0, remainingRef.current - (performance.now() - startedAt));
    };
  }, [item, paused, dragging]);

  useEffect(() => () => {
    if (dragStateRef.current !== null) {
      onDraggingChange(false);
    }
  }, [onDraggingChange]);

  useEffect(() => {
    if (index !== 0 || onFrontHeight === undefined) return;
    const node = cardRef.current;
    if (node === null) return;
    const reportHeight = (): void => onFrontHeight(node.offsetHeight);
    reportHeight();
    if (typeof ResizeObserver === "undefined") return;
    const observer = new ResizeObserver(reportHeight);
    observer.observe(node);
    return () => observer.disconnect();
  }, [index, onFrontHeight, item.title, item.description]);

  function handlePointerDown(event: ReactPointerEvent<HTMLDivElement>): void {
    if (stacked) return;
    if (event.pointerType === "mouse" && event.button !== 0) return;
    const target = event.target as HTMLElement | null;
    if (target?.closest(".ui-message-close") !== null) return;
    if (widened) {
      const text = event.currentTarget.querySelector(".ui-message-text");
      if (text !== null && target !== null && text.contains(target) && text.scrollHeight > text.clientHeight + 2) {
        if (event.pointerType !== "mouse") return;
        const rect = text.getBoundingClientRect();
        if (event.clientX >= rect.right - 14) return;
      }
    }

    try {
      event.currentTarget.setPointerCapture(event.pointerId);
    } catch {
      // Synthetic pointer events in jsdom do not have an active pointer capture target.
    }
    dragStateRef.current = {
      active: false,
      lastTime: performance.now(),
      lastX: event.clientX,
      lastY: event.clientY,
      pointerId: event.pointerId,
      pointerType: event.pointerType,
      startX: event.clientX,
      startY: event.clientY,
      vx: 0,
      vy: 0,
    };
  }

  function handlePointerMove(event: ReactPointerEvent<HTMLDivElement>): void {
    const state = dragStateRef.current;
    if (state === null || state.pointerId !== event.pointerId) return;

    const rawDx = event.clientX - state.startX;
    const rawDy = event.clientY - state.startY;
    const now = performance.now();
    const dxStep = event.clientX - state.lastX;
    const dyStep = event.clientY - state.lastY;
    const dt = now - state.lastTime;
    if (dt >= 4 || Math.hypot(dxStep, dyStep) >= 1) {
      const safeDt = Math.max(1, dt);
      const instVx = dxStep / safeDt;
      const instVy = dyStep / safeDt;
      state.vx = state.active ? state.vx * 0.35 + instVx * 0.65 : instVx;
      state.vy = state.active ? state.vy * 0.35 + instVy * 0.65 : instVy;
      state.lastX = event.clientX;
      state.lastY = event.clientY;
      state.lastTime = now;
    }

    const threshold = state.pointerType === "touch" ? 8 : 5;
    if (!state.active) {
      if (Math.hypot(rawDx, rawDy) < threshold) return;
      state.active = true;
      setDragging(true);
      onDraggingChange(true);
    }

    dragX.set(rawDx);
    dragY.set(rawDy <= 0 ? rawDy : rubberBand(rawDy, 16));
  }

  function finishDrag(event: ReactPointerEvent<HTMLDivElement>, cancelled: boolean): void {
    const state = dragStateRef.current;
    if (state === null || state.pointerId !== event.pointerId) return;
    dragStateRef.current = null;

    try {
      if (event.currentTarget.hasPointerCapture(event.pointerId)) {
        event.currentTarget.releasePointerCapture(event.pointerId);
      }
    } catch {
      // Ignore synthetic events without capture state.
    }

    if (state.active) {
      setDragging(false);
      onDraggingChange(false);
      suppressClickRef.current = true;
      window.setTimeout(() => {
        suppressClickRef.current = false;
      }, 80);
    }

    const rawDx = event.clientX - state.startX;
    const rawDy = event.clientY - state.startY;
    const isTouch = state.pointerType === "touch";

    if (!cancelled && state.active) {
      const horizontalDist = isTouch ? 56 : 68;
      const verticalDist = isTouch ? 30 : 34;
      const swipeRight = rawDx > horizontalDist || (rawDx > 20 && state.vx > 0.3);
      const swipeLeft = rawDx < -horizontalDist || (rawDx < -20 && state.vx < -0.3);
      const swipeUp = rawDy < -verticalDist || (rawDy < -12 && state.vy < -0.26);

      if ((swipeRight || swipeLeft) && (!swipeUp || Math.abs(rawDx) >= Math.abs(rawDy))) {
        const direction = swipeRight ? 1 : -1;
        dismissMessage(item.id, {
          rotate: direction * 8,
          x: direction * 280,
          y: Math.min(0, rawDy) * 0.4,
        });
        return;
      }
      if (swipeUp) {
        dismissMessage(item.id, {
          rotate: 0,
          x: rawDx * 0.35,
          y: -110,
        });
        return;
      }
    }

    animate(dragX, 0, RESET_SPRING);
    animate(dragY, 0, RESET_SPRING);
  }

  return (
    <m.div
      layout="position"
      className="ui-message-slot"
      data-stacked={stacked ? "true" : undefined}
      style={{ "--ui-message-index": index, zIndex: 20 - index } as MotionStyle}
      custom={{ id: item.id, index, reduced, stacked }}
      variants={slotVariants}
      initial="initial"
      animate="animate"
      exit="exit"
    >
      <m.div
        ref={cardRef}
        className="ui-message"
        data-dragging={dragging ? "true" : undefined}
        data-expandable={canInteractClick ? "true" : undefined}
        data-native-view-overlay={stacked ? undefined : ""}
        data-slot="app-message"
        data-type={item.type}
        data-widened={widened ? "true" : undefined}
        aria-expanded={hasDetails ? widened : undefined}
        aria-hidden={stacked ? true : undefined}
        style={{ opacity: dragOpacity, rotate: dragRotate, x: dragX, y: dragY }}
        {...(!reduced && !stacked && !dragging && !widened
          ? { whileHover: { transition: BOUNCE_SPRING, y: -1 } }
          : {})}
        {...(!reduced && !stacked && !dragging && !widened && canInteractClick
          ? { whileTap: { scale: 0.985, transition: BOUNCE_SPRING } }
          : {})}
        onPointerDown={handlePointerDown}
        onPointerMove={handlePointerMove}
        onPointerUp={(event) => finishDrag(event, false)}
        onPointerCancel={(event) => finishDrag(event, true)}
        onClick={(event) => {
          if (stacked) return;
          if (suppressClickRef.current) {
            suppressClickRef.current = false;
            return;
          }
          const target = event.target as HTMLElement | null;
          if (target?.closest(".ui-message-close") !== null) return;
          if (window.getSelection()?.toString()) return;
          if (!canInteractClick) return;
          onToggleExpand(hasDetails);
        }}
        onKeyDown={(event) => {
          if (event.key === "Escape") {
            event.stopPropagation();
            dismissMessage(item.id);
          }
        }}
      >
        <span className="ui-message-badge" aria-hidden="true">
          <Icon className="ui-message-icon" />
        </span>
        <div
          className="ui-message-text"
          role={item.type === "error" ? "alert" : "status"}
          aria-atomic="true"
        >
          <span ref={titleRef} className="ui-message-title">{item.title}</span>
          {item.description !== undefined && item.description.length > 0 ? (
            <span className="ui-message-description">{item.description}</span>
          ) : null}
        </div>
        {hasDetails ? (
          <span className="ui-message-expand" aria-hidden="true">
            <ChevronDown size={14} />
          </span>
        ) : null}
        <button
          type="button"
          className="ui-message-close"
          aria-label="关闭通知"
          onClick={() => dismissMessage(item.id)}
        >
          <X size={14} aria-hidden="true" />
        </button>
      </m.div>
    </m.div>
  );
}
