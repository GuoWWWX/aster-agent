import { useEffect, useState, type RefObject } from "react";
import { scheduleViewportWork } from "@/shared/ui/use-viewport-activation.js";
import { GROUP_SIZE, partHtml, type MarkdownPart } from "./markdown-blocks.js";
import { renderAgentMarkdownParts, type MarkdownRenderRequest } from "./markdown-renderer.js";
import { requestMarkdown } from "./markdown-render-queue.js";

// The renderer appends this empty click target even to plain prose.
// All other dynamic mounts still require the complete DOM scan.
const needsFinalScan = (html: string) => /data-(?!html-file-preview-slot>)|<img/u.test(html);

function* attachBlocks(host: HTMLElement, parts: Iterable<MarkdownPart>, fromEnd: boolean): Generator<Element | undefined> {
  const template = host.ownerDocument.createElement("template");
  const insert = (target: Element, html: string): void => {
    template.innerHTML = html;
    if (fromEnd) target.prepend(template.content);
    else target.append(template.content);
  };
  for (const part of parts) {
    if (typeof part === "string") {
      insert(host, part);
      yield;
      continue;
    }
    template.innerHTML = part.open + part.close;
    const target = template.content.querySelector(part.target);
    if (!target) {
      insert(host, partHtml(part));
      yield;
      continue;
    }
    const copy = template.content.querySelector<HTMLButtonElement>('[data-action="copy-table"]');
    if (copy) copy.disabled = true;
    // Only a trailing list needs to expose its last rows first. Earlier lists
    // can append normally, avoiding relayout of existing markers.
    const reverseRows = fromEnd && (part.target === "tbody" || !host.hasChildNodes());
    const ordered = reverseRows && part.target === "ol";
    const start = ordered ? target.getAttribute("start") : null;
    if (fromEnd) host.prepend(template.content);
    else host.append(template.content);
    for (let i = 0; i < part.groups.length; i++) {
      const index = reverseRows ? part.groups.length - i - 1 : i;
      template.innerHTML = part.groups[index]!;
      if (ordered) {
        if (index === 0 && start === null) target.removeAttribute("start");
        else target.setAttribute("start", String(Number(start ?? 1) + index * GROUP_SIZE));
      }
      if (reverseRows) target.prepend(template.content);
      else target.append(template.content);
      // Only the trailing group can be continued from its top edge.
      yield reverseRows && index > 0 ? target.firstElementChild ?? undefined : undefined;
    }
    if (copy) copy.disabled = false;
  }
}

// Keep a buffer above the reader. A search must reveal the whole message
// even if the current top row never intersects the viewport.
function watchEarlierRows(root: Element, top: Element, height: number, resume: () => void): () => void {
  let stopped = false;
  const stop = (): void => {
    stopped = true;
    edge.disconnect();
    navigation.disconnect();
  };
  const load = (): void => {
    if (stopped) return;
    stop();
    resume();
  };
  const edge = new IntersectionObserver(entries => {
    if (entries.some(entry => entry.isIntersecting)) load();
  }, { root, rootMargin: Math.max(400, height) + "px 0px" });
  const navigation = new MutationObserver(load);
  navigation.observe(root, { attributes: true, attributeFilter: ["data-reveal-history"] });
  edge.observe(top);
  return stop;
}

/** Install in place and let layout run between batches. There is no final full-tree swap. */
export function useDeferredMarkdownBlocks(
  hostRef: RefObject<HTMLDivElement | null>,
  input: MarkdownRenderRequest | null,
): boolean {
  const [completed, setCompleted] = useState<MarkdownRenderRequest | null>(null);
  useEffect(() => {
    const host = hostRef.current;
    if (!input || !host) return;
    let disposed = false;
    let cancelFrame: (() => void) | undefined;
    let size: ResizeObserver | undefined;
    let stopWatching: (() => void) | undefined;
    const root = host.closest("[data-deferred-scroll-root]");
    const owner = root && host.closest('[data-viewport-priority="high"]');
    const cancelJob = requestMarkdown(input, (parts) => {
      if (disposed) return;
      const fromEnd = root !== null && parts !== null;
      // A tail can be many thousands of lines. Only pause static fragments:
      // interactive slots need the final scan from AgentMarkdownContent.
      const windowed = owner && typeof IntersectionObserver !== "undefined" && parts
        && parts.every(part => typeof part === "string" ? !needsFinalScan(part)
          : !part.groups.some(needsFinalScan));
      let viewportHeight = 0;
      let contentHeight = 0;
      let prependHeight = 0;
      let pausedAt = 0;
      if (root && typeof ResizeObserver !== "undefined") {
        // Use dimensions from completed layout, never force a layout during a wheel event.
        size = new ResizeObserver(entries => {
          for (const entry of entries) {
            if (entry.target === root) viewportHeight = entry.contentRect.height;
            else {
              contentHeight = entry.contentRect.height;
              if (prependHeight && contentHeight > 0 && !root.hasAttribute("data-viewport-inactive")) {
                // Compensate only the rows just inserted above the reader.
                root.scrollTop += contentHeight - prependHeight;
                prependHeight = 0;
              }
            }
          }
        });
        size.observe(root);
        size.observe(host);
      }
      const blocks = attachBlocks(host, parts === null ? renderAgentMarkdownParts(...input)
        : fromEnd ? parts.reverse() : parts, fromEnd);
      let first = true;
      const append = (): void => {
        if (disposed) return;
        // A retained tab can disappear between any two frames. Its measured
        // height then falls to zero, which would otherwise drain every block.
        if (root?.hasAttribute("data-viewport-inactive")) {
          const wake = new MutationObserver(() => {
            if (disposed || root.hasAttribute("data-viewport-inactive")) return;
            wake.disconnect();
            cancelFrame = scheduleViewportWork(append, null, first && !!owner);
          });
          wake.observe(root, { attributes: true, attributeFilter: ["data-viewport-inactive"] });
          cancelFrame = () => wake.disconnect();
          return;
        }
        if (first) {
          host.replaceChildren();
          first = false;
        }
        const filled = viewportHeight > 0 && contentHeight > Math.max(640, viewportHeight + 160);
        const deadline = performance.now() + 3;
        let count = 0;
        do {
          const step = blocks.next();
          if (step.done) {
            size?.disconnect();
            host.style.removeProperty("overflow-anchor");
            setCompleted(input);
            return;
          }
          if (pausedAt) prependHeight = contentHeight;
          if (windowed && root && step.value && !root.hasAttribute("data-reveal-history")
            && viewportHeight && contentHeight > Math.max(viewportHeight * 2.25, pausedAt + viewportHeight)) {
            pausedAt = contentHeight;
            host.style.overflowAnchor = "none";
            stopWatching = watchEarlierRows(root, step.value, viewportHeight, () => {
              cancelFrame = scheduleViewportWork(append, root);
            });
            setCompleted(input);
            return;
          }
        } while (!filled && ++count < 3 && performance.now() < deadline);
        // The pending placeholder can be up to 640px tall. Wait for actual
        // content to cover the viewport plus a buffer before yielding offscreen work.
        cancelFrame = scheduleViewportWork(append, filled ? root : null);
      };
      // The worker reply is a second queue entry after initial activation.
      // Keep its first paint ahead of background pagination as well.
      cancelFrame = scheduleViewportWork(append, null, !!owner);
    });
    return () => {
      disposed = true;
      stopWatching?.();
      host.style.removeProperty("overflow-anchor");
      size?.disconnect();
      cancelJob();
      cancelFrame?.();
    };
  }, [hostRef, input]);
  return input === null || completed === input;
}
