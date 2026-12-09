import { parse, serializeOuter, type DefaultTreeAdapterTypes } from "parse5";
import { escapeHtml } from "@agent/core";
import {
  columnLetters,
  type OfficeDocumentPreview,
  type OfficeDocxPreview,
  type OfficePptxPreview,
  type OfficePptxSlidePreview,
  type OfficePptxVisualElement,
  type OfficeXlsxPreview,
  type OfficeXlsxSheetPreview,
} from "@agent/protocol";
import type { OffscreenHtmlPageInput, OffscreenRenderPort } from "../../rendering/offscreen-html-renderer.js";

const MAX_PAGES_PER_CALL = 6;
const DEFAULT_PAGE_LIMIT = 4;
const XLSX_ROWS_PER_PAGE = 35;

export type OfficePageHtmlSlice = OffscreenHtmlPageInput & {
  pageNumber: number;
  label: string;
};

export type OfficePagePreviewOptions = {
  pages?: readonly number[];
  startPage?: number;
  endPage?: number;
  sheetName?: string;
};

export type OfficeRenderedPageInfo = {
  pageNumber: number;
  label: string;
  width: number;
  height: number;
};

function textContentOf(node: DefaultTreeAdapterTypes.Node): string {
  if ("value" in node) return node.value;
  if (!("childNodes" in node)) return "";
  return node.childNodes.map(textContentOf).join("");
}

function queryTagCount(node: DefaultTreeAdapterTypes.Element, targetTag: string): number {
  let count = node.tagName.toLowerCase() === targetTag ? 1 : 0;
  for (const child of node.childNodes) {
    if ("tagName" in child) count += queryTagCount(child, targetTag);
  }
  return count;
}

function estimateElementUnits(element: DefaultTreeAdapterTypes.Element, isLandscape: boolean): number {
  const tag = element.tagName.toLowerCase();
  const textLen = textContentOf(element).trim().length;
  const charsPerLine = isLandscape ? 62 : 42;
  if (/^h[1-6]$/u.test(tag)) {
    const level = Number(tag.slice(1));
    return (level === 1 ? 34 : 26) + Math.max(1, Math.ceil(textLen / (charsPerLine * 0.72))) * 26;
  }
  if (tag === "table") return 36 + Math.max(1, queryTagCount(element, "tr")) * 32;
  if (tag === "ul" || tag === "ol") {
    const items = Math.max(1, queryTagCount(element, "li"));
    return 18 + Math.max(items * 26, Math.ceil(textLen / charsPerLine) * 24);
  }
  if (tag === "img" || queryTagCount(element, "img") > 0) {
    return 240 + Math.ceil(textLen / charsPerLine) * 24;
  }
  if (tag === "hr") return 26;
  if (tag === "blockquote") return 32 + Math.max(1, Math.ceil(textLen / Math.max(20, charsPerLine - 6))) * 24;
  return 20 + Math.max(1, Math.ceil(textLen / charsPerLine)) * 24;
}

function findBodyNode(root: DefaultTreeAdapterTypes.Document): DefaultTreeAdapterTypes.Element | null {
  for (const child of root.childNodes) {
    if ("tagName" in child && child.tagName.toLowerCase() === "html") {
      for (const node of child.childNodes) {
        if ("tagName" in node && node.tagName.toLowerCase() === "body") return node;
      }
    }
  }
  return null;
}

function wrapDocxPageHtml(
  preview: OfficeDocxPreview,
  bodyHtml: string,
  pageNumber: number,
  totalPages: number,
  width: number,
  height: number,
): string {
  const headerHtml = preview.header
    ? `<header class="doc-hdr">${escapeHtml(preview.header)}</header>`
    : "";
  const footerLeft = preview.footer ? escapeHtml(preview.footer) : escapeHtml(preview.name);
  return `<!doctype html><html><head><meta charset="utf-8" /><style>
    *{box-sizing:border-box}
    body{margin:0;padding:0;width:${width}px;height:${height}px;background:#fff;color:#0f172a;font-family:"Microsoft YaHei","Segoe UI",system-ui,sans-serif;font-size:13.5px;line-height:1.65;display:flex;flex-direction:column}
    .doc-hdr{padding:18px 56px 10px;border-bottom:1px solid #e2e8f0;color:#64748b;font-size:11px;text-align:right;flex:none}
    .doc-body{flex:1;padding:34px 56px 24px;overflow:hidden}
    .doc-ftr{padding:10px 56px 18px;border-top:1px solid #e2e8f0;color:#64748b;font-size:11px;display:flex;justify-content:space-between;flex:none}
    h1.docx-title{font-size:24px;margin:0 0 10px;color:#0f172a}
    p.docx-subtitle{font-size:14px;color:#475569;margin:0 0 18px}
    h1,h2,h3,h4{margin:16px 0 8px;color:#0f172a;line-height:1.3}
    h1{font-size:20px}h2{font-size:16.5px}h3{font-size:14.5px}
    p{margin:0 0 9px}
    ul,ol{margin:0 0 10px;padding-left:22px}li{margin:3px 0}
    blockquote.docx-callout{margin:10px 0;background:#eff6ff;border-left:3px solid #2563eb;padding:8px 12px;border-radius:4px}
    table{width:100%;border-collapse:collapse;margin:10px 0;font-size:12px}
    th,td{border:1px solid #cbd5e1;padding:6px 8px;vertical-align:top}
    img{max-width:100%;height:auto;display:block;margin:8px 0}
    hr.docx-divider{border:0;border-top:1px solid #cbd5e1;margin:14px 0}
  </style></head><body>${headerHtml}<main class="doc-body">${bodyHtml}</main><footer class="doc-ftr"><span>${footerLeft}</span><span>第 ${pageNumber} / ${totalPages} 页</span></footer></body></html>`;
}

export function buildDocxPreviewPageHtmls(preview: OfficeDocxPreview): OfficePageHtmlSlice[] {
  const isLandscape = preview.orientation === "landscape";
  const width = isLandscape ? 1056 : 816;
  const height = isLandscape ? 816 : 1056;
  const pageBudget = isLandscape ? 580 : 900;

  const fallbackHtml = preview.html.trim().length > 0
    ? preview.html
    : `<p>${escapeHtml(preview.plainTextPreview.trim() || "空文档")}</p>`;
  const doc = parse(fallbackHtml);
  const body = findBodyNode(doc);

  const slices: Array<{ html: string; label: string }> = [];
  let currentHtml: string[] = [];
  let currentLabel = "";
  let currentUnits = 0;

  const flush = (): void => {
    if (currentHtml.length === 0) return;
    slices.push({
      html: currentHtml.join(""),
      label: currentLabel.slice(0, 32) || `第 ${slices.length + 1} 页`,
    });
    currentHtml = [];
    currentLabel = "";
    currentUnits = 0;
  };

  for (const node of body?.childNodes ?? []) {
    if ("tagName" in node) {
      const tag = node.tagName.toLowerCase();
      const classAttr = node.attrs.find((a) => a.name.toLowerCase() === "class")?.value ?? "";
      const styleAttr = node.attrs.find((a) => a.name.toLowerCase() === "style")?.value?.toLowerCase() ?? "";
      const explicitBreak = classAttr.includes("docx-page-break")
        || styleAttr.includes("page-break-before")
        || styleAttr.includes("break-before: page");
      const text = textContentOf(node).replace(/\s+/gu, " ").trim();
      if (explicitBreak) {
        flush();
        if (text.length === 0 && queryTagCount(node, "img") === 0 && tag !== "table") continue;
      }
      const units = estimateElementUnits(node, isLandscape);
      const isHeading = /^h[1-6]$/u.test(tag);
      if (currentHtml.length > 0 && (currentUnits + units > pageBudget || (isHeading && pageBudget - currentUnits < 140))) {
        flush();
      }
      currentHtml.push(serializeOuter(node));
      currentUnits += units;
      if (currentLabel.length === 0 && text.length > 0) currentLabel = text;
    } else if ("value" in node) {
      const text = node.value.replace(/\s+/gu, " ").trim();
      if (text.length > 0) {
        currentHtml.push(`<p>${escapeHtml(text)}</p>`);
        currentUnits += 44;
        if (currentLabel.length === 0) currentLabel = text;
      }
    }
  }
  flush();

  if (slices.length === 0) {
    slices.push({ html: fallbackHtml, label: preview.name });
  }

  return slices.map((slice, idx) => ({
    pageNumber: idx + 1,
    label: slice.label,
    width,
    height,
    format: "jpeg",
    quality: 84,
    html: wrapDocxPageHtml(preview, slice.html, idx + 1, slices.length, width, height),
  }));
}

function renderPptxElementHtml(el: OfficePptxVisualElement): string {
  const pos = `position:absolute;left:${el.x}%;top:${el.y}%;width:${el.w}%;height:${el.h}%;box-sizing:border-box;`;
  if (el.kind === "image") {
    return `<img src="${escapeHtml(el.dataUrl)}" alt="${escapeHtml(el.alt ?? "image")}" style="${pos}object-fit:contain;" />`;
  }
  if (el.kind === "table") {
    const rowsHtml = el.rows.map((row) => `<tr>${row.map((cell) =>
      `<td style="background:${escapeHtml(cell.fillColor ?? "#ffffff")};border:1px solid ${escapeHtml(el.borderColor ?? "#cbd5e1")};color:${escapeHtml(cell.color ?? "#1f2328")};font-weight:${cell.bold ? 700 : 400};padding:6px 10px;text-align:${cell.align ?? "left"};">${escapeHtml(cell.text)}</td>`).join("")}</tr>`).join("");
    return `<div style="${pos}overflow:hidden;"><table style="border-collapse:collapse;width:100%;height:100%;table-layout:fixed;font-size:13px;"><tbody>${rowsHtml}</tbody></table></div>`;
  }
  const radius = el.shape === "ellipse" ? "9999px" : el.shape === "roundRect" ? "12px" : "0px";
  const border = el.borderColor ? `border:${Math.max(1, el.borderWidth ?? 1)}px solid ${escapeHtml(el.borderColor)};` : "";
  const justify = el.verticalAlign === "middle" ? "center" : el.verticalAlign === "bottom" ? "flex-end" : "flex-start";
  const parasHtml = (el.paragraphs ?? []).map((p) => {
    const runsHtml = p.runs.map((run) => {
      const sz = Math.round((run.fontSize ?? 14) * 1.12);
      const dec = run.underline ? "text-decoration:underline;" : "";
      const st = run.italic ? "font-style:italic;" : "";
      return `<span style="color:${escapeHtml(run.color ?? "#1f2328")};font-size:${sz}px;font-weight:${run.bold ? 700 : 400};${st}${dec}">${escapeHtml(run.text)}</span>`;
    }).join("");
    return `<div style="line-height:1.38;margin-bottom:4px;text-align:${p.align ?? "left"};word-break:break-word;">${runsHtml}</div>`;
  }).join("");
  const padding = el.paragraphs && el.paragraphs.length > 0 ? "padding:8px 12px;" : "";
  return `<div style="${pos}background:${escapeHtml(el.fillColor ?? "transparent")};${border}border-radius:${radius};display:flex;flex-direction:column;justify-content:${justify};overflow:hidden;${padding}">${parasHtml}</div>`;
}

function renderPptxSlideHtml(slide: OfficePptxSlidePreview, deckName: string, totalSlides: number): string {
  const body = slide.elements && slide.elements.length > 0
    ? `<div style="position:relative;width:1280px;height:720px;background:${escapeHtml(slide.backgroundColor ?? "#ffffff")};overflow:hidden;">${slide.elements.map(renderPptxElementHtml).join("")}</div>`
    : `<div style="width:1280px;height:720px;padding:48px 64px;background:${escapeHtml(slide.backgroundColor ?? "#ffffff")};display:flex;flex-direction:column;justify-content:space-between;color:#1e293b;">
        <div>
          <h1 style="margin:0 0 22px;font-size:32px;color:#0f172a;">${escapeHtml(slide.title)}</h1>
          ${slide.texts.length > 0 ? `<ul style="margin:0;padding-left:28px;font-size:19px;line-height:1.7;">${slide.texts.map((t) => `<li>${escapeHtml(t)}</li>`).join("")}</ul>` : ""}
        </div>
        <footer style="border-top:1px solid #e2e8f0;padding-top:12px;display:flex;justify-content:space-between;color:#64748b;font-size:13px;">
          <span>${escapeHtml(deckName)}</span><span>${slide.index} / ${totalSlides}</span>
        </footer>
      </div>`;

  return `<!doctype html><html><head><meta charset="utf-8" /><style>*{box-sizing:border-box}body{margin:0;padding:0;font-family:"Microsoft YaHei","Segoe UI",system-ui,sans-serif;overflow:hidden}</style></head><body>${body}</body></html>`;
}

export function buildPptxPreviewPageHtmls(preview: OfficePptxPreview): OfficePageHtmlSlice[] {
  const total = preview.slides.length;
  return preview.slides.map((slide) => ({
    pageNumber: slide.index,
    label: slide.title.slice(0, 32) || `幻灯片 ${slide.index}`,
    width: 1280,
    height: 720,
    format: "jpeg",
    quality: 84,
    html: renderPptxSlideHtml(slide, preview.name, total),
  }));
}

function renderXlsxSliceHtml(sheet: OfficeXlsxSheetPreview, startRow: number, endRow: number): string {
  const colCount = Math.max(1, sheet.colCount);
  const covered = new Set<string>();
  const mergeMap = new Map<string, { colSpan: number; rowSpan: number }>();
  for (const m of sheet.merges ?? []) {
    mergeMap.set(`${m.startRow}:${m.startCol}`, {
      colSpan: m.endCol - m.startCol + 1,
      rowSpan: m.endRow - m.startRow + 1,
    });
    for (let r = m.startRow; r <= m.endRow; r += 1) {
      for (let c = m.startCol; c <= m.endCol; c += 1) {
        if (r !== m.startRow || c !== m.startCol) covered.add(`${r}:${c}`);
      }
    }
  }

  const headCols = `<th></th>${Array.from({ length: colCount }, (_, c) => `<th>${columnLetters(c)}</th>`).join("")}`;
  const rowsHtml: string[] = [];
  for (let r = startRow; r < endRow; r += 1) {
    const row = sheet.rows[r] ?? [];
    const tds: string[] = [`<td class="row-num">${r + 1}</td>`];
    for (let c = 0; c < colCount; c += 1) {
      const key = `${r}:${c}`;
      if (covered.has(key)) continue;
      const span = mergeMap.get(key);
      const cell = row[c];
      const s = cell?.style;
      const styles: string[] = [];
      if (s?.backgroundColor) styles.push(`background:${escapeHtml(s.backgroundColor)}`);
      if (s?.color) styles.push(`color:${escapeHtml(s.color)}`);
      if (s?.bold) styles.push("font-weight:700");
      if (s?.italic) styles.push("font-style:italic");
      if (s?.fontSize) styles.push(`font-size:${Math.round(s.fontSize * 1.1)}px`);
      if (s?.align) styles.push(`text-align:${s.align}`);
      if (s?.borderBottom) styles.push(`border-bottom:${escapeHtml(s.borderBottom)}`);
      const spanAttrs = span ? ` colspan="${span.colSpan}" rowspan="${span.rowSpan}"` : "";
      tds.push(`<td${spanAttrs} style="${styles.join(";")}">${escapeHtml(cell?.value ?? "")}</td>`);
    }
    rowsHtml.push(`<tr>${tds.join("")}</tr>`);
  }

  return `<!doctype html><html><head><meta charset="utf-8" /><style>
    *{box-sizing:border-box}
    body{margin:0;padding:18px 22px;width:1280px;height:800px;background:#fff;color:#0f172a;font-family:"Microsoft YaHei","Segoe UI",system-ui,sans-serif;overflow:hidden;display:flex;flex-direction:column}
    .hdr{display:flex;justify-content:space-between;align-items:center;margin-bottom:10px;font-size:13px;color:#334155}
    .hdr strong{color:#0f172a;font-size:14px}
    table{width:100%;border-collapse:collapse;font-size:12px;table-layout:fixed}
    th{background:#f1f5f9;border:1px solid #cbd5e1;padding:5px 6px;color:#475569;font-weight:600;text-align:center}
    td{border:1px solid #e2e8f0;padding:5px 7px;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
    td.row-num{width:42px;background:#f8fafc;color:#64748b;text-align:center;font-weight:600}
  </style></head><body>
    <div class="hdr"><strong>工作表：${escapeHtml(sheet.name)}</strong><span>第 ${startRow + 1} - ${endRow} 行（共 ${sheet.rowCount} 行）</span></div>
    <table><thead><tr>${headCols}</tr></thead><tbody>${rowsHtml.join("")}</tbody></table>
  </body></html>`;
}

export function buildXlsxPreviewPageHtmls(
  preview: OfficeXlsxPreview,
  sheetName?: string,
): OfficePageHtmlSlice[] {
  const targets = sheetName === undefined
    ? preview.sheets
    : preview.sheets.filter((s) => s.name === sheetName);
  if (sheetName !== undefined && targets.length === 0) {
    throw new Error(`工作簿中找不到名为“${sheetName}”的工作表。`);
  }

  const out: OfficePageHtmlSlice[] = [];
  for (const sheet of targets) {
    const totalRows = Math.max(1, sheet.rows.length);
    for (let start = 0; start < totalRows; start += XLSX_ROWS_PER_PAGE) {
      const end = Math.min(totalRows, start + XLSX_ROWS_PER_PAGE);
      const pageNumber = out.length + 1;
      out.push({
        pageNumber,
        label: `${sheet.name} (${start + 1}-${end})`,
        width: 1280,
        height: 800,
        format: "jpeg",
        quality: 84,
        html: renderXlsxSliceHtml(sheet, start, end),
      });
    }
  }
  return out;
}

export function selectPreviewPages(
  allPages: readonly OfficePageHtmlSlice[],
  options: OfficePagePreviewOptions,
): OfficePageHtmlSlice[] {
  if (allPages.length === 0) return [];
  if (options.pages !== undefined && options.pages.length > 0) {
    const unique = [...new Set(options.pages)].slice(0, MAX_PAGES_PER_CALL);
    const selected: OfficePageHtmlSlice[] = [];
    for (const num of unique) {
      const found = allPages[num - 1];
      if (found === undefined) {
        throw new Error(`请求的页码 ${num} 超出文档总页数（共 ${allPages.length} 页）。`);
      }
      selected.push(found);
    }
    return selected;
  }

  const start = Math.max(1, options.startPage ?? 1);
  if (start > allPages.length) {
    throw new Error(`起始页码 ${start} 超出文档总页数（共 ${allPages.length} 页）。`);
  }
  const maxEnd = Math.min(allPages.length, start + (options.endPage === undefined ? DEFAULT_PAGE_LIMIT : MAX_PAGES_PER_CALL) - 1);
  const end = options.endPage === undefined ? maxEnd : Math.min(maxEnd, options.endPage);
  if (end < start) {
    throw new Error(`结束页码（${end}）不能小于起始页码（${start}）。`);
  }
  return allPages.slice(start - 1, end);
}

export async function renderOfficePreviewPages(
  preview: OfficeDocumentPreview,
  options: OfficePagePreviewOptions,
  renderer: Pick<OffscreenRenderPort, "renderHtmlToImages">,
  signal?: AbortSignal,
): Promise<{
  totalPages: number;
  hasMorePages: boolean;
  renderedPages: OfficeRenderedPageInfo[];
  images: Array<{ data: string; mimeType: "image/jpeg" | "image/png"; pageNumber: number; label: string }>;
}> {
  const allPages = preview.kind === "docx"
    ? buildDocxPreviewPageHtmls(preview)
    : preview.kind === "pptx"
      ? buildPptxPreviewPageHtmls(preview)
      : buildXlsxPreviewPageHtmls(preview, options.sheetName);

  const selected = selectPreviewPages(allPages, options);
  const rendered = await renderer.renderHtmlToImages(selected, signal);
  const maxRenderedPage = Math.max(0, ...selected.map((p) => p.pageNumber));

  return {
    totalPages: allPages.length,
    hasMorePages: maxRenderedPage < allPages.length,
    renderedPages: selected.map((page, idx) => ({
      pageNumber: page.pageNumber,
      label: page.label,
      width: rendered[idx]?.width ?? page.width,
      height: rendered[idx]?.height ?? page.height,
    })),
    images: rendered.map((img, idx) => ({
      data: img.data,
      mimeType: img.mimeType,
      pageNumber: selected[idx]!.pageNumber,
      label: selected[idx]!.label,
    })),
  };
}
