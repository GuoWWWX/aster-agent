import { isWorkbenchPanelResizing } from "../layout/live-panel-resize.js";

const heights = new Map<string, number>();
const sizeAnimations = new WeakMap<HTMLElement, Animation>();

// A measurement is just a hint. Keep no source strings or live frame handles
// in the height cache, and always let the sandbox report its current layout.
export function previewHeightKey(owner: string, kind: string, language: string, value: string): string {
  let hash = 2166136261;
  for (let i = 0; i < value.length; i++) hash = Math.imul(hash ^ value.charCodeAt(i), 16777619);
  return [owner, kind, language, value.length, hash].join(":");
}

export function initialPreviewHeight(key: string, fallback?: number): number {
  return heights.get(key) ?? fallback ?? 320;
}

export function rememberPreviewHeight(key: string, height: number): void {
  heights.delete(key);
  heights.set(key, height);
  if (heights.size > 128) heights.delete(heights.keys().next().value!);
}

// Only animate the clipping box. Resizing the iframe every frame would
// trigger layout, resize observers and new height reports in the sandbox.
export function animatePreviewHeight(frame: HTMLIFrameElement, from: number, to: number, bounds: DOMRect): void {
  const box = frame.parentElement;
  const card = box?.parentElement;
  if (!box || !card || !box.animate) return;
  const active = sizeAnimations.get(box);
  if (active) {
    from = box.getBoundingClientRect().height;
    active.cancel();
    sizeAnimations.delete(box);
    card.removeAttribute("data-preview-sizing");
  }
  if (Math.abs(from - to) < 5 || bounds.bottom <= 0 || bounds.top >= window.innerHeight
    || isWorkbenchPanelResizing() || window.matchMedia?.("(prefers-reduced-motion: reduce)").matches) return;
  card.setAttribute("data-preview-sizing", "");
  const animation = box.animate([{ height: from + "px" }, { height: to + "px" }], {
    duration: 200, easing: "cubic-bezier(.25,.65,.3,1)",
  });
  sizeAnimations.set(box, animation);
  animation.onfinish = animation.oncancel = () => {
    if (sizeAnimations.get(box) !== animation) return;
    sizeAnimations.delete(box);
    card.removeAttribute("data-preview-sizing");
  };
}
