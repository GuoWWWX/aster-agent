import { useEffect, useState, type RefObject } from "react";
import { scheduleViewportWork } from "@/shared/ui/use-viewport-activation.js";
import { GROUP_SIZE, partHtml, type MarkdownPart } from "./markdown-blocks.js";
import { renderAgentMarkdownParts, type MarkdownRenderRequest } from "./markdown-renderer.js";
import { requestMarkdown } from "./markdown-render-queue.js";

function* attachBlocks(host: HTMLElement, parts: Iterable<MarkdownPart>, fromEnd: boolean): Generator<void> {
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
      yield;
    }
    if (copy) copy.disabled = false;
  }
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
    const cancelJob = requestMarkdown(input, (parts) => {
      if (disposed) return;
      const root = parts && host.closest("[data-deferred-scroll-root]");
      const fromEnd = root !== null;
      let viewportHeight = 0;
      let contentHeight = 0;
      if (root && typeof ResizeObserver !== "undefined") {
        // Use dimensions from completed layout, never force a layout during a wheel event.
        size = new ResizeObserver(entries => {
          for (const entry of entries) {
            if (entry.target === root) viewportHeight = entry.contentRect.height;
            else contentHeight = entry.contentRect.height;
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
        if (first) {
          host.replaceChildren();
          first = false;
        }
        const deadline = performance.now() + 3;
        let count = 0;
        do {
          if (blocks.next().done) {
            size?.disconnect();
            setCompleted(input);
            return;
          }
        } while (++count < 3 && performance.now() < deadline);
        // The pending placeholder can be up to 640px tall. Wait for actual
        // content to cover the viewport plus a buffer before yielding offscreen work.
        const filled = viewportHeight > 0 && contentHeight > Math.max(640, viewportHeight + 160);
        cancelFrame = scheduleViewportWork(append, filled ? root : null);
      };
      cancelFrame = scheduleViewportWork(append);
    });
    return () => {
      disposed = true;
      size?.disconnect();
      cancelJob();
      cancelFrame?.();
    };
  }, [hostRef, input]);
  return input === null || completed === input;
}
