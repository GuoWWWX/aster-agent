import JSZip from "jszip";
import type {
  DocxBlockInput,
  DocxPageSetupInput,
  DocxParagraphStyleInput,
  DocxRunInput,
  DocxTableCellInput,
} from "./office-types.js";
import {
  appendRelationshipEntry,
  ensureContentTypeExtension,
  ensureContentTypeOverride,
  escapeXml,
  imageMimeTypeForExt,
  nextRelationshipId,
  normalizeHexColor,
  readImageDimensions,
  type OfficeImageResolver,
} from "./office-xml.js";

const R_REL_HYPERLINK = "http://schemas.openxmlformats.org/officeDocument/2006/relationships/hyperlink";
const R_REL_IMAGE = "http://schemas.openxmlformats.org/officeDocument/2006/relationships/image";

export type DocxRenderContext = {
  contentTypesXml: string;
  docRelsXml: string;
  hasNumbering: boolean;
  maxWidthPx: number;
  nextDocPrId: number;
  nextImageNum: number;
  resolveImage?: OfficeImageResolver | undefined;
  zip: JSZip;
};

function mapAlign(align: "left" | "center" | "right" | "justify" | undefined): string | null {
  if (align === undefined) return null;
  return align === "justify" ? "both" : align;
}

function buildRunPropsXml(run: Omit<DocxRunInput, "text" | "href">): string {
  const parts: string[] = [];
  if (run.fontFamily !== undefined) {
    const f = escapeXml(run.fontFamily);
    parts.push(`<w:rFonts w:ascii="${f}" w:hAnsi="${f}" w:eastAsia="${f}"/>`);
  }
  if (run.bold === true) parts.push("<w:b/>");
  if (run.italic === true) parts.push("<w:i/>");
  if (run.underline === true) parts.push('<w:u w:val="single"/>');
  if (run.strike === true) parts.push("<w:strike/>");
  const color = normalizeHexColor(run.color);
  if (color !== null) parts.push(`<w:color w:val="${color}"/>`);
  if (run.fontSize !== undefined) {
    parts.push(`<w:sz w:val="${Math.round(run.fontSize * 2)}"/>`);
    parts.push(`<w:szCs w:val="${Math.round(run.fontSize * 2)}"/>`);
  }
  const hi = normalizeHexColor(run.highlight);
  if (hi !== null) {
    parts.push(`<w:shd w:val="clear" w:color="auto" w:fill="${hi}"/>`);
  }
  return parts.length === 0 ? "" : `<w:rPr>${parts.join("")}</w:rPr>`;
}

function buildRunXml(run: DocxRunInput, context: DocxRenderContext): string {
  const isLink = typeof run.href === "string" && /^https?:\/\//iu.test(run.href.trim());
  const effectiveRun: DocxRunInput = isLink && run.color === undefined && run.underline === undefined
    ? { ...run, color: "#1D4ED8", underline: true }
    : run;
  const rPr = buildRunPropsXml(effectiveRun);
  const runNode = `<w:r>${rPr}<w:t xml:space="preserve">${escapeXml(run.text)}</w:t></w:r>`;
  if (!isLink || run.href === undefined) return runNode;
  const rId = nextRelationshipId(context.docRelsXml);
  context.docRelsXml = appendRelationshipEntry(context.docRelsXml, rId, R_REL_HYPERLINK, run.href.trim(), "External");
  return `<w:hyperlink r:id="${rId}" w:history="1">${runNode}</w:hyperlink>`;
}

function buildParagraphPropsXml(styleName?: string, style?: DocxParagraphStyleInput): string {
  const parts: string[] = [];
  if (styleName !== undefined) parts.push(`<w:pStyle w:val="${escapeXml(styleName)}"/>`);
  const jc = mapAlign(style?.align);
  if (jc !== null) parts.push(`<w:jc w:val="${jc}"/>`);
  if (style?.firstLineIndentChars !== undefined && style.firstLineIndentChars > 0) {
    parts.push(`<w:ind w:firstLineChars="${Math.round(style.firstLineIndentChars * 100)}"/>`);
  }
  const spacingAttrs: string[] = [];
  if (style?.spaceBeforePt !== undefined) spacingAttrs.push(`w:before="${Math.round(style.spaceBeforePt * 20)}"`);
  if (style?.spaceAfterPt !== undefined) spacingAttrs.push(`w:after="${Math.round(style.spaceAfterPt * 20)}"`);
  if (style?.lineSpacing !== undefined) {
    spacingAttrs.push(`w:line="${Math.round(style.lineSpacing * 240)}" w:lineRule="auto"`);
  }
  if (spacingAttrs.length > 0) parts.push(`<w:spacing ${spacingAttrs.join(" ")}/>`);
  const bg = normalizeHexColor(style?.backgroundColor);
  if (bg !== null) parts.push(`<w:shd w:val="clear" w:color="auto" w:fill="${bg}"/>`);
  return parts.length === 0 ? "" : `<w:pPr>${parts.join("")}</w:pPr>`;
}

function buildTableXml(
  block: Extract<DocxBlockInput, { type: "table" }>,
  totalWidthDxa: number,
): string {
  const headerFill = normalizeHexColor(block.headerFill) ?? "EFF6FF";
  const headerTextColor = normalizeHexColor(block.headerTextColor) ?? "1E293B";
  const zebraFill = normalizeHexColor(block.zebraFill);
  const borderColor = normalizeHexColor(block.borderColor) ?? "CBD5E1";

  const rows: { cells: readonly DocxTableCellInput[]; isHeader: boolean; bodyIndex: number }[] = [];
  if (block.headers !== undefined && block.headers.length > 0) {
    rows.push({
      bodyIndex: -1,
      cells: block.headers.map((text) => ({
        bold: true,
        color: `#${headerTextColor}`,
        fill: `#${headerFill}`,
        text,
      })),
      isHeader: true,
    });
  }
  block.rows.forEach((cells, idx) => rows.push({ bodyIndex: idx, cells, isHeader: false }));

  const colCount = Math.max(
    1,
    block.columnWidths?.length ?? 0,
    ...rows.map((r) => r.cells.reduce((acc, c) => acc + (typeof c === "string" ? 1 : (c.colSpan ?? 1)), 0)),
  );
  const weightSum = block.columnWidths && block.columnWidths.length === colCount
    ? block.columnWidths.reduce((a, b) => a + Math.max(1, b), 0)
    : 0;
  const colWidthsDxa = Array.from({ length: colCount }, (_, i) =>
    weightSum > 0
      ? Math.max(400, Math.round((Math.max(1, block.columnWidths?.[i] ?? 1) / weightSum) * totalWidthDxa))
      : Math.floor(totalWidthDxa / colCount),
  );
  const tblGrid = `<w:tblGrid>${colWidthsDxa.map((w) => `<w:gridCol w:w="${w}"/>`).join("")}</w:tblGrid>`;

  // Track vertical merges remaining per grid column.
  const vMergeRemaining = Array.from({ length: colCount }, () => 0);
  const trsXml = rows.map(({ cells, isHeader, bodyIndex }) => {
    const tdParts: string[] = [];
    let colCursor = 0;
    let cellIdx = 0;

    while (colCursor < colCount) {
      const rem = vMergeRemaining[colCursor] ?? 0;
      if (rem > 0) {
        vMergeRemaining[colCursor] = rem - 1;
        tdParts.push(
          `<w:tc><w:tcPr><w:tcW w:w="${colWidthsDxa[colCursor]}" w:type="dxa"/><w:vMerge/></w:tcPr><w:p/></w:tc>`,
        );
        colCursor += 1;
        continue;
      }
      const rawCell = cells[cellIdx];
      cellIdx += 1;
      if (rawCell === undefined) {
        tdParts.push(
          `<w:tc><w:tcPr><w:tcW w:w="${colWidthsDxa[colCursor]}" w:type="dxa"/></w:tcPr><w:p/></w:tc>`,
        );
        colCursor += 1;
        continue;
      }
      const cellObj = typeof rawCell === "string" ? { text: rawCell } : rawCell;
      const colSpan = Math.max(1, Math.min(colCount - colCursor, cellObj.colSpan ?? 1));
      const rowSpan = Math.max(1, cellObj.rowSpan ?? 1);
      const cellWidthDxa = colWidthsDxa.slice(colCursor, colCursor + colSpan).reduce((a, b) => a + b, 0);
      if (rowSpan > 1) {
        for (let offset = 0; offset < colSpan; offset += 1) {
          vMergeRemaining[colCursor + offset] = rowSpan - 1;
        }
      }
      const fill = normalizeHexColor(cellObj.fill)
        ?? (!isHeader && zebraFill !== null && bodyIndex % 2 === 1 ? zebraFill : null);
      const tcPrParts: string[] = [`<w:tcW w:w="${cellWidthDxa}" w:type="dxa"/>`];
      if (colSpan > 1) tcPrParts.push(`<w:gridSpan w:val="${colSpan}"/>`);
      if (rowSpan > 1) tcPrParts.push('<w:vMerge w:val="restart"/>');
      if (fill !== null) tcPrParts.push(`<w:shd w:val="clear" w:color="auto" w:fill="${fill}"/>`);
      tcPrParts.push('<w:vAlign w:val="center"/>');

      const jc = mapAlign(cellObj.align);
      const pPr = jc === null ? "" : `<w:pPr><w:jc w:val="${jc}"/></w:pPr>`;
      const rPr = buildRunPropsXml({
        bold: cellObj.bold ?? isHeader,
        color: cellObj.color,
        fontSize: cellObj.fontSize,
      });
      tdParts.push(
        `<w:tc><w:tcPr>${tcPrParts.join("")}</w:tcPr><w:p>${pPr}<w:r>${rPr}<w:t xml:space="preserve">${escapeXml(cellObj.text)}</w:t></w:r></w:p></w:tc>`,
      );
      colCursor += colSpan;
    }

    const trPrParts = ["<w:cantSplit/>"];
    if (isHeader) trPrParts.push("<w:tblHeader/>");
    return `<w:tr><w:trPr>${trPrParts.join("")}</w:trPr>${tdParts.join("")}</w:tr>`;
  }).join("");

  const borders = `<w:tblBorders><w:top w:val="single" w:sz="6" w:space="0" w:color="${borderColor}"/><w:left w:val="single" w:sz="6" w:space="0" w:color="${borderColor}"/><w:bottom w:val="single" w:sz="6" w:space="0" w:color="${borderColor}"/><w:right w:val="single" w:sz="6" w:space="0" w:color="${borderColor}"/><w:insideH w:val="single" w:sz="4" w:space="0" w:color="${borderColor}"/><w:insideV w:val="single" w:sz="4" w:space="0" w:color="${borderColor}"/></w:tblBorders>`;
  const cellMar = '<w:tblCellMar><w:top w:w="90" w:type="dxa"/><w:left w:w="130" w:type="dxa"/><w:bottom w:w="90" w:type="dxa"/><w:right w:w="130" w:type="dxa"/></w:tblCellMar>';
  return `<w:tbl><w:tblPr><w:tblW w:w="${totalWidthDxa}" w:type="dxa"/>${borders}${cellMar}</w:tblPr>${tblGrid}${trsXml}</w:tbl>`;
}

async function buildImageBlockXml(
  block: Extract<DocxBlockInput, { type: "image" }>,
  context: DocxRenderContext,
): Promise<string> {
  if (context.resolveImage === undefined) {
    throw new Error(`插入图片需要工作区读取上下文：${block.path}`);
  }
  const asset = await context.resolveImage(block.path);
  const mime = imageMimeTypeForExt(asset.ext);
  if (mime === null) {
    throw new Error(`不支持的图片格式：${asset.ext}`);
  }
  const mediaName = `image${context.nextImageNum}.${asset.ext.toLowerCase()}`;
  context.nextImageNum += 1;
  context.zip.file(`word/media/${mediaName}`, asset.buffer);
  context.contentTypesXml = ensureContentTypeExtension(context.contentTypesXml, asset.ext, mime);
  const rId = nextRelationshipId(context.docRelsXml);
  context.docRelsXml = appendRelationshipEntry(context.docRelsXml, rId, R_REL_IMAGE, `media/${mediaName}`);

  const natural = readImageDimensions(asset.buffer, asset.ext) ?? { height: 320, width: 480 };
  const targetWidthPx = Math.min(context.maxWidthPx, block.widthPx ?? Math.min(context.maxWidthPx, natural.width));
  const targetHeightPx = Math.max(24, Math.round((targetWidthPx * natural.height) / Math.max(1, natural.width)));
  const cx = Math.round(targetWidthPx * 9525);
  const cy = Math.round(targetHeightPx * 9525);
  const docPrId = context.nextDocPrId;
  context.nextDocPrId += 1;
  const jc = mapAlign(block.align ?? "center") ?? "center";

  const drawingXml = `<w:p><w:pPr><w:jc w:val="${jc}"/><w:spacing w:before="100" w:after="${block.caption ? 40 : 120}"/></w:pPr><w:r><w:drawing><wp:inline distT="0" distB="0" distL="0" distR="0" xmlns:wp="http://schemas.openxmlformats.org/drawingml/2006/wordprocessingDrawing"><wp:extent cx="${cx}" cy="${cy}"/><wp:docPr id="${docPrId}" name="${escapeXml(block.caption ?? mediaName)}"/><a:graphic xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main"><a:graphicData uri="http://schemas.openxmlformats.org/drawingml/2006/picture"><pic:pic xmlns:pic="http://schemas.openxmlformats.org/drawingml/2006/picture"><pic:nvPicPr><pic:cNvPr id="${docPrId}" name="${escapeXml(mediaName)}"/><pic:cNvPicPr/></pic:nvPicPr><pic:blipFill><a:blip r:embed="${rId}"/><a:stretch><a:fillRect/></a:stretch></pic:blipFill><pic:spPr><a:xfrm><a:off x="0" y="0"/><a:ext cx="${cx}" cy="${cy}"/></a:xfrm><a:prstGeom prst="rect"><a:avLst/></a:prstGeom></pic:spPr></pic:pic></a:graphicData></a:graphic></wp:inline></w:drawing></w:r></w:p>`;
  if (!block.caption) return drawingXml;
  const captionXml = `<w:p><w:pPr><w:jc w:val="${jc}"/><w:spacing w:after="140"/></w:pPr><w:r><w:rPr><w:color w:val="64748B"/><w:sz w:val="18"/></w:rPr><w:t>${escapeXml(block.caption)}</w:t></w:r></w:p>`;
  return `${drawingXml}${captionXml}`;
}

export async function renderDocxBlocksXml(
  blocks: readonly DocxBlockInput[],
  context: DocxRenderContext,
  totalWidthDxa = 9_026,
): Promise<string[]> {
  const parts: string[] = [];
  for (const block of blocks) {
    switch (block.type) {
      case "title": {
        const pPr = buildParagraphPropsXml("Title", { align: block.align ?? "center", spaceAfterPt: block.subtitle ? 4 : 10 });
        const rPr = buildRunPropsXml({ bold: true, color: block.color ?? "#1E3A5F" });
        parts.push(`<w:p>${pPr}<w:r>${rPr}<w:t xml:space="preserve">${escapeXml(block.text)}</w:t></w:r></w:p>`);
        if (block.subtitle) {
          const subPr = buildParagraphPropsXml("Subtitle", { align: block.align ?? "center", spaceAfterPt: 12 });
          parts.push(`<w:p>${subPr}<w:r><w:t xml:space="preserve">${escapeXml(block.subtitle)}</w:t></w:r></w:p>`);
        }
        break;
      }
      case "heading": {
        const pPr = buildParagraphPropsXml(`Heading${block.level}`, { align: block.align });
        const rPr = buildRunPropsXml({ color: block.color });
        parts.push(`<w:p>${pPr}<w:r>${rPr}<w:t xml:space="preserve">${escapeXml(block.text)}</w:t></w:r></w:p>`);
        break;
      }
      case "paragraph": {
        const pPr = buildParagraphPropsXml(undefined, block.style);
        const runsXml = block.runs !== undefined
          ? block.runs.map((run) => buildRunXml(run, context)).join("")
          : `<w:r><w:t xml:space="preserve">${escapeXml(block.text ?? "")}</w:t></w:r>`;
        parts.push(`<w:p>${pPr}${runsXml}</w:p>`);
        break;
      }
      case "bullets": {
        context.hasNumbering = true;
        const ilvl = block.level ?? 0;
        for (const item of block.items) {
          parts.push(
            `<w:p><w:pPr><w:pStyle w:val="ListParagraph"/><w:numPr><w:ilvl w:val="${ilvl}"/><w:numId w:val="1"/></w:numPr><w:spacing w:after="60"/></w:pPr><w:r><w:t xml:space="preserve">${escapeXml(item)}</w:t></w:r></w:p>`,
          );
        }
        break;
      }
      case "numbered": {
        context.hasNumbering = true;
        const ilvl = block.level ?? 0;
        for (const item of block.items) {
          parts.push(
            `<w:p><w:pPr><w:pStyle w:val="ListParagraph"/><w:numPr><w:ilvl w:val="${ilvl}"/><w:numId w:val="2"/></w:numPr><w:spacing w:after="60"/></w:pPr><w:r><w:t xml:space="preserve">${escapeXml(item)}</w:t></w:r></w:p>`,
          );
        }
        break;
      }
      case "callout": {
        const border = normalizeHexColor(block.borderColor) ?? "2563EB";
        const fill = normalizeHexColor(block.fill) ?? "EFF6FF";
        const pPr = `<w:pPr><w:pBdr><w:left w:val="single" w:sz="24" w:space="10" w:color="${border}"/></w:pBdr><w:shd w:val="clear" w:color="auto" w:fill="${fill}"/><w:ind w:left="180" w:right="140"/><w:spacing w:before="120" w:after="120"/></w:pPr>`;
        const titleRun = block.title
          ? `<w:r><w:rPr><w:b/><w:color w:val="${border}"/></w:rPr><w:t xml:space="preserve">${escapeXml(block.title)}</w:t><w:br/></w:r>`
          : "";
        parts.push(`<w:p>${pPr}${titleRun}<w:r><w:t xml:space="preserve">${escapeXml(block.text)}</w:t></w:r></w:p>`);
        break;
      }
      case "table":
        parts.push(buildTableXml(block, totalWidthDxa));
        break;
      case "image":
        parts.push(await buildImageBlockXml(block, context));
        break;
      case "divider": {
        const color = normalizeHexColor(block.color) ?? "CBD5E1";
        parts.push(`<w:p><w:pPr><w:pBdr><w:bottom w:val="single" w:sz="8" w:space="4" w:color="${color}"/></w:pBdr><w:spacing w:before="120" w:after="120"/></w:pPr></w:p>`);
        break;
      }
      case "pageBreak":
        parts.push('<w:p><w:r><w:br w:type="page"/></w:r></w:p>');
        break;
    }
  }
  return parts;
}

export const DOCX_NUMBERING_XML = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<w:numbering xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main">
  <w:abstractNum w:abstractNumId="0">
    <w:lvl w:ilvl="0"><w:start w:val="1"/><w:numFmt w:val="bullet"/><w:lvlText w:val="•"/><w:lvlJc w:val="left"/><w:pPr><w:ind w:left="420" w:hanging="240"/></w:pPr></w:lvl>
    <w:lvl w:ilvl="1"><w:start w:val="1"/><w:numFmt w:val="bullet"/><w:lvlText w:val="◦"/><w:lvlJc w:val="left"/><w:pPr><w:ind w:left="840" w:hanging="240"/></w:pPr></w:lvl>
    <w:lvl w:ilvl="2"><w:start w:val="1"/><w:numFmt w:val="bullet"/><w:lvlText w:val="▪"/><w:lvlJc w:val="left"/><w:pPr><w:ind w:left="1260" w:hanging="240"/></w:pPr></w:lvl>
  </w:abstractNum>
  <w:abstractNum w:abstractNumId="1">
    <w:lvl w:ilvl="0"><w:start w:val="1"/><w:numFmt w:val="decimal"/><w:lvlText w:val="%1."/><w:lvlJc w:val="left"/><w:pPr><w:ind w:left="420" w:hanging="260"/></w:pPr></w:lvl>
    <w:lvl w:ilvl="1"><w:start w:val="1"/><w:numFmt w:val="lowerLetter"/><w:lvlText w:val="%2)"/><w:lvlJc w:val="left"/><w:pPr><w:ind w:left="840" w:hanging="260"/></w:pPr></w:lvl>
    <w:lvl w:ilvl="2"><w:start w:val="1"/><w:numFmt w:val="lowerRoman"/><w:lvlText w:val="%3."/><w:lvlJc w:val="left"/><w:pPr><w:ind w:left="1260" w:hanging="260"/></w:pPr></w:lvl>
  </w:abstractNum>
  <w:num w:numId="1"><w:abstractNumId w:val="0"/></w:num>
  <w:num w:numId="2"><w:abstractNumId w:val="1"/></w:num>
</w:numbering>`;

function buildDocxStylesXml(defaultFont: string, defaultSizePt: number): string {
  const font = escapeXml(defaultFont);
  const sz = Math.round(defaultSizePt * 2);
  return `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<w:styles xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main">
  <w:style w:type="paragraph" w:default="1" w:styleId="Normal"><w:name w:val="Normal"/><w:pPr><w:spacing w:after="100" w:line="276" w:lineRule="auto"/></w:pPr><w:rPr><w:rFonts w:ascii="${font}" w:hAnsi="${font}" w:eastAsia="${font}"/><w:sz w:val="${sz}"/><w:szCs w:val="${sz}"/></w:rPr></w:style>
  <w:style w:type="paragraph" w:styleId="Title"><w:name w:val="Title"/><w:basedOn w:val="Normal"/><w:pPr><w:spacing w:before="80" w:after="120"/></w:pPr><w:rPr><w:b/><w:sz w:val="44"/><w:szCs w:val="44"/></w:rPr></w:style>
  <w:style w:type="paragraph" w:styleId="Subtitle"><w:name w:val="Subtitle"/><w:basedOn w:val="Normal"/><w:pPr><w:spacing w:after="200"/></w:pPr><w:rPr><w:color w:val="4B5563"/><w:sz w:val="24"/><w:szCs w:val="24"/></w:rPr></w:style>
  <w:style w:type="paragraph" w:styleId="Heading1"><w:name w:val="heading 1"/><w:basedOn w:val="Normal"/><w:pPr><w:spacing w:before="240" w:after="120"/><w:keepNext/></w:pPr><w:rPr><w:b/><w:sz w:val="34"/><w:szCs w:val="34"/></w:rPr></w:style>
  <w:style w:type="paragraph" w:styleId="Heading2"><w:name w:val="heading 2"/><w:basedOn w:val="Normal"/><w:pPr><w:spacing w:before="200" w:after="100"/><w:keepNext/></w:pPr><w:rPr><w:b/><w:sz w:val="28"/><w:szCs w:val="28"/></w:rPr></w:style>
  <w:style w:type="paragraph" w:styleId="Heading3"><w:name w:val="heading 3"/><w:basedOn w:val="Normal"/><w:pPr><w:spacing w:before="160" w:after="80"/><w:keepNext/></w:pPr><w:rPr><w:b/><w:sz w:val="24"/><w:szCs w:val="24"/></w:rPr></w:style>
  <w:style w:type="paragraph" w:styleId="Heading4"><w:name w:val="heading 4"/><w:basedOn w:val="Normal"/><w:pPr><w:spacing w:before="120" w:after="60"/><w:keepNext/></w:pPr><w:rPr><w:b/><w:sz w:val="22"/><w:szCs w:val="22"/></w:rPr></w:style>
  <w:style w:type="paragraph" w:styleId="ListParagraph"><w:name w:val="List Paragraph"/><w:basedOn w:val="Normal"/><w:pPr><w:ind w:left="420"/></w:pPr></w:style>
</w:styles>`;
}

export async function buildDocxBuffer(
  blocks: readonly DocxBlockInput[],
  pageSetup?: DocxPageSetupInput,
  resolveImage?: OfficeImageResolver,
): Promise<Buffer> {
  const zip = new JSZip();
  let contentTypesXml = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types">
  <Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/>
  <Default Extension="xml" ContentType="application/xml"/>
  <Override PartName="/word/document.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.document.main+xml"/>
  <Override PartName="/word/styles.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.styles+xml"/>
</Types>`;
  const docRelsXml = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">
  <Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/styles" Target="styles.xml"/>
</Relationships>`;

  const isLandscape = pageSetup?.orientation === "landscape";
  const pageWidthTwips = isLandscape ? 16_838 : 11_906;
  const pageHeightTwips = isLandscape ? 11_906 : 16_838;
  const marginTop = Math.round((pageSetup?.marginsMm?.top ?? 25.4) * 56.7);
  const marginBottom = Math.round((pageSetup?.marginsMm?.bottom ?? 25.4) * 56.7);
  const marginLeft = Math.round((pageSetup?.marginsMm?.left ?? 25.4) * 56.7);
  const marginRight = Math.round((pageSetup?.marginsMm?.right ?? 25.4) * 56.7);
  const usableWidthDxa = Math.max(3_600, pageWidthTwips - marginLeft - marginRight);

  const context: DocxRenderContext = {
    contentTypesXml,
    docRelsXml,
    hasNumbering: false,
    maxWidthPx: isLandscape ? 820 : 560,
    nextDocPrId: 1,
    nextImageNum: 1,
    resolveImage,
    zip,
  };
  const bodyParts = await renderDocxBlocksXml(blocks, context, usableWidthDxa);
  contentTypesXml = context.contentTypesXml;
  let finalDocRelsXml = context.docRelsXml;

  if (context.hasNumbering) {
    zip.file("word/numbering.xml", DOCX_NUMBERING_XML);
    contentTypesXml = ensureContentTypeOverride(
      contentTypesXml,
      "/word/numbering.xml",
      "application/vnd.openxmlformats-officedocument.wordprocessingml.numbering+xml",
    );
    const numRId = nextRelationshipId(finalDocRelsXml);
    finalDocRelsXml = appendRelationshipEntry(
      finalDocRelsXml,
      numRId,
      "http://schemas.openxmlformats.org/officeDocument/2006/relationships/numbering",
      "numbering.xml",
    );
  }

  const sectRefs: string[] = [];
  if (pageSetup?.header !== undefined && pageSetup.header.trim().length > 0) {
    const hRId = nextRelationshipId(finalDocRelsXml);
    finalDocRelsXml = appendRelationshipEntry(
      finalDocRelsXml,
      hRId,
      "http://schemas.openxmlformats.org/officeDocument/2006/relationships/header",
      "header1.xml",
    );
    contentTypesXml = ensureContentTypeOverride(
      contentTypesXml,
      "/word/header1.xml",
      "application/vnd.openxmlformats-officedocument.wordprocessingml.header+xml",
    );
    zip.file(
      "word/header1.xml",
      `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><w:hdr xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"><w:p><w:pPr><w:jc w:val="right"/></w:pPr><w:r><w:rPr><w:color w:val="64748B"/><w:sz w:val="18"/></w:rPr><w:t>${escapeXml(pageSetup.header.trim())}</w:t></w:r></w:p></w:hdr>`,
    );
    sectRefs.push(`<w:headerReference w:type="default" r:id="${hRId}"/>`);
  }

  if ((pageSetup?.footer !== undefined && pageSetup.footer.trim().length > 0) || pageSetup?.pageNumbers === true) {
    const fRId = nextRelationshipId(finalDocRelsXml);
    finalDocRelsXml = appendRelationshipEntry(
      finalDocRelsXml,
      fRId,
      "http://schemas.openxmlformats.org/officeDocument/2006/relationships/footer",
      "footer1.xml",
    );
    contentTypesXml = ensureContentTypeOverride(
      contentTypesXml,
      "/word/footer1.xml",
      "application/vnd.openxmlformats-officedocument.wordprocessingml.footer+xml",
    );
    const footerRuns: string[] = [];
    if (pageSetup?.footer !== undefined && pageSetup.footer.trim().length > 0) {
      footerRuns.push(`<w:r><w:rPr><w:color w:val="64748B"/><w:sz w:val="18"/></w:rPr><w:t xml:space="preserve">${escapeXml(pageSetup.footer.trim())}${pageSetup.pageNumbers ? "  |  " : ""}</w:t></w:r>`);
    }
    if (pageSetup?.pageNumbers === true) {
      footerRuns.push('<w:r><w:rPr><w:color w:val="64748B"/><w:sz w:val="18"/></w:rPr><w:t xml:space="preserve">第 </w:t></w:r><w:fldSimple w:instr="PAGE"/><w:r><w:rPr><w:color w:val="64748B"/><w:sz w:val="18"/></w:rPr><w:t xml:space="preserve"> 页</w:t></w:r>');
    }
    zip.file(
      "word/footer1.xml",
      `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><w:ftr xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"><w:p><w:pPr><w:jc w:val="center"/></w:pPr>${footerRuns.join("")}</w:p></w:ftr>`,
    );
    sectRefs.push(`<w:footerReference w:type="default" r:id="${fRId}"/>`);
  }

  const sectPr = `<w:sectPr>${sectRefs.join("")}<w:pgSz w:w="${pageWidthTwips}" w:h="${pageHeightTwips}"${isLandscape ? ' w:orient="landscape"' : ""}/><w:pgMar w:top="${marginTop}" w:right="${marginRight}" w:bottom="${marginBottom}" w:left="${marginLeft}" w:header="708" w:footer="708" w:gutter="0"/></w:sectPr>`;
  const documentXml = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<w:document xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships" xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main">
  <w:body>${bodyParts.join("")}${sectPr}</w:body>
</w:document>`;

  zip.file("[Content_Types].xml", contentTypesXml);
  zip.file("_rels/.rels", '<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="word/document.xml"/></Relationships>');
  zip.file("word/_rels/document.xml.rels", finalDocRelsXml);
  zip.file("word/styles.xml", buildDocxStylesXml(pageSetup?.defaultFont ?? "Microsoft YaHei", pageSetup?.defaultFontSize ?? 11));
  zip.file("word/document.xml", documentXml);
  return zip.generateAsync({ compression: "DEFLATE", type: "nodebuffer" });
}
