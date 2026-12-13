import { useCallback, useLayoutEffect, useMemo, useRef, type ReactNode, type RefObject, type TextareaHTMLAttributes } from "react";
import { tokenizeComposerMarkdown, type ComposerMarkdownToken, type ComposerMarkdownTokenKind } from "./composer-markdown-highlight.js";
import { findAtomicQuoteRangeContaining, referenceDeletionRange, type ComposerReferenceRange } from "./composer-reference-ranges.js";

type OverlaySegment =
  | { type: "highlight"; start: number; end: number; range: ComposerReferenceRange }
  | { type: "markdown"; start: number; end: number; kind: ComposerMarkdownTokenKind };

function buildOverlaySegments(
  highlights: readonly ComposerReferenceRange[],
  markdownTokens: readonly ComposerMarkdownToken[],
): OverlaySegment[] {
  if (markdownTokens.length === 0) {
    return highlights.map((range) => ({ type: "highlight", start: range.start, end: range.end, range }));
  }
  const segments: OverlaySegment[] = highlights.map((range) => ({
    type: "highlight",
    start: range.start,
    end: range.end,
    range,
  }));
  let highlightIndex = 0;
  for (const token of markdownTokens) {
    let cursor = token.start;
    while (highlightIndex < highlights.length && highlights[highlightIndex]!.end <= cursor) {
      highlightIndex += 1;
    }
    let probe = highlightIndex;
    while (probe < highlights.length && highlights[probe]!.start < token.end) {
      const blocker = highlights[probe]!;
      if (blocker.start > cursor) {
        segments.push({ type: "markdown", start: cursor, end: blocker.start, kind: token.kind });
      }
      cursor = Math.max(cursor, blocker.end);
      if (cursor >= token.end) break;
      probe += 1;
    }
    if (cursor < token.end) {
      segments.push({ type: "markdown", start: cursor, end: token.end, kind: token.kind });
    }
  }
  segments.sort((a, b) => a.start - b.start);
  return segments;
}

export type QueryTextareaLayoutMetrics = {
  clientWidth: number;
  displayValue: string;
  font: string;
  isWrapped: boolean;
  scrollHeight: number;
};

/** Native editing with inline query/reference colors and atomic reference deletion. */
export function QueryTextarea({ enableMarkdownHighlight = false, minHeight = 58, mirrorClassName = "px-3 pt-2.5 pb-[5px] leading-[18px]", query, references = [], onLayoutMetricsChange, onReferenceDelete, renderReferenceIcon, onValueChange, textareaRef, value, onScroll, onKeyDown, onClick, ...props }: {
  enableMarkdownHighlight?: boolean;
  minHeight?: number;
  mirrorClassName?: string;
  query: { start: number; end: number } | null;
  references?: readonly ComposerReferenceRange[];
  onLayoutMetricsChange?: ((metrics: QueryTextareaLayoutMetrics) => void) | undefined;
  onReferenceDelete?: (range: ComposerReferenceRange) => void;
  renderReferenceIcon?: (range: ComposerReferenceRange) => ReactNode;
  onValueChange?: (value: string, caret: number) => void;
  textareaRef: RefObject<HTMLTextAreaElement | null>;
  value: string;
} & Omit<TextareaHTMLAttributes<HTMLTextAreaElement>, "value">) {
  const mirrorRef = useRef<HTMLDivElement>(null);
  const onLayoutMetricsChangeRef = useRef(onLayoutMetricsChange);
  useLayoutEffect(() => {
    onLayoutMetricsChangeRef.current = onLayoutMetricsChange;
  }, [onLayoutMetricsChange]);
  const icons = new Map(references.filter((range) => query === null || range.end <= query.start || range.start >= query.end)
    .map((range) => [range.start, renderReferenceIcon?.(range)] as const).filter((entry) => entry[1] != null));
  // One full-width space replaces one prefix character, retaining all selection offsets.
  const displayValue = value.split("").map((character, index) => icons.has(index) ? "\u3000" : character).join("");
  const highlights: ComposerReferenceRange[] = [];
  for (const range of [...references, ...(query === null ? [] : [query])].sort((a, b) => a.start - b.start)) {
    const previous = highlights.at(-1);
    if (previous !== undefined && range.start < previous.end) previous.end = Math.max(previous.end, range.end);
    else highlights.push({ ...range });
  }
  const markdownTokens = useMemo(
    () => (enableMarkdownHighlight ? tokenizeComposerMarkdown(value) : []),
    [enableMarkdownHighlight, value],
  );
  const overlaySegments = buildOverlaySegments(highlights, markdownTokens);
  const hasOverlay = overlaySegments.length > 0;
  const syncMirror = useCallback((): void => {
    const input = textareaRef.current;
    const mirror = mirrorRef.current;
    if (input === null || mirror === null) return;
    mirror.style.width = `${input.clientWidth}px`;
    mirror.style.height = `${input.clientHeight}px`;
    mirror.scrollTop = input.scrollTop;
    mirror.scrollLeft = input.scrollLeft;
  }, [textareaRef]);
  const resizeTextarea = useCallback((): void => {
    const input = textareaRef.current;
    if (input !== null) {
      input.style.height = "auto";
      const computedStyle = window.getComputedStyle(input);
      const parsedMax = Number.parseFloat(computedStyle.maxHeight);
      const maxHeight = Number.isFinite(parsedMax) && parsedMax > 0 ? parsedMax : 360;
      const contentScrollHeight = input.scrollHeight;
      const nextHeight = Math.min(Math.max(contentScrollHeight, minHeight), maxHeight);
      input.style.height = `${nextHeight}px`;

      const lineHeight = Number.parseFloat(computedStyle.lineHeight) || 22;
      const paddingTop = Number.parseFloat(computedStyle.paddingTop) || 0;
      const paddingBottom = Number.parseFloat(computedStyle.paddingBottom) || 0;
      const singleLineHeight = lineHeight + paddingTop + paddingBottom;
      const font = computedStyle.font || `${computedStyle.fontWeight} ${computedStyle.fontSize} ${computedStyle.fontFamily}`.trim();
      onLayoutMetricsChangeRef.current?.({
        clientWidth: input.clientWidth,
        displayValue,
        font,
        isWrapped: contentScrollHeight > singleLineHeight + 4,
        scrollHeight: contentScrollHeight,
      });
    }
    syncMirror();
  }, [displayValue, minHeight, syncMirror, textareaRef]);
  useLayoutEffect(() => {
    resizeTextarea();
  }, [displayValue, hasOverlay, mirrorClassName, resizeTextarea]);
  useLayoutEffect(() => {
    const input = textareaRef.current;
    if (input === null || typeof ResizeObserver === "undefined") return;
    let lastWidth = input.clientWidth;
    const observer = new ResizeObserver(() => {
      const width = input.clientWidth;
      if (Math.abs(width - lastWidth) >= 1) {
        lastWidth = width;
        resizeTextarea();
        return;
      }
      syncMirror();
    });
    observer.observe(input);
    return () => observer.disconnect();
  }, [resizeTextarea, syncMirror, textareaRef]);
  return <div className="relative">
    {!hasOverlay ? null : <div aria-hidden="true" ref={mirrorRef}
      className={`pointer-events-none absolute left-0 top-0 overflow-hidden whitespace-pre-wrap break-words text-[length:var(--app-font-size-body)] text-[var(--app-foreground)] ${mirrorClassName}`}>
      {overlaySegments.map((segment, index) => <span key={`${segment.type === "highlight" ? (segment.range.kind ?? "ref") : `md-${segment.kind}`}-${segment.start}`}>
        {value.slice(overlaySegments[index - 1]?.end ?? 0, segment.start)}
        {segment.type === "highlight" ? (
          <span
            className={segment.range.kind === "quote" ? "composer-inline-quote-tag" : "text-[var(--app-accent)]"}
            data-composer-query={segment.range.kind === "quote" ? undefined : "true"}
            data-composer-quote-tag={segment.range.kind === "quote" ? "true" : undefined}
            title={segment.range.quotePreview}
            data-source-kind={segment.range.kind === "quote" ? (segment.range.sourceKind ?? "selection") : undefined}>
            {icons.has(segment.range.start) ? <><span className="relative" data-composer-reference-icon>
              <span className="invisible">{"\u3000"}</span>
              <span className="absolute inset-0 inline-flex items-center justify-center">{icons.get(segment.range.start)}</span>
            </span>{value.slice(segment.range.start + 1, segment.range.end)}</> : value.slice(segment.range.start, segment.range.end)}
          </span>
        ) : (
          <span
            className={`query-textarea__md query-textarea__md--${segment.kind}`}
            data-composer-markdown={segment.kind}
          >
            {value.slice(segment.start, segment.end)}
          </span>
        )}
      </span>)}{value.slice(overlaySegments.at(-1)?.end ?? 0)}{"\u200b"}
    </div>}
    <textarea {...props} ref={textareaRef} value={displayValue} data-query-active={hasOverlay ? "true" : undefined}
      onChange={(event) => {
        if (onValueChange === undefined) { props.onChange?.(event); return; }
        const next = event.currentTarget.value;
        let start = 0;
        while (start < displayValue.length && start < next.length && displayValue[start] === next[start]) start++;
        let end = displayValue.length;
        let nextEnd = next.length;
        while (end > start && nextEnd > start && displayValue[end - 1] === next[nextEnd - 1]) { end--; nextEnd--; }
        onValueChange(value.slice(0, start) + next.slice(start, nextEnd) + value.slice(end), event.currentTarget.selectionStart);
      }}
      onCopy={(event) => {
        if (icons.size === 0) { props.onCopy?.(event); return; }
        event.preventDefault();
        event.clipboardData.setData("text/plain", value.slice(event.currentTarget.selectionStart, event.currentTarget.selectionEnd));
      }}
      onCut={(event) => {
        if (icons.size === 0 || onValueChange === undefined) { props.onCut?.(event); return; }
        event.preventDefault();
        const { selectionStart: start, selectionEnd: end } = event.currentTarget;
        event.clipboardData.setData("text/plain", value.slice(start, end));
        if (!props.readOnly && !props.disabled) onValueChange(value.slice(0, start) + value.slice(end), start);
      }}
      onClick={(event) => {
        const target = event.currentTarget;
        if (target.selectionStart === target.selectionEnd) {
          const hit = findAtomicQuoteRangeContaining(target.selectionStart, references);
          if (hit !== null) {
            const midpoint = hit.start + (hit.end - hit.start) / 2;
            const snapOffset = target.selectionStart <= midpoint ? hit.start : hit.end;
            target.setSelectionRange(snapOffset, snapOffset);
          }
        }
        onClick?.(event);
      }}
      onKeyDown={(event) => {
        const target = event.currentTarget;
        if (!event.nativeEvent.isComposing && !props.readOnly && !props.disabled
          && onReferenceDelete !== undefined && (event.key === "Backspace" || event.key === "Delete")) {
          let range = referenceDeletionRange(references, target.selectionStart,
            target.selectionEnd, event.key === "Backspace");
          const caret = target.selectionStart;
          if (range === null && event.key === "Backspace" && caret === target.selectionEnd
            && value[caret - 1] === " " && references.some((reference) => reference.end === caret - 1)) {
            const reference = references.find((candidate) => candidate.end === caret - 1);
            if (reference !== undefined) range = { ...reference, end: caret };
          }
          if (range !== null) {
            event.preventDefault();
            onReferenceDelete(range);
            return;
          }
        }
        if (!event.nativeEvent.isComposing && !event.altKey && !event.ctrlKey && !event.metaKey
          && (event.key === "ArrowLeft" || event.key === "ArrowRight")
          && target.selectionStart === target.selectionEnd) {
          const caret = target.selectionStart;
          if (event.key === "ArrowLeft") {
            const hit = references.find((range) =>
              range.kind === "quote" && (caret === range.end || (caret > range.start && caret < range.end)));
            if (hit !== undefined) {
              event.preventDefault();
              if (event.shiftKey) target.setSelectionRange(hit.start, caret, "backward");
              else target.setSelectionRange(hit.start, hit.start);
              onKeyDown?.(event);
              return;
            }
          } else {
            const hit = references.find((range) =>
              range.kind === "quote" && (caret === range.start || (caret > range.start && caret < range.end)));
            if (hit !== undefined) {
              event.preventDefault();
              if (event.shiftKey) target.setSelectionRange(caret, hit.end, "forward");
              else target.setSelectionRange(hit.end, hit.end);
              onKeyDown?.(event);
              return;
            }
          }
        }
        onKeyDown?.(event);
      }}
      onScroll={(event) => { syncMirror(); onScroll?.(event); }} />
  </div>;
}
