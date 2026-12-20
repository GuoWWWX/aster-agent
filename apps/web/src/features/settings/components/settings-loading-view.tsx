import { cn, Spinner } from "@agent/ui";
import type { ReactElement } from "react";

export type SettingsLoadingVariant = "cards" | "split" | "grid" | "list";

function SkeletonCardRows({ rows }: { rows: number }): ReactElement {
  return (
    <div aria-hidden="true" className="settings-skeleton-card">
      {Array.from({ length: rows }, (_, index) => (
        <div key={index} className="settings-skeleton-card__row">
          <div className="grid min-w-0 flex-1 gap-2">
            <span
              className={cn(
                "app-loading-bone block h-3.5 rounded-[var(--app-radius-small)]",
                index % 2 === 0 ? "w-36" : "w-44",
              )}
            />
            <span
              className={cn(
                "app-loading-bone block h-2.5 rounded-[var(--app-radius-small)] opacity-75",
                index % 2 === 0 ? "w-[74%]" : "w-[58%]",
              )}
            />
          </div>
          <span className="app-loading-bone block h-7 w-24 shrink-0 rounded-[var(--app-radius)]" />
        </div>
      ))}
    </div>
  );
}

/** Layout-matched skeleton loading state for asynchronous settings subpages. */
export function SettingsLoadingView({
  variant = "cards",
  label = "正在加载设置…",
  cardCount = 2,
  className,
}: {
  variant?: SettingsLoadingVariant | undefined;
  label?: string | undefined;
  cardCount?: number | undefined;
  className?: string | undefined;
}): ReactElement {
  return (
    <div
      aria-live="polite"
      className={cn("settings-loading-view", className)}
      data-slot="settings-loading-view"
      data-variant={variant}
      role="status"
    >
      <div className="settings-loading-view__status">
        <Spinner size={14} />
        <span>{label}</span>
      </div>

      {variant === "cards" ? (
        <div aria-hidden="true" className="settings-skeleton-cards">
          {Array.from({ length: cardCount }, (_, index) => (
            <div key={index} className="grid gap-2">
              <span className="app-loading-bone block h-3.5 w-28 rounded-[var(--app-radius-small)]" />
              <SkeletonCardRows rows={index === 0 ? 3 : 2} />
            </div>
          ))}
        </div>
      ) : null}

      {variant === "split" ? (
        <div aria-hidden="true" className="settings-skeleton-split">
          <div className="settings-skeleton-split__sidebar">
            <div className="flex items-center justify-between gap-2">
              <span className="app-loading-bone block h-4 w-20 rounded-[var(--app-radius-small)]" />
              <span className="app-loading-bone block size-6 rounded-[var(--app-radius)]" />
            </div>
            <span className="app-loading-bone block h-8 w-full rounded-[var(--app-radius)]" />
            <div className="grid gap-2 pt-1">
              {Array.from({ length: 4 }, (_, index) => (
                <div key={index} className="flex items-center gap-2.5 rounded-[var(--app-radius)] p-2">
                  <span className="app-loading-bone block size-7 shrink-0 rounded-[var(--app-radius)]" />
                  <div className="grid min-w-0 flex-1 gap-1.5">
                    <span className="app-loading-bone block h-3 w-24 rounded-[var(--app-radius-small)]" />
                    <span className="app-loading-bone block h-2.5 w-36 max-w-full rounded-[var(--app-radius-small)] opacity-75" />
                  </div>
                </div>
              ))}
            </div>
          </div>
          <div className="grid min-w-0 content-start gap-4">
            <SkeletonCardRows rows={2} />
            <SkeletonCardRows rows={3} />
          </div>
        </div>
      ) : null}

      {variant === "grid" ? (
        <div aria-hidden="true" className="grid min-w-0 gap-4">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <span className="app-loading-bone block h-9 w-56 rounded-[var(--app-radius-large)]" />
            <span className="app-loading-bone block h-3.5 w-36 rounded-[var(--app-radius-small)]" />
          </div>
          <div className="settings-skeleton-grid">
            {Array.from({ length: 4 }, (_, index) => (
              <div key={index} className="settings-skeleton-grid__card">
                <div className="flex items-start gap-3">
                  <span className="app-loading-bone block size-10 shrink-0 rounded-[var(--app-radius-large)]" />
                  <div className="grid min-w-0 flex-1 gap-2">
                    <span className="app-loading-bone block h-4 w-32 rounded-[var(--app-radius-small)]" />
                    <span className="app-loading-bone block h-3 w-full rounded-[var(--app-radius-small)] opacity-80" />
                    <span className="app-loading-bone block h-3 w-[72%] rounded-[var(--app-radius-small)] opacity-70" />
                  </div>
                </div>
                <div className="flex items-center justify-between gap-2 pt-2">
                  <span className="app-loading-bone block h-5 w-16 rounded-full" />
                  <span className="app-loading-bone block h-7 w-20 rounded-[var(--app-radius)]" />
                </div>
              </div>
            ))}
          </div>
        </div>
      ) : null}

      {variant === "list" ? (
        <div aria-hidden="true" className="settings-skeleton-list">
          {Array.from({ length: 4 }, (_, index) => (
            <div key={index} className="settings-skeleton-list__row">
              <span className="app-loading-bone block size-8 shrink-0 rounded-[var(--app-radius)]" />
              <div className="grid min-w-0 flex-1 gap-1.5">
                <span className="app-loading-bone block h-3.5 w-48 max-w-full rounded-[var(--app-radius-small)]" />
                <span className="app-loading-bone block h-2.5 w-28 rounded-[var(--app-radius-small)] opacity-75" />
              </div>
              <div className="flex shrink-0 items-center gap-2">
                <span className="app-loading-bone block h-7 w-16 rounded-[var(--app-radius)]" />
                <span className="app-loading-bone block h-7 w-16 rounded-[var(--app-radius)]" />
              </div>
            </div>
          ))}
        </div>
      ) : null}
    </div>
  );
}

/** Compact inline loading indicator for asynchronous sub-rows inside already mounted cards. */
export function SettingsInlineSkeleton({
  label,
  className,
}: {
  label: string;
  className?: string | undefined;
}): ReactElement {
  return (
    <span className={cn("settings-inline-skeleton", className)} role="status">
      <Spinner size={13} />
      <span>{label}</span>
    </span>
  );
}
