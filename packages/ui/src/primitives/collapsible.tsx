import { Collapsible as CollapsiblePrimitive } from "@base-ui/react/collapsible";
import type { ComponentProps, ReactElement, ReactNode } from "react";

import { cn } from "../lib/cn.js";

export const Collapsible = CollapsiblePrimitive.Root;
export const CollapsibleTrigger = CollapsiblePrimitive.Trigger;

export type CollapsiblePanelProps = Omit<
  ComponentProps<typeof CollapsiblePrimitive.Panel>,
  "className"
> & {
  className?: string | undefined;
};

/** Animated collapsible panel backed by Base UI Collapsible.Panel. */
export function CollapsiblePanel({
  children,
  className,
  ...props
}: CollapsiblePanelProps): ReactElement {
  return (
    <CollapsiblePrimitive.Panel
      className={cn("min-w-0", className)}
      data-slot="collapsible-panel"
      data-ui-collapsible-panel=""
      {...props}
    >
      <div className="min-h-0 min-w-0 overflow-hidden" data-ui-collapsible-inner="">
        {children}
      </div>
    </CollapsiblePrimitive.Panel>
  );
}

export type CollapsibleSectionProps = CollapsiblePanelProps & {
  children: ReactNode;
  open: boolean;
  rootClassName?: string | undefined;
};

/** Controlled collapsible section providing smooth expand and collapse transitions. */
export function CollapsibleSection({
  children,
  className,
  open,
  rootClassName,
  ...props
}: CollapsibleSectionProps): ReactElement {
  return (
    <CollapsiblePrimitive.Root
      className={cn("min-w-0", rootClassName)}
      data-slot="collapsible"
      data-ui-collapsible=""
      open={open}
    >
      <CollapsiblePanel className={className} {...props}>
        {children}
      </CollapsiblePanel>
    </CollapsiblePrimitive.Root>
  );
}
