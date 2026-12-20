import { getToolDisplayName, type ConversationToolItem } from "@agent/protocol";
import { X } from "lucide-react";
import { useRef, type ReactElement, type ReactNode } from "react";
import { Dialog, DialogClose, DialogContent, DialogTitle } from "@agent/ui";
import { createDiffPresentation, DiffView } from "../../../components/diff/diff-view.js";
import { useUiLanguage } from "@/shared/i18n/ui-language.js";
import { useStreamingScroll } from "@/shared/ui/use-streaming-scroll.js";
import { formatToolPayload } from "./tool-result-payload.js";

export function ToolRawCallDialog({
  item,
  placeholder,
  open,
  onOpenChange,
  onOpenChangeComplete,
}: {
  item: ConversationToolItem;
  placeholder?: ReactNode;
  open: boolean;
  onOpenChange: (open: boolean) => void;
  onOpenChangeComplete: (open: boolean) => void;
}): ReactElement {
  const locale = useUiLanguage();
  const ariaLabel = locale === "en-US"
    ? `${item.name} raw call`
    : `${item.name} 原始调用`;
  return (
    <Dialog open={open} onOpenChange={onOpenChange} onOpenChangeComplete={onOpenChangeComplete}>
      <DialogContent aria-label={ariaLabel} className="tool-raw-dialog max-w-none" showCloseButton={false}>
        {placeholder ? <>
          <DialogTitle>{ariaLabel}</DialogTitle>
          {placeholder}
          <DialogClose aria-label="关闭原始调用" type="button"><X size={16} /></DialogClose>
        </> : <ToolRawCallBody item={item} />}
      </DialogContent>
    </Dialog>
  );
}

function ToolRawCallBody({ item }: { item: ConversationToolItem }): ReactElement {
  const locale = useUiLanguage();
  const displayName = getToolDisplayName(item.name, locale);
  const scrollHost = useRef<HTMLDivElement>(null);
  useStreamingScroll(scrollHost, `${item.arguments}\n${item.result ?? ""}`, item.status === "running");
  return (
    <>
      <header className="tool-raw-dialog__header">
        <div className="min-w-0">
          <p>{locale === "en-US" ? "Raw Tool Call" : "原始调用"}</p>
          <div className="flex flex-wrap items-baseline gap-2">
            <DialogTitle>{displayName}</DialogTitle>
            {displayName === item.name ? null : (
              <code className="rounded bg-[var(--app-panel-subtle)] px-1.5 py-0.5 font-mono text-[length:var(--app-font-size-caption)] text-[var(--app-muted-foreground)]">
                {item.name}
              </code>
            )}
          </div>
        </div>
        <DialogClose aria-label={locale === "en-US" ? "Close raw call dialog" : "关闭原始调用"} title={locale === "en-US" ? "Close" : "关闭"} type="button">
          <X aria-hidden="true" size={16} />
        </DialogClose>
      </header>
      <div className="tool-raw-dialog__content" ref={scrollHost}>
        <ToolPayload label={locale === "en-US" ? "Arguments" : "调用参数"} payload={item.arguments} />
        {item.result === null ? null : <ToolPayload label={locale === "en-US" ? "Result" : "调用结果"} payload={item.result} />}
        {item.diff === null ? null : (
          <section className="tool-timeline-item__payload">
            <p className="tool-timeline-item__payload-label">{locale === "en-US" ? "Diff" : "变更 Diff"}</p>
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
