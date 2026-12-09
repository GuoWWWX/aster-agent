import katex from "katex";
import MarkdownIt from "markdown-it";
import type { MarkdownIt as MarkdownItInstance, Token } from "markdown-it";
import { mermaidDiagramType } from "./mermaid-theme-settings.js";

function createMarkdown(html: boolean): MarkdownItInstance {
  const parser = new MarkdownIt({ html, breaks: true });
  // Mermaid 自身只支持 $$...$$；在此顺带把 Markdown 的 $...$ 转成统一数学 token，同时保护代码段与转义符。
  parser.inline.ruler.before("escape", "mermaid_math", (state, silent) => {
    if (state.src[state.pos] !== "$") return false;
    const delimiter = state.src[state.pos + 1] === "$" ? "$$" : "$";
    const start = state.pos + delimiter.length;
    let end = start;
    while ((end = state.src.indexOf(delimiter, end)) !== -1) {
      let slashes = 0;
      for (let i = end - 1; i >= start && state.src[i] === "\\"; i -= 1) slashes += 1;
      if (slashes % 2 === 0) break;
      end += delimiter.length;
    }
    const startChar = state.src[start] ?? "";
    const endChar = state.src[end - 1] ?? "";
    if (end < 0 || end === start || /\s/.test(startChar) || /\s/.test(endChar)) return false;
    if (!silent) {
      const token = state.push("mermaid_math", "", 0);
      token.content = state.src.slice(start, end);
    }
    state.pos = end + delimiter.length;
    return true;
  });

  parser.renderer.rules.mermaid_math = (tokens, index, _options, env: unknown) => {
    const content = tokens[index]?.content ?? "";
    const useMathML = typeof env === "object" && env !== null && "mathML" in env && Boolean((env as { mathML?: unknown }).mathML);
    return useMathML
      ? katex.renderToString(content, { output: "mathml", displayMode: false, throwOnError: false })
      : `$$${content}$$`;
  };
  return parser;
}

const markdown = createMarkdown(true);
const svgMarkdown = createMarkdown(false).disable(["link", "image"]);

const richTokenTypes = new Set([
  "strong_open",
  "em_open",
  "s_open",
  "code_inline",
  "bullet_list_open",
  "ordered_list_open",
  "mermaid_math",
]);

function hasRichTokens(tokens: Token[]): boolean {
  return tokens.some((token) => richTokenTypes.has(token.type) || (token.children !== null && hasRichTokens(token.children)));
}

function parseLabelMarkdown(parser: MarkdownItInstance, text: string, env: Record<string, unknown> = {}): Token[] {
  const tokens = parser.parse(text, env);
  if (
    tokens[0]?.type === "ordered_list_open"
    && tokens.filter((token: Token) => token.type === "list_item_open").length === 1
  ) {
    return parser.parse(text.replace(/^(\s*\d+)([.)])(?=[ \t])/, "$1\\$2"), env);
  }
  return tokens;
}

function explicitSvgLabels(source: string): boolean {
  const frontmatter = source.match(/^\s*---\r?\n[\s\S]*?\r?\n---(?:\r?\n|$)/)?.[0] ?? "";
  const directives = [...source.matchAll(/^[ \t]*%%\{[\s\S]*?\}%%/gm)].map((match) => match[0]).join("\n");
  return /["']?htmlLabels["']?\s*:\s*false\b/i.test(frontmatter + directives);
}

function wrapSequenceNotes(source: string, noteWidths: readonly number[] = []): string {
  let limit = 40;
  let noteIndex = 0;
  type Piece = { text: string; marks: string[]; atomic?: boolean };
  const graphemes = (value: string): string[] =>
    value.match(/(?:\\.|#(?:\d+|x[\da-f]+);|&[\w#]+;|\p{Regional_Indicator}{2}|\P{Mark}\p{Mark}*(?:\u200d\P{Mark}\p{Mark}*)*)/giu) ?? [];
  const textWidth = (value: string): number => graphemes(value).reduce((sum, part) => {
    const code = part.codePointAt(0) ?? 0;
    return sum + (code >= 0x2e80 || /\p{Extended_Pictographic}/u.test(part) ? 2 : 1);
  }, 0);

  const wrapLine = (line: string): string => {
    const tokens = svgMarkdown.parseInline(line, {})[0]?.children ?? [];
    const rich = hasRichTokens(tokens);
    if (textWidth(line) <= limit) return line;
    const pieces: Piece[] = [];
    if (!rich) {
      for (const text of graphemes(line)) pieces.push({ text, marks: [] });
    } else {
      const marks: string[] = [];
      for (const token of tokens) {
        if (token.type === "strong_open" || token.type === "em_open" || token.type === "s_open") {
          marks.push(token.markup);
        } else if (token.type === "strong_close" || token.type === "em_close" || token.type === "s_close") {
          marks.pop();
        } else if (token.type === "text") {
          for (const text of graphemes(token.content)) pieces.push({ text, marks: [...marks] });
        } else if (token.type === "code_inline") {
          for (const text of graphemes(token.content)) pieces.push({ text, marks: [...marks, token.markup] });
        } else if (token.type === "mermaid_math") {
          pieces.push({ text: `$${token.content}$`, marks: [...marks], atomic: true });
        } else {
          return line;
        }
      }
    }
    const lines: Piece[][] = [];
    let pending: Piece[] = [];
    let size = 0;
    for (const piece of pieces) {
      const next = textWidth(piece.text);
      if (pending.length > 0 && size + next > limit) {
        let wordBreak = pending.length - 1;
        while (wordBreak >= 0) {
          const item = pending[wordBreak];
          if (item === undefined || /\s/.test(item.text)) break;
          wordBreak -= 1;
        }
        const split = wordBreak >= 0 && wordBreak >= pending.length / 2 ? wordBreak + 1 : pending.length;
        lines.push(pending.slice(0, split));
        pending = pending.slice(split);
        size = pending.reduce((total, item) => total + textWidth(item.text), 0);
      }
      pending.push(piece);
      size += next;
    }
    if (pending.length > 0) lines.push(pending);
    if (lines.length <= 1) return line;

    return lines.map((items) => {
      const styled = items.some((item) => item.marks.length > 0 || item.atomic === true);
      let result = "";
      let active: string[] = [];
      for (const item of items) {
        if (active.join("\0") !== item.marks.join("\0")) {
          result += [...active].reverse().join("");
          active = item.marks;
          result += active.join("");
        }
        const inCode = active.some((mark) => mark.startsWith("`"));
        result += styled && !inCode && item.atomic !== true ? item.text.replace(/[\\`*_~$]/g, "\\$&") : item.text;
      }
      return result + [...active].reverse().join("");
    }).join("<br/>");
  };

  return source.replace(
    /^([ \t]*note\s+(?:over|left\s+of|right\s+of)\s+[^:\r\n]+:\s*)([^\r\n]*)/gim,
    (whole, prefix: string, label: string) => {
      const available = noteWidths[noteIndex];
      noteIndex += 1;
      limit = /\bover\s+[^:]+,/i.test(prefix) && available !== undefined && Number.isFinite(available)
        ? Math.max(40, Math.floor((available - 24) / 7))
        : 40;
      if (/^(?:no)?wrap\s*:/i.test(label)) return whole;
      const wrapped = label.split(/(<br\s*\/?>)/gi).map((part) => (/^<br/i.test(part) ? part : wrapLine(part))).join("");
      return prefix + wrapped;
    },
  );
}

/** 对带引号标签、Architecture 节点及 Sequence Notes 中的 Markdown 富文本做预处理。 */
export function prepareMermaidMarkdown(
  source: string,
  noteWidths?: readonly number[],
): { source: string; hasRichLabels: boolean; replacements?: Record<string, string> } {
  const type = mermaidDiagramType(source);
  if (type === "sequence") return { source: wrapSequenceNotes(source, noteWidths), hasRichLabels: false };
  if (type === "architecture" && !explicitSvgLabels(source)) {
    const replacements: Record<string, string> = {};
    let sequence = 0;
    const prepared = source.replace(
      /^(\s*(?:service|group)\s+[\w.-]+\s*\([^\r\n)]*\)\s*\[)("?)([^"\]\r\n]*)(\2\])/gm,
      (whole, prefix: string, quote: string, label: string, suffix: string) => {
        const tokens = parseLabelMarkdown(markdown, label.replace(/<br\s*\/?>/gi, "\n"));
        if (!hasRichTokens(tokens)) return whole;
        let marker: string;
        do {
          marker = `MKMD${sequence}X`;
          sequence += 1;
        } while (source.includes(marker));
        replacements[marker] = label;
        return prefix + quote + marker + suffix;
      },
    );
    return Object.keys(replacements).length > 0
      ? { source: prepared, hasRichLabels: true, replacements }
      : { source, hasRichLabels: false };
  }
  if (!["flowchart", "mindmap", "state", "class", "er", "requirement", "block", "kanban"].includes(type)) {
    return { source, hasRichLabels: false };
  }

  const frontmatter = source.match(/^\s*---\r?\n[\s\S]*?\r?\n---(?:\r?\n|$)/)?.[0] ?? "";
  const directives = [...source.matchAll(/^[ \t]*%%\{[\s\S]*?\}%%/gm)]
    .filter((match): match is RegExpExecArray & { index: number } => match.index !== undefined)
    .map((match) => ({ start: match.index, end: match.index + match[0].length }));
  if (explicitSvgLabels(source)) {
    return { source, hasRichLabels: false };
  }

  let result = frontmatter;
  let position = frontmatter.length;
  let hasRichLabels = false;
  while (position < source.length) {
    const quote = source.indexOf('"', position);
    if (quote < 0) break;
    const directive = directives.find((range) => quote >= range.start && quote < range.end);
    if (directive !== undefined) {
      result += source.slice(position, directive.end);
      position = directive.end;
      continue;
    }
    const lineStart = source.lastIndexOf("\n", quote - 1) + 1;
    const before = source.slice(lineStart, quote);
    if (source.slice(Math.max(position, lineStart), quote).includes("%%")) {
      const lineEnd = source.indexOf("\n", quote);
      if (lineEnd < 0) break;
      result += source.slice(position, lineEnd + 1);
      position = lineEnd + 1;
      continue;
    }
    let end = quote + 1;
    for (; end < source.length; end += 1) {
      if (source[end] === "\\") {
        end += 1;
        continue;
      }
      if (source[end] === '"') break;
    }
    if (end >= source.length) break;

    const labelContext = (
      /[[({|]\s*$/.test(before) || /\bsubgraph\s*$/.test(before)
      || /(?:--|==|-\.)\s*$/.test(before) || /\blabel\s*:\s*$/.test(before)
      || (type === "state" && /\bstate\s*$/.test(before))
      || (["state", "class", "er", "requirement"].includes(type) && /:\s*$/.test(before))
    );
    const raw = source.slice(quote + 1, end);
    const nativeMarkdown = raw.startsWith("`") && raw.endsWith("`");
    const text = (nativeMarkdown ? raw.slice(1, -1) : raw).replace(
      /(`+)(?!`)([\s\S]*?)\1(?!`)|(?<!\\)(\${1,2})(?!\$|\s)((?:\\[^\r\n]|[^$\\\r\n])+?)\3(?!\$)|(\\+)n|<[bB][rR]\s*\/?>/g,
      (match, ticks: string | undefined, _code: string | undefined, math: string | undefined, _formula: string | undefined, slashes: string | undefined) => {
        if (ticks !== undefined || math !== undefined) return match;
        if (slashes !== undefined) return slashes.length % 2 === 1 ? `${slashes.slice(0, -1)}\n` : match;
        return "\n";
      },
    );
    const tokens = labelContext ? parseLabelMarkdown(markdown, text) : [];
    if (labelContext && (nativeMarkdown || hasRichTokens(tokens))) {
      const html = markdown.renderer.render(tokens, markdown.options, {})
        .trim().replace(/\n/g, "").replace(/"/g, "#quot;");
      result += `${source.slice(position, quote + 1)}<div>${html}</div>"`;
      hasRichLabels = true;
    } else {
      result += source.slice(position, end + 1);
    }
    position = end + 1;
  }
  return { source: result + source.slice(position), hasRichLabels };
}

/** 对 Mermaid 渲染出的 SVG 标签和残余 Markdown/公式做二次增强。 */
export function formatMermaidSvgMarkdown(
  root: SVGSVGElement,
  source: string,
  replacements: Record<string, string> = {},
): boolean {
  if (explicitSvgLabels(source)) return false;
  let changed = false;
  const svgNamespace = "http://www.w3.org/2000/svg";
  const htmlNamespace = "http://www.w3.org/1999/xhtml";
  const env = { mathML: true };

  const preserveSvgFormatting = (element: Element): string => {
    let value = Array.from(element.childNodes).map((child) => (
      child.nodeType === Node.TEXT_NODE
        ? child.textContent ?? ""
        : child instanceof Element
          ? preserveSvgFormatting(child)
          : ""
    )).join("");
    if (element.tagName.toLowerCase() === "tspan") {
      const leading = value.match(/^\s*/)?.[0] ?? "";
      const trailing = value.match(/\s*$/)?.[0] ?? "";
      let body = value.trim();
      if (body && /^(bold|[6-9]00)$/i.test(element.getAttribute("font-weight") ?? "")) body = `**${body}**`;
      if (body && /^(italic|oblique)$/i.test(element.getAttribute("font-style") ?? "")) body = `*${body}*`;
      value = leading + body + trailing;
    }
    return value;
  };

  for (const text of Array.from(root.querySelectorAll<SVGTextElement>("text"))) {
    if (text.closest("defs, marker, clipPath, mask") !== null) continue;
    if (text.closest("switch")?.querySelector("foreignObject") !== null) continue;
    const rows = Array.from(text.querySelectorAll(":scope > tspan.row"));
    const spans = Array.from(text.querySelectorAll(":scope > tspan"));
    let content = rows.length > 0
      ? rows.map(preserveSvgFormatting).join("\n")
      : spans.length > 0
        ? spans.map(preserveSvgFormatting).join(" ")
        : text.textContent ?? "";
    for (const [marker, original] of Object.entries(replacements)) {
      content = content.split(marker).join(original);
    }
    content = content.replace(/<br\s*\/?>/gi, "\n");
    const explicitListLines = source.split(/<br\s*\/?>/i).slice(1);
    const isExplicitListLine = explicitListLines.some((line) => line.trimStart().startsWith(content.trim()));
    const tokens = isExplicitListLine ? svgMarkdown.parse(content, env) : parseLabelMarkdown(svgMarkdown, content, env);
    if (!hasRichTokens(tokens)) continue;
    if (
      !content.includes("\n")
      && !isExplicitListLine
      && tokens.some((token: Token) => token.type === "ordered_list_open" || token.type === "bullet_list_open")
    ) {
      continue;
    }

    let bounds: DOMRect;
    try {
      if (typeof text.getBBox !== "function") continue;
      bounds = text.getBBox();
    } catch {
      continue;
    }
    if (bounds.width <= 0 || bounds.height <= 0 || text.parentNode === null) continue;
    const style = getComputedStyle(text);
    const foreign = document.createElementNS(svgNamespace, "foreignObject");
    const contentElement = document.createElementNS(htmlNamespace, "div");
    contentElement.setAttribute("xmlns", htmlNamespace);
    contentElement.setAttribute("data-mk-markdown-label", "");
    contentElement.setAttribute(
      "style",
      `display:inline-block;width:max-content;max-width:500px;line-height:1.25;white-space:normal;font:${style.fontStyle} ${style.fontWeight} ${style.fontSize} ${style.fontFamily};color:${style.fill !== "none" ? style.fill : style.color};`,
    );
    contentElement.innerHTML = svgMarkdown.renderer.render(tokens, svgMarkdown.options, env);
    foreign.append(contentElement);
    foreign.setAttribute("x", String(bounds.x));
    foreign.setAttribute("y", String(bounds.y));
    foreign.setAttribute("width", "600");
    foreign.setAttribute("height", "600");
    for (const attribute of ["transform", "clip-path"]) {
      const value = text.getAttribute(attribute);
      if (value) foreign.setAttribute(attribute, value);
    }
    text.parentNode.insertBefore(foreign, text);
    const width = Math.max(1, contentElement.scrollWidth);
    const height = Math.max(1, contentElement.scrollHeight);
    const anchor = text.getAttribute("text-anchor") || style.textAnchor;
    let x = anchor === "middle"
      ? bounds.x + (bounds.width - width) / 2
      : anchor === "end"
        ? bounds.x + bounds.width - width
        : bounds.x;
    if (mermaidDiagramType(source) === "gantt" && text.id.endsWith("-text")) {
      const task = Array.from(root.querySelectorAll<SVGRectElement>("rect.task"))
        .find((rect) => rect.id === text.id.slice(0, -5));
      if (task !== undefined && width + 8 <= Number(task.getAttribute("width"))) {
        x = Number(task.getAttribute("x")) + (Number(task.getAttribute("width")) - width) / 2;
      }
    }
    foreign.setAttribute("x", String(x));
    const topAligned = ["pie", "xychart", "quadrantChart", "architecture"].includes(root.getAttribute("aria-roledescription") ?? "")
      && contentElement.querySelector("ul,ol") !== null;
    foreign.setAttribute("y", String(topAligned ? bounds.y : bounds.y + (bounds.height - height) / 2));
    foreign.setAttribute("width", String(width));
    foreign.setAttribute("height", String(height));
    foreign.setAttribute("data-mk-rich-processed", "");
    text.remove();
    changed = true;
  }

  for (const foreign of Array.from(root.querySelectorAll<SVGForeignObjectElement>("foreignObject"))) {
    if (foreign.querySelector("[data-mk-markdown-label]") !== null) continue;
    const walker = document.createTreeWalker(foreign, NodeFilter.SHOW_TEXT);
    const nodes: Text[] = [];
    while (walker.nextNode()) nodes.push(walker.currentNode as Text);
    const leftover = nodes.some((node) => {
      const parent = node.parentElement;
      return parent !== null
        && parent.closest("code, math, annotation, script, style") === null
        && (
          /`[^`]+`|\${1,2}[^$]+\${1,2}/.test(node.data)
          || ((foreign.querySelector("br") !== null || /\n/.test(foreign.textContent ?? "")) && /^\s*(?:[-+*]\s+|\d+[.)]\s+)/.test(node.data))
        );
    });
    if (leftover) {
      const label = foreign.querySelector(".nodeLabel, .edgeLabel, .label") ?? foreign.firstElementChild;
      if (label === null) continue;
      const asMarkdown = (element: Element): string => Array.from(element.childNodes).map((child) => {
        if (child.nodeType === Node.TEXT_NODE) return child.textContent ?? "";
        if (!(child instanceof Element)) return "";
        const tag = child.tagName.toLowerCase();
        if (tag === "br") return "\n";
        if (tag === "math") return `$$${child.querySelector("annotation")?.textContent ?? child.textContent ?? ""}$$`;
        const text = asMarkdown(child);
        if (tag === "strong" || tag === "b") return `**${text}**`;
        if (tag === "em" || tag === "i") return `*${text}*`;
        if (tag === "code") return `\`${text}\``;
        if (tag === "p" || tag === "div") return `${text}\n`;
        return text;
      }).join("");
      const tokens = parseLabelMarkdown(svgMarkdown, asMarkdown(label).replace(/<br\s*\/?>/gi, "\n"), env);
      if (!hasRichTokens(tokens)) continue;
      label.innerHTML = svgMarkdown.renderer.render(tokens, svgMarkdown.options, env);
      label.setAttribute("data-mk-markdown-label", "");
      const content = foreign.firstElementChild;
      if (content !== null) {
        const width = Math.max(Number(foreign.getAttribute("width")) || 0, content.scrollWidth);
        const height = Math.max(Number(foreign.getAttribute("height")) || 0, content.scrollHeight);
        foreign.setAttribute("width", String(width));
        foreign.setAttribute("height", String(height));
      }
      foreign.setAttribute("data-mk-rich-processed", "");
      changed = true;
    }
  }

  if (changed && root.getAttribute("aria-roledescription") === "pie") {
    let previousBottom = -Infinity;
    for (const legend of root.querySelectorAll<SVGGElement>("g.legend")) {
      const matrix = legend.transform?.baseVal?.consolidate()?.matrix;
      if (matrix === undefined || typeof legend.getBBox !== "function") continue;
      try {
        const box = legend.getBBox();
        const shift = Math.max(0, previousBottom + 4 - (matrix.f + box.y));
        if (shift > 0) {
          matrix.f += shift;
          legend.setAttribute("transform", `matrix(${matrix.a},${matrix.b},${matrix.c},${matrix.d},${matrix.e},${matrix.f})`);
        }
        previousBottom = matrix.f + box.y + box.height;
      } catch {
        // Ignore unmeasurable SVG legend nodes.
      }
    }
  }

  if (changed && root.getAttribute("aria-roledescription") === "treemap") {
    for (const group of root.querySelectorAll<SVGGElement>("g.treemapLeafGroup")) {
      const label = group.querySelector<SVGForeignObjectElement>("foreignObject[data-mk-rich-processed]");
      const value = group.querySelector<SVGTextElement>("text.treemapValue");
      if (label === null || value === null) continue;
      const bottom = Number(label.getAttribute("y")) + Number(label.getAttribute("height"));
      const y = Number(value.getAttribute("y"));
      if (y < bottom + 4) value.setAttribute("y", String(bottom + 4));
    }
  }

  if (changed && typeof DOMPoint === "function" && typeof root.getCTM === "function") {
    try {
      const view = root.viewBox?.baseVal;
      const rootMatrix = root.getCTM();
      if (view !== undefined && view.width > 0 && rootMatrix !== null) {
        let left = view.x;
        let top = view.y;
        let right = view.x + view.width;
        let bottom = view.y + view.height;
        for (const foreign of root.querySelectorAll<SVGForeignObjectElement>("foreignObject[data-mk-rich-processed]")) {
          if (typeof foreign.getCTM !== "function" || typeof foreign.getBBox !== "function") continue;
          const foreignMatrix = foreign.getCTM();
          if (foreignMatrix === null) continue;
          const matrix = rootMatrix.inverse().multiply(foreignMatrix);
          const box = foreign.getBBox();
          const corners = [
            new DOMPoint(box.x, box.y),
            new DOMPoint(box.x + box.width, box.y),
            new DOMPoint(box.x, box.y + box.height),
            new DOMPoint(box.x + box.width, box.y + box.height),
          ].map((point) => point.matrixTransform(matrix));
          left = Math.min(left, ...corners.map((point) => point.x - 8));
          top = Math.min(top, ...corners.map((point) => point.y - 8));
          right = Math.max(right, ...corners.map((point) => point.x + 8));
          bottom = Math.max(bottom, ...corners.map((point) => point.y + 8));
        }
        root.setAttribute("viewBox", `${left} ${top} ${right - left} ${bottom - top}`);
      }
    } catch {
      // Some diagram types or headless DOM environments omit SVG geometry APIs.
    }
  }
  return changed;
}

/** 为定高行图表保留足够的行高空间，防止多行标签被裁切。 */
export function mermaidMarkdownLayout(source: string): {
  ganttBarHeight?: number;
  packetRowHeight?: number;
  journeyTaskHeight?: number;
} {
  const type = mermaidDiagramType(source);
  if (type !== "gantt" && type !== "packet" && type !== "journey") return {};
  const segments = [...source.split(/\r?\n/), ...(source.match(/"[^"\r]*"/g) ?? [])];
  const lines = segments.reduce((max, segment) => {
    if (!/[*_`$]/.test(segment) && !/<br\s*\/?>\s*(?:[-+]\s+|\d+[.)]\s+)/i.test(segment)) return max;
    return Math.max(max, 1 + (segment.match(/<br\s*\/?>|\n/gi)?.length ?? 0));
  }, 1);
  if (lines <= 1) return {};
  if (type === "gantt") return { ganttBarHeight: Math.max(20, lines * 15 + 10) };
  if (type === "packet") return { packetRowHeight: Math.max(32, lines * 16 + 10) };
  return { journeyTaskHeight: Math.max(50, lines * 20 + 12) };
}
