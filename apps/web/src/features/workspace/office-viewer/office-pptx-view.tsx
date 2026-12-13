import { TooltipAnchor } from "@agent/ui";
import { useRef, useState, type ReactElement } from "react";
import type { OfficePptxPreview } from "@agent/protocol";
import { ChevronLeft, ChevronRight, LayoutGrid, PanelLeftClose } from "lucide-react";
import { OfficeHeaderToolbar, type OfficeHeaderToolbarProps } from "./office-header-toolbar.js";
import { OfficeThumbnail, useOfficeNavigation } from "./office-navigation.js";
import { OfficePptxStage } from "./office-pptx-stage.js";
import { OfficeZoomControls } from "./office-zoom-controls.js";
import { useOfficeSidebarResize } from "./use-office-sidebar-resize.js";
import { useOfficeZoom } from "./use-office-zoom.js";

const PPTX_NAV_MIN_WIDTH = 148;
const PPTX_NAV_MAX_WIDTH = 340;

/** Renders PPTX decks with a full-height, resizable slide preview sidebar, single topbar controls, zoom, and notes. */
export function OfficePptxView({
  headerToolbar,
  preview,
}: {
  headerToolbar: Omit<OfficeHeaderToolbarProps, "extra">;
  preview: OfficePptxPreview;
}): ReactElement {
  const [slideIndex, setSlideIndex] = useState(0);
  const [showFilmstrip, setShowFilmstrip] = useState(true);
  const viewportRef = useRef<HTMLDivElement>(null);
  const zoom = useOfficeZoom(viewportRef);
  const resize = useOfficeSidebarResize({
    defaultWidth: 184,
    maxWidth: PPTX_NAV_MAX_WIDTH,
    minWidth: PPTX_NAV_MIN_WIDTH,
  });
  const total = preview.slides.length;
  const safeIndex = Math.min(slideIndex, Math.max(0, total - 1));
  const slide = preview.slides[safeIndex] ?? null;
  const [query, setQuery] = useState("");
  const search = query.trim().toLowerCase();
  const navigator = useOfficeNavigation(`${showFilmstrip}-${safeIndex}-${search}`);

  if (slide === null) {
    return (
      <div className="flex min-h-0 flex-1 flex-col overflow-hidden">
        <OfficeHeaderToolbar {...headerToolbar} />
        <div className="flex flex-1 items-center justify-center p-4 text-[length:var(--app-font-size-control)] text-[var(--app-muted-foreground)]">
          该演示文稿没有可预览的幻灯片。
        </div>
      </div>
    );
  }

  return (
    <div
      className="flex min-h-0 flex-1 flex-col overflow-hidden outline-none"
      tabIndex={0}
      onKeyDown={(event) => {
        if (event.defaultPrevented || event.ctrlKey || event.metaKey || event.altKey
          || (event.target instanceof Element && event.target.closest('input, textarea, [role="separator"], [contenteditable="true"]'))) return;
        const next = event.key === "ArrowLeft" || event.key === "PageUp" ? safeIndex - 1
          : event.key === "ArrowRight" || event.key === "PageDown" ? safeIndex + 1
            : event.key === "Home" ? 0 : event.key === "End" ? total - 1 : null;
        if (next !== null) {
          event.preventDefault();
          setSlideIndex(Math.max(0, Math.min(total - 1, next)));
        }
      }}
    >
      <OfficeHeaderToolbar
        {...headerToolbar}
        extra={
          <>
            <TooltipAnchor content={showFilmstrip ? "隐藏页面预览" : "显示页面预览"} delay={260}>
              <button
                aria-label="幻灯片页面预览"
                aria-pressed={showFilmstrip}
                className={
                  showFilmstrip
                    ? "office-viewer__action-btn office-viewer__action-btn--icon is-active"
                    : "office-viewer__action-btn office-viewer__action-btn--icon"
                }
                type="button"
                onClick={() => setShowFilmstrip((open) => !open)}
              >
                <LayoutGrid aria-hidden="true" size={14} />
              </button>
            </TooltipAnchor>
            <TooltipAnchor content="上一页" delay={260} disabled={safeIndex <= 0}>
              <button
                aria-label="上一页幻灯片"
                className="office-viewer__action-btn office-viewer__action-btn--icon"
                disabled={safeIndex <= 0}
                type="button"
                onClick={() => setSlideIndex((i) => Math.max(0, i - 1))}
              >
                <ChevronLeft aria-hidden="true" size={14} />
              </button>
            </TooltipAnchor>
            <TooltipAnchor content={slide.title} delay={300} interactive>
              <span className="office-viewer__pager-label">
                第 {safeIndex + 1} / {total} 页
              </span>
            </TooltipAnchor>
            <TooltipAnchor content="下一页" delay={260} disabled={safeIndex >= total - 1}>
              <button
                aria-label="下一页幻灯片"
                className="office-viewer__action-btn office-viewer__action-btn--icon"
                disabled={safeIndex >= total - 1}
                type="button"
                onClick={() => setSlideIndex((i) => Math.min(total - 1, i + 1))}
              >
                <ChevronRight aria-hidden="true" size={14} />
              </button>
            </TooltipAnchor>
            <OfficeZoomControls {...zoom} />
          </>
        }
      />

      <div className="office-workspace">
        {showFilmstrip ? (
          <aside
            aria-label="幻灯片预览"
            className="office-nav-card office-nav-card--pptx"
            style={{ flexBasis: `${resize.width}px`, width: `${resize.width}px` }}
          >
            <div className="office-nav-card__header">
              <span className="office-nav-card__title">
                <LayoutGrid aria-hidden="true" className="shrink-0 text-[#d24726]" size={14} />
                <span>页面预览</span>
                <span className="office-nav-card__count">{total}</span>
              </span>
              <button
                aria-label="收起幻灯片预览"
                className="office-nav-card__icon-btn"
                title="收起预览"
                type="button"
                onClick={() => setShowFilmstrip(false)}
              >
                <PanelLeftClose aria-hidden="true" size={14} />
              </button>
            </div>
            <div className="office-nav-card__search-wrap">
              <input aria-label="搜索幻灯片" className="office-nav-card__search w-full" type="search"
                placeholder="搜索标题或正文…" value={query} onChange={event => setQuery(event.target.value)} />
            </div>
            <div ref={navigator} data-selection-ignore="true" className="office-nav-card__body office-nav-card__slides">
              {preview.slides.map((candidate, index) => !search || candidate.title.toLowerCase().includes(search)
                || candidate.texts.some(text => text.toLowerCase().includes(search)) ? (
                <button
                  key={candidate.index}
                  aria-current={index === safeIndex ? "page" : undefined}
                  aria-label={`第 ${index + 1} 页 · ${candidate.title}`}
                  className={index === safeIndex ? "office-pptx-thumb is-active" : "office-pptx-thumb"}
                  title={candidate.title}
                  type="button"
                  onClick={() => setSlideIndex(index)}
                >
                  <div className="office-pptx-thumb__preview">
                    <OfficeThumbnail active={index === safeIndex}>
                      <OfficePptxStage deckName={preview.name} mini slide={candidate} totalSlides={total} />
                    </OfficeThumbnail>
                  </div>
                  <div className="office-nav-card__thumb-caption">
                    <span className="office-nav-card__thumb-page">{index + 1}</span>
                    {candidate.title && !/^第\s*\d+\s*页$/u.test(candidate.title) && (
                      <span className="min-w-0 truncate text-[11px]">{candidate.title}</span>
                    )}
                  </div>
                </button>
              ) : null)}
              <div className="office-nav-card__empty only:block hidden">未找到匹配的幻灯片</div>
            </div>
            <div
              aria-label="调整幻灯片导航宽度"
              aria-orientation="vertical"
              aria-valuemax={PPTX_NAV_MAX_WIDTH}
              aria-valuemin={PPTX_NAV_MIN_WIDTH}
              aria-valuenow={resize.width}
              className={resize.isResizing ? "office-nav-card__resizer is-dragging" : "office-nav-card__resizer"}
              role="separator"
              tabIndex={0}
              onKeyDown={resize.onKeyDown}
              onPointerDown={resize.onPointerDown}
            />
          </aside>
        ) : (
          <button
            aria-label="打开幻灯片预览"
            className="office-workspace__nav-reopen"
            title="打开幻灯片预览"
            type="button"
            onClick={() => setShowFilmstrip(true)}
          >
            <LayoutGrid aria-hidden="true" size={14} />
          </button>
        )}

        <div ref={viewportRef} className="office-pptx-viewport" data-quote-location={`幻灯片 ${safeIndex + 1}`}>
          <div className="office-pptx-stage-wrap">
            <div
              className="office-pptx-zoom-box"
              style={zoom.zoomPercent === 100 ? undefined : { zoom: zoom.zoomPercent / 100 }}
            >
              <OfficePptxStage deckName={preview.name} slide={slide} totalSlides={total} />

              {slide.notes.trim().length > 0 ? (
                <aside className="office-pptx-notes rounded-[var(--app-radius)] border border-[var(--app-border)] bg-[var(--app-panel)] p-3 shadow-xs">
                  <div className="mb-1 text-[length:var(--app-font-size-auxiliary)] font-semibold text-[var(--app-muted-foreground)]">
                    演讲者备注
                  </div>
                  <p className="m-0 whitespace-pre-wrap text-[length:var(--app-font-size-control)] text-[var(--app-foreground)]">
                    {slide.notes}
                  </p>
                </aside>
              ) : null}
            </div>
          </div>
        </div>
      </div>
    </div>
  );
}
