import { Dialog as DialogPrimitive } from "@base-ui/react/dialog";
import { X } from "lucide-react";
import { useContext, type ComponentProps, type CSSProperties, type ReactElement, type ReactNode } from "react";

import { cn } from "../lib/cn.js";
import { DialogLayerContext, useOverlayZIndex } from "../portal/overlay-layer.js";
import { useOverlayHost, useOverlayPortalContainer } from "../portal/overlay-portal.js";

export const Dialog = DialogPrimitive.Root;
export const DialogClose = DialogPrimitive.Close;
export const DialogTrigger = DialogPrimitive.Trigger;

export function DialogPortal(props: ComponentProps<typeof DialogPrimitive.Portal>): ReactElement {
  const container = useOverlayPortalContainer();
  return <DialogPrimitive.Portal container={container} {...props} />;
}

export function DialogOverlay({
  className,
  style,
  ...props
}: Omit<ComponentProps<typeof DialogPrimitive.Backdrop>, "className" | "style"> & {
  className?: string | undefined;
  style?: CSSProperties | undefined;
}): ReactElement {
  const { modalBackdropClassName, useModalBackdrop } = useOverlayHost();
  const bounds = useModalBackdrop();
  const zIndex = useOverlayZIndex(100);
  return (
    <DialogPrimitive.Backdrop
      className={cn("fixed inset-0", modalBackdropClassName, className)}
      style={{ ...bounds, zIndex, ...style }}
      data-slot="dialog-overlay"
      data-ui-dialog-backdrop=""
      data-native-view-overlay=""
      {...props}
    />
  );
}

export function DialogContent({
  children,
  className,
  overlayClassName,
  overlayStyle,
  showCloseButton = true,
  style,
  ...props
}: Omit<ComponentProps<typeof DialogPrimitive.Popup>, "className" | "style"> & {
  className?: string | undefined;
  style?: CSSProperties | undefined;
  overlayClassName?: string | undefined;
  overlayStyle?: CSSProperties | undefined;
  showCloseButton?: boolean | undefined;
}): ReactElement {
  const layer = useContext(DialogLayerContext);
  const zIndex = useOverlayZIndex(101);
  return (
    <DialogPortal>
      <DialogOverlay className={overlayClassName} style={overlayStyle} />
      <DialogPrimitive.Popup
        className={cn(
          "fixed left-1/2 top-1/2 grid w-[calc(100vw-2rem)] max-w-lg -translate-x-1/2 -translate-y-1/2 rounded-[12px] border border-[var(--app-popover-border)] bg-[var(--app-popover)] text-[var(--app-foreground)] shadow-[var(--app-shadow-dialog)] outline-none",
          className,
        )}
        style={{ zIndex, ...style }}
        data-slot="dialog-content"
        data-ui-dialog-popup=""
        data-native-view-overlay=""
        {...props}
      >
        <DialogLayerContext.Provider value={layer + 1}>{children}</DialogLayerContext.Provider>
        {showCloseButton ? (
          <DialogPrimitive.Close
            aria-label="关闭"
            className="absolute right-2.5 top-2.5 inline-flex size-7 items-center justify-center rounded-[var(--app-radius)] text-[var(--app-muted-foreground)] transition-[transform,background-color,color] duration-150 hover:bg-[var(--app-hover)] hover:text-[var(--app-foreground)] active:scale-95 motion-reduce:transition-none focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--app-focus-ring)]"
            data-slot="dialog-close"
            title="关闭"
            type="button"
          >
            <X className="size-4" />
          </DialogPrimitive.Close>
        ) : null}
      </DialogPrimitive.Popup>
    </DialogPortal>
  );
}

export function DialogHeader({
  className,
  ...props
}: ComponentProps<"div">): ReactElement {
  return <div className={cn("flex flex-col gap-1", className)} data-slot="dialog-header" {...props} />;
}

export function DialogTitle({
  className,
  ...props
}: Omit<ComponentProps<typeof DialogPrimitive.Title>, "className"> & { className?: string | undefined }): ReactElement {
  return (
    <DialogPrimitive.Title
      className={cn("text-sm font-semibold", className)}
      data-slot="dialog-title"
      {...props}
    />
  );
}

export function DialogDescription({
  className,
  ...props
}: Omit<ComponentProps<typeof DialogPrimitive.Description>, "className"> & { className?: string | undefined }): ReactElement {
  return (
    <DialogPrimitive.Description
      className={cn("text-xs text-[var(--app-muted-foreground)]", className)}
      data-slot="dialog-description"
      {...props}
    />
  );
}

export function DialogFooter({
  children,
  className,
  ...props
}: ComponentProps<"div"> & { children?: ReactNode }): ReactElement {
  return <div className={cn("flex justify-end gap-2", className)} data-slot="dialog-footer" {...props}>{children}</div>;
}
