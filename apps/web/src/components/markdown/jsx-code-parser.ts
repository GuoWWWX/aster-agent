import { jsxLanguage, tsxLanguage } from "@codemirror/lang-javascript";
import { cssLanguage } from "@codemirror/lang-css";
import { parseMixed, TreeFragment, type Parser, type Tree } from "@lezer/common";

const styleTemplates = parseMixed((node, input) => {
  if (node.name !== "TemplateString") return null;
  const expr = node.node.parent;
  if (expr?.name !== "JSXEscape") return null;
  const tag = expr.parent?.getChild("JSXOpenTag")?.getChild("JSXBuiltin");
  if (!tag || input.read(tag.from, tag.to) !== "style") return null;

  // Only CSS belongs to the overlay. Keep the backticks and interpolated JS
  // in the host tree, including when the last token is still arriving.
  const overlay: { from: number; to: number }[] = [];
  let from = node.from + 1;
  const end = node.to - (input.read(node.to - 1, node.to) === "`" ? 1 : 0);
  for (const child of node.node.getChildren("Interpolation")) {
    if (from < child.from) overlay.push({ from, to: child.from });
    from = child.to;
  }
  if (from < end) overlay.push({ from, to: end });
  return overlay.length ? { parser: cssLanguage.parser, overlay } : null;
});

const jsx = jsxLanguage.parser.configure({ wrap: styleTemplates });
const tsx = tsxLanguage.parser.configure({ wrap: styleTemplates });

export function jsxCodeParser(language: string) {
  switch (language.toLowerCase()) {
    case "jsx": return jsx;
    case "tsx":
    case "react": return tsx;
    default: return null;
  }
}

// Keep at most one bounded prefix per renderer or worker. Reuse only an
// append to the same grammar, leaving the unfinished right edge open.
let previous: { parser: Parser; source: string; tree: Tree } | null = null;

export function parseJsxCode(parser: Parser, source: string, streaming: boolean): Tree {
  if (!streaming) return parser.parse(source);
  const last = previous?.parser === parser && source.startsWith(previous.source) ? previous : null;
  if (last?.source === source) return last.tree;
  const tree = parser.parse(source, last ? TreeFragment.addTree(last.tree, [], true) : []);
  previous = { parser, source, tree };
  return tree;
}
