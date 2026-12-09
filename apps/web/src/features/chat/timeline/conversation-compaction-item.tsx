import { useEffect, useState, type ReactElement } from "react";
import { ArchiveRestore, RefreshCw } from "lucide-react";
import type { ConversationTimelineItem, ConversationToolItem } from "@agent/protocol";
import { TooltipAnchor } from "@agent/ui";
import { formatRunDuration } from "./conversation-run-progress.js";

export function contextCompactionLabel(item: ConversationToolItem): string {
  if (item.status === "running") return "正在压缩上下文";
  if (item.status === "failed") return "上下文压缩失败";
  if (item.status === "cancelled") {
    try {
      const argumentsValue: unknown = JSON.parse(item.arguments);
      if (
        typeof argumentsValue === "object"
        && argumentsValue !== null
        && "trigger" in argumentsValue
        && argumentsValue.trigger === "manual"
      ) return "上下文压缩已暂停";
    } catch {
      // Older or partially written rows keep the generic cancellation label.
    }
    return "上下文压缩已取消";
  }
  return "已压缩";
}

export function isRunningContextCompaction(item: ConversationToolItem): boolean {
  return item.name === "compact_context" && item.status === "running";
}

export function forceableContextCompactionId(
  timeline: readonly ConversationTimelineItem[],
  activeRunId: string | null,
): string | null {
  if (activeRunId !== null) return null;
  const latestUserIndex = timeline.findLastIndex(
    (item) => item.kind === "message" && item.role === "user",
  );
  const latestCompaction = timeline.slice(latestUserIndex + 1).findLast(
    (item): item is ConversationToolItem => (
      item.kind === "tool" && item.name === "compact_context"
    ),
  );
  if (latestCompaction?.status === "failed") return latestCompaction.id;
  if (
    latestCompaction?.status === "cancelled"
    && contextCompactionLabel(latestCompaction) === "上下文压缩已暂停"
  ) return latestCompaction.id;
  return null;
}

export function contextCompactionDurationMs(
  item: ConversationToolItem,
  now = Date.now(),
): number | null {
  if (item.status === "running") {
    const startedAt = Date.parse(item.createdAt);
    return Number.isFinite(startedAt) ? Math.max(0, now - startedAt) : null;
  }
  if (item.result === null) return null;
  try {
    const result: unknown = JSON.parse(item.result);
    if (
      typeof result === "object"
      && result !== null
      && "durationMs" in result
      && typeof result.durationMs === "number"
      && Number.isFinite(result.durationMs)
    ) {
      return Math.max(0, result.durationMs);
    }
  } catch {
    // Older or partially written rows have no persisted duration.
  }
  return null;
}

export function contextCompactionTooltip(
  item: ConversationToolItem,
  now = Date.now(),
): string {
  const durationMs = contextCompactionDurationMs(item, now);
  const duration = durationMs === null ? null : formatRunDuration(0, durationMs);
  let compressedMessageCount: number | null = null;
  let errorMessage: string | null = null;
  if (item.result !== null) {
    try {
      const result: unknown = JSON.parse(item.result);
      if (typeof result === "object" && result !== null) {
        if (
          "compressedMessageCount" in result
          && typeof result.compressedMessageCount === "number"
          && Number.isFinite(result.compressedMessageCount)
        ) {
          compressedMessageCount = Math.max(0, Math.floor(result.compressedMessageCount));
        }
        if (
          "error" in result
          && typeof result.error === "object"
          && result.error !== null
          && "message" in result.error
          && typeof result.error.message === "string"
          && result.error.message.trim().length > 0
        ) {
          errorMessage = result.error.message.trim();
        }
      }
    } catch {
      // Older or partially written rows fall back to status-only details.
    }
  }

  let detail: string;
  if (item.status === "running") {
    detail = "正在压缩上下文";
  } else if (item.status === "failed") {
    detail = errorMessage ?? "上下文压缩未完成";
  } else if (item.status === "cancelled") {
    detail = contextCompactionLabel(item) === "上下文压缩已暂停"
      ? "压缩已暂停，可以继续压缩"
      : "上下文压缩已取消";
  } else if (compressedMessageCount === 0) {
    detail = "没有需要压缩的历史消息";
  } else if (compressedMessageCount !== null) {
    detail = `已处理 ${compressedMessageCount} 条历史消息`;
  } else {
    detail = "上下文压缩完成";
  }
  if (duration === null) return detail;
  return `${detail} · ${item.status === "running" ? "已用时" : "用时"} ${duration}`;
}

export function ContextCompactionTimelineItem({
  canForce,
  item,
  liveEnter = false,
  onForce,
}: {
  canForce: boolean;
  item: ConversationToolItem;
  liveEnter?: boolean | undefined;
  onForce: () => Promise<void>;
}): ReactElement {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    if (item.status !== "running") return undefined;
    const intervalId = window.setInterval(() => setNow(Date.now()), 1_000);
    return () => window.clearInterval(intervalId);
  }, [item.status]);
  const label = contextCompactionLabel(item);
  const durationMs = contextCompactionDurationMs(item, now);
  const duration = durationMs === null ? null : formatRunDuration(0, durationMs);
  const tooltip = contextCompactionTooltip(item, now);
  const accessibleLabel = duration === null ? label : `${label} ${duration}`;
  const actionLabel = item.status === "cancelled"
    ? "继续压缩"
    : "强制压缩：缩小历史范围后再次尝试";
  return (
    <div
      aria-label={accessibleLabel}
      aria-live={item.status === "running" ? "polite" : undefined}
      className="context-compaction-divider"
      data-live-enter={liveEnter ? "true" : undefined}
      data-status={item.status}
      role={item.status === "running" ? "status" : "separator"}
    >
      <span aria-hidden="true" className="context-compaction-divider__line" />
      <span className="context-compaction-divider__label">
        <ArchiveRestore aria-hidden="true" size={15} />
        <TooltipAnchor content={tooltip} delay={260} interactive>
          <span className="context-compaction-divider__text" tabIndex={0}>{label}</span>
        </TooltipAnchor>
        {duration === null ? null : (
          <span className="shrink-0 tabular-nums">{duration}</span>
        )}
        {canForce ? (
          <TooltipAnchor content={item.status === "cancelled" ? "继续压缩" : "强制压缩"} delay={260}>
            <button
              aria-label={actionLabel}
              className="context-compaction-divider__force"
              type="button"
              onClick={() => void onForce()}
            >
              <RefreshCw aria-hidden="true" size={13} />
            </button>
          </TooltipAnchor>
        ) : null}
      </span>
      <span aria-hidden="true" className="context-compaction-divider__line" />
    </div>
  );
}
