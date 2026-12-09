import MarkdownIt from "markdown-it";
import type { EditorState, Text } from "@codemirror/state";
import type { SyntaxNode } from "@lezer/common";

type ReferenceEnvironment = { references?: Record<string, { href: string; title: string }> };

const parser = new MarkdownIt({ html: false });
// Selections and viewport updates reuse the same immutable document.
const references = new WeakMap<Text, ReferenceEnvironment>();

/** 提取 Lezer `Link` / `LinkReference` / `Autolink` / `URL` 节点的真实跳转目标。 */
export function markdownLinkTarget(state: EditorState, node: SyntaxNode): string | undefined {
  if (node.name === "URL") {
    const source = state.doc.sliceString(node.from, node.to);
    const match = parser.linkify.match(source)?.[0];
    return match?.schema === "mailto:" && match.index === 0 && match.lastIndex === source.length
      ? match.url
      : undefined;
  }
  const url = node.getChild("URL");
  let env: ReferenceEnvironment = {};
  if (url === null || node.name === "LinkReference") {
    const cached = references.get(state.doc);
    if (cached !== undefined) {
      env = cached;
    } else {
      parser.parse(state.doc.toString(), env);
      references.set(state.doc, env);
    }
  }
  if (node.name === "LinkReference") {
    const label = node.getChild("LinkLabel");
    if (label === null) return undefined;
    const key = parser.utils.normalizeReference(state.doc.sliceString(label.from + 1, label.to - 1));
    return env.references?.[key]?.href;
  }
  const inlineToken = parser.parseInline(state.doc.sliceString(node.from, node.to), env)[0]?.children?.[0];
  const target = inlineToken?.type === "link_open"
    ? inlineToken.attrGet("href")
    : inlineToken?.type === "image"
      ? inlineToken.attrGet("src")
      : undefined;
  return typeof target === "string" ? target : undefined;
}
