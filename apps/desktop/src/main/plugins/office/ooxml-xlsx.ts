import JSZip from "jszip";
import {
  columnLetters,
  type OfficeXlsxCell,
  type OfficeXlsxCellStyle,
  type OfficeXlsxMergeRange,
  type OfficeXlsxSheetPreview,
} from "@agent/protocol";
import type {
  XlsxCellInput,
  XlsxCellStyleInput,
  XlsxEditOperation,
  XlsxPrimitive,
  XlsxSheetInput,
} from "./office-types.js";
import {
  appendRelationshipEntry,
  ensureContentTypeOverride,
  escapeXml,
  extractAttributeMap,
  loadSafeOfficeZip,
  nextRelationshipId,
  resolveZipTargetPath,
  stripXmlTags,
} from "./office-xml.js";
import {
  columnIndexFromRef,
  evaluateSimpleFormula,
  formatXlsxNumber,
  parseA1Range,
  parseA1Ref,
  parseXlsxStyles,
  XlsxStyleRegistry,
} from "./ooxml-xlsx-styles.js";

export type { XlsxPrimitive, XlsxSheetInput } from "./office-types.js";

const MAX_DEFAULT_ROWS = 200;
const MAX_DEFAULT_COLS = 30;
const WORKSHEET_REL_TYPE = "http://schemas.openxmlformats.org/officeDocument/2006/relationships/worksheet";
const WORKSHEET_CT = "application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml";

function parseSharedStrings(xml: string): string[] {
  const strings: string[] = [];
  for (const siMatch of xml.matchAll(/<si(?:\s+[^>]*[^/])?>([\s\S]*?)<\/si>/gu)) {
    const inner = siMatch[1] ?? "";
    const texts = [...inner.matchAll(/<t(?:\s[^>]*)?>([\s\S]*?)<\/t>/gu)]
      .map((tMatch) => stripXmlTags(tMatch[1] ?? ""));
    strings.push(texts.join(""));
  }
  return strings;
}

function parseCell(
  rawCellXml: string,
  attrs: Map<string, string>,
  sharedStrings: readonly string[],
  styles: readonly OfficeXlsxCellStyle[],
): OfficeXlsxCell {
  const formula = /<f(?:\s[^>]*)?>([\s\S]*?)<\/f>/u.exec(rawCellXml)?.[1];
  const rawValue = /<v(?:\s[^>]*)?>([\s\S]*?)<\/v>/u.exec(rawCellXml)?.[1];
  const inlineText = [...rawCellXml.matchAll(/<t(?:\s[^>]*)?>([\s\S]*?)<\/t>/gu)]
    .map((m) => stripXmlTags(m[1] ?? ""))
    .join("");
  const typeAttr = attrs.get("t");
  const sIdx = attrs.has("s") ? Number.parseInt(attrs.get("s") ?? "", 10) : -1;
  const cellStyle = sIdx >= 0 ? styles[sIdx] : undefined;
  const styleProp = cellStyle && Object.keys(cellStyle).length > 0 ? { style: cellStyle } : {};

  if (formula !== undefined) {
    const cleanFormula = `=${stripXmlTags(formula)}`;
    let display = cleanFormula;
    if (rawValue !== undefined) {
      const stripped = stripXmlTags(rawValue);
      const numVal = Number(stripped);
      display = Number.isFinite(numVal) && stripped.length > 0
        ? formatXlsxNumber(numVal, cellStyle?.numFmt)
        : stripped;
    }
    return { formula: cleanFormula, ...styleProp, type: "formula", value: display };
  }
  if (typeAttr === "s" && rawValue !== undefined) {
    const index = Number.parseInt(rawValue, 10);
    return { ...styleProp, type: "string", value: sharedStrings[index] ?? "" };
  }
  if (typeAttr === "inlineStr") {
    return { ...styleProp, type: "string", value: inlineText };
  }
  if (typeAttr === "str" && rawValue !== undefined) {
    return { ...styleProp, type: "string", value: stripXmlTags(rawValue) };
  }
  if (typeAttr === "b" && rawValue !== undefined) {
    return { ...styleProp, type: "boolean", value: rawValue.trim() === "1" ? "TRUE" : "FALSE" };
  }
  if (rawValue !== undefined) {
    const stripped = stripXmlTags(rawValue);
    const numVal = Number(stripped);
    const formatted = Number.isFinite(numVal) && stripped.length > 0
      ? formatXlsxNumber(numVal, cellStyle?.numFmt)
      : stripped;
    return { ...styleProp, type: "number", value: formatted };
  }
  return { ...styleProp, type: "empty", value: "" };
}

function parseSheetXml(
  name: string,
  xml: string,
  sharedStrings: readonly string[],
  styles: readonly OfficeXlsxCellStyle[],
  limits: { maxCols: number; maxRows: number },
): OfficeXlsxSheetPreview {
  const rowEntries = new Map<number, Map<number, OfficeXlsxCell>>();
  const rowHeights: Record<string, number> = {};
  let maxObservedRow = 0;
  let maxObservedCol = 0;
  let fallbackRow = 0;

  for (const rowMatch of xml.matchAll(/<row\b([^>]*?)(?:\/>|>([\s\S]*?)<\/row>)/gu)) {
    const rAttrs = extractAttributeMap(rowMatch[1] ?? "");
    const rAttr = rAttrs.has("r") ? Number.parseInt(rAttrs.get("r") ?? "", 10) : NaN;
    const rowIdx = Number.isInteger(rAttr) && rAttr >= 1 ? rAttr - 1 : fallbackRow;
    fallbackRow = rowIdx + 1;
    maxObservedRow = Math.max(maxObservedRow, rowIdx + 1);

    const ht = Number.parseFloat(rAttrs.get("ht") ?? "");
    if (Number.isFinite(ht) && ht > 0 && rowIdx < limits.maxRows) {
      rowHeights[String(rowIdx)] = Math.round(ht * 1.333);
    }

    const rowInner = rowMatch[2] ?? "";
    const colCells = new Map<number, OfficeXlsxCell>();
    let fallbackCol = 0;
    for (const cMatch of rowInner.matchAll(/<c\b([^>]*?)(?:\/>|>([\s\S]*?)<\/c>)/gu)) {
      const attrs = extractAttributeMap(cMatch[1] ?? "");
      const refCol = attrs.has("r") ? columnIndexFromRef(attrs.get("r") ?? "") : null;
      const col = refCol ?? fallbackCol;
      fallbackCol = col + 1;
      maxObservedCol = Math.max(maxObservedCol, col + 1);
      if (col < limits.maxCols && rowIdx < limits.maxRows) {
        colCells.set(col, parseCell(cMatch[2] ?? "", attrs, sharedStrings, styles));
      }
    }
    if (rowIdx < limits.maxRows) rowEntries.set(rowIdx, colCells);
  }

  const merges: OfficeXlsxMergeRange[] = [];
  for (const mMatch of xml.matchAll(/<mergeCell\b([^>]*)\/?>/gu)) {
    const ref = extractAttributeMap(mMatch[1] ?? "").get("ref");
    const parsed = ref === undefined ? null : parseA1Range(ref);
    if (parsed !== null) merges.push(parsed);
  }

  const colWidthsMap = new Map<number, number>();
  for (const colMatch of xml.matchAll(/<col\b([^>]*)\/?>/gu)) {
    const a = extractAttributeMap(colMatch[1] ?? "");
    const min = Number.parseInt(a.get("min") ?? "", 10);
    const max = Number.parseInt(a.get("max") ?? "", 10);
    const width = Number.parseFloat(a.get("width") ?? "");
    if (Number.isInteger(min) && Number.isInteger(max) && Number.isFinite(width) && width > 0) {
      const px = Math.max(48, Math.min(420, Math.round(width * 8.2 + 12)));
      for (let c = min - 1; c <= Math.min(max - 1, limits.maxCols - 1); c += 1) {
        colWidthsMap.set(c, px);
      }
    }
  }

  const paneMatch = /<pane\b([^>]*)\/?>/iu.exec(xml)?.[1];
  const paneAttrs = paneMatch === undefined ? null : extractAttributeMap(paneMatch);
  const freezeCol = paneAttrs && paneAttrs.get("state") === "frozen"
    ? Number.parseInt(paneAttrs.get("xSplit") ?? "0", 10)
    : undefined;
  const freezeRow = paneAttrs && paneAttrs.get("state") === "frozen"
    ? Number.parseInt(paneAttrs.get("ySplit") ?? "0", 10)
    : undefined;

  const totalRows = maxObservedRow;
  const totalCols = maxObservedCol;
  const truncated = totalRows > limits.maxRows || totalCols > limits.maxCols;
  const visibleRowsCount = Math.min(totalRows, limits.maxRows);
  const visibleCols = Math.min(totalCols, limits.maxCols);

  const visibleRows = Array.from({ length: visibleRowsCount }, (_, rIdx) => {
    const colCells = rowEntries.get(rIdx);
    return Array.from({ length: visibleCols }, (_, cIdx) =>
      colCells?.get(cIdx) ?? { type: "empty" as const, value: "" });
  });
  const colWidths = colWidthsMap.size > 0
    ? Array.from({ length: visibleCols }, (_, cIdx) => colWidthsMap.get(cIdx) ?? 96)
    : undefined;

  return {
    colCount: totalCols,
    ...(colWidths === undefined ? {} : { colWidths }),
    ...(freezeCol !== undefined && Number.isInteger(freezeCol) && freezeCol > 0 ? { freezeCol } : {}),
    ...(freezeRow !== undefined && Number.isInteger(freezeRow) && freezeRow > 0 ? { freezeRow } : {}),
    ...(merges.length > 0 ? { merges } : {}),
    name,
    rowCount: totalRows,
    ...(Object.keys(rowHeights).length > 0 ? { rowHeights } : {}),
    rows: visibleRows,
    truncated,
  };
}

export async function readXlsxWorkbook(
  buffer: Buffer,
  limits: { maxCols?: number; maxRows?: number; sheetName?: string } = {},
): Promise<OfficeXlsxSheetPreview[]> {
  const maxRows = limits.maxRows ?? MAX_DEFAULT_ROWS;
  const maxCols = limits.maxCols ?? MAX_DEFAULT_COLS;
  const zip = await loadSafeOfficeZip(buffer);
  const workbookEntry = zip.file("xl/workbook.xml");
  if (workbookEntry === null) throw new Error("无效的 XLSX 文件：缺少 xl/workbook.xml。");
  const workbookXml = await workbookEntry.async("string");
  const relsXml = await (zip.file("xl/_rels/workbook.xml.rels")?.async("string") ?? Promise.resolve(""));
  const sharedStringsXml = await (zip.file("xl/sharedStrings.xml")?.async("string") ?? Promise.resolve(""));
  const stylesXml = await (zip.file("xl/styles.xml")?.async("string") ?? Promise.resolve(""));
  const sharedStrings = sharedStringsXml.length > 0 ? parseSharedStrings(sharedStringsXml) : [];
  const styles = parseXlsxStyles(stylesXml);

  const relTargets = new Map<string, string>();
  for (const relMatch of relsXml.matchAll(/<Relationship\b([^>]*?)\/?>/gu)) {
    const attrs = extractAttributeMap(relMatch[1] ?? "");
    const id = attrs.get("Id");
    const target = attrs.get("Target");
    if (id !== undefined && target !== undefined) {
      relTargets.set(id, resolveZipTargetPath("xl", target));
    }
  }

  const sheets: OfficeXlsxSheetPreview[] = [];
  for (const sheetMatch of workbookXml.matchAll(/<sheet\b([^>]*?)\/?>/gu)) {
    const attrs = extractAttributeMap(sheetMatch[1] ?? "");
    const name = attrs.get("name") ?? `Sheet${sheets.length + 1}`;
    if (limits.sheetName !== undefined && name !== limits.sheetName) continue;
    const relId = attrs.get("r:id") ?? "";
    const targetPath = relTargets.get(relId) ?? `xl/worksheets/sheet${sheets.length + 1}.xml`;
    const sheetEntry = zip.file(targetPath);
    if (sheetEntry === null) continue;
    const sheetXml = await sheetEntry.async("string");
    sheets.push(parseSheetXml(name, sheetXml, sharedStrings, styles, { maxCols, maxRows }));
  }
  return sheets;
}

function normalizeCellInput(cell: XlsxCellInput): {
  formula?: string;
  style?: XlsxCellStyleInput;
  value: XlsxPrimitive;
} {
  if (cell === null || typeof cell !== "object") {
    if (typeof cell === "string" && cell.startsWith("=") && cell.length > 1) {
      return { formula: cell, value: null };
    }
    return { value: cell };
  }
  const rawFormula = cell.formula ?? (typeof cell.value === "string" && cell.value.startsWith("=") && cell.value.length > 1 ? cell.value : undefined);
  return {
    ...(rawFormula === undefined ? {} : { formula: rawFormula }),
    ...(cell.style === undefined ? {} : { style: cell.style }),
    value: cell.value ?? null,
  };
}

function mergeStyleInputs(
  base: XlsxCellStyleInput | undefined,
  override: XlsxCellStyleInput | undefined,
): XlsxCellStyleInput | undefined {
  if (base === undefined && override === undefined) return undefined;
  return { ...base, ...override };
}

function measureVisualWidth(value: string): number {
  let width = 0;
  for (const ch of value) {
    width += ch.charCodeAt(0) > 255 ? 2.1 : 1.15;
  }
  return width;
}

function buildWorksheetXml(
  sheet: XlsxSheetInput,
  registry: XlsxStyleRegistry,
  internString: (text: string) => number,
): string {
  const normalizedRows = sheet.rows.map((row) => row.map(normalizeCellInput));
  const numericGrid = new Map<string, number>();
  normalizedRows.forEach((row, rIdx) => {
    row.forEach((cell, cIdx) => {
      if (typeof cell.value === "number" && Number.isFinite(cell.value)) {
        numericGrid.set(`${columnLetters(cIdx)}${rIdx + 1}`, cell.value);
      }
    });
  });

  // Resolve rangeStyles map by "R:C".
  const rangeStylesByCell = new Map<string, XlsxCellStyleInput>();
  for (const entry of sheet.rangeStyles ?? []) {
    const parsed = parseA1Range(entry.range);
    if (parsed === null) continue;
    for (let r = parsed.startRow; r <= parsed.endRow; r += 1) {
      for (let c = parsed.startCol; c <= parsed.endCol; c += 1) {
        const key = `${r}:${c}`;
        rangeStylesByCell.set(key, mergeStyleInputs(rangeStylesByCell.get(key), entry.style)!);
      }
    }
  }

  const maxCols = Math.max(1, ...normalizedRows.map((r) => r.length));
  const defaultHeaderStyle: XlsxCellStyleInput = sheet.headerStyle ?? {
    backgroundColor: "#EEF4FB",
    bold: true,
    borders: sheet.defaultBorders === false ? "none" : "thin",
    color: "#1E293B",
  };
  const baseBorders = sheet.defaultBorders ? ("thin" as const) : undefined;
  const colCharWidths = Array.from({ length: maxCols }, () => 9);

  const rowsXml = normalizedRows.map((row, rIdx) => {
    const heightPx = sheet.rowHeights?.[String(rIdx)];
    const htAttr = heightPx !== undefined ? ` ht="${(heightPx * 0.75).toFixed(1)}" customHeight="1"` : "";
    const rowStyleBase: XlsxCellStyleInput | undefined = rIdx === 0
      ? defaultHeaderStyle
      : mergeStyleInputs(
          baseBorders ? { borders: baseBorders } : undefined,
          sheet.zebraFill !== undefined && rIdx % 2 === 0 ? { backgroundColor: sheet.zebraFill } : undefined,
        );

    const cellsXml = row.map((cell, cIdx) => {
      const cellRangeStyle = rangeStylesByCell.get(`${rIdx}:${cIdx}`);
      const effectiveStyle = mergeStyleInputs(mergeStyleInputs(rowStyleBase, cellRangeStyle), cell.style);
      const styleId = registry.registerStyle(effectiveStyle);
      const sAttr = styleId > 0 ? ` s="${styleId}"` : "";
      const ref = `${columnLetters(cIdx)}${rIdx + 1}`;

      if (cell.formula !== undefined) {
        const cleanF = cell.formula.startsWith("=") ? cell.formula.slice(1) : cell.formula;
        const cachedNum = typeof cell.value === "number" && Number.isFinite(cell.value)
          ? cell.value
          : evaluateSimpleFormula(cleanF, numericGrid);
        if (cachedNum !== null) numericGrid.set(ref, cachedNum);
        colCharWidths[cIdx] = Math.max(colCharWidths[cIdx] ?? 9, measureVisualWidth(cachedNum !== null ? String(cachedNum) : cell.formula) + 3);
        const vTag = cachedNum !== null ? `<v>${cachedNum}</v>` : "";
        return `<c r="${ref}"${sAttr}><f>${escapeXml(cleanF)}</f>${vTag}</c>`;
      }
      if (cell.value === null || cell.value === undefined) {
        return styleId > 0 ? `<c r="${ref}"${sAttr}/>` : "";
      }
      if (typeof cell.value === "number" && Number.isFinite(cell.value)) {
        colCharWidths[cIdx] = Math.max(colCharWidths[cIdx] ?? 9, measureVisualWidth(String(cell.value)) + 3);
        return `<c r="${ref}"${sAttr}><v>${cell.value}</v></c>`;
      }
      if (typeof cell.value === "boolean") {
        return `<c r="${ref}" t="b"${sAttr}><v>${cell.value ? 1 : 0}</v></c>`;
      }
      const text = String(cell.value);
      colCharWidths[cIdx] = Math.max(colCharWidths[cIdx] ?? 9, Math.min(48, measureVisualWidth(text) + 3));
      return `<c r="${ref}" t="s"${sAttr}><v>${internString(text)}</v></c>`;
    }).join("");

    return `<row r="${rIdx + 1}"${htAttr}>${cellsXml}</row>`;
  }).join("");

  // Optional sheetViews (frozen rows/cols).
  let sheetViewsXml = "";
  const freezeRow = sheet.freeze?.row ?? 0;
  const freezeCol = sheet.freeze?.col ?? 0;
  if (freezeRow > 0 || freezeCol > 0) {
    const topLeft = `${columnLetters(freezeCol)}${freezeRow + 1}`;
    const splits = [
      freezeCol > 0 ? `xSplit="${freezeCol}"` : "",
      freezeRow > 0 ? `ySplit="${freezeRow}"` : "",
      `topLeftCell="${topLeft}"`,
      `activePane="${freezeRow > 0 && freezeCol > 0 ? "bottomRight" : freezeRow > 0 ? "bottomLeft" : "topRight"}"`,
      'state="frozen"',
    ].filter(Boolean).join(" ");
    sheetViewsXml = `<sheetViews><sheetView workbookViewId="0"><pane ${splits}/></sheetView></sheetViews>`;
  }

  // Column widths (<cols>).
  let colsXml = "";
  if (sheet.columnWidths === "auto") {
    colsXml = `<cols>${colCharWidths.map((w, i) => `<col min="${i + 1}" max="${i + 1}" width="${Math.max(8, Math.min(50, Math.ceil(w)))}" customWidth="1"/>`).join("")}</cols>`;
  } else if (Array.isArray(sheet.columnWidths) && sheet.columnWidths.length > 0) {
    colsXml = `<cols>${sheet.columnWidths.map((w, i) => `<col min="${i + 1}" max="${i + 1}" width="${w}" customWidth="1"/>`).join("")}</cols>`;
  }

  // AutoFilter (<autoFilter>).
  let autoFilterXml = "";
  if (sheet.autoFilter === true && normalizedRows.length > 0) {
    autoFilterXml = `<autoFilter ref="A1:${columnLetters(maxCols - 1)}${normalizedRows.length}"/>`;
  } else if (typeof sheet.autoFilter === "string" && parseA1Range(sheet.autoFilter) !== null) {
    autoFilterXml = `<autoFilter ref="${escapeXml(sheet.autoFilter.trim().toUpperCase())}"/>`;
  }

  // Merge cells (<mergeCells>).
  const validMerges = (sheet.merges ?? []).filter((m) => parseA1Range(m) !== null);
  const mergeCellsXml = validMerges.length > 0
    ? `<mergeCells count="${validMerges.length}">${validMerges.map((m) => `<mergeCell ref="${escapeXml(m.trim().toUpperCase())}"/>`).join("")}</mergeCells>`
    : "";

  return `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main">${sheetViewsXml}${colsXml}<sheetData>${rowsXml}</sheetData>${autoFilterXml}${mergeCellsXml}</worksheet>`;
}

export async function buildXlsxBuffer(sheets: readonly XlsxSheetInput[]): Promise<Buffer> {
  const safeSheets = sheets.length > 0 ? sheets : [{ name: "Sheet1", rows: [] }];
  const registry = new XlsxStyleRegistry();
  const sharedStrings: string[] = [];
  const sharedIndex = new Map<string, number>();

  const internString = (text: string): number => {
    const existing = sharedIndex.get(text);
    if (existing !== undefined) return existing;
    const index = sharedStrings.length;
    sharedStrings.push(text);
    sharedIndex.set(text, index);
    return index;
  };

  const zip = new JSZip();
  const overrides: string[] = [
    '<Override PartName="/xl/workbook.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml"/>',
    '<Override PartName="/xl/styles.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.styles+xml"/>',
    '<Override PartName="/xl/sharedStrings.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sharedStrings+xml"/>',
  ];
  const sheetRefs: string[] = [];
  const relEntries: string[] = [
    '<Relationship Id="rIdStyles" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/styles" Target="styles.xml"/>',
    '<Relationship Id="rIdStrings" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/sharedStrings" Target="sharedStrings.xml"/>',
  ];

  safeSheets.forEach((sheet, idx) => {
    const sheetNum = idx + 1;
    const relId = `rIdSheet${sheetNum}`;
    const cleanName = sheet.name.replace(/[:\\/?*[\]]/gu, "_").slice(0, 31) || `Sheet${sheetNum}`;
    overrides.push(`<Override PartName="/xl/worksheets/sheet${sheetNum}.xml" ContentType="${WORKSHEET_CT}"/>`);
    sheetRefs.push(`<sheet name="${escapeXml(cleanName)}" sheetId="${sheetNum}" r:id="${relId}"/>`);
    relEntries.push(`<Relationship Id="${relId}" Type="${WORKSHEET_REL_TYPE}" Target="worksheets/sheet${sheetNum}.xml"/>`);
    zip.file(`xl/worksheets/sheet${sheetNum}.xml`, buildWorksheetXml(sheet, registry, internString));
  });

  zip.file(
    "[Content_Types].xml",
    `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/>${overrides.join("")}</Types>`,
  );
  zip.file(
    "_rels/.rels",
    '<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="xl/workbook.xml"/></Relationships>',
  );
  zip.file(
    "xl/workbook.xml",
    `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><workbook xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships"><sheets>${sheetRefs.join("")}</sheets><calcPr calcId="191029" fullCalcOnLoad="1"/></workbook>`,
  );
  zip.file(
    "xl/_rels/workbook.xml.rels",
    `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">${relEntries.join("")}</Relationships>`,
  );
  zip.file("xl/styles.xml", registry.toXml());
  zip.file(
    "xl/sharedStrings.xml",
    `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><sst xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" count="${sharedStrings.length}" uniqueCount="${sharedStrings.length}">${sharedStrings.map((text) => `<si><t xml:space="preserve">${escapeXml(text)}</t></si>`).join("")}</sst>`,
  );
  return zip.generateAsync({ compression: "DEFLATE", type: "nodebuffer" });
}

export async function mergeXlsxSheetsBuffer(
  existingBuffer: Buffer,
  incomingSheets: readonly XlsxSheetInput[],
): Promise<Buffer> {
  const existingSheets = await readXlsxWorkbook(existingBuffer, { maxCols: 200, maxRows: 5_000 });
  const existingNames = new Set(existingSheets.map((s) => s.name));
  const ops: XlsxEditOperation[] = [];
  for (const sheet of incomingSheets) {
    if (existingNames.has(sheet.name)) {
      ops.push({ sheetName: sheet.name, type: "delete_sheet" });
    }
    ops.push({ sheet, type: "add_sheet" });
  }
  return (await editXlsxBuffer(existingBuffer, ops)).buffer;
}

function upsertCellInSheetXml(
  sheetXml: string,
  rowIndex: number,
  colIndex: number,
  cellXml: string,
): string {
  const rowNum = rowIndex + 1;
  const colRef = `${columnLetters(colIndex)}${rowNum}`;
  const rowRegex = new RegExp(`<row\\b([^>]*?\\br=["']${rowNum}["'][^>]*?)(?:\\/>|>([\\s\\S]*?)<\\/row>)`, "u");
  const rowMatch = rowRegex.exec(sheetXml);

  if (rowMatch === null) {
    const newRow = `<row r="${rowNum}">${cellXml}</row>`;
    return sheetXml.includes("</sheetData>")
      ? sheetXml.replace("</sheetData>", `${newRow}</sheetData>`)
      : sheetXml.replace(/<sheetData\s*\/>/u, `<sheetData>${newRow}</sheetData>`);
  }

  const rowAttrs = rowMatch[1] ?? "";
  let rowInner = rowMatch[2] ?? "";
  const cellRegex = new RegExp(`<c\\b[^>]*?\\br=["']${colRef}["'][^>]*?(?:\\/>|>[\\s\\S]*?<\\/c>)`, "u");
  if (cellRegex.test(rowInner)) {
    rowInner = rowInner.replace(cellRegex, cellXml);
  } else {
    rowInner = `${rowInner}${cellXml}`;
  }
  return sheetXml.replace(rowRegex, `<row${rowAttrs}>${rowInner}</row>`);
}

function encodeCellXml(
  ref: string,
  cell: XlsxCellInput,
  styleIndex: number,
  internString: (text: string) => number,
): string {
  const norm = normalizeCellInput(cell);
  const sAttr = styleIndex > 0 ? ` s="${styleIndex}"` : "";
  if (norm.formula !== undefined) {
    const cleanF = norm.formula.startsWith("=") ? norm.formula.slice(1) : norm.formula;
    const vTag = typeof norm.value === "number" && Number.isFinite(norm.value) ? `<v>${norm.value}</v>` : "";
    return `<c r="${ref}"${sAttr}><f>${escapeXml(cleanF)}</f>${vTag}</c>`;
  }
  if (norm.value === null || norm.value === undefined) {
    return styleIndex > 0 ? `<c r="${ref}"${sAttr}/>` : "";
  }
  if (typeof norm.value === "number" && Number.isFinite(norm.value)) {
    return `<c r="${ref}"${sAttr}><v>${norm.value}</v></c>`;
  }
  if (typeof norm.value === "boolean") {
    return `<c r="${ref}" t="b"${sAttr}><v>${norm.value ? 1 : 0}</v></c>`;
  }
  return `<c r="${ref}" t="s"${sAttr}><v>${internString(String(norm.value))}</v></c>`;
}

export async function editXlsxBuffer(
  existingBuffer: Buffer,
  operations: readonly XlsxEditOperation[],
): Promise<{ appliedOperations: number; buffer: Buffer }> {
  const zip = await loadSafeOfficeZip(existingBuffer);
  const wbFile = zip.file("xl/workbook.xml");
  if (wbFile === null) throw new Error("无效的 XLSX 文件：缺少 xl/workbook.xml。");
  let workbookXml = await wbFile.async("string");
  let wbRelsXml = await (zip.file("xl/_rels/workbook.xml.rels")?.async("string")
    ?? Promise.resolve('<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"></Relationships>'));
  let contentTypesXml = await (zip.file("[Content_Types].xml")?.async("string") ?? Promise.resolve(""));
  const existingSsXml = await (zip.file("xl/sharedStrings.xml")?.async("string") ?? Promise.resolve(""));
  const sharedStrings = existingSsXml.length > 0 ? parseSharedStrings(existingSsXml) : [];
  const sharedIndex = new Map<string, number>(sharedStrings.map((s, i) => [s, i]));
  const stylesXml = await (zip.file("xl/styles.xml")?.async("string") ?? Promise.resolve(""));
  const registry = stylesXml.length > 0 ? XlsxStyleRegistry.fromXml(stylesXml) : new XlsxStyleRegistry();

  const internString = (text: string): number => {
    const idx = sharedIndex.get(text);
    if (idx !== undefined) return idx;
    const next = sharedStrings.length;
    sharedStrings.push(text);
    sharedIndex.set(text, next);
    return next;
  };

  const resolveSheetEntry = (sheetName: string): { path: string; relId: string; sheetId: string } | null => {
    const relTargets = new Map<string, string>();
    for (const m of wbRelsXml.matchAll(/<Relationship\b([^>]*?)\/?>/gu)) {
      const a = extractAttributeMap(m[1] ?? "");
      const id = a.get("Id");
      const target = a.get("Target");
      if (id && target) relTargets.set(id, resolveZipTargetPath("xl", target));
    }
    for (const m of workbookXml.matchAll(/<sheet\b([^>]*?)\/?>/gu)) {
      const a = extractAttributeMap(m[1] ?? "");
      if (a.get("name") === sheetName) {
        const relId = a.get("r:id") ?? "";
        const sheetId = a.get("sheetId") ?? "1";
        return { path: relTargets.get(relId) ?? "", relId, sheetId };
      }
    }
    return null;
  };

  let applied = 0;
  for (const op of operations) {
    if (op.type === "set_cells") {
      const target = resolveSheetEntry(op.sheetName);
      if (target === null) throw new Error(`找不到工作表「${op.sheetName}」。`);
      let xml = await (zip.file(target.path)?.async("string") ?? Promise.resolve(""));
      for (const cell of op.cells) {
        const parsedRef = parseA1Ref(cell.ref);
        if (parsedRef === null) continue;
        const cleanRef = cell.ref.trim().toUpperCase();
        let sId = cell.style === undefined ? 0 : registry.registerStyle(cell.style);
        if (cell.style === undefined) {
          const existingCell = new RegExp(`<c\\b([^>]*\\br=["']${cleanRef}["'][^>]*)`, "u").exec(xml);
          const existingS = existingCell?.[1] ? /\bs=["'](\d+)["']/u.exec(existingCell[1])?.[1] : undefined;
          if (existingS !== undefined) sId = Number.parseInt(existingS, 10);
        }
        const xmlStr = encodeCellXml(cleanRef, cell, sId, internString);
        xml = upsertCellInSheetXml(xml, parsedRef.row, parsedRef.col, xmlStr);
      }
      zip.file(target.path, xml);
      applied += 1;
    } else if (op.type === "set_range_style") {
      const target = resolveSheetEntry(op.sheetName);
      if (target === null) throw new Error(`找不到工作表「${op.sheetName}」。`);
      const range = parseA1Range(op.range);
      if (range === null) throw new Error(`无效的单元格范围：${op.range}`);
      let xml = await (zip.file(target.path)?.async("string") ?? Promise.resolve(""));
      const sId = registry.registerStyle(op.style);
      for (let r = range.startRow; r <= range.endRow; r += 1) {
        for (let c = range.startCol; c <= range.endCol; c += 1) {
          const ref = `${columnLetters(c)}${r + 1}`;
          const cellPattern = new RegExp(`<c\\b([^>]*?\\br=["']${ref}["'][^>]*?)(?:\\/>|>([\\s\\S]*?)<\\/c>)`, "u");
          const existing = cellPattern.exec(xml);
          if (existing === null) {
            xml = upsertCellInSheetXml(xml, r, c, `<c r="${ref}" s="${sId}"/>`);
          } else {
            const rawAttrs = (existing[1] ?? "").replace(/\s+s=["']\d+["']/u, "");
            const inner = existing[2];
            const replacement = inner === undefined ? `<c${rawAttrs} s="${sId}"/>` : `<c${rawAttrs} s="${sId}">${inner}</c>`;
            xml = xml.replace(cellPattern, replacement);
          }
        }
      }
      zip.file(target.path, xml);
      applied += 1;
    } else if (op.type === "append_rows") {
      const target = resolveSheetEntry(op.sheetName);
      if (target === null) throw new Error(`找不到工作表「${op.sheetName}」。`);
      let xml = await (zip.file(target.path)?.async("string") ?? Promise.resolve(""));
      let maxRow = 0;
      for (const rm of xml.matchAll(/<row\b([^>]*)/gu)) {
        const rNum = Number.parseInt(extractAttributeMap(rm[1] ?? "").get("r") ?? "0", 10);
        if (Number.isInteger(rNum)) maxRow = Math.max(maxRow, rNum);
      }
      op.rows.forEach((row, rOffset) => {
        const rowNum = maxRow + rOffset + 1;
        const cells = row.map((cell, cIdx) => {
          const norm = normalizeCellInput(cell);
          const sId = registry.registerStyle(norm.style);
          return encodeCellXml(`${columnLetters(cIdx)}${rowNum}`, cell, sId, internString);
        }).join("");
        const rowXml = `<row r="${rowNum}">${cells}</row>`;
        xml = xml.includes("</sheetData>")
          ? xml.replace("</sheetData>", `${rowXml}</sheetData>`)
          : xml.replace(/<sheetData\s*\/>/u, `<sheetData>${rowXml}</sheetData>`);
      });
      zip.file(target.path, xml);
      applied += 1;
    } else if (op.type === "add_sheet") {
      let maxNum = 0;
      for (const m of workbookXml.matchAll(/sheetId="(\d+)"/gu)) {
        maxNum = Math.max(maxNum, Number.parseInt(m[1] ?? "0", 10));
      }
      const nextNum = maxNum + 1;
      let fileNum = nextNum;
      while (zip.file(`xl/worksheets/sheet${fileNum}.xml`) !== null) fileNum += 1;
      const relId = nextRelationshipId(wbRelsXml);
      const sheetPath = `xl/worksheets/sheet${fileNum}.xml`;
      const cleanName = op.sheet.name.replace(/[:\\/?*[\]]/gu, "_").slice(0, 31) || `Sheet${nextNum}`;
      workbookXml = workbookXml.replace("</sheets>", `<sheet name="${escapeXml(cleanName)}" sheetId="${nextNum}" r:id="${relId}"/></sheets>`);
      wbRelsXml = appendRelationshipEntry(wbRelsXml, relId, WORKSHEET_REL_TYPE, `worksheets/sheet${fileNum}.xml`);
      contentTypesXml = ensureContentTypeOverride(contentTypesXml, `/${sheetPath}`, WORKSHEET_CT);
      zip.file(sheetPath, buildWorksheetXml(op.sheet, registry, internString));
      applied += 1;
    } else if (op.type === "delete_sheet") {
      const target = resolveSheetEntry(op.sheetName);
      if (target === null) throw new Error(`找不到工作表「${op.sheetName}」。`);
      workbookXml = workbookXml.replace(new RegExp(`<sheet\\b[^>]*r:id=["']${target.relId}["'][^>]*\\/?>`, "u"), "");
      wbRelsXml = wbRelsXml.replace(new RegExp(`<Relationship\\b[^>]*Id=["']${target.relId}["'][^>]*\\/?>`, "u"), "");
      zip.remove(target.path);
      applied += 1;
    } else if (op.type === "rename_sheet") {
      const cleanNew = op.newName.replace(/[:\\/?*[\]]/gu, "_").slice(0, 31);
      let renamed = false;
      workbookXml = workbookXml.replace(/<sheet\b([^>]*?)\/?>/gu, (full, rawAttrs: string) => {
        const a = extractAttributeMap(rawAttrs);
        if (!renamed && a.get("name") === op.oldName) {
          renamed = true;
          return full.replace(/name=["'][^"']*["']/u, `name="${escapeXml(cleanNew)}"`);
        }
        return full;
      });
      if (!renamed) throw new Error(`找不到工作表「${op.oldName}」。`);
      applied += 1;
    } else if (op.type === "merge_cells" || op.type === "unmerge_cells") {
      const target = resolveSheetEntry(op.sheetName);
      if (target === null) throw new Error(`找不到工作表「${op.sheetName}」。`);
      let xml = await (zip.file(target.path)?.async("string") ?? Promise.resolve(""));
      const existingRefs = [...xml.matchAll(/<mergeCell\b[^>]*ref=["']([^"']+)["'][^>]*\/?>/gu)]
        .map((m) => (m[1] ?? "").toUpperCase());
      const normRange = op.range.trim().toUpperCase();
      const nextRefs = op.type === "merge_cells"
        ? (existingRefs.includes(normRange) ? existingRefs : [...existingRefs, normRange])
        : existingRefs.filter((r) => r !== normRange);
      xml = xml.replace(/<mergeCells\b[^>]*>[\s\S]*?<\/mergeCells>/gu, "");
      if (nextRefs.length > 0) {
        const block = `<mergeCells count="${nextRefs.length}">${nextRefs.map((r) => `<mergeCell ref="${escapeXml(r)}"/>`).join("")}</mergeCells>`;
        xml = xml.replace("</worksheet>", `${block}</worksheet>`);
      }
      zip.file(target.path, xml);
      applied += 1;
    } else if (op.type === "set_column_widths") {
      const target = resolveSheetEntry(op.sheetName);
      if (target === null) throw new Error(`找不到工作表「${op.sheetName}」。`);
      let xml = await (zip.file(target.path)?.async("string") ?? Promise.resolve(""));
      const colTags = Object.entries(op.widths).flatMap(([colKey, w]) => {
        const idx = columnIndexFromRef(colKey);
        return idx === null ? [] : [`<col min="${idx + 1}" max="${idx + 1}" width="${w}" customWidth="1"/>`];
      });
      if (colTags.length > 0) {
        xml = xml.replace(/<cols\b[^>]*>[\s\S]*?<\/cols>/gu, "");
        xml = xml.replace("<sheetData", `<cols>${colTags.join("")}</cols><sheetData`);
        zip.file(target.path, xml);
        applied += 1;
      }
    } else if (op.type === "replace_text") {
      let replacedAny = false;
      for (let i = 0; i < sharedStrings.length; i += 1) {
        const cur = sharedStrings[i] ?? "";
        if (cur.includes(op.search)) {
          sharedStrings[i] = cur.split(op.search).join(op.replaceWith);
          replacedAny = true;
        }
      }
      if (replacedAny) applied += 1;
    }
  }

  zip.file("xl/workbook.xml", workbookXml);
  zip.file("xl/_rels/workbook.xml.rels", wbRelsXml);
  if (contentTypesXml.length > 0) zip.file("[Content_Types].xml", contentTypesXml);
  zip.file("xl/styles.xml", registry.toXml());
  if (!wbRelsXml.includes("sharedStrings.xml")) {
    wbRelsXml = appendRelationshipEntry(
      wbRelsXml,
      nextRelationshipId(wbRelsXml),
      "http://schemas.openxmlformats.org/officeDocument/2006/relationships/sharedStrings",
      "sharedStrings.xml",
    );
    zip.file("xl/_rels/workbook.xml.rels", wbRelsXml);
  }
  zip.file(
    "xl/sharedStrings.xml",
    `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><sst xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" count="${sharedStrings.length}" uniqueCount="${sharedStrings.length}">${sharedStrings.map((t) => `<si><t xml:space="preserve">${escapeXml(t)}</t></si>`).join("")}</sst>`,
  );
  return { appliedOperations: applied, buffer: await zip.generateAsync({ compression: "DEFLATE", type: "nodebuffer" }) };
}
