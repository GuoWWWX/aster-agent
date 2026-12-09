import { useEffect, useState, type ReactElement } from "react";
import type { OfficeDocumentPreview } from "@agent/protocol";
import { LoadingState } from "@agent/ui";
import type { AgentClient } from "@agent/client";
import type { FileViewerExtensionProps } from "../../../shared/extensions/types.js";
import { OfficeDocxView } from "./office-docx-view.js";
import { OfficePptxView } from "./office-pptx-view.js";
import { OfficeXlsxView } from "./office-xlsx-view.js";
import "./office-viewer.css";

type PreviewLoadState = {
  error: string | null;
  key: string;
  preview: OfficeDocumentPreview | null;
};

export function OfficeFileViewer({
  agentClient,
  contentRevision = 0,
  filePath,
  headerActionsContainer,
  onReload,
  projectId,
}: FileViewerExtensionProps): ReactElement {
  const [manualTick, setManualTick] = useState(0);
  const [actionError, setActionError] = useState<string | null>(null);
  const requestKey = `${projectId ?? ""}:${filePath}:${contentRevision}:${manualTick}`;
  const [loadState, setLoadState] = useState<PreviewLoadState>({
    error: null,
    key: "",
    preview: null,
  });

  if (agentClient === undefined || projectId === undefined) {
    return (
      <div className="right-sidebar-file__state">
        <p>缺少项目上下文或客户端接口，无法加载 Office 预览。</p>
      </div>
    );
  }

  return (
    <OfficeFileViewerLoaded
      actionError={actionError}
      agentClient={agentClient}
      filePath={filePath}
      headerActionsContainer={headerActionsContainer}
      loadState={loadState}
      projectId={projectId}
      requestKey={requestKey}
      setActionError={setActionError}
      setLoadState={setLoadState}
      onReload={() => {
        setManualTick((tick) => tick + 1);
        onReload?.();
      }}
      onRetry={() => setManualTick((tick) => tick + 1)}
    />
  );
}

function OfficeFileViewerLoaded({
  actionError,
  agentClient,
  filePath,
  headerActionsContainer,
  loadState,
  onReload,
  onRetry,
  projectId,
  requestKey,
  setActionError,
  setLoadState,
}: {
  actionError: string | null;
  agentClient: AgentClient;
  filePath: string;
  headerActionsContainer?: HTMLElement | null | undefined;
  loadState: PreviewLoadState;
  onReload: () => void;
  onRetry: () => void;
  projectId: string;
  requestKey: string;
  setActionError: (message: string | null) => void;
  setLoadState: (next: PreviewLoadState) => void;
}): ReactElement {
  useEffect(() => {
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
  }, [agentClient, filePath, projectId, requestKey, setLoadState]);

  const isLoading = loadState.key !== requestKey;
  const { error, preview } = loadState;

  if (isLoading && preview === null) {
    return <LoadingState label="正在渲染 Office 文档…" className="h-full flex-1" />;
  }

  if (error !== null && preview === null) {
    return (
      <div className="right-sidebar-file__state">
        <p>{error}</p>
        <button type="button" onClick={onRetry}>
          重试
        </button>
      </div>
    );
  }

  if (preview === null) {
    return <div className="right-sidebar-file__state">暂无可预览内容</div>;
  }

  const runFileAction = async (action: "open" | "reveal"): Promise<void> => {
    setActionError(null);
    try {
      if (action === "open") {
        await agentClient.openProjectFileExternal({ path: preview.path, projectId });
      } else {
        await agentClient.revealProjectFileInFolder({ path: preview.path, projectId });
      }
    } catch (reason: unknown) {
      setActionError(reason instanceof Error ? reason.message : "文件操作失败。");
    }
  };

  const headerToolbar = {
    container: headerActionsContainer,
    isLoading,
    onOpenExternal: () => void runFileAction("open"),
    onReload,
    onRevealInFolder: () => void runFileAction("reveal"),
  };

  return (
    <div className="office-viewer">
      {actionError === null ? null : (
        <div className="border-b border-[var(--app-border)] bg-[var(--app-status-danger-bg)] px-3 py-1 text-[length:var(--app-font-size-auxiliary)] text-[var(--app-status-danger-fg)]" role="status">
          {actionError}
        </div>
      )}

      {preview.kind === "docx" ? (
        <OfficeDocxView key={preview.path} headerToolbar={headerToolbar} preview={preview} />
      ) : null}
      {preview.kind === "xlsx" ? (
        <OfficeXlsxView key={preview.path} headerToolbar={headerToolbar} preview={preview} />
      ) : null}
      {preview.kind === "pptx" ? (
        <OfficePptxView key={preview.path} headerToolbar={headerToolbar} preview={preview} />
      ) : null}
    </div>
  );
}
