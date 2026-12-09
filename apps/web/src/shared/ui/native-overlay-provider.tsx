import {
  NATIVE_OVERLAY_FRAME_NAME,
  type NativeOverlayRegionsInput,
  type NativeOverlayResizePointer,
} from "@agent/protocol";
import {
  OverlayPortalProvider,
  useOverlayPortalContainer,
  type OverlayHostConfig,
} from "@agent/ui";
import {
  useEffect,
  useMemo,
  useRef,
  useState,
  useSyncExternalStore,
  type ReactElement,
  type ReactNode,
} from "react";

import { LIVE_PANEL_RESIZE_EVENT, type LivePanelResizeDetail } from "../../components/layout/live-panel-resize.js";
import { NATIVE_OVERLAY_READY, NATIVE_TOOLTIP_POINTER } from "../../lib/native-overlay.js";
import { trackInputModality } from "./input-modality.js";
import {
  hasVisibleNativeBrowserSurface,
  subscribeNativeBrowserSurface,
} from "./native-browser-surface.js";
import { mirrorOverlayStyles } from "./native-overlay-styles.js";
import {
  WORKBENCH_MODAL_BACKDROP_CLASS,
  useWorkbenchModalBackdrop,
} from "./use-workbench-modal-backdrop.js";

export type NativeOverlayActivation = "on-demand" | "always";

type OverlayHostController = {
  setDormant: (dormant: boolean) => void;
  dispose: () => void;
};

type OverlayHostSession = {
  child: Window | null;
  controller: OverlayHostController | undefined;
  openTimer: number | undefined;
  closedInterval: number | undefined;
  disposed: boolean;
  shouldUseNative: boolean;
  isHostActive: boolean;
};

const EMPTY_UPDATE: NativeOverlayRegionsInput = { regions: [], interactive: false };
const OUTSIDE_EVENTS = ["pointerdown", "pointerup", "mousedown", "mouseup", "click"] as const;

export function useNativeOverlayContainer(): HTMLElement | undefined {
  return useOverlayPortalContainer();
}

/** React keeps ownership of the portals; the native child supplies their compositing layer on demand. */
export function NativeOverlayProvider({
  activation = "on-demand",
  children,
}: {
  activation?: NativeOverlayActivation | undefined;
  children: ReactNode;
}): ReactElement {
  const hasNativeSurface = useSyncExternalStore(
    subscribeNativeBrowserSurface,
    hasVisibleNativeBrowserSurface,
    () => false,
  );
  const shouldUseNative = activation === "always" || hasNativeSurface;
  const [nativeRoot, setNativeRoot] = useState<HTMLElement>();
  const [hasOpenOverlays, setHasOpenOverlays] = useState(false);
  const hostSessionRef = useRef<OverlayHostSession | null>(null);

  const isHostActive = shouldUseNative || hasOpenOverlays;
  const activeContainer = isHostActive ? nativeRoot : undefined;

  const hostConfig = useMemo<OverlayHostConfig>(() => ({
    container: activeContainer,
    pointerEventName: activeContainer !== undefined ? NATIVE_TOOLTIP_POINTER : undefined,
    useModalBackdrop: useWorkbenchModalBackdrop,
    modalBackdropClassName: WORKBENCH_MODAL_BACKDROP_CLASS,
  }), [activeContainer]);

  useEffect(() => {
    const stopInputModality = trackInputModality([document]);
    const session: OverlayHostSession = {
      child: null,
      controller: undefined,
      openTimer: undefined,
      closedInterval: undefined,
      disposed: false,
      shouldUseNative: false,
      isHostActive: false,
    };
    hostSessionRef.current = session;

    const ready = (event: MessageEvent): void => {
      if (
        session.disposed
        || session.child === null
        || event.source !== session.child
        || event.origin !== location.origin
        || event.data !== NATIVE_OVERLAY_READY
        || session.controller !== undefined
      ) {
        return;
      }
      const root = session.child.document.getElementById("overlay-root");
      if (root === null || session.child.nativeOverlay === undefined) return;
      const controller = connectOverlayHost(session.child, root, (open) => {
        if (!session.disposed) setHasOpenOverlays(open);
      });
      session.controller = controller;
      controller.setDormant(!session.isHostActive);
      setNativeRoot(root);
    };

    window.addEventListener("message", ready);
    return () => {
      stopInputModality();
      session.disposed = true;
      if (session.openTimer !== undefined) window.clearTimeout(session.openTimer);
      if (session.closedInterval !== undefined) window.clearInterval(session.closedInterval);
      window.removeEventListener("message", ready);
      session.controller?.dispose();
      session.controller = undefined;
      session.child?.close();
      session.child = null;
      hostSessionRef.current = null;
    };
  }, []);

  useEffect(() => {
    const session = hostSessionRef.current;
    if (session === null || session.disposed) return;
    session.shouldUseNative = shouldUseNative;
    session.isHostActive = isHostActive;

    if (!shouldUseNative && session.openTimer !== undefined) {
      window.clearTimeout(session.openTimer);
      session.openTimer = undefined;
    }

    if (
      window.agentDesktop !== undefined
      && shouldUseNative
      && session.child === null
      && session.openTimer === undefined
    ) {
      // StrictMode's setup/cleanup probe must not open a second native window.
      session.openTimer = window.setTimeout(() => {
        session.openTimer = undefined;
        if (session.disposed || !session.shouldUseNative || session.child !== null) return;
        openOverlayChildWindow(session, setNativeRoot, setHasOpenOverlays);
      }, 0);
    }

    session.controller?.setDormant(!isHostActive);
  }, [shouldUseNative, isHostActive, nativeRoot]);

  return <OverlayPortalProvider value={hostConfig}>{children}</OverlayPortalProvider>;
}

function openOverlayChildWindow(
  session: OverlayHostSession,
  setNativeRoot: (root: HTMLElement | undefined) => void,
  setHasOpenOverlays: (open: boolean) => void,
): void {
  const open = (): void => {
    session.child = window.open(
      new URL("native-overlay.html", window.location.href).href,
      NATIVE_OVERLAY_FRAME_NAME,
    );
  };
  open();
  if (session.closedInterval !== undefined) return;
  session.closedInterval = window.setInterval(() => {
    if (session.disposed || session.child === null || !session.child.closed) return;
    session.controller?.dispose();
    session.controller = undefined;
    session.child = null;
    setNativeRoot(undefined);
    setHasOpenOverlays(false);
    if (session.shouldUseNative) {
      open();
      return;
    }
    if (session.closedInterval !== undefined) {
      window.clearInterval(session.closedInterval);
      session.closedInterval = undefined;
    }
  }, 500);
}

function connectOverlayHost(
  child: Window,
  root: HTMLElement,
  onOpenOverlaysChange: (open: boolean) => void,
): OverlayHostController {
  const bridge = child.nativeOverlay!;
  let activeCleanup: (() => void) | undefined;
  let disposed = false;
  let lastInput = "";
  let hasActiveOutput = false;
  let lastOpenOverlays = false;

  const activate = (): void => {
    if (disposed || activeCleanup !== undefined) return;
    const stopInputModality = trackInputModality([document, child.document]);
    let updateTimer: number | undefined;
    let overlays: HTMLElement[] = [];
    let resizing = false;
    let interactive = false;
    let pointerTimer: number | undefined;
    let latestPointer: NativeOverlayResizePointer | undefined;
    let forwardingEscape = false;
    lastInput = "";

    const observedOverlays = new Set<HTMLElement>();
    const resizeObserver = new ResizeObserver(() => schedule());

    const synchronize = (): void => {
      updateTimer = undefined;
      if (disposed) return;
      overlays = [...root.querySelectorAll<HTMLElement>("[data-native-view-overlay], [role=menu]")]
        .filter((element) => element.hasAttribute("data-ending-style") || !element.hasAttribute("data-closed"));
      const nextOpenOverlays = overlays.length > 0;
      if (nextOpenOverlays !== lastOpenOverlays) {
        lastOpenOverlays = nextOpenOverlays;
        onOpenOverlaysChange(nextOpenOverlays);
      }
      for (const element of observedOverlays) {
        if (!overlays.includes(element)) {
          resizeObserver.unobserve(element);
          observedOverlays.delete(element);
        }
      }
      for (const element of overlays) {
        if (!observedOverlays.has(element)) {
          resizeObserver.observe(element);
          observedOverlays.add(element);
        }
      }
      const draggingBrowser = document.body.dataset.resizingPanel === "true"
        && [...document.querySelectorAll<HTMLElement>("[data-managed-browser-surface]")]
          .some((surface) => surface.getBoundingClientRect().width > 0);
      resizing = draggingBrowser;
      const active = overlays.filter((element) => !element.hasAttribute("data-ending-style"));
      const tooltipOnly = active.length > 0 && overlays.every((element) => element.hasAttribute("data-native-overlay-tooltip"));
      const regions = overlays.flatMap((element) => {
        const bounds = element.getBoundingClientRect();
        if (bounds.width <= 0 || bounds.height <= 0 || child.getComputedStyle(element).visibility === "hidden") return [];
        const padding = tooltipOnly ? 5 : 12;
        const x = Math.max(0, Math.floor(bounds.left) - padding);
        const y = Math.max(0, Math.floor(bounds.top) - padding);
        const right = Math.min(window.innerWidth, Math.ceil(bounds.right) + padding);
        const bottom = Math.min(window.innerHeight, Math.ceil(bounds.bottom) + padding);
        return right > x && bottom > y ? [{ x, y, width: right - x, height: bottom - y }] : [];
      });
      const input: NativeOverlayRegionsInput = {
        regions,
        interactive: regions.length > 0 && active.some((element) => element.dataset.nativeOverlayInteractive !== "false"),
        ...(regions.length > 0 && active.length === 0 ? { pointerPassthrough: true } : {}),
        resizing: draggingBrowser,
        ...(tooltipOnly ? { tooltipOnly: true } : {}),
      };
      interactive = input.interactive;
      const key = JSON.stringify(input);
      if (key !== lastInput) {
        lastInput = key;
        hasActiveOutput = regions.length > 0 || input.interactive || Boolean(input.resizing);
        bridge.update(input);
      }
    };

    const schedule = (): void => {
      updateTimer ??= window.setTimeout(synchronize, 0);
    };

    const mutations = new MutationObserver(schedule);
    mutations.observe(root, { subtree: true, childList: true, attributes: true });
    root.addEventListener("transitionend", schedule);

    const synchronizeTheme = (): void => {
      for (const name of ["class", "data-theme", "data-has-wallpaper", "style", "lang", "dir"]) {
        const value = document.documentElement.getAttribute(name);
        if (value === null) child.document.documentElement.removeAttribute(name);
        else child.document.documentElement.setAttribute(name, value);
      }
      child.document.documentElement.style.setProperty("background", "transparent", "important");
      child.document.documentElement.style.setProperty("overflow", "hidden", "important");
    };
    const themeObserver = new MutationObserver(synchronizeTheme);
    themeObserver.observe(document.documentElement, { attributes: true });
    synchronizeTheme();
    // Component CSS and development HMR styles also apply to portals in the child document.
    const stopStyles = mirrorOverlayStyles(document, child.document);

    // Portal dismissal listens in the child document. Preserve the parent target for trigger checks.
    const forwardOutside = (event: Event): void => {
      if (resizing || overlays.length === 0 || !(event instanceof MouseEvent)) return;
      const forwarded = new PointerEvent(event.type, {
        bubbles: true, cancelable: true, clientX: event.clientX, clientY: event.clientY,
        button: event.button, buttons: event.buttons,
        pointerType: event instanceof PointerEvent ? event.pointerType : "mouse",
      });
      Object.defineProperty(forwarded, "target", { value: event.target });
      child.document.dispatchEvent(forwarded);
    };
    for (const type of OUTSIDE_EVENTS) window.addEventListener(type, forwardOutside);

    const stopTooltipPointer = bridge.onTooltipPointer((pointer) => {
      window.dispatchEvent(new CustomEvent(NATIVE_TOOLTIP_POINTER, { detail: pointer }));
    });

    const flushPointer = (): void => {
      pointerTimer = undefined;
      const pointer = latestPointer;
      latestPointer = undefined;
      if (pointer === undefined || !resizing) return;
      window.dispatchEvent(new PointerEvent("pointermove", {
        bubbles: true, clientX: pointer.x, clientY: pointer.y,
        button: 0, buttons: 1, pointerType: "mouse", isPrimary: true,
      }));
    };
    const stopResizePointer = bridge.onResizePointer((pointer) => {
      if (!resizing) return;
      latestPointer = pointer;
      if (pointer.phase === "move") {
        // A native child can occlude the parent's compositor and pause its RAF.
        // Keep drag input on a bounded timer so it continues before mouse release.
        pointerTimer ??= window.setTimeout(flushPointer, 16);
        return;
      }
      if (pointerTimer !== undefined) window.clearTimeout(pointerTimer);
      flushPointer();
      window.dispatchEvent(new PointerEvent("pointerup", {
        bubbles: true, clientX: pointer.x, clientY: pointer.y,
        button: 0, buttons: 0,
        pointerType: "mouse", isPrimary: true,
      }));
    });

    const returnFocus = bridge.onParentFocus(() => {
      child.document.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", code: "Escape", bubbles: true, cancelable: true }));
    });

    const forwardEscape = (event: KeyboardEvent): void => {
      if (event.key !== "Escape" || event.isComposing || event.defaultPrevented || forwardingEscape
        || !overlays.some((element) => !element.hasAttribute("data-ending-style"))) return;
      const target = event.currentTarget === child ? window : child.document;
      forwardingEscape = true;
      try {
        if (!target.dispatchEvent(new KeyboardEvent("keydown", {
          key: event.key, code: event.code, ctrlKey: event.ctrlKey, metaKey: event.metaKey,
          altKey: event.altKey, shiftKey: event.shiftKey, bubbles: true, cancelable: true,
        }))) event.preventDefault();
      } finally {
        forwardingEscape = false;
      }
    };
    window.addEventListener("keydown", forwardEscape);
    child.addEventListener("keydown", forwardEscape);

    const focusAfterActivation = (): void => {
      const doc = child.document;
      if (!interactive || doc.activeElement !== doc.body) return;
      // The popup may have mounted before its native window could accept focus.
      const popup = overlays.findLast((element) =>
        !element.matches("[data-ending-style], [data-native-overlay-interactive=false], [data-native-overlay-tooltip], [data-ui-dialog-backdrop]"));
      popup?.focus({ preventScroll: true });
    };
    child.addEventListener("focus", focusAfterActivation);

    // Moving focus into the native portal is still focus inside the application.
    // Moving focus between these documents must not dismiss application controls.
    const parentBlur = (event: FocusEvent): void => {
      if (interactive) event.stopImmediatePropagation();
    };
    window.addEventListener("blur", parentBlur, true);

    const focusContent = (event: FocusEvent): void => {
      const target = event.target as HTMLElement | null;
      if (target === null || !target.matches("[data-native-view-overlay], [role=dialog]")) return;
      queueMicrotask(() => {
        if (child.document.activeElement === target) {
          const candidates = tabbableElements(target);
          (candidates.find((element) => element.hasAttribute("data-selected")) ?? candidates[0])?.focus();
        }
      });
    };
    const trapTab = (event: KeyboardEvent): void => {
      if (event.key !== "Tab" || event.altKey || event.ctrlKey || event.metaKey) return;
      const focused = child.document.activeElement as HTMLElement | null;
      const scope = focused?.closest<HTMLElement>('[role="dialog"]');
      if (scope === undefined || scope === null) return;
      const candidates = tabbableElements(scope);
      const first = candidates[0];
      const last = candidates.at(-1);
      if (first === undefined || (!event.shiftKey && focused === last) || (event.shiftKey && focused === first)) {
        event.preventDefault();
        (event.shiftKey ? last : first)?.focus();
      }
    };
    child.document.addEventListener("focusin", focusContent);
    child.document.addEventListener("keydown", trapTab, true);

    const liveResize = (event: Event): void => {
      if ((event as CustomEvent<LivePanelResizeDetail>).detail.phase !== "move") synchronize();
    };
    const handleWindowResize = (): void => {
      if (overlays.length > 0 || resizing) schedule();
    };
    window.addEventListener(LIVE_PANEL_RESIZE_EVENT, liveResize);
    window.addEventListener("resize", handleWindowResize);

    const dragObserver = new MutationObserver(synchronize);
    dragObserver.observe(document.body, { attributes: true, attributeFilter: ["data-resizing-panel"] });
    schedule();

    activeCleanup = () => {
      stopInputModality();
      if (updateTimer !== undefined) window.clearTimeout(updateTimer);
      if (pointerTimer !== undefined) window.clearTimeout(pointerTimer);
      latestPointer = undefined;
      overlays = [];
      resizing = false;
      interactive = false;
      resizeObserver.disconnect();
      observedOverlays.clear();
      mutations.disconnect();
      root.removeEventListener("transitionend", schedule);
      themeObserver.disconnect();
      stopStyles();
      dragObserver.disconnect();
      if (!child.closed) returnFocus();
      for (const type of OUTSIDE_EVENTS) window.removeEventListener(type, forwardOutside);
      if (!child.closed) {
        stopTooltipPointer();
        stopResizePointer();
        child.removeEventListener("keydown", forwardEscape);
        child.removeEventListener("focus", focusAfterActivation);
        child.document.removeEventListener("focusin", focusContent);
        child.document.removeEventListener("keydown", trapTab, true);
      }
      window.removeEventListener("keydown", forwardEscape);
      window.removeEventListener("blur", parentBlur, true);
      window.removeEventListener(LIVE_PANEL_RESIZE_EVENT, liveResize);
      window.removeEventListener("resize", handleWindowResize);
    };
  };

  const deactivate = (forceHide: boolean): void => {
    if (activeCleanup !== undefined) {
      const cleanup = activeCleanup;
      activeCleanup = undefined;
      cleanup();
    }
    if (!child.closed && (hasActiveOutput || forceHide)) {
      hasActiveOutput = false;
      lastInput = "";
      bridge.update(EMPTY_UPDATE);
    }
  };

  return {
    setDormant: (dormant: boolean) => {
      if (disposed) return;
      if (dormant) deactivate(false);
      else activate();
    },
    dispose: () => {
      if (disposed) return;
      disposed = true;
      deactivate(true);
    },
  };
}

function tabbableElements(scope: HTMLElement): HTMLElement[] {
  return [...scope.querySelectorAll<HTMLElement>('button, a[href], input:not([type="hidden"]), select, textarea, [tabindex]')]
    .filter((element) => element.tabIndex >= 0 && !element.matches(":disabled, [inert], [inert] *") && element.getClientRects().length > 0);
}
