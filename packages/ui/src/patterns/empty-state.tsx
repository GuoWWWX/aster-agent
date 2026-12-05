import type { ReactElement, ReactNode } from "react";

import { cn } from "../lib/cn.js";

export type EmptyStateProps = {
  icon?: ReactNode | undefined;
  title: ReactNode;
  description?: ReactNode | undefined;
  action?: ReactNode | undefined;
  compact?: boolean | undefined;
  className?: string | undefined;
};

/** Unified domain-agnostic empty state block with optional icon and action slot. */
export function EmptyState({
  icon,
  title,
  description,
  action,
  compact = false,
  className,
}: EmptyStateProps): ReactElement {
  return (
    <div
      data-slot="empty-state"
      className={cn(
        "flex min-w-0 flex-col items-center justify-center text-center",
        compact ? "gap-2 px-4 py-5" : "gap-2.5 px-6 py-10",
        className,
      )}
    >
      {icon !== undefined ? (
        <div className="inline-flex size-9 shrink-0 items-center justify-center rounded-[var(--app-radius-large)] border border-[var(--app-border)] bg-[var(--app-panel-subtle)] text-[var(--app-muted-foreground)]">
          {icon}
        </div>
      ) : null}
      <div className="grid max-w-md gap-1">
        <p className="m-0 text-[length:var(--app-font-size-body)] font-semibold text-[var(--app-foreground)]">{title}</p>
        {description !== undefined ? (
          <p className="m-0 text-[length:var(--app-font-size-control)] leading-relaxed text-[var(--app-muted-foreground)]">{description}</p>
        ) : null}
      </div>
      {action !== undefined ? <div className="mt-1 flex items-center gap-2">{action}</div> : null}
    </div>
  );
}
