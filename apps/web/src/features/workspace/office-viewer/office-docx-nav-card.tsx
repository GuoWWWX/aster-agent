import { SlidingActiveIndicator } from "@agent/ui";
import { useRef } from "react";
import type {
  KeyboardEvent as ReactKeyboardEvent,
  PointerEvent as ReactPointerEvent,
  ReactElement,
} from "react";
import { FileText, ListTree, PanelLeftClose, Search, X } from "lucide-react";
import { OfficeThumbnail, useOfficeNavigation } from "./office-navigation.js";
import type { DocxOutlineItem, DocxPageSlice } from "./office-docx-pagination.js";

export interface OfficeDocxNavCardProps {
  activeHeadingIndex: number | null;
  activePageIndex: number;
  footer?: string | undefined;
  header?: string | undefined;
  isLandscape: boolean;
  isResizing: boolean;
  maxWidth: number;
  minWidth: number;
  mode: "outline" | "pages";
  outlineItems: readonly DocxOutlineItem[];
  pages: readonly DocxPageSlice[];
  searchQuery: string;
  width: number;
  onClose: () => void;
  onModeChange: (mode: "outline" | "pages") => void;
  onResizeKeyDown: (event: ReactKeyboardEvent<HTMLElement>) => void;
  onResizePointerDown: (event: ReactPointerEvent<HTMLElement>) => void;
  onSearchChange: (query: string) => void;
  onSelectHeading: (headingIndex: number) => void;
  onSelectPage: (pageIndex: number) => void;
}

/** Flush-left resizable Word navigation panel supporting searchable H1-H6 outline with page numbers and miniature A4 page previews. */
export function OfficeDocxNavCard({
  activeHeadingIndex,
  activePageIndex,
  footer,
  header,
  isLandscape,
  isResizing,
  maxWidth,
  minWidth,
  mode,
  outlineItems,
  pages,
  searchQuery,
  width,
  onClose,
  onModeChange,
  onResizeKeyDown,
  onResizePointerDown,
  onSearchChange,
  onSelectHeading,
  onSelectPage,
}: OfficeDocxNavCardProps): ReactElement {
  const outlineRef = useRef<HTMLUListElement>(null);
  const navigator = useOfficeNavigation(`${mode}-${mode === "pages" ? activePageIndex : activeHeadingIndex}-${searchQuery}`);
  const normalizedQuery = searchQuery.trim().toLowerCase();
  const minLevel = outlineItems.length > 0
    ? Math.min(...outlineItems.map((item) => item.level))
    : 1;
  const filteredOutline = normalizedQuery.length === 0
    ? outlineItems
    : outlineItems.filter((item) => item.text.toLowerCase().includes(normalizedQuery));

  const thumbWidth = Math.max(116, width - 42);
  const baseWidth = isLandscape ? 1060 : 794;
  const baseHeight = isLandscape ? 750 : 1123;
  const thumbScale = thumbWidth / baseWidth;
  const thumbHeight = Math.round(thumbWidth * (baseHeight / baseWidth));

  return (
    <aside
      aria-label="Word 文档导航"
      data-selection-ignore="true"
      className="office-nav-card"
      style={{ flexBasis: `${width}px`, width: `${width}px` }}
    >
      <div className="office-nav-card__header">
        <div aria-label="导航视图切换" className="office-nav-card__tabs" role="tablist">
          <button
            aria-selected={mode === "outline"}
            className={mode === "outline" ? "office-nav-card__tab is-active" : "office-nav-card__tab"}
            role="tab"
            type="button"
            onClick={() => onModeChange("outline")}
          >
            <ListTree aria-hidden="true" className="shrink-0" size={14} />
            <span>大纲</span>
          </button>
          <button
            aria-selected={mode === "pages"}
            className={mode === "pages" ? "office-nav-card__tab is-active" : "office-nav-card__tab"}
            role="tab"
            type="button"
            onClick={() => onModeChange("pages")}
          >
            <FileText aria-hidden="true" className="shrink-0" size={14} />
            <span>预览</span>
          </button>
        </div>
        <button
          aria-label="收起导航卡片"
          className="office-nav-card__icon-btn"
          title="收起导航"
          type="button"
          onClick={onClose}
        >
          <PanelLeftClose aria-hidden="true" size={14} />
        </button>
      </div>

      {mode === "outline" ? (
        <>
          <div className="office-nav-card__search-wrap">
            <label className="office-nav-card__search">
              <Search aria-hidden="true" className="shrink-0 text-[var(--app-muted-foreground)]" size={13} />
              <input
                aria-label="搜索文档大纲"
                className="office-nav-card__search-input"
                placeholder="搜索大纲…"
                type="text"
                value={searchQuery}
                onChange={(event) => onSearchChange(event.target.value)}
              />
              {searchQuery.length > 0 ? (
                <button
                  aria-label="清空大纲搜索"
                  className="office-nav-card__search-clear"
                  type="button"
                  onClick={() => onSearchChange("")}
                >
                  <X aria-hidden="true" size={13} />
                </button>
              ) : null}
            </label>
          </div>

          <div ref={navigator} className="office-nav-card__body relative isolate">
            <SlidingActiveIndicator
              activeKey={activeHeadingIndex?.toString() ?? null}
              className="office-nav-card__outline-indicator"
              containerRef={navigator}
              contentRef={outlineRef}
              layoutKey={normalizedQuery}
              targetSelector='.office-nav-card__outline-item[aria-current="location"]'
            />
            {outlineItems.length === 0 ? (
              <div className="office-nav-card__empty">
                <p className="m-0">当前文档暂无标题大纲</p>
                <button
                  className="office-nav-card__switch-link"
                  type="button"
                  onClick={() => onModeChange("pages")}
                >
                  查看页面预览
                </button>
              </div>
            ) : filteredOutline.length === 0 ? (
              <div className="office-nav-card__empty">未找到匹配的大纲标题</div>
            ) : (
              <ul ref={outlineRef} className="office-nav-card__outline-list relative z-10">
                {filteredOutline.map((item) => {
                  const indentPx = 8 + Math.min(3, Math.max(0, item.level - minLevel)) * 10;
                  const active = activeHeadingIndex === item.headingIndex;
                  return (
                    <li key={`${item.headingIndex}-${item.text}`} className="list-none">
                      <button
                        aria-current={active ? "location" : undefined}
                        className="office-nav-card__outline-item"
                        style={{ paddingLeft: `${indentPx}px` }}
                        title={`${item.text}（第 ${item.pageNumber} 页）`}
                        type="button"
                        onClick={() => onSelectHeading(item.headingIndex)}
                      >
                        <span className="office-nav-card__heading-level">H{item.level}</span>
                        <span className="office-nav-card__heading-text">{item.text}</span>
                        <span className="office-nav-card__heading-page">第{item.pageNumber}页</span>
                      </button>
                    </li>
                  );
                })}
              </ul>
            )}
          </div>
        </>
      ) : (
        <div ref={navigator} className="office-nav-card__body office-nav-card__pages">
          {pages.map((page) => {
            const active = page.index === activePageIndex;
            return (
              <button
                key={page.index}
                aria-label={`跳转到第 ${page.index + 1} 页`}
                className={active ? "office-nav-card__page-thumb is-active" : "office-nav-card__page-thumb"}
                aria-current={active ? "page" : undefined}
                title={`第 ${page.index + 1} 页 · ${page.previewLabel}`}
                type="button"
                onClick={() => onSelectPage(page.index)}
              >
                <div
                  className={
                    isLandscape
                      ? "office-docx-thumb__preview office-docx-thumb__preview--landscape"
                      : "office-docx-thumb__preview"
                  }
                  style={{ height: `${thumbHeight}px`, width: `${thumbWidth}px` }}
                >
                  <OfficeThumbnail active={active}>
                  <div
                    className={
                      isLandscape
                        ? "office-docx-sheet office-docx-sheet--landscape office-docx-thumb__sheet office-docx-thumb__sheet--landscape"
                        : "office-docx-sheet office-docx-thumb__sheet"
                    }
                    style={{ transform: `scale(${thumbScale})` }}
                  >
                    {header ? <header className="office-docx-page-header">{header}</header> : null}
                    <article
                      // Sanitized HTML provided by OfficeDocumentService.
                      dangerouslySetInnerHTML={{ __html: page.html }}
                    />
                    {footer ? <footer className="office-docx-page-footer">{footer}</footer> : null}
                  </div>
                  </OfficeThumbnail>
                </div>
                <div className="office-nav-card__thumb-caption">
                  <span className="office-nav-card__thumb-page">{page.index + 1}</span>
                </div>
              </button>
            );
          })}
        </div>
      )}

      <div
        aria-label="调整左侧导航宽度"
        aria-orientation="vertical"
        aria-valuemax={maxWidth}
        aria-valuemin={minWidth}
        aria-valuenow={width}
        className={isResizing ? "office-nav-card__resizer is-dragging" : "office-nav-card__resizer"}
        role="separator"
        tabIndex={0}
        onKeyDown={onResizeKeyDown}
        onPointerDown={onResizePointerDown}
      />
    </aside>
  );
}
