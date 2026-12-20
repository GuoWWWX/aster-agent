import { Checkbox as BaseCheckbox } from "@base-ui/react/checkbox";
import { Check } from "lucide-react";
import type { ComponentProps, ReactElement } from "react";

import { cn } from "../lib/cn.js";

export type CheckboxProps = Omit<ComponentProps<typeof BaseCheckbox.Root>, "className"> & {
  className?: string | undefined;
};

export function Checkbox({ className, ...props }: CheckboxProps): ReactElement {
  return (
    <BaseCheckbox.Root
      data-slot="checkbox"
      className={cn(
        "inline-flex size-4 shrink-0 items-center justify-center rounded-[var(--app-radius-small)] border border-[var(--app-border)] bg-[var(--app-panel)] text-[var(--app-primary-action-foreground)] shadow-[var(--app-shadow-control)] outline-none transition-[background-color,border-color,box-shadow] duration-150 hover:border-[var(--app-muted-foreground)] focus-visible:ring-2 focus-visible:ring-[var(--app-focus-ring)] data-[checked]:border-[var(--app-primary-action)] data-[checked]:bg-[var(--app-primary-action)] disabled:pointer-events-none disabled:opacity-45",
        className,
      )}
      {...props}
    >
      <BaseCheckbox.Indicator data-slot="checkbox-indicator" className="flex items-center justify-center text-current">
        <Check aria-hidden="true" className="size-3" strokeWidth={2.5} />
      </BaseCheckbox.Indicator>
    </BaseCheckbox.Root>
  );
}
