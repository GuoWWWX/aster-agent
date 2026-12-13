import { renderAgentMarkdownParts, type MarkdownRenderRequest } from "./markdown-renderer.js";
import type { MarkdownPart } from "./markdown-blocks.js";

export type MarkdownJob = { id: number; input: MarkdownRenderRequest };
export type MarkdownResult = { id: number; parts: MarkdownPart[] | null };

// No editor state, DOM nodes or application client cross the worker boundary.
self.onmessage = ({ data }: MessageEvent<MarkdownJob>) => {
  const { id, input } = data;
  try {
    self.postMessage({ id, parts: Array.from(renderAgentMarkdownParts(...input)) } satisfies MarkdownResult);
  } catch {
    self.postMessage({ id, parts: null } satisfies MarkdownResult);
  }
};
