import type { ReactElement } from "react";
import { FileText } from "lucide-react";
import { FileTypeIcon } from "@/shared/ui/file-type-icon.js";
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

export function resolveOfficeToolPath(
  rawArguments?: string | null,
  rawResult?: string | null,
): string | null {
  const args = parseJsonObject(rawArguments ?? null);
  const envelope = parseJsonObject(rawResult ?? null);
  const value = envelope !== null && "value" in envelope && typeof envelope.value === "object" && envelope.value !== null
    ? (envelope.value as Record<string, unknown>)
    : null;
  const firstArgOutput = Array.isArray(args?.outputs) && typeof args.outputs[0] === "string"
    ? args.outputs[0]
    : null;
  const candidatePath = typeof value?.path === "string"
    ? value.path
    : typeof args?.path === "string"
      ? args.path
      : firstArgOutput;
  if (candidatePath !== null && /\.(?:docx|xlsx|pptx|csv|pdf)$/iu.test(candidatePath)) {
    return candidatePath;
  }
  const format = typeof value?.format === "string" ? value.format.toLowerCase() : null;
  if (format === "docx" || format === "xlsx" || format === "pptx" || format === "pdf" || format === "csv") {
    return `document.${format}`;
  }
  if (args !== null) {
    if ("docx" in args && args.docx !== undefined) return "document.docx";
    if ("xlsx" in args && args.xlsx !== undefined) return "workbook.xlsx";
    if ("pptx" in args && args.pptx !== undefined) return "slides.pptx";
  }
  return null;
}

export function OfficeToolTypeIcon({
  rawArguments,
  rawResult,
  size = 15,
}: {
  rawArguments?: string | null | undefined;
  rawResult?: string | null | undefined;
  size?: number;
}): ReactElement {
  const officePath = resolveOfficeToolPath(rawArguments, rawResult);
  if (officePath !== null) {
    return <FileTypeIcon className="shrink-0" path={officePath} size={size} />;
  }
  return <FileText aria-hidden="true" className="shrink-0" size={size} />;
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
  const firstArgOutput = Array.isArray(args?.outputs) && typeof args.outputs[0] === "string"
    ? args.outputs[0]
    : null;
  const filePath = typeof value?.path === "string"
    ? value.path
    : typeof args?.path === "string"
      ? args.path
      : firstArgOutput ?? "Office 文档";
  const summary = typeof value?.summary === "string" ? value.summary : null;
  const actionLabel = toolName === "office_run_script"
    ? "运行 Office 脚本"
    : toolName === "office_edit_document"
      ? "编辑 Office 文档"
      : toolName === "office_write_document"
        ? "写入 Office 文档"
        : "读取 Office 文档";
  const errorMessage = typeof envelope?.error === "string" ? envelope.error : null;

  return (
    <div className="flex flex-col gap-1.5 rounded-[var(--app-radius)] border border-[var(--app-border)] bg-[var(--app-panel)] px-3 py-2 text-[length:var(--app-font-size-control)]">
      <div className="flex items-center justify-between gap-2">
        <div className="flex min-w-0 items-center gap-1.5 text-[var(--app-foreground)]">
          <OfficeToolTypeIcon rawArguments={rawArguments} rawResult={rawResult} size={15} />
          <span className="truncate font-medium">
            {actionLabel}：{filePath}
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
