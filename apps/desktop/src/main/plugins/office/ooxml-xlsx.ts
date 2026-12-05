import JSZip from "jszip";
import type { OfficeXlsxCell, OfficeXlsxSheetPreview } from "@agent/protocol";
import { escapeXml, extractAttributeMap, loadSafeOfficeZip, stripXmlTags } from "./office-xml.js";

export type XlsxPrimitive = string | number | boolean | null;

export type XlsxSheetInput = {
  name: string;
  rows: readonly (readonly XlsxPrimitive[])[];
};

const MAX_DEFAULT_ROWS = 200;
const MAX_DEFAULT_COLS = 30;

function columnIndexFromRef(cellRef: string): number | null {
  const letters = /^[A-Z]+/iu.exec(cellRef)?.[0]?.toUpperCase();
  if (letters === undefined) return null;
  let col = 0;
  for (let i = 0; i < letters.length; i += 1) {
    col = col * 26 + (letters.charCodeAt(i) - 64);
  }
  return col - 1;
}

export function columnLetters(index: number): string {
  let current = index + 1;
  let result = "";
  while (current > 0) {
    const remainder = (current - 1) % 26;
    result = String.fromCharCode(65 + remainder) + result;
    current = Math.floor((current - 1) / 26);
  }
  return result;
}

function parseSharedStrings(xml: string): string[] {
  const strings: string[] = [];
  for (const siMatch of xml.matchAll(/<si\b[^>]*>([\s\S]*?)<\/si>/gu)) {
    const inner = siMatch[1] ?? "";
    const texts = [...inner.matchAll(/<t(?:\s[^>]*)?>([\s\S]*?)<\/t>/gu)]
      .map((tMatch) => stripXmlTags(tMatch[1] ?? ""));
    strings.push(texts.join(""));
  }
  return strings;
}

function parseCell(rawCellXml: string, attrs: Map<string, string>, sharedStrings: readonly string[]): OfficeXlsxCell {
  const formula = /<f(?:\s[^>]*)?>([\s\S]*?)<\/f>/u.exec(rawCellXml)?.[1];
  const rawValue = /<v(?:\s[^>]*)?>([\s\S]*?)<\/v>/u.exec(rawCellXml)?.[1];
  const inlineText = [...rawCellXml.matchAll(/<t(?:\s[^>]*)?>([\s\S]*?)<\/t>/gu)]
    .map((m) => stripXmlTags(m[1] ?? ""))
    .join("");
  const typeAttr = attrs.get("t");

  if (formula !== undefined) {
    const cleanFormula = `=${stripXmlTags(formula)}`;
    return {
      formula: cleanFormula,
      type: "formula",
      value: rawValue !== undefined ? stripXmlTags(rawValue) : cleanFormula,
    };
  }
  if (typeAttr === "s" && rawValue !== undefined) {
    const index = Number.parseInt(rawValue, 10);
    return { type: "string", value: sharedStrings[index] ?? "" };
  }
  if (typeAttr === "inlineStr") {
    return { type: "string", value: inlineText };
  }
  if (typeAttr === "str" && rawValue !== undefined) {
    return { type: "string", value: stripXmlTags(rawValue) };
  }
  if (typeAttr === "b" && rawValue !== undefined) {
    return { type: "boolean", value: rawValue.trim() === "1" ? "TRUE" : "FALSE" };
  }
  if (rawValue !== undefined) {
    return { type: "number", value: stripXmlTags(rawValue) };
  }
  return { type: "empty", value: "" };
}

function parseSheetXml(
  name: string,
  xml: string,
  sharedStrings: readonly string[],
  limits: { maxCols: number; maxRows: number },
): OfficeXlsxSheetPreview {
  const rowEntries: Array<{ colCells: Map<number, OfficeXlsxCell> }> = [];
  let maxObservedCol = 0;

  for (const rowMatch of xml.matchAll(/<row\b[^>]*>([\s\S]*?)<\/row>/gu)) {
    const rowInner = rowMatch[1] ?? "";
    const colCells = new Map<number, OfficeXlsxCell>();
    let fallbackCol = 0;
    const cellPattern = /<c\b([^>]*?)(?:\/>|>([\s\S]*?)<\/c>)/gu;
    for (const cMatch of rowInner.matchAll(cellPattern)) {
      const attrs = extractAttributeMap(cMatch[1] ?? "");
      const refCol = attrs.has("r") ? columnIndexFromRef(attrs.get("r") ?? "") : null;
      const col = refCol ?? fallbackCol;
      fallbackCol = col + 1;
      maxObservedCol = Math.max(maxObservedCol, col + 1);
      if (col < limits.maxCols) {
        colCells.set(col, parseCell(cMatch[2] ?? "", attrs, sharedStrings));
      }
    }
    rowEntries.push({ colCells });
  }

  const totalRows = rowEntries.length;
  const totalCols = maxObservedCol;
  const truncated = totalRows > limits.maxRows || totalCols > limits.maxCols;
  const visibleCols = Math.min(totalCols, limits.maxCols);
  const visibleRows = rowEntries.slice(0, limits.maxRows).map((row) =>
    Array.from({ length: visibleCols }, (_, colIndex) =>
      row.colCells.get(colIndex) ?? { type: "empty" as const, value: "" }),
  );

  return {
    colCount: totalCols,
    name,
    rowCount: totalRows,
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
  if (workbookEntry === null) {
    throw new Error("无效的 XLSX 文件：缺少 xl/workbook.xml。");
  }
  const workbookXml = await workbookEntry.async("string");
  const relsXml = await (zip.file("xl/_rels/workbook.xml.rels")?.async("string") ?? Promise.resolve(""));
  const sharedStringsXml = await (zip.file("xl/sharedStrings.xml")?.async("string") ?? Promise.resolve(""));
  const sharedStrings = sharedStringsXml.length > 0 ? parseSharedStrings(sharedStringsXml) : [];

  const relTargets = new Map<string, string>();
  for (const relMatch of relsXml.matchAll(/<Relationship\b([^>]*?)\/?>/gu)) {
    const attrs = extractAttributeMap(relMatch[1] ?? "");
    const id = attrs.get("Id");
    const target = attrs.get("Target");
    if (id !== undefined && target !== undefined) {
      relTargets.set(id, target.startsWith("/") ? target.slice(1) : `xl/${target.replace(/^\/+/u, "")}`);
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
    sheets.push(parseSheetXml(name, sheetXml, sharedStrings, { maxCols, maxRows }));
  }
  return sheets;
}

function previewToSheetInput(sheet: OfficeXlsxSheetPreview): XlsxSheetInput {
  return {
    name: sheet.name,
    rows: sheet.rows.map((row) =>
      row.map((cell) => {
        if (cell.type === "formula" && cell.formula !== undefined) return cell.formula;
        if (cell.type === "boolean") return cell.value === "TRUE";
        if (cell.type === "number") {
          const parsed = Number(cell.value);
          return Number.isFinite(parsed) ? parsed : cell.value;
        }
        if (cell.type === "empty") return null;
        return cell.value;
      })),
  };
}

export async function mergeXlsxSheets(
  existingBuffer: Buffer,
  incomingSheets: readonly XlsxSheetInput[],
): Promise<XlsxSheetInput[]> {
  const existing = await readXlsxWorkbook(existingBuffer, { maxCols: 200, maxRows: 5_000 });
  const merged = new Map<string, XlsxSheetInput>();
  for (const sheet of existing) merged.set(sheet.name, previewToSheetInput(sheet));
  for (const incoming of incomingSheets) merged.set(incoming.name, incoming);
  return [...merged.values()];
}

const XLSX_STYLES_XML = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<styleSheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main">
  <fonts count="2">
    <font><sz val="11"/><name val="Calibri"/></font>
    <font><b/><sz val="11"/><name val="Calibri"/></font>
  </fonts>
  <fills count="2"><fill><patternFill patternType="none"/></fill><fill><patternFill patternType="gray125"/></fill></fills>
  <borders count="1"><border/></borders>
  <cellStyleXfs count="1"><xf numFmtId="0" fontId="0" fillId="0" borderId="0"/></cellStyleXfs>
  <cellXfs count="2">
    <xf numFmtId="0" fontId="0" fillId="0" borderId="0" xfId="0"/>
    <xf numFmtId="0" fontId="1" fillId="0" borderId="0" xfId="0" applyFont="1"/>
  </cellXfs>
</styleSheet>`;

export async function buildXlsxBuffer(sheets: readonly XlsxSheetInput[]): Promise<Buffer> {
  const safeSheets = sheets.length > 0 ? sheets : [{ name: "Sheet1", rows: [] }];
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
    overrides.push(`<Override PartName="/xl/worksheets/sheet${sheetNum}.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml"/>`);
    sheetRefs.push(`<sheet name="${escapeXml(cleanName)}" sheetId="${sheetNum}" r:id="${relId}"/>`);
    relEntries.push(`<Relationship Id="${relId}" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/worksheet" Target="worksheets/sheet${sheetNum}.xml"/>`);

    const rowsXml = sheet.rows.map((row, rIdx) => {
      const styleAttr = rIdx === 0 ? ' s="1"' : "";
      const cellsXml = row.map((value, cIdx) => {
        if (value === null || value === undefined) return "";
        const ref = `${columnLetters(cIdx)}${rIdx + 1}`;
        if (typeof value === "number" && Number.isFinite(value)) {
          return `<c r="${ref}"${styleAttr}><v>${value}</v></c>`;
        }
        if (typeof value === "boolean") {
          return `<c r="${ref}" t="b"${styleAttr}><v>${value ? 1 : 0}</v></c>`;
        }
        const text = String(value);
        if (text.startsWith("=") && text.length > 1) {
          return `<c r="${ref}"${styleAttr}><f>${escapeXml(text.slice(1))}</f></c>`;
        }
        return `<c r="${ref}" t="s"${styleAttr}><v>${internString(text)}</v></c>`;
      }).join("");
      return `<row r="${rIdx + 1}">${cellsXml}</row>`;
    }).join("");

    zip.file(
      `xl/worksheets/sheet${sheetNum}.xml`,
      `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main"><sheetData>${rowsXml}</sheetData></worksheet>`,
    );
  });

  const sharedStringsXml = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><sst xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" count="${sharedStrings.length}" uniqueCount="${sharedStrings.length}">${sharedStrings.map((text) => `<si><t xml:space="preserve">${escapeXml(text)}</t></si>`).join("")}</sst>`;
  const workbookXml = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><workbook xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships"><sheets>${sheetRefs.join("")}</sheets></workbook>`;
  const workbookRelsXml = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">${relEntries.join("")}</Relationships>`;
  const contentTypesXml = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/>${overrides.join("")}</Types>`;
  const rootRelsXml = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="xl/workbook.xml"/></Relationships>`;

  zip.file("[Content_Types].xml", contentTypesXml);
  zip.file("_rels/.rels", rootRelsXml);
  zip.file("xl/workbook.xml", workbookXml);
  zip.file("xl/_rels/workbook.xml.rels", workbookRelsXml);
  zip.file("xl/styles.xml", XLSX_STYLES_XML);
  zip.file("xl/sharedStrings.xml", sharedStringsXml);
  return zip.generateAsync({ compression: "DEFLATE", type: "nodebuffer" });
}
