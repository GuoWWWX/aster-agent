import { Select as SelectPrimitive } from "@base-ui/react/select";
import { Check, ChevronDown, ChevronUp } from "lucide-react";
import { Children, isValidElement, type ComponentProps, type ReactElement, type ReactNode } from "react";

import { cn } from "../lib/cn.js";
import { useOverlayZIndex } from "../portal/overlay-layer.js";
import { useOverlayPortalContainer } from "../portal/overlay-portal.js";

type SelectProps = Omit<SelectPrimitive.Root.Props<string>, "multiple" | "onValueChange"> & {
  onValueChange?: ((value: string) => void) | undefined;
};

export const SelectGroup = SelectPrimitive.Group;

export function Select({ children, items, onValueChange, value, defaultValue, ...props }: SelectProps): ReactElement {
  return (
    <SelectPrimitive.Root
      {...props}
      value={value === "" ? null : value}
      defaultValue={defaultValue === "" ? null : defaultValue}
      items={items ?? selectItemLabels(children)}
      onValueChange={(next) => {
        if (next !== null) onValueChange?.(next);
      }}
    >
      {children}
    </SelectPrimitive.Root>
  );
}

// Existing selects declare their options inline. Read the React elements without
// mounting the list so the trigger has the same label before the first opening.
function selectItemLabels(children: ReactNode): ReadonlyArray<{ value: string; label: ReactNode }> {
  const labels: Array<{ value: string; label: ReactNode }> = [];
  function collect(nodes: ReactNode): void {
    Children.forEach(nodes, (node) => {
      if (!isValidElement<{ children?: ReactNode; value?: unknown }>(node)) return;
      if (node.type === SelectItem && typeof node.props.value === "string") {
        labels.push({ value: node.props.value, label: node.props.children });
      } else if (node.type !== SelectTrigger) {
        collect(node.props.children);
      }
    });
  }
  collect(children);
  return labels;
}

export function SelectTrigger({
  children,
  className,
  showIndicator = true,
  ...props
}: Omit<ComponentProps<typeof SelectPrimitive.Trigger>, "className"> & {
  className?: string | undefined;
  showIndicator?: boolean | undefined;
}): ReactElement {
  return (
    <SelectPrimitive.Trigger
      className={cn(
        "group inline-flex h-8 min-w-0 items-center justify-between gap-2 rounded-[var(--app-radius)] border border-[var(--app-border)] bg-[var(--app-panel)] px-2 text-[length:var(--app-font-size-control)] font-medium text-[var(--app-foreground)] shadow-[var(--app-shadow-control)] outline-none transition-[border-color,box-shadow,background-color,color,transform] duration-150 hover:bg-[var(--app-hover)] active:scale-[0.99] focus-visible:border-[var(--app-focus-ring)] focus-visible:ring-2 focus-visible:ring-[var(--app-focus-ring)] data-[popup-open]:border-[var(--app-focus-ring)] data-[popup-open]:bg-[var(--app-hover)] disabled:pointer-events-none disabled:cursor-not-allowed disabled:opacity-50 [&_[data-slot=select-value]]:truncate",
        className,
      )}
      data-slot="select-trigger"
      {...props}
    >
      {children}
      {showIndicator ? (
        <SelectPrimitive.Icon
          render={
            <ChevronDown
              aria-hidden="true"
              className="shrink-0 text-[var(--app-muted-foreground)] transition-transform duration-150 group-data-[popup-open]:rotate-180 data-[popup-open]:rotate-180 motion-reduce:transition-none"
              size={14}
            />
          }
          children={null}
        />
      ) : null}
    </SelectPrimitive.Trigger>
  );
}

export function SelectValue(
  props: ComponentProps<typeof SelectPrimitive.Value>,
): ReactElement {
  return <SelectPrimitive.Value data-slot="select-value" {...props} />;
}

export function SelectContent({
  children,
  className,
  align,
  alignItemWithTrigger = false,
  collisionPadding = 8,
  side,
  sideOffset = 6,
  ...props
}: Pick<SelectPrimitive.Positioner.Props, "align" | "alignItemWithTrigger" | "collisionPadding" | "side" | "sideOffset"> &
  Omit<SelectPrimitive.Popup.Props, "className"> & { className?: string | undefined }): ReactElement {
  const container = useOverlayPortalContainer();
  const zIndex = useOverlayZIndex(100);
  return (
    <SelectPrimitive.Portal container={container}>
      <SelectPrimitive.Positioner
        align={align}
        alignItemWithTrigger={alignItemWithTrigger}
        collisionPadding={collisionPadding}
        side={side}
        sideOffset={sideOffset}
        style={{ zIndex }}
      >
        <SelectPrimitive.Popup
          className={cn(
            "relative flex max-h-[min(18rem,var(--available-height))] w-max min-w-[max(140px,min(var(--anchor-width),320px))] max-w-[min(360px,var(--available-width),calc(100vw-24px))] flex-col overflow-hidden rounded-[10px] border border-[var(--app-popover-border)] bg-[var(--app-popover)] text-[var(--app-foreground)] shadow-[var(--app-shadow-popup)] outline-none",
            className,
          )}
          data-ui-popup=""
          data-slot="select-content"
          data-native-view-overlay=""
          {...props}
        >
          <SelectScrollUpButton />
          <SelectPrimitive.List className="flex min-h-0 flex-col gap-0.5 overflow-y-auto [scrollbar-gutter:auto] p-1">
            {children}
          </SelectPrimitive.List>
          <SelectScrollDownButton />
        </SelectPrimitive.Popup>
      </SelectPrimitive.Positioner>
    </SelectPrimitive.Portal>
  );
}

export function SelectGroupLabel({
  className,
  ...props
}: Omit<ComponentProps<typeof SelectPrimitive.GroupLabel>, "className"> & { className?: string | undefined }): ReactElement {
  return (
    <SelectPrimitive.GroupLabel
      data-slot="select-label"
      className={cn("px-2.5 py-1 text-[length:var(--app-font-size-caption)] font-medium text-[var(--app-muted-foreground)]", className)}
      {...props}
    />
  );
}

export function SelectItem({
  children,
  className,
  ...props
}: Omit<ComponentProps<typeof SelectPrimitive.Item>, "className"> & { className?: string | undefined }): ReactElement {
  return (
    <SelectPrimitive.Item
      className={cn(
        "relative flex min-h-8 w-full min-w-0 cursor-pointer select-none items-center justify-between gap-2 rounded-[6px] px-2.5 py-1 text-[length:var(--app-font-size-control)] font-normal outline-none transition-[background-color,color,box-shadow] duration-100 data-[highlighted]:not-data-[selected]:bg-[var(--app-hover)] data-[highlighted]:not-data-[selected]:text-[var(--app-foreground)] data-[selected]:bg-[var(--app-selection-surface,var(--app-selection))] data-[selected]:font-medium data-[selected]:text-[var(--app-selection-foreground,var(--app-foreground))] data-[selected]:shadow-[var(--app-selection-shadow,var(--app-shadow-control))] data-[selected]:ring-1 data-[selected]:ring-inset data-[selected]:ring-[var(--app-selection-surface-border,var(--app-selection-border))] data-[disabled]:pointer-events-none data-[disabled]:opacity-45",
        className,
      )}
      data-slot="select-item"
      {...props}
    >
      <SelectPrimitive.ItemText className="block min-w-0 flex-1 truncate">{children}</SelectPrimitive.ItemText>
      <SelectPrimitive.ItemIndicator className="ml-auto flex shrink-0 items-center text-[var(--app-selection-foreground,var(--app-foreground))]">
        <Check aria-hidden="true" className="size-3.5" />
      </SelectPrimitive.ItemIndicator>
    </SelectPrimitive.Item>
  );
}

export function SelectSeparator({
  className,
  ...props
}: Omit<ComponentProps<typeof SelectPrimitive.Separator>, "className"> & { className?: string | undefined }): ReactElement {
  return (
    <SelectPrimitive.Separator
      data-slot="select-separator"
      className={cn("my-1 h-px bg-[var(--app-border)]", className)}
      {...props}
    />
  );
}

function SelectScrollUpButton({
  className,
  ...props
}: Omit<ComponentProps<typeof SelectPrimitive.ScrollUpArrow>, "className"> & { className?: string | undefined }): ReactElement {
  return (
    <SelectPrimitive.ScrollUpArrow
      data-slot="select-scroll-up-button"
      className={cn(
        "inset-x-0 top-0 z-10 flex h-5 w-full shrink-0 cursor-default items-center justify-center rounded-t-[9px] bg-[linear-gradient(to_bottom,var(--app-popover)_70%,transparent)] text-[var(--app-muted-foreground)]",
        className,
      )}
      {...props}
    >
      <ChevronUp aria-hidden="true" size={13} />
    </SelectPrimitive.ScrollUpArrow>
  );
}

function SelectScrollDownButton({
  className,
  ...props
}: Omit<ComponentProps<typeof SelectPrimitive.ScrollDownArrow>, "className"> & { className?: string | undefined }): ReactElement {
  return (
    <SelectPrimitive.ScrollDownArrow
      data-slot="select-scroll-down-button"
      className={cn(
        "inset-x-0 bottom-0 z-10 flex h-5 w-full shrink-0 cursor-default items-center justify-center rounded-b-[9px] bg-[linear-gradient(to_top,var(--app-popover)_70%,transparent)] text-[var(--app-muted-foreground)]",
        className,
      )}
      {...props}
    >
      <ChevronDown aria-hidden="true" size={13} />
    </SelectPrimitive.ScrollDownArrow>
  );
}
