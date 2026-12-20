import type { ComponentProps, ReactElement } from "react";

import { cn } from "../lib/cn.js";

export function Label({ className, ...props }: ComponentProps<"label">): ReactElement {
  return (
    <label
      data-slot="label"
      className={cn(
        "inline-flex items-center gap-1.5 text-[length:var(--app-font-size-control)] font-medium text-[var(--app-foreground)] select-none peer-disabled:cursor-not-allowed peer-disabled:opacity-45",
        className,
      )}
      {...props}
    />
  );
}
