import { ChevronUp } from "lucide-react";
import type { ReactElement, ReactNode } from "react";
import { cn } from "@agent/ui";

const ALIGN_CLASS: Record<"start" | "center" | "end", string> = {
  start: "left-0",
  center: "left-1/2 -translate-x-1/2",
  end: "right-0",
};

/** Compact trigger pill that expands its option panel upward on hover or click. */
export function StyleSubControl({
  align = "center",
  ariaLabel,
  children,
  id,
  isOpen,
  overlay,
  triggerContent,
  onOpenHover,
  onPin,
  onScheduleClose,
  onTogglePin,
}: {
  align?: "start" | "center" | "end";
  ariaLabel: string;
  children: ReactNode;
  id: string;
  isOpen: boolean;
  overlay: boolean;
  triggerContent: ReactNode;
  onOpenHover: (id: string) => void;
  onPin?: (id: string) => void;
  onScheduleClose: (id: string) => void;
  onTogglePin: (id: string) => void;
}): ReactElement {
  return (
    <div
      className="relative flex items-center"
      onMouseEnter={() => onOpenHover(id)}
      onMouseLeave={() => onScheduleClose(id)}
    >
      <button
        aria-expanded={isOpen}
        aria-haspopup="true"
        aria-label={ariaLabel}
        className={cn(
          "inline-flex h-6 items-center gap-1 rounded-md px-1.5 text-xs font-medium whitespace-nowrap transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--app-focus-ring)]",
          isOpen
            ? overlay
              ? "bg-white/20 text-white"
              : "bg-[var(--app-accent-soft)] text-[var(--app-accent)]"
            : overlay
              ? "text-zinc-200 hover:bg-white/12 hover:text-white"
              : "text-[var(--app-foreground)] hover:bg-[var(--app-hover)]",
        )}
        data-style-control={id}
        type="button"
        onClick={() => onTogglePin(id)}
      >
        {triggerContent}
        <ChevronUp
          aria-hidden="true"
          className={cn("shrink-0 opacity-65 transition-transform", isOpen && "rotate-180 opacity-100")}
          size={11}
        />
      </button>

      {isOpen ? (
        <div
          className={cn("pointer-events-auto absolute bottom-full z-40 pb-1.5", ALIGN_CLASS[align])}
          data-style-subpopover={id}
          onMouseEnter={() => onOpenHover(id)}
          onMouseLeave={() => onScheduleClose(id)}
          onPointerDown={() => onPin?.(id)}
        >
          <div
            className={cn(
              "w-max max-w-[min(280px,calc(100vw-32px))] rounded-xl border p-1.5 shadow-xl",
              overlay
                ? "border-white/15 bg-black/90 text-zinc-100 backdrop-blur-md"
                : "border-[var(--app-border)] bg-[var(--app-panel)] text-[var(--app-foreground)]",
            )}
          >
            {children}
          </div>
        </div>
      ) : null}
    </div>
  );
}

/** Choice item button rendered inside collapsible style sub-popovers. */
export function StyleChoiceButton({
  active,
  ariaLabel,
  icon,
  label,
  overlay,
  onClick,
}: {
  active: boolean;
  ariaLabel?: string;
  icon?: ReactNode;
  label: string;
  overlay: boolean;
  onClick: () => void;
}): ReactElement {
  return (
    <button
      aria-label={ariaLabel ?? label}
      aria-pressed={active}
      className={cn(
        "inline-flex h-6 items-center gap-1 rounded px-2 text-xs font-medium whitespace-nowrap transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--app-focus-ring)]",
        active
          ? overlay
            ? "bg-white/20 text-white"
            : "bg-[var(--app-accent-soft)] text-[var(--app-accent)]"
          : overlay
            ? "text-zinc-300 hover:bg-white/10 hover:text-white"
            : "text-[var(--app-muted-foreground)] hover:bg-[var(--app-hover)] hover:text-[var(--app-foreground)]",
      )}
      type="button"
      onClick={onClick}
    >
      {icon}
      <span>{label}</span>
    </button>
  );
}

/** Choice-list trigger that expands its option row upward on hover or click. */
export function StyleChoiceSubControl({
  align = "center",
  ariaLabel,
  groupLabel,
  id,
  isOpen,
  options,
  overlay,
  triggerContent,
  onOpenHover,
  onPin,
  onScheduleClose,
  onTogglePin,
}: {
  align?: "start" | "center" | "end";
  ariaLabel: string;
  groupLabel: string;
  id: string;
  isOpen: boolean;
  options: ReadonlyArray<{ id: string; label: string; active: boolean; icon?: ReactNode; onSelect: () => void }>;
  overlay: boolean;
  triggerContent: ReactNode;
  onOpenHover: (id: string) => void;
  onPin: (id: string) => void;
  onScheduleClose: (id: string) => void;
  onTogglePin: (id: string) => void;
}): ReactElement {
  return (
    <StyleSubControl
      align={align}
      ariaLabel={ariaLabel}
      id={id}
      isOpen={isOpen}
      overlay={overlay}
      triggerContent={triggerContent}
      onOpenHover={onOpenHover}
      onPin={onPin}
      onScheduleClose={onScheduleClose}
      onTogglePin={onTogglePin}
    >
      <div className="flex items-center gap-1" role="group" aria-label={groupLabel}>
        {options.map((item) => (
          <StyleChoiceButton
            key={item.id}
            active={item.active}
            icon={item.icon}
            label={item.label}
            overlay={overlay}
            onClick={item.onSelect}
          />
        ))}
      </div>
    </StyleSubControl>
  );
}

/** Numeric style control that opens an upward slider bar on hover or click. */
export function StyleSliderSubControl({
  align = "center",
  ariaLabel,
  hollowPreview = false,
  id,
  isOpen,
  max,
  min,
  overlay,
  prefixLabel,
  sliderLabel,
  step,
  unit = "px",
  value,
  onChange,
  onOpenHover,
  onPin,
  onScheduleClose,
  onTogglePin,
}: {
  align?: "start" | "center" | "end";
  ariaLabel: string;
  hollowPreview?: boolean;
  id: string;
  isOpen: boolean;
  max: number;
  min: number;
  overlay: boolean;
  prefixLabel?: string;
  sliderLabel: string;
  step: number;
  unit?: string;
  value: number;
  onChange: (value: number) => void;
  onOpenHover: (id: string) => void;
  onPin: (id: string) => void;
  onScheduleClose: (id: string) => void;
  onTogglePin: (id: string) => void;
}): ReactElement {
  const clampedValue = Math.min(max, Math.max(min, value));
  const ratio = max > min ? (clampedValue - min) / (max - min) : 0.5;
  const previewPx = Math.round(5 + ratio * 11);
  const dotPx = Math.min(10, Math.max(5, Math.round(previewPx * 0.65)));
  const formattedValue = step < 1 ? Number(clampedValue.toFixed(1)) : Math.round(clampedValue);
  const valueWidthClass = unit.length === 0 ? "w-9" : "w-[52px]";

  return (
    <StyleSubControl
      align={align}
      ariaLabel={ariaLabel}
      id={id}
      isOpen={isOpen}
      overlay={overlay}
      triggerContent={
        <span className="inline-flex items-center gap-1">
          {prefixLabel !== undefined ? (
            <span className="opacity-75">{prefixLabel}</span>
          ) : (
            <span className="inline-flex size-3 shrink-0 items-center justify-center" aria-hidden="true">
              <span
                className={cn(
                  "rounded-full",
                  hollowPreview ? "border-[1.5px] border-current" : "bg-current",
                )}
                style={{ width: `${dotPx}px`, height: `${dotPx}px` }}
              />
            </span>
          )}
          <span className={cn("inline-block shrink-0 whitespace-nowrap text-left tabular-nums", valueWidthClass)}>
            {formattedValue}{unit}
          </span>
        </span>
      }
      onOpenHover={onOpenHover}
      onPin={onPin}
      onScheduleClose={onScheduleClose}
      onTogglePin={onTogglePin}
    >
      <div className="flex items-center gap-2 px-1 py-0.5">
        <span className="inline-flex size-5 shrink-0 items-center justify-center" aria-hidden="true">
          <span
            className={cn(
              "rounded-full",
              hollowPreview ? "border-[1.5px] border-current" : "bg-current",
            )}
            style={{ width: `${previewPx}px`, height: `${previewPx}px` }}
          />
        </span>
        <input
          aria-label={sliderLabel}
          className="h-1.5 w-28 cursor-pointer accent-[var(--app-accent)]"
          max={max}
          min={min}
          step={step}
          type="range"
          value={clampedValue}
          onChange={(event) => onChange(Number(event.target.value))}
          onPointerDown={() => onPin(id)}
        />
        <span className={cn("shrink-0 whitespace-nowrap text-right text-xs tabular-nums opacity-85", valueWidthClass)}>
          {formattedValue}{unit}
        </span>
      </div>
    </StyleSubControl>
  );
}
