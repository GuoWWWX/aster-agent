import { Menu as MenuPrimitive } from "@base-ui/react/menu";
import type { ReactElement, ReactNode } from "react";

import { cn } from "../../lib/cn.js";
import { useNativeOverlayContainer } from "./native-overlay-provider.js";
import { useOverlayZIndex } from "./overlay-layer.js";
import { useLastOpenValue } from "./use-last-open-value.js";

export function Menu(props: MenuPrimitive.Root.Props): ReactElement {
  return <MenuPrimitive.Root modal={false} {...props} />;
}

export const MenuTrigger = MenuPrimitive.Trigger;
export const MenuRadioGroup = MenuPrimitive.RadioGroup;
export const MenuSeparator = MenuPrimitive.Separator;

type MenuContentProps = Pick<MenuPrimitive.Positioner.Props,
  "align" | "anchor" | "collisionPadding" | "side" | "sideOffset">
  & Omit<MenuPrimitive.Popup.Props, "className"> & { className?: string };

export function MenuContent({
  align = "start",
  anchor,
  collisionPadding = 8,
  side = "bottom",
  sideOffset = 4,
  className,
  ...props
}: MenuContentProps): ReactElement {
  const container = useNativeOverlayContainer();
  const zIndex = useOverlayZIndex(110);
  return (
    <MenuPrimitive.Portal container={container}>
      <MenuPrimitive.Positioner
        align={align}
        anchor={anchor}
        style={{ zIndex }}
        collisionPadding={collisionPadding}
        side={side}
        sideOffset={sideOffset}
      >
        <MenuPrimitive.Popup
          className={cn("max-h-[var(--available-height)] max-w-[var(--available-width)] overflow-auto outline-none", className)}
          data-native-view-overlay=""
          data-ui-popup=""
          {...props}
        />
      </MenuPrimitive.Positioner>
    </MenuPrimitive.Portal>
  );
}

const itemHighlight = "data-[highlighted]:bg-[var(--app-hover)]";

export function MenuItem({ className, ...props }: Omit<MenuPrimitive.Item.Props, "className"> & { className?: string }): ReactElement {
  return <MenuPrimitive.Item className={cn(itemHighlight, className)} nativeButton render={<button type="button" />} {...props} />;
}

export function MenuRadioItem({ className, ...props }: Omit<MenuPrimitive.RadioItem.Props, "className"> & { className?: string }): ReactElement {
  return <MenuPrimitive.RadioItem className={cn(itemHighlight, className)} nativeButton render={<button type="button" />} {...props} />;
}

export function MenuCheckboxItem({ className, ...props }: Omit<MenuPrimitive.CheckboxItem.Props, "className"> & { className?: string }): ReactElement {
  return <MenuPrimitive.CheckboxItem className={cn(itemHighlight, className)} nativeButton render={<button type="button" />} {...props} />;
}

function PointMenuItems<T>({ point, render }: { point: T; render: (point: T) => ReactNode }): ReactNode {
  return render(point);
}

export function PointMenu<T extends { x: number; y: number; trigger?: Element }>({
  point,
  onDismiss,
  children,
  ...props
}: Omit<MenuContentProps, "anchor" | "children"> & {
  point: T | null;
  onDismiss: () => void;
  children: (point: T) => ReactNode;
}): ReactElement {
  const location = useLastOpenValue(point);
  return (
    <Menu open={point !== null} onOpenChange={(open) => { if (!open) onDismiss(); }}>
      {location === null ? null : (
        <MenuContent
          anchor={{ getBoundingClientRect: () => new DOMRect(location.x, location.y, 0, 0) }}
          finalFocus={(interaction) => interaction === "keyboard" && (location.trigger instanceof HTMLElement ? location.trigger : true)}
          sideOffset={0}
          {...props}
        >
          <PointMenuItems point={location} render={children} />
        </MenuContent>
      )}
    </Menu>
  );
}
