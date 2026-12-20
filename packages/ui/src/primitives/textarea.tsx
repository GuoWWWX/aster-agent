import type { ComponentProps, ReactElement } from "react";

import { cn } from "../lib/cn.js";

export function Textarea({ className, ...props }: ComponentProps<"textarea">): ReactElement {
  return (
    <textarea
      data-slot="textarea"
      className={cn(
        "flex min-h-[72px] w-full min-w-0 rounded-[var(--app-radius)] border border-[var(--app-border)] bg-[var(--app-panel)] px-2.5 py-2 text-[length:var(--app-font-size-control)] text-[var(--app-foreground)] shadow-[var(--app-shadow-control)] outline-none transition-[border-color,background-color,box-shadow] duration-150 placeholder:text-[var(--app-subtle-foreground)] focus-visible:border-[var(--app-focus-ring)] disabled:pointer-events-none disabled:opacity-45",
        className,
      )}
      {...props}
    />
  );
}
