import { Popover as PopoverPrimitive } from "@base-ui/react/popover";
import type { ComponentProps, ReactElement } from "react";

import { cn } from "../../lib/cn.js";
import { useNativeOverlayContainer } from "./native-overlay-provider.js";
import { useOverlayZIndex } from "./overlay-layer.js";

export const Popover = PopoverPrimitive.Root;
export const PopoverTrigger = PopoverPrimitive.Trigger;

type PositionerProps = Pick<ComponentProps<typeof PopoverPrimitive.Positioner>,
  "align" | "alignOffset" | "anchor" | "collisionPadding" | "side" | "sideOffset">;

export function PopoverContent({
  align,
  alignOffset,
  anchor,
  className,
  collisionPadding = 10,
  side = "top",
  sideOffset = 8,
  ...props
}: PositionerProps & Omit<ComponentProps<typeof PopoverPrimitive.Popup>, "className"> & { className?: string }): ReactElement {
  const container = useNativeOverlayContainer();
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
          data-native-view-overlay=""
          data-ui-popup=""
          className={cn("max-h-[var(--available-height)] overflow-auto outline-none", className)}
          {...props}
        />
      </PopoverPrimitive.Positioner>
    </PopoverPrimitive.Portal>
  );
}
