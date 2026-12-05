import { useState, type ReactElement } from "react";
import type { OfficeXlsxPreview } from "@agent/protocol";

function columnLetters(index: number): string {
  let current = index + 1;
  let result = "";
  while (current > 0) {
    const remainder = (current - 1) % 26;
    result = String.fromCharCode(65 + remainder) + result;
    current = Math.floor((current - 1) / 26);
  }
  return result;
}

/** Renders multi-sheet Excel workbooks with column headers, row numbers, and formula hints. */
export function OfficeXlsxView({ preview }: { preview: OfficeXlsxPreview }): ReactElement {
  const [selectedIndex, setSelectedIndex] = useState(0);
  const safeIndex = Math.min(selectedIndex, Math.max(0, preview.sheets.length - 1));
  const activeSheet = preview.sheets[safeIndex] ?? null;

  if (activeSheet === null) {
    return (
      <div className="flex flex-1 items-center justify-center p-4 text-[length:var(--app-font-size-control)] text-[var(--app-muted-foreground)]">
        该工作簿不包含工作表。
      </div>
    );
  }

  const maxVisibleCols = activeSheet.rows.reduce((max, row) => Math.max(max, row.length), 0);

  return (
    <div className="flex min-h-0 flex-1 flex-col overflow-hidden">
      <div className="flex shrink-0 items-center justify-between gap-2 border-b border-[var(--app-border)] bg-[var(--app-panel-subtle)] px-3 py-1.5">
        <div className="flex min-w-0 flex-1 items-center gap-1 overflow-x-auto" role="tablist" aria-label="工作表切换">
          {preview.sheets.map((sheet, index) => {
            const active = index === safeIndex;
            return (
              <button
                key={`${sheet.name}-${index}`}
                type="button"
                role="tab"
                aria-selected={active}
                className={active
                  ? "shrink-0 rounded-[var(--app-radius-small)] border border-[var(--app-selection-border)] bg-[var(--app-panel)] px-2.5 py-1 text-[length:var(--app-font-size-control)] font-medium text-[var(--app-foreground)]"
                  : "shrink-0 rounded-[var(--app-radius-small)] px-2.5 py-1 text-[length:var(--app-font-size-control)] text-[var(--app-muted-foreground)] hover:bg-[var(--app-hover)]"}
                onClick={() => setSelectedIndex(index)}
              >
                {sheet.name}
              </button>
            );
          })}
        </div>
        <span className="shrink-0 text-[length:var(--app-font-size-auxiliary)] text-[var(--app-subtle-foreground)]">
          {activeSheet.rowCount} 行 × {activeSheet.colCount} 列
        </span>
      </div>

      {activeSheet.truncated ? (
        <div className="shrink-0 border-b border-[var(--app-border)] bg-[var(--app-status-warning-bg)] px-3 py-1 text-[length:var(--app-font-size-auxiliary)] text-[var(--app-status-warning-fg)]">
          工作表较大，当前预览截取前 200 行 × 30 列。
        </div>
      ) : null}

      <div className="min-h-0 flex-1 overflow-auto bg-[var(--app-panel)]">
        {activeSheet.rows.length === 0 ? (
          <div className="p-4 text-[length:var(--app-font-size-control)] text-[var(--app-muted-foreground)]">
            工作表「{activeSheet.name}」为空。
          </div>
        ) : (
          <table className="w-max min-w-full border-collapse text-[length:var(--app-font-size-control)]">
            <thead className="sticky top-0 z-10 bg-[var(--app-panel-subtle)]">
              <tr>
                <th className="w-10 border-r border-b border-[var(--app-border)] px-2 py-1 text-center font-medium text-[var(--app-subtle-foreground)]">
                  #
                </th>
                {Array.from({ length: maxVisibleCols }, (_, colIndex) => (
                  <th
                    key={colIndex}
                    className="min-w-[84px] border-r border-b border-[var(--app-border)] px-2.5 py-1 text-center font-medium text-[var(--app-subtle-foreground)]"
                  >
                    {columnLetters(colIndex)}
                  </th>
                ))}
              </tr>
            </thead>
            <tbody>
              {activeSheet.rows.map((row, rowIndex) => (
                <tr key={rowIndex} className={rowIndex === 0 ? "bg-[var(--app-muted)]/60 font-medium" : "hover:bg-[var(--app-hover)]/40"}>
                  <td className="border-r border-b border-[var(--app-border)] bg-[var(--app-panel-subtle)] px-2 py-1 text-center font-mono text-[length:var(--app-font-size-auxiliary)] text-[var(--app-subtle-foreground)]">
                    {rowIndex + 1}
                  </td>
                  {Array.from({ length: maxVisibleCols }, (_, colIndex) => {
                    const cell = row[colIndex] ?? { type: "empty" as const, value: "" };
                    const isNumeric = cell.type === "number";
                    return (
                      <td
                        key={colIndex}
                        title={cell.formula ?? cell.value}
                        className={`max-w-[260px] truncate border-r border-b border-[var(--app-border)] px-2.5 py-1 text-[var(--app-foreground)] ${isNumeric ? "text-right font-mono" : ""}`}
                      >
                        {cell.formula !== undefined ? (
                          <span className="inline-flex items-center gap-1">
                            <span className="rounded bg-[var(--app-status-info-bg)] px-1 font-mono text-[10px] text-[var(--app-status-info-fg)]">fx</span>
                            <span>{cell.value}</span>
                          </span>
                        ) : cell.value}
                      </td>
                    );
                  })}
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </div>
    </div>
  );
}
