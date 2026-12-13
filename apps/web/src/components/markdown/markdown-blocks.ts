import type { MarkdownIt, Token } from "markdown-it";

export type MarkdownPart = string | {
  target: "ol" | "ul" | "tbody";
  open: string;
  groups: string[];
  close: string;
};

export function partHtml(part: MarkdownPart): string {
  return typeof part === "string" ? part : part.open + part.groups.join("") + part.close;
}

export const GROUP_SIZE = 8;

// Use token boundaries, not HTML text. An item can contain nested lists, code
// and tables. Keep the outer list or table (including its header) in the DOM.
function groupRows(
  tokens: Token[], start: number, end: number, render: (from: number, to: number) => string,
): Exclude<MarkdownPart, string> | null {
  const tag = tokens[start]?.tag;
  if (tag !== "ol" && tag !== "ul" && tag !== "table") return null;
  const table = tag === "table";
  const rows: number[] = [];
  let inBody = !table;
  for (let i = start + 1; i < end; i++) {
    const token = tokens[i]!;
    if (table && token.type === "tbody_open" && token.level === 1) inBody = true;
    if (inBody && token.level === (table ? 2 : 1)
      && token.type === (table ? "tr_open" : "list_item_open")) rows.push(i);
  }
  if (rows.length <= GROUP_SIZE) return null;
  const close = end - (table ? 2 : 1);
  const groups: string[] = [];
  for (let i = 0; i < rows.length; i += GROUP_SIZE) {
    groups.push(render(rows[i]!, rows[i + GROUP_SIZE] ?? close));
  }
  return { target: table ? "tbody" : tag, open: render(start, rows[0]!), groups, close: render(close, end) };
}

// Parse once to resolve references across blocks. Yield only complete elements.
export function* renderMarkdownBlocks(
  renderer: MarkdownIt,
  markdown: string,
  environment: Record<string, unknown>,
): Generator<MarkdownPart> {
  const tokens = renderer.parse(markdown, environment);
  const render = (from: number, to: number) =>
    renderer.renderer.render(tokens.slice(from, to), renderer.options, environment);
  let start = 0;
  let blockStart = 0;
  let blocks = 0;
  for (const [index, token] of tokens.entries()) {
    if (token.level !== 0) continue;
    if (token.nesting === 1) {
      blockStart = index;
      continue;
    }
    const group = token.nesting === -1 ? groupRows(tokens, blockStart, index + 1, render) : null;
    if (group) {
      if (start < blockStart) yield render(start, blockStart);
      yield group;
    } else {
      if (++blocks < GROUP_SIZE) continue;
      yield render(start, index + 1);
    }
    start = index + 1;
    blocks = 0;
  }
  if (start < tokens.length) yield render(start, tokens.length);
}

export function shouldDeferMarkdown(content: string): boolean {
  if (content.length < 400) return false;
  // A single code block already has a virtual editor. It must mount in the
  // same commit to transfer the streaming viewport and selection.
  const fence = /^\s*(`{3,}|~{3,})/u.exec(content);
  if (fence?.[1]) {
    const end = content.indexOf(fence[1], fence[0].length);
    if (end < 0 || !content.slice(end + fence[1].length).trim()) return false;
  }
  return content.length >= 3_000 || content.split("](", 17).length > 16;
}
