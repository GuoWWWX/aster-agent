import type { HtmlPreview } from "@agent/protocol";

// A retained iframe can have one transparent pixel in the scrollport even
// when the whole preview is offscreen. Match the observer's crossing threshold.
const VISIBLE_RATIO = 0.01;

export function trackPreviewPlayback(frame: HTMLIFrameElement, preview: HtmlPreview): () => void {
  if (typeof IntersectionObserver === "undefined") return () => {};
  const root = frame.closest("[data-deferred-scroll-root]");
  let inView = false;
  let running: boolean | undefined;
  const refresh = (): void => {
    const active = inView && !document.hidden && !root?.hasAttribute("data-viewport-inactive");
    if (running === active) return;
    running = active;
    frame.contentWindow?.postMessage({ type: "html-preview.playback", id: preview.id, active }, "*");
  };
  const observer = new IntersectionObserver(entries => {
    const entry = entries.at(-1);
    inView = !!entry?.isIntersecting && entry.intersectionRatio >= VISIBLE_RATIO && entry.intersectionRect.height > 1;
    refresh();
  }, { threshold: VISIBLE_RATIO });
  observer.observe(frame);
  const activity = root && new MutationObserver(refresh);
  if (root) activity?.observe(root, { attributes: true, attributeFilter: ["data-viewport-inactive"] });
  document.addEventListener("visibilitychange", refresh);
  return () => {
    observer.disconnect();
    activity?.disconnect();
    document.removeEventListener("visibilitychange", refresh);
  };
}
