import { TooltipAnchor } from "@agent/ui";
import type { ReactElement, ReactNode } from "react";
import { createPortal } from "react-dom";
import { ExternalLink, FolderOpen, RefreshCw } from "lucide-react";

export interface OfficeHeaderToolbarProps {
  container?: HTMLElement | null | undefined;
  extra?: ReactNode;
  isLoading: boolean;
  onOpenExternal: () => void;
  onReload: () => void;
  onRevealInFolder: () => void;
}

/** Portals icon-only view controls (zoom/pager) and file actions into the top breadcrumb bar, with standalone fallback. */
export function OfficeHeaderToolbar({
  container,
  extra,
  isLoading,
  onOpenExternal,
  onReload,
  onRevealInFolder,
}: OfficeHeaderToolbarProps): ReactElement {
  const hasExtra = extra !== undefined && extra !== null && extra !== false;
  const content = (
    <div className="office-viewer__header-controls">
      {extra}
      {hasExtra ? <span aria-hidden="true" className="office-viewer__header-divider" /> : null}
      <TooltipAnchor content="默认应用打开" delay={260}>
        <button
          aria-label="默认打开"
          className="office-viewer__action-btn office-viewer__action-btn--icon"
          type="button"
          onClick={onOpenExternal}
        >
          <ExternalLink aria-hidden="true" className="shrink-0" size={14} />
        </button>
      </TooltipAnchor>
      <TooltipAnchor content="在文件夹中显示" delay={260}>
        <button
          aria-label="所在文件夹"
          className="office-viewer__action-btn office-viewer__action-btn--icon"
          type="button"
          onClick={onRevealInFolder}
        >
          <FolderOpen aria-hidden="true" className="shrink-0" size={14} />
        </button>
      </TooltipAnchor>
      <TooltipAnchor content="刷新预览" delay={260}>
        <button
          aria-label="刷新预览"
          className="office-viewer__action-btn office-viewer__action-btn--icon"
          type="button"
          onClick={onReload}
        >
          <RefreshCw aria-hidden="true" className={isLoading ? "shrink-0 animate-spin" : "shrink-0"} size={14} />
        </button>
      </TooltipAnchor>
    </div>
  );

  if (container !== undefined && container !== null) {
    return createPortal(content, container);
  }
  return <div className="office-viewer__topbar office-viewer__topbar--standalone">{content}</div>;
}
