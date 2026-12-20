import { escapeHtml } from "@agent/markdown";
import hljs from "highlight.js/lib/common";
import powershell from "highlight.js/lib/languages/powershell";
import { highlightTree, tagHighlighter, tags } from "@lezer/highlight";
import { jsxCodeParser, parseJsxCode } from "./jsx-code-parser.js";
import { mermaidLanguage } from "../editor/cm/mermaid-language.js";

const jsxHighlighter = tagHighlighter([
  { tag: tags.keyword, class: "hljs-keyword" },
  { tag: tags.comment, class: "hljs-comment" },
  { tag: [tags.tagName, tags.angleBracket], class: "hljs-name" },
  { tag: tags.attributeName, class: "hljs-attr" },
  { tag: tags.propertyName, class: "hljs-property" },
  { tag: [tags.string, tags.attributeValue], class: "hljs-string" },
  { tag: tags.number, class: "hljs-number" },
  { tag: [tags.literal, tags.atom], class: "hljs-literal" },
  { tag: [tags.typeName, tags.className], class: "hljs-type" },
  { tag: [tags.definition(tags.variableName), tags.function(tags.variableName)], class: "hljs-title" },
  { tag: tags.variableName, class: "hljs-variable" },
]);

const mermaidHighlighter = tagHighlighter([
  { tag: tags.keyword, class: "hljs-keyword" }, { tag: tags.string, class: "hljs-string" },
  { tag: tags.comment, class: "hljs-comment" }, { tag: tags.operator, class: "hljs-operator" },
  { tag: tags.number, class: "hljs-number" }, { tag: tags.typeName, class: "hljs-type" },
]);

hljs.registerLanguage("powershell", powershell);
hljs.registerAliases(["ps", "ps1", "pwsh"], { languageName: "powershell" });

// Bound synchronous work while streaming. Settled large blocks use a virtual
// editor; exceeding that editor's DOM threshold must not erase existing color.
const MAX_SYNCHRONOUS_HIGHLIGHT_CHARS = 64_000;

const languageAliases: Record<string, string> = {
  "c#": "csharp",
  "c++": "cpp",
  cjs: "javascript",
  htm: "xml",
  html: "xml",
  md: "markdown",
  mjs: "javascript",
  plaintext: "",
  shell: "bash",
  sh: "bash",
  text: "",
  txt: "",
  vue: "xml",
  yml: "yaml",
  zsh: "bash",
};

export function highlightCode(source: string, language: string, streaming = false): string {
  const normalizedLanguage = languageAliases[language.toLowerCase()] ?? language.toLowerCase();
  const jsx = jsxCodeParser(language);
  const mermaid = normalizedLanguage === "mermaid";
  if (!jsx && !mermaid && (!normalizedLanguage || !hljs.getLanguage(normalizedLanguage))) {
    return escapeHtml(source);
  }

  try {
    const prefix = source.slice(0, MAX_SYNCHRONOUS_HIGHLIGHT_CHARS).replace(/[\uD800-\uDBFF]$/u, "");
    if (jsx || mermaid) {
      const tree = jsx ? parseJsxCode(jsx, prefix, streaming) : mermaidLanguage.parser.parse(prefix);
      let output = "", offset = 0;
      highlightTree(tree, jsx ? jsxHighlighter : mermaidHighlighter, (from, to, classes) => {
        output += escapeHtml(prefix.slice(offset, from)) + `<span class="${classes}">${escapeHtml(prefix.slice(from, to))}</span>`;
        offset = to;
      });
      return output + escapeHtml(source.slice(offset));
    }
    return hljs.highlight(prefix, { ignoreIllegals: true, language: normalizedLanguage }).value
      + escapeHtml(source.slice(prefix.length));
  } catch {
    return escapeHtml(source);
  }
}

export function isLargeCodeSource(source: string): boolean {
  if (source.length > 20_000) return true;
  let lineLength = 0;
  let lines = 1;
  for (let index = 0; index < source.length; index += 1) {
    if (source.charCodeAt(index) === 10) {
      lines += 1;
      lineLength = 0;
      if (lines > 200) return true;
    } else if (++lineLength > 1_000) return true;
  }
  return false;
}

export function languageFromPath(path: string): string {
  const normalized = path.replaceAll("\\", "/");
  const name = normalized.slice(normalized.lastIndexOf("/") + 1);
  if (name.toLowerCase() === "dockerfile") return "dockerfile";
  const extensionIndex = name.lastIndexOf(".");
  return extensionIndex === -1 ? "text" : name.slice(extensionIndex + 1);
}
