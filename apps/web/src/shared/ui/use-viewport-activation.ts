import { startTransition, useEffect, useState, type RefObject } from "react";

// A freshly loaded page can intersect many messages in a single delivery.
// Yield between mounts and let an in-progress wheel gesture go first, but
// don't starve the visible conversation during sustained scrolling.
const pending = new Map<() => void, Element | null>();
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

function runNext(): void {
  const now = performance.now();
  const scrolling = now - lastWheel < 80;
  if (!scrolling || now - queuedAt >= 180) {
    for (const [next, offscreenIn] of pending) {
      // Once the visible page is full, let a gesture in a different pane finish.
      // Do not block visible work queued behind that page.
      if (scrolling && offscreenIn && !offscreenIn.contains(wheelTarget)) continue;
      pending.delete(next);
      startTransition(next);
      break;
    }
  }
  if (pending.size === 0) stopScheduling();
  else frame = window.requestAnimationFrame(runNext);
}

export function scheduleViewportWork(activate: () => void, offscreenIn: Element | null = null): () => void {
  pending.set(activate, offscreenIn);
  if (frame === null) {
    queuedAt = performance.now();
    window.addEventListener("wheel", noteWheel, { capture: true, passive: true });
    frame = window.requestAnimationFrame(runNext);
  }
  return () => cancelActivation(activate);
}

function cancelActivation(activate: () => void): void {
  if (pending.delete(activate) && pending.size === 0) stopScheduling();
}

/** Activate heavy content near the viewport once; retain it to preserve local state. */
export function useViewportActivation(host: RefObject<HTMLElement | null>, immediate = false): boolean {
  const [activated, setActivated] = useState(() => immediate || typeof IntersectionObserver === "undefined");
  if (immediate && !activated) setActivated(true);
  useEffect(() => {
    if (activated || immediate || typeof IntersectionObserver === "undefined") return;
    const target = host.current;
    if (target === null) return;
    const root = target.closest("[data-deferred-scroll-root]");
    let disposed = false;
    const activate = (): void => {
      observer.disconnect();
      setActivated(true);
    };
    const observer = new IntersectionObserver(entries => {
      if (disposed) return;
      if (!entries.at(-1)?.isIntersecting) cancelActivation(activate);
      else if (root === null) activate();
      else scheduleViewportWork(activate);
    }, { root, rootMargin: "400px 0px" });
    observer.observe(target);
    return () => {
      disposed = true;
      cancelActivation(activate);
      observer.disconnect();
    };
  }, [activated, host, immediate]);
  return activated || immediate;
}
