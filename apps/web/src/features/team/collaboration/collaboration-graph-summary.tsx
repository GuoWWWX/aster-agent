import type { ReactElement } from "react";
import type { TeamCollaborationProjection } from "@agent/protocol";

export function CollaborationStatusChip({
  isLive,
  workItemStatus,
}: {
  isLive: boolean;
  workItemStatus: TeamCollaborationProjection["workItemStatus"];
}): ReactElement | null {
  if (isLive) {
    return (
      <span className="inline-flex shrink-0 items-center gap-1 rounded-[var(--app-radius-small)] bg-[var(--app-selection)] px-1.5 py-0.5 text-[11px] font-medium text-[var(--app-accent)]">
        <span aria-hidden="true" className="size-1.5 animate-pulse rounded-full bg-[var(--app-accent)]" />
        协作中
      </span>
    );
  }
  if (workItemStatus === "waiting_user") {
    return (
      <span className="inline-flex shrink-0 items-center rounded-[var(--app-radius-small)] bg-[var(--app-status-warning-bg)] px-1.5 py-0.5 text-[11px] font-medium text-[var(--app-status-warning-fg)]">
        等待验收
      </span>
    );
  }
  if (workItemStatus === "completed") {
    return (
      <span className="inline-flex shrink-0 items-center rounded-[var(--app-radius-small)] bg-[var(--app-status-success-bg)] px-1.5 py-0.5 text-[11px] font-medium text-[var(--app-status-success-fg)]">
        已完成
      </span>
    );
  }
  if (workItemStatus === "failed" || workItemStatus === "blocked") {
    return (
      <span className="inline-flex shrink-0 items-center rounded-[var(--app-radius-small)] bg-[var(--app-status-danger-bg)] px-1.5 py-0.5 text-[11px] font-medium text-[var(--app-status-danger-fg)]">
        需处理
      </span>
    );
  }
  if (workItemStatus === "queued" || workItemStatus === "planned") {
    return (
      <span className="inline-flex shrink-0 items-center rounded-[var(--app-radius-small)] bg-[var(--app-panel-subtle)] px-1.5 py-0.5 text-[11px] font-medium text-[var(--app-muted-foreground)]">
        排队中
      </span>
    );
  }
  return null;
}
