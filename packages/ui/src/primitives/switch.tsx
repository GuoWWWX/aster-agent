import { Switch as BaseSwitch } from "@base-ui/react/switch";
import type { ComponentProps, ReactElement } from "react";

import { cn } from "../lib/cn.js";

export type SwitchProps = Omit<ComponentProps<typeof BaseSwitch.Root>, "className"> & {
  className?: string | undefined;
  size?: "default" | "sm" | undefined;
};

export function Switch({ className, size = "default", ...props }: SwitchProps): ReactElement {
  return (
    <BaseSwitch.Root
      data-slot="switch"
      className={cn(
        "peer inline-flex shrink-0 cursor-pointer items-center rounded-full bg-[var(--app-switch-track)] p-0.5 outline-none transition-colors duration-200 focus-visible:ring-2 focus-visible:ring-[var(--app-focus-ring)] data-[checked]:bg-[var(--app-primary-action)] disabled:cursor-not-allowed disabled:opacity-45",
        size === "sm" ? "h-3.5 w-6" : "h-[18px] w-8",
        className,
      )}
      {...props}
    >
      <BaseSwitch.Thumb
        data-slot="switch-thumb"
        className={cn(
          "pointer-events-none block rounded-full bg-white shadow-xs transition-transform duration-200 ease-[cubic-bezier(0.34,1.56,0.64,1)] motion-reduce:transition-none data-[unchecked]:translate-x-0",
          size === "sm"
            ? "size-2.5 data-[checked]:translate-x-2.5"
            : "size-3.5 data-[checked]:translate-x-3.5",
        )}
      />
    </BaseSwitch.Root>
  );
}
