import { highlightCode } from "./code-highlighter.js";
import { renderAgentMarkdownParts, type MarkdownRenderRequest } from "./markdown-renderer.js";
import type { MarkdownPart } from "./markdown-blocks.js";

export type MarkdownJob = { id: number; input: MarkdownRenderRequest };
export type RenderInput = MarkdownRenderRequest | { language: string; lines: string[] };
export type MarkdownResult = { id: number; parts: MarkdownPart[] | null };

// No editor state, DOM nodes or application client cross the worker boundary.
self.onmessage = ({ data }: MessageEvent<{ id: number; input: RenderInput }>) => {
  const { id, input } = data;
  try {
    const parts = "lines" in input
      ? input.lines.map(line => highlightCode(line || " ", input.language))
      : Array.from(renderAgentMarkdownParts(...input));
    self.postMessage({ id, parts } satisfies MarkdownResult);
  } catch {
    self.postMessage({ id, parts: null } satisfies MarkdownResult);
  }
};
