import { TooltipAnchor } from "@agent/ui";
import { memo, useEffect, useMemo, useRef, useState, type ReactElement } from "react";
import type { OfficeDocxPreview } from "@agent/protocol";
import { ListTree } from "lucide-react";
import { lastVisibleStart } from "./office-navigation.js";
import { OfficeDocxNavCard } from "./office-docx-nav-card.js";
import { buildDocxDocumentLayout } from "./office-docx-pagination.js";
import { OfficeHeaderToolbar, type OfficeHeaderToolbarProps } from "./office-header-toolbar.js";
import { OfficeZoomControls } from "./office-zoom-controls.js";
import { useOfficeSidebarResize } from "./use-office-sidebar-resize.js";
import { useOfficeZoom } from "./use-office-zoom.js";

// Keep parsed headings attached across page indicators, zoom and outline search updates.
const OfficePageBody = memo(function OfficePageBody({ html }: { html: string }) {
  // Sanitized through the OfficeDocumentService allowlist.
  return <article dangerouslySetInnerHTML={{ __html: html }} />;
});

const DOCX_NAV_MIN_WIDTH = 180;
const DOCX_NAV_MAX_WIDTH = 400;

/** Renders paginated WPS-style Word sheets alongside a full-height, resizable Outline/Page-Preview sidebar. */
export function OfficeDocxView({
  headerToolbar,
  preview,
}: {
  headerToolbar: Omit<OfficeHeaderToolbarProps, "extra">;
  preview: OfficeDocxPreview;
}): ReactElement {
  const isLandscape = preview.orientation === "landscape";
  const { outlineItems, pages } = useMemo(
    () => buildDocxDocumentLayout(preview.html, preview.plainTextPreview, preview.headings, isLandscape),
    [isLandscape, preview.headings, preview.html, preview.plainTextPreview],
  );

  const [navOpen, setNavOpen] = useState(true);
  const [navMode, setNavMode] = useState<"outline" | "pages">(
    () => (outlineItems.length > 0 ? "outline" : "pages"),
  );
  const [searchQuery, setSearchQuery] = useState("");
  const [activePageIndex, setActivePageIndex] = useState(0);
  const [activeHeadingIndex, setActiveHeadingIndex] = useState<number | null>(null);

  const deskRef = useRef<HTMLDivElement>(null);
  const pageRefs = useRef<Array<HTMLDivElement | null>>([]);
  const zoom = useOfficeZoom(deskRef);
  const resize = useOfficeSidebarResize({
    defaultWidth: 224,
    maxWidth: DOCX_NAV_MAX_WIDTH,
    minWidth: DOCX_NAV_MIN_WIDTH,
  });
  const safeActivePageIndex = Math.min(activePageIndex, Math.max(0, pages.length - 1));

  const headings = useRef<Element[]>([]);
  useEffect(() => {
    const desk = deskRef.current;
    if (desk === null) return;
    pageRefs.current.length = pages.length;
    headings.current = Array.from(
      desk.querySelectorAll(
        ".office-docx-sheet h1, .office-docx-sheet h2, .office-docx-sheet h3, .office-docx-sheet h4, .office-docx-sheet h5, .office-docx-sheet h6",
      ),
    ).filter((element) => (element.textContent?.trim().length ?? 0) > 0);
    setActiveHeadingIndex(headings.current.length > 0 ? 0 : null);
  }, [pages]);

  const scrollToHeading = (headingIndex: number): void => {
    setActiveHeadingIndex(headingIndex);
    const target = headings.current[headingIndex];
    const containerSheet = target?.closest(".office-docx-sheet");
    if (containerSheet !== null && containerSheet !== undefined) {
      const sheetIndex = pageRefs.current.indexOf(containerSheet as HTMLDivElement);
      if (sheetIndex >= 0) {
        target?.scrollIntoView?.({ behavior: "smooth", block: "start" });
        setActivePageIndex(sheetIndex);
        return;
      }
    }
    const outlineEntry = outlineItems[headingIndex];
    if (outlineEntry !== undefined) {
      setActivePageIndex(outlineEntry.pageIndex);
      pageRefs.current[outlineEntry.pageIndex]?.scrollIntoView?.({ block: "start" });
    }
  };

  const scrollToPage = (pageIndex: number): void => {
    setActivePageIndex(pageIndex);
    pageRefs.current[pageIndex]?.scrollIntoView?.({ behavior: "smooth", block: "start" });
  };

  const handleDeskScroll = (): void => {
    const desk = deskRef.current;
    if (desk === null) return;
    const atEnd = desk.scrollHeight > desk.clientHeight && desk.scrollTop + desk.clientHeight >= desk.scrollHeight - 1;
    const threshold = desk.getBoundingClientRect().top + (atEnd ? desk.clientHeight : Math.min(120, desk.clientHeight / 3));
    setActivePageIndex(Math.max(0, lastVisibleStart(pageRefs.current, threshold)));
    const index = lastVisibleStart(headings.current, threshold);
    if (headings.current.length) setActiveHeadingIndex(Math.max(0, index));
  };

  return (
    <div className="flex min-h-0 flex-1 flex-col overflow-hidden">
      <OfficeHeaderToolbar
        {...headerToolbar}
        extra={
          <>
            <TooltipAnchor content={navOpen ? "隐藏大纲" : "显示大纲"} delay={260}>
              <button
                aria-label="文档大纲与预览"
                aria-pressed={navOpen}
                className={
                  navOpen
                    ? "office-viewer__action-btn office-viewer__action-btn--icon is-active"
                    : "office-viewer__action-btn office-viewer__action-btn--icon"
                }
                type="button"
                onClick={() => setNavOpen((open) => !open)}
              >
                <ListTree aria-hidden="true" size={14} />
              </button>
            </TooltipAnchor>
            <OfficeZoomControls {...zoom} />
          </>
        }
      />

      <div className="office-workspace">
        {navOpen ? (
          <OfficeDocxNavCard
            activeHeadingIndex={activeHeadingIndex}
            activePageIndex={safeActivePageIndex}
            footer={preview.footer}
            header={preview.header}
            isLandscape={isLandscape}
            isResizing={resize.isResizing}
            maxWidth={DOCX_NAV_MAX_WIDTH}
            minWidth={DOCX_NAV_MIN_WIDTH}
            mode={navMode}
            outlineItems={outlineItems}
            pages={pages}
            searchQuery={searchQuery}
            width={resize.width}
            onClose={() => setNavOpen(false)}
            onModeChange={setNavMode}
            onResizeKeyDown={resize.onKeyDown}
            onResizePointerDown={resize.onPointerDown}
            onSearchChange={setSearchQuery}
            onSelectHeading={scrollToHeading}
            onSelectPage={scrollToPage}
          />
        ) : (
          <button
            aria-label="打开文档大纲与预览"
            className="office-workspace__nav-reopen"
            title="打开文档大纲与预览"
            type="button"
            onClick={() => setNavOpen(true)}
          >
            <ListTree aria-hidden="true" size={14} />
          </button>
        )}

        <div ref={deskRef} className="office-desk" onScroll={handleDeskScroll}>
          <div className="office-docx-sheet-wrap">
            {pages.map((page) => (
              <div
                key={page.index}
                data-quote-location={`第 ${page.index + 1} 页`}
                ref={(element) => {
                  pageRefs.current[page.index] = element;
                }}
                className={isLandscape ? "office-docx-sheet office-docx-sheet--landscape" : "office-docx-sheet"}
                style={zoom.zoomPercent === 100 ? undefined : { zoom: zoom.zoomPercent / 100 }}
              >
                {preview.header ? (
                  <header className="office-docx-page-header">{preview.header}</header>
                ) : null}
                <OfficePageBody html={page.html} />
                {preview.footer || pages.length > 1 ? (
                  <footer className="office-docx-page-footer flex items-center justify-between gap-4">
                    <span className="truncate">{preview.footer ?? ""}</span>
                    {pages.length > 1 ? (
                      <span className="shrink-0 tabular-nums">
                        {page.index + 1} / {pages.length}
                      </span>
                    ) : null}
                  </footer>
                ) : null}
              </div>
            ))}

            {preview.warnings.length > 0 ? (
              <p className="mt-1 max-w-3xl text-[length:var(--app-font-size-auxiliary)] text-[var(--app-subtle-foreground)]">
                转换提示：{preview.warnings.join("；")}
              </p>
            ) : null}
          </div>
        </div>
      </div>
    </div>
  );
}
