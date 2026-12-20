import type { ManagedBrowserSnapshot } from "@agent/protocol";
import { useEffect, useRef, useState, type RefObject } from "react";

import {
  LIVE_PANEL_RESIZE_EVENT, SIDEBAR_TRANSITION_EVENT, WINDOW_RESIZE_EVENT,
  type LivePanelResizeDetail, type SidebarTransitionDetail, type WindowResizeDetail,
} from "../../../components/layout/live-panel-resize.js";
import type { SidebarTransitionPhase } from "../../../components/layout/use-sidebar-transition.js";
import type { AgentClient } from "@agent/client";
import { setNativeBrowserSurfaceVisible } from "../../../shared/ui/native-browser-surface.js";
import { createManagedBrowserBoundsDispatcher } from "./managed-browser-bounds-dispatcher.js";

type ClipAncestor = {
  clipX: boolean;
  clipY: boolean;
  element: HTMLElement;
};

const WARM_CAPTURE_INITIAL_MS = 120;
const WARM_CAPTURE_SETTLE_MS = 350;
const WARM_CAPTURE_AFTER_SETTLE_MS = 220;

function parseTransitionPhase(raw: string | null | undefined): SidebarTransitionPhase {
  return raw === "opening" || raw === "closing" ? raw : "idle";
}

function readSidebarTransitionPhase(surface: HTMLDivElement): SidebarTransitionPhase {
  const right = parseTransitionPhase(surface.closest(".workbench-sidebar--right")?.getAttribute("data-transition-phase"));
  if (right !== "idle") return right;
  return parseTransitionPhase(document.querySelector(".workbench-sidebar--left")?.getAttribute("data-transition-phase"));
}

function collectClipAncestors(
  surface: HTMLDivElement,
  observer: ResizeObserver,
  observedElements: Set<Element>,
): ClipAncestor[] {
  const next: ClipAncestor[] = [];
  for (let parent = surface.parentElement; parent !== null; parent = parent.parentElement) {
    const style = window.getComputedStyle(parent);
    const clipX = /^(hidden|clip|scroll|auto)$/u.test(style.overflowX || style.overflow);
    const clipY = /^(hidden|clip|scroll|auto)$/u.test(style.overflowY || style.overflow);
    if (!clipX && !clipY) continue;
    next.push({ clipX, clipY, element: parent });
    if (!observedElements.has(parent)) {
      observer.observe(parent);
      observedElements.add(parent);
    }
  }
  for (const element of observedElements) {
    if (!element.isConnected) {
      observer.unobserve(element);
      observedElements.delete(element);
    }
  }
  return next;
}

export type ManagedBrowserPreviewProxy = {
  height: number;
  snapshot: ManagedBrowserSnapshot;
  width: number;
};

/**
 * Keeps the native Electron WebContentsView aligned with its renderer placeholder,
 * resizing the live native view during panel divider drags and showing a 1:1
 * surface-sized snapshot proxy during sidebar slide transitions.
 */
export function useManagedBrowserBounds({
  active,
  agentClient,
  isLoading,
  sessionId,
  surfaceRef,
}: {
  active: boolean;
  agentClient: AgentClient;
  isLoading: boolean;
  sessionId: string | null;
  surfaceRef: RefObject<HTMLDivElement | null>;
}): {
  isProxyVisible: boolean;
  previewProxy: ManagedBrowserPreviewProxy | null;
} {
  const activeRef = useRef(active);
  const isLoadingRef = useRef(isLoading);
  const warmSnapshotRef = useRef<ManagedBrowserPreviewProxy | null>(null);
  const syncActiveRef = useRef<(() => void) | null>(null);
  const refreshWarmRef = useRef<(() => void) | null>(null);
  const [proxyState, setProxyState] = useState<{
    proxy: ManagedBrowserPreviewProxy | null; sessionId: string | null; visible: boolean;
  }>({ proxy: null, sessionId: null, visible: false });

  useEffect(() => {
    warmSnapshotRef.current = null;
    const surface = surfaceRef.current;
    if (surface === null || sessionId === null) return undefined;

    let disposed = false;
    let dragging = false;
    let rightDrag: ReturnType<typeof anchorRightSurface> = null;
    let trailingWidth: number | null = null;
    let proxyActive = false;
    const transitionPhases = { left: "idle" as SidebarTransitionPhase, right: "idle" as SidebarTransitionPhase };
    let animationFrame: number | null = null;
    let restoreFrame: number | null = null;
    let clearProxyFrame: number | null = null;
    let warmCaptureTimer: number | null = null;
    let captureGeneration = 0;
    const observedElements = new Set<Element>();
    let clipAncestors: ClipAncestor[] = [];
    const dispatcher = createManagedBrowserBoundsDispatcher((input) => (
      agentClient.setManagedBrowserBounds(input)
    ));

    const currentTransitionPhase = (): SidebarTransitionPhase => {
      const domPhase = readSidebarTransitionPhase(surface);
      if (domPhase !== "idle") return domPhase;
      return transitionPhases.right !== "idle" ? transitionPhases.right : transitionPhases.left;
    };

    const cancelPendingFrames = (): void => {
      for (const id of [animationFrame, restoreFrame, clearProxyFrame]) {
        if (id !== null) window.cancelAnimationFrame(id);
      }
      animationFrame = restoreFrame = clearProxyFrame = null;
    };

    const cancelWarmCapture = (): void => {
      if (warmCaptureTimer !== null) { window.clearTimeout(warmCaptureTimer); warmCaptureTimer = null; }
    };

    const hideNativeView = (): void => {
      if (sessionId === null) return;
      setNativeBrowserSurfaceVisible(sessionId, false);
      dispatcher.push({ height: 0, sessionId, visible: false, width: 0, x: 0, y: 0 });
    };

    const activateProxy = (proxy: ManagedBrowserPreviewProxy | null): void => {
      if (proxy !== null) {
        proxyActive = true;
        setProxyState({ proxy, sessionId, visible: true });
      }
      hideNativeView();
    };

    const clearProxyOverlay = (): void => {
      proxyActive = false;
      setProxyState((current) => (
        current.visible && current.sessionId === sessionId
          ? { proxy: current.proxy, sessionId, visible: false }
          : current
      ));
    };

    const measureSurfaceBounds = (): {
      height: number;
      visible: boolean;
      width: number;
      x: number;
      y: number;
    } => {
      const bounds = surface.getBoundingClientRect();
      let left = Math.max(0, bounds.left);
      let top = Math.max(0, bounds.top);
      let right = Math.min(window.innerWidth, bounds.right);
      let bottom = Math.min(window.innerHeight, bounds.bottom);
      for (const { clipX, clipY, element } of clipAncestors) {
        if (!element.isConnected) continue;
        const rect = element.getBoundingClientRect();
        if (clipX) {
          left = Math.max(left, rect.left + element.clientLeft);
          right = Math.min(right, rect.left + element.clientLeft + element.clientWidth);
        }
        if (clipY) {
          top = Math.max(top, rect.top + element.clientTop);
          bottom = Math.min(bottom, rect.top + element.clientTop + element.clientHeight);
        }
      }
      // Fractional display scaling can report e.g. 640.000061 for an
      // integral CSS edge. Do not oscillate by a pixel on each drag sample.
      const epsilon = 0.001;
      const x = Math.ceil(left - epsilon);
      const y = Math.ceil(top - epsilon);
      const width = Math.max(0, Math.floor(right + epsilon) - x);
      const height = Math.max(0, Math.floor(bottom + epsilon) - y);
      const visible = activeRef.current && width > 0 && height > 0;
      return { height, visible, width, x, y };
    };

    // Only a full-width, right-docked surface moves 1:1 with this divider.
    // Read its insets once, before pointermove starts invalidating layout.
    const anchorRightSurface = (detail: LivePanelResizeDetail, id: string) => {
      const panel = surface.closest<HTMLElement>(".workbench-sidebar--right");
      const grid = panel?.parentElement;
      if (!panel || !grid?.classList.contains("workbench-grid") || panel.dataset.maximized === "true") return null;
      const box = panel.getBoundingClientRect();
      const bounds = measureSurfaceBounds();
      const right = bounds.x + bounds.width;
      const inset = Math.round(box.width) - bounds.width;
      if (!bounds.visible || inset < 0 || inset > 4 || Math.abs(right - box.right) > 2) return null;
      const mouse = detail.mouse;
      const native = mouse !== undefined && Math.abs(box.width - detail.size) <= 1;
      if (native) {
        dispatcher.push({ ...bounds, sessionId: id, divider: {
          originX: mouse.originX,
          minWidth: Math.max(1, mouse.min - inset),
          maxWidth: Math.max(1, mouse.max - inset),
        } });
      }
      return {
        right, height: bounds.height, y: bounds.y, native,
        atWidth(size: number) {
          const width = Math.max(1, Math.round(size) - inset);
          return { ...bounds, x: right - width, width, ...(native ? { divider: "move" as const } : {}) };
        },
      };
    };

    const captureWhileVisible = (onCaptured?: (proxy: ManagedBrowserPreviewProxy) => void): void => {
      if (sessionId === null) return;
      const generation = ++captureGeneration;
      const measured = measureSurfaceBounds();
      void agentClient.captureManagedBrowser({ sessionId }).then((snapshot) => {
        if (disposed || generation !== captureGeneration) return;
        const proxy: ManagedBrowserPreviewProxy = {
          height: measured.height > 0 ? measured.height : snapshot.height,
          snapshot,
          width: measured.width > 0 ? measured.width : snapshot.width,
        };
        warmSnapshotRef.current = proxy;
        onCaptured?.(proxy);
      }).catch(() => undefined);
    };

    const scheduleWarmCapture = (delayMs: number): void => {
      cancelWarmCapture();
      const canWarm = (): boolean =>
        !disposed && sessionId !== null && activeRef.current && !isLoadingRef.current
        && !dragging && currentTransitionPhase() === "idle" && !proxyActive;
      if (!canWarm()) return;
      warmCaptureTimer = window.setTimeout(() => {
        warmCaptureTimer = null;
        if (canWarm()) captureWhileVisible();
      }, delayMs);
    };

    const measureBounds = (): void => {
      if (sessionId === null) return;
      const phase = currentTransitionPhase();
      if (phase !== "idle") {
        activateProxy(warmSnapshotRef.current);
        return;
      }
      if (proxyActive) return;

      const measured = measureSurfaceBounds();
      if (rightDrag && (!measured.visible || rightDrag.y !== measured.y || rightDrag.height !== measured.height
        || rightDrag.right !== measured.x + measured.width)) rightDrag = null;
      setNativeBrowserSurfaceVisible(sessionId, measured.visible);
      dispatcher.push({ ...measured, sessionId, ...(rightDrag?.native ? { divider: "move" as const } : {}) });
    };

    const ensureClipAncestors = (): void => {
      if (clipAncestors.length === 0 || clipAncestors.some(({ element }) => !element.isConnected)) {
        clipAncestors = collectClipAncestors(surface, observer, observedElements);
      }
    };

    const observer = new ResizeObserver(() => {
      if (proxyActive || currentTransitionPhase() !== "idle") return;
      if (dragging) {
        // Layout is already committed. Correct toolbar wrapping, clipping or
        // rounding before paint. The dispatcher drops unchanged rectangles.
        if (rightDrag && activeRef.current) {
          trailingWidth = null;
          measureBounds();
        }
        return;
      }
      ensureClipAncestors();
      scheduleBounds();
    });

    const refreshClipAncestors = (): void => {
      clipAncestors = collectClipAncestors(surface, observer, observedElements);
    };

    const scheduleBounds = (): void => {
      if (dragging) return;
      if (currentTransitionPhase() !== "idle") {
        cancelPendingFrames();
        activateProxy(warmSnapshotRef.current);
        return;
      }
      if (animationFrame !== null) return;
      animationFrame = window.requestAnimationFrame(() => {
        animationFrame = null;
        if (dragging || proxyActive || currentTransitionPhase() !== "idle") return;
        measureBounds();
      });
    };

    const settleAfterHold = (immediate: boolean): void => {
      if (currentTransitionPhase() !== "idle") return;
      const finalize = (forceRefresh: boolean): void => {
        proxyActive = false;
        if (forceRefresh) refreshClipAncestors();
        measureBounds();
      };
      if (immediate) {
        const wasProxy = proxyActive;
        finalize(false);
        if (!wasProxy) return;
      }
      restoreFrame = window.requestAnimationFrame(() => {
        restoreFrame = null;
        if (currentTransitionPhase() !== "idle") return;
        finalize(true);
        clearProxyFrame = window.requestAnimationFrame(() => {
          clearProxyFrame = null;
          clearProxyOverlay();
        });
        if (activeRef.current) scheduleWarmCapture(WARM_CAPTURE_AFTER_SETTLE_MS);
      });
    };

    const handleLiveResize = (event: Event): void => {
      const detail = (event as CustomEvent<LivePanelResizeDetail>).detail;
      if (
        (detail.id !== "right-workspace" && detail.id !== "left-workspace" && detail.id !== "right-file-tree")
        || sessionId === null
      ) {
        return;
      }
      if (detail.phase === "start") {
        dragging = true;
        cancelPendingFrames();
        cancelWarmCapture();
        refreshClipAncestors();
        trailingWidth = null;
        rightDrag = detail.id === "right-workspace" && activeRef.current && currentTransitionPhase() === "idle"
          ? anchorRightSurface(detail, sessionId) : null;
        return;
      }
      if (detail.phase === "move") {
        if (!dragging || !activeRef.current || proxyActive) return;
        if (rightDrag && detail.id === "right-workspace") {
          // Send the leading edge before chat reflows. Coalesce extra pointer
          // samples in this frame without reading the invalidated DOM.
          if (animationFrame !== null) {
            trailingWidth = detail.size;
            return;
          }
          dispatcher.push({ ...rightDrag.atWidth(detail.size), sessionId });
          animationFrame = window.requestAnimationFrame(() => {
            animationFrame = null;
            if (trailingWidth !== null && rightDrag && activeRef.current && !proxyActive && !disposed) {
              dispatcher.push({ ...rightDrag.atWidth(trailingWidth), sessionId });
            }
            trailingWidth = null;
          });
          return;
        }
        if (animationFrame !== null) return;
        animationFrame = window.requestAnimationFrame(() => {
          animationFrame = null;
          if (dragging && !disposed && !proxyActive) measureBounds();
        });
        return;
      }
      if (animationFrame !== null) window.cancelAnimationFrame(animationFrame);
      animationFrame = null;
      dragging = false;
      rightDrag = null;
      trailingWidth = null;
      captureGeneration += 1;
      dispatcher.reset();
      refreshClipAncestors();
      if (currentTransitionPhase() !== "idle") return;
      if (proxyActive) {
        settleAfterHold(true);
        return;
      }
      measureBounds();
      if (activeRef.current) scheduleWarmCapture(WARM_CAPTURE_AFTER_SETTLE_MS);
    };

    const handleSidebarTransition = (event: Event): void => {
      const detail = (event as CustomEvent<SidebarTransitionDetail>).detail;
      if ((detail.id !== "right-workspace" && detail.id !== "left-workspace") || sessionId === null) return;
      if (detail.id === "left-workspace") transitionPhases.left = detail.phase;
      else transitionPhases.right = detail.phase;
      rightDrag = null;
      trailingWidth = null;
      const activePhase = currentTransitionPhase();
      cancelPendingFrames();
      cancelWarmCapture();
      if (activePhase === "opening" || activePhase === "closing") {
        activateProxy(warmSnapshotRef.current);
        return;
      }
      settleAfterHold(false);
    };

    const handleWindowResize = (): void => {
      rightDrag = null;
      trailingWidth = null;
      if (dragging || proxyActive || currentTransitionPhase() !== "idle") return;
      ensureClipAncestors();
      scheduleBounds();
    };

    const handleWindowResizeLifecycle = (event: Event): void => {
      const detail = (event as CustomEvent<WindowResizeDetail>).detail;
      if (detail.phase !== "end" || dragging || proxyActive || currentTransitionPhase() !== "idle") return;
      dispatcher.reset();
      refreshClipAncestors();
      measureBounds();
      if (activeRef.current) scheduleWarmCapture(WARM_CAPTURE_AFTER_SETTLE_MS);
    };

    observer.observe(surface);
    observedElements.add(surface);
    refreshClipAncestors();
    window.addEventListener(LIVE_PANEL_RESIZE_EVENT, handleLiveResize);
    window.addEventListener(SIDEBAR_TRANSITION_EVENT, handleSidebarTransition);
    window.addEventListener(WINDOW_RESIZE_EVENT, handleWindowResizeLifecycle);
    window.addEventListener("resize", handleWindowResize);
    window.addEventListener("scroll", scheduleBounds, true);
    syncActiveRef.current = () => {
      if (currentTransitionPhase() !== "idle") {
        cancelPendingFrames();
        activateProxy(warmSnapshotRef.current);
        return;
      }
      scheduleBounds();
    };
    refreshWarmRef.current = () => {
      if (!isLoadingRef.current && activeRef.current) {
        scheduleWarmCapture(
          warmSnapshotRef.current === null ? WARM_CAPTURE_INITIAL_MS : WARM_CAPTURE_SETTLE_MS,
        );
      } else {
        cancelWarmCapture();
      }
    };

    measureBounds();
    if (!isLoadingRef.current && activeRef.current) {
      scheduleWarmCapture(WARM_CAPTURE_INITIAL_MS);
    }

    return () => {
      disposed = true;
      captureGeneration += 1;
      syncActiveRef.current = null;
      refreshWarmRef.current = null;
      observer.disconnect();
      window.removeEventListener(LIVE_PANEL_RESIZE_EVENT, handleLiveResize);
      window.removeEventListener(SIDEBAR_TRANSITION_EVENT, handleSidebarTransition);
      window.removeEventListener(WINDOW_RESIZE_EVENT, handleWindowResizeLifecycle);
      window.removeEventListener("resize", handleWindowResize);
      window.removeEventListener("scroll", scheduleBounds, true);
      cancelPendingFrames();
      cancelWarmCapture();
      dispatcher.stop();
      if (sessionId !== null) {
        setNativeBrowserSurfaceVisible(sessionId, false);
        void agentClient.setManagedBrowserBounds({ height: 0, sessionId, visible: false, width: 0, x: 0, y: 0 }).catch(() => undefined);
      }
    };
  }, [agentClient, sessionId, surfaceRef]);

  useEffect(() => {
    activeRef.current = active;
    syncActiveRef.current?.();
  }, [active, sessionId]);

  useEffect(() => {
    isLoadingRef.current = isLoading;
    refreshWarmRef.current?.();
  }, [active, isLoading, sessionId]);

  const matchesSession = proxyState.sessionId === sessionId;
  return {
    isProxyVisible: matchesSession && proxyState.visible,
    previewProxy: matchesSession ? proxyState.proxy : null,
  };
}
