import { useEffect, useId, useState, type ReactElement, type ReactNode } from "react";
import { BrainCircuit, ChevronRight, Eye, RefreshCw } from "lucide-react";
import { Collapsible, CollapsiblePanel } from "@agent/ui";
import type { ConversationAttachment, ConversationModelRetryItem } from "@agent/protocol";
import { AgentMarkdown } from "../../../components/markdown/agent-markdown.js";
import { stripLegacyErrorInstanceId } from "./conversation-error.js";

export function ReasoningDisclosure({
  children,
  streaming,
  reveal = false,
}: {
  children: ReactNode;
  streaming: boolean;
  reveal?: boolean;
}): ReactElement {
  const contentId = useId();
  const [isExpanded, setIsExpanded] = useState(streaming || reveal);

  return (
    <Collapsible className="my-[5px] min-w-0" data-ui-collapsible="" open={isExpanded} render={<section />}>
      <button
        aria-controls={contentId}
        aria-expanded={isExpanded}
        className="inline-flex min-h-[29px] max-w-full min-w-0 items-center gap-[6px] border-0 bg-transparent px-0 py-[2px] text-left text-[length:var(--app-font-size-control)] font-medium text-[var(--app-muted-foreground)] hover:text-[var(--app-foreground)] focus-visible:rounded-[var(--app-radius-small)] focus-visible:outline-2 focus-visible:outline-[var(--app-focus-ring)] focus-visible:outline-offset-1"
        title={isExpanded ? "收起思考过程" : "展开思考过程"}
        type="button"
        onClick={() => setIsExpanded((current) => !current)}
      >
        <BrainCircuit aria-hidden="true" className="shrink-0" size={14} />
        <span className="min-w-0 flex-[0_1_auto] truncate">
          {streaming ? "正在思考" : "思考过程"}
        </span>
        {streaming ? (
          <span className="shrink-0 text-[length:var(--app-font-size-auxiliary)]">实时</span>
        ) : null}
        <Eye aria-hidden="true" className="shrink-0 opacity-60" size={13} />
        <ChevronRight
          aria-hidden="true"
          className={`shrink-0 transition-transform duration-[180ms] ease-[cubic-bezier(0.22,1,0.36,1)] motion-reduce:transition-none ${isExpanded ? "rotate-90" : ""}`}
          size={14}
        />
      </button>
      <CollapsiblePanel id={contentId}>
        <div
          className="conversation-reasoning-body ml-[7px] mt-1 flex min-w-0 flex-col gap-[5px] py-1 pl-3.5"
        >
          {children}
        </div>
      </CollapsiblePanel>
    </Collapsible>
  );
}

export function AssistantReasoningBlock({
  content,
  streaming,
}: {
  content: string;
  streaming: boolean;
}): ReactElement {
  return (
    <ReasoningDisclosure streaming={streaming}>
      <AgentMarkdown content={content} streaming={streaming} />
    </ReasoningDisclosure>
  );
}

export function modelRetryStatusLabel(
  retry: Pick<ConversationModelRetryItem, "attempt" | "maxAttempts" | "retryInMs" | "status">,
  remainingRetryInMs: number | null = retry.retryInMs,
): string {
  if (retry.status === "completed") return `连接已恢复 · 重试 ${retry.attempt} 次`;
  if (retry.status === "failed") {
    return `重新连接失败 · 已重试 ${retry.attempt}/${retry.maxAttempts}`;
  }
  if (remainingRetryInMs !== null && remainingRetryInMs <= 0) {
    return `正在重新连接 ${retry.attempt}/${retry.maxAttempts} · 即将重试`;
  }
  const retrySeconds = Math.ceil((remainingRetryInMs ?? 1_000) / 1_000);
  return `正在重新连接 ${retry.attempt}/${retry.maxAttempts} · ${retrySeconds} 秒后重试`;
}

export function ModelRetryTimelineItem({
  item,
  liveEnter = false,
}: {
  item: ConversationModelRetryItem;
  liveEnter?: boolean | undefined;
}): ReactElement {
  const contentId = useId();
  const [isExpanded, setIsExpanded] = useState(false);
  const [countdownNowMs, setCountdownNowMs] = useState(() => Date.now());
  useEffect(() => {
    if (item.status !== "retrying" || item.retryInMs === null) return undefined;
    const intervalId = window.setInterval(() => setCountdownNowMs(Date.now()), 1_000);
    return () => window.clearInterval(intervalId);
  }, [item.retryInMs, item.status, item.updatedAt]);
  const retryUpdatedAtMs = Date.parse(item.updatedAt);
  const remainingRetryInMs = item.status === "retrying" && item.retryInMs !== null
    ? Number.isNaN(retryUpdatedAtMs)
      ? item.retryInMs
      : Math.max(0, Math.min(item.retryInMs, retryUpdatedAtMs + item.retryInMs - countdownNowMs))
    : item.retryInMs;
  const label = modelRetryStatusLabel(item, remainingRetryInMs);
  const statusClassName = item.status === "failed"
    ? "text-[var(--app-status-danger-fg)]"
    : item.status === "completed"
      ? "text-[var(--app-status-success-fg)]"
      : "text-[var(--app-status-info-fg)]";
  const detailsLabel = isExpanded ? "收起重试详情" : "展开重试详情";

  return (
    <Collapsible
      aria-live={item.status === "retrying" ? "polite" : undefined}
      className="conversation-model-retry w-full max-w-[var(--conversation-content-max-width)] shrink-0 self-center text-[length:var(--app-font-size-control)] text-[var(--app-muted-foreground)]"
      data-live-enter={liveEnter ? "true" : undefined}
      data-status={item.status}
      data-ui-collapsible=""
      open={isExpanded}
      render={<section />}
    >
      <div className="flex min-h-[30px] min-w-0 items-center gap-[7px] py-0.5">
        <RefreshCw
          aria-hidden="true"
          className={`shrink-0 ${statusClassName} ${item.status === "retrying" ? "animate-spin" : ""}`}
          size={15}
        />
        <button
          aria-controls={contentId}
          aria-expanded={isExpanded}
          aria-label={`${detailsLabel}：${label}`}
          className="inline-flex min-w-0 flex-[0_1_auto] cursor-pointer items-center overflow-hidden border-0 bg-transparent p-0 text-left text-[var(--app-muted-foreground)] transition-colors hover:text-[var(--app-foreground)] focus-visible:rounded-[var(--app-radius-small)] focus-visible:outline-2 focus-visible:outline-[var(--app-focus-ring)] focus-visible:outline-offset-1 [font:inherit]"
          title={detailsLabel}
          type="button"
          onClick={() => setIsExpanded((current) => !current)}
        >
          <span className="min-w-0 truncate">
            模型请求重试 · <span className={`font-medium ${statusClassName}`}>{label}</span>
          </span>
        </button>
        <button
          aria-controls={contentId}
          aria-expanded={isExpanded}
          aria-label={detailsLabel}
          className="grid size-[21px] shrink-0 place-items-center rounded-[var(--app-radius)] border-0 bg-transparent p-0 text-[var(--app-muted-foreground)] hover:bg-[var(--app-hover)] hover:text-[var(--app-foreground)] focus-visible:outline-2 focus-visible:outline-[var(--app-focus-ring)] focus-visible:outline-offset-[-1px]"
          title={detailsLabel}
          type="button"
          onClick={() => setIsExpanded((current) => !current)}
        >
          <ChevronRight
            aria-hidden="true"
            className={`transition-transform duration-[180ms] ease-[cubic-bezier(0.22,1,0.36,1)] motion-reduce:transition-none ${isExpanded ? "rotate-90" : ""}`}
            size={15}
          />
        </button>
      </div>
      <CollapsiblePanel id={contentId}>
        <div className="ml-[7px] border-l border-[var(--app-border)] pl-[22px]">
          <p className="m-0 py-1.5 text-[length:var(--app-font-size-body)] leading-5 text-[var(--app-foreground)]">
            {stripLegacyErrorInstanceId(item.reason)}
          </p>
        </div>
      </CollapsiblePanel>
    </Collapsible>
  );
}

export function mergeConversationAttachments(
  current: readonly ConversationAttachment[],
  additions: readonly ConversationAttachment[],
): ConversationAttachment[] {
  const seen = new Set(current.map((attachment) => attachment.id));
  return [
    ...current,
    ...additions.filter((attachment) => {
      if (seen.has(attachment.id)) return false;
      seen.add(attachment.id);
      return true;
    }),
  ];
}
