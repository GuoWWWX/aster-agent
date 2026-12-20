import { Popover as PopoverPrimitive } from "@base-ui/react/popover";
import type { ComponentProps, ReactElement } from "react";

import { cn } from "../lib/cn.js";
import { useOverlayZIndex } from "../portal/overlay-layer.js";
import { useOverlayPortalContainer } from "../portal/overlay-portal.js";

export const Popover = PopoverPrimitive.Root;
export const PopoverTrigger = PopoverPrimitive.Trigger;

type PositionerProps = Pick<
  ComponentProps<typeof PopoverPrimitive.Positioner>,
  "align" | "alignOffset" | "anchor" | "collisionPadding" | "side" | "sideOffset"
>;

export function PopoverContent({
  align,
  alignOffset,
  anchor,
  className,
  collisionPadding = 10,
  side = "top",
  sideOffset = 6,
  ...props
}: PositionerProps &
  Omit<ComponentProps<typeof PopoverPrimitive.Popup>, "className"> & {
    className?: string | undefined;
  }): ReactElement {
  const container = useOverlayPortalContainer();
  const zIndex = useOverlayZIndex(100);
  return (
    <PopoverPrimitive.Portal container={container}>
      <PopoverPrimitive.Positioner
        align={align}
        alignOffset={alignOffset}
        anchor={anchor}
        style={{ zIndex }}
        collisionPadding={collisionPadding}
        side={side}
        sideOffset={sideOffset}
      >
        <PopoverPrimitive.Popup
          data-slot="popover-content"
          data-native-view-overlay=""
          data-ui-popup=""
          className={cn(
            "max-h-[var(--available-height)] max-w-[min(var(--available-width),calc(100vw-20px))] overflow-y-auto overflow-x-hidden [scrollbar-gutter:auto] rounded-[10px] border border-[var(--app-popover-border)] bg-[var(--app-popover)] text-[var(--app-foreground)] shadow-[var(--app-shadow-popup)] outline-none",
            className,
          )}
          {...props}
        />
      </PopoverPrimitive.Positioner>
    </PopoverPrimitive.Portal>
  );
}
