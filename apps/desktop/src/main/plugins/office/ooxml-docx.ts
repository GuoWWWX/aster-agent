import JSZip from "jszip";
import mammoth from "mammoth";
import { parse, type DefaultTreeAdapterTypes } from "parse5";
import type { OfficeDocxPreview } from "@agent/protocol";
import { escapeXml, loadSafeOfficeZip, stripXmlTags } from "./office-xml.js";

const ALLOWED_HTML_TAGS = new Set([
  "a", "b", "blockquote", "br", "code", "em", "h1", "h2", "h3", "h4", "h5", "h6",
  "i", "li", "ol", "p", "pre", "s", "strong", "table", "tbody", "td", "th", "thead", "tr", "u", "ul",
]);
const SKIPPED_HTML_TAGS = new Set(["script", "style", "iframe", "object", "embed", "svg"]);

export type DocxBlockInput =
  | { type: "heading"; level: 1 | 2 | 3; text: string }
  | { type: "paragraph"; text: string }
  | { type: "bullets"; items: string[] }
  | { type: "numbered"; items: string[] }
  | { type: "table"; headers?: readonly string[] | undefined; rows: readonly (readonly string[])[] };

export type DocxStructuredContent = {
  headings: string[];
  paragraphs: string[];
  plainText: string;
  tables: string[][][];
};

function escapeHtml(value: string): string {
  return value
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;");
}

function isElementNode(node: DefaultTreeAdapterTypes.Node): node is DefaultTreeAdapterTypes.Element {
  return "tagName" in node;
}

function isTextNode(node: DefaultTreeAdapterTypes.Node): node is DefaultTreeAdapterTypes.TextNode {
  return node.nodeName === "#text" && "value" in node;
}

function sanitizeHref(raw: string | undefined): string | null {
  if (raw === undefined) return null;
  const trimmed = raw.trim();
  if (/^https?:\/\//iu.test(trimmed)) return trimmed;
  return null;
}

function serializeSanitizedNode(
  node: DefaultTreeAdapterTypes.Node,
  headings: string[],
  stats: { paragraphs: number; tables: number },
): string {
  if (isTextNode(node)) {
    return escapeHtml(node.value);
  }
  if (!isElementNode(node)) {
    return "childNodes" in node
      ? (node.childNodes as DefaultTreeAdapterTypes.Node[])
          .map((child) => serializeSanitizedNode(child, headings, stats))
          .join("")
      : "";
  }
  const tag = node.tagName.toLowerCase();
  if (SKIPPED_HTML_TAGS.has(tag)) return "";
  const inner = node.childNodes
    .map((child) => serializeSanitizedNode(child, headings, stats))
    .join("");
  if (!ALLOWED_HTML_TAGS.has(tag)) {
    return inner;
  }
  if (/^h[1-6]$/u.test(tag)) {
    const headingText = inner.replace(/<[^>]+>/gu, "").trim();
    if (headingText.length > 0) headings.push(headingText);
  } else if (tag === "p") {
    stats.paragraphs += 1;
  } else if (tag === "table") {
    stats.tables += 1;
  }
  if (tag === "br") return "<br />";
  if (tag === "a") {
    const hrefAttr = node.attrs.find((attr) => attr.name.toLowerCase() === "href")?.value;
    const safeHref = sanitizeHref(hrefAttr);
    if (safeHref === null) return inner;
    return `<a href="${escapeHtml(safeHref)}" target="_blank" rel="noopener noreferrer">${inner}</a>`;
  }
  return `<${tag}>${inner}</${tag}>`;
}

export async function readDocxPreview(
  filePath: string,
  meta: { byteLength: number; name: string; path: string; projectId: string },
): Promise<OfficeDocxPreview> {
  const [htmlResult, textResult] = await Promise.all([
    mammoth.convertToHtml({ path: filePath }),
    mammoth.extractRawText({ path: filePath }),
  ]);
  const parsed = parse(htmlResult.value);
  const headings: string[] = [];
  const stats = { paragraphs: 0, tables: 0 };
  const safeHtml = serializeSanitizedNode(parsed, headings, stats);
  const plainText = textResult.value.trim();
  const words = plainText.length === 0 ? 0 : plainText.split(/\s+/u).length;
  return {
    byteLength: meta.byteLength,
    headings: headings.slice(0, 80),
    html: safeHtml,
    kind: "docx",
    name: meta.name,
    path: meta.path,
    plainTextPreview: plainText.slice(0, 8_000),
    projectId: meta.projectId,
    stats: {
      paragraphs: stats.paragraphs,
      tables: stats.tables,
      words,
    },
    warnings: htmlResult.messages
      .slice(0, 10)
      .map((item) => item.message),
  };
}

export async function readDocxStructured(buffer: Buffer): Promise<DocxStructuredContent> {
  const zip = await loadSafeOfficeZip(buffer);
  const docEntry = zip.file("word/document.xml");
  if (docEntry === null) {
    throw new Error("无效的 DOCX 文件：缺少 word/document.xml。");
  }
  const xml = await docEntry.async("string");
  const tables: string[][][] = [];
  for (const tableMatch of xml.matchAll(/<w:tbl\b[^>]*>([\s\S]*?)<\/w:tbl>/gu)) {
    const tableRows: string[][] = [];
    for (const rowMatch of (tableMatch[1] ?? "").matchAll(/<w:tr\b[^>]*>([\s\S]*?)<\/w:tr>/gu)) {
      const cells: string[] = [];
      for (const cellMatch of (rowMatch[1] ?? "").matchAll(/<w:tc\b[^>]*>([\s\S]*?)<\/w:tc>/gu)) {
        cells.push(stripXmlTags(cellMatch[1] ?? "").trim());
      }
      tableRows.push(cells);
    }
    tables.push(tableRows);
  }
  const headings: string[] = [];
  const paragraphs: string[] = [];
  for (const pMatch of xml.matchAll(/<w:p\b[^>]*>([\s\S]*?)<\/w:p>/gu)) {
    const pXml = pMatch[1] ?? "";
    const text = stripXmlTags(pXml).trim();
    if (text.length === 0) continue;
    paragraphs.push(text);
    const styleMatch = /<w:pStyle\b[^>]*w:val="([^"]+)"/iu.exec(pXml);
    if (styleMatch !== null && /^heading\d|title/iu.test(styleMatch[1] ?? "")) {
      headings.push(text);
    }
  }
  return {
    headings,
    paragraphs,
    plainText: paragraphs.join("\n\n"),
    tables,
  };
}

function paragraphXml(text: string, style?: string, bullet?: { prefix: string }): string {
  const styleXml = style === undefined ? "" : `<w:pPr><w:pStyle w:val="${escapeXml(style)}"/></w:pPr>`;
  const bodyText = bullet === undefined ? text : `${bullet.prefix} ${text}`;
  return `<w:p>${styleXml}<w:r><w:t xml:space="preserve">${escapeXml(bodyText)}</w:t></w:r></w:p>`;
}

function tableXml(headers: readonly string[] | undefined, rows: readonly (readonly string[])[]): string {
  const allRows: { cells: readonly string[]; isHeader: boolean }[] = [];
  if (headers !== undefined && headers.length > 0) {
    allRows.push({ cells: headers, isHeader: true });
  }
  for (const row of rows) {
    allRows.push({ cells: row, isHeader: false });
  }
  const rowsXml = allRows.map(({ cells, isHeader }) => {
    const cellsXml = cells.map((cell) => {
      const runProps = isHeader ? "<w:rPr><w:b/></w:rPr>" : "";
      return `<w:tc><w:p><w:r>${runProps}<w:t xml:space="preserve">${escapeXml(cell)}</w:t></w:r></w:p></w:tc>`;
    }).join("");
    return `<w:tr>${cellsXml}</w:tr>`;
  }).join("");
  const borders = '<w:tblBorders><w:top w:val="single" w:sz="4" w:space="0" w:color="D0D5DD"/><w:left w:val="single" w:sz="4" w:space="0" w:color="D0D5DD"/><w:bottom w:val="single" w:sz="4" w:space="0" w:color="D0D5DD"/><w:right w:val="single" w:sz="4" w:space="0" w:color="D0D5DD"/><w:insideH w:val="single" w:sz="4" w:space="0" w:color="E5E7EB"/><w:insideV w:val="single" w:sz="4" w:space="0" w:color="E5E7EB"/></w:tblBorders>';
  return `<w:tbl><w:tblPr>${borders}</w:tblPr>${rowsXml}</w:tbl>`;
}

const DOCX_CONTENT_TYPES_XML = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types">
  <Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/>
  <Default Extension="xml" ContentType="application/xml"/>
  <Override PartName="/word/document.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.document.main+xml"/>
  <Override PartName="/word/styles.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.styles+xml"/>
</Types>`;

const DOCX_ROOT_RELS_XML = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">
  <Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="word/document.xml"/>
</Relationships>`;

const DOCX_DOC_RELS_XML = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">
  <Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/styles" Target="styles.xml"/>
</Relationships>`;

const DOCX_STYLES_XML = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<w:styles xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main">
  <w:style w:type="paragraph" w:default="1" w:styleId="Normal"><w:name w:val="Normal"/><w:rPr><w:sz w:val="22"/></w:rPr></w:style>
  <w:style w:type="paragraph" w:styleId="Heading1"><w:name w:val="heading 1"/><w:basedOn w:val="Normal"/><w:pPr><w:spacing w:before="240" w:after="120"/></w:pPr><w:rPr><w:b/><w:sz w:val="36"/></w:rPr></w:style>
  <w:style w:type="paragraph" w:styleId="Heading2"><w:name w:val="heading 2"/><w:basedOn w:val="Normal"/><w:pPr><w:spacing w:before="200" w:after="100"/></w:pPr><w:rPr><w:b/><w:sz w:val="30"/></w:rPr></w:style>
  <w:style w:type="paragraph" w:styleId="Heading3"><w:name w:val="heading 3"/><w:basedOn w:val="Normal"/><w:pPr><w:spacing w:before="160" w:after="80"/></w:pPr><w:rPr><w:b/><w:sz w:val="26"/></w:rPr></w:style>
</w:styles>`;

export async function buildDocxBuffer(blocks: readonly DocxBlockInput[]): Promise<Buffer> {
  const bodyParts: string[] = [];
  for (const block of blocks) {
    switch (block.type) {
      case "heading":
        bodyParts.push(paragraphXml(block.text, `Heading${block.level}`));
        break;
      case "paragraph":
        bodyParts.push(paragraphXml(block.text));
        break;
      case "bullets":
        for (const item of block.items) bodyParts.push(paragraphXml(item, undefined, { prefix: "•" }));
        break;
      case "numbered":
        block.items.forEach((item, index) => {
          bodyParts.push(paragraphXml(item, undefined, { prefix: `${index + 1}.` }));
        });
        break;
      case "table":
        bodyParts.push(tableXml(block.headers, block.rows));
        break;
    }
  }
  const documentXml = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main">
  <w:body>${bodyParts.join("")}<w:sectPr/></w:body>
</w:document>`;

  const zip = new JSZip();
  zip.file("[Content_Types].xml", DOCX_CONTENT_TYPES_XML);
  zip.file("_rels/.rels", DOCX_ROOT_RELS_XML);
  zip.file("word/_rels/document.xml.rels", DOCX_DOC_RELS_XML);
  zip.file("word/styles.xml", DOCX_STYLES_XML);
  zip.file("word/document.xml", documentXml);
  return zip.generateAsync({ compression: "DEFLATE", type: "nodebuffer" });
}
