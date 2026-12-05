import type { ReactElement, ReactNode } from "react";

import { Button } from "../primitives/button.js";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "../primitives/dialog.js";
import { Spinner } from "./loading.js";

export type ConfirmDialogProps = {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  title: ReactNode;
  description?: ReactNode | undefined;
  confirmLabel?: string | undefined;
  cancelLabel?: string | undefined;
  tone?: "default" | "destructive" | undefined;
  busy?: boolean | undefined;
  confirmDisabled?: boolean | undefined;
  onConfirm: () => void | Promise<void>;
  children?: ReactNode | undefined;
};

/** Standardized confirmation dialog supporting async busy locking and destructive actions. */
export function ConfirmDialog({
  open,
  onOpenChange,
  title,
  description,
  confirmLabel = "确认",
  cancelLabel = "取消",
  tone = "default",
  busy = false,
  confirmDisabled = false,
  onConfirm,
  children,
}: ConfirmDialogProps): ReactElement {
  return (
    <Dialog open={open} onOpenChange={(next) => { if (!busy) onOpenChange(next); }}>
      <DialogContent className="gap-4 border border-[var(--app-border)] p-5" showCloseButton={false}>
        <DialogHeader>
          <DialogTitle>{title}</DialogTitle>
          {description !== undefined ? <DialogDescription>{description}</DialogDescription> : null}
        </DialogHeader>
        {children}
        <DialogFooter>
          <Button
            variant="secondary"
            size="sm"
            disabled={busy}
            onClick={() => onOpenChange(false)}
          >
            {cancelLabel}
          </Button>
          <Button
            variant={tone === "destructive" ? "destructive" : "primary"}
            size="sm"
            disabled={busy || confirmDisabled}
            onClick={() => void onConfirm()}
          >
            {busy ? <Spinner size={13} /> : null}
            {confirmLabel}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
