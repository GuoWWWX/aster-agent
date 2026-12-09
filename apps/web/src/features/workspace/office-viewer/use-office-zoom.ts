import { useCallback, useEffect, useMemo, useState, type RefObject } from "react";

export const OFFICE_ZOOM_MIN = 40;
export const OFFICE_ZOOM_MAX = 200;
export const OFFICE_ZOOM_BUTTON_STEPS = [50, 60, 75, 90, 100, 115, 125, 150, 175, 200] as const;

export interface OfficeZoomState {
  canZoomIn: boolean;
  canZoomOut: boolean;
  resetZoom: () => void;
  zoomIn: () => void;
  zoomOut: () => void;
  zoomPercent: number;
}

function clampZoom(value: number): number {
  return Math.max(OFFICE_ZOOM_MIN, Math.min(OFFICE_ZOOM_MAX, Math.round(value)));
}

/** Manages zoom percentage state and non-passive Ctrl/Cmd+Wheel zooming inside an Office preview viewport. */
export function useOfficeZoom(
  viewportRef: RefObject<HTMLElement | null>,
  initialZoom = 100,
): OfficeZoomState {
  const [zoomPercent, setZoomPercent] = useState<number>(() => clampZoom(initialZoom));

  const zoomIn = useCallback((): void => {
    setZoomPercent((prev) => {
      const nextStep = OFFICE_ZOOM_BUTTON_STEPS.find((step) => step > prev);
      return nextStep ?? clampZoom(prev + 10);
    });
  }, []);

  const zoomOut = useCallback((): void => {
    setZoomPercent((prev) => {
      for (let i = OFFICE_ZOOM_BUTTON_STEPS.length - 1; i >= 0; i -= 1) {
        const candidate = OFFICE_ZOOM_BUTTON_STEPS[i];
        if (candidate !== undefined && candidate < prev) {
          return candidate;
        }
      }
      return clampZoom(prev - 10);
    });
  }, []);

  const resetZoom = useCallback((): void => {
    setZoomPercent(100);
  }, []);

  useEffect(() => {
    const element = viewportRef.current;
    if (element === null) return;

    const handleWheel = (event: WheelEvent): void => {
      if (!event.ctrlKey && !event.metaKey) return;
      event.preventDefault();
      event.stopPropagation();
      if (event.deltaY === 0) return;

      const step = Math.abs(event.deltaY) < 20 ? 5 : 10;
      const delta = event.deltaY < 0 ? step : -step;
      setZoomPercent((prev) => clampZoom(prev + delta));
    };

    element.addEventListener("wheel", handleWheel, { passive: false });
    return () => {
      element.removeEventListener("wheel", handleWheel);
    };
  }, [viewportRef]);

  return useMemo<OfficeZoomState>(
    () => ({
      canZoomIn: zoomPercent < OFFICE_ZOOM_MAX,
      canZoomOut: zoomPercent > OFFICE_ZOOM_MIN,
      resetZoom,
      zoomIn,
      zoomOut,
      zoomPercent,
    }),
    [resetZoom, zoomIn, zoomOut, zoomPercent],
  );
}
