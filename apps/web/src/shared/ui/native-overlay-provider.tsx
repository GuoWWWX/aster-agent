import { NATIVE_OVERLAY_FRAME_NAME, type NativeOverlayRegionsInput, type NativeOverlayResizePointer } from "@agent/protocol";
import { createContext, useContext, useEffect, useState, type ReactElement, type ReactNode } from "react";

import { NATIVE_OVERLAY_READY, NATIVE_TOOLTIP_POINTER } from "../../lib/native-overlay.js";
import { LIVE_PANEL_RESIZE_EVENT, type LivePanelResizeDetail } from "../../components/layout/live-panel-resize.js";
import { mirrorOverlayStyles } from "./native-overlay-styles.js";
import { trackInputModality } from "./input-modality.js";

const NativeOverlayContext = createContext<HTMLElement | undefined>(undefined);

export function useNativeOverlayContainer(): HTMLElement | undefined {
  return useContext(NativeOverlayContext);
}

/** React keeps ownership of the portals; the native child supplies their compositing layer. */
export function NativeOverlayProvider({ children }: { children: ReactNode }): ReactElement {
  const [container, setContainer] = useState<HTMLElement>();

  useEffect(() => {
    const stopInputModality = trackInputModality([document]);
    if (window.agentDesktop === undefined) return stopInputModality;
    let child: Window | null = null;
    let detach: (() => void) | undefined;
    let disposed = false;
    const open = (): void => {
      child = window.open(new URL("native-overlay.html", window.location.href).href, NATIVE_OVERLAY_FRAME_NAME);
    };
    // StrictMode's setup/cleanup probe must not open a second native window.
    const timer = window.setTimeout(open, 0);
    const closed = window.setInterval(() => {
      if (disposed || child === null || !child.closed) return;
      detach?.();
      detach = undefined;
      setContainer(undefined);
      open();
    }, 500);
    const ready = (event: MessageEvent): void => {
      if (child === null || event.source !== child || event.origin !== location.origin
        || event.data !== NATIVE_OVERLAY_READY || detach !== undefined) return;
      const root = child.document.getElementById("overlay-root");
      if (root === null || child.nativeOverlay === undefined) return;
      detach = connectOverlayHost(child, root);
      setContainer(root);
    };
    window.addEventListener("message", ready);
    return () => {
      stopInputModality();
      disposed = true;
      window.clearTimeout(timer);
      window.clearInterval(closed);
      window.removeEventListener("message", ready);
      detach?.();
      child?.close();
    };
  }, []);

  return <NativeOverlayContext.Provider value={container}>{children}</NativeOverlayContext.Provider>;
}

function connectOverlayHost(child: Window, root: HTMLElement): () => void {
  const stopInputModality = trackInputModality([document, child.document]);
  const bridge = child.nativeOverlay!;
  let updateTimer: number | undefined;
  let lastInput = "";
  let overlays: HTMLElement[] = [];
  let resizing = false;
  let interactive = false;
  const observedOverlays = new Set<HTMLElement>();
  const resizeObserver = new ResizeObserver(() => schedule());

  const synchronize = (): void => {
    updateTimer = undefined;
    overlays = [...root.querySelectorAll<HTMLElement>("[data-native-view-overlay], [role=menu]")]
      .filter((element) => element.hasAttribute("data-ending-style") || !element.hasAttribute("data-closed"));
    for (const element of observedOverlays) {
      if (!overlays.includes(element)) { resizeObserver.unobserve(element); observedOverlays.delete(element); }
    }
    for (const element of overlays) {
      if (!observedOverlays.has(element)) { resizeObserver.observe(element); observedOverlays.add(element); }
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
    for (const name of ["class", "data-theme", "style", "lang", "dir"]) {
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
  const outsideEvents = ["pointerdown", "pointerup", "mousedown", "mouseup", "click"];
  for (const type of outsideEvents) window.addEventListener(type, forwardOutside);
  const stopTooltipPointer = bridge.onTooltipPointer((pointer) => {
    window.dispatchEvent(new CustomEvent(NATIVE_TOOLTIP_POINTER, { detail: pointer }));
  });
  let pointerTimer: number | undefined;
  let latestPointer: NativeOverlayResizePointer | undefined;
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
  let forwardingEscape = false;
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
  window.addEventListener(LIVE_PANEL_RESIZE_EVENT, liveResize);
  window.addEventListener("resize", schedule);
  const dragObserver = new MutationObserver(synchronize);
  dragObserver.observe(document.body, { attributes: true, attributeFilter: ["data-resizing-panel"] });
  schedule();
  return () => {
    stopInputModality();
    if (updateTimer !== undefined) window.clearTimeout(updateTimer);
    if (pointerTimer !== undefined) window.clearTimeout(pointerTimer);
    resizeObserver.disconnect();
    mutations.disconnect();
    root.removeEventListener("transitionend", schedule);
    themeObserver.disconnect();
    stopStyles();
    dragObserver.disconnect();
    if (!child.closed) returnFocus();
    for (const type of outsideEvents) window.removeEventListener(type, forwardOutside);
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
    window.removeEventListener("resize", schedule);
    if (!child.closed) bridge.update({ regions: [], interactive: false });
  };
}

function tabbableElements(scope: HTMLElement): HTMLElement[] {
  return [...scope.querySelectorAll<HTMLElement>('button, a[href], input:not([type="hidden"]), select, textarea, [tabindex]')]
    .filter((element) => element.tabIndex >= 0 && !element.matches(":disabled, [inert], [inert] *") && element.getClientRects().length > 0);
}
