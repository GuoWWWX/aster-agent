import {
  columnLetters,
  type OfficeXlsxCellStyle,
  type OfficeXlsxMergeRange,
} from "@agent/protocol";
import type { XlsxCellStyleInput } from "./office-types.js";
import { escapeXml, extractAttributeMap, normalizeHexColor } from "./office-xml.js";

const BUILTIN_NUM_FMTS: Readonly<Record<number, string>> = {
  1: "0",
  2: "0.00",
  3: "#,##0",
  4: "#,##0.00",
  9: "0%",
  10: "0.00%",
  14: "yyyy-mm-dd",
  22: "yyyy-mm-dd hh:mm",
};

const NUM_FMT_ALIASES: Readonly<Record<string, string>> = {
  currency: "¥#,##0.00",
  date: "yyyy-mm-dd",
  decimal: "#,##0.00",
  integer: "#,##0",
  percent: "0.0%",
  usd: "$#,##0.00",
};

export function columnIndexFromRef(cellRef: string): number | null {
  const letters = /^[A-Z]+/iu.exec(cellRef.trim())?.[0]?.toUpperCase();
  if (letters === undefined) return null;
  let col = 0;
  for (let i = 0; i < letters.length; i += 1) {
    col = col * 26 + (letters.charCodeAt(i) - 64);
  }
  return col - 1;
}

export function parseA1Ref(ref: string): { col: number; row: number } | null {
  const m = /^\$?([A-Z]+)\$?(\d+)$/iu.exec(ref.trim());
  if (m === null) return null;
  const col = columnIndexFromRef(m[1] ?? "");
  const rowNum = Number.parseInt(m[2] ?? "", 10);
  if (col === null || !Number.isInteger(rowNum) || rowNum < 1) return null;
  return { col, row: rowNum - 1 };
}

export function parseA1Range(range: string): OfficeXlsxMergeRange | null {
  const parts = range.trim().split(":");
  if (parts.length === 1) {
    const single = parseA1Ref(parts[0] ?? "");
    return single === null
      ? null
      : { endCol: single.col, endRow: single.row, startCol: single.col, startRow: single.row };
  }
  if (parts.length !== 2) return null;
  const start = parseA1Ref(parts[0] ?? "");
  const end = parseA1Ref(parts[1] ?? "");
  if (start === null || end === null) return null;
  return {
    endCol: Math.max(start.col, end.col),
    endRow: Math.max(start.row, end.row),
    startCol: Math.min(start.col, end.col),
    startRow: Math.min(start.row, end.row),
  };
}

export function resolveNumFmtCode(raw: string | undefined): string | undefined {
  if (raw === undefined) return undefined;
  const trimmed = raw.trim();
  if (trimmed.length === 0) return undefined;
  return NUM_FMT_ALIASES[trimmed.toLowerCase()] ?? trimmed;
}

export function formatXlsxNumber(numVal: number, numFmt: string | undefined): string {
  if (!Number.isFinite(numVal)) return String(numVal);
  if (numFmt === undefined || numFmt.length === 0 || numFmt === "General") {
    return String(numVal);
  }
  if (numFmt.includes("%")) {
    const decMatch = /\.([0#]+)/u.exec(numFmt);
    const decimals = decMatch ? (decMatch[1]?.length ?? 0) : 0;
    return `${(numVal * 100).toFixed(decimals)}%`;
  }
  const currencyMatch = /[¥$€£]/u.exec(numFmt);
  const decMatch = /\.([0#]+)/u.exec(numFmt);
  const decimals = decMatch ? (decMatch[1]?.length ?? 0) : undefined;
  if (currencyMatch !== null || numFmt.includes(",")) {
    const formatted = numVal.toLocaleString("en-US", {
      maximumFractionDigits: decimals ?? 2,
      minimumFractionDigits: decimals ?? 0,
    });
    return currencyMatch !== null ? `${currencyMatch[0]}${formatted}` : formatted;
  }
  if (decimals !== undefined) {
    return numVal.toFixed(decimals);
  }
  return String(numVal);
}

export function evaluateSimpleFormula(
  formula: string,
  numericGrid: ReadonlyMap<string, number>,
): number | null {
  const expr = formula.trim().replace(/^=/u, "").trim();
  const fnMatch = /^(SUM|AVERAGE|AVG|MIN|MAX|COUNT)\(([A-Z]+\d+):([A-Z]+\d+)\)$/iu.exec(expr);
  if (fnMatch !== null) {
    const fn = (fnMatch[1] ?? "").toUpperCase();
    const range = parseA1Range(`${fnMatch[2]}:${fnMatch[3]}`);
    if (range === null) return null;
    const values: number[] = [];
    for (let r = range.startRow; r <= range.endRow; r += 1) {
      for (let c = range.startCol; c <= range.endCol; c += 1) {
        const val = numericGrid.get(`${columnLetters(c)}${r + 1}`);
        if (val !== undefined && Number.isFinite(val)) values.push(val);
      }
    }
    if (fn === "COUNT") return values.length;
    if (values.length === 0) return 0;
    if (fn === "SUM") return values.reduce((a, b) => a + b, 0);
    if (fn === "AVERAGE" || fn === "AVG") return values.reduce((a, b) => a + b, 0) / values.length;
    if (fn === "MIN") return Math.min(...values);
    if (fn === "MAX") return Math.max(...values);
  }
  const binMatch = /^(\$?[A-Z]+\$?\d+|-?\d+(?:\.\d+)?)\s*([+\-*/])\s*(\$?[A-Z]+\$?\d+|-?\d+(?:\.\d+)?)$/iu.exec(expr);
  if (binMatch !== null) {
    const resolveOperand = (tok: string): number | null => {
      const cleaned = tok.replaceAll("$", "").toUpperCase();
      if (/^[A-Z]+\d+$/u.test(cleaned)) return numericGrid.get(cleaned) ?? 0;
      const num = Number(cleaned);
      return Number.isFinite(num) ? num : null;
    };
    const left = resolveOperand(binMatch[1] ?? "");
    const right = resolveOperand(binMatch[3] ?? "");
    if (left === null || right === null) return null;
    switch (binMatch[2]) {
      case "+": return left + right;
      case "-": return left - right;
      case "*": return left * right;
      case "/": return right === 0 ? null : left / right;
    }
  }
  return null;
}

export class XlsxStyleRegistry {
  private readonly fonts: string[] = ['<font><sz val="11"/><name val="Microsoft YaHei"/></font>'];
  private readonly fontIndex = new Map<string, number>([[this.fonts[0]!, 0]]);

  // Fills 0 and 1 are reserved by OOXML spec (none and gray125).
  private readonly fills: string[] = [
    '<fill><patternFill patternType="none"/></fill>',
    '<fill><patternFill patternType="gray125"/></fill>',
  ];
  private readonly fillIndex = new Map<string, number>([
    [this.fills[0]!, 0],
    [this.fills[1]!, 1],
  ]);

  private readonly borders: string[] = ["<border/>"];
  private readonly borderIndex = new Map<string, number>([[this.borders[0]!, 0]]);

  private readonly numFmts: { code: string; id: number }[] = [];
  private readonly numFmtIndex = new Map<string, number>();
  private nextNumFmtId = 164;

  private readonly cellXfs: string[] = ['<xf numFmtId="0" fontId="0" fillId="0" borderId="0" xfId="0"/>'];
  private readonly xfIndex = new Map<string, number>([[this.cellXfs[0]!, 0]]);

  public constructor(seed?: {
    borders?: string[];
    cellXfs?: string[];
    fills?: string[];
    fonts?: string[];
    numFmts?: { code: string; id: number }[];
  }) {
    if (seed?.fonts && seed.fonts.length > 0) {
      this.fonts.splice(0, this.fonts.length, ...seed.fonts);
      this.fontIndex.clear();
      this.fonts.forEach((f, i) => this.fontIndex.set(f, i));
    }
    if (seed?.fills && seed.fills.length >= 2) {
      this.fills.splice(0, this.fills.length, ...seed.fills);
      this.fillIndex.clear();
      this.fills.forEach((f, i) => this.fillIndex.set(f, i));
    }
    if (seed?.borders && seed.borders.length > 0) {
      this.borders.splice(0, this.borders.length, ...seed.borders);
      this.borderIndex.clear();
      this.borders.forEach((b, i) => this.borderIndex.set(b, i));
    }
    if (seed?.numFmts) {
      for (const nf of seed.numFmts) {
        this.numFmts.push(nf);
        this.numFmtIndex.set(nf.code, nf.id);
        this.nextNumFmtId = Math.max(this.nextNumFmtId, nf.id + 1);
      }
    }
    if (seed?.cellXfs && seed.cellXfs.length > 0) {
      this.cellXfs.splice(0, this.cellXfs.length, ...seed.cellXfs);
      this.xfIndex.clear();
      this.cellXfs.forEach((x, i) => this.xfIndex.set(x, i));
    }
  }

  public static fromXml(stylesXml: string): XlsxStyleRegistry {
    const fonts = [...stylesXml.matchAll(/<font\b[\s\S]*?<\/font>/gu)].map((m) => m[0]);
    const fills = [...stylesXml.matchAll(/<fill\b[\s\S]*?<\/fill>/gu)].map((m) => m[0]);
    const borders = [...stylesXml.matchAll(/<border\b[^>]*?(?:\/>|>[\s\S]*?<\/border>)/gu)].map((m) => m[0]);
    const cellXfsBlock = /<cellXfs\b[^>]*>([\s\S]*?)<\/cellXfs>/u.exec(stylesXml)?.[1] ?? "";
    const cellXfs = [...cellXfsBlock.matchAll(/<xf\b[^>]*?(?:\/>|>[\s\S]*?<\/xf>)/gu)].map((m) => m[0]);
    const numFmts: { code: string; id: number }[] = [];
    for (const m of stylesXml.matchAll(/<numFmt\b([^>]*)\/>/gu)) {
      const attrs = extractAttributeMap(m[1] ?? "");
      const id = Number.parseInt(attrs.get("numFmtId") ?? "", 10);
      const code = attrs.get("formatCode");
      if (Number.isInteger(id) && code !== undefined) numFmts.push({ code, id });
    }
    return new XlsxStyleRegistry({ borders, cellXfs, fills, fonts, numFmts });
  }

  public registerStyle(style: XlsxCellStyleInput | undefined): number {
    if (style === undefined) return 0;
    const fontXml = this.buildFontXml(style);
    const fillXml = this.buildFillXml(style);
    const borderXml = this.buildBorderXml(style);
    const numFmtId = this.internNumFmt(style.numFmt);

    const fontId = this.intern(fontXml, this.fonts, this.fontIndex);
    const fillId = this.intern(fillXml, this.fills, this.fillIndex);
    const borderId = this.intern(borderXml, this.borders, this.borderIndex);

    const alignParts: string[] = [];
    if (style.align !== undefined) alignParts.push(`horizontal="${style.align}"`);
    if (style.verticalAlign !== undefined) {
      alignParts.push(`vertical="${style.verticalAlign === "middle" ? "center" : style.verticalAlign}"`);
    }
    if (style.wrapText === true) alignParts.push('wrapText="1"');

    const attrs = [
      `numFmtId="${numFmtId}"`,
      `fontId="${fontId}"`,
      `fillId="${fillId}"`,
      `borderId="${borderId}"`,
      'xfId="0"',
      numFmtId > 0 ? 'applyNumberFormat="1"' : "",
      fontId > 0 ? 'applyFont="1"' : "",
      fillId > 0 ? 'applyFill="1"' : "",
      borderId > 0 ? 'applyBorder="1"' : "",
      alignParts.length > 0 ? 'applyAlignment="1"' : "",
    ].filter(Boolean).join(" ");

    const xfXml = alignParts.length > 0
      ? `<xf ${attrs}><alignment ${alignParts.join(" ")}/></xf>`
      : `<xf ${attrs}/>`;
    return this.intern(xfXml, this.cellXfs, this.xfIndex);
  }

  public toXml(): string {
    const numFmtsXml = this.numFmts.length === 0
      ? ""
      : `<numFmts count="${this.numFmts.length}">${this.numFmts.map((n) => `<numFmt numFmtId="${n.id}" formatCode="${escapeXml(n.code)}"/>`).join("")}</numFmts>`;
    return `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<styleSheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main">
  ${numFmtsXml}
  <fonts count="${this.fonts.length}">${this.fonts.join("")}</fonts>
  <fills count="${this.fills.length}">${this.fills.join("")}</fills>
  <borders count="${this.borders.length}">${this.borders.join("")}</borders>
  <cellStyleXfs count="1"><xf numFmtId="0" fontId="0" fillId="0" borderId="0"/></cellStyleXfs>
  <cellXfs count="${this.cellXfs.length}">${this.cellXfs.join("")}</cellXfs>
</styleSheet>`;
  }

  private intern(value: string, list: string[], index: Map<string, number>): number {
    const existing = index.get(value);
    if (existing !== undefined) return existing;
    const next = list.length;
    list.push(value);
    index.set(value, next);
    return next;
  }

  private internNumFmt(rawFmt: string | undefined): number {
    const code = resolveNumFmtCode(rawFmt);
    if (code === undefined) return 0;
    const existing = this.numFmtIndex.get(code);
    if (existing !== undefined) return existing;
    const id = this.nextNumFmtId;
    this.nextNumFmtId += 1;
    this.numFmts.push({ code, id });
    this.numFmtIndex.set(code, id);
    return id;
  }

  private buildFontXml(style: XlsxCellStyleInput): string {
    const parts: string[] = [];
    if (style.bold === true) parts.push("<b/>");
    if (style.italic === true) parts.push("<i/>");
    if (style.underline === true) parts.push("<u/>");
    if (style.strike === true) parts.push("<strike/>");
    parts.push(`<sz val="${style.fontSize ?? 11}"/>`);
    const rgb = normalizeHexColor(style.color);
    if (rgb !== null) parts.push(`<color rgb="FF${rgb}"/>`);
    parts.push('<name val="Microsoft YaHei"/>');
    return `<font>${parts.join("")}</font>`;
  }

  private buildFillXml(style: XlsxCellStyleInput): string {
    const bg = normalizeHexColor(style.backgroundColor);
    if (bg === null) return this.fills[0]!;
    return `<fill><patternFill patternType="solid"><fgColor rgb="FF${bg}"/><bgColor indexed="64"/></patternFill></fill>`;
  }

  private buildBorderXml(style: XlsxCellStyleInput): string {
    const kind = style.borders ?? "none";
    if (kind === "none") return this.borders[0]!;
    const color = normalizeHexColor(style.borderColor) ?? "CBD5E1";
    const cXml = `<color rgb="FF${color}"/>`;
    if (kind === "bottom-double") {
      return `<border><left/><right/><top style="thin">${cXml}</top><bottom style="double">${cXml}</bottom></border>`;
    }
    const w = kind === "medium" ? "medium" : "thin";
    return `<border><left style="${w}">${cXml}</left><right style="${w}">${cXml}</right><top style="${w}">${cXml}</top><bottom style="${w}">${cXml}</bottom></border>`;
  }
}

export function parseXlsxStyles(stylesXml: string): OfficeXlsxCellStyle[] {
  if (stylesXml.trim().length === 0) return [];
  const numFmts = new Map<number, string>(Object.entries(BUILTIN_NUM_FMTS).map(([k, v]) => [Number(k), v]));
  for (const m of stylesXml.matchAll(/<numFmt\b([^>]*)\/>/gu)) {
    const attrs = extractAttributeMap(m[1] ?? "");
    const id = Number.parseInt(attrs.get("numFmtId") ?? "", 10);
    const code = attrs.get("formatCode");
    if (Number.isInteger(id) && code !== undefined) numFmts.set(id, code);
  }

  const fonts = [...stylesXml.matchAll(/<font\b[^>]*>([\s\S]*?)<\/font>/gu)].map((m) => {
    const xml = m[1] ?? "";
    const rgb = /<color\b[^>]*rgb="([0-9A-F]{6,8})"/iu.exec(xml)?.[1];
    const sz = Number.parseFloat(/<sz\b[^>]*val="([\d.]+)"/iu.exec(xml)?.[1] ?? "");
    return {
      bold: /<b(?:\s+val="(?:1|true)"|\s*\/?>)/iu.test(xml) && !/<b\s+val="0"/iu.test(xml),
      color: rgb ? `#${normalizeHexColor(rgb) ?? "000000"}` : undefined,
      fontSize: Number.isFinite(sz) ? sz : undefined,
      italic: /<i(?:\s+val="(?:1|true)"|\s*\/?>)/iu.test(xml) && !/<i\s+val="0"/iu.test(xml),
      strike: /<strike\b/iu.test(xml),
      underline: /<u\b/iu.test(xml) && !/<u\s+val="none"/iu.test(xml),
    };
  });

  const fills = [...stylesXml.matchAll(/<fill\b[^>]*>([\s\S]*?)<\/fill>/gu)].map((m) => {
    const xml = m[1] ?? "";
    if (!/patternType="solid"/iu.test(xml)) return undefined;
    const rgb = /<fgColor\b[^>]*rgb="([0-9A-F]{6,8})"/iu.exec(xml)?.[1];
    return rgb ? `#${normalizeHexColor(rgb) ?? "FFFFFF"}` : undefined;
  });

  const extractSide = (borderXml: string, side: string): string | undefined => {
    const m = new RegExp(`<${side}\\b([^>]*?)(?:\\/>|>([\\s\\S]*?)<\\/${side}>)`, "iu").exec(borderXml);
    if (!m) return undefined;
    const style = extractAttributeMap(m[1] ?? "").get("style");
    if (!style || style === "none") return undefined;
    const colorRgb = /rgb="([0-9A-F]{6,8})"/iu.exec(m[2] ?? "")?.[1];
    const hex = colorRgb ? `#${normalizeHexColor(colorRgb) ?? "CBD5E1"}` : "#cbd5e1";
    if (style === "double") return `3px double ${hex}`;
    if (style === "medium" || style === "thick") return `2px solid ${hex}`;
    return `1px solid ${hex}`;
  };

  const borders = [...stylesXml.matchAll(/<border\b[^>]*?(?:\/>|>([\s\S]*?)<\/border>)/gu)].map((m) => {
    const inner = m[1] ?? "";
    if (inner.length === 0) return {};
    return {
      borderBottom: extractSide(inner, "bottom"),
      borderLeft: extractSide(inner, "left"),
      borderRight: extractSide(inner, "right"),
      borderTop: extractSide(inner, "top"),
    };
  });

  const cellXfsBlock = /<cellXfs\b[^>]*>([\s\S]*?)<\/cellXfs>/u.exec(stylesXml)?.[1] ?? "";
  const results: OfficeXlsxCellStyle[] = [];
  for (const m of cellXfsBlock.matchAll(/<xf\b([^>]*?)(?:\/>|>([\s\S]*?)<\/xf>)/gu)) {
    const attrs = extractAttributeMap(m[1] ?? "");
    const inner = m[2] ?? "";
    const font = fonts[Number.parseInt(attrs.get("fontId") ?? "0", 10)];
    const bg = fills[Number.parseInt(attrs.get("fillId") ?? "0", 10)];
    const border = borders[Number.parseInt(attrs.get("borderId") ?? "0", 10)];
    const numFmtId = Number.parseInt(attrs.get("numFmtId") ?? "0", 10);
    const alignXml = /<alignment\b([^>]*?)\/?>/iu.exec(inner)?.[1] ?? "";
    const alignAttrs = extractAttributeMap(alignXml);
    const hAlign = alignAttrs.get("horizontal");
    const vAlign = alignAttrs.get("vertical");

    const style: OfficeXlsxCellStyle = {
      ...(hAlign === "left" || hAlign === "center" || hAlign === "right" ? { align: hAlign } : {}),
      ...(bg ? { backgroundColor: bg } : {}),
      ...(font?.bold ? { bold: true } : {}),
      ...(border?.borderBottom ? { borderBottom: border.borderBottom } : {}),
      ...(border?.borderLeft ? { borderLeft: border.borderLeft } : {}),
      ...(border?.borderRight ? { borderRight: border.borderRight } : {}),
      ...(border?.borderTop ? { borderTop: border.borderTop } : {}),
      ...(font?.color ? { color: font.color } : {}),
      ...(font?.fontSize && Math.abs(font.fontSize - 11) >= 0.5 ? { fontSize: font.fontSize } : {}),
      ...(font?.italic ? { italic: true } : {}),
      ...(numFmtId > 0 && numFmts.has(numFmtId) ? { numFmt: numFmts.get(numFmtId) } : {}),
      ...(font?.strike ? { strike: true } : {}),
      ...(font?.underline ? { underline: true } : {}),
      ...(vAlign === "top" || vAlign === "bottom" ? { verticalAlign: vAlign } : vAlign === "center" ? { verticalAlign: "middle" } : {}),
      ...(alignAttrs.get("wrapText") === "1" ? { wrapText: true } : {}),
    };
    results.push(style);
  }
  return results;
}
