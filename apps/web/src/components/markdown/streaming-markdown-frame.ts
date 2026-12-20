import { useEffect, useState } from "react";
import { partHtml } from "./markdown-blocks.js";
import { prepareMarkdownWorker, requestMarkdown } from "./markdown-render-queue.js";
import { renderAgentMarkdown, type MarkdownRenderRequest } from "./markdown-renderer.js";

type Frame = { input: MarkdownRenderRequest; html: string };

// The worker must make progress even when tokens arrive faster than parsing.
// Keep one outstanding request and one latest snapshot, never a backlog.
export function createStreamingRenderer(publish: (frame: Frame) => void) {
  let latest: MarkdownRenderRequest | null = null;
  let cancel: (() => void) | undefined;
  function submit(input: MarkdownRenderRequest): void {
    let finished = false;
    const stop = requestMarkdown(input, parts => {
      finished = true;
      cancel = undefined;
      if (!latest) return;
      if (latest === input || latest[0].startsWith(input[0])) {
        publish({ input, html: parts === null ? renderAgentMarkdown(...input) : parts.map(partHtml).join("") });
      }
      if (latest !== input) submit(latest);
    });
    if (!finished) cancel = stop;
  }
  function clear(): void {
    latest = null;
    cancel?.();
    cancel = undefined;
  }
  return {
    clear,
    update(input: MarkdownRenderRequest | null) {
      if (!input) return clear();
      latest = input;
      if (!cancel) submit(input);
    },
  };
}

export function useStreamingFrame(input: MarkdownRenderRequest | null): Frame | null | undefined {
  const streaming = input !== null;
  useEffect(() => {
    if (streaming) void prepareMarkdownWorker();
  }, [streaming]);
  const [frame, setFrame] = useState<Frame | null>(null);
  const [renderer] = useState(() => createStreamingRenderer(setFrame));
  const background = input !== null && input[0].length >= 3_000 && typeof Worker !== "undefined";
  useEffect(() => renderer.update(background ? input : null), [background, renderer, input]);
  useEffect(() => renderer.clear, [renderer]);
  // undefined means render synchronously. null keeps the last mounted DOM
  // while waiting for a first compatible result (including after a reset).
  if (!background) return undefined;
  return frame && input[0].startsWith(frame.input[0]) ? frame : null;
}
