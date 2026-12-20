import { TooltipAnchor } from "@agent/ui";
import type { ReactElement } from "react";
import { ZoomIn, ZoomOut } from "lucide-react";
import type { OfficeZoomState } from "./use-office-zoom.js";

/** Compact zoom-out, clickable 100%-reset readout, and zoom-in bar for Office preview panes. */
export function OfficeZoomControls({
  canZoomIn,
  canZoomOut,
  resetZoom,
  zoomIn,
  zoomOut,
  zoomPercent,
}: OfficeZoomState): ReactElement {
  return (
    <div className="inline-flex shrink-0 items-center gap-1">
      <TooltipAnchor content="缩小页面" delay={260} disabled={!canZoomOut}>
        <button
          aria-label="缩小页面"
          className="office-viewer__action-btn office-viewer__action-btn--icon"
          disabled={!canZoomOut}
          type="button"
          onClick={zoomOut}
        >
          <ZoomOut aria-hidden="true" size={14} />
        </button>
      </TooltipAnchor>
      <TooltipAnchor content="重置为 100%" delay={260}>
        <button
          aria-label="重置缩放到 100%"
          className="office-viewer__zoom-readout"
          type="button"
          onClick={resetZoom}
        >
          {zoomPercent}%
        </button>
      </TooltipAnchor>
      <TooltipAnchor content="放大页面" delay={260} disabled={!canZoomIn}>
        <button
          aria-label="放大页面"
          className="office-viewer__action-btn office-viewer__action-btn--icon"
          disabled={!canZoomIn}
          type="button"
          onClick={zoomIn}
        >
          <ZoomIn aria-hidden="true" size={14} />
        </button>
      </TooltipAnchor>
    </div>
  );
}
