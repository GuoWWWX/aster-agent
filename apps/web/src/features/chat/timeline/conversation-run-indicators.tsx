import { TooltipAnchor } from "@agent/ui";
import { useEffect, useState, type ReactElement } from "react";
import {
  formatRunDuration,
  modelActivityLabel,
  type ModelActivity,
} from "./conversation-run-progress.js";

export function ModelActivityIndicator({ activity }: { activity: ModelActivity }): ReactElement {
  const label = modelActivityLabel(activity);
  const hasPreview = activity.preview !== undefined
    && activity.preview.trim().length > 0;

  return (
    <div
      aria-live="polite"
      className="conversation-model-activity flex items-start gap-[5px]"
      data-has-preview={String(hasPreview)}
      data-status={activity.status}
      role="status"
    >
      <TooltipAnchor content={label} delay={300} interactive>
        <span className="conversation-model-activity__label min-w-0">{label}</span>
      </TooltipAnchor>
    </div>
  );
}

export function RunElapsedLabel({
  startedAt,
  durationMs = 0,
}: {
  startedAt: number;
  durationMs?: number;
}): ReactElement {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    const timer = window.setInterval(() => setNow(Date.now()), 1_000);
    return () => window.clearInterval(timer);
  }, []);
  return <span>已处理 {formatRunDuration(0, Math.max(0, now - startedAt) + durationMs)}</span>;
}

export function RunProgressIndicator({ startedAt }: { startedAt: number }): ReactElement {
  return (
    <div
      aria-label="正在处理"
      className="conversation-run-progress flex items-center gap-[5px]"
      role="status"
    >
      <RunElapsedLabel startedAt={startedAt} />
    </div>
  );
}
