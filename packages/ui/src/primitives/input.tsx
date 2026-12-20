import { Input as BaseInput } from "@base-ui/react/input";
import type { ComponentProps, ReactElement } from "react";

import { cn } from "../lib/cn.js";

export type InputProps = Omit<ComponentProps<typeof BaseInput>, "className" | "size"> & {
  className?: string | undefined;
  size?: "sm" | "default" | undefined;
};

export function Input({ className, size = "default", ...props }: InputProps): ReactElement {
  return (
    <BaseInput
      data-slot="input"
      className={cn(
        "flex w-full min-w-0 rounded-[var(--app-radius)] border border-[var(--app-border)] bg-[var(--app-panel)] px-2.5 text-[length:var(--app-font-size-control)] text-[var(--app-foreground)] shadow-[var(--app-shadow-control)] outline-none transition-[border-color,background-color,box-shadow] duration-150 placeholder:text-[var(--app-subtle-foreground)] focus-visible:border-[var(--app-focus-ring)] disabled:pointer-events-none disabled:opacity-45",
        size === "sm" ? "h-7" : "h-8",
        className,
      )}
      {...props}
    />
  );
}
