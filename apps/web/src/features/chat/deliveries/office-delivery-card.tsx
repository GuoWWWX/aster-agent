import { useEffect, useRef, useState, type MouseEvent, type ReactElement } from "react";
import { createPortal } from "react-dom";
import { ChevronDown, ExternalLink, FolderOpen, PanelRightOpen } from "lucide-react";
import { TooltipAnchor } from "@agent/ui";
import { FileTypeIcon } from "@/shared/ui/file-type-icon.js";
import type { AgentClient } from "@agent/client";
import type { OfficeDocumentDelivery } from "./office-document-deliveries.js";

type MenuAnchor = {
  delivery: OfficeDocumentDelivery;
  x: number;
  y: number;
};

export function OfficeDeliveryList({
  agentClient,
  deliveries,
  onOpenProjectFile,
  projectId,
}: {
  agentClient: AgentClient;
  deliveries: readonly OfficeDocumentDelivery[];
  onOpenProjectFile: ((path: string) => void) | undefined;
  projectId: string | null;
}): ReactElement | null {
  const [menuAnchor, setMenuAnchor] = useState<MenuAnchor | null>(null);
  const [actionError, setActionError] = useState<string | null>(null);
  const menuRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (menuAnchor === null) return undefined;
    const handlePointerDown = (event: PointerEvent): void => {
      if (event.target instanceof Node && menuRef.current?.contains(event.target)) return;
      setMenuAnchor(null);
    };
    const handleKeyDown = (event: KeyboardEvent): void => {
      if (event.key === "Escape") setMenuAnchor(null);
    };
    window.addEventListener("pointerdown", handlePointerDown, true);
    window.addEventListener("keydown", handleKeyDown);
    return () => {
      window.removeEventListener("pointerdown", handlePointerDown, true);
      window.removeEventListener("keydown", handleKeyDown);
    };
  }, [menuAnchor]);

  if (deliveries.length === 0) return null;

  const openMenuAt = (delivery: OfficeDocumentDelivery, x: number, y: number): void => {
    const clampedX = typeof window === "undefined" ? x : Math.min(x, Math.max(12, window.innerWidth - 208));
    const clampedY = typeof window === "undefined" ? y : Math.min(y, Math.max(12, window.innerHeight - 136));
    setMenuAnchor({ delivery, x: clampedX, y: clampedY });
  };

  const handleOpenButton = (event: MouseEvent<HTMLButtonElement>, delivery: OfficeDocumentDelivery): void => {
    event.stopPropagation();
    if (menuAnchor?.delivery.toolId === delivery.toolId && menuAnchor.delivery.path === delivery.path) {
      setMenuAnchor(null);
      return;
    }
    const rect = event.currentTarget.getBoundingClientRect();
    openMenuAt(delivery, Math.max(12, rect.right - 196), rect.bottom + 6);
  };

  const handleContextMenu = (event: MouseEvent<HTMLElement>, delivery: OfficeDocumentDelivery): void => {
    event.preventDefault();
    event.stopPropagation();
    openMenuAt(delivery, event.clientX, event.clientY);
  };

  const runDesktopAction = async (
    action: "external" | "reveal",
    delivery: OfficeDocumentDelivery,
  ): Promise<void> => {
    const resolvedProjectId = delivery.projectId ?? projectId;
    setMenuAnchor(null);
    setActionError(null);
    if (resolvedProjectId === null) {
      setActionError("当前对话未绑定项目目录，无法在本地定位或外部打开文件。");
      return;
    }
    try {
      if (action === "external") {
        await agentClient.openProjectFileExternal({ path: delivery.path, projectId: resolvedProjectId });
      } else {
        await agentClient.revealProjectFileInFolder({ path: delivery.path, projectId: resolvedProjectId });
      }
    } catch (reason: unknown) {
      setActionError(reason instanceof Error ? reason.message : "无法打开文件，请确认文件仍在工作区中。");
    }
  };

  const effectiveProjectId = menuAnchor === null ? projectId : (menuAnchor.delivery.projectId ?? projectId);

  return (
    <div className="chat-message-group w-full gap-[6px]" data-role="assistant" data-office-deliveries>
      {deliveries.map((delivery) => {
        const canPreview = onOpenProjectFile !== undefined;
        return (
          <div
            key={`${delivery.runId}:${delivery.path}`}
            className="flex w-full items-center justify-between gap-3 rounded-[12px] border border-[var(--app-border)] bg-[var(--app-panel)] px-3 py-2.5 text-[var(--app-foreground)] shadow-xs transition-colors hover:bg-[var(--app-panel-subtle)]"
            data-office-delivery-card={delivery.path}
            onContextMenu={(event) => handleContextMenu(event, delivery)}
          >
            <button
              aria-label={`预览 Office 文档：${delivery.fileName}`}
              className="flex min-w-0 flex-1 items-center gap-3 border-0 bg-transparent p-0 text-left focus-visible:outline-2 focus-visible:outline-[var(--app-focus-ring)] disabled:cursor-default"
              disabled={!canPreview}
              type="button"
              onClick={() => onOpenProjectFile?.(delivery.path)}
            >
              <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-[9px] border border-[var(--app-border)] bg-[var(--app-panel-subtle)]">
                <FileTypeIcon className="shrink-0" path={delivery.path} size={20} />
              </span>
              <TooltipAnchor content={delivery.path} delay={300} interactive>
                <span className="min-w-0 flex-1">
                  <span className="block truncate text-[length:var(--app-font-size-body)] font-medium text-[var(--app-foreground)]">
                    {delivery.fileName}
                  </span>
                  <span className="block truncate text-[length:var(--app-font-size-auxiliary)] text-[var(--app-muted-foreground)]">
                    打开预览
                  </span>
                </span>
              </TooltipAnchor>
            </button>
            <button
              aria-expanded={menuAnchor?.delivery.path === delivery.path}
              aria-haspopup="menu"
              aria-label={`打开选项：${delivery.fileName}`}
              className="inline-flex h-8 shrink-0 items-center gap-1.5 rounded-[8px] border border-[var(--app-border)] bg-[var(--app-panel-subtle)] px-3 text-[length:var(--app-font-size-control)] font-medium text-[var(--app-foreground)] hover:bg-[var(--app-hover)] focus-visible:outline-2 focus-visible:outline-[var(--app-focus-ring)]"
              type="button"
              onClick={(event) => handleOpenButton(event, delivery)}
            >
              <span>打开</span>
              <ChevronDown aria-hidden="true" size={14} />
            </button>
          </div>
        );
      })}

      {actionError === null ? null : (
        <p className="m-0 text-[length:var(--app-font-size-auxiliary)] text-[var(--app-destructive)]" role="status">
          {actionError}
        </p>
      )}

      {menuAnchor === null ? null : createPortal(
        <div
          ref={menuRef}
          role="menu"
          aria-label="文档打开方式"
          className="fixed z-[160] grid min-w-[196px] gap-0.5 rounded-[10px] border border-[var(--app-border)] bg-[var(--app-panel)] p-1 text-[length:var(--app-font-size-control)] text-[var(--app-foreground)] shadow-xl"
          style={{ left: `${menuAnchor.x}px`, top: `${menuAnchor.y}px` }}
        >
          <button
            role="menuitem"
            className="flex w-full items-center gap-2 rounded-[7px] border-0 bg-transparent px-2.5 py-1.5 text-left hover:bg-[var(--app-hover)] disabled:cursor-not-allowed disabled:opacity-45"
            disabled={onOpenProjectFile === undefined}
            type="button"
            onClick={() => {
              const targetPath = menuAnchor.delivery.path;
              setMenuAnchor(null);
              onOpenProjectFile?.(targetPath);
            }}
          >
            <PanelRightOpen aria-hidden="true" size={14} />
            <span>在侧边栏预览</span>
          </button>
          <button
            role="menuitem"
            className="flex w-full items-center gap-2 rounded-[7px] border-0 bg-transparent px-2.5 py-1.5 text-left hover:bg-[var(--app-hover)] disabled:cursor-not-allowed disabled:opacity-45"
            disabled={effectiveProjectId === null}
            type="button"
            onClick={() => void runDesktopAction("external", menuAnchor.delivery)}
          >
            <ExternalLink aria-hidden="true" size={14} />
            <span>用系统默认应用打开</span>
          </button>
          <button
            role="menuitem"
            className="flex w-full items-center gap-2 rounded-[7px] border-0 bg-transparent px-2.5 py-1.5 text-left hover:bg-[var(--app-hover)] disabled:cursor-not-allowed disabled:opacity-45"
            disabled={effectiveProjectId === null}
            type="button"
            onClick={() => void runDesktopAction("reveal", menuAnchor.delivery)}
          >
            <FolderOpen aria-hidden="true" size={14} />
            <span>在文件夹中显示</span>
          </button>
        </div>,
        document.body,
      )}
    </div>
  );
}
