import { TooltipAnchor } from "@agent/ui";
import { useMemo, useRef, useState, type CSSProperties, type ReactElement } from "react";
import {
  columnLetters,
  type OfficeXlsxCell,
  type OfficeXlsxCellStyle,
  type OfficeXlsxMergeRange,
  type OfficeXlsxPreview,
  type OfficeXlsxSheetPreview,
} from "@agent/protocol";
import { Search } from "lucide-react";
import { OfficeHeaderToolbar, type OfficeHeaderToolbarProps } from "./office-header-toolbar.js";
import { OfficeZoomControls } from "./office-zoom-controls.js";
import { useOfficeZoom } from "./use-office-zoom.js";

function buildMergeMaps(merges: readonly OfficeXlsxMergeRange[] | undefined): {
  covered: Set<string>;
  origins: Map<string, { colSpan: number; rowSpan: number }>;
} {
  const covered = new Set<string>();
  const origins = new Map<string, { colSpan: number; rowSpan: number }>();
  if (merges === undefined) return { covered, origins };

  for (const merge of merges) {
    const rowSpan = merge.endRow - merge.startRow + 1;
    const colSpan = merge.endCol - merge.startCol + 1;
    if (rowSpan < 1 || colSpan < 1 || (rowSpan === 1 && colSpan === 1)) continue;
    origins.set(`${merge.startRow}:${merge.startCol}`, { colSpan, rowSpan });
    for (let r = merge.startRow; r <= merge.endRow; r += 1) {
      for (let c = merge.startCol; c <= merge.endCol; c += 1) {
        if (r === merge.startRow && c === merge.startCol) continue;
        covered.add(`${r}:${c}`);
      }
    }
  }
  return { covered, origins };
}

function resolveColumnWidths(sheet: OfficeXlsxSheetPreview | null, maxVisibleCols: number): number[] {
  if (sheet === null || maxVisibleCols === 0) return [];
  const multiColCells = new Set<string>();
  for (const merge of sheet.merges ?? []) {
    if (merge.endCol <= merge.startCol) continue;
    for (let r = merge.startRow; r <= merge.endRow; r += 1) {
      for (let c = merge.startCol; c <= merge.endCol; c += 1) {
        multiColCells.add(`${r}:${c}`);
      }
    }
  }
  return Array.from({ length: maxVisibleCols }, (_, colIndex) => {
    const explicit = sheet.colWidths?.[colIndex];
    if (explicit !== undefined && Number.isFinite(explicit) && explicit > 0) {
      return Math.max(64, Math.round(explicit));
    }
    let maxWeightedLen = 0;
    for (let r = 0; r < sheet.rows.length; r += 1) {
      if (multiColCells.has(`${r}:${colIndex}`)) continue;
      const text = sheet.rows[r]?.[colIndex]?.value ?? "";
      let weighted = 0;
      for (const ch of text) {
        weighted += ch.charCodeAt(0) > 127 ? 1.7 : 1;
      }
      if (weighted > maxWeightedLen) maxWeightedLen = weighted;
    }
    return Math.max(96, Math.min(260, Math.round(maxWeightedLen * 9 + 24)));
  });
}

function resolveRowHeights(sheet: OfficeXlsxSheetPreview | null): number[] {
  if (sheet === null) return [];
  return sheet.rows.map((row, rowIndex) => {
    const explicit = sheet.rowHeights?.[String(rowIndex)];
    if (explicit !== undefined && Number.isFinite(explicit) && explicit > 0) {
      return Math.max(25, Math.round(explicit));
    }
    let maxFont = 0;
    for (const cell of row) {
      if (cell.style?.fontSize !== undefined && cell.style.fontSize > maxFont) {
        maxFont = cell.style.fontSize;
      }
    }
    if (maxFont >= 13) {
      return Math.max(25, Math.round(maxFont * 1.1) + 12);
    }
    return 25;
  });
}

function cellInlineStyle(
  style: OfficeXlsxCellStyle | undefined,
  rowHeightPx: number | undefined,
  stickyStyle?: CSSProperties,
): CSSProperties | undefined {
  if (style === undefined && rowHeightPx === undefined && stickyStyle === undefined) return undefined;
  const textDecorations = [
    style?.underline ? "underline" : "",
    style?.strike ? "line-through" : "",
  ].filter(Boolean).join(" ");

  return {
    ...(style?.backgroundColor ? { backgroundColor: style.backgroundColor } : {}),
    ...(style?.borderBottom ? { borderBottom: style.borderBottom } : {}),
    ...(style?.borderLeft ? { borderLeft: style.borderLeft } : {}),
    ...(style?.borderRight ? { borderRight: style.borderRight } : {}),
    ...(style?.borderTop ? { borderTop: style.borderTop } : {}),
    ...(style?.color ? { color: style.color } : {}),
    ...(style?.fontSize !== undefined ? { fontSize: `${Math.round(style.fontSize * 1.1)}px` } : {}),
    ...(style?.italic ? { fontStyle: "italic" } : {}),
    ...(style?.bold ? { fontWeight: 700 } : {}),
    ...(rowHeightPx !== undefined ? { height: `${rowHeightPx}px` } : {}),
    ...(style?.align ? { textAlign: style.align } : {}),
    ...(textDecorations.length > 0 ? { textDecoration: textDecorations } : {}),
    ...(style?.verticalAlign ? { verticalAlign: style.verticalAlign } : {}),
    ...(style?.wrapText ? { whiteSpace: "pre-wrap", wordBreak: "break-word" } : {}),
    ...stickyStyle,
  };
}

/** Renders multi-sheet Excel workbooks in a WPS/Excel light grid with fixed columns, merges, freeze panes, zoom & tabs. */
export function OfficeXlsxView({
  headerToolbar,
  preview,
}: {
  headerToolbar: Omit<OfficeHeaderToolbarProps, "extra">;
  preview: OfficeXlsxPreview;
}): ReactElement {
  const [selectedIndex, setSelectedIndex] = useState(0);
  const [selectedCell, setSelectedCell] = useState<{ row: number; col: number }>({ row: 0, col: 0 });
  const [filterText, setFilterText] = useState("");
  const viewportRef = useRef<HTMLDivElement>(null);
  const zoom = useOfficeZoom(viewportRef);
  const safeIndex = Math.min(selectedIndex, Math.max(0, preview.sheets.length - 1));
  const activeSheet = preview.sheets[safeIndex] ?? null;

  const mergeMaps = useMemo(
    () => buildMergeMaps(activeSheet?.merges),
    [activeSheet?.merges],
  );
  const maxVisibleCols = useMemo(
    () => (activeSheet?.rows ?? []).reduce((max, row) => Math.max(max, row.length), 0),
    [activeSheet?.rows],
  );
  const resolvedColWidths = useMemo(
    () => resolveColumnWidths(activeSheet, maxVisibleCols),
    [activeSheet, maxVisibleCols],
  );
  const resolvedRowHeights = useMemo(
    () => resolveRowHeights(activeSheet),
    [activeSheet],
  );

  if (activeSheet === null) {
    return (
      <div className="flex min-h-0 flex-1 flex-col overflow-hidden">
        <OfficeHeaderToolbar {...headerToolbar} />
        <div className="flex flex-1 items-center justify-center p-4 text-[length:var(--app-font-size-control)] text-[var(--app-muted-foreground)]">
          该工作簿不包含工作表。
        </div>
      </div>
    );
  }

  const activeCell: OfficeXlsxCell = activeSheet.rows[selectedCell.row]?.[selectedCell.col]
    ?? { type: "empty", value: "" };
  const activeCoord = `${columnLetters(selectedCell.col)}${selectedCell.row + 1}`;
  const query = filterText.trim().toLowerCase();
  const visibleRowEntries = activeSheet.rows
    .map((row, rowIndex) => ({ row, rowIndex }))
    .filter(({ row, rowIndex }) => {
      if (query.length === 0 || rowIndex === 0) return true;
      return row.some((cell) =>
        cell.value.toLowerCase().includes(query)
        || (cell.formula?.toLowerCase().includes(query) ?? false),
      );
    });
  const freezeRow = query.length === 0 ? (activeSheet.freezeRow ?? 0) : 0;
  const frozenRowTops: number[] = [];
  let frozenAccTop = 24;
  for (let r = 0; r < freezeRow && r < resolvedRowHeights.length; r += 1) {
    frozenRowTops[r] = frozenAccTop;
    frozenAccTop += resolvedRowHeights[r] ?? 25;
  }
  const tableWidthPx = 42 + resolvedColWidths.reduce((sum, width) => sum + width, 0);

  return (
    <div className="flex min-h-0 flex-1 flex-col overflow-hidden">
      <OfficeHeaderToolbar {...headerToolbar} />
      <div className="office-xlsx-formula-bar">
        <span className="office-xlsx-cell-ref">{activeCoord}</span>
        <span className="font-mono font-semibold italic text-[#107c41]">fx</span>
        <TooltipAnchor content={activeCell.formula ?? activeCell.value} delay={300} interactive>
          <span className="min-w-0 flex-1 truncate font-mono">
            {activeCell.formula ?? activeCell.value}
          </span>
        </TooltipAnchor>
        <label className="flex items-center gap-1 rounded border border-[var(--app-border)] bg-[var(--app-panel)] px-2 py-0.5 text-[var(--app-foreground)]">
          <Search aria-hidden="true" className="text-[var(--app-muted-foreground)]" size={12} />
          <input
            aria-label="筛选表格行"
            className="w-28 bg-transparent text-[12px] outline-none placeholder:text-[var(--app-muted-foreground)]"
            placeholder="筛选内容…"
            type="search"
            value={filterText}
            onChange={(event) => {
              setFilterText(event.target.value);
              if (viewportRef.current) viewportRef.current.scrollTop = 0;
            }}
          />
        </label>
      </div>

      {activeSheet.truncated ? (
        <div className="shrink-0 border-b border-[var(--app-border)] bg-[var(--app-status-warning-bg)] px-3 py-1 text-[length:var(--app-font-size-auxiliary)] text-[var(--app-status-warning-fg)]">
          工作表较大，当前预览截取前 200 行 × 30 列。
        </div>
      ) : null}

      <div ref={viewportRef} className="office-xlsx-sheet-viewport">
        {activeSheet.rows.length === 0 ? (
          <div className="p-4 text-[length:var(--app-font-size-control)] text-[#64748b]">
            工作表「{activeSheet.name}」为空。
          </div>
        ) : (
          <table
            className="office-xlsx-table"
            style={{
              width: `${tableWidthPx}px`,
              ...(zoom.zoomPercent === 100 ? {} : { zoom: zoom.zoomPercent / 100 }),
            }}
          >
            <colgroup>
              <col style={{ width: "42px" }} />
              {resolvedColWidths.map((width, colIndex) => (
                <col key={colIndex} style={{ width: `${width}px` }} />
              ))}
            </colgroup>
            <thead>
              <tr>
                <th className="office-xlsx-corner w-[42px] px-1">#</th>
                {Array.from({ length: maxVisibleCols }, (_, colIndex) => (
                  <th
                    key={colIndex}
                    className={colIndex === selectedCell.col ? "is-active-col px-2" : "px-2"}
                  >
                    {columnLetters(colIndex)}
                  </th>
                ))}
              </tr>
            </thead>
            <tbody>
              {visibleRowEntries.map(({ row, rowIndex }) => {
                const rowHeightPx = resolvedRowHeights[rowIndex];
                const stickyTop = frozenRowTops[rowIndex];
                const rowHeaderStyle: CSSProperties | undefined = stickyTop !== undefined
                  ? { height: `${rowHeightPx ?? 25}px`, left: 0, position: "sticky", top: `${stickyTop}px`, zIndex: 4 }
                  : rowHeightPx !== undefined
                    ? { height: `${rowHeightPx}px` }
                    : undefined;
                return (
                  <tr key={rowIndex}>
                    <td
                      className={rowIndex === selectedCell.row ? "office-xlsx-row-header is-active-row" : "office-xlsx-row-header"}
                      style={rowHeaderStyle}
                    >
                      {rowIndex + 1}
                    </td>
                    {Array.from({ length: maxVisibleCols }, (_, colIndex) => {
                      const key = `${rowIndex}:${colIndex}`;
                      if (query.length === 0 && mergeMaps.covered.has(key)) return null;
                      const span = query.length === 0 ? mergeMaps.origins.get(key) : undefined;
                      const cell = row[colIndex] ?? { type: "empty" as const, value: "" };
                      const isSelected = rowIndex === selectedCell.row && colIndex === selectedCell.col;
                      const classNames = [
                        "office-xlsx-cell",
                        cell.type === "number" || cell.type === "formula" ? "is-numeric" : "",
                        cell.formula !== undefined ? "is-formula" : "",
                        isSelected ? "is-selected" : "",
                      ].filter(Boolean).join(" ");
                      const stickyStyle: CSSProperties | undefined = stickyTop !== undefined
                        ? { position: "sticky", top: `${stickyTop}px`, zIndex: isSelected ? 3 : 2 }
                        : undefined;
                      return (
                        <td
                          key={colIndex}
                          colSpan={span && span.colSpan > 1 ? span.colSpan : undefined}
                          rowSpan={span && span.rowSpan > 1 ? span.rowSpan : undefined}
                          data-quote-location={`${activeSheet.name}!${columnLetters(colIndex)}${rowIndex + 1}`}
                          data-match={query && (cell.value.toLowerCase().includes(query) || cell.formula?.toLowerCase().includes(query)) ? "true" : undefined}
                          title={cell.formula ?? cell.value}
                          className={classNames}
                          style={cellInlineStyle(cell.style, rowHeightPx, stickyStyle)}
                          onClick={() => setSelectedCell({ row: rowIndex, col: colIndex })}
                        >
                          {cell.value}
                        </td>
                      );
                    })}
                  </tr>
                );
              })}
            </tbody>
          </table>
        )}
      </div>

      <div className="office-xlsx-sheet-tabs">
        <div className="flex min-w-0 flex-1 items-end gap-1 self-end overflow-x-auto" role="tablist" aria-label="工作表切换">
          {preview.sheets.map((sheet, index) => {
            const active = index === safeIndex;
            return (
              <button
                key={`${sheet.name}-${index}`}
                type="button"
                role="tab"
                aria-selected={active}
                className={active ? "office-xlsx-tab is-active shrink-0" : "office-xlsx-tab shrink-0"}
                onClick={() => {
                  if (active) return;
                  setFilterText("");
                  viewportRef.current?.scrollTo?.(0, 0);
                  setSelectedIndex(index);
                  setSelectedCell({ row: 0, col: 0 });
                }}
              >
                {sheet.name}
              </button>
            );
          })}
        </div>
        <div className="flex shrink-0 items-center gap-3">
          <span className="shrink-0 text-[length:var(--app-font-size-auxiliary)] text-[var(--app-subtle-foreground)]">
            {query ? `匹配 ${Math.max(0, visibleRowEntries.length - 1)} 行` : `${activeSheet.rowCount} 行 × ${activeSheet.colCount} 列`}
          </span>
          <OfficeZoomControls {...zoom} />
        </div>
      </div>
    </div>
  );
}
