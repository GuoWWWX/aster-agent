import { cva, type VariantProps } from "class-variance-authority";
import type { ComponentProps, ReactElement, ReactNode } from "react";

import { cn } from "../lib/cn.js";
import { TooltipAnchor } from "./tooltip.js";

const iconButtonVariants = cva(
  "group inline-flex shrink-0 items-center justify-center rounded-[var(--app-radius)] transition-[transform,background-color,color,box-shadow,opacity] duration-150 ease-[cubic-bezier(0.22,1,0.36,1)] active:scale-[0.94] motion-reduce:transition-none motion-reduce:active:scale-100 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--app-focus-ring)] disabled:pointer-events-none disabled:opacity-40",
  {
    variants: {
      size: {
        activity: "size-10",
        compact: "size-8",
        toolbar: "size-7",
        titlebar: "h-9 w-8",
      },
      variant: {
        active:
          "bg-[var(--app-accent)] text-[var(--app-accent-foreground)] hover:bg-[#1d4ed8]",
        selected:
          "bg-[var(--app-selection-surface,var(--app-selection))] text-[var(--app-selection-foreground,var(--app-foreground))] shadow-[var(--app-selection-shadow,var(--app-shadow-control))] ring-1 ring-inset ring-[var(--app-selection-surface-border,var(--app-selection-border))]",
        destructive:
          "text-[var(--app-muted-foreground)] hover:bg-[var(--app-destructive)] hover:text-[var(--app-destructive-foreground)]",
        quiet:
          "text-[var(--app-muted-foreground)] hover:bg-[var(--app-hover)] hover:text-[var(--app-foreground)]",
        titlebar:
          "rounded-none text-[var(--app-muted-foreground)] hover:bg-[var(--app-hover)] hover:text-[var(--app-foreground)]",
      },
    },
    defaultVariants: {
      size: "compact",
      variant: "quiet",
    },
  },
);

export type IconButtonMotion =
  | "none"
  | "nudge-left"
  | "nudge-right"
  | "nudge-up"
  | "lift"
  | "spin-cw"
  | "tilt"
  | "wiggle"
  | "pulse";

export type IconButtonProps = Omit<ComponentProps<"button">, "aria-label" | "children" | "title"> &
  VariantProps<typeof iconButtonVariants> & {
    children: ReactNode;
    iconMotion?: IconButtonMotion | undefined;
    label: string;
    tooltip?: string | undefined;
    tooltipDelay?: number | undefined;
    tooltipInteractive?: boolean | undefined;
    tooltipSide?: "top" | "right" | "bottom" | "left" | undefined;
  };

export function IconButton({
  children,
  className,
  iconMotion,
  label,
  tooltip,
  tooltipDelay = 260,
  tooltipInteractive = false,
  tooltipSide,
  size,
  type = "button",
  variant,
  ...buttonProps
}: IconButtonProps): ReactElement {
  return (
    <TooltipAnchor
      content={tooltip ?? label}
      delay={tooltipDelay}
      disabled={buttonProps.disabled === true}
      interactive={tooltipInteractive}
      side={tooltipSide}
    >
      <button
        {...buttonProps}
        aria-label={label}
        className={cn(iconButtonVariants({ size, variant }), className)}
        data-icon-motion={iconMotion}
        data-slot="icon-button"
        type={type}
      >
        {children}
      </button>
    </TooltipAnchor>
  );
}
