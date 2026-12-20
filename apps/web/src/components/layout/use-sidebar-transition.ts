import { useCallback, useEffect, useState } from "react";

export const SIDEBAR_TRANSITION_MS = 170;

export type SidebarTransitionPhase = "idle" | "opening" | "closing";

/** Track open/close and drag-threshold snap transitions so width animations stay smooth without lagging continuous dragging. */
export function useSidebarTransition(
  isOpen: boolean,
  skipNextTransition = false,
): {
  phase: SidebarTransitionPhase;
  isOpening: boolean;
  isClosing: boolean;
  isSnapping: boolean;
  cancelSnap: () => void;
} {
  const [previousOpen, setPreviousOpen] = useState(isOpen);
  const [phase, setPhase] = useState<SidebarTransitionPhase>("idle");

  if (previousOpen !== isOpen) {
    setPreviousOpen(isOpen);
    setPhase(skipNextTransition ? "idle" : isOpen ? "opening" : "closing");
  }

  useEffect(() => {
    if (phase === "idle") return;
    const timer = window.setTimeout(() => {
      setPhase("idle");
    }, SIDEBAR_TRANSITION_MS);
    return () => window.clearTimeout(timer);
  }, [phase]);

  const cancelSnap = useCallback((): void => {
    setPhase((current) => (current === "idle" ? current : "idle"));
  }, []);

  return {
    phase,
    isOpening: phase === "opening",
    isClosing: phase === "closing",
    isSnapping: phase !== "idle",
    cancelSnap,
  };
}
