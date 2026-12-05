import type { ReactElement } from "react";
import { FileSpreadsheet, FileText, Presentation } from "lucide-react";
import { Badge } from "@agent/ui";
import type { ToolRendererExtensionProps } from "../../../shared/extensions/types.js";

function parseJsonObject(raw: string | null): Record<string, unknown> | null {
  if (raw === null || raw.trim().length === 0) return null;
  try {
    const parsed = JSON.parse(raw) as unknown;
    return parsed !== null && typeof parsed === "object" && !Array.isArray(parsed)
      ? (parsed as Record<string, unknown>)
      : null;
  } catch {
    return null;
  }
}

function OfficeFormatIcon({ filePath }: { filePath: string }): ReactElement {
  const lower = filePath.toLowerCase();
  if (lower.endsWith(".xlsx")) return <FileSpreadsheet aria-hidden="true" size={14} />;
  if (lower.endsWith(".pptx")) return <Presentation aria-hidden="true" size={14} />;
  return <FileText aria-hidden="true" size={14} />;
}

export function OfficeToolCard({
  onOpenProjectFile,
  rawArguments,
  rawResult,
  status,
  toolName,
}: ToolRendererExtensionProps): ReactElement {
  const args = parseJsonObject(rawArguments);
  const envelope = parseJsonObject(rawResult);
  const value = envelope !== null && "value" in envelope && typeof envelope.value === "object" && envelope.value !== null
    ? (envelope.value as Record<string, unknown>)
    : null;
  const filePath = typeof value?.path === "string"
    ? value.path
    : typeof args?.path === "string"
      ? args.path
      : "Office 文档";
  const summary = typeof value?.summary === "string" ? value.summary : null;
  const isWrite = toolName === "office_write_document";
  const errorMessage = typeof envelope?.error === "string" ? envelope.error : null;

  return (
    <div className="flex flex-col gap-1.5 rounded-[var(--app-radius)] border border-[var(--app-border)] bg-[var(--app-panel)] px-3 py-2 text-[length:var(--app-font-size-control)]">
      <div className="flex items-center justify-between gap-2">
        <div className="flex min-w-0 items-center gap-1.5 text-[var(--app-foreground)]">
          <OfficeFormatIcon filePath={filePath} />
          <span className="truncate font-medium">
            {isWrite ? "写入 Office 文档" : "读取 Office 文档"}：{filePath}
          </span>
        </div>
        <div className="flex shrink-0 items-center gap-1.5">
          <Badge tone={status === "failed" ? "danger" : status === "completed" ? "success" : "neutral"}>
            {status === "completed" ? "已完成" : status === "failed" ? "失败" : "处理中"}
          </Badge>
          {status === "completed" && onOpenProjectFile !== undefined ? (
            <button
              type="button"
              className="rounded-[var(--app-radius-small)] border border-[var(--app-border)] px-2 py-0.5 text-[length:var(--app-font-size-auxiliary)] text-[var(--app-foreground)] hover:bg-[var(--app-hover)]"
              onClick={() => onOpenProjectFile(filePath)}
            >
              预览
            </button>
          ) : null}
        </div>
      </div>
      {summary !== null ? (
        <p className="m-0 text-[length:var(--app-font-size-auxiliary)] text-[var(--app-muted-foreground)]">
          {summary}
        </p>
      ) : null}
      {errorMessage !== null ? (
        <p className="m-0 text-[length:var(--app-font-size-auxiliary)] text-[var(--app-danger)]">
          {errorMessage}
        </p>
      ) : null}
    </div>
  );
}
