import { Select as SelectPrimitive } from "@base-ui/react/select";
import { ChevronDown, ChevronUp } from "lucide-react";
import { Children, isValidElement, type ComponentProps, type ReactElement, type ReactNode } from "react";

import { cn } from "../../lib/cn.js";
import { useNativeOverlayContainer } from "./native-overlay-provider.js";
import { useOverlayZIndex } from "./overlay-layer.js";

type SelectProps = Omit<SelectPrimitive.Root.Props<string>, "multiple" | "onValueChange"> & {
  onValueChange?: (value: string) => void;
};

export function Select({ children, items, onValueChange, value, defaultValue, ...props }: SelectProps): ReactElement {
  return (
    <SelectPrimitive.Root
      {...props}
      value={value === "" ? null : value}
      defaultValue={defaultValue === "" ? null : defaultValue}
      items={items ?? selectItemLabels(children)}
      onValueChange={(next) => { if (next !== null) onValueChange?.(next); }}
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
}: Omit<ComponentProps<typeof SelectPrimitive.Trigger>, "className"> & { className?: string; showIndicator?: boolean }): ReactElement {
  return (
    <SelectPrimitive.Trigger
      className={cn(
        "inline-flex h-8 min-w-0 items-center justify-between gap-2 rounded-[var(--app-radius)] border border-[var(--app-border)] bg-[var(--app-panel)] px-2 text-[length:var(--app-font-size-control)] font-medium text-[var(--app-foreground)] shadow-[0_1px_2px_rgba(15,23,42,0.04)] outline-none transition-[border-color,box-shadow,background-color,color] hover:bg-[var(--app-hover)] focus-visible:border-[var(--app-focus-ring)] focus-visible:ring-2 focus-visible:ring-[var(--app-focus-ring)] data-[popup-open]:bg-[var(--app-hover)] disabled:pointer-events-none disabled:cursor-not-allowed disabled:opacity-50 [&_[data-slot=select-value]]:truncate",
        className,
      )}
      data-slot="select-trigger"
      {...props}
    >
      {children}
      {showIndicator ? (
        <SelectPrimitive.Icon render={<ChevronDown
            aria-hidden="true"
            className="shrink-0 text-[var(--app-muted-foreground)]"
            size={14}
          />} children={null} />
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
  sideOffset = 4,
  ...props
}: Pick<SelectPrimitive.Positioner.Props, "align" | "alignItemWithTrigger" | "collisionPadding" | "side" | "sideOffset">
  & Omit<SelectPrimitive.Popup.Props, "className"> & { className?: string }): ReactElement {
  const container = useNativeOverlayContainer();
  const zIndex = useOverlayZIndex(100);
  return (
    <SelectPrimitive.Portal container={container}>
      <SelectPrimitive.Positioner align={align} alignItemWithTrigger={alignItemWithTrigger} collisionPadding={collisionPadding} side={side} sideOffset={sideOffset} style={{ zIndex }}>
      <SelectPrimitive.Popup
        className={cn(
          "flex max-h-[var(--available-height)] w-max min-w-[var(--anchor-width)] max-w-[var(--available-width)] flex-col overflow-hidden outline-none rounded-[var(--app-radius)] border border-[var(--app-border)] bg-[var(--app-panel)] text-[var(--app-foreground)] shadow-[0_12px_28px_rgba(15,23,42,0.16)]",
          className,
        )}
        data-ui-popup=""
        data-slot="select-content"
        data-native-view-overlay=""
        {...props}
      >
        <SelectScrollUpButton />
        <SelectPrimitive.List className="min-h-0 overflow-y-auto p-1.5">
          {children}
        </SelectPrimitive.List>
        <SelectScrollDownButton />
      </SelectPrimitive.Popup>
      </SelectPrimitive.Positioner>
    </SelectPrimitive.Portal>
  );
}

export function SelectItem({
  children,
  className,
  ...props
}: Omit<ComponentProps<typeof SelectPrimitive.Item>, "className"> & { className?: string }): ReactElement {
  return (
    <SelectPrimitive.Item
      className={cn(
        "relative flex h-8 min-w-0 cursor-default select-none items-center rounded-[var(--app-radius)] px-2.5 py-1 text-[length:var(--app-font-size-control)] font-medium outline-none data-[selected]:bg-[var(--app-selection)] data-[selected]:text-[var(--app-selection-foreground)] data-[disabled]:pointer-events-none data-[highlighted]:not-data-[selected]:bg-[var(--app-hover)] data-[highlighted]:not-data-[selected]:text-[var(--app-foreground)] data-[disabled]:opacity-50",
        className,
      )}
      data-slot="select-item"
      {...props}
    >
      <SelectPrimitive.ItemText className="min-w-0 flex-1 truncate">{children}</SelectPrimitive.ItemText>
    </SelectPrimitive.Item>
  );
}

function SelectScrollUpButton(
  props: ComponentProps<typeof SelectPrimitive.ScrollUpArrow>,
): ReactElement {
  return (
    <SelectPrimitive.ScrollUpArrow
      className="flex h-6 shrink-0 cursor-default items-center justify-center"
      {...props}
    >
      <ChevronUp aria-hidden="true" size={13} />
    </SelectPrimitive.ScrollUpArrow>
  );
}

function SelectScrollDownButton(
  props: ComponentProps<typeof SelectPrimitive.ScrollDownArrow>,
): ReactElement {
  return (
    <SelectPrimitive.ScrollDownArrow
      className="flex h-6 shrink-0 cursor-default items-center justify-center"
      {...props}
    >
      <ChevronDown aria-hidden="true" size={13} />
    </SelectPrimitive.ScrollDownArrow>
  );
}
