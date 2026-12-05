import { useEffect, useState, type ReactElement } from "react";
import type { OfficeDocumentPreview } from "@agent/protocol";
import { RefreshCw } from "lucide-react";
import { Badge, Button, LoadingState } from "@agent/ui";
import type { FileViewerExtensionProps } from "../../../shared/extensions/types.js";
import { OfficeDocxView } from "./office-docx-view.js";
import { OfficePptxView } from "./office-pptx-view.js";
import { OfficeXlsxView } from "./office-xlsx-view.js";

function formatLabel(preview: OfficeDocumentPreview): string {
  switch (preview.kind) {
    case "docx":
      return `Word 文档 · ${preview.stats.paragraphs} 段 · ${preview.stats.words} 词`;
    case "xlsx":
      return `Excel 工作簿 · ${preview.sheets.length} 个工作表`;
    case "pptx":
      return `PowerPoint · ${preview.slides.length} 页幻灯片`;
  }
}

type PreviewLoadState = {
  error: string | null;
  key: string;
  preview: OfficeDocumentPreview | null;
};

export function OfficeFileViewer({
  agentClient,
  contentRevision = 0,
  filePath,
  onReload,
  projectId,
}: FileViewerExtensionProps): ReactElement {
  const [manualTick, setManualTick] = useState(0);
  const requestKey = `${projectId ?? ""}:${filePath}:${contentRevision}:${manualTick}`;
  const [loadState, setLoadState] = useState<PreviewLoadState>({
    error: null,
    key: "",
    preview: null,
  });

  useEffect(() => {
    if (agentClient === undefined || projectId === undefined) return undefined;
    let cancelled = false;
    void agentClient.readProjectOfficePreview({ path: filePath, projectId }).then(
      (next) => {
        if (cancelled) return;
        setLoadState({ error: null, key: requestKey, preview: next });
      },
      (reason: unknown) => {
        if (cancelled) return;
        setLoadState({
          error: reason instanceof Error ? reason.message : "无法读取 Office 文档预览。",
          key: requestKey,
          preview: null,
        });
      },
    );
    return () => {
      cancelled = true;
    };
  }, [agentClient, filePath, projectId, requestKey]);

  if (agentClient === undefined || projectId === undefined) {
    return (
      <div className="right-sidebar-file__state">
        <p>缺少项目上下文或客户端接口，无法加载 Office 预览。</p>
      </div>
    );
  }

  const isLoading = loadState.key !== requestKey;
  const { error, preview } = loadState;

  if (isLoading && preview === null) {
    return <LoadingState label="正在渲染 Office 文档…" className="h-full flex-1" />;
  }

  if (error !== null && preview === null) {
    return (
      <div className="right-sidebar-file__state">
        <p>{error}</p>
        <button type="button" onClick={() => setManualTick((tick) => tick + 1)}>
          重试
        </button>
      </div>
    );
  }

  if (preview === null) {
    return <div className="right-sidebar-file__state">暂无可预览内容</div>;
  }

  return (
    <div className="flex min-h-0 flex-1 flex-col overflow-hidden bg-[var(--app-canvas)]">
      <div className="flex shrink-0 items-center justify-between gap-2 border-b border-[var(--app-border)] bg-[var(--app-panel)] px-3 py-1.5">
        <div className="flex min-w-0 items-center gap-2">
          <Badge tone="info">{preview.kind.toUpperCase()}</Badge>
          <span className="truncate text-[length:var(--app-font-size-control)] text-[var(--app-muted-foreground)]">
            {formatLabel(preview)}
          </span>
        </div>
        <Button
          aria-label="刷新 Office 预览"
          size="sm"
          type="button"
          variant="ghost"
          onClick={() => {
            setManualTick((tick) => tick + 1);
            onReload?.();
          }}
        >
          <RefreshCw aria-hidden="true" className={isLoading ? "animate-spin" : ""} size={14} />
          <span>刷新</span>
        </Button>
      </div>

      {preview.kind === "docx" ? <OfficeDocxView preview={preview} /> : null}
      {preview.kind === "xlsx" ? <OfficeXlsxView preview={preview} /> : null}
      {preview.kind === "pptx" ? <OfficePptxView preview={preview} /> : null}
    </div>
  );
}
