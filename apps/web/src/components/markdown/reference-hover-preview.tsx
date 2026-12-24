import { relaxedEmphasisPlugin, relaxedStrongPlugin, resolveDocumentReference, stripReferenceMetadata } from "@agent/markdown";
import { Spinner } from "@agent/ui";
import { ArrowUpRight, Check, Copy } from "lucide-react";
import {
  useCallback,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type ReactElement,
  type RefObject,
} from "react";
import { createPortal } from "react-dom";
import MarkdownIt from "markdown-it";
import { FileTypeIcon } from "@/shared/ui/file-type-icon.js";
import { highlightCode, languageFromPath } from "./code-highlighter.js";
import { formatFileReferenceLineBadge } from "./workspace-file-link.js";

import "./agent-markdown.css";
import "./reference-hover-preview.css";

// A passive document preview must not open links, mount editor controls or fetch images on hover.
const previewMarkdown = new MarkdownIt({ html: false, breaks: true })
  .use(relaxedStrongPlugin)
  .use(relaxedEmphasisPlugin);
previewMarkdown.renderer.rules.link_open = () => '<span class="agent-reference-preview__link">';
previewMarkdown.renderer.rules.link_close = () => "</span>";
previewMarkdown.renderer.rules.image = (tokens, index) => previewMarkdown.utils.escapeHtml(tokens[index]?.content || "图片");
previewMarkdown.renderer.rules.table_open = () => '<div class="agent-markdown__table-scroll"><table>';
previewMarkdown.renderer.rules.table_close = () => "</table></div>";

const OPEN_DELAY_MS = 400;
const SWITCH_DELAY_MS = 80;
const CLOSE_DELAY_MS = 500;
const CACHE_TTL_MS = 10_000;
const CODE_CONTEXT_LINES = 2;
const MAX_CODE_PREVIEW_LINES = 40;
const MAX_MARKDOWN_PREVIEW_CHARS = 8_000;
const MAX_BODY_HEIGHT_PX = 310;
const VIEWPORT_MARGIN_PX = 12;
const ANCHOR_GAP_PX = 10;

export type ReferenceHoverPreviewTarget = {
  href: string;
  label?: string;
};

export type LoadedReferenceHoverPreview = {
  path: string;
  title: string;
  content: string;
  isMarkdown: boolean;
  fragment?: string;
  startLine?: number;
  endLine?: number;
  truncated?: boolean;
  isBinary?: boolean;
};

export type ReferenceHoverPreviewProps = {
  containerRef: RefObject<HTMLElement | null>;
  enabled: boolean;
  isDark: boolean;
  selector?: string;
  resolveTarget?: (element: HTMLElement) => ReferenceHoverPreviewTarget | null;
  revisionKey?: string;
  load: (target: ReferenceHoverPreviewTarget) => Promise<LoadedReferenceHoverPreview | null>;
  onOpen?: (target: ReferenceHoverPreviewTarget, loaded: LoadedReferenceHoverPreview | null) => void;
};

type HoverState = {
  anchor: HTMLElement;
  target: ReferenceHoverPreviewTarget;
  status: "loading" | "ready" | "empty";
  loaded: LoadedReferenceHoverPreview | null;
};

type CacheEntry = {
  value: LoadedReferenceHoverPreview | null;
  cachedAt: number;
};

export type CodePreviewSliceLine = {
  lineNumber: number;
  html: string;
  highlighted: boolean;
};

export type CodePreviewSlice = {
  lines: CodePreviewSliceLine[];
  rawSnippet: string;
  totalLines: number;
  hiddenTailLines: number;
  truncatedBySliceCap: boolean;
};

function defaultResolveTarget(element: HTMLElement): ReferenceHoverPreviewTarget | null {
  // Folder chips show the absolute path via their title. Read a directory only on click.
  if (element.dataset.directoryRef === "true") return null;
  const href = element.dataset.fileRefHref ?? element.getAttribute("href") ?? "";
  if (!href) return null;
  const label = element.querySelector(".agent-markdown__file-label")?.textContent ?? element.textContent ?? undefined;
  return label === undefined || label.trim().length === 0
    ? { href }
    : { href, label: label.trim() };
}

/** 将包含跨行 `<span>` 标签的高亮 HTML 按行拆分为独立可平衡渲染的 HTML 片段。 */
export function splitHighlightedHtmlLines(html: string): string[] {
  const rawLines = html.split("\n");
  const openTags: string[] = [];
  const tagPattern = /<(\/?)span\b([^>]*)>/giu;

  return rawLines.map((line) => {
    const prefix = openTags.join("");
    tagPattern.lastIndex = 0;
    let match: RegExpExecArray | null = tagPattern.exec(line);
    while (match !== null) {
      const isClosing = match[1] === "/";
      const attrs = match[2] ?? "";
      if (isClosing) {
        openTags.pop();
      } else if (!attrs.trimEnd().endsWith("/")) {
        openTags.push(`<span${attrs}>`);
      }
      match = tagPattern.exec(line);
    }
    const suffix = openTags.length > 0 ? "</span>".repeat(openTags.length) : "";
    return `${prefix}${line}${suffix}`;
  });
}

/** 计算代码或指定行范围引用的高亮切片及上下文窗口。 */
export function buildCodePreviewSlice(
  loaded: LoadedReferenceHoverPreview,
): CodePreviewSlice {
  const normalizedLines = loaded.content.replace(/\r\n?/gu, "\n").split("\n");
  const totalLines = normalizedLines.length;
  const hasExplicitRange = loaded.startLine !== undefined;
  const targetStart = hasExplicitRange
    ? Math.min(Math.max(1, loaded.startLine ?? 1), totalLines)
    : 1;
  const targetEnd = hasExplicitRange
    ? Math.min(Math.max(targetStart, loaded.endLine ?? targetStart), totalLines)
    : Math.min(totalLines, MAX_CODE_PREVIEW_LINES);

  const visibleTargetEnd = hasExplicitRange
    ? Math.min(targetEnd, targetStart + MAX_CODE_PREVIEW_LINES - 1)
    : targetEnd;
  const truncatedBySliceCap = hasExplicitRange && targetEnd > visibleTargetEnd;

  const sliceStart = hasExplicitRange ? Math.max(1, targetStart - CODE_CONTEXT_LINES) : 1;
  const sliceEnd = hasExplicitRange
    ? Math.min(totalLines, visibleTargetEnd + CODE_CONTEXT_LINES)
    : visibleTargetEnd;

  const windowLines = normalizedLines.slice(sliceStart - 1, sliceEnd);
  const windowText = windowLines.join("\n");
  const rawSnippetLines = normalizedLines.slice(targetStart - 1, targetEnd);
  const rawSnippet = rawSnippetLines.join("\n");
  const highlightedHtml = highlightCode(windowText, languageFromPath(loaded.path));
  const splitHtml = splitHighlightedHtmlLines(highlightedHtml);

  const lines: CodePreviewSliceLine[] = windowLines.map((_, index) => {
    const lineNumber = sliceStart + index;
    return {
      lineNumber,
      html: splitHtml[index] ?? "",
      highlighted: hasExplicitRange && lineNumber >= targetStart && lineNumber <= targetEnd,
    };
  });

  return {
    lines,
    rawSnippet,
    totalLines,
    hiddenTailLines: !hasExplicitRange && totalLines > sliceEnd ? totalLines - sliceEnd : 0,
    truncatedBySliceCap,
  };
}

export function ReferenceHoverPreview({
  containerRef,
  enabled,
  isDark,
  selector = "[data-file-ref-href]",
  resolveTarget = defaultResolveTarget,
  revisionKey = "",
  load,
  onOpen,
}: ReferenceHoverPreviewProps): ReactElement | null {
  const [hover, setHover] = useState<HoverState | null>(null);
  const [copiedKey, setCopiedKey] = useState<string | null>(null);

  const popoverRef = useRef<HTMLDivElement | null>(null);
  const openTimerRef = useRef<ReturnType<typeof globalThis.setTimeout> | null>(null);
  const closeTimerRef = useRef<ReturnType<typeof globalThis.setTimeout> | null>(null);
  const copiedTimerRef = useRef<ReturnType<typeof globalThis.setTimeout> | null>(null);
  const activeAnchorRef = useRef<HTMLElement | null>(null);
  const hasPositionedRef = useRef(false);
  const isOpenRef = useRef(false);
  const enterFrameRef = useRef<number | null>(null);
  const loadRequestIdRef = useRef(0);
  const cacheRef = useRef<Map<string, CacheEntry>>(new Map());
  const revisionRef = useRef(revisionKey);

  const clearEnterFrame = useCallback(() => {
    if (enterFrameRef.current !== null && typeof globalThis.cancelAnimationFrame === "function") {
      globalThis.cancelAnimationFrame(enterFrameRef.current);
      enterFrameRef.current = null;
    }
  }, []);

  const clearOpenTimer = useCallback(() => {
    if (openTimerRef.current !== null) {
      globalThis.clearTimeout(openTimerRef.current);
      openTimerRef.current = null;
    }
  }, []);

  const clearCloseTimer = useCallback(() => {
    if (closeTimerRef.current !== null) {
      globalThis.clearTimeout(closeTimerRef.current);
      closeTimerRef.current = null;
    }
  }, []);

  const dismiss = useCallback(() => {
    clearOpenTimer();
    clearCloseTimer();
    clearEnterFrame();
    activeAnchorRef.current = null;
    isOpenRef.current = false;
    hasPositionedRef.current = false;
    loadRequestIdRef.current += 1;
    setHover(null);
  }, [clearCloseTimer, clearEnterFrame, clearOpenTimer]);

  const scheduleClose = useCallback(() => {
    clearOpenTimer();
    clearCloseTimer();
    closeTimerRef.current = globalThis.setTimeout(() => {
      closeTimerRef.current = null;
      clearEnterFrame();
      activeAnchorRef.current = null;
      isOpenRef.current = false;
      hasPositionedRef.current = false;
      loadRequestIdRef.current += 1;
      setHover(null);
    }, CLOSE_DELAY_MS);
  }, [clearCloseTimer, clearEnterFrame, clearOpenTimer]);

  useEffect(() => {
    if (revisionRef.current !== revisionKey) {
      revisionRef.current = revisionKey;
      cacheRef.current.clear();
    }
  }, [revisionKey]);

  useEffect(() => {
    if (!enabled) {
      clearOpenTimer();
      clearCloseTimer();
      clearEnterFrame();
      activeAnchorRef.current = null;
      isOpenRef.current = false;
      hasPositionedRef.current = false;
      loadRequestIdRef.current += 1;
      return;
    }
    const container = containerRef.current;
    if (container === null) return;

    const handlePointerOver = (event: PointerEvent) => {
      const targetNode = event.target instanceof Element ? event.target : null;
      const anchor = targetNode?.closest<HTMLElement>(selector) ?? null;
      if (anchor === null || !container.contains(anchor)) return;

      clearCloseTimer();
      if (activeAnchorRef.current === anchor) return;

      const parsedTarget = resolveTarget(anchor);
      if (parsedTarget === null) return;

      clearOpenTimer();
      activeAnchorRef.current = anchor;
      const cacheKey = `${revisionRef.current}::${parsedTarget.href}`;
      const delayMs = isOpenRef.current ? SWITCH_DELAY_MS : OPEN_DELAY_MS;

      openTimerRef.current = globalThis.setTimeout(() => {
        openTimerRef.current = null;
        const requestId = loadRequestIdRef.current + 1;
        loadRequestIdRef.current = requestId;

        const cached = cacheRef.current.get(cacheKey);
        if (cached !== undefined && Date.now() - cached.cachedAt <= CACHE_TTL_MS) {
          isOpenRef.current = true;
          setHover({
            anchor,
            target: parsedTarget,
            status: cached.value === null ? "empty" : "ready",
            loaded: cached.value,
          });
          return;
        }

        const wasOpen = isOpenRef.current;
        isOpenRef.current = true;
        setHover((current) => ({
          anchor,
          target: parsedTarget,
          status: "loading",
          loaded: wasOpen ? (current?.loaded ?? null) : null,
        }));

        void load(parsedTarget)
          .then((result) => {
            cacheRef.current.set(cacheKey, { value: result, cachedAt: Date.now() });
            if (loadRequestIdRef.current !== requestId) return;
            isOpenRef.current = true;
            setHover({
              anchor,
              target: parsedTarget,
              status: result === null ? "empty" : "ready",
              loaded: result,
            });
          })
          .catch(() => {
            if (loadRequestIdRef.current !== requestId) return;
            setHover({
              anchor,
              target: parsedTarget,
              status: "empty",
              loaded: null,
            });
          });
      }, delayMs);
    };

    const handlePointerOut = (event: PointerEvent) => {
      const anchor = activeAnchorRef.current;
      if (anchor === null) return;
      const related = event.relatedTarget instanceof Node ? event.relatedTarget : null;
      if (related !== null && (anchor.contains(related) || popoverRef.current?.contains(related))) {
        return;
      }
      scheduleClose();
    };

    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") dismiss();
    };

    const handleScroll = (event: Event) => {
      const targetNode = event.target instanceof Node ? event.target : null;
      if (targetNode !== null && popoverRef.current?.contains(targetNode)) return;
      dismiss();
    };

    container.addEventListener("pointerover", handlePointerOver);
    container.addEventListener("pointerout", handlePointerOut);
    document.addEventListener("keydown", handleKeyDown);
    window.addEventListener("scroll", handleScroll, { capture: true, passive: true });

    return () => {
      container.removeEventListener("pointerover", handlePointerOver);
      container.removeEventListener("pointerout", handlePointerOut);
      document.removeEventListener("keydown", handleKeyDown);
      window.removeEventListener("scroll", handleScroll, { capture: true });
      clearOpenTimer();
      clearCloseTimer();
      clearEnterFrame();
    };
  }, [clearCloseTimer, clearEnterFrame, clearOpenTimer, containerRef, dismiss, enabled, load, resolveTarget, scheduleClose, selector]);

  useEffect(() => () => {
    if (copiedTimerRef.current !== null) globalThis.clearTimeout(copiedTimerRef.current);
  }, []);

  const updatePosition = useCallback(() => {
    if (!enabled || hover === null) return;
    const popover = popoverRef.current;
    if (popover === null) return;
    if (!hover.anchor.isConnected) {
      popover.style.visibility = "hidden";
      globalThis.setTimeout(dismiss, 0);
      return;
    }
    popover.style.visibility = "visible";

    const rect = hover.anchor.getBoundingClientRect();
    const vw = window.innerWidth;
    const vh = window.innerHeight;
    const width = popover.offsetWidth || 480;
    const headerHeight = popover.querySelector<HTMLElement>(".agent-reference-preview__header")?.offsetHeight ?? 36;

    const spaceBelow = Math.max(80, vh - rect.bottom - ANCHOR_GAP_PX - VIEWPORT_MARGIN_PX);
    const spaceAbove = Math.max(80, rect.top - ANCHOR_GAP_PX - VIEWPORT_MARGIN_PX);
    const measuredHeight = popover.offsetHeight || 220;
    const placeAbove = rect.bottom + measuredHeight + ANCHOR_GAP_PX > vh - VIEWPORT_MARGIN_PX && spaceAbove > spaceBelow;

    const availableSpace = placeAbove ? spaceAbove : spaceBelow;
    const maxBodyHeight = Math.max(120, Math.min(MAX_BODY_HEIGHT_PX, availableSpace - headerHeight - 8));
    popover.style.setProperty("--reference-preview-body-height", `${maxBodyHeight}px`);

    const finalHeight = popover.offsetHeight || measuredHeight;
    const top = Math.round(
      placeAbove
        ? Math.max(VIEWPORT_MARGIN_PX, rect.top - ANCHOR_GAP_PX - finalHeight)
        : Math.min(vh - VIEWPORT_MARGIN_PX - finalHeight, rect.bottom + ANCHOR_GAP_PX),
    );
    const left = Math.round(
      Math.min(Math.max(VIEWPORT_MARGIN_PX, rect.left), Math.max(VIEWPORT_MARGIN_PX, vw - width - VIEWPORT_MARGIN_PX)),
    );

    if (!hasPositionedRef.current) {
      hasPositionedRef.current = true;
      popover.dataset.motion = "entering";
      popover.style.transform = `translate3d(${left}px, ${top}px, 0)`;
      clearEnterFrame();
      if (typeof globalThis.requestAnimationFrame === "function") {
        enterFrameRef.current = globalThis.requestAnimationFrame(() => {
          enterFrameRef.current = null;
          if (popover.isConnected) popover.dataset.motion = "ready";
        });
      } else {
        popover.dataset.motion = "ready";
      }
      return;
    }

    popover.dataset.motion = "ready";
    popover.style.transform = `translate3d(${left}px, ${top}px, 0)`;
  }, [clearEnterFrame, dismiss, enabled, hover]);

  useLayoutEffect(() => {
    if (!enabled || hover === null) return;
    updatePosition();
    const popover = popoverRef.current;
    const observer = typeof ResizeObserver === "function" && popover !== null
      ? new ResizeObserver(() => updatePosition())
      : null;
    if (observer !== null && popover !== null) observer.observe(popover);
    window.addEventListener("resize", updatePosition);
    return () => {
      observer?.disconnect();
      window.removeEventListener("resize", updatePosition);
    };
  }, [enabled, hover, updatePosition]);

  const resolvedPreview = useMemo(() => {
    if (hover === null || hover.loaded === null) return null;
    if (hover.status !== "ready" && hover.status !== "loading") return null;
    const loaded = hover.loaded;
    if (loaded.isBinary) {
      return { kind: "binary" as const, loaded };
    }

    if (loaded.isMarkdown) {
      const range = formatFileReferenceLineBadge(loaded.startLine, loaded.endLine);
      const fragment = range ?? loaded.fragment;
      const resolved = fragment ? resolveDocumentReference(loaded.content, fragment) : undefined;
      if (fragment && !resolved) return { kind: "missing" as const, badge: range };
      const raw = resolved ? loaded.content.slice(resolved.from, resolved.to) : loaded.content;
      const clean = stripReferenceMetadata(raw).trimEnd();
      const clipped = clean.length > MAX_MARKDOWN_PREVIEW_CHARS;
      return {
        kind: "markdown" as const,
        loaded,
        markup: { __html: previewMarkdown.render(clean.slice(0, MAX_MARKDOWN_PREVIEW_CHARS)) },
        copyText: resolved?.kind === "lines" ? raw.replace(/\r\n?/gu, "\n") : clean,
        clipped,
        badge: resolved ? formatFileReferenceLineBadge(resolved.startLine, resolved.endLine) : undefined,
      };
    }

    const codeSlice = buildCodePreviewSlice(loaded);
    return {
      kind: "code" as const,
      loaded,
      codeSlice,
      badge: formatFileReferenceLineBadge(loaded.startLine, loaded.endLine),
    };
  }, [hover]);

  if (!enabled || hover === null || typeof document === "undefined") return null;

  const badge = resolvedPreview?.badge ?? undefined;
  const copyText = resolvedPreview?.kind === "markdown"
    ? resolvedPreview.copyText
    : resolvedPreview?.kind === "code"
      ? resolvedPreview.codeSlice.rawSnippet
      : "";
  const copyTargetKey = hover.target.href;
  const isCopied = copiedKey === copyTargetKey;

  const isSwitchingLoading = hover.status === "loading" && resolvedPreview !== null;
  const headerPath = isSwitchingLoading
    ? (hover.target.label ?? hover.target.href)
    : (hover.loaded?.path ?? hover.target.label ?? hover.target.href);

  return createPortal(
    <div
      ref={popoverRef}
      className="agent-reference-preview"
      data-reference-preview=""
      data-theme={isDark ? "dark" : "light"}
      role="dialog"
      aria-label={`引用预览：${headerPath}`}
      onPointerEnter={() => clearCloseTimer()}
      onPointerLeave={() => scheduleClose()}
    >
      <div className="agent-reference-preview__surface">
        <div className="agent-reference-preview__header">
          <span className="agent-reference-preview__title-group" title={isSwitchingLoading ? hover.target.href : (hover.loaded?.path ?? hover.target.href)}>
            {isSwitchingLoading ? (
              <Spinner size={14} />
            ) : (
              <FileTypeIcon
                className="agent-reference-preview__icon"
                path={hover.loaded?.path ?? hover.target.href}
                size={14}
              />
            )}
            <span className="agent-reference-preview__path">
              {headerPath}
            </span>
            {!isSwitchingLoading && badge !== undefined && badge !== null ? (
              <span className="agent-reference-preview__badge">{badge}</span>
            ) : null}
          </span>
          <span className="agent-reference-preview__actions">
            {copyText.length > 0 && !isSwitchingLoading ? (
              <button
                aria-label="复制引用片段"
                className="agent-reference-preview__action-btn"
                title={isCopied ? "已复制" : "复制引用片段"}
                type="button"
                onClick={() => {
                  void navigator.clipboard.writeText(copyText).then(() => {
                    setCopiedKey(copyTargetKey);
                    if (copiedTimerRef.current !== null) globalThis.clearTimeout(copiedTimerRef.current);
                    copiedTimerRef.current = globalThis.setTimeout(() => {
                      copiedTimerRef.current = null;
                      setCopiedKey(null);
                    }, 1500);
                  }).catch(() => undefined);
                }}
              >
                {isCopied ? <Check aria-hidden="true" size={14} /> : <Copy aria-hidden="true" size={14} />}
              </button>
            ) : null}
            {onOpen !== undefined ? (
              <button
                aria-label="在右侧栏打开并定位"
                className="agent-reference-preview__action-btn"
                title="在右侧栏打开并定位"
                type="button"
                onClick={() => {
                  const target = hover.target;
                  const loaded = hover.loaded;
                  dismiss();
                  onOpen(target, loaded);
                }}
              >
                <ArrowUpRight aria-hidden="true" size={14} />
              </button>
            ) : null}
          </span>
        </div>

        <div
          className="agent-reference-preview__body"
          data-switching={isSwitchingLoading ? "true" : undefined}
        >
          {hover.status === "loading" && resolvedPreview === null ? (
            <div className="agent-reference-preview__status">
              <Spinner size={14} />
              <span>正在加载引用内容…</span>
            </div>
          ) : hover.status === "empty" || resolvedPreview === null ? (
            <div className="agent-reference-preview__status">
              <span>未找到目标文件或内容为空</span>
            </div>
          ) : resolvedPreview.kind === "binary" ? (
            <div className="agent-reference-preview__status">
              <span>二进制文件暂不支持文本预览，可点击右上角在右侧打开。</span>
            </div>
          ) : resolvedPreview.kind === "markdown" ? (
            <div className="agent-reference-preview__markdown agent-markdown" dangerouslySetInnerHTML={resolvedPreview.markup} />
          ) : resolvedPreview.kind === "missing" ? (
            <div className="agent-reference-preview__status">未找到引用位置，请打开文件查看。</div>
          ) : (
            <div className="agent-reference-preview__code">
              {resolvedPreview.codeSlice.lines.map((line) => (
                <div
                  key={line.lineNumber}
                  className="agent-reference-preview__code-line"
                  data-highlighted={line.highlighted ? "true" : undefined}
                >
                  <span className="agent-reference-preview__line-number">{line.lineNumber}</span>
                  <span
                    className="agent-reference-preview__line-code hljs"
                    dangerouslySetInnerHTML={{ __html: line.html.length > 0 ? line.html : "&nbsp;" }}
                  />
                </div>
              ))}
            </div>
          )}
        </div>

        {resolvedPreview?.kind === "markdown" && (resolvedPreview.clipped || resolvedPreview.loaded.truncated) ? (
          <div className="agent-reference-preview__footer">仅显示部分内容，可在右侧栏打开文件查看。</div>
        ) : null}
        {resolvedPreview?.kind === "code" && (resolvedPreview.codeSlice.hiddenTailLines > 0 || resolvedPreview.codeSlice.truncatedBySliceCap || resolvedPreview.loaded.truncated) ? (
          <div className="agent-reference-preview__footer">
            {resolvedPreview.codeSlice.truncatedBySliceCap
              ? "引用范围较长，已折叠超出 40 行的部分，点击右上角跳转到完整位置。"
              : resolvedPreview.codeSlice.hiddenTailLines > 0
                ? `仅显示前 ${MAX_CODE_PREVIEW_LINES} 行（共 ${resolvedPreview.codeSlice.totalLines} 行）`
                : "文件较大，后端已返回截断片段，点击右上角查看文件。"}
          </div>
        ) : null}
      </div>
    </div>,
    document.body,
  );
}
