import type { IconThemeId } from "@agent/protocol";
import { documentLinkFragment, markdownImageSizePlugin, markdownMathPlugin, parseLineRangeFragment } from "@agent/markdown";
import { relaxedStrongPlugin } from "@agent/markdown";
import { relaxedEmphasisPlugin } from "@agent/markdown";
import { separateMarkdownCallouts } from "@agent/markdown";
import { parseHorizontalRuleText } from "@agent/markdown";
import { normalizeAdjacentBoldTableCaptions } from "@agent/markdown";
import { extractExplicitImageCaptions } from "@agent/markdown";
import { mermaidFenceCaption } from "@agent/markdown";
import { isMermaidLanguage } from "../../lib/mermaid-theme-settings.js";
import { isPageEmbed, markdownArtifactPlugin } from "./markdown-artifacts.js";
import {
  markdownCalloutPlugin,
  markdownCaptionPlugin,
  markdownTablePlugin,
  normalizeInlineCodeFenceOpenings,
  safeMarkdownHtmlPlugin,
} from "./markdown-rendering-plugins.js";
import MarkdownIt from "markdown-it";
import type { Token } from "markdown-it";
import { CodeXml, Copy, Folder, Maximize2 } from "lucide-react";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { fileTypeIconMarkup, isRecognizedFileTypePath } from "@/shared/ui/file-type-icon-data.js";
import { terminalTokens } from "@/shared/ui/terminal-tokens.js";
import { resolveCodeLanguagePresentation } from "./code-language-icon.js";
import { parseWorkflow } from "./workflow-model.js";
import { workspaceImagePath } from "./workspace-images.js";
import { parseExternalHttpUrl, renderExternalLinkOpen } from "./external-link.js";
import { highlightCode, isLargeCodeSource } from "./code-highlighter.js";
import { partHtml, renderMarkdownBlocks, shouldDeferMarkdown, type MarkdownPart } from "./markdown-blocks.js";
import {
  formatFileReferenceLineBadge,
  isLocalFileReferenceHref,
  joinProjectAbsolutePath,
  parseWorkspaceFileReference,
  type WorkspaceFileRevealTarget,
} from "./workspace-file-link.js";

const folderIcon = renderToStaticMarkup(createElement(Folder, { "aria-hidden": true, className: "agent-markdown__file-icon", size: 15 }));
export const copyIcon = renderToStaticMarkup(createElement(Copy, { "aria-hidden": true, size: 16 }));
const expandIcon = renderToStaticMarkup(createElement(Maximize2, { "aria-hidden": true, size: 16 }));
const sourceIcon = renderToStaticMarkup(createElement(CodeXml, { "aria-hidden": true, size: 16 }));

function readEnvIconTheme(environment: unknown): IconThemeId {
  return typeof environment === "object"
    && environment !== null
    && "iconThemeId" in environment
    && typeof environment.iconThemeId === "string"
    ? (environment.iconThemeId as IconThemeId)
    : "default";
}

const renderer = new MarkdownIt({
  breaks: true,
  html: false,
  linkify: true,
  typographer: false
}).use(safeMarkdownHtmlPlugin).use(markdownMathPlugin).use(markdownImageSizePlugin).use(relaxedStrongPlugin).use(relaxedEmphasisPlugin)
  .use(markdownCalloutPlugin).use(markdownTablePlugin).use(markdownCaptionPlugin).use(markdownArtifactPlugin);

const defaultValidateLink = renderer.validateLink.bind(renderer);
renderer.validateLink = (url) => {
  if (/^file:\/\//iu.test(url.trim())) return true;
  return defaultValidateLink(url);
};

renderer.block.ruler.before("hr", "agent_labeled_divider", (state, startLine, _endLine, silent) => {
  const lineStart = (state.bMarks[startLine] ?? 0) + (state.tShift[startLine] ?? 0);
  const lineEnd = state.eMarks[startLine] ?? lineStart;
  const label = parseHorizontalRuleText(state.src.slice(lineStart, lineEnd))?.text;
  if (label === undefined || label.length === 0) return false;
  if (silent) return true;

  const token = state.push("agent_labeled_divider", "", 0);
  token.block = true;
  token.content = label;
  token.map = [startLine, startLine + 1];
  state.line = startLine + 1;
  return true;
});

renderer.renderer.rules.agent_labeled_divider = (tokens, index) => {
  const label = renderer.utils.escapeHtml(tokens[index]?.content ?? "");
  return `<div class="agent-markdown__labeled-divider" role="separator" aria-label="${label}"><span>${label}</span></div>\n`;
};

renderer.core.ruler.after("inline", "agent_task_lists", (state) => {
  state.tokens.forEach((token, tokenIndex) => {
    if (token.type !== "inline" || token.children?.[0]?.type !== "text") {
      return;
    }

    const firstChild = token.children[0];
    const taskMarker = /^\[([ xX])\]\s+/.exec(firstChild.content);
    if (taskMarker === null) {
      return;
    }

    let listItemOpen;
    for (let index = tokenIndex - 1; index >= 0; index -= 1) {
      if (state.tokens[index]?.type === "list_item_close") {
        break;
      }
      if (state.tokens[index]?.type === "list_item_open") {
        listItemOpen = state.tokens[index];
        break;
      }
    }
    if (listItemOpen === undefined) {
      return;
    }

    const checked = taskMarker[1]?.toLowerCase() === "x";
    firstChild.content = firstChild.content.slice(taskMarker[0].length);
    listItemOpen.attrJoin("class", "agent-markdown__task-item");

    const checkbox = new state.Token("agent_task_checkbox", "", 0);
    checkbox.content = `<input class="agent-markdown__task-checkbox" type="checkbox" disabled${checked ? " checked" : ""} aria-label="${checked ? "已完成任务" : "未完成任务"}">`;
    token.children.unshift(checkbox);
  });
});

renderer.renderer.rules.agent_task_checkbox = (tokens, index) => tokens[index]?.content ?? "";

const defaultLinkOpen = renderer.renderer.rules.link_open;
renderer.core.ruler.after("inline", "message_references", state => {
  const environment: unknown = state.env;
  if (typeof environment !== "object" || environment === null || !("referenceLabels" in environment) || !Array.isArray(environment.referenceLabels)) return;
  const labels = environment.referenceLabels.filter((label): label is string => typeof label === "string" && label.length > 0);
  if (labels.length === 0) return;
  for (const block of state.tokens) {
    if (block.type !== "inline" || block.children === null) continue;
    let linked = false; let replacingLink = false;
    block.children = block.children.flatMap(token => {
      if (token.type === "link_open") {
        linked = true;
        const id = /^(?:task|message):\/\/([0-9a-f-]{36})$/iu.exec(String(token.attrGet("href") ?? ""))?.[1];
        const index = id === undefined ? -1 : labels.findIndex(label => label.toLowerCase() === id.toLowerCase());
        if (index >= 0) { replacingLink = true; const slot = new state.Token("message_reference", "span", 0); slot.content = String(index); return [slot]; }
      }
      if (token.type === "link_close") { linked = false; if (replacingLink) { replacingLink = false; return []; } }
      if (replacingLink) return [];
      if ((token.type !== "text" && token.type !== "code_inline") || linked) return [token];
      const matches = labels.flatMap((label, index) => {
        if (token.type === "code_inline") return token.content === label && /^[0-9a-f-]{36}$/iu.test(label) ? [{ start: 0, end: label.length, index }] : [];
        const found: { start: number; end: number; index: number }[] = [];
        let from = 0;
        for (;;) {
          const start = token.content.indexOf(label, from); if (start < 0) break;
          const end = start + label.length; from = end;
          if (/^[0-9a-f-]{36}$/iu.test(label) || ((start === 0 || /\s/u.test(token.content[start - 1]!)) && (end === token.content.length || /[\s，。！？、,.;:!?；：]/u.test(token.content[end]!)))) found.push({ start, end, index });
        }
        return found;
      }).sort((a, b) => a.start - b.start || b.end - a.end);
      if (matches.length === 0) return [token];
      const result = []; let through = 0;
      for (const match of matches) {
        if (match.start < through) continue;
        const text = new state.Token("text", "", 0); text.content = token.content.slice(through, match.start); result.push(text);
        const slot = new state.Token("message_reference", "span", 0); slot.content = String(match.index); result.push(slot); through = match.end;
      }
      const rest = new state.Token("text", "", 0); rest.content = token.content.slice(through); result.push(rest);
      return result;
    });
  }
});
renderer.renderer.rules.message_reference = (tokens, index) => `<span data-message-reference="${renderer.utils.escapeHtml(tokens[index]?.content ?? "")}"></span>`;
export function extractLineRevealFromHref(href: string): WorkspaceFileRevealTarget {
  const fragment = documentLinkFragment(href);
  if (fragment !== undefined) {
    const fragmentRange = parseLineRangeFragment(fragment);
    if (fragmentRange !== null) {
      return {
        fragment,
        startLine: fragmentRange.startLine,
        ...(fragmentRange.endLine === undefined ? {} : { endLine: fragmentRange.endLine }),
      };
    }
    return { fragment };
  }
  const colonMatch = /:([1-9]\d*)(?:-L?([1-9]\d*))?$/iu.exec(href.trim().split(/[?#]/u, 1)[0] ?? "");
  if (colonMatch !== null) {
    const start = Number(colonMatch[1]);
    const end = colonMatch[2] === undefined ? start : Number(colonMatch[2]);
    if (Number.isSafeInteger(start) && Number.isSafeInteger(end) && end >= start) {
      return { startLine: start, ...(end === start ? {} : { endLine: end }) };
    }
  }
  return {};
}

function resolveMarkdownFileLinkBadge(href: string, labelText: string): string | null {
  const { endLine, startLine } = extractLineRevealFromHref(href);
  if (startLine === undefined) return null;
  const badge = formatFileReferenceLineBadge(startLine, endLine);
  if (badge === null) return null;
  const resolvedEnd = endLine ?? startLine;
  if (/#L\d+/iu.test(labelText)) return null;
  if (new RegExp(`第\\s*${startLine}(?:\\s*[-–~—至]\\s*${resolvedEnd})?\\s*行`, "u").test(labelText)) return null;
  if (new RegExp(`:${startLine}(?:-L?${resolvedEnd})?(?:\\s|$)`, "u").test(labelText)) return null;
  return badge;
}

export function extractLocalFileDisplayPath(href: string): string {
  const withoutHashQuery = href.trim().split(/[?#]/u, 1)[0] ?? "";
  let candidate = withoutHashQuery.replace(/:([1-9]\d*)(?:-L?[1-9]\d*)?$/iu, "");
  if (/^file:\/\//iu.test(candidate)) {
    candidate = candidate
      .replace(/^file:\/{2,3}(?=[A-Za-z]:[\\/])/iu, "")
      .replace(/^file:\/{2}/iu, "");
  }
  try {
    return decodeURIComponent(candidate);
  } catch {
    return candidate;
  }
}

function linkInnerText(tokens: readonly Token[], openIndex: number): string {
  let depth = 0;
  let text = "";
  for (let i = openIndex; i < tokens.length; i += 1) {
    const token = tokens[i];
    if (token === undefined) break;
    if (token.type === "link_open") {
      depth += 1;
      continue;
    }
    if (token.type === "link_close") {
      depth -= 1;
      if (depth <= 0) break;
      continue;
    }
    if (token.type === "text" || token.type === "code_inline") {
      text += token.content;
    }
  }
  return text;
}

function isFileLineAfterBreak(tokens: readonly Token[], index: number): boolean {
  const isBreak = (token?: Token) => token?.type === "softbreak" || token?.type === "hardbreak";
  if (!isBreak(tokens[index - 1])) return false;
  for (let i = index + 1; i < tokens.length; i++) {
    if (tokens[i]?.type === "link_close") return i === tokens.length - 1 || isBreak(tokens[i + 1]);
  }
  return false;
}

renderer.renderer.rules.link_open = (tokens, index, options, environment, self) => {
  const token = tokens[index];
  if (/^(?:artifact:|codeblock:|preview:|aster:\/\/display\/)/u.test(String(token?.attrGet("href") ?? ""))) return '<span title="交付引用须单独成段，且来自当前对话">';
  const hrefValue = token?.attrGet("href");
  const href = hrefValue === null || hrefValue === undefined ? "" : String(hrefValue);
  const externalUrl = parseExternalHttpUrl(href);
  if (externalUrl !== null) {
    token?.attrSet("rel", "noreferrer noopener");
    token?.attrSet("target", "_blank");
    token?.attrJoin("class", "agent-markdown__external-link");
    token?.attrSet("data-external-href", externalUrl.toString());
    const labelText = linkInnerText(tokens, index).trim();
    if (/^(?:https?:\/\/|www\.)/iu.test(labelText) || (labelText.length >= 24 && !/\s/u.test(labelText))) {
      token?.attrSet("data-break-all", "true");
    }
    if (token?.attrGet("title") == null) token?.attrSet("title", externalUrl.toString());
    const openingTag = defaultLinkOpen === undefined
      ? self.renderToken(tokens, index, options)
      : defaultLinkOpen(tokens, index, options, environment, self);
    return renderExternalLinkOpen(openingTag, externalUrl, renderer.utils.escapeHtml);
  }
  const root = environment?.projectRootPath as string | null | undefined;
  const parsed = parseWorkspaceFileReference(href, root);
  const localPath = parsed?.path ?? extractLocalFileDisplayPath(href);
  const isFileLink = localPath.length > 0 && isLocalFileReferenceHref(href);
  const directoryHint = isFileLink && (/[\\/]$/u.test(href.split(/[?#]/u)[0] ?? "")
    || (parsed?.startLine === undefined && !/\.[^./\\]+$/u.test(localPath) && !isRecognizedFileTypePath(localPath)));
  if (isFileLink) {
    token?.attrJoin("class", "agent-markdown__file-link");
    token?.attrSet("data-file-ref-href", href);
    if (isFileLineAfterBreak(tokens, index)) token?.attrSet("data-file-line", "true");
    if (directoryHint) token?.attrSet("data-directory-ref", "true");
    const absolutePath = parsed === null ? null : joinProjectAbsolutePath(root, parsed.path);
    token?.attrSet("title", absolutePath ?? localPath);
    const label = tokens[index + 1];
    if (label?.type === "text" && tokens[index + 2]?.type === "link_close") {
      const name = localPath.split(/[\\/]/u).filter(Boolean).at(-1);
      if (name) {
        const suffix = label.content.match(/(?:#L\d+(?:-L?\d+)?|:\d+(?:-L?\d+)?)$/iu)?.[0] ?? "";
        label.content = name + suffix;
      }
    }
  } else if (!href.startsWith("#")) {
    token?.attrSet("rel", "noreferrer noopener");
    token?.attrSet("target", "_blank");
  }
  const openingTag = defaultLinkOpen === undefined
    ? self.renderToken(tokens, index, options)
    : defaultLinkOpen(tokens, index, options, environment, self);
  if (!isFileLink) return openingTag;
  const icon = directoryHint ? folderIcon : fileTypeIconMarkup(localPath, 15, readEnvIconTheme(environment));
  return `${openingTag}${icon}<span class="agent-markdown__file-label">`;
};

const defaultLinkClose = renderer.renderer.rules.link_close;
renderer.renderer.rules.link_close = (tokens, index, options, environment, self) => {
  let depth = 0;
  let openIndex = -1;
  for (let i = index; i >= 0; i -= 1) {
    if (tokens[i]?.type === "link_close") depth += 1;
    else if (tokens[i]?.type === "link_open") {
      depth -= 1;
      if (depth === 0) {
        openIndex = i;
        break;
      }
    }
  }
  const openingToken = openIndex >= 0 ? tokens[openIndex] : undefined;
  const hrefValue = openingToken?.attrGet("href");
  const href = hrefValue === null || hrefValue === undefined ? "" : String(hrefValue);
  if (/^(?:artifact:|codeblock:|preview:|aster:\/\/display\/)/u.test(href)) return "</span>";
  const closingTag = defaultLinkClose === undefined
    ? self.renderToken(tokens, index, options)
    : defaultLinkClose(tokens, index, options, environment, self);
  if (parseExternalHttpUrl(href) !== null) return `</span>${closingTag}`;
  if (openingToken?.attrGet("data-file-ref-href") == null) return closingTag;
  const labelText = openIndex >= 0 ? linkInnerText(tokens, openIndex) : "";
  const rangeBadge = resolveMarkdownFileLinkBadge(href, labelText);
  const rangeMarkup = rangeBadge === null
    ? ""
    : `<span class="agent-markdown__file-range">${renderer.utils.escapeHtml(rangeBadge)}</span>`;
  return `</span>${rangeMarkup}${closingTag}`;
};

// MarkdownIt derives inline alignment styles from the separator row. The chat
// renderer uses a fixed table contract instead: centered headers and left body
// cells, regardless of alignment markers in the source Markdown.
const defaultTableHeaderOpen = renderer.renderer.rules.th_open;
renderer.renderer.rules.th_open = (tokens, index, options, environment, self) => {
  const token = tokens[index];
  if (token?.attrs) token.attrs = token.attrs.filter(([name]) => name !== "style");
  return defaultTableHeaderOpen === undefined
    ? self.renderToken(tokens, index, options)
    : defaultTableHeaderOpen(tokens, index, options, environment, self);
};

const defaultTableCellOpen = renderer.renderer.rules.td_open;
renderer.renderer.rules.td_open = (tokens, index, options, environment, self) => {
  const token = tokens[index];
  if (token?.attrs) token.attrs = token.attrs.filter(([name]) => name !== "style");
  return defaultTableCellOpen === undefined
    ? self.renderToken(tokens, index, options)
    : defaultTableCellOpen(tokens, index, options, environment, self);
};

renderer.renderer.rules.table_open = (tokens, index, _options, environment) => {
  const caption = tokens[index]?.attrGet("data-caption");
  const tableIcon = fileTypeIconMarkup("table.xlsx", 16, readEnvIconTheme(environment));
  return '<div class="agent-markdown__table-block">'
    + `<div class="agent-markdown__table-header"><span class="agent-markdown__code-lang">${tableIcon}<span>TABLE</span></span>`
    + `<button aria-label="复制表格" title="复制表格（可直接粘贴到 Excel）" class="agent-markdown__code-copy" data-action="copy-table" type="button">${copyIcon}</button></div>`
    + '<div class="agent-markdown__table-scroll" role="region" aria-label="Markdown 表格" tabindex="0"><table>'
    + (caption == null ? "" : `<caption>${renderer.utils.escapeHtml(String(caption))}</caption>`);
};

renderer.renderer.rules.table_close = () => "</table></div></div>\n";

renderer.renderer.rules.fence = (tokens, index, _options, environment: unknown) => {
  const token = tokens[index];
  const language = token?.info.trim().split(/\s+/)[0] || "text";
  const source = token?.content ?? "";
  const iconThemeId = readEnvIconTheme(environment);
  if (language.toLowerCase() === "workflow" && token?.map && environment && typeof environment === "object"
    && "markdown" in environment && typeof environment.markdown === "string"
    && isClosedFence(environment.markdown.split("\n")[token.map[1] - 1] ?? "", token.markup)
    && parseWorkflow(source)) {
    return `<div data-workflow-slot><template>${renderer.utils.escapeHtml(source)}</template></div>\n`;
  }
  const presentation = resolveCodeLanguagePresentation(language, iconThemeId);
  const langHeaderContent = `<span class="agent-markdown__code-lang">${presentation.iconMarkup}<span>${renderer.utils.escapeHtml(presentation.label)}</span></span>`;
  if (isMermaidLanguage(language) && token?.map !== null && token?.map !== undefined
    && typeof environment === "object" && environment !== null && "markdown" in environment && typeof environment.markdown === "string"
    && isClosedFence(environment.markdown.split("\n")[token.map[1] - 1] ?? "", token.markup)) {
    const captionValue = mermaidFenceCaption(token.info) ?? token.attrGet("data-caption");
    const caption = captionValue == null ? "" : String(captionValue);
    return `<div class="agent-markdown__mermaid"><div class="agent-markdown__code-header">${langHeaderContent}<div><button aria-label="放大 Mermaid 图表" title="放大图表" data-action="preview-mermaid" type="button">${expandIcon}</button><button aria-label="复制 Mermaid 源码" title="复制源码" data-action="copy-mermaid" type="button">${copyIcon}</button><button aria-label="查看 Mermaid 源码" title="查看源码" data-action="toggle-mermaid-source" type="button" aria-expanded="false">${sourceIcon}</button></div></div><div class="agent-markdown__mermaid-canvas" data-mermaid-canvas></div>${caption ? `<div class="agent-markdown__mermaid-caption">${renderer.utils.escapeHtml(caption)}</div>` : ""}<pre class="agent-code-source" hidden data-mermaid-source><code class="hljs">${highlightCode(source, "mermaid")}</code></pre></div>\n`;
  }
  const htmlPreview = /^(html?|react|jsx|tsx|vue)$/iu.test(language) && typeof environment === "object" && environment !== null && "htmlPreview" in environment && environment.htmlPreview === true
    && token?.map != null && "markdown" in environment && typeof environment.markdown === "string"
    && isClosedFence(environment.markdown.split("\n")[token.map[1] - 1] ?? "", token.markup);
  if (htmlPreview) return `<div class="agent-markdown__code-block" data-language="${renderer.utils.escapeHtml(language)}"><template data-html-code-source>${renderer.utils.escapeHtml(source)}</template><div data-html-code-preview-slot></div></div>\n`;
  const header = `<div class="agent-markdown__code-header">${langHeaderContent}<button aria-label="复制代码" title="复制代码" class="agent-markdown__code-copy" data-action="copy-code" type="button">${copyIcon}</button></div>`;
  if (isLargeCodeSource(source) && typeof environment === "object" && environment !== null && "virtualCodeSources" in environment && environment.virtualCodeSources === true) {
    return `<div class="agent-markdown__code-block" data-language="${renderer.utils.escapeHtml(language)}">${header}<template data-code-source data-language="${renderer.utils.escapeHtml(language)}">${renderer.utils.escapeHtml(source)}</template><div data-code-source-slot></div></div>\n`;
  }
  const shell = /^(bash|sh|shell|zsh|powershell|pwsh|ps1|ps|cmd|bat|batch)$/iu.test(language);
  const highlightedSource = shell && !isLargeCodeSource(source) ? terminalTokens(source, true).map((token) =>
    `<span class="agent-markdown__shell-${token.kind}">${renderer.utils.escapeHtml(source.slice(token.start, token.end))}</span>`,
  ).join("") : highlightCode(source, language,
    typeof environment === "object" && environment !== null && "streaming" in environment && environment.streaming === true);
  return `<div class="agent-markdown__code-block" data-language="${renderer.utils.escapeHtml(language)}">${header}<pre class="agent-code-source"><code class="hljs">${highlightedSource}</code></pre></div>\n`;
};

const defaultImage = renderer.renderer.rules.image;
renderer.renderer.rules.image = (tokens, index, options, environment, self) => {
  const token = tokens[index];
  const alt = self.renderInlineAsText(token?.children ?? [], options, environment);
  const src = token?.attrGet("src");
  // Only the completed, authorized artifact slot can load a page. Never fetch it as an image.
  if (typeof src === "string" && isPageEmbed(src)) return renderer.utils.escapeHtml(alt || src);
  token?.attrSet("aria-label", alt ? `预览图片：${alt}` : "预览图片");
  token?.attrSet("data-action", "preview-image");
  const root = environment?.projectRootPath as string | null | undefined;
  if (token && typeof src === "string" && root && workspaceImagePath(src, root)) {
    token.attrSet("data-workspace-src", src);
    token.attrs = token.attrs?.filter(([name]) => name !== "src") ?? null;
  }
  token?.attrSet("role", "button");
  token?.attrSet("tabindex", "0");
  const widthAttr = token?.attrGet("width");
  const heightAttr = token?.attrGet("height");
  if (widthAttr || heightAttr) {
    const styles: string[] = [];
    if (widthAttr) styles.push(`width:${widthAttr}`);
    if (heightAttr) styles.push(`height:${heightAttr}`);
    token?.attrSet("style", styles.join(";"));
  }
  const renderedImage = defaultImage === undefined
    ? self.renderToken(tokens, index, options)
    : defaultImage(tokens, index, options, environment, self);
  const caption = token?.attrGet("data-caption");
  return caption == null ? renderedImage : `<figure>${renderedImage}<figcaption>${renderer.utils.escapeHtml(String(caption))}</figcaption></figure>`;
};

function isClosedFence(line: string, opening: string): boolean {
  const closing = line.replace(/^[ \t]*(?:>[ \t]?)+/u, "").trim().match(/^(`{3,}|~{3,})$/u)?.[1];
  return closing !== undefined && closing[0] === opening[0] && closing.length >= opening.length;
}

const MARKDOWN_HTML_CACHE_LIMIT = 256;
const MARKDOWN_HTML_CACHE_MAX_LENGTH = 120_000;
const renderedMarkdownHtmlCache = new Map<string, readonly MarkdownPart[]>();

export function renderAgentMarkdown(content: string, htmlPreview = false, virtualCodeSources = false, referenceKey = "[]", artifactKey = "[]", streaming = false, iconThemeId: IconThemeId = "default", projectRootPath?: string | null, trimTrailingLinebreak = false): string {
  const parts = renderAgentMarkdownParts(content, htmlPreview, virtualCodeSources, referenceKey, artifactKey, streaming, iconThemeId, projectRootPath, trimTrailingLinebreak);
  return Array.from(parts, partHtml).join("");
}

export function* renderAgentMarkdownParts(
  content: string, htmlPreview: boolean, virtualCodeSources: boolean, referenceKey: string,
  artifactKey: string, streaming: boolean, iconThemeId: IconThemeId, projectRootPath: string | null | undefined,
  trimTrailingLinebreak: boolean,
): Generator<MarkdownPart> {
  const canCache = !streaming && content.length <= MARKDOWN_HTML_CACHE_MAX_LENGTH;
  const cacheKey = canCache
    ? `${htmlPreview ? "1" : "0"}:${virtualCodeSources ? "1" : "0"}:${iconThemeId}:${trimTrailingLinebreak}:${JSON.stringify(projectRootPath ?? null)}:${referenceKey}:${artifactKey}:${content}`
    : "";
  if (canCache) {
    const cached = renderedMarkdownHtmlCache.get(cacheKey);
    if (cached !== undefined) {
      renderedMarkdownHtmlCache.delete(cacheKey);
      renderedMarkdownHtmlCache.set(cacheKey, cached);
      yield* cached;
      return;
    }
  }
  const normalizedContent = normalizeInlineCodeFenceOpenings(content);
  const extracted = extractExplicitImageCaptions(separateMarkdownCallouts(normalizedContent));
  const markdown = normalizeAdjacentBoldTableCaptions(extracted.markdown);
  const environment = {
    markdown,
    streaming,
    htmlPreview,
    virtualCodeSources,
    iconThemeId,
    projectRootPath,
    referenceLabels: JSON.parse(referenceKey) as string[],
    artifactRefs: JSON.parse(artifactKey) as string[],
    imageCaptions: extracted.captionsByImageIndex,
  };
  const parts: MarkdownPart[] = [];
  const blocks = !streaming && shouldDeferMarkdown(content)
    ? renderMarkdownBlocks(renderer, markdown, environment)
    : [renderer.render(markdown, environment)];
  let previous: MarkdownPart | undefined;
  for (const block of blocks) {
    if (previous !== undefined) {
      if (canCache) parts.push(previous);
      yield previous;
    }
    previous = block;
  }
  const suffix = (tail: string) => (trimTrailingLinebreak ? tail.replace(/\n+$/u, "") : tail)
    + (htmlPreview ? '<div data-html-file-preview-slot></div>' : "");
  const last = typeof previous === "object"
    ? { ...previous, close: suffix(previous.close) } : suffix(previous ?? "");
  yield last;
  if (canCache) {
    if (renderedMarkdownHtmlCache.size >= MARKDOWN_HTML_CACHE_LIMIT) {
      const oldestKey = renderedMarkdownHtmlCache.keys().next().value;
      if (oldestKey !== undefined) renderedMarkdownHtmlCache.delete(oldestKey);
    }
    parts.push(last);
    renderedMarkdownHtmlCache.set(cacheKey, parts);
  }
}

export type MarkdownRenderRequest = Parameters<typeof renderAgentMarkdownParts>;
