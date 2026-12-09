import { readFile } from "node:fs/promises";
import mammoth from "mammoth";
import { parse, type DefaultTreeAdapterTypes } from "parse5";
import { escapeHtml } from "@agent/core";
import type { OfficeDocxPreview } from "@agent/protocol";
import type { DocxBlockInput, DocxEditOperation } from "./office-types.js";
import {
  appendRelationshipEntry,
  ensureContentTypeOverride,
  escapeXml,
  extractAttributeMap,
  imageMimeTypeForExt,
  loadSafeOfficeZip,
  MAX_PREVIEW_EMBEDDED_IMAGE_BYTES,
  MAX_PREVIEW_TOTAL_IMAGE_BYTES,
  nextRelationshipId,
  normalizeHexColor,
  resolveZipTargetPath,
  stripXmlTags,
  type OfficeImageResolver,
} from "./office-xml.js";
import { DOCX_NUMBERING_XML, renderDocxBlocksXml, type DocxRenderContext } from "./ooxml-docx-builder.js";
import {
  applyDocxStyleParagraphs,
  applyDocxStyleTableCells,
  applyDocxUpdatePageSetup,
} from "./ooxml-docx-style-edits.js";

const ALLOWED_HTML_TAGS = new Set([
  "a", "b", "blockquote", "br", "code", "div", "em", "h1", "h2", "h3", "h4", "h5", "h6",
  "hr", "i", "img", "li", "ol", "p", "pre", "s", "span", "strong", "table", "tbody", "td", "th", "thead", "tr", "u", "ul",
]);
const SKIPPED_HTML_TAGS = new Set(["script", "style", "iframe", "object", "embed", "svg"]);
const ALLOWED_CLASS_NAMES = new Set(["docx-title", "docx-subtitle", "docx-callout", "docx-divider", "docx-page-break"]);
const SAFE_DATA_IMAGE_URL = /^data:image\/(?:png|jpeg|jpg|gif|webp|bmp);base64,[A-Za-z0-9+/=\s]+$/iu;
const ALLOWED_CSS_PROPS = new Set([
  "background-color", "border", "border-bottom", "border-color", "border-left",
  "color", "font-family", "font-size", "font-style", "font-weight",
  "line-height", "margin-bottom", "margin-top", "padding", "padding-left",
  "text-align", "text-decoration", "text-indent", "vertical-align", "width",
]);

export type { DocxBlockInput } from "./office-types.js";
export { buildDocxBuffer } from "./ooxml-docx-builder.js";

export type DocxStructuredContent = {
  headings: string[];
  paragraphs: string[];
  plainText: string;
  tables: string[][][];
};

function isElementNode(node: DefaultTreeAdapterTypes.Node): node is DefaultTreeAdapterTypes.Element {
  return "tagName" in node;
}

function isTextNode(node: DefaultTreeAdapterTypes.Node): node is DefaultTreeAdapterTypes.TextNode {
  return node.nodeName === "#text" && "value" in node;
}

function sanitizeHref(raw: string | undefined): string | null {
  if (raw === undefined) return null;
  const trimmed = raw.trim();
  return /^https?:\/\//iu.test(trimmed) ? trimmed : null;
}

function sanitizeImageSrc(raw: string | undefined): string | null {
  if (raw === undefined) return null;
  const trimmed = raw.trim();
  return SAFE_DATA_IMAGE_URL.test(trimmed) ? trimmed.replace(/\s+/gu, "") : null;
}

function sanitizeSpanAttr(raw: string | undefined): number | null {
  if (raw === undefined) return null;
  const parsed = Number.parseInt(raw.trim(), 10);
  return Number.isInteger(parsed) && parsed >= 2 && parsed <= 50 ? parsed : null;
}

function sanitizeStyleAttr(raw: string | undefined): string | null {
  if (raw === undefined) return null;
  const safeDecls: string[] = [];
  for (const decl of raw.split(";")) {
    const colon = decl.indexOf(":");
    if (colon <= 0) continue;
    const prop = decl.slice(0, colon).trim().toLowerCase();
    const val = decl.slice(colon + 1).trim();
    if (!ALLOWED_CSS_PROPS.has(prop) || val.length === 0 || val.length > 160) continue;
    if (/url\s*\(|expression\s*\(|javascript:|vbscript:|@import|<|>/iu.test(val)) continue;
    safeDecls.push(`${prop}: ${val}`);
  }
  return safeDecls.length > 0 ? safeDecls.join("; ") : null;
}

export function sanitizeDocxHtml(rawHtml: string): {
  headings: string[];
  html: string;
  stats: { paragraphs: number; tables: number };
} {
  const parsed = parse(rawHtml);
  const headings: string[] = [];
  const stats = { paragraphs: 0, tables: 0 };
  const html = serializeSanitizedNode(parsed, headings, stats);
  return { headings, html, stats };
}

function serializeSanitizedNode(
  node: DefaultTreeAdapterTypes.Node,
  headings: string[],
  stats: { paragraphs: number; tables: number },
): string {
  if (isTextNode(node)) return escapeHtml(node.value);
  if (!isElementNode(node)) {
    return "childNodes" in node
      ? (node.childNodes as DefaultTreeAdapterTypes.Node[]).map((c) => serializeSanitizedNode(c, headings, stats)).join("")
      : "";
  }
  const tag = node.tagName.toLowerCase();
  if (SKIPPED_HTML_TAGS.has(tag)) return "";
  if (tag === "img") {
    const safeSrc = sanitizeImageSrc(node.attrs.find((a) => a.name.toLowerCase() === "src")?.value);
    if (safeSrc === null) return "";
    const rawAlt = node.attrs.find((a) => a.name.toLowerCase() === "alt")?.value?.slice(0, 300) ?? "";
    return `<img src="${escapeHtml(safeSrc)}"${rawAlt.length > 0 ? ` alt="${escapeHtml(rawAlt)}"` : ""} />`;
  }
  if (tag === "br") return "<br />";
  if (tag === "hr") {
    const cls = (node.attrs.find((a) => a.name.toLowerCase() === "class")?.value ?? "")
      .split(/\s+/u).filter((name) => ALLOWED_CLASS_NAMES.has(name));
    return `<hr${cls.length > 0 ? ` class="${cls.join(" ")}"` : ""} />`;
  }
  const inner = node.childNodes.map((child) => serializeSanitizedNode(child, headings, stats)).join("");
  if (!ALLOWED_HTML_TAGS.has(tag)) return inner;
  if (/^h[1-6]$/u.test(tag)) {
    const headingText = inner.replace(/<[^>]+>/gu, "").trim();
    if (headingText.length > 0) headings.push(headingText);
  } else if (tag === "p") {
    stats.paragraphs += 1;
  } else if (tag === "table") {
    stats.tables += 1;
  }
  if (tag === "a") {
    const safeHref = sanitizeHref(node.attrs.find((a) => a.name.toLowerCase() === "href")?.value);
    return safeHref === null ? inner : `<a href="${escapeHtml(safeHref)}" target="_blank" rel="noopener noreferrer">${inner}</a>`;
  }
  const attrs: string[] = [];
  const classNames = (node.attrs.find((a) => a.name.toLowerCase() === "class")?.value ?? "")
    .split(/\s+/u).filter((name) => ALLOWED_CLASS_NAMES.has(name));
  if (classNames.length > 0) attrs.push(` class="${classNames.join(" ")}"`);
  if (tag === "td" || tag === "th") {
    const colspan = sanitizeSpanAttr(node.attrs.find((a) => a.name.toLowerCase() === "colspan")?.value);
    const rowspan = sanitizeSpanAttr(node.attrs.find((a) => a.name.toLowerCase() === "rowspan")?.value);
    if (colspan !== null) attrs.push(` colspan="${colspan}"`);
    if (rowspan !== null) attrs.push(` rowspan="${rowspan}"`);
  }
  const safeStyle = sanitizeStyleAttr(node.attrs.find((a) => a.name.toLowerCase() === "style")?.value);
  if (safeStyle !== null) attrs.push(` style="${escapeHtml(safeStyle)}"`);
  return `<${tag}${attrs.join("")}>${inner}</${tag}>`;
}

async function renderOoxmlDocxToHtml(buffer: Buffer): Promise<{
  footer?: string;
  header?: string;
  html: string;
  orientation: "portrait" | "landscape";
}> {
  const zip = await loadSafeOfficeZip(buffer);
  const docXml = await (zip.file("word/document.xml")?.async("string") ?? Promise.resolve(""));
  const relsXml = await (zip.file("word/_rels/document.xml.rels")?.async("string") ?? Promise.resolve(""));
  const numberingXml = await (zip.file("word/numbering.xml")?.async("string") ?? Promise.resolve(""));

  const relById = new Map<string, { target: string; type: string }>();
  for (const m of relsXml.matchAll(/<Relationship\b([^>]*?)\/?>/gu)) {
    const a = extractAttributeMap(m[1] ?? "");
    const id = a.get("Id");
    const target = a.get("Target");
    if (id && target) relById.set(id, { target, type: a.get("Type") ?? "" });
  }

  const decimalNumIds = new Set<string>();
  const abstractFmt = new Map<string, string>();
  for (const am of numberingXml.matchAll(/<w:abstractNum\b([^>]*)>([\s\S]*?)<\/w:abstractNum>/gu)) {
    const id = extractAttributeMap(am[1] ?? "").get("w:abstractNumId");
    const fmt = /<w:numFmt\b[^>]*w:val="([^"]+)"/iu.exec(am[2] ?? "")?.[1];
    if (id && fmt) abstractFmt.set(id, fmt);
  }
  for (const nm of numberingXml.matchAll(/<w:num\b([^>]*)>([\s\S]*?)<\/w:num>/gu)) {
    const id = extractAttributeMap(nm[1] ?? "").get("w:numId");
    const absId = /<w:abstractNumId\b[^>]*w:val="([^"]+)"/iu.exec(nm[2] ?? "")?.[1];
    if (id && absId && abstractFmt.get(absId) !== "bullet") decimalNumIds.add(id);
  }

  const orientation: "portrait" | "landscape" = /<w:pgSz\b[^>]*w:orient="landscape"/iu.test(docXml) ? "landscape" : "portrait";
  let header: string | undefined;
  let footer: string | undefined;
  for (const ref of relById.values()) {
    if (header === undefined && ref.type.includes("/header")) {
      const xml = await (zip.file(resolveZipTargetPath("word", ref.target))?.async("string") ?? Promise.resolve(""));
      const txt = stripXmlTags(xml).trim();
      if (txt.length > 0) header = txt;
    } else if (footer === undefined && ref.type.includes("/footer")) {
      const xml = await (zip.file(resolveZipTargetPath("word", ref.target))?.async("string") ?? Promise.resolve(""));
      const txt = stripXmlTags(xml.replace(/<w:fldSimple[^>]*w:instr="PAGE"[^>]*\/>/giu, "1")).trim();
      if (txt.length > 0) footer = txt;
    }
  }

  const imageDataUrlCache = new Map<string, string>();
  let totalImageBytes = 0;
  const resolveEmbedImage = async (rId: string): Promise<string | null> => {
    if (imageDataUrlCache.has(rId)) return imageDataUrlCache.get(rId) ?? null;
    const rel = relById.get(rId);
    if (!rel) return null;
    const entry = zip.file(resolveZipTargetPath("word", rel.target));
    if (!entry) return null;
    const bytes = await entry.async("nodebuffer");
    if (bytes.byteLength > MAX_PREVIEW_EMBEDDED_IMAGE_BYTES || totalImageBytes + bytes.byteLength > MAX_PREVIEW_TOTAL_IMAGE_BYTES) {
      return null;
    }
    const ext = rel.target.split(".").at(-1) ?? "";
    const mime = imageMimeTypeForExt(ext);
    if (mime === null) return null;
    totalImageBytes += bytes.byteLength;
    const url = `data:${mime};base64,${bytes.toString("base64")}`;
    imageDataUrlCache.set(rId, url);
    return url;
  };

  const renderRuns = async (fragment: string): Promise<string> => {
    const out: string[] = [];
    const tokenPattern = /<w:hyperlink\b([^>]*)>([\s\S]*?)<\/w:hyperlink>|<w:r\b[^>]*>([\s\S]*?)<\/w:r>/gu;
    for (const m of fragment.matchAll(tokenPattern)) {
      if (m[1] !== undefined) {
        const rId = extractAttributeMap(m[1]).get("r:id");
        const href = rId ? relById.get(rId)?.target : undefined;
        const inner = await renderRuns(m[2] ?? "");
        out.push(href ? `<a href="${escapeHtml(href)}">${inner}</a>` : inner);
        continue;
      }
      const rXml = m[3] ?? "";
      const embedId = /<a:blip\b[^>]*r:embed="([^"]+)"/iu.exec(rXml)?.[1];
      if (embedId !== undefined) {
        const src = await resolveEmbedImage(embedId);
        if (src !== null) out.push(`<img src="${src}" alt="image" />`);
        continue;
      }
      const hasBr = /<w:br\b(?![^>]*w:type="page")/iu.test(rXml);
      const rawText = [...rXml.matchAll(/<w:t(?:\s[^>]*)?>([\s\S]*?)<\/w:t>/gu)]
        .map((t) => stripXmlTags(t[1] ?? ""))
        .join("");
      if (rawText.length === 0 && !hasBr) continue;
      const rPr = /<w:rPr\b[^>]*>([\s\S]*?)<\/w:rPr>/u.exec(rXml)?.[1] ?? "";
      const styles: string[] = [];
      if (/<w:b\b(?![^>]*w:val="0")/iu.test(rPr)) styles.push("font-weight: 700");
      if (/<w:i\b(?![^>]*w:val="0")/iu.test(rPr)) styles.push("font-style: italic");
      const hasU = /<w:u\b(?![^>]*w:val="none")/iu.test(rPr);
      const hasStrike = /<w:strike\b(?![^>]*w:val="0")/iu.test(rPr);
      if (hasU || hasStrike) {
        styles.push(`text-decoration: ${[hasU ? "underline" : "", hasStrike ? "line-through" : ""].filter(Boolean).join(" ")}`);
      }
      const color = normalizeHexColor(/<w:color\b[^>]*w:val="([^"]+)"/iu.exec(rPr)?.[1]);
      if (color !== null) styles.push(`color: #${color}`);
      const hi = normalizeHexColor(/<w:shd\b[^>]*w:fill="([^"]+)"/iu.exec(rPr)?.[1]);
      if (hi !== null) styles.push(`background-color: #${hi}`);
      const szMatch = /<w:sz\b[^>]*w:val="(\d+)"/iu.exec(rPr)?.[1];
      if (szMatch !== undefined) {
        const pt = Number.parseInt(szMatch, 10) / 2;
        if (pt >= 8 && pt <= 48 && Math.abs(pt - 11) >= 1) styles.push(`font-size: ${Math.round(pt * 1.333)}px`);
      }
      let htmlChunk = styles.length > 0 && rawText.length > 0
        ? `<span style="${styles.join("; ")}">${escapeHtml(rawText)}</span>`
        : escapeHtml(rawText);
      if (hasBr) htmlChunk += "<br />";
      out.push(htmlChunk);
    }
    return out.join("");
  };

  const renderParagraph = async (pXml: string): Promise<{ html: string; listTag: "ul" | "ol" | null }> => {
    if (/<w:br\b[^>]*w:type="page"/iu.test(pXml) && stripXmlTags(pXml).trim().length === 0) {
      return { html: '<hr class="docx-page-break" />', listTag: null };
    }
    const pPr = /<w:pPr\b[^>]*>([\s\S]*?)<\/w:pPr>/u.exec(pXml)?.[1] ?? "";
    if (/<w:bottom\b/iu.test(pPr) && stripXmlTags(pXml).trim().length === 0) {
      const bColor = normalizeHexColor(/<w:bottom\b[^>]*w:color="([^"]+)"/iu.exec(pPr)?.[1]) ?? "CBD5E1";
      return { html: `<hr class="docx-divider" style="border-color: #${bColor}" />`, listTag: null };
    }
    const bodyWithoutPr = pXml.replace(/<w:pPr\b[^>]*>[\s\S]*?<\/w:pPr>/u, "");
    const inner = await renderRuns(bodyWithoutPr);
    if (inner.length === 0) return { html: "", listTag: null };

    const pStyle = /<w:pStyle\b[^>]*w:val="([^"]+)"/iu.exec(pPr)?.[1] ?? "";
    const jc = /<w:jc\b[^>]*w:val="([^"]+)"/iu.exec(pPr)?.[1];
    const pFill = normalizeHexColor(/<w:shd\b[^>]*w:fill="([^"]+)"/iu.exec(pPr)?.[1]);
    const leftBorder = /<w:pBdr\b[^>]*>[\s\S]*?<w:left\b([^>]*)\/?>/iu.exec(pPr)?.[1];
    const firstChars = /<w:ind\b[^>]*w:firstLineChars="(\d+)"/iu.exec(pPr)?.[1];
    const pStyles: string[] = [];
    if (jc) pStyles.push(`text-align: ${jc === "both" ? "justify" : jc}`);
    if (firstChars) pStyles.push(`text-indent: ${(Number.parseInt(firstChars, 10) / 100).toFixed(1)}em`);
    if (pFill !== null) pStyles.push(`background-color: #${pFill}`);

    if (leftBorder !== undefined) {
      const bColor = normalizeHexColor(extractAttributeMap(leftBorder).get("w:color")) ?? "2563EB";
      pStyles.push(`border-left: 3px solid #${bColor}`, "padding: 8px 12px");
      return { html: `<blockquote class="docx-callout" style="${pStyles.join("; ")}">${inner}</blockquote>`, listTag: null };
    }

    const numId = /<w:numId\b[^>]*w:val="([^"]+)"/iu.exec(pPr)?.[1];
    if (numId !== undefined && numId !== "0") {
      const listTag = decimalNumIds.has(numId) ? "ol" : "ul";
      return { html: `<li>${inner}</li>`, listTag };
    }

    const styleAttr = pStyles.length > 0 ? ` style="${pStyles.join("; ")}"` : "";
    if (/^title$/iu.test(pStyle)) return { html: `<h1 class="docx-title"${styleAttr}>${inner}</h1>`, listTag: null };
    if (/^subtitle$/iu.test(pStyle)) return { html: `<p class="docx-subtitle"${styleAttr}>${inner}</p>`, listTag: null };
    const hMatch = /^heading([1-6])$/iu.exec(pStyle);
    if (hMatch !== null) return { html: `<h${hMatch[1]}${styleAttr}>${inner}</h${hMatch[1]}>`, listTag: null };
    return { html: `<p${styleAttr}>${inner}</p>`, listTag: null };
  };

  const renderTable = async (tblXml: string): Promise<string> => {
    const trs: string[] = [];
    const rowMatches = [...tblXml.matchAll(/<w:tr\b[^>]*>([\s\S]*?)<\/w:tr>/gu)];
    const pendingRowSpans: Array<Array<{ html: string; colSpan: number; rowSpan: number; style: string; tag: "th" | "td" } | null>> = [];
    for (let rIdx = 0; rIdx < rowMatches.length; rIdx += 1) {
      const rowXml = rowMatches[rIdx]?.[1] ?? "";
      const isHdr = rIdx === 0 && /<w:tblHeader\b/iu.test(rowXml);
      const rowCells: Array<{ html: string; colSpan: number; rowSpan: number; style: string; tag: "th" | "td" } | null> = [];
      let colIdx = 0;
      for (const tcMatch of rowXml.matchAll(/<w:tc\b[^>]*>([\s\S]*?)<\/w:tc>/gu)) {
        const tcXml = tcMatch[1] ?? "";
        const tcPr = /<w:tcPr\b[^>]*>([\s\S]*?)<\/w:tcPr>/u.exec(tcXml)?.[1] ?? "";
        const colSpan = Math.max(1, Number.parseInt(/<w:gridSpan\b[^>]*w:val="(\d+)"/iu.exec(tcPr)?.[1] ?? "1", 10));
        const vMergeMatch = /<w:vMerge\b([^>]*)\/?>/iu.exec(tcPr);
        const isVMergeContinue = vMergeMatch !== null && !/w:val="restart"/iu.test(vMergeMatch[1] ?? "");
        if (isVMergeContinue) {
          for (let prev = rIdx - 1; prev >= 0; prev -= 1) {
            const up = pendingRowSpans[prev]?.[colIdx];
            if (up) { up.rowSpan += 1; break; }
          }
          for (let k = 0; k < colSpan; k += 1) rowCells[colIdx + k] = null;
          colIdx += colSpan;
          continue;
        }
        const fill = normalizeHexColor(/<w:shd\b[^>]*w:fill="([^"]+)"/iu.exec(tcPr)?.[1]);
        const tcBody = tcXml.replace(/<w:tcPr\b[^>]*>[\s\S]*?<\/w:tcPr>/u, "");
        const cellParagraphs: string[] = [];
        for (const pM of tcBody.matchAll(/<w:p\b[^>]*>([\s\S]*?)<\/w:p>/gu)) {
          const rendered = await renderRuns((pM[1] ?? "").replace(/<w:pPr\b[^>]*>[\s\S]*?<\/w:pPr>/u, ""));
          if (rendered.length > 0) cellParagraphs.push(rendered);
        }
        const firstJc = /<w:jc\b[^>]*w:val="([^"]+)"/iu.exec(tcBody)?.[1];
        const tdStyles: string[] = [];
        if (fill !== null) tdStyles.push(`background-color: #${fill}`);
        if (firstJc) tdStyles.push(`text-align: ${firstJc === "both" ? "justify" : firstJc}`);
        const cellEntry: { colSpan: number; html: string; rowSpan: number; style: string; tag: "th" | "td" } = {
          colSpan,
          html: cellParagraphs.join("<br />"),
          rowSpan: 1,
          style: tdStyles.join("; "),
          tag: isHdr ? "th" : "td",
        };
        rowCells[colIdx] = cellEntry;
        colIdx += colSpan;
      }
      pendingRowSpans.push(rowCells);
    }
    for (const row of pendingRowSpans) {
      const tds = row.filter((c): c is NonNullable<typeof c> => c !== null).map((c) => {
        const attrs = [
          c.colSpan > 1 ? `colspan="${c.colSpan}"` : "",
          c.rowSpan > 1 ? `rowspan="${c.rowSpan}"` : "",
          c.style.length > 0 ? `style="${c.style}"` : "",
        ].filter(Boolean).join(" ");
        return `<${c.tag}${attrs.length > 0 ? ` ${attrs}` : ""}>${c.html}</${c.tag}>`;
      });
      trs.push(`<tr>${tds.join("")}</tr>`);
    }
    return `<table><tbody>${trs.join("")}</tbody></table>`;
  };

  const bodyXml = /<w:body\b[^>]*>([\s\S]*?)<\/w:body>/u.exec(docXml)?.[1] ?? docXml;
  const htmlBlocks: string[] = [];
  let activeList: "ul" | "ol" | null = null;
  const flushList = (): void => {
    if (activeList !== null) { htmlBlocks.push(`</${activeList}>`); activeList = null; }
  };

  for (const m of bodyXml.matchAll(/<w:tbl(?:\s+[^>]*[^/])?>([\s\S]*?)<\/w:tbl>|<w:p(?:\s+[^>]*[^/])?>([\s\S]*?)<\/w:p>/gu)) {
    if (m[1] !== undefined) {
      flushList();
      htmlBlocks.push(await renderTable(m[1]));
      continue;
    }
    const { html, listTag } = await renderParagraph(m[2] ?? "");
    if (html.length === 0) continue;
    if (listTag !== null) {
      if (activeList !== listTag) { flushList(); activeList = listTag; htmlBlocks.push(`<${listTag}>`); }
      htmlBlocks.push(html);
    } else {
      flushList();
      htmlBlocks.push(html);
    }
  }
  flushList();

  return {
    ...(footer === undefined ? {} : { footer }),
    ...(header === undefined ? {} : { header }),
    html: htmlBlocks.join(""),
    orientation,
  };
}

export async function readDocxPreview(
  filePath: string,
  meta: { byteLength: number; name: string; path: string; projectId: string },
): Promise<OfficeDocxPreview> {
  const fileBuffer = await readFile(filePath);
  const [renderedOoxml, textResult] = await Promise.all([
    renderOoxmlDocxToHtml(fileBuffer).catch(() => null),
    mammoth.extractRawText({ path: filePath }),
  ]);
  let rawHtml = renderedOoxml?.html ?? "";
  let warnings: string[] = [];
  if (rawHtml.trim().length === 0) {
    const fallback = await mammoth.convertToHtml(
      { path: filePath },
      { styleMap: ["p[style-name='Title'] => h1.docx-title:fresh", "p[style-name='Subtitle'] => p.docx-subtitle:fresh"] },
    );
    rawHtml = fallback.value;
    warnings = fallback.messages.slice(0, 10).map((item) => item.message);
  }
  const sanitized = sanitizeDocxHtml(rawHtml);
  const plainText = textResult.value.trim();
  const words = plainText.length === 0 ? 0 : plainText.split(/\s+/u).length;
  return {
    byteLength: meta.byteLength,
    ...(renderedOoxml?.footer === undefined ? {} : { footer: renderedOoxml.footer }),
    ...(renderedOoxml?.header === undefined ? {} : { header: renderedOoxml.header }),
    headings: sanitized.headings.slice(0, 80),
    html: sanitized.html,
    kind: "docx",
    name: meta.name,
    ...(renderedOoxml?.orientation === undefined ? {} : { orientation: renderedOoxml.orientation }),
    path: meta.path,
    plainTextPreview: plainText.slice(0, 8_000),
    projectId: meta.projectId,
    stats: { paragraphs: sanitized.stats.paragraphs, tables: sanitized.stats.tables, words },
    warnings,
  };
}

export async function readDocxStructured(buffer: Buffer): Promise<DocxStructuredContent> {
  const zip = await loadSafeOfficeZip(buffer);
  const docEntry = zip.file("word/document.xml");
  if (docEntry === null) throw new Error("无效的 DOCX 文件：缺少 word/document.xml。");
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
  for (const pMatch of xml.matchAll(/<w:p(?:\s+[^>]*[^/])?>([\s\S]*?)<\/w:p>/gu)) {
    const pXml = pMatch[1] ?? "";
    const text = stripXmlTags(pXml).trim();
    if (text.length === 0) continue;
    paragraphs.push(text);
    const styleMatch = /<w:pStyle\b[^>]*w:val="([^"]+)"/iu.exec(pXml);
    if (styleMatch !== null && /^heading\d|title/iu.test(styleMatch[1] ?? "")) headings.push(text);
  }
  return { headings, paragraphs, plainText: paragraphs.join("\n\n"), tables };
}

function replaceTextInParagraphRuns(pXml: string, search: string, replaceWith: string, replaceAll: boolean): { changed: number; xml: string } {
  const plain = stripXmlTags(pXml);
  if (!plain.includes(search)) return { changed: 0, xml: pXml };
  let count = 0;
  // First try single-run replacement to keep exact inline formatting on adjacent runs.
  let xml = pXml.replace(/<w:t(?:\s[^>]*)?>([\s\S]*?)<\/w:t>/gu, (full, inner: string) => {
    const decoded = stripXmlTags(inner);
    if (!decoded.includes(search) || (!replaceAll && count > 0)) return full;
    const next = replaceAll ? decoded.split(search).join(replaceWith) : decoded.replace(search, replaceWith);
    count += replaceAll ? decoded.split(search).length - 1 : 1;
    return `<w:t xml:space="preserve">${escapeXml(next)}</w:t>`;
  });
  if (count > 0) return { changed: count, xml };
  // Cross-run fallback: coalesce text into first run keeping its <w:rPr>.
  const firstRunPr = /<w:rPr\b[^>]*>[\s\S]*?<\/w:rPr>/u.exec(pXml)?.[0] ?? "";
  const pPr = /<w:pPr\b[^>]*>[\s\S]*?<\/w:pPr>/u.exec(pXml)?.[0] ?? "";
  const nextPlain = replaceAll ? plain.split(search).join(replaceWith) : plain.replace(search, replaceWith);
  xml = `${pPr}<w:r>${firstRunPr}<w:t xml:space="preserve">${escapeXml(nextPlain)}</w:t></w:r>`;
  return { changed: 1, xml };
}

export async function appendDocxBlocksToBuffer(
  existingBuffer: Buffer,
  blocks: readonly DocxBlockInput[],
  resolveImage?: OfficeImageResolver,
): Promise<Buffer> {
  return (await editDocxBuffer(existingBuffer, [{ blocks: [...blocks], type: "append_blocks" }], resolveImage)).buffer;
}

export async function editDocxBuffer(
  existingBuffer: Buffer,
  operations: readonly DocxEditOperation[],
  resolveImage?: OfficeImageResolver,
): Promise<{ appliedOperations: number; buffer: Buffer }> {
  const zip = await loadSafeOfficeZip(existingBuffer);
  const docFile = zip.file("word/document.xml");
  if (docFile === null) throw new Error("无效的 DOCX 文件：缺少 word/document.xml。");
  let docXml = await docFile.async("string");
  let docRelsXml = await (zip.file("word/_rels/document.xml.rels")?.async("string")
    ?? Promise.resolve('<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"></Relationships>'));
  let contentTypesXml = await (zip.file("[Content_Types].xml")?.async("string") ?? Promise.resolve(""));

  const context: DocxRenderContext = {
    contentTypesXml,
    docRelsXml,
    hasNumbering: zip.file("word/numbering.xml") !== null,
    maxWidthPx: /<w:pgSz\b[^>]*w:orient="landscape"/iu.test(docXml) ? 820 : 560,
    nextDocPrId: 100,
    nextImageNum: Object.keys(zip.files).filter((n) => n.startsWith("word/media/")).length + 1,
    resolveImage,
    zip,
  };

  let applied = 0;
  for (const op of operations) {
    if (op.type === "replace_text") {
      let replaced = 0;
      docXml = docXml.replace(/<w:p(\s+[^>]*[^/])?>([\s\S]*?)<\/w:p>/gu, (full, attrs: string | undefined, inner: string) => {
        if (!op.all && replaced > 0) return full;
        const res = replaceTextInParagraphRuns(inner, op.search, op.replaceWith, op.all);
        if (res.changed > 0) {
          replaced += res.changed;
          return `<w:p${attrs ?? ""}>${res.xml}</w:p>`;
        }
        return full;
      });
      if (replaced > 0) applied += 1;
    } else if (op.type === "append_blocks") {
      const rendered = (await renderDocxBlocksXml(op.blocks, context)).join("");
      docXml = /<w:sectPr\b/iu.test(docXml)
        ? docXml.replace(/<w:sectPr\b/iu, `${rendered}<w:sectPr`)
        : docXml.replace("</w:body>", `${rendered}</w:body>`);
      applied += 1;
    } else if (op.type === "insert_after_text") {
      const rendered = (await renderDocxBlocksXml(op.blocks, context)).join("");
      let inserted = false;
      docXml = docXml.replace(/<w:p(?:\s+[^>]*[^/])?>([\s\S]*?)<\/w:p>/gu, (full) => {
        if (!inserted && stripXmlTags(full).includes(op.anchorText)) {
          inserted = true;
          return `${full}${rendered}`;
        }
        return full;
      });
      if (inserted) applied += 1;
    } else if (op.type === "delete_paragraph") {
      let deleted = false;
      docXml = docXml.replace(/<w:p(?:\s+[^>]*[^/])?>([\s\S]*?)<\/w:p>/gu, (full) => {
        if (!deleted && stripXmlTags(full).includes(op.matchText)) {
          deleted = true;
          return "";
        }
        return full;
      });
      if (deleted) applied += 1;
    } else if (op.type === "update_table_cell") {
      let tIdx = -1;
      let updated = false;
      docXml = docXml.replace(/<w:tbl\b[^>]*>[\s\S]*?<\/w:tbl>/gu, (tblFull) => {
        tIdx += 1;
        if (tIdx !== op.tableIndex) return tblFull;
        let rIdx = -1;
        return tblFull.replace(/<w:tr\b[^>]*>[\s\S]*?<\/w:tr>/gu, (trFull) => {
          rIdx += 1;
          if (rIdx !== op.rowIndex) return trFull;
          let cIdx = -1;
          return trFull.replace(/<w:tc\b([^>]*)>([\s\S]*?)<\/w:tc>/gu, (tcFull, tcAttrs: string, tcInner: string) => {
            cIdx += 1;
            if (cIdx !== op.colIndex) return tcFull;
            updated = true;
            const tcPr = /<w:tcPr\b[^>]*>[\s\S]*?<\/w:tcPr>/u.exec(tcInner)?.[0] ?? "";
            const rPr = /<w:rPr\b[^>]*>[\s\S]*?<\/w:rPr>/u.exec(tcInner)?.[0] ?? "";
            return `<w:tc${tcAttrs}>${tcPr}<w:p><w:r>${rPr}<w:t xml:space="preserve">${escapeXml(op.text)}</w:t></w:r></w:p></w:tc>`;
          });
        });
      });
      if (updated) applied += 1;
    } else if (op.type === "style_paragraphs") {
      const styled = applyDocxStyleParagraphs(docXml, op);
      docXml = styled.xml;
      if (styled.applied) applied += 1;
    } else if (op.type === "style_table_cells") {
      const styled = applyDocxStyleTableCells(docXml, op);
      docXml = styled.xml;
      if (styled.applied) applied += 1;
    } else if (op.type === "update_page_setup") {
      const styled = applyDocxUpdatePageSetup(docXml, op);
      docXml = styled.xml;
      if (styled.applied) applied += 1;
    }
  }

  docRelsXml = context.docRelsXml;
  contentTypesXml = context.contentTypesXml;
  if (context.hasNumbering && zip.file("word/numbering.xml") === null) {
    zip.file("word/numbering.xml", DOCX_NUMBERING_XML);
    contentTypesXml = ensureContentTypeOverride(
      contentTypesXml,
      "/word/numbering.xml",
      "application/vnd.openxmlformats-officedocument.wordprocessingml.numbering+xml",
    );
    if (!docRelsXml.includes("numbering.xml")) {
      docRelsXml = appendRelationshipEntry(
        docRelsXml,
        nextRelationshipId(docRelsXml),
        "http://schemas.openxmlformats.org/officeDocument/2006/relationships/numbering",
        "numbering.xml",
      );
    }
  }
  zip.file("word/document.xml", docXml);
  zip.file("word/_rels/document.xml.rels", docRelsXml);
  if (contentTypesXml.length > 0) zip.file("[Content_Types].xml", contentTypesXml);
  return { appliedOperations: applied, buffer: await zip.generateAsync({ compression: "DEFLATE", type: "nodebuffer" }) };
}
