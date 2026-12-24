export const LIVE_PANEL_RESIZE_EVENT = "aster:live-panel-resize";
export const SIDEBAR_TRANSITION_EVENT = "aster:sidebar-transition";
export const WINDOW_RESIZE_EVENT = "aster:window-resize";
export const WINDOW_RESIZE_SETTLE_MS = 80;

const activeSidebarTransitions = new Set<SidebarTransitionDetail["id"]>();

export type LivePanelResizeDetail = {
  id: string;
  phase: "start" | "move" | "end";
  size: number;
  mouse?: { originX: number; min: number; max: number };
};

export type SidebarTransitionDetail = {
  id: "left-workspace" | "right-workspace";
  phase: "idle" | "opening" | "closing";
};

export type WindowResizeDetail = {
  phase: "start" | "end";
};

export function emitLivePanelResize(detail: LivePanelResizeDetail): void {
  window.dispatchEvent(new CustomEvent<LivePanelResizeDetail>(LIVE_PANEL_RESIZE_EVENT, {
    detail,
  }));
}

export type LivePanelResizeAxis = "x" | "y";

export type LivePanelResizeSessionOptions = {
  axis: LivePanelResizeAxis;
  divider: HTMLElement;
  initialSize: number;
  mouse?: LivePanelResizeDetail["mouse"];
  liveResizeId?: string | undefined;
  pointerId: number;
  onMove: (event: PointerEvent) => number | null | undefined;
  onEnd?: ((finalSize: number, released: boolean) => void) | undefined;
};

/**
 * Runs a single pointer-capture panel/split resize session without forcing callers
 * to duplicate global window listeners, body cursor/pointer locks, or resize lifecycle events.
 */
export function beginLivePanelResizeSession(options: LivePanelResizeSessionOptions): () => void {
  let active = true;
  let latestSize = options.initialSize;

  options.divider.setPointerCapture?.(options.pointerId);
  options.divider.dataset.resizing = "true";
  document.body.dataset.resizingPanel = "true";
  document.body.dataset.resizingAxis = options.axis;

  if (options.liveResizeId !== undefined) {
    emitLivePanelResize({ id: options.liveResizeId, phase: "start", size: latestSize,
      ...(options.mouse ? { mouse: options.mouse } : {}) });
  }

  // Use the same physical mouse sample for the host width when Chromium
  // exposes it early. Keep pointermove as fallback for touch and other hosts.
  const raw = options.liveResizeId === "right-workspace" && options.mouse !== undefined
    && "onpointerrawupdate" in window;
  let receivedRaw = false;
  const move = (moveEvent: PointerEvent): void => {
    if (!active || (moveEvent.pointerId !== undefined && moveEvent.pointerId !== options.pointerId)) return;
    if (moveEvent.type === "pointerrawupdate") receivedRaw = true;
    else if (receivedRaw) return;
    const nextSize = options.onMove(moveEvent);
    if (typeof nextSize === "number" && Number.isFinite(nextSize)) {
      latestSize = nextSize;
      if (options.liveResizeId !== undefined) {
        emitLivePanelResize({ id: options.liveResizeId, phase: "move", size: latestSize });
      }
    }
  };

  const stop = (event?: Event): void => {
    if (!active || (event && "pointerId" in event && event.pointerId !== options.pointerId)) return;
    active = false;
    delete options.divider.dataset.resizing;
    delete document.body.dataset.resizingPanel;
    delete document.body.dataset.resizingAxis;
    window.removeEventListener("pointermove", move);
    window.removeEventListener("pointerrawupdate", move as EventListener);
    window.removeEventListener("blur", stop);
    options.divider.removeEventListener("lostpointercapture", stop);
    window.removeEventListener("pointerup", stop);
    window.removeEventListener("pointercancel", stop);
    if (options.divider.hasPointerCapture?.(options.pointerId)) {
      options.divider.releasePointerCapture?.(options.pointerId);
    }
    options.onEnd?.(latestSize, event?.type === "pointerup");
    if (options.liveResizeId !== undefined) {
      emitLivePanelResize({ id: options.liveResizeId, phase: "end", size: latestSize });
    }
  };

  if (raw) window.addEventListener("pointerrawupdate", move as EventListener);
  window.addEventListener("pointermove", move);
  window.addEventListener("blur", stop);
  options.divider.addEventListener("lostpointercapture", stop);
  window.addEventListener("pointerup", stop);
  window.addEventListener("pointercancel", stop);

  return stop;
}

export function emitSidebarTransition(detail: SidebarTransitionDetail): void {
  if (detail.phase === "idle") activeSidebarTransitions.delete(detail.id);
  else activeSidebarTransitions.add(detail.id);
  window.dispatchEvent(new CustomEvent<SidebarTransitionDetail>(SIDEBAR_TRANSITION_EVENT, {
    detail,
  }));
}

export function emitWindowResize(detail: WindowResizeDetail): void {
  window.dispatchEvent(new CustomEvent<WindowResizeDetail>(WINDOW_RESIZE_EVENT, {
    detail,
  }));
}

/** Tracks real window size changes and emits settled "end" notifications once dragging pauses. */
export function installWorkbenchWindowResizeTracker(): () => void {
  let lastWidth = window.innerWidth;
  let lastHeight = window.innerHeight;
  let resizing = false;
  let settleTimer: number | null = null;

  const handleResize = (): void => {
    if (window.innerWidth === lastWidth && window.innerHeight === lastHeight) return;
    lastWidth = window.innerWidth;
    lastHeight = window.innerHeight;
    if (!resizing) {
      resizing = true;
      document.body.dataset.resizingWindow = "true";
      emitWindowResize({ phase: "start" });
    }
    if (settleTimer !== null) window.clearTimeout(settleTimer);
    settleTimer = window.setTimeout(() => {
      settleTimer = null;
      resizing = false;
      delete document.body.dataset.resizingWindow;
      emitWindowResize({ phase: "end" });
    }, WINDOW_RESIZE_SETTLE_MS);
  };

  window.addEventListener("resize", handleResize);
  return () => {
    window.removeEventListener("resize", handleResize);
    if (settleTimer !== null) window.clearTimeout(settleTimer);
    delete document.body.dataset.resizingWindow;
  };
}

export function isWorkbenchPanelResizing(): boolean {
  return (
    typeof document !== "undefined"
    && (
      document.body.dataset.resizingPanel === "true"
      || document.body.dataset.resizingWindow === "true"
      || activeSidebarTransitions.size > 0
    )
  );
}

/** Invoke listener when divider drag, sidebar transition, or window resize starts. */
export function subscribeWorkbenchPanelResizeStart(listener: () => void): () => void {
  const handleLiveResize = (event: Event): void => {
    const detail = (event as CustomEvent<LivePanelResizeDetail>).detail;
    if (detail.phase === "start") listener();
  };
  const handleSidebarTransition = (event: Event): void => {
    const detail = (event as CustomEvent<SidebarTransitionDetail>).detail;
    if (detail.phase !== "idle") listener();
  };
  const handleWindowResize = (event: Event): void => {
    const detail = (event as CustomEvent<WindowResizeDetail>).detail;
    if (detail.phase === "start") listener();
  };
  window.addEventListener(LIVE_PANEL_RESIZE_EVENT, handleLiveResize);
  window.addEventListener(SIDEBAR_TRANSITION_EVENT, handleSidebarTransition);
  window.addEventListener(WINDOW_RESIZE_EVENT, handleWindowResize);
  return () => {
    window.removeEventListener(LIVE_PANEL_RESIZE_EVENT, handleLiveResize);
    window.removeEventListener(SIDEBAR_TRANSITION_EVENT, handleSidebarTransition);
    window.removeEventListener(WINDOW_RESIZE_EVENT, handleWindowResize);
  };
}

/** Invoke listener when divider drag finishes, sidebar transition settles, or window resize settles. */
export function subscribeWorkbenchPanelResizeEnd(listener: () => void): () => void {
  const handleLiveResize = (event: Event): void => {
    const detail = (event as CustomEvent<LivePanelResizeDetail>).detail;
    if (detail.phase === "end") listener();
  };
  const handleSidebarTransition = (event: Event): void => {
    const detail = (event as CustomEvent<SidebarTransitionDetail>).detail;
    if (detail.phase === "idle") listener();
  };
  const handleWindowResize = (event: Event): void => {
    const detail = (event as CustomEvent<WindowResizeDetail>).detail;
    if (detail.phase === "end") listener();
  };
  window.addEventListener(LIVE_PANEL_RESIZE_EVENT, handleLiveResize);
  window.addEventListener(SIDEBAR_TRANSITION_EVENT, handleSidebarTransition);
  window.addEventListener(WINDOW_RESIZE_EVENT, handleWindowResize);
  return () => {
    window.removeEventListener(LIVE_PANEL_RESIZE_EVENT, handleLiveResize);
    window.removeEventListener(SIDEBAR_TRANSITION_EVENT, handleSidebarTransition);
    window.removeEventListener(WINDOW_RESIZE_EVENT, handleWindowResize);
  };
}
