import { AnimatePresence, useReducedMotion } from "motion/react";
import {
  useEffect,
  useRef,
  useState,
  useSyncExternalStore,
  type CSSProperties,
  type ReactElement,
} from "react";
import { createPortal } from "react-dom";
import { useOverlayPortalContainer } from "../../portal/overlay-portal.js";
import { MessageRow } from "./message-row.js";
import { getMessagesSnapshot, subscribeMessages } from "./message-store.js";

/** Top-center floating message stack supporting hover expansion, detail widening, and swipe dismissal. */
export function MessageViewport(): ReactElement | null {
  const items = useSyncExternalStore(
    subscribeMessages,
    getMessagesSnapshot,
    getMessagesSnapshot,
  );
  const portalContainer = useOverlayPortalContainer();
  const reduced = useReducedMotion() === true;
  const [hovered, setHovered] = useState(false);
  const [focused, setFocused] = useState(false);
  const [widenedState, setWidenedState] = useState<{ frontId: string | null; id: string } | null>(null);
  const [stackOpen, setStackOpen] = useState(false);
  const [dragging, setDragging] = useState(false);
  const [hidden, setHidden] = useState(() => (typeof document === "undefined" ? false : document.hidden));
  const [frontHeight, setFrontHeight] = useState(0);
  const viewportRef = useRef<HTMLElement>(null);
  const returnFocusRef = useRef<HTMLElement | null>(null);

  const frontId = items[0]?.id ?? null;
  const widenedId = widenedState !== null
    && widenedState.frontId === frontId
    && items.some((item) => item.id === widenedState.id)
    ? widenedState.id
    : null;
  const hasWidened = widenedId !== null;
  const activeStackOpen = items.length > 1 && stackOpen;
  const expanded = items.length > 0 && (hasWidened || activeStackOpen || hovered || focused);

  useEffect(() => subscribeMessages(() => {
    if (getMessagesSnapshot().length > 0) return;
    setHovered(false);
    setFocused(false);
    setDragging(false);
    setStackOpen(false);
    setWidenedState(null);
  }), []);

  useEffect(() => {
    const onVisibility = (): void => {
      setHidden(document.hidden);
      if (document.hidden) {
        setHovered(false);
      }
    };
    const onWindowBlur = (): void => {
      setHovered(false);
      setFocused(false);
    };
    const onDocumentPointerLeave = (): void => {
      setHovered(false);
    };
    const onKeyDown = (event: KeyboardEvent): void => {
      if (event.key !== "F6" || viewportRef.current === null || viewportRef.current.childElementCount === 0) {
        return;
      }
      event.preventDefault();
      if (viewportRef.current.contains(document.activeElement)) {
        returnFocusRef.current?.focus();
        if (viewportRef.current.contains(document.activeElement) && document.activeElement instanceof HTMLElement) {
          document.activeElement.blur();
        }
      } else {
        returnFocusRef.current = document.activeElement as HTMLElement | null;
        viewportRef.current.querySelector("button")?.focus();
      }
    };
    document.addEventListener("visibilitychange", onVisibility);
    document.documentElement.addEventListener("pointerleave", onDocumentPointerLeave);
    window.addEventListener("blur", onWindowBlur);
    window.addEventListener("keydown", onKeyDown);
    return () => {
      document.removeEventListener("visibilitychange", onVisibility);
      document.documentElement.removeEventListener("pointerleave", onDocumentPointerLeave);
      window.removeEventListener("blur", onWindowBlur);
      window.removeEventListener("keydown", onKeyDown);
    };
  }, []);

  useEffect(() => {
    if (!hasWidened && !activeStackOpen && !hovered && !focused) return;
    const onPointerDown = (event: PointerEvent): void => {
      if (viewportRef.current !== null && !viewportRef.current.contains(event.target as Node | null)) {
        setWidenedState(null);
        setStackOpen(false);
        setHovered(false);
        setFocused(false);
        if (
          document.activeElement instanceof HTMLElement
          && viewportRef.current.contains(document.activeElement)
        ) {
          document.activeElement.blur();
        }
      }
    };
    const onKeyDown = (event: KeyboardEvent): void => {
      if (event.key === "Escape") {
        setWidenedState(null);
        setStackOpen(false);
        setHovered(false);
        setFocused(false);
      }
    };
    document.addEventListener("pointerdown", onPointerDown, true);
    window.addEventListener("keydown", onKeyDown);
    return () => {
      document.removeEventListener("pointerdown", onPointerDown, true);
      window.removeEventListener("keydown", onKeyDown);
    };
  }, [hasWidened, activeStackOpen, hovered, focused]);

  useEffect(() => {
    if (items.length > 0) return;
    if (document.activeElement === document.body) {
      returnFocusRef.current?.focus();
    }
    returnFocusRef.current = null;
  }, [items.length]);

  if (typeof document === "undefined") {
    return null;
  }

  return createPortal(
    <section
      ref={viewportRef}
      className="ui-message-stack"
      aria-label="消息提示"
      data-expanded={expanded ? "true" : undefined}
      data-slot="app-message-stack"
      data-widened={hasWidened ? "true" : undefined}
      style={
        frontHeight > 0
          ? ({ "--ui-message-front-height": `${frontHeight}px` } as CSSProperties)
          : undefined
      }
      onPointerEnter={(event) => {
        if (event.pointerType !== "touch") {
          setHovered(true);
        }
      }}
      onPointerLeave={() => setHovered(false)}
      onFocus={() => setFocused(true)}
      onBlur={(event) => {
        if (!event.currentTarget.contains(event.relatedTarget)) {
          setFocused(false);
        }
      }}
    >
      <AnimatePresence mode="popLayout">
        {items.map((item, index) => (
          <MessageRow
            key={item.id}
            item={item}
            index={index}
            expanded={expanded}
            widened={widenedId === item.id}
            hasStack={items.length > 1}
            paused={expanded || hidden || dragging}
            reduced={reduced}
            onDraggingChange={setDragging}
            onToggleExpand={(hasDetails) => {
              if (hasDetails) {
                setWidenedState((previous) => {
                  const isCurrentlyWidened = previous?.frontId === frontId && previous.id === item.id;
                  if (isCurrentlyWidened) {
                    setStackOpen(false);
                    return null;
                  }
                  return { frontId, id: item.id };
                });
              } else if (items.length > 1) {
                setStackOpen((previous) => !previous);
              } else {
                setWidenedState(null);
              }
            }}
            onFrontHeight={index === 0 ? setFrontHeight : undefined}
          />
        ))}
      </AnimatePresence>
    </section>,
    portalContainer ?? document.body,
  );
}
