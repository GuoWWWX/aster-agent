import {
  ChevronDown,
  ChevronUp,
  FileDiff,
  FileSearch,
  Globe,
  MessageSquareText,
  Quote,
  Terminal,
} from "lucide-react";
import { useEffect, useId, useLayoutEffect, useRef, useState, type ReactElement, type ReactNode } from "react";
import { FileTypeIcon } from "@/shared/ui/file-type-icon.js";
import {
  isWorkbenchPanelResizing,
  subscribeWorkbenchPanelResizeEnd,
} from "../../../components/layout/live-panel-resize.js";
import { AgentMarkdown } from "../../../components/markdown/agent-markdown.js";
import { useChatReferences, type InlineReference } from "../../../components/markdown/chat-reference-scope.js";
import { useMarkdownLayout } from "../../../components/markdown/markdown-layout-scope.js";
import {
  parseUserMessageQuoteSegments,
  type ParsedUserMessageQuote,
} from "../../../components/selection/text-selection-actions.js";

function renderUserMessageQuoteIcon(quote: ParsedUserMessageQuote): ReactElement {
  switch (quote.sourceKind) {
    case "chat":
      return <MessageSquareText aria-hidden="true" size={13} />;
    case "file":
      return quote.filePath
        ? <FileTypeIcon path={quote.filePath} size={13} />
        : <FileSearch aria-hidden="true" size={13} />;
    case "diff":
      return <FileDiff aria-hidden="true" size={13} />;
    case "browser":
      return <Globe aria-hidden="true" size={13} />;
    case "terminal":
      return <Terminal aria-hidden="true" size={13} />;
    case "selection":
      return <Quote aria-hidden="true" size={13} />;
  }
}

export const USER_MESSAGE_COLLAPSED_LINES = 10;

const INTERACTIVE_EXPAND_IGNORE_SELECTOR =
  "a, button, input, textarea, select, [role='button'], [role='link'], [contenteditable='true']";

function shouldIgnoreSurfaceExpandClick(target: EventTarget | null): boolean {
  if (target instanceof Element && target.closest(INTERACTIVE_EXPAND_IGNORE_SELECTOR) !== null) {
    return true;
  }
  return Boolean(window.getSelection()?.toString());
}

/** Fold only the visible body; copying, search and model history keep the full text. */
export function UserMessageContent({ content, children, inlineReferences = [], immediate = false }: { content: string; immediate?: boolean; children?: ReactNode; inlineReferences?: readonly InlineReference[] }): ReactElement {
  const references = [...inlineReferences, ...useChatReferences(content, false, "mention")];
  const quoteSegments = children === undefined ? parseUserMessageQuoteSegments(content) : null;
  const hasQuoteBlocks = quoteSegments !== null;
  const usesMarkdownBody = hasQuoteBlocks || children === undefined;
  const host = useRef<HTMLDivElement>(null);
  useMarkdownLayout(host, true);
  const paragraph = useRef<HTMLParagraphElement>(null);
  const bodyRef = useRef<HTMLDivElement | null>(null);
  const contentId = useId();
  const [overflows, setOverflows] = useState(false);
  const [expandedContent, setExpandedContent] = useState<string | null>(null);
  const expanded = expandedContent === content;
  const canClickToExpand = overflows && !expanded;
  const expandedRef = useRef(expanded);
  useLayoutEffect(() => {
    expandedRef.current = expanded;
  }, [expanded]);
  useEffect(() => {
    const hostElement = host.current;
    if (!canClickToExpand || hostElement === null) return;
    const bubble = hostElement.closest<HTMLElement>(".chat-message");
    if (bubble === null) return;
    bubble.dataset.expandable = "true";
    const handleBubbleClick = (event: MouseEvent): void => {
      if (event.target instanceof Node && hostElement.contains(event.target)) return;
      if (shouldIgnoreSurfaceExpandClick(event.target)) return;
      setExpandedContent(content);
    };
    bubble.addEventListener("click", handleBubbleClick);
    return () => {
      delete bubble.dataset.expandable;
      bubble.removeEventListener("click", handleBubbleClick);
    };
  }, [canClickToExpand, content]);
  useEffect(() => {
    const element = usesMarkdownBody ? bodyRef.current : paragraph.current;
    if (element === null) return;
    let cachedLineHeight: number | null = null;
    let pendingMeasure = false;
    const measure = (): void => {
      if (hasQuoteBlocks) {
        if (expandedRef.current) return;
        const isFlowOverflowing = element.scrollHeight > element.clientHeight + 1;
        const isQuoteBodyOverflowing = Array.from(
          element.querySelectorAll<HTMLElement>(".user-message-quote__body"),
        ).some((quoteBody) => quoteBody.scrollHeight > quoteBody.clientHeight + 1);
        setOverflows(isFlowOverflowing || isQuoteBodyOverflowing);
        return;
      }
      if (cachedLineHeight === null) {
        const parsedLineHeight = Number.parseFloat(window.getComputedStyle(element).lineHeight);
        cachedLineHeight = Number.isFinite(parsedLineHeight) && parsedLineHeight > 0 ? parsedLineHeight : 22;
      }
      setOverflows(element.scrollHeight > cachedLineHeight * USER_MESSAGE_COLLAPSED_LINES + 1);
    };
    if (typeof ResizeObserver === "undefined") {
      const frame = window.requestAnimationFrame(measure);
      return () => window.cancelAnimationFrame(frame);
    }
    // The initial notification runs after layout. Hidden cached messages keep
    // their disclosure state and do not force layout while switching chats.
    const observer = new ResizeObserver(entries => {
      if (!entries.some(entry => entry.contentRect.width > 0)) return;
      if (isWorkbenchPanelResizing()) {
        pendingMeasure = true;
        return;
      }
      pendingMeasure = false;
      measure();
    });
    observer.observe(element);
    const unsubscribeResizeEnd = subscribeWorkbenchPanelResizeEnd(() => {
      if (!pendingMeasure) return;
      pendingMeasure = false;
      measure();
    });
    return () => {
      observer.disconnect();
      unsubscribeResizeEnd();
    };
  }, [content, children, hasQuoteBlocks, usesMarkdownBody]);
  return <div
    ref={host}
    className="user-message-content min-w-0"
    data-collapsed-expandable={canClickToExpand ? "true" : undefined}
    data-user-message-content
    onClick={canClickToExpand ? (event) => {
      if (shouldIgnoreSurfaceExpandClick(event.target)) return;
      setExpandedContent(content);
    } : undefined}
  >
    {hasQuoteBlocks ? (
      <div
        ref={bodyRef}
        id={contentId}
        className={expanded
          ? "user-message-content__flow"
          : "user-message-content__flow user-message-content__flow--collapsed"}
      >
        {quoteSegments.map((segment, index) => (
          segment.kind === "text" ? (
            <div key={`text-${index}`} className="user-message-content__markdown">
              <AgentMarkdown immediate={immediate} content={segment.text} inlineReferences={references} trimTrailingLinebreak />
            </div>
          ) : (
            <blockquote
              key={`quote-${index}`}
              className="user-message-quote"
              data-source-kind={segment.quote.sourceKind}
              data-user-message-quote="true"
            >
              <div className="user-message-quote__header">
                <span aria-hidden="true" className="user-message-quote__icon">
                  {renderUserMessageQuoteIcon(segment.quote)}
                </span>
                <span className="user-message-quote__source" title={segment.quote.tooltip ?? segment.quote.title}>
                  {segment.quote.title}
                </span>
                {segment.quote.meta === undefined ? null : (
                  <span className="user-message-quote__meta" title={segment.quote.metaTooltip ?? segment.quote.meta}>
                    {segment.quote.meta}
                  </span>
                )}
              </div>
              <div className="user-message-quote__body">{segment.quote.body}</div>
            </blockquote>
          )
        ))}
      </div>
    ) : children !== undefined ? (
      <p ref={paragraph} id={contentId} className={expanded ? undefined : "user-message-content__paragraph--collapsed"}>{children}</p>
    ) : (
      <div
        ref={bodyRef}
        id={contentId}
        className={expanded
          ? "user-message-content__markdown"
          : "user-message-content__markdown user-message-content__markdown--collapsed"}
      >
        <AgentMarkdown immediate={immediate} content={content} inlineReferences={references} trimTrailingLinebreak />
      </div>
    )}
    {overflows ? (
      <div className="user-message-content__toggle-row">
        <button
          type="button"
          aria-expanded={expanded}
          aria-controls={contentId}
          data-conversation-find-ignore
          data-selection-ignore="true"
          onClick={() => setExpandedContent(expanded ? null : content)}
          className="user-message-content__toggle select-none inline-flex items-center justify-center gap-0.5 rounded-[var(--app-radius-small)] bg-transparent px-1.5 py-0 text-[length:var(--app-font-size-caption)] leading-[1.25] text-[var(--app-muted-foreground)] opacity-80 transition-[color,opacity] hover:text-[var(--app-foreground)] hover:opacity-100 focus-visible:outline-2 focus-visible:outline-[var(--app-focus-ring)]"
        >
          {expanded ? <ChevronUp aria-hidden="true" size={11} strokeWidth={2} /> : <ChevronDown aria-hidden="true" size={11} strokeWidth={2} />}
          {expanded ? "收起" : "展开全文"}
        </button>
      </div>
    ) : null}
  </div>;
}
