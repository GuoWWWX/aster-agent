import { Button as BaseButton } from "@base-ui/react/button";
import { cva, type VariantProps } from "class-variance-authority";
import type { ComponentProps, ReactElement } from "react";

import { cn } from "../lib/cn.js";

export const buttonVariants = cva(
  "inline-flex shrink-0 items-center justify-center gap-1.5 whitespace-nowrap rounded-[var(--app-radius)] border text-[length:var(--app-font-size-control)] font-medium outline-none select-none transition-[transform,background-color,border-color,color,box-shadow,opacity] duration-150 ease-[cubic-bezier(0.22,1,0.36,1)] active:scale-[0.97] motion-reduce:transition-none motion-reduce:active:scale-100 focus-visible:ring-2 focus-visible:ring-[var(--app-focus-ring)] disabled:pointer-events-none disabled:opacity-45 [&_svg]:pointer-events-none [&_svg]:shrink-0",
  {
    variants: {
      variant: {
        primary:
          "border-[var(--app-primary-action)] bg-[var(--app-primary-action)] text-[var(--app-primary-action-foreground)] shadow-[var(--app-shadow-control)] hover:opacity-92",
        default:
          "border-[var(--app-primary-action)] bg-[var(--app-primary-action)] text-[var(--app-primary-action-foreground)] shadow-[var(--app-shadow-control)] hover:opacity-92",
        secondary:
          "border-[var(--app-border)] bg-[var(--app-panel)] text-[var(--app-foreground)] shadow-[var(--app-shadow-control)] hover:bg-[var(--app-hover)]",
        subtle:
          "border-[var(--app-border)] bg-[var(--app-panel-subtle)] text-[var(--app-foreground)] hover:bg-[var(--app-hover)]",
        outline:
          "border-[var(--app-border)] bg-transparent text-[var(--app-foreground)] hover:bg-[var(--app-hover)]",
        ghost:
          "border-transparent bg-transparent text-[var(--app-muted-foreground)] hover:bg-[var(--app-hover)] hover:text-[var(--app-foreground)]",
        destructive:
          "border-[var(--app-destructive)] bg-[var(--app-destructive)] text-[var(--app-destructive-foreground)] shadow-[var(--app-shadow-control)] hover:opacity-92",
      },
      size: {
        xs: "h-6 px-2 text-[length:var(--app-font-size-caption)] rounded-[var(--app-radius-small)]",
        sm: "h-7 px-2.5 text-[length:var(--app-font-size-control)]",
        default: "h-8 px-3",
        lg: "h-9 px-4 text-[length:var(--app-font-size-body)]",
        icon: "size-8 p-0",
        "icon-sm": "size-7 p-0",
      },
    },
    defaultVariants: {
      variant: "secondary",
      size: "default",
    },
  },
);

export type ButtonProps = Omit<ComponentProps<typeof BaseButton>, "className"> &
  VariantProps<typeof buttonVariants> & {
    className?: string | undefined;
  };

export function Button({
  className,
  variant,
  size,
  type = "button",
  ...props
}: ButtonProps): ReactElement {
  return (
    <BaseButton
      data-slot="button"
      type={type}
      className={cn(buttonVariants({ variant, size }), className)}
      {...props}
    />
  );
}
