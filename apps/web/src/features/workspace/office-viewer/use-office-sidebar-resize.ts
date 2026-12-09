import {
  useCallback,
  useEffect,
  useRef,
  useState,
  type KeyboardEvent as ReactKeyboardEvent,
  type PointerEvent as ReactPointerEvent,
} from "react";

export interface OfficeSidebarResizeOptions {
  defaultWidth: number;
  maxWidth: number;
  minWidth: number;
}

export interface OfficeSidebarResizeState {
  isResizing: boolean;
  onKeyDown: (event: ReactKeyboardEvent<HTMLElement>) => void;
  onPointerDown: (event: ReactPointerEvent<HTMLElement>) => void;
  width: number;
}

function clampWidth(value: number, minWidth: number, maxWidth: number): number {
  return Math.max(minWidth, Math.min(maxWidth, Math.round(value)));
}

/** Manages pointer-drag and keyboard width resizing for Office left navigation sidebars. */
export function useOfficeSidebarResize({
  defaultWidth,
  maxWidth,
  minWidth,
}: OfficeSidebarResizeOptions): OfficeSidebarResizeState {
  const [width, setWidth] = useState<number>(() => clampWidth(defaultWidth, minWidth, maxWidth));
  const [isResizing, setIsResizing] = useState(false);
  const cleanupRef = useRef<(() => void) | null>(null);

  useEffect(() => {
    return () => {
      cleanupRef.current?.();
      cleanupRef.current = null;
    };
  }, []);

  const onPointerDown = useCallback(
    (event: ReactPointerEvent<HTMLElement>): void => {
      if (event.pointerType === "mouse" && event.button !== 0) return;
      event.preventDefault();
      cleanupRef.current?.();

      const startX = event.clientX;
      const startWidth = width;
      const previousCursor = document.body.style.cursor;
      const previousUserSelect = document.body.style.userSelect;

      document.body.style.cursor = "col-resize";
      document.body.style.userSelect = "none";
      setIsResizing(true);

      const handleMove = (moveEvent: PointerEvent): void => {
        const delta = moveEvent.clientX - startX;
        setWidth(clampWidth(startWidth + delta, minWidth, maxWidth));
      };

      const finish = (): void => {
        window.removeEventListener("pointermove", handleMove);
        window.removeEventListener("pointerup", finish);
        window.removeEventListener("pointercancel", finish);
        document.body.style.cursor = previousCursor;
        document.body.style.userSelect = previousUserSelect;
        setIsResizing(false);
        cleanupRef.current = null;
      };

      cleanupRef.current = finish;
      window.addEventListener("pointermove", handleMove);
      window.addEventListener("pointerup", finish);
      window.addEventListener("pointercancel", finish);
    },
    [maxWidth, minWidth, width],
  );

  const onKeyDown = useCallback(
    (event: ReactKeyboardEvent<HTMLElement>): void => {
      if (event.key === "ArrowLeft") {
        event.preventDefault();
        setWidth((current) => clampWidth(current - 16, minWidth, maxWidth));
      } else if (event.key === "ArrowRight") {
        event.preventDefault();
        setWidth((current) => clampWidth(current + 16, minWidth, maxWidth));
      }
    },
    [maxWidth, minWidth],
  );

  return {
    isResizing,
    onKeyDown,
    onPointerDown,
    width,
  };
}
