import type { AgentClient } from "@agent/client";
import type { IconThemeId } from "@agent/protocol";
import { useChatReferences, type InlineReference } from "./chat-reference-scope.js";
import { markdownArtifactPlugin, standaloneArtifactReferences, useMarkdownArtifacts } from "./artifact-references.js";
import { appMessage, MenuItem, PointMenu, Spinner } from "@agent/ui";
import { createPortal } from "react-dom";
import { HtmlPreviewCard, HtmlPreviewContext, type HtmlPreviewSource } from "../html-preview/html-preview-card.js";
import { documentLinkFragment, markdownImageSizePlugin, markdownMathPlugin, parseLineRangeFragment } from "@agent/markdown";
import { relaxedStrongPlugin } from "@agent/markdown";
import { relaxedEmphasisPlugin } from "@agent/markdown";
import { separateMarkdownCallouts } from "@agent/markdown";
import { parseHorizontalRuleText } from "@agent/markdown";
import { normalizeAdjacentBoldTableCaptions } from "@agent/markdown";
import { extractExplicitImageCaptions } from "@agent/markdown";
import { mermaidFenceCaption } from "@agent/markdown";
import { renderMermaid, isMermaidLanguage, mermaidToPngDataUrl } from "../../lib/mermaid.js";
import { svgDataUrl } from "../../lib/svg-image.js";
import { useResolvedThemeMode } from "../../shared/theme/use-resolved-theme.js";
import { useWorkbenchUiStore } from "../../stores/workbench-ui-store.js";
import {
  markdownCalloutPlugin,
  markdownCaptionPlugin,
  markdownTablePlugin,
  normalizeInlineCodeFenceOpenings,
  safeMarkdownHtmlPlugin,
} from "./markdown-rendering-plugins.js";
import "katex/dist/katex.min.css";
import MarkdownIt from "markdown-it";
import type { Token } from "markdown-it";
import { Check, CodeXml, Copy, ExternalLink, Maximize2, PanelRightOpen } from "lucide-react";
import { renderToStaticMarkup } from "react-dom/server";
import { createContext, memo, useCallback, useContext, useEffect, useLayoutEffect, useMemo, useRef, useState, type KeyboardEvent, type MouseEvent, type ReactElement, type ReactNode, type RefObject, type SyntheticEvent } from "react";

import { useMediaPreview } from "../media/image-viewer.js";
import { fileTypeIconMarkup, isRecognizedFileTypePath } from "@/shared/ui/file-type-icon-data.js";
import { resolveCodeLanguagePresentation } from "./code-language-icon.js";
import { copyTableToClipboard } from "./table-clipboard.js";
import {
  handleExternalLinkFaviconError,
  handleExternalLinkFaviconLoad,
  openExternalUrlInDefaultBrowser,
  parseExternalHttpUrl,
  renderExternalLinkOpen,
  syncExternalLinkFavicons,
} from "./external-link.js";
import { highlightCode, isLargeCodeSource } from "./code-highlighter.js";
import { CodeSourceView } from "./code-source-view.js";
import { useViewportActivation } from "@/shared/ui/use-viewport-activation.js";
import { useMarkdownLayout } from "./markdown-layout-scope.js";
import { terminalTokens } from "@/shared/ui/terminal-tokens.js";
import {
  formatFileReferenceLineBadge,
  isLocalFileReferenceHref,
  parseWorkspaceFileReference,
  type WorkspaceFileRevealTarget,
} from "./workspace-file-link.js";
import {
  WorkspaceFileContextMenu,
  type WorkspaceFileContextMenuTarget,
} from "./workspace-file-context-menu.js";
import { useStreamingScroll } from "@/shared/ui/use-streaming-scroll.js";
import { patchStreamingMarkdownHost } from "./streaming-markdown-dom.js";

import "./agent-markdown.css";

export type AgentMarkdownWorkspaceContextValue = {
  onOpenFile?: ((path: string, reveal?: WorkspaceFileRevealTarget) => void) | undefined;
  projectId?: string | null | undefined;
  projectRootPath?: string | null | undefined;
  agentClient?: AgentClient | undefined;
};

const copyIcon = renderToStaticMarkup(<Copy aria-hidden="true" size={16} />);
const expandIcon = renderToStaticMarkup(<Maximize2 aria-hidden="true" size={16} />);
const sourceIcon = renderToStaticMarkup(<CodeXml aria-hidden="true" size={16} />);
const copiedIcon = renderToStaticMarkup(<Check aria-hidden="true" size={16} />);
const WorkspaceFileContext = createContext<AgentMarkdownWorkspaceContextValue>({});

function readEnvIconTheme(environment: unknown): IconThemeId {
  return typeof environment === "object"
    && environment !== null
    && "iconThemeId" in environment
    && typeof environment.iconThemeId === "string"
    ? (environment.iconThemeId as IconThemeId)
    : "default";
}

function flashCopiedButton(
  button: HTMLButtonElement,
  defaultLabel: string,
  copiedLabel: string,
): void {
  button.innerHTML = copiedIcon;
  button.setAttribute("aria-label", copiedLabel);
  button.title = copiedLabel;
  window.setTimeout(() => {
    if (button.isConnected) {
      button.innerHTML = copyIcon;
      button.setAttribute("aria-label", defaultLabel);
      button.title = defaultLabel;
    }
  }, 1_500);
}

export function AgentMarkdownWorkspaceScope({
  onOpenFile,
  projectId,
  projectRootPath,
  agentClient,
  children,
}: AgentMarkdownWorkspaceContextValue & { children: ReactNode }): ReactElement {
  const value = useMemo<AgentMarkdownWorkspaceContextValue>(
    () => ({ onOpenFile, projectId, projectRootPath, agentClient }),
    [onOpenFile, projectId, projectRootPath, agentClient],
  );
  return <WorkspaceFileContext.Provider value={value}>{children}</WorkspaceFileContext.Provider>;
}

/** Reads workspace file actions and context provided by the nearest `AgentMarkdownWorkspaceScope`. */
export function useAgentMarkdownWorkspace(): AgentMarkdownWorkspaceContextValue {
  return useContext(WorkspaceFileContext);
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
function extractLineRevealFromHref(href: string): WorkspaceFileRevealTarget {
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

function extractLocalFileDisplayPath(href: string): string {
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

function isFileChipHref(href: string): boolean {
  if (!isLocalFileReferenceHref(href)) return false;
  const parsed = parseWorkspaceFileReference(href);
  const candidatePath = parsed?.path ?? extractLocalFileDisplayPath(href);
  if (isRecognizedFileTypePath(candidatePath)) return true;
  if (parsed !== null) {
    return parsed.startLine !== undefined || /\.[a-z0-9]{1,10}$/iu.test(parsed.path);
  }
  return /\.[a-z0-9]{1,10}$/iu.test(candidatePath)
    || /(?::[1-9]\d*(?:-L?[1-9]\d*)?|#L[1-9]\d*(?:-L?[1-9]\d*)?)$/iu.test(href.trim());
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

renderer.renderer.rules.link_open = (tokens, index, options, environment, self) => {
  const token = tokens[index];
  if (/^(?:artifact|codeblock):/u.test(String(token?.attrGet("href") ?? ""))) return '<span title="交付引用须单独成段，且来自当前对话">';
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
  const isFileLink = isFileChipHref(href);
  if (isFileLink) {
    token?.attrJoin("class", "agent-markdown__file-link");
    token?.attrSet("data-file-ref-href", href);
    if (token?.attrGet("title") == null) token?.attrSet("title", href);
  } else if (!isLocalFileReferenceHref(href) && !href.startsWith("#")) {
    token?.attrSet("rel", "noreferrer noopener");
    token?.attrSet("target", "_blank");
  }
  const openingTag = defaultLinkOpen === undefined
    ? self.renderToken(tokens, index, options)
    : defaultLinkOpen(tokens, index, options, environment, self);
  if (!isFileLink) return openingTag;
  const parsed = parseWorkspaceFileReference(href);
  return `${openingTag}${fileTypeIconMarkup(parsed?.path ?? extractLocalFileDisplayPath(href), 15, readEnvIconTheme(environment))}<span class="agent-markdown__file-label">`;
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
  if (/^(?:artifact|codeblock):/u.test(href)) return "</span>";
  const closingTag = defaultLinkClose === undefined
    ? self.renderToken(tokens, index, options)
    : defaultLinkClose(tokens, index, options, environment, self);
  if (parseExternalHttpUrl(href) !== null) return `</span>${closingTag}`;
  if (!isFileChipHref(href)) return closingTag;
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
  const presentation = resolveCodeLanguagePresentation(language, iconThemeId);
  const langHeaderContent = `<span class="agent-markdown__code-lang">${presentation.iconMarkup}<span>${renderer.utils.escapeHtml(presentation.label)}</span></span>`;
  if (isMermaidLanguage(language) && token?.map !== null && token?.map !== undefined
    && typeof environment === "object" && environment !== null && "markdown" in environment && typeof environment.markdown === "string"
    && isClosedFence(environment.markdown.split("\n")[token.map[1] - 1] ?? "", token.markup)) {
    const captionValue = mermaidFenceCaption(token.info) ?? token.attrGet("data-caption");
    const caption = captionValue == null ? "" : String(captionValue);
    return `<div class="agent-markdown__mermaid"><div class="agent-markdown__code-header">${langHeaderContent}<div><button aria-label="放大 Mermaid 图表" title="放大图表" data-action="preview-mermaid" type="button">${expandIcon}</button><button aria-label="复制 Mermaid 源码" title="复制源码" data-action="copy-mermaid" type="button">${copyIcon}</button><button aria-label="查看 Mermaid 源码" title="查看源码" data-action="toggle-mermaid-source" type="button" aria-expanded="false">${sourceIcon}</button></div></div><div class="agent-markdown__mermaid-canvas" data-mermaid-canvas></div>${caption ? `<div class="agent-markdown__mermaid-caption">${renderer.utils.escapeHtml(caption)}</div>` : ""}<pre hidden data-mermaid-source><code class="hljs">${highlightCode(source, "mermaid")}</code></pre></div>\n`;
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
  ).join("") : highlightCode(source, language);
  return `<div class="agent-markdown__code-block" data-language="${renderer.utils.escapeHtml(language)}">${header}<pre><code class="hljs">${highlightedSource}</code></pre></div>\n`;
};

const defaultImage = renderer.renderer.rules.image;
renderer.renderer.rules.image = (tokens, index, options, environment, self) => {
  const token = tokens[index];
  const alt = self.renderInlineAsText(token?.children ?? [], options, environment);
  token?.attrSet("aria-label", alt ? `预览图片：${alt}` : "预览图片");
  token?.attrSet("data-action", "preview-image");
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

const noInlineReferences: readonly InlineReference[] = [];
export const AgentMarkdown = memo(function AgentMarkdown({
  content,
  streaming = false,
  inlineReferences = noInlineReferences,
  trimTrailingLinebreak = false,
}: {
  content: string;
  streaming?: boolean;
  inlineReferences?: readonly InlineReference[];
  trimTrailingLinebreak?: boolean;
}): ReactElement {
  const chatReferences = useChatReferences(content, streaming);
  const references = [...inlineReferences, ...chatReferences];
  const scrollHostRef = useRef<HTMLDivElement>(null);
  const viewportHostRef = useRef<HTMLDivElement>(null);
  const activated = useViewportActivation(viewportHostRef, streaming);
  useMarkdownLayout(viewportHostRef, activated);
  useStreamingScroll(scrollHostRef, content, streaming);
  return <div ref={viewportHostRef} className="min-w-0">
    {activated ? <AgentMarkdownContent key={streaming ? "streaming" : `settled:${content}`} content={content} streaming={streaming} scrollHostRef={scrollHostRef} inlineReferences={references} trimTrailingLinebreak={trimTrailingLinebreak} />
      : <div aria-busy="true" data-markdown-pending="" style={{ height: Math.min(640, Math.max(40, content.length / 60 * 20)) }} />}
  </div>;
});

function sameMountList<T extends { mount: Element }>(
  current: readonly T[],
  next: readonly T[],
  keyOf: (item: T) => string | number,
): boolean {
  if (current === next) return true;
  if (current.length !== next.length) return false;
  return current.every((item, index) => {
    const other = next[index];
    return other !== undefined && item.mount === other.mount && keyOf(item) === keyOf(other);
  });
}

function AgentMarkdownContent({ content, streaming, scrollHostRef, inlineReferences, trimTrailingLinebreak }: { content: string; streaming: boolean; scrollHostRef: RefObject<HTMLDivElement | null>; inlineReferences: readonly InlineReference[]; trimTrailingLinebreak: boolean }): ReactElement {
  const openPreview = useMediaPreview();
  const hostRef = useRef<HTMLDivElement>(null);
  const [codePreviews, setCodePreviews] = useState<Array<{ source: string; mount: Element; language: "html" | "react" | "vue" }>>([]);
  const [sourceViews, setSourceViews] = useState<Array<{ source: string; language: string; mount: Element }>>([]);
  const [referenceMounts, setReferenceMounts] = useState<Array<{ index: number; mount: Element }>>([]);
  const artifacts = useMarkdownArtifacts();
  const artifactKey = JSON.stringify([...standaloneArtifactReferences(content, streaming)].filter(ref => artifacts.has(ref)));
  const [artifactMounts, setArtifactMounts] = useState<Array<{ ref: string; mount: Element }>>([]);
  const referenceKey = JSON.stringify(inlineReferences.map(reference => reference.label));
  const theme = useResolvedThemeMode();
  const iconThemeId = useWorkbenchUiStore(state => state.iconThemeId);
  const mermaidThemes = useWorkbenchUiStore(state => state.mermaidThemes);
  const previewContext = useContext(HtmlPreviewContext);
  const workspaceContext = useContext(WorkspaceFileContext);
  const [activePreview, setActivePreview] = useState<{ source: HtmlPreviewSource; mount: Element } | null>(null);
  const [diagramMenu, setDiagramMenu] = useState<{ source: string; x: number; y: number } | null>(null);
  const [linkMenu, setLinkMenu] = useState<{ url: string; title: string; x: number; y: number } | null>(null);
  const [fileMenu, setFileMenu] = useState<WorkspaceFileContextMenuTarget | null>(null);
  const [copyingImage, setCopyingImage] = useState(false);
  const [copyImageError, setCopyImageError] = useState<string | null>(null);
  const canPreview = previewContext !== null;
  const streamingInitializedRef = useRef(false);
  // Streaming replaces parser-owned DOM on each chunk. Mount the virtual editor
  // once the output settles, rather than repeatedly clearing its measured viewport.
  const html = useMemo(() => renderAgentMarkdown(content, canPreview, !streaming, referenceKey, artifactKey, streaming, iconThemeId), [content, canPreview, streaming, referenceKey, artifactKey, iconThemeId]);
  // Keep parser-owned DOM intact on theme changes: native details state, source
  // toggles and diagram height must survive while the next SVG is rendering.
  const markup = useMemo(
    () => ({
      __html: trimTrailingLinebreak
        ? html.replace(/\n+(?=(?:<div data-html-file-preview-slot><\/div>)?$)/u, "")
        : html,
    }),
    [html, trimTrailingLinebreak],
  );
  const streamingHtml = streaming ? html : "";
  const bindHost = useCallback((host: HTMLDivElement | null): void => {
    hostRef.current = host;
    scrollHostRef.current = host;
  }, [scrollHostRef]);
  useLayoutEffect(() => {
    const host = hostRef.current;
    if (host === null) return;
    if (streaming) {
      patchStreamingMarkdownHost(host, streamingHtml, {
        isInitial: !streamingInitializedRef.current,
      });
      streamingInitializedRef.current = true;
    }
    const mounts = referenceKey === "[]" ? [] : [...host.querySelectorAll<HTMLElement>("[data-message-reference]")].map(mount => ({ index: Number(mount.dataset.messageReference), mount }));
    setReferenceMounts((current) => sameMountList(current, mounts, item => item.index) ? current : mounts);
    const nextArtifactMounts = artifactKey === "[]" ? [] : [...host.querySelectorAll<HTMLElement>("[data-artifact-reference]")].map(mount => ({ ref: mount.dataset.artifactReference ?? "", mount }));
    setArtifactMounts((current) => sameMountList(current, nextArtifactMounts, item => item.ref) ? current : nextArtifactMounts);
    const scanHtmlPreviews = !streaming || streamingHtml.includes("data-html-code-source");
    const previews = !scanHtmlPreviews ? [] : [...host.querySelectorAll<HTMLTemplateElement>("[data-html-code-source]")].flatMap(template => {
      const mount = template.parentElement?.querySelector("[data-html-code-preview-slot]");
      const tag = template.parentElement?.getAttribute("data-language")?.toLowerCase();
      const language: "html" | "react" | "vue" = tag === "vue" ? "vue" : /^(react|jsx|tsx)$/u.test(tag ?? "") ? "react" : "html";
      return mount == null ? [] : [{ source: template.content.textContent ?? "", mount, language }];
    });
    setCodePreviews((current) => {
      if (previews.length === 0 && current.length === 0) return current;
      return sameMountList(current, previews, item => `${item.language}:${item.source}`) ? current : previews;
    });
    if (!streaming) {
      const sources = [...host.querySelectorAll<HTMLTemplateElement>("[data-code-source]")].flatMap(template => {
        const mount = template.parentElement?.querySelector("[data-code-source-slot]");
        return mount == null ? [] : [{ source: template.content.textContent ?? "", language: template.dataset.language ?? "text", mount }];
      });
      setSourceViews((current) => {
        if (sources.length === 0 && current.length === 0) return current;
        return sameMountList(current, sources, item => `${item.language}:${item.source}`) ? current : sources;
      });
    }
  }, [streaming, streamingHtml, referenceKey, artifactKey]);
  useEffect(() => {
    let alive = true;
    const themeSignature = `${theme}:${JSON.stringify(mermaidThemes)}`;
    for (const card of hostRef.current?.querySelectorAll<HTMLElement>(".agent-markdown__mermaid") ?? []) {
      const canvas = card.querySelector<HTMLElement>("[data-mermaid-canvas]");
      const source = card.querySelector("[data-mermaid-source] code")?.textContent;
      if (canvas === null || source == null) continue;
      if (
        canvas.dataset.renderedSource === source
        && canvas.dataset.renderedTheme === themeSignature
        && canvas.querySelector("svg") !== null
      ) {
        continue;
      }
      if (!canvas.firstChild) canvas.textContent = "正在绘制图表…";
      void renderMermaid(source, theme === "dark", mermaidThemes).then((result) => {
        if (alive && canvas.isConnected) {
          canvas.innerHTML = result.svg;
          canvas.dataset.renderedSource = source;
          canvas.dataset.renderedTheme = themeSignature;
          canvas.removeAttribute("data-error");
        }
      }).catch(() => {
        if (alive && canvas.isConnected) { canvas.textContent = "图表语法有误，请查看源码。"; canvas.dataset.error = "true"; }
      });
    }
    return () => { alive = false; };
  }, [html, theme, mermaidThemes]);
  useEffect(() => {
    const host = hostRef.current;
    if (host !== null) syncExternalLinkFavicons(host);
  }, [html, streaming]);
  const handleFaviconLoadCapture = useCallback((event: SyntheticEvent<HTMLDivElement>): void => {
    if (event.target instanceof HTMLImageElement && event.target.classList.contains("agent-markdown__external-link-favicon")) {
      handleExternalLinkFaviconLoad(event.target);
    }
  }, []);
  const handleFaviconErrorCapture = useCallback((event: SyntheticEvent<HTMLDivElement>): void => {
    if (event.target instanceof HTMLImageElement && event.target.classList.contains("agent-markdown__external-link-favicon")) {
      handleExternalLinkFaviconError(event.target);
    }
  }, []);
  const handleClick = useCallback((event: MouseEvent<HTMLDivElement>): void => {
    if (!(event.target instanceof Element)) return;
    const link = event.target.closest<HTMLAnchorElement>("a[href]");
    const href = link?.getAttribute("href") ?? "";
    if (previewContext !== null && href && !/^[a-z][a-z\d+.-]*:/iu.test(href) && /\.html?(?:[?#].*)?$/iu.test(href)) {
      const mount = event.currentTarget.querySelector("[data-html-file-preview-slot]");
      if (mount !== null) { event.preventDefault();
        try { setActivePreview({ source: { kind: "file", path: decodeURIComponent(href.split(/[?#]/u)[0]!) }, mount }); } catch { /* Invalid encoded links retain their original text. */ }
      }
      return;
    }
    if (
      href
      && (
        link?.classList.contains("agent-markdown__file-link") === true
        || isLocalFileReferenceHref(href)
      )
    ) {
      event.preventDefault();
      if (workspaceContext.onOpenFile === undefined) {
        appMessage.info("当前对话未关联工作区，无法在右侧打开本地文件");
        return;
      }
      const fileRef = parseWorkspaceFileReference(href, workspaceContext.projectRootPath);
      if (fileRef === null) {
        appMessage.info("该文件路径不在当前工作区范围内，无法在右侧打开");
        return;
      }
      const reveal: WorkspaceFileRevealTarget | undefined =
        fileRef.startLine !== undefined || fileRef.fragment !== undefined
          ? {
              ...(fileRef.fragment === undefined ? {} : { fragment: fileRef.fragment }),
              ...(fileRef.startLine === undefined ? {} : { startLine: fileRef.startLine }),
              ...(fileRef.endLine === undefined ? {} : { endLine: fileRef.endLine }),
            }
          : undefined;
      if (reveal === undefined) workspaceContext.onOpenFile(fileRef.path);
      else workspaceContext.onOpenFile(fileRef.path, reveal);
      return;
    }
    if (
      link !== null
      && link.classList.contains("agent-markdown__external-link")
      && event.button === 0
      && !event.metaKey
      && !event.ctrlKey
      && !event.shiftKey
      && !event.altKey
    ) {
      const parsed = parseExternalHttpUrl(link.dataset.externalHref ?? href);
      if (parsed !== null) {
        event.preventDefault();
        const title = link.querySelector(".agent-markdown__external-link-label")?.textContent?.trim()
          || link.textContent?.trim()
          || undefined;
        useWorkbenchUiStore.getState().openUrlInSideBrowser(
          title ? { url: parsed.toString(), title } : { url: parsed.toString() },
        );
        return;
      }
    }
    const image = event.target.closest<HTMLImageElement>("img[data-action='preview-image']");
    if (image !== null && event.currentTarget.contains(image)) {
      openPreview({
        imageKey: image.getAttribute("src") ?? image.src,
        alt: image.alt,
        src: image.currentSrc || image.src,
        title: image.alt || "图片预览",
      });
      return;
    }
    const action = event.target.closest<HTMLButtonElement>("button[data-action]");
    const card = action?.closest<HTMLElement>(".agent-markdown__mermaid");
    if (card != null && action != null) {
      const source = card.querySelector<HTMLElement>("[data-mermaid-source]");
      if (action.dataset.action === "toggle-mermaid-source" && source !== null) {
        source.hidden = !source.hidden;
        const preview = card.querySelector<HTMLElement>("[data-mermaid-canvas]");
        const caption = card.querySelector<HTMLElement>(".agent-markdown__mermaid-caption");
        if (preview !== null) preview.hidden = !source.hidden;
        if (caption !== null) caption.hidden = !source.hidden;
        action.setAttribute("aria-expanded", String(!source.hidden));
        action.setAttribute("aria-label", source.hidden ? "查看 Mermaid 源码" : "预览 Mermaid 图表");
        action.title = source.hidden ? "查看源码" : "切回预览";
        return;
      }
      if (action.dataset.action === "copy-mermaid") { void navigator.clipboard.writeText(source?.textContent ?? "").catch(() => undefined); return; }
      if (action.dataset.action === "preview-mermaid") { const svg = card.querySelector("[data-mermaid-canvas] svg"); if (svg !== null) openPreview({ src: svgDataUrl(svg.outerHTML), title: "Mermaid 图表" }); return; }
    }
    const copyTableButton = event.target.closest<HTMLButtonElement>("[data-action='copy-table']");
    if (copyTableButton !== null && event.currentTarget.contains(copyTableButton)) {
      const table = copyTableButton.closest(".agent-markdown__table-block")?.querySelector("table");
      if (table === null || table === undefined) return;
      const clipboard = event.currentTarget.ownerDocument.defaultView?.navigator.clipboard ?? navigator.clipboard;
      void copyTableToClipboard(table, clipboard).then(() => {
        flashCopiedButton(copyTableButton, "复制表格", "已复制表格");
      }).catch(() => undefined);
      return;
    }
    const button = event.target.closest<HTMLButtonElement>("[data-action='copy-code']");
    if (button === null || !event.currentTarget.contains(button)) return;
    const block = button.closest(".agent-markdown__code-block");
    const code = block?.querySelector<HTMLTemplateElement>("[data-code-source]")?.content.textContent ?? block?.querySelector("code")?.textContent;
    if (code === null || code === undefined) return;

    void navigator.clipboard.writeText(code).then(() => {
      flashCopiedButton(button, "复制代码", "已复制");
    }).catch(() => undefined);
  }, [previewContext, workspaceContext, openPreview]);

  const handleKeyDown = useCallback((event: KeyboardEvent<HTMLDivElement>): void => {
    if (event.key !== "Enter" && event.key !== " ") return;
    if (!(event.target instanceof HTMLImageElement) || event.target.dataset.action !== "preview-image") return;
    event.preventDefault();
    openPreview({
      imageKey: event.target.getAttribute("src") ?? event.target.src,
      alt: event.target.alt,
      src: event.target.currentSrc || event.target.src,
      title: event.target.alt || "图片预览",
    });
  }, [openPreview]);

  const handleContextMenu = (event: MouseEvent<HTMLDivElement>): void => {
    if (!(event.target instanceof Element)) return;
    const candidateLink = event.target.closest<HTMLAnchorElement>("a[href]");
    if (candidateLink !== null && event.currentTarget.contains(candidateLink)) {
      const href = candidateLink.dataset.fileRefHref ?? candidateLink.getAttribute("href") ?? "";
      const isFileCandidate = candidateLink.classList.contains("agent-markdown__file-link")
        || (href.length > 0 && parseExternalHttpUrl(href) === null && isLocalFileReferenceHref(href));
      if (isFileCandidate) {
        event.preventDefault();
        event.stopPropagation();
        const fileRef = parseWorkspaceFileReference(href, workspaceContext.projectRootPath);
        const reveal: WorkspaceFileRevealTarget = fileRef === null
          ? extractLineRevealFromHref(href)
          : {
              ...(fileRef.fragment === undefined ? {} : { fragment: fileRef.fragment }),
              ...(fileRef.startLine === undefined ? {} : { startLine: fileRef.startLine }),
              ...(fileRef.endLine === undefined ? {} : { endLine: fileRef.endLine }),
            };
        const rawPath = extractLocalFileDisplayPath(href);
        setLinkMenu(null);
        setDiagramMenu(null);
        setFileMenu(fileRef === null
          ? { path: rawPath, rawPath, inWorkspace: false, reveal, x: event.clientX, y: event.clientY }
          : { path: fileRef.path, inWorkspace: true, reveal, x: event.clientX, y: event.clientY });
        return;
      }
    }
    const link = event.target.closest<HTMLAnchorElement>("a.agent-markdown__external-link[data-external-href]");
    if (link !== null && event.currentTarget.contains(link)) {
      const parsed = parseExternalHttpUrl(link.dataset.externalHref ?? link.getAttribute("href") ?? "");
      if (parsed !== null) {
        event.preventDefault();
        event.stopPropagation();
        const title = link.querySelector(".agent-markdown__external-link-label")?.textContent?.trim()
          || link.textContent?.trim()
          || "";
        setFileMenu(null);
        setDiagramMenu(null);
        setLinkMenu({ url: parsed.toString(), title, x: event.clientX, y: event.clientY });
        return;
      }
    }
    const canvas = event.target.closest<HTMLElement>("[data-mermaid-canvas]");
    if (canvas === null || canvas.hidden || canvas.querySelector("svg") === null) return;
    const source = canvas.closest(".agent-markdown__mermaid")?.querySelector("[data-mermaid-source] code")?.textContent;
    if (source === undefined || source === null) return;
    event.preventDefault();
    event.stopPropagation();
    setFileMenu(null);
    setLinkMenu(null);
    setCopyImageError(null);
    setDiagramMenu({ source, x: event.clientX, y: event.clientY });
  };

  const copyExternalLink = async (event: MouseEvent<HTMLElement>): Promise<void> => {
    if (linkMenu === null) return;
    const clipboard = event.currentTarget.ownerDocument.defaultView?.navigator.clipboard ?? navigator.clipboard;
    try {
      await clipboard.writeText(linkMenu.url);
      appMessage.success("已复制链接");
    } catch {
      appMessage.error("无法复制链接");
    }
  };

  const openMenuLinkInSideBrowser = (): void => {
    if (linkMenu === null) return;
    useWorkbenchUiStore.getState().openUrlInSideBrowser(
      linkMenu.title ? { url: linkMenu.url, title: linkMenu.title } : { url: linkMenu.url },
    );
  };

  const openMenuLinkInDefaultBrowser = (): void => {
    if (linkMenu === null) return;
    openExternalUrlInDefaultBrowser(linkMenu.url);
  };

  const copyDiagramImage = async (event: MouseEvent<HTMLElement>): Promise<void> => {
    if (diagramMenu === null) return;
    const menu = diagramMenu;
    const clipboard = event.currentTarget.ownerDocument.defaultView?.navigator.clipboard;
    setCopyingImage(true);
    setCopyImageError(null);
    try {
      if (clipboard?.write === undefined || typeof ClipboardItem === "undefined") throw new Error("Image clipboard is unavailable.");
      // Start the clipboard request in the focused menu document while the click
      // still supplies user activation; PNG rendering can finish asynchronously.
      const image = mermaidToPngDataUrl(menu.source, theme === "dark").then(async (url) => (await fetch(url)).blob());
      await clipboard.write([new ClipboardItem({ "image/png": image })]);
      setDiagramMenu((current) => current === menu ? null : current);
    } catch {
      setCopyImageError("无法复制图表图片，请重试。");
    } finally {
      setCopyingImage(false);
    }
  };

  return (<>
    <div
      ref={bindHost}
      className="agent-markdown"
      data-streaming={streaming ? "true" : undefined}
      {...(streaming ? {} : { dangerouslySetInnerHTML: markup })}
      onClick={handleClick}
      onKeyDown={handleKeyDown}
      onContextMenu={handleContextMenu}
      onLoadCapture={handleFaviconLoadCapture}
      onErrorCapture={handleFaviconErrorCapture}
    />
    {codePreviews.map((preview, index) => createPortal(<HtmlPreviewCard source={{ kind: "code", html: preview.source, language: preview.language }} embedded />, preview.mount, String(index)))}
    {sourceViews.map((view, index) => createPortal(<CodeSourceView source={view.source} language={view.language} />, view.mount, `source:${index}`))}
    {referenceMounts.map((reference, index) => createPortal(inlineReferences[reference.index]?.content, reference.mount, `reference:${index}`))}
    {artifactMounts.map(artifact => createPortal(artifacts.get(artifact.ref), artifact.mount, artifact.ref))}
    {activePreview !== null ? createPortal(<HtmlPreviewCard key={activePreview.source.kind === "file" ? activePreview.source.path : activePreview.source.kind === "code" ? activePreview.source.html : activePreview.source.sourceRef} source={activePreview.source} />, activePreview.mount) : null}
    <WorkspaceFileContextMenu
      ariaLabel="文件引用菜单"
      agentClient={workspaceContext.agentClient}
      onDismiss={() => setFileMenu(null)}
      onOpenFile={workspaceContext.onOpenFile}
      projectId={workspaceContext.projectId}
      projectRootPath={workspaceContext.projectRootPath}
      target={fileMenu}
    />
    <PointMenu point={linkMenu} onDismiss={() => setLinkMenu(null)} aria-label="超链接菜单" className="app-context-menu">
      {() => <>
        <MenuItem onClick={(event) => void copyExternalLink(event)}>
          <Copy aria-hidden="true" size={15} />复制链接
        </MenuItem>
        <MenuItem onClick={openMenuLinkInSideBrowser}>
          <PanelRightOpen aria-hidden="true" size={15} />在侧边浏览器中打开
        </MenuItem>
        <MenuItem onClick={openMenuLinkInDefaultBrowser}>
          <ExternalLink aria-hidden="true" size={15} />在默认浏览器中打开
        </MenuItem>
      </>}
    </PointMenu>
    <PointMenu point={diagramMenu} onDismiss={() => setDiagramMenu(null)} aria-label="Mermaid 图表菜单" className="app-context-menu">
      {() => <>
        <MenuItem closeOnClick={false} disabled={copyingImage} onClick={(event) => void copyDiagramImage(event)}>
          {copyingImage ? <Spinner size={15} /> : <Copy aria-hidden="true" size={15} />}{copyingImage ? "正在复制图片…" : "复制图片"}
        </MenuItem>
        {copyImageError === null ? null : <p role="status" className="px-2 py-1 text-[var(--app-status-danger-fg)]">{copyImageError}</p>}
      </>}
    </PointMenu>
  </>);
}

function isClosedFence(line: string, opening: string): boolean {
  const closing = line.replace(/^[ \t]*(?:>[ \t]?)+/u, "").trim().match(/^(`{3,}|~{3,})$/u)?.[1];
  return closing !== undefined && closing[0] === opening[0] && closing.length >= opening.length;
}

const MARKDOWN_HTML_CACHE_LIMIT = 256;
const MARKDOWN_HTML_CACHE_MAX_LENGTH = 120_000;
const renderedMarkdownHtmlCache = new Map<string, string>();

export function renderAgentMarkdown(content: string, htmlPreview = false, virtualCodeSources = false, referenceKey = "[]", artifactKey = "[]", streaming = false, iconThemeId: IconThemeId = "default"): string {
  const canCache = !streaming && content.length <= MARKDOWN_HTML_CACHE_MAX_LENGTH;
  const cacheKey = canCache
    ? `${htmlPreview ? "1" : "0"}:${virtualCodeSources ? "1" : "0"}:${iconThemeId}:${referenceKey}:${artifactKey}:${content}`
    : "";
  if (canCache) {
    const cached = renderedMarkdownHtmlCache.get(cacheKey);
    if (cached !== undefined) {
      renderedMarkdownHtmlCache.delete(cacheKey);
      renderedMarkdownHtmlCache.set(cacheKey, cached);
      return cached;
    }
  }
  const normalizedContent = normalizeInlineCodeFenceOpenings(content);
  const extracted = extractExplicitImageCaptions(separateMarkdownCallouts(normalizedContent));
  const markdown = normalizeAdjacentBoldTableCaptions(extracted.markdown);
  const html = renderer.render(markdown, {
    markdown,
    streaming,
    htmlPreview,
    virtualCodeSources,
    iconThemeId,
    referenceLabels: JSON.parse(referenceKey),
    artifactRefs: JSON.parse(artifactKey),
    imageCaptions: extracted.captionsByImageIndex,
  }) + (htmlPreview ? '<div data-html-file-preview-slot></div>' : "");
  if (canCache) {
    if (renderedMarkdownHtmlCache.size >= MARKDOWN_HTML_CACHE_LIMIT) {
      const oldestKey = renderedMarkdownHtmlCache.keys().next().value;
      if (oldestKey !== undefined) renderedMarkdownHtmlCache.delete(oldestKey);
    }
    renderedMarkdownHtmlCache.set(cacheKey, html);
  }
  return html;
}
