import type { ComponentProps, ReactElement } from "react";

import { cn } from "../lib/cn.js";

export function Card({ className, ...props }: ComponentProps<"section">): ReactElement {
  return (
    <section
      data-slot="card"
      className={cn(
        "min-w-0 rounded-[var(--app-radius-large)] border border-[var(--app-border)] bg-[var(--app-panel)] text-[var(--app-foreground)] shadow-[var(--app-shadow-card)]",
        className,
      )}
      {...props}
    />
  );
}

export function CardHeader({ className, ...props }: ComponentProps<"div">): ReactElement {
  return (
    <div
      data-slot="card-header"
      className={cn("flex items-start justify-between gap-3 p-4 pb-2", className)}
      {...props}
    />
  );
}

export function CardTitle({ className, ...props }: ComponentProps<"h3">): ReactElement {
  return (
    <h3
      data-slot="card-title"
      className={cn("m-0 text-[length:var(--app-font-size-body)] font-semibold text-[var(--app-foreground)]", className)}
      {...props}
    />
  );
}

export function CardDescription({ className, ...props }: ComponentProps<"p">): ReactElement {
  return (
    <p
      data-slot="card-description"
      className={cn("m-0 text-[length:var(--app-font-size-control)] text-[var(--app-muted-foreground)]", className)}
      {...props}
    />
  );
}

export function CardContent({ className, ...props }: ComponentProps<"div">): ReactElement {
  return (
    <div
      data-slot="card-content"
      className={cn("px-4 pb-4", className)}
      {...props}
    />
  );
}

export function CardFooter({ className, ...props }: ComponentProps<"div">): ReactElement {
  return (
    <div
      data-slot="card-footer"
      className={cn("flex items-center justify-end gap-2 border-t border-[var(--app-border)] px-4 py-3", className)}
      {...props}
    />
  );
}
