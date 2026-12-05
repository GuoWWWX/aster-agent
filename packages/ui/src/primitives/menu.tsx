import { Menu as MenuPrimitive } from "@base-ui/react/menu";
import type { ReactElement, ReactNode } from "react";

import { cn } from "../lib/cn.js";
import { useLastOpenValue } from "../lib/use-last-open-value.js";
import { useOverlayZIndex } from "../portal/overlay-layer.js";
import { useOverlayPortalContainer } from "../portal/overlay-portal.js";

export function Menu(props: MenuPrimitive.Root.Props): ReactElement {
  return <MenuPrimitive.Root modal={false} {...props} />;
}

export const MenuTrigger = MenuPrimitive.Trigger;
export const MenuRadioGroup = MenuPrimitive.RadioGroup;

export function MenuSeparator({
  className,
  ...props
}: Omit<MenuPrimitive.Separator.Props, "className"> & { className?: string | undefined }): ReactElement {
  return <MenuPrimitive.Separator className={cn("my-1 h-px bg-[var(--app-border)]", className)} {...props} />;
}

type MenuContentProps = Pick<
  MenuPrimitive.Positioner.Props,
  "align" | "anchor" | "collisionPadding" | "side" | "sideOffset"
> &
  Omit<MenuPrimitive.Popup.Props, "className"> & { className?: string | undefined };

export function MenuContent({
  align = "start",
  anchor,
  collisionPadding = 8,
  side = "bottom",
  sideOffset = 6,
  className,
  ...props
}: MenuContentProps): ReactElement {
  const container = useOverlayPortalContainer();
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
          className={cn(
            "flex max-h-[var(--available-height)] min-w-[152px] max-w-[min(320px,var(--available-width),calc(100vw-20px))] flex-col gap-0.5 overflow-y-auto overflow-x-hidden [scrollbar-gutter:auto] rounded-[10px] border border-[var(--app-popover-border)] bg-[var(--app-popover)] p-1 text-[var(--app-foreground)] shadow-[var(--app-shadow-popup)] outline-none",
            className,
          )}
          data-slot="menu-content"
          data-native-view-overlay=""
          data-ui-popup=""
          {...props}
        />
      </MenuPrimitive.Positioner>
    </MenuPrimitive.Portal>
  );
}

const menuItemBase =
  "flex min-h-8 w-full cursor-pointer select-none items-center gap-2 rounded-[6px] px-2.5 py-1 text-left text-[length:var(--app-font-size-control)] text-[var(--app-foreground)] outline-none transition-colors duration-100 data-[highlighted]:bg-[var(--app-hover)] data-[disabled]:pointer-events-none data-[disabled]:opacity-45 [&_svg]:shrink-0";

export function MenuItem({
  className,
  variant = "default",
  ...props
}: Omit<MenuPrimitive.Item.Props, "className"> & {
  className?: string | undefined;
  variant?: "default" | "destructive" | undefined;
}): ReactElement {
  return (
    <MenuPrimitive.Item
      className={cn(
        menuItemBase,
        variant === "destructive" ? "text-[var(--app-destructive)]" : undefined,
        className,
      )}
      nativeButton
      render={<button type="button" />}
      {...props}
    />
  );
}

export function MenuRadioItem({
  className,
  ...props
}: Omit<MenuPrimitive.RadioItem.Props, "className"> & { className?: string | undefined }): ReactElement {
  return <MenuPrimitive.RadioItem className={cn(menuItemBase, className)} nativeButton render={<button type="button" />} {...props} />;
}

export function MenuCheckboxItem({
  className,
  ...props
}: Omit<MenuPrimitive.CheckboxItem.Props, "className"> & { className?: string | undefined }): ReactElement {
  return <MenuPrimitive.CheckboxItem className={cn(menuItemBase, className)} nativeButton render={<button type="button" />} {...props} />;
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
