import { startTransition, useEffect, useState, type RefObject } from "react";

// A freshly loaded page can intersect many messages in a single delivery.
// Yield between mounts and let an in-progress wheel gesture go first, but
// don't starve the visible conversation during sustained scrolling.
const pending = new Map<() => void, Element | null>();
let priority: (() => void) | null = null;
let frame: number | null = null;
let queuedAt = 0;
let lastWheel = -Infinity;
let wheelTarget: Node | null = null;

function noteWheel(event: WheelEvent): void {
  lastWheel = performance.now();
  wheelTarget = event.target instanceof Node ? event.target : null;
}

function stopScheduling(): void {
  if (frame !== null) window.cancelAnimationFrame(frame);
  frame = null;
  lastWheel = -Infinity;
  wheelTarget = null;
  window.removeEventListener("wheel", noteWheel, true);
}

function nextViewportWork(scrolling: boolean): (() => void) | null {
  if (priority !== null) return priority;
  for (const [next, offscreenIn] of pending) {
    // Offscreen work must not delay visible rows during a gesture in another pane.
    if (scrolling && offscreenIn && !offscreenIn.contains(wheelTarget)) continue;
    return next;
  }
  return null;
}

function runNext(): void {
  const now = performance.now();
  const scrolling = now - lastWheel < 80;
  // Give the first visible reply a short yield. Older messages can wait
  // through a longer wheel gesture. Still run at most one job per frame.
  if (!scrolling || now - queuedAt >= (priority ? 32 : 180)) {
    const next = nextViewportWork(scrolling);
    if (next !== null) {
      priority = null;
      pending.delete(next);
      startTransition(next);
    }
  }
  if (pending.size === 0) stopScheduling();
  else frame = window.requestAnimationFrame(runNext);
}

export function scheduleViewportWork(
  activate: () => void,
  offscreenIn: Element | null = null,
  prioritize = false,
): () => void {
  if (prioritize) priority = activate;
  pending.set(activate, offscreenIn);
  if (frame === null) {
    queuedAt = performance.now();
    window.addEventListener("wheel", noteWheel, { capture: true, passive: true });
    frame = window.requestAnimationFrame(runNext);
  }
  return () => cancelActivation(activate);
}

function cancelActivation(activate: () => void): void {
  if (priority === activate) priority = null;
  if (pending.delete(activate) && pending.size === 0) stopScheduling();
}

/** Activate heavy content near the viewport once; retain it to preserve local state. */
export function useViewportActivation(host: RefObject<HTMLElement | null>, immediate = false, warmHistory = false): boolean {
  const [activated, setActivated] = useState(() => immediate || typeof IntersectionObserver === "undefined");
  if (immediate && !activated) setActivated(true);
  useEffect(() => {
    if (activated || immediate || typeof IntersectionObserver === "undefined") return;
    const target = host.current;
    if (target === null) return;
    const root = target.closest("[data-deferred-scroll-root]");
    let disposed = false;
    const activate = (): void => {
      // A queued intersection can outlive the tab switch that hid this row.
      if (root?.hasAttribute("data-viewport-inactive")) return;
      observer.disconnect();
      setActivated(true);
    };
    const ahead = warmHistory && root !== null;
    let visible = false;
    const observer = new IntersectionObserver(entries => {
      if (disposed) return;
      visible = !!entries.at(-1)?.isIntersecting;
      if (!visible) cancelActivation(activate);
      else if (root === null) activate();
      else scheduleViewportWork(activate, null, !!target.closest('[data-viewport-priority="high"]'));
    }, { root, rootMargin: ahead ? "0px" : "400px 0px" });
    observer.observe(target);
    // Only previews just above the scrollport need this passive listener.
    // Share the existing one-mount-per-frame queue with visible messages.
    const onWheel = (event: Event): void => {
      if (disposed || visible || !(event instanceof WheelEvent)) return;
      if (event.deltaY >= 0) { cancelActivation(activate); return; }
      noteWheel(event);
      scheduleViewportWork(activate, root);
    };
    const near = ahead ? new IntersectionObserver(entries => {
      if (disposed) return;
      if (entries.at(-1)?.isIntersecting) root.addEventListener("wheel", onWheel, { passive: true });
      else {
        root.removeEventListener("wheel", onWheel);
        if (!visible) cancelActivation(activate);
      }
    }, { root, rootMargin: "360px 0px 0px" }) : null;
    near?.observe(target);
    return () => {
      disposed = true;
      cancelActivation(activate);
      root?.removeEventListener("wheel", onWheel);
      near?.disconnect();
      observer.disconnect();
    };
  }, [activated, host, immediate, warmHistory]);
  return activated || immediate;
}
