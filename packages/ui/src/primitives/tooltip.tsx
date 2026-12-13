import { Tooltip as TooltipPrimitive } from "@base-ui/react/tooltip";
import { useRender } from "@base-ui/react/use-render";
import { createContext, useCallback, useContext, useEffect, useId, useRef, useState, type ComponentProps, type ReactElement, type ReactNode } from "react";

import { cn } from "../lib/cn.js";
import { useOverlayZIndex } from "../portal/overlay-layer.js";
import { useOverlayHost } from "../portal/overlay-portal.js";

export function TooltipProvider({
  delayDuration = 0,
  skipDelayDuration = 0,
  ...props
}: ComponentProps<typeof TooltipPrimitive.Provider> & {
  delayDuration?: number | undefined;
  skipDelayDuration?: number | undefined;
}): ReactElement {
  return (
    <TooltipPrimitive.Provider
      delay={delayDuration}
      timeout={skipDelayDuration}
      {...props}
    />
  );
}

export const TooltipSideContext = createContext<ComponentProps<typeof TooltipPrimitive.Positioner>["side"]>("top");

export type TooltipAnchorProps = {
  children: ReactElement;
  content: ReactNode;
  contentClassName?: string | undefined;
  delay?: number | undefined;
  disabled?: boolean | undefined;
  hideArrow?: boolean | undefined;
  interactive?: boolean | undefined;
  open?: boolean | undefined;
  onOpenChange?: ((open: boolean) => void) | undefined;
  side?: ComponentProps<typeof TooltipPrimitive.Positioner>["side"] | undefined;
  sideOffset?: number | undefined;
};

export function TooltipAnchor({
  children,
  content,
  contentClassName,
  delay = 0,
  disabled = false,
  hideArrow = false,
  interactive = false,
  open,
  onOpenChange,
  side,
  sideOffset = 5,
}: TooltipAnchorProps): ReactElement {
  const tooltipId = useId();
  const defaultSide = useContext(TooltipSideContext);
  const { container, pointerEventName } = useOverlayHost();
  const zIndex = useOverlayZIndex(120);
  const triggerRef = useRef<HTMLButtonElement>(null);
  const contentRef = useRef<HTMLDivElement>(null);
  const pointerRef = useRef<{ clientX: number; clientY: number } | null>(null);
  const hoverTimerRef = useRef<number | null>(null);
  const dismissedByTrigger = useRef(false);
  const draggingSelectionRef = useRef(false);
  const [visible, setVisible] = useState(false);
  const [selecting, setSelecting] = useState(false);
  const hasContent = content !== null
    && content !== undefined
    && content !== false
    && (typeof content !== "string" || content.trim().length > 0);
  const canOpen = hasContent || (onOpenChange !== undefined && content !== false && (typeof content !== "string" || content.trim().length > 0));
  const isOpen = hasContent && (open ?? visible);
  const clearHoverTimer = useCallback((): void => {
    if (hoverTimerRef.current !== null) {
      window.clearTimeout(hoverTimerRef.current);
      hoverTimerRef.current = null;
    }
  }, []);
  useEffect(() => clearHoverTimer, [clearHoverTimer]);
  const changeOpen = useCallback((value: boolean): void => {
    if (value && (!canOpen || dismissedByTrigger.current)) return;
    if (!value) {
      clearHoverTimer();
      draggingSelectionRef.current = false;
      setSelecting(false);
      pointerRef.current = null;
    }
    setVisible(value);
    onOpenChange?.(value);
  }, [canOpen, clearHoverTimer, onOpenChange]);
  useEffect(() => {
    if (!isOpen) return;
    const documents = new Set([triggerRef.current?.ownerDocument, container?.ownerDocument, contentRef.current?.ownerDocument]);
    const close = (): void => changeOpen(false);
    const stayOpen = (event: Pick<PointerEvent, "target" | "clientX" | "clientY">): boolean =>
      interactive
        ? withinTooltip(triggerRef.current, contentRef.current, event)
        : pointerWithin(triggerRef.current, event);
    const blur = (): void => {
      if (interactive) {
        const popupDocument = contentRef.current?.ownerDocument;
        if (popupDocument !== triggerRef.current?.ownerDocument && popupDocument?.hasFocus()) return;
      }
      close();
    };
    const pointerUp = (): void => {
      draggingSelectionRef.current = false;
    };
    const move = (event: PointerEvent): void => {
      pointerRef.current = { clientX: event.clientX, clientY: event.clientY };
      if (interactive && draggingSelectionRef.current) {
        if (event.buttons !== 0) return;
        draggingSelectionRef.current = false;
      }
      if (!stayOpen(event)) close();
    };
    const nativeMove = (event: Event): void => {
      if (interactive && draggingSelectionRef.current) return;
      const detail = (event as CustomEvent<{ x?: unknown; y?: unknown }>).detail;
      if (typeof detail?.x !== "number" || typeof detail.y !== "number") return;
      const point = { clientX: detail.x, clientY: detail.y };
      // A keyboard-opened hint stays until the pointer actually moves.
      if (pointerRef.current === null) {
        pointerRef.current = point;
        return;
      }
      pointerRef.current = point;
      if (!stayOpen({ ...point, target: null })) close();
    };
    if (pointerEventName !== undefined) {
      window.addEventListener(pointerEventName, nativeMove);
    }
    for (const doc of documents) {
      doc?.addEventListener("pointermove", move, true);
      if (interactive) doc?.addEventListener("pointerup", pointerUp, true);
      doc?.defaultView?.addEventListener("blur", blur);
    }
    return () => {
      if (pointerEventName !== undefined) {
        window.removeEventListener(pointerEventName, nativeMove);
      }
      for (const doc of documents) {
        doc?.removeEventListener("pointermove", move, true);
        if (interactive) doc?.removeEventListener("pointerup", pointerUp, true);
        doc?.defaultView?.removeEventListener("blur", blur);
      }
    };
  }, [isOpen, interactive, changeOpen, container, pointerEventName]);
  const dismissFromTrigger = (): void => {
    clearHoverTimer();
    dismissedByTrigger.current = true;
    changeOpen(false);
  };
  // Hover and focus are already controlled here across both documents. Keep
  // the trigger mounted and create positioning machinery only for open hints.
  const trigger = useRender({
    render: disabled ? <span className="inline-flex">{children}</span> : children,
    ref: triggerRef,
    props: {
      "aria-describedby": isOpen ? tooltipId : undefined,
      "data-popup-open": isOpen ? "" : undefined,
      onFocus: () => {
        if (!canOpen) return;
        clearHoverTimer();
        changeOpen(true);
      },
      onPointerDown: dismissFromTrigger,
      onClick: dismissFromTrigger,
      onKeyDown: (event) => {
        if (event.key === "Tab") dismissedByTrigger.current = false;
      },
      onPointerMove: (event) => {
        if (event.pointerType === "touch") return;
        event.preventDefault();
        pointerRef.current = { clientX: event.clientX, clientY: event.clientY };
        if (!canOpen || isOpen || dismissedByTrigger.current) return;
        if (delay <= 0) {
          changeOpen(true);
          return;
        }
        if (hoverTimerRef.current === null) {
          hoverTimerRef.current = window.setTimeout(() => {
            hoverTimerRef.current = null;
            changeOpen(true);
          }, delay);
        }
      },
      onBlur: (event) => {
        clearHoverTimer();
        if (interactive && pointerRef.current !== null && pointerWithin(contentRef.current, { ...pointerRef.current, target: event.relatedTarget })) event.preventDefault();
        else changeOpen(false);
      },
      onPointerLeave: (event) => {
        clearHoverTimer();
        dismissedByTrigger.current = false;
        event.preventDefault();
        if (!interactive || !withinTooltip(triggerRef.current, contentRef.current, { target: event.relatedTarget, clientX: event.clientX, clientY: event.clientY })) {
          changeOpen(false);
        }
      },
    } satisfies ComponentProps<"button"> & { "data-popup-open"?: string | undefined },
  });
  return (
    <>
      {trigger}
      {isOpen ? (
        <TooltipPrimitive.Root open onOpenChange={changeOpen}>
          <TooltipPrimitive.Portal container={container}>
            <TooltipPrimitive.Positioner
              anchor={triggerRef}
              className={interactive ? undefined : "pointer-events-none"}
              style={{ zIndex }}
              collisionPadding={5}
              side={side ?? defaultSide ?? "top"}
              sideOffset={sideOffset}
            >
              <TooltipPrimitive.Popup
                ref={contentRef}
                id={tooltipId}
                role="tooltip"
                onPointerDown={interactive ? (event) => {
                  event.stopPropagation();
                  setSelecting(true);
                  if (event.button === 0) draggingSelectionRef.current = true;
                } : undefined}
                onMouseDown={interactive ? (event) => {
                  event.stopPropagation();
                } : undefined}
                onClick={interactive ? (event) => {
                  event.stopPropagation();
                } : undefined}
                onDoubleClick={interactive ? (event) => {
                  event.stopPropagation();
                } : undefined}
                onContextMenu={interactive ? (event) => {
                  event.stopPropagation();
                } : undefined}
                onPointerLeave={interactive ? (event) => {
                  if (draggingSelectionRef.current && event.buttons !== 0) return;
                  if (!withinTooltip(triggerRef.current, contentRef.current, { target: event.relatedTarget, clientX: event.clientX, clientY: event.clientY })) changeOpen(false);
                } : undefined}
                data-native-view-overlay=""
                data-native-overlay-tooltip=""
                data-ui-tooltip=""
                data-native-overlay-interactive={interactive && selecting ? "true" : "false"}
                className={cn(
                  "rounded-[var(--app-radius)] border border-[var(--app-tooltip-background)] bg-[var(--app-tooltip-background)] px-2 py-1 text-[length:var(--app-font-size-caption)] font-medium leading-4 text-[var(--app-tooltip-foreground)] shadow-md break-words",
                  interactive
                    ? "max-w-[min(420px,calc(100vw-24px))] cursor-text select-text [overflow-wrap:anywhere]"
                    : "pointer-events-none max-w-64 select-none",
                  contentClassName,
                )}
              >
                {content}
                {hideArrow ? null : (
                  <TooltipPrimitive.Arrow className="size-2 data-[side=top]:-bottom-1 data-[side=bottom]:-top-1 data-[side=left]:-right-1 data-[side=right]:-left-1">
                    <span className="block size-full rotate-45 bg-[var(--app-tooltip-background)]" />
                  </TooltipPrimitive.Arrow>
                )}
              </TooltipPrimitive.Popup>
            </TooltipPrimitive.Positioner>
          </TooltipPrimitive.Portal>
        </TooltipPrimitive.Root>
      ) : null}
    </>
  );
}

// Keep the narrow space between the trigger and popup traversable without a hide delay.
function withinTooltip(trigger: HTMLElement | null, content: HTMLElement | null, event: Pick<PointerEvent, "target" | "clientX" | "clientY">): boolean {
  if (pointerWithin(trigger, event) || pointerWithin(content, event, 1)) return true;
  if (trigger === null || content === null) return false;
  const a = trigger.getBoundingClientRect();
  const b = content.getBoundingClientRect();
  if (a.width <= 0 || b.width <= 0) return false;
  const { clientX: x, clientY: y } = event;
  if (b.bottom <= a.top + 1 || a.bottom <= b.top + 1) {
    return y >= Math.min(a.bottom, b.bottom) - 1 && y <= Math.max(a.top, b.top) + 1
      && x >= Math.min(a.left, b.left) - 1 && x <= Math.max(a.right, b.right) + 1;
  }
  if (b.right <= a.left + 1 || a.right <= b.left + 1) {
    return x >= Math.min(a.right, b.right) - 1 && x <= Math.max(a.left, b.left) + 1
      && y >= Math.min(a.top, b.top) - 1 && y <= Math.max(a.bottom, b.bottom) + 1;
  }
  return false;
}

// Native portals share window coordinates, but their DOM targets belong to another document.
function pointerWithin(element: HTMLElement | null, event: Pick<PointerEvent, "target" | "clientX" | "clientY">, tolerance = 0): boolean {
  if (element === null) return false;
  if (event.target !== null && "nodeType" in event.target && element.contains(event.target as Node)) return true;
  const rect = element.getBoundingClientRect();
  return rect.width > 0 && rect.height > 0
    && event.clientX >= rect.left - tolerance && event.clientX <= rect.right + tolerance
    && event.clientY >= rect.top - tolerance && event.clientY <= rect.bottom + tolerance;
}
