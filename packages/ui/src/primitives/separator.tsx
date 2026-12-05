import { Separator as BaseSeparator } from "@base-ui/react/separator";
import type { ComponentProps, ReactElement } from "react";

import { cn } from "../lib/cn.js";

export type SeparatorProps = Omit<ComponentProps<typeof BaseSeparator>, "className"> & {
  className?: string | undefined;
};

export function Separator({
  className,
  orientation = "horizontal",
  ...props
}: SeparatorProps): ReactElement {
  return (
    <BaseSeparator
      data-slot="separator"
      orientation={orientation}
      className={cn(
        "shrink-0 bg-[var(--app-border)]",
        orientation === "horizontal" ? "h-px w-full" : "h-full w-px",
        className,
      )}
      {...props}
    />
  );
}
