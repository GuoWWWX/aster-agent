import { EditorView } from "@codemirror/view";

export type SelectionToolbarGeometry = {
  left: number;
  top: number;
  placement: "above" | "below";
};

export type ComposerQuoteSourceKind =
  | "chat"
  | "file"
  | "diff"
  | "browser"
  | "terminal"
  | "selection";

export type ComposerQuotePayload = {
  text: string;
  sourceKind?: ComposerQuoteSourceKind;
  sourceLabel?: string;
  sourceDetail?: string;
  lineRange?: string;
};

export type ComposerQuoteItem = {
  id: string;
  token: string;
  text: string;
  sourceKind: ComposerQuoteSourceKind;
  sourceLabel: string;
  sourceDetail?: string;
  lineRange?: string;
};

export const INLINE_QUOTE_PREFIX = "❝";

export type InlineQuoteRange = {
  quote: ComposerQuoteItem;
  start: number;
  end: number;
};

export type SelectionQuoteMeta = {
  lineRange?: string;
  chatRole?: "user" | "assistant";
};

export type ActiveContainerSelection = {
  text: string;
  rect: DOMRect;
  lineRange?: string;
  chatRole?: "user" | "assistant";
};

const HARD_BLOCKED_SELECTION_SELECTOR =
  'input, textarea, .xterm, [data-selection-ignore="true"]';

const EDITABLE_SELECTION_SELECTOR =
  'input, textarea, [contenteditable="true"], [contenteditable=""], .cm-editor, .xterm, [data-selection-ignore="true"]';

const DEFAULT_SOURCE_LABELS: Record<ComposerQuoteSourceKind, string> = {
  chat: "当前对话",
  file: "文件",
  diff: "文件变更",
  browser: "内置浏览器",
  terminal: "终端输出",
  selection: "选中内容",
};

/** Extracts the base filename from a relative or absolute path. */
export function fileBaseName(filePath: string): string {
  const trimmed = filePath.trim();
  if (trimmed.length === 0) return "";
  return trimmed.split(/[\\/]/u).filter(Boolean).at(-1) ?? trimmed;
}

/** Resolves a concise display label for a managed browser page selection. */
export function formatBrowserSourceLabel(pageTitle: string, pageUrl: string): string {
  const title = pageTitle.trim();
  if (title.length > 0) return title;
  const rawUrl = pageUrl.trim();
  if (rawUrl.length > 0) {
    try {
      const host = new URL(rawUrl).hostname;
      if (host.length > 0) return host;
    } catch {
      return rawUrl;
    }
  }
  return DEFAULT_SOURCE_LABELS.browser;
}

/** Normalizes and truncates quoted text for single-line Tag previews in the composer. */
export function formatQuotePreviewSnippet(text: string, maxChars = 44): string {
  const collapsed = text.replace(/\s+/gu, " ").trim();
  if (collapsed.length <= maxChars) return collapsed;
  return `${collapsed.slice(0, Math.max(1, maxChars - 1)).trimEnd()}…`;
}

function sanitizeInlineQuoteSegment(value: string): string {
  return value.replace(/\s+/gu, " ").replaceAll(INLINE_QUOTE_PREFIX, "“").trim();
}

/** Formats a concise source attribution title (with optional line range) for an inline quote Tag. */
export function formatQuoteSourceTitle(
  quote: Pick<ComposerQuoteItem, "sourceLabel" | "lineRange">,
): string {
  const baseLabel = sanitizeInlineQuoteSegment(quote.sourceLabel);
  const lineRange = quote.lineRange ? sanitizeInlineQuoteSegment(quote.lineRange) : "";
  const combined = lineRange.length > 0 ? `${baseLabel} ${lineRange}`.trim() : baseLabel;
  return formatQuotePreviewSnippet(combined, 28);
}

/** Builds the single-line inline token displayed inside the composer textarea for a quote item. */
export function formatInlineQuoteToken(
  quote: Pick<ComposerQuoteItem, "text" | "sourceLabel" | "lineRange">,
  suffixIndex?: number,
): string {
  const rawSourceTitle = formatQuoteSourceTitle(quote);
  const sourceTitle = suffixIndex !== undefined && suffixIndex > 1
    ? `${rawSourceTitle} (${suffixIndex})`
    : rawSourceTitle;
  const snippet = sanitizeInlineQuoteSegment(formatQuotePreviewSnippet(quote.text, 22));
  if (sourceTitle.length > 0 && snippet.length > 0) {
    return `${INLINE_QUOTE_PREFIX}${sourceTitle} · “${snippet}”`;
  }
  return `${INLINE_QUOTE_PREFIX}“${snippet || sourceTitle}”`;
}

/** Builds a normalized composer quote Tag item from a quote payload, or null when blank. */
export function buildComposerQuoteItem(
  input: ComposerQuotePayload,
  existingTokens?: readonly string[],
): ComposerQuoteItem | null {
  const normalizedText = input.text.replace(/\r\n?/gu, "\n").trim();
  if (normalizedText.length === 0) return null;
  const sourceKind = input.sourceKind ?? "selection";
  const label = input.sourceLabel?.trim();
  const detail = input.sourceDetail?.trim();
  const lineRange = input.lineRange?.trim();
  const resolvedLabel = label !== undefined && label.length > 0 ? label : DEFAULT_SOURCE_LABELS[sourceKind];
  const taken = existingTokens ? new Set(existingTokens) : null;
  let suffix = 1;
  const tokenPayload = {
    text: normalizedText,
    sourceLabel: resolvedLabel,
    ...(lineRange !== undefined && lineRange.length > 0 ? { lineRange } : {}),
  };
  let token = formatInlineQuoteToken(tokenPayload);
  while (taken !== null && taken.has(token)) {
    suffix += 1;
    token = formatInlineQuoteToken(tokenPayload, suffix);
  }
  return {
    id: crypto.randomUUID(),
    token,
    text: normalizedText,
    sourceKind,
    sourceLabel: resolvedLabel,
    ...(detail !== undefined && detail.length > 0 ? { sourceDetail: detail } : {}),
    ...(lineRange !== undefined && lineRange.length > 0 ? { lineRange } : {}),
  };
}

/** Finds non-overlapping character ranges of inline quote tokens inside composer text in document order. */
export function findInlineQuoteRanges(
  value: string,
  quotes: readonly ComposerQuoteItem[],
): InlineQuoteRange[] {
  if (value.length === 0 || quotes.length === 0) return [];
  const candidates = quotes.filter((quote) => quote.token.length > 0);
  if (candidates.length === 0) return [];
  const ranges: InlineQuoteRange[] = [];
  const consumedIds = new Set<string>();
  let cursor = value.indexOf(INLINE_QUOTE_PREFIX);
  while (cursor !== -1 && consumedIds.size < candidates.length) {
    let bestMatch: ComposerQuoteItem | null = null;
    for (const quote of candidates) {
      if (consumedIds.has(quote.id)) continue;
      if (value.startsWith(quote.token, cursor)) {
        if (bestMatch === null || quote.token.length > bestMatch.token.length) {
          bestMatch = quote;
        }
      }
    }
    if (bestMatch !== null) {
      consumedIds.add(bestMatch.id);
      const end = cursor + bestMatch.token.length;
      ranges.push({ quote: bestMatch, start: cursor, end });
      cursor = value.indexOf(INLINE_QUOTE_PREFIX, end);
    } else {
      cursor = value.indexOf(INLINE_QUOTE_PREFIX, cursor + 1);
    }
  }
  return ranges;
}

function buildComposerQuoteHeader(quote: ComposerQuoteItem): string | null {
  switch (quote.sourceKind) {
    case "chat": {
      const detail = quote.sourceDetail?.trim();
      const label = quote.sourceLabel.trim();
      if (detail && label && detail !== label) {
        return `> 引用自对话「${detail}」（${label}）`;
      }
      return `> 引用自对话「${detail || label}」`;
    }
    case "file": {
      const pathOrName = quote.sourceDetail || quote.sourceLabel;
      const loc = quote.lineRange ? `（${quote.lineRange}）` : "";
      return `> 引用自文件 \`${pathOrName}\`${loc}`;
    }
    case "diff": {
      const pathOrName = quote.sourceDetail || quote.sourceLabel;
      const loc = quote.lineRange ? `（${quote.lineRange}）` : "";
      return `> 引用自文件变更 \`${pathOrName}\`${loc}`;
    }
    case "browser": {
      const urlSuffix = quote.sourceDetail ? `（${quote.sourceDetail}）` : "";
      return `> 引用自浏览器「${quote.sourceLabel}」${urlSuffix}`;
    }
    case "terminal":
      return `> 引用自终端输出 \`${quote.sourceLabel}\``;
    case "selection":
      return quote.sourceLabel.length > 0 && quote.sourceLabel !== DEFAULT_SOURCE_LABELS.selection
        ? `> 引用自 \`${quote.sourceLabel}\``
        : null;
  }
}

/** Formats one structured quote Tag into an attributed Markdown blockquote for submission. */
export function formatComposerQuoteBlock(quote: ComposerQuoteItem): string {
  const normalized = quote.text.replace(/\r\n?/gu, "\n").trim();
  if (normalized.length === 0) return "";
  const quotedLines = normalized
    .split("\n")
    .map((line) => (line.trim().length > 0 ? `> ${line}` : ">"));
  const header = buildComposerQuoteHeader(quote);
  return header === null
    ? quotedLines.join("\n")
    : [header, ">", ...quotedLines].join("\n");
}

/** Serializes draft quote Tags together with user prompt text, expanding inline quote tokens in-place. */
export function formatComposerQuotesForSubmit(
  quotes: readonly ComposerQuoteItem[],
  draftText: string,
): string {
  const matchedRanges = findInlineQuoteRanges(draftText, quotes);
  const matchedIds = new Set(matchedRanges.map((range) => range.quote.id));
  const detachedBlocks = quotes
    .filter((quote) => !matchedIds.has(quote.id))
    .map((quote) => formatComposerQuoteBlock(quote))
    .filter((block) => block.length > 0);

  if (matchedRanges.length === 0) {
    const trimmedDraft = draftText.trim();
    if (detachedBlocks.length === 0) return trimmedDraft;
    return trimmedDraft.length === 0
      ? detachedBlocks.join("\n\n")
      : `${detachedBlocks.join("\n\n")}\n\n${trimmedDraft}`;
  }

  const inlineSegments: string[] = [];
  let cursor = 0;
  for (const range of matchedRanges) {
    const before = draftText.slice(cursor, range.start).trim();
    if (before.length > 0) inlineSegments.push(before);
    const block = formatComposerQuoteBlock(range.quote);
    if (block.length > 0) inlineSegments.push(block);
    cursor = range.end;
  }
  const tail = draftText.slice(cursor).trim();
  if (tail.length > 0) inlineSegments.push(tail);

  return [...detachedBlocks, ...inlineSegments].join("\n\n");
}

const MAX_COMPOSER_INLINE_QUOTES = 8;

/** Inserts a normalized inline quote token into composer draft text at the current cursor/selection. */
export function insertInlineQuoteIntoDraft({
  draftText,
  quotes,
  payload,
  selectionStart,
  selectionEnd,
}: {
  draftText: string;
  quotes: readonly ComposerQuoteItem[];
  payload: ComposerQuotePayload;
  selectionStart: number;
  selectionEnd: number;
}): {
  status: "inserted" | "duplicate" | "limit" | "empty";
  nextText: string;
  nextQuotes: ComposerQuoteItem[];
  nextCaret: number;
} {
  const existingRanges = findInlineQuoteRanges(draftText, quotes);
  const clampedStart = Math.max(0, Math.min(selectionStart, draftText.length));
  const clampedEnd = Math.max(0, Math.min(selectionEnd, draftText.length));
  let safeStart = Math.min(clampedStart, clampedEnd);
  let safeEnd = Math.max(clampedStart, clampedEnd);

  if (safeStart === safeEnd) {
    const containing = existingRanges.find((range) => safeStart > range.start && safeStart < range.end);
    if (containing !== undefined) {
      safeStart = safeStart - containing.start <= containing.end - safeStart
        ? containing.start
        : containing.end;
      safeEnd = safeStart;
    }
  } else {
    for (const range of existingRanges) {
      if (range.start < safeStart && safeStart < range.end) safeStart = range.start;
      if (range.start < safeEnd && safeEnd < range.end) safeEnd = range.end;
    }
  }

  const survivingQuotes = existingRanges.length === 0
    ? [...quotes]
    : existingRanges
      .filter((range) => range.end <= safeStart || range.start >= safeEnd)
      .map((range) => range.quote);

  const quoteItem = buildComposerQuoteItem(
    payload,
    survivingQuotes.map((quote) => quote.token),
  );
  if (quoteItem === null) {
    return {
      status: "empty",
      nextText: draftText,
      nextQuotes: [...quotes],
      nextCaret: clampedEnd,
    };
  }

  const duplicate = survivingQuotes.find(
    (item) =>
      item.sourceKind === quoteItem.sourceKind
      && item.sourceLabel === quoteItem.sourceLabel
      && item.sourceDetail === quoteItem.sourceDetail
      && item.lineRange === quoteItem.lineRange
      && item.text === quoteItem.text,
  );
  if (duplicate !== undefined) {
    const duplicateRange = existingRanges.find((range) => range.quote.id === duplicate.id);
    const nextCaret = duplicateRange !== undefined
      ? duplicateRange.end + (draftText[duplicateRange.end] === " " ? 1 : 0)
      : clampedEnd;
    return {
      status: "duplicate",
      nextText: draftText,
      nextQuotes: [...quotes],
      nextCaret,
    };
  }

  if (survivingQuotes.length >= MAX_COMPOSER_INLINE_QUOTES) {
    return {
      status: "limit",
      nextText: draftText,
      nextQuotes: [...quotes],
      nextCaret: clampedEnd,
    };
  }

  const prefix = draftText.slice(0, safeStart);
  const suffix = draftText.slice(safeEnd);
  const leadingSpace = prefix.length > 0 && !/\s$/u.test(prefix) ? " " : "";
  const trailingSpace = suffix.length === 0 ? " " : (!/^\s/u.test(suffix) ? " " : "");
  const insertion = `${leadingSpace}${quoteItem.token}${trailingSpace}`;
  const nextText = `${prefix}${insertion}${suffix}`;
  return {
    status: "inserted",
    nextText,
    nextQuotes: [...survivingQuotes, quoteItem],
    nextCaret: prefix.length + insertion.length,
  };
}

/** Formats selected text into a clean Markdown blockquote snippet for the composer. */
export function formatQuotedSnippet(text: string, sourceLabel?: string): string {
  const normalized = text.replace(/\r\n?/gu, "\n").trim();
  if (normalized.length === 0) return "";
  const quotedLines = normalized
    .split("\n")
    .map((line) => (line.trim().length > 0 ? `> ${line}` : ">"));
  const header = sourceLabel !== undefined && sourceLabel.trim().length > 0
    ? [`> 引用自 \`${sourceLabel.trim()}\``, ">"]
    : [];
  return `${[...header, ...quotedLines].join("\n")}\n\n`;
}

/** Appends a formatted quote snippet after existing composer draft text with clear spacing. */
export function appendQuoteToDraft(currentDraft: string, quoteBlock: string): string {
  if (quoteBlock.length === 0) return currentDraft;
  if (currentDraft.trim().length === 0) return quoteBlock;
  const separator = currentDraft.endsWith("\n\n")
    ? ""
    : currentDraft.endsWith("\n")
      ? "\n"
      : "\n\n";
  return `${currentDraft}${separator}${quoteBlock}`;
}

/** Returns true when a DOM node lives inside an editable surface or ignored region. */
export function isEditableSelectionTarget(
  node: Node | null,
  options?: { allowCodeMirror?: boolean },
): boolean {
  if (node === null) return false;
  const element = node instanceof Element ? node : node.parentElement;
  if (element === null) return false;
  if (element.closest(HARD_BLOCKED_SELECTION_SELECTOR) !== null) return true;
  if (options?.allowCodeMirror && element.closest(".cm-editor") !== null) {
    return false;
  }
  return element.closest(EDITABLE_SELECTION_SELECTOR) !== null;
}

function readCodeMirrorSelection(
  node: Node | null,
): { text: string; lineRange?: string } | null {
  const element = node instanceof Element ? node : node?.parentElement ?? null;
  const cmEditor = element?.closest<HTMLElement>(".cm-editor") ?? null;
  if (cmEditor === null) return null;
  try {
    const view = EditorView.findFromDOM(cmEditor);
    if (view === null) return null;
    const main = view.state.selection.main;
    if (main.empty) return null;
    const sliced = view.state.sliceDoc(main.from, main.to).trim();
    if (sliced.length === 0) return null;
    const startLine = view.state.doc.lineAt(main.from).number;
    const adjustedTo =
      main.to > main.from && view.state.sliceDoc(main.to - 1, main.to) === "\n"
        ? main.to - 1
        : main.to;
    const endLine = view.state.doc.lineAt(Math.max(main.from, adjustedTo)).number;
    const lineRange = startLine === endLine ? `L${startLine}` : `L${startLine}-L${endLine}`;
    return { text: sliced, lineRange };
  } catch {
    return null;
  }
}

/** Reads the current non-empty selection only if both ends stay inside `container` and allowed regions. */
export function readContainerSelection(
  container: HTMLElement | null,
  options?: { allowCodeMirror?: boolean },
): ActiveContainerSelection | null {
  if (container === null) return null;
  const view = container.ownerDocument.defaultView;
  const selection = view?.getSelection();
  if (selection === null || selection === undefined || selection.isCollapsed || selection.rangeCount === 0) {
    return null;
  }
  if (
    !container.contains(selection.anchorNode)
    || !container.contains(selection.focusNode)
    || isEditableSelectionTarget(selection.anchorNode, options)
    || isEditableSelectionTarget(selection.focusNode, options)
  ) {
    return null;
  }
  const cmSelection = options?.allowCodeMirror ? readCodeMirrorSelection(selection.anchorNode) : null;
  const text = cmSelection?.text ?? selection.toString().trim();
  if (text.length === 0) return null;
  const range = selection.getRangeAt(0);
  let rect = range.getBoundingClientRect();
  if (rect.width <= 0 && rect.height <= 0) {
    const firstClientRect = Array.from(range.getClientRects()).find(
      (candidate) => candidate.width > 0 || candidate.height > 0,
    );
    if (firstClientRect === undefined) return null;
    rect = firstClientRect;
  }
  const start = range.startContainer instanceof Element ? range.startContainer : range.startContainer.parentElement;
  const end = range.endContainer instanceof Element ? range.endContainer : range.endContainer.parentElement;
  const startRole = start?.closest<HTMLElement>("[data-role]")?.dataset.role;
  const endRole = end?.closest<HTMLElement>("[data-role]")?.dataset.role;
  // A mixed selection cannot be attributed entirely to the person who started dragging.
  const chatRole = startRole === endRole && (startRole === "user" || startRole === "assistant") ? startRole : undefined;
  const first = start?.closest<HTMLElement>("[data-quote-location]")?.dataset.quoteLocation;
  const last = end?.closest<HTMLElement>("[data-quote-location]")?.dataset.quoteLocation;
  const location = cmSelection?.lineRange ?? (first && last ? first === last ? first : `${first} – ${last}` : undefined);
  return {
    text,
    rect,
    ...(location === undefined ? {} : { lineRange: location }),
    ...(chatRole === undefined ? {} : { chatRole }),
  };
}

/** Places the floating selection toolbar centered above the selection, flipping below near top edge. */
export function computeSelectionToolbarPosition(
  rect: Pick<DOMRect, "left" | "right" | "top" | "bottom" | "width">,
  viewport: { width: number; height: number },
  toolbarSize: { width: number; height: number },
): SelectionToolbarGeometry {
  const margin = 8;
  const gap = 8;
  const centeredLeft = rect.left + rect.width / 2 - toolbarSize.width / 2;
  const maxLeft = Math.max(margin, viewport.width - toolbarSize.width - margin);
  const left = Math.min(maxLeft, Math.max(margin, centeredLeft));

  const placeBelow = rect.top < toolbarSize.height + gap * 2;
  const rawTop = placeBelow ? rect.bottom + gap : rect.top - toolbarSize.height - gap;
  const maxTop = Math.max(margin, viewport.height - toolbarSize.height - margin);
  const top = Math.min(maxTop, Math.max(margin, rawTop));

  return {
    left: Math.round(left),
    top: Math.round(top),
    placement: placeBelow ? "below" : "above",
  };
}

export type ParsedUserMessageQuote = {
  body: string;
  filePath?: string | undefined;
  meta?: string | undefined;
  metaTooltip?: string | undefined;
  sourceKind: ComposerQuoteSourceKind;
  title: string;
  tooltip?: string | undefined;
};

export type UserMessageSegment =
  | { kind: "text"; text: string }
  | { kind: "quote"; quote: ParsedUserMessageQuote };

const CHAT_QUOTE_HEADER_RE = /^>\s*引用自对话「([^」]+)」(?:（([^）]+)）)?\s*$/u;
const FILE_QUOTE_HEADER_RE = /^>\s*引用自文件 `([^`]+)`(?:（([^）]+)）)?\s*$/u;
const DIFF_QUOTE_HEADER_RE = /^>\s*引用自文件变更 `([^`]+)`(?:（([^）]+)）)?\s*$/u;
const BROWSER_QUOTE_HEADER_RE = /^>\s*引用自浏览器「([^」]+)」(?:（([^）]+)）)?\s*$/u;
const TERMINAL_QUOTE_HEADER_RE = /^>\s*引用自终端输出 `([^`]+)`\s*$/u;
const SELECTION_QUOTE_HEADER_RE = /^>\s*引用自 `([^`]+)`\s*$/u;
const FENCE_MARKER_RE = /^ {0,3}(`{3,}|~{3,})(.*)$/u;

function parseComposerQuoteHeader(line: string): Omit<ParsedUserMessageQuote, "body"> | null {
  const chatMatch = CHAT_QUOTE_HEADER_RE.exec(line);
  if (chatMatch !== null) {
    const title = (chatMatch[1] ?? "").trim();
    if (title.length === 0) return null;
    const rawMeta = chatMatch[2]?.trim();
    const cleanedMeta = rawMeta?.replace(/^对话\s*·\s*/u, "").trim();
    const meta = cleanedMeta && cleanedMeta.length > 0 && !title.includes(cleanedMeta)
      ? cleanedMeta
      : undefined;
    return { sourceKind: "chat", title, meta };
  }

  const fileMatch = FILE_QUOTE_HEADER_RE.exec(line);
  if (fileMatch !== null) {
    const rawPath = (fileMatch[1] ?? "").trim();
    if (rawPath.length === 0) return null;
    const title = fileBaseName(rawPath) || rawPath;
    const meta = fileMatch[2]?.trim();
    return {
      sourceKind: "file",
      title,
      filePath: rawPath,
      tooltip: rawPath !== title ? rawPath : undefined,
      meta: meta && meta.length > 0 ? meta : undefined,
    };
  }

  const diffMatch = DIFF_QUOTE_HEADER_RE.exec(line);
  if (diffMatch !== null) {
    const rawPath = (diffMatch[1] ?? "").trim();
    if (rawPath.length === 0) return null;
    const title = fileBaseName(rawPath) || rawPath;
    const rawMeta = diffMatch[2]?.trim();
    return {
      sourceKind: "diff",
      title,
      filePath: rawPath,
      tooltip: rawPath !== title ? rawPath : undefined,
      meta: rawMeta && rawMeta.length > 0 ? rawMeta : "文件变更",
    };
  }

  const browserMatch = BROWSER_QUOTE_HEADER_RE.exec(line);
  if (browserMatch !== null) {
    const title = (browserMatch[1] ?? "").trim();
    if (title.length === 0) return null;
    const rawUrl = browserMatch[2]?.trim();
    let meta: string | undefined;
    let metaTooltip: string | undefined;
    if (rawUrl && rawUrl.length > 0) {
      metaTooltip = rawUrl;
      try {
        meta = new URL(rawUrl).hostname || rawUrl;
      } catch {
        meta = rawUrl;
      }
    }
    return { sourceKind: "browser", title, meta, metaTooltip };
  }

  const terminalMatch = TERMINAL_QUOTE_HEADER_RE.exec(line);
  if (terminalMatch !== null) {
    const title = (terminalMatch[1] ?? "").trim();
    if (title.length === 0) return null;
    return { sourceKind: "terminal", title };
  }

  const selectionMatch = SELECTION_QUOTE_HEADER_RE.exec(line);
  if (selectionMatch !== null) {
    const title = (selectionMatch[1] ?? "").trim();
    if (title.length === 0) return null;
    return { sourceKind: "selection", title };
  }

  return null;
}

/** Parses serialized attributed quote blocks (`> 引用自...`) in sent user messages into structured segments. */
export function parseUserMessageQuoteSegments(content: string): UserMessageSegment[] | null {
  if (!content.includes(">") || !content.includes("引用自")) return null;

  const lines = content.split(/\r?\n/u);
  const segments: UserMessageSegment[] = [];
  let textLines: string[] = [];
  let quoteCount = 0;
  let activeFence: { char: string; length: number } | null = null;

  const flushText = (): void => {
    let start = 0;
    let end = textLines.length;
    while (start < end && textLines[start]!.trim().length === 0) start += 1;
    while (end > start && textLines[end - 1]!.trim().length === 0) end -= 1;
    if (start < end) {
      segments.push({ kind: "text", text: textLines.slice(start, end).join("\n") });
    }
    textLines = [];
  };

  for (let index = 0; index < lines.length; index += 1) {
    const line = lines[index]!;
    const fenceMatch = FENCE_MARKER_RE.exec(line);
    if (activeFence !== null) {
      if (
        fenceMatch !== null
        && fenceMatch[1]![0] === activeFence.char
        && fenceMatch[1]!.length >= activeFence.length
        && (fenceMatch[2] ?? "").trim().length === 0
      ) {
        activeFence = null;
      }
      textLines.push(line);
      continue;
    }

    if (fenceMatch !== null) {
      const marker = fenceMatch[1]!;
      const rest = fenceMatch[2] ?? "";
      if (marker[0] !== "`" || !rest.includes("`")) {
        activeFence = { char: marker[0]!, length: marker.length };
      }
      textLines.push(line);
      continue;
    }

    const header = parseComposerQuoteHeader(line);
    if (header !== null) {
      const bodyLines: string[] = [];
      let nextIndex = index + 1;
      while (nextIndex < lines.length) {
        const candidate = lines[nextIndex]!;
        if (!candidate.startsWith(">")) break;
        bodyLines.push(candidate.startsWith("> ") ? candidate.slice(2) : candidate.slice(1));
        nextIndex += 1;
      }
      let bodyStart = 0;
      let bodyEnd = bodyLines.length;
      while (bodyStart < bodyEnd && bodyLines[bodyStart]!.trim().length === 0) bodyStart += 1;
      while (bodyEnd > bodyStart && bodyLines[bodyEnd - 1]!.trim().length === 0) bodyEnd -= 1;

      if (bodyStart < bodyEnd) {
        flushText();
        segments.push({
          kind: "quote",
          quote: {
            ...header,
            body: bodyLines.slice(bodyStart, bodyEnd).join("\n"),
          },
        });
        quoteCount += 1;
        index = nextIndex - 1;
        continue;
      }
    }

    textLines.push(line);
  }

  if (quoteCount === 0) return null;
  flushText();
  return segments;
}
