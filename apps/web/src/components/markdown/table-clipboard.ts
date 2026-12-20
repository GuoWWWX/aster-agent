function normalizeCellText(cell: HTMLTableCellElement): string {
  if (cell.querySelector("br") !== null) {
    const clone = cell.cloneNode(true) as HTMLTableCellElement;
    for (const br of clone.querySelectorAll("br")) br.replaceWith("\n");
    return (clone.textContent ?? "").replace(/\r\n?/gu, "\n").trim();
  }
  return (cell.textContent ?? "").replace(/\r\n?/gu, "\n").trim();
}

function formatTsvCell(value: string): string {
  if (/[\t"\n]/u.test(value)) {
    return `"${value.replaceAll('"', '""')}"`;
  }
  return value;
}

function escapeHtmlCell(value: string): string {
  return value
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;")
    .replaceAll("\n", "<br>");
}

function collectRowValues(rows: readonly HTMLTableRowElement[]): string[][] {
  return rows.map((row) => Array.from(row.cells, (cell) => normalizeCellText(cell)));
}

function renderHtmlRows(rows: readonly string[][], tag: "th" | "td"): string {
  return rows
    .map((cells) => `<tr>${cells.map((cell) => `<${tag}>${escapeHtmlCell(cell)}</${tag}>`).join("")}</tr>`)
    .join("");
}

/** Serializes an HTML table into Excel-ready TSV (`\t` columns, `\r\n` rows) and clean HTML markup. */
export function serializeTableForExcel(table: HTMLTableElement): { html: string; tsv: string } {
  const headRows = collectRowValues(Array.from(table.tHead?.rows ?? []));
  const bodyRows = collectRowValues([
    ...Array.from(table.tBodies).flatMap((section) => Array.from(section.rows)),
    ...Array.from(table.tFoot?.rows ?? []),
  ]);
  const fallbackRows = headRows.length === 0 && bodyRows.length === 0
    ? collectRowValues(Array.from(table.rows))
    : [];
  const allRows = [...headRows, ...bodyRows, ...fallbackRows];
  const tsv = allRows
    .map((cells) => cells.map(formatTsvCell).join("\t"))
    .join("\r\n");

  const theadMarkup = headRows.length > 0 ? `<thead>${renderHtmlRows(headRows, "th")}</thead>` : "";
  const resolvedBodyRows = [...bodyRows, ...fallbackRows];
  const tbodyMarkup = resolvedBodyRows.length > 0 ? `<tbody>${renderHtmlRows(resolvedBodyRows, "td")}</tbody>` : "";
  const html = `<table>${theadMarkup}${tbodyMarkup}</table>`;
  return { html, tsv };
}

/** Copies a Markdown table as rich HTML + Excel-compatible TSV to the clipboard. */
export async function copyTableToClipboard(
  table: HTMLTableElement,
  clipboard: Clipboard,
): Promise<void> {
  const { html, tsv } = serializeTableForExcel(table);
  if (typeof clipboard.write === "function" && typeof ClipboardItem === "function") {
    try {
      await clipboard.write([
        new ClipboardItem({
          "text/html": new Blob([html], { type: "text/html" }),
          "text/plain": new Blob([tsv], { type: "text/plain" }),
        }),
      ]);
      return;
    } catch {
      // Fall back to plain-text TSV when rich clipboard item writing is disallowed.
    }
  }
  await clipboard.writeText(tsv);
}
