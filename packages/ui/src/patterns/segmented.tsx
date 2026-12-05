import { m, useReducedMotion } from "motion/react";
import { useCallback, useLayoutEffect, useRef, useState, type ReactElement, type ReactNode } from "react";

import { cn } from "../lib/cn.js";

export type SegmentedOption<Value extends string> = {
  value: Value;
  label: ReactNode;
  icon?: ReactNode | undefined;
  disabled?: boolean | undefined;
};

export type SegmentedProps<Value extends string> = {
  value: Value;
  options: readonly SegmentedOption<Value>[];
  onChange: (value: Value) => void;
  ariaLabel: string;
  disabled?: boolean | undefined;
  size?: "xs" | "sm" | "md" | undefined;
  fullWidth?: boolean | undefined;
  className?: string | undefined;
};

/** Spring-animated segmented control compatible with LazyMotion strict mode. */
export function Segmented<Value extends string>({
  value,
  options,
  onChange,
  ariaLabel,
  disabled,
  size = "sm",
  fullWidth = false,
  className,
}: SegmentedProps<Value>): ReactElement {
  const containerRef = useRef<HTMLDivElement>(null);
  const buttonRefs = useRef(new Map<string, HTMLButtonElement>());
  const mountedRef = useRef(false);
  const reducedMotion = useReducedMotion();
  const [thumb, setThumb] = useState<{ left: number; width: number; animate: boolean } | null>(null);

  const measure = useCallback(
    (shouldAnimate: boolean) => {
      const btn = buttonRefs.current.get(value);
      if (btn === undefined || btn.offsetWidth <= 0) return;
      const left = btn.offsetLeft;
      const width = btn.offsetWidth;
      const animate = shouldAnimate && mountedRef.current;
      mountedRef.current = true;
      setThumb((prev) => (prev !== null && prev.left === left && prev.width === width ? prev : { left, width, animate }));
    },
    [value],
  );

  useLayoutEffect(() => {
    measure(true);
  }, [measure, options.length, size, fullWidth]);

  useLayoutEffect(() => {
    const container = containerRef.current;
    if (container === null || typeof ResizeObserver === "undefined") return;
    const observer = new ResizeObserver(() => measure(false));
    observer.observe(container);
    const activeButton = buttonRefs.current.get(value);
    if (activeButton !== undefined) observer.observe(activeButton);
    return () => observer.disconnect();
  }, [measure, value]);

  return (
    <div
      ref={containerRef}
      role="group"
      aria-label={ariaLabel}
      data-slot="segmented"
      className={cn(
        "relative inline-flex items-center gap-0.5 rounded-[var(--app-radius-large)] border border-[var(--app-border)] bg-[var(--app-panel-subtle)] p-0.5 select-none",
        fullWidth && "grid w-full",
        className,
      )}
      style={fullWidth ? { gridTemplateColumns: `repeat(${options.length}, minmax(0, 1fr))` } : undefined}
    >
      {thumb !== null ? (
        <m.span
          aria-hidden="true"
          initial={false}
          animate={{ x: thumb.left, width: thumb.width }}
          transition={
            !thumb.animate || reducedMotion === true
              ? { duration: 0 }
              : { type: "spring", stiffness: 380, damping: 30, mass: 0.75 }
          }
          style={{ willChange: "transform, width" }}
          className="pointer-events-none absolute top-0.5 bottom-0.5 left-0 z-0 rounded-[var(--app-radius)] border border-[var(--app-selection-border)] bg-[var(--app-panel)] shadow-[var(--app-shadow-control)]"
        />
      ) : null}
      {options.map((option) => {
        const active = value === option.value;
        const isDisabled = Boolean(disabled === true || option.disabled === true);
        return (
          <button
            key={option.value}
            ref={(node) => {
              if (node !== null) buttonRefs.current.set(option.value, node);
              else buttonRefs.current.delete(option.value);
            }}
            type="button"
            disabled={isDisabled}
            aria-pressed={active}
            onClick={() => {
              if (!active && !isDisabled) onChange(option.value);
            }}
            className={cn(
              "relative z-10 inline-flex min-w-0 items-center justify-center whitespace-nowrap rounded-[var(--app-radius)] font-medium outline-none transition-colors duration-150 focus-visible:ring-2 focus-visible:ring-[var(--app-focus-ring)] disabled:cursor-not-allowed disabled:opacity-45 [&_svg]:size-3.5 [&_svg]:shrink-0",
              size === "xs"
                ? "h-[22px] px-2 text-[length:var(--app-font-size-caption)]"
                : size === "sm"
                  ? "h-[26px] px-2.5 text-[length:var(--app-font-size-control)]"
                  : "h-8 px-3 text-[length:var(--app-font-size-body)]",
              active ? "font-semibold text-[var(--app-foreground)]" : "text-[var(--app-muted-foreground)] hover:text-[var(--app-foreground)]",
            )}
          >
            <span className="relative z-10 inline-flex min-w-0 max-w-full items-center gap-1.5">
              {option.icon}
              <span className="truncate">{option.label}</span>
            </span>
          </button>
        );
      })}
    </div>
  );
}
