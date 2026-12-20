import { Popover, PopoverContent, PopoverTrigger, TooltipAnchor } from "@agent/ui";
import { Columns2, LayoutGrid, Rows2 } from "lucide-react";
import { useState, type ReactElement } from "react";
import { MAX_SPLIT_PANES, type SplitLayoutPreset } from "../../features/chat/workbench-split/workbench-split-model.js";

const PRESETS: readonly {
  id: SplitLayoutPreset;
  label: string;
  spec: string;
}[] = [
  { id: "single", label: "单屏", spec: "1×1" },
  { id: "cols-2", label: "左右双屏", spec: "1×2" },
  { id: "cols-3", label: "三列分屏", spec: "1×3" },
  { id: "rows-2", label: "上下双屏", spec: "2×1" },
  { id: "grid-2x2", label: "四宫格", spec: "2×2" },
];

function PresetDiagram({ preset }: { preset: SplitLayoutPreset }): ReactElement {
  switch (preset) {
    case "single":
      return (
        <svg aria-hidden="true" className="h-[18px] w-[24px]" fill="none" viewBox="0 0 24 18">
          <rect height="14" rx="2" stroke="currentColor" strokeWidth="1.5" width="20" x="2" y="2" />
        </svg>
      );
    case "cols-2":
      return (
        <svg aria-hidden="true" className="h-[18px] w-[24px]" fill="none" viewBox="0 0 24 18">
          <rect height="14" rx="2" stroke="currentColor" strokeWidth="1.5" width="20" x="2" y="2" />
          <line stroke="currentColor" strokeWidth="1.5" x1="12" x2="12" y1="2" y2="16" />
        </svg>
      );
    case "cols-3":
      return (
        <svg aria-hidden="true" className="h-[18px] w-[24px]" fill="none" viewBox="0 0 24 18">
          <rect height="14" rx="2" stroke="currentColor" strokeWidth="1.5" width="20" x="2" y="2" />
          <line stroke="currentColor" strokeWidth="1.4" x1="8.7" x2="8.7" y1="2" y2="16" />
          <line stroke="currentColor" strokeWidth="1.4" x1="15.3" x2="15.3" y1="2" y2="16" />
        </svg>
      );
    case "rows-2":
      return (
        <svg aria-hidden="true" className="h-[18px] w-[24px]" fill="none" viewBox="0 0 24 18">
          <rect height="14" rx="2" stroke="currentColor" strokeWidth="1.5" width="20" x="2" y="2" />
          <line stroke="currentColor" strokeWidth="1.5" x1="2" x2="22" y1="9" y2="9" />
        </svg>
      );
    case "grid-2x2":
      return (
        <svg aria-hidden="true" className="h-[18px] w-[24px]" fill="none" viewBox="0 0 24 18">
          <rect height="14" rx="2" stroke="currentColor" strokeWidth="1.5" width="20" x="2" y="2" />
          <line stroke="currentColor" strokeWidth="1.4" x1="12" x2="12" y1="2" y2="16" />
          <line stroke="currentColor" strokeWidth="1.4" x1="2" x2="22" y1="9" y2="9" />
        </svg>
      );
  }
}

export function SplitLayoutControl({
  activePreset,
  canSplitDown,
  canSplitRight,
  paneCount,
  rowCount,
  onApplyPreset,
  onSplitFocused,
}: {
  activePreset: SplitLayoutPreset | null;
  canSplitDown: boolean;
  canSplitRight: boolean;
  paneCount: number;
  rowCount: number;
  onApplyPreset: (preset: SplitLayoutPreset) => void;
  onSplitFocused: (direction: "right" | "bottom") => void;
}): ReactElement {
  const [open, setOpen] = useState(false);
  const isSplit = paneCount > 1;
  const tooltipText = isSplit ? `分屏布局 · ${paneCount} 屏` : "分屏布局";

  return (
    <Popover open={open} onOpenChange={setOpen}>
      <TooltipAnchor
        content={tooltipText}
        delay={260}
        interactive={false}
        open={open ? false : undefined}
        side="bottom"
      >
        <PopoverTrigger
          render={
            <button
              aria-label={isSplit ? `分屏布局，当前 ${paneCount} 屏` : "分屏布局"}
              className={`relative mr-0.5 inline-flex h-8 w-8 shrink-0 items-center justify-center rounded-[var(--app-radius)] transition-[background-color,color,transform] duration-150 outline-none focus-visible:ring-2 focus-visible:ring-[var(--app-focus-ring)] active:scale-[0.95] ${
                isSplit
                  ? "bg-[color-mix(in_srgb,var(--app-accent)_10%,transparent)] text-[var(--app-accent)] hover:bg-[color-mix(in_srgb,var(--app-accent)_16%,transparent)] data-[open=true]:bg-[color-mix(in_srgb,var(--app-accent)_18%,transparent)]"
                  : "text-[var(--app-muted-foreground)] hover:bg-[var(--app-hover)] hover:text-[var(--app-foreground)] data-[open=true]:bg-[var(--app-hover)] data-[open=true]:text-[var(--app-foreground)]"
              }`}
              data-app-drag-region="false"
              data-open={open}
              data-pane-count={paneCount}
              data-row-count={rowCount}
              data-split-active={String(isSplit)}
              type="button"
            >
              {rowCount >= 2 ? (
                <LayoutGrid aria-hidden="true" size={16} />
              ) : (
                <Columns2 aria-hidden="true" size={16} />
              )}
              {isSplit ? (
                <span
                  aria-hidden="true"
                  className="pointer-events-none absolute top-0 right-0 flex h-[15px] min-w-[15px] items-center justify-center rounded-full bg-[var(--app-accent)] px-1 text-[10px] leading-none font-semibold text-[var(--app-accent-foreground)] tabular-nums ring-[1.5px] ring-[var(--app-titlebar)]"
                  data-slot="split-badge"
                >
                  {paneCount}
                </span>
              ) : null}
            </button>
          }
        />
      </TooltipAnchor>
      <PopoverContent
        align="end"
        aria-label="分屏布局选项"
        className="w-[min(320px,calc(100vw-24px))] overflow-hidden p-3 text-[length:var(--app-font-size-control)]"
        side="bottom"
        sideOffset={6}
      >
        <div className="mb-2.5 flex items-center justify-between gap-2">
          <span className="font-semibold text-[var(--app-foreground)]">分屏布局</span>
          <span className="text-[length:var(--app-font-size-caption)] text-[var(--app-muted-foreground)] tabular-nums">
            {isSplit ? `当前 ${paneCount}/${MAX_SPLIT_PANES} 屏` : "单屏视图"}
          </span>
        </div>

        <div className="grid grid-cols-5 gap-1.5" role="group" aria-label="分屏预设">
          {PRESETS.map((preset) => {
            const active = activePreset === preset.id;
            return (
              <button
                aria-pressed={active}
                className={`flex flex-col items-center gap-1 rounded-[var(--app-radius)] border px-1 py-2 text-center transition-colors outline-none focus-visible:ring-2 focus-visible:ring-[var(--app-focus-ring)] ${
                  active
                    ? "border-[var(--app-selection-border)] bg-[var(--app-selection)] text-[var(--app-accent)]"
                    : "border-[var(--app-border)] bg-[var(--app-panel-subtle)] text-[var(--app-muted-foreground)] hover:bg-[var(--app-hover)] hover:text-[var(--app-foreground)]"
                }`}
                data-preset={preset.id}
                key={preset.id}
                type="button"
                onClick={() => {
                  onApplyPreset(preset.id);
                  setOpen(false);
                }}
              >
                <PresetDiagram preset={preset.id} />
                <span className="text-[11px] leading-tight font-medium">{preset.label}</span>
              </button>
            );
          })}
        </div>

        <div className="mt-2.5 grid grid-cols-2 gap-1.5">
          <button
            className="flex items-center justify-center gap-1.5 rounded-[var(--app-radius)] border border-[var(--app-border)] bg-[var(--app-panel)] px-2.5 py-1.5 font-medium text-[var(--app-foreground)] transition-colors hover:bg-[var(--app-hover)] disabled:pointer-events-none disabled:opacity-45"
            disabled={!canSplitRight}
            title={!canSplitRight ? `最多支持 ${MAX_SPLIT_PANES} 个分屏` : undefined}
            type="button"
            onClick={() => {
              onSplitFocused("right");
              setOpen(false);
            }}
          >
            <Columns2 aria-hidden="true" size={14} />
            <span>向右新增分屏</span>
          </button>
          <button
            className="flex items-center justify-center gap-1.5 rounded-[var(--app-radius)] border border-[var(--app-border)] bg-[var(--app-panel)] px-2.5 py-1.5 font-medium text-[var(--app-foreground)] transition-colors hover:bg-[var(--app-hover)] disabled:pointer-events-none disabled:opacity-45"
            disabled={!canSplitDown}
            title={!canSplitDown ? `最多支持 ${MAX_SPLIT_PANES} 个分屏` : undefined}
            type="button"
            onClick={() => {
              onSplitFocused("bottom");
              setOpen(false);
            }}
          >
            <Rows2 aria-hidden="true" size={14} />
            <span>向下新增分屏</span>
          </button>
        </div>

        <p className="mt-2.5 text-[length:var(--app-font-size-caption)] leading-relaxed text-[var(--app-muted-foreground)]">
          拖动对话到输入框可 @引用，拖到对话区域左/右/上/下方或标签栏可快速分屏
        </p>
      </PopoverContent>
    </Popover>
  );
}
