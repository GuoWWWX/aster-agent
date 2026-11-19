import type { ConversationToolItem } from "@agent/protocol";
import { X } from "lucide-react";
import { useRef, type ReactElement } from "react";
import { Dialog, DialogClose, DialogContent, DialogTitle } from "@/shared/ui/dialog.js";
import { createDiffPresentation, DiffView } from "../../components/diff/diff-view.js";
import { useStreamingScroll } from "@/shared/ui/use-streaming-scroll.js";
import { formatToolPayload } from "./tool-result-payload.js";

export function ToolRawCallDialog({
  item,
  open,
  onOpenChange,
  onOpenChangeComplete,
}: {
  item: ConversationToolItem;
  open: boolean;
  onOpenChange: (open: boolean) => void;
  onOpenChangeComplete: (open: boolean) => void;
}): ReactElement {
  return (
    <Dialog open={open} onOpenChange={onOpenChange} onOpenChangeComplete={onOpenChangeComplete}>
      <DialogContent aria-label={`${item.name} 原始调用`} className="tool-raw-dialog max-w-none" showCloseButton={false}>
        <ToolRawCallBody item={item} />
      </DialogContent>
    </Dialog>
  );
}

function ToolRawCallBody({ item }: { item: ConversationToolItem }): ReactElement {
  const scrollHost = useRef<HTMLDivElement>(null);
  useStreamingScroll(scrollHost, `${item.arguments}\n${item.result ?? ""}`, item.status === "running");
  return (
    <>
        <header className="tool-raw-dialog__header">
          <div>
            <p>原始调用</p>
            <DialogTitle>{item.name}</DialogTitle>
          </div>
          <DialogClose aria-label="关闭原始调用" title="关闭" type="button">
            <X aria-hidden="true" size={16} />
          </DialogClose>
        </header>
        <div className="tool-raw-dialog__content" ref={scrollHost}>
          <ToolPayload label="调用参数" payload={item.arguments} />
          {item.result === null ? null : <ToolPayload label="调用结果" payload={item.result} />}
          {item.diff === null ? null : (
            <section className="tool-timeline-item__payload">
              <p className="tool-timeline-item__payload-label">变更 Diff</p>
              <DiffView presentation={createDiffPresentation(item.diff)} />
            </section>
          )}
        </div>
    </>
  );
}

function ToolPayload({ label, payload }: { label: string; payload: string }): ReactElement {
  return (
    <section className="tool-timeline-item__payload">
      <p className="tool-timeline-item__payload-label">{label}</p>
      <pre>{formatToolPayload(payload)}</pre>
    </section>
  );
}
