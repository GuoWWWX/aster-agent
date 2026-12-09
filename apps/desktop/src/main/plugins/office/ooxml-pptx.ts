import type {
  OfficePptxSlidePreview,
  OfficePptxTableCell,
  OfficePptxTextParagraph,
  OfficePptxTextRun,
  OfficePptxVisualElement,
} from "@agent/protocol";
import type { PptxEditOperation, PptxSlideInput, PptxThemeInput } from "./office-types.js";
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
  resolveZipTargetPath,
  stripXmlTags,
  type OfficeImageResolver,
} from "./office-xml.js";
import {
  buildSingleSlidePackage,
  resolvePptxTheme,
  SLIDE_HEIGHT_EMU,
  SLIDE_WIDTH_EMU,
  type PptxRenderContext,
} from "./ooxml-pptx-builder.js";
import {
  applyPptxStyleSlide,
  applyPptxStyleText,
  applyPptxUpdateShapeStyle,
} from "./ooxml-pptx-style-edits.js";

export type { PptxSlideInput } from "./office-types.js";
export { buildPptxBuffer } from "./ooxml-pptx-builder.js";

function extractParagraphsFromXml(xml: string): string[] {
  const paragraphs: string[] = [];
  for (const pMatch of xml.matchAll(/<a:p(?:\s+[^>]*[^/])?>([\s\S]*?)<\/a:p>/gu)) {
    const text = [...(pMatch[1] ?? "").matchAll(/<a:t(?:\s[^>]*)?>([\s\S]*?)<\/a:t>/gu)]
      .map((t) => stripXmlTags(t[1] ?? ""))
      .join("")
      .trim();
    if (text.length > 0) paragraphs.push(text);
  }
  return paragraphs;
}

function extractRichParagraphs(txBodyXml: string): OfficePptxTextParagraph[] {
  const paragraphs: OfficePptxTextParagraph[] = [];
  for (const pMatch of txBodyXml.matchAll(/<a:p(?:\s+[^>]*[^/])?>([\s\S]*?)<\/a:p>/gu)) {
    const inner = pMatch[1] ?? "";
    const algn = /<a:pPr\b[^>]*algn="(l|ctr|r)"/iu.exec(inner)?.[1];
    const align = algn === "ctr" ? "center" : algn === "r" ? "right" : algn === "l" ? "left" : undefined;
    const runs: OfficePptxTextRun[] = [];
    for (const rMatch of inner.matchAll(/<a:r(?:\s+[^>]*[^/])?>([\s\S]*?)<\/a:r>/gu)) {
      const rXml = rMatch[1] ?? "";
      const text = [...rXml.matchAll(/<a:t(?:\s[^>]*)?>([\s\S]*?)<\/a:t>/gu)].map((t) => stripXmlTags(t[1] ?? "")).join("");
      if (text.length === 0) continue;
      const rPr = /<a:rPr\b([^>]*(?:>[\s\S]*?<\/a:rPr>|\/>))/u.exec(rXml)?.[1] ?? "";
      const bold = /\bb="1"/iu.test(rPr) || /\bb="true"/iu.test(rPr);
      const italic = /\bi="1"/iu.test(rPr) || /\bi="true"/iu.test(rPr);
      const szRaw = /\bsz="(\d+)"/iu.exec(rPr)?.[1];
      const fontSize = szRaw !== undefined ? Math.round(Number.parseInt(szRaw, 10) / 100) : undefined;
      const srgb = /<a:srgbClr\b[^>]*val="([0-9A-F]{6})"/iu.exec(rPr)?.[1];
      runs.push({
        ...(bold ? { bold: true } : {}),
        ...(srgb ? { color: `#${srgb.toUpperCase()}` } : {}),
        ...(fontSize !== undefined && fontSize >= 6 ? { fontSize } : {}),
        ...(italic ? { italic: true } : {}),
        text,
      });
    }
    if (runs.length > 0) paragraphs.push({ ...(align ? { align } : {}), runs });
  }
  return paragraphs;
}

function extractTablesFromSlide(xml: string): string[][][] {
  const tables: string[][][] = [];
  for (const tblMatch of xml.matchAll(/<a:tbl\b[^>]*>([\s\S]*?)<\/a:tbl>/gu)) {
    const rows: string[][] = [];
    for (const trMatch of (tblMatch[1] ?? "").matchAll(/<a:tr\b[^>]*>([\s\S]*?)<\/a:tr>/gu)) {
      const cells: string[] = [];
      for (const tcMatch of (trMatch[1] ?? "").matchAll(/<a:tc\b[^>]*>([\s\S]*?)<\/a:tc>/gu)) {
        cells.push(extractParagraphsFromXml(tcMatch[1] ?? "").join(" / "));
      }
      rows.push(cells);
    }
    tables.push(rows);
  }
  return tables;
}

function parseBoundsPct(xfrmXml: string, slideW: number, slideH: number): { h: number; w: number; x: number; y: number } | null {
  const offAttrs = extractAttributeMap(/<a:off\b([^>]*)\/?>/iu.exec(xfrmXml)?.[1] ?? "");
  const extAttrs = extractAttributeMap(/<a:ext\b([^>]*)\/?>/iu.exec(xfrmXml)?.[1] ?? "");
  const x = Number.parseFloat(offAttrs.get("x") ?? "");
  const y = Number.parseFloat(offAttrs.get("y") ?? "");
  const cx = Number.parseFloat(extAttrs.get("cx") ?? "");
  const cy = Number.parseFloat(extAttrs.get("cy") ?? "");
  if (![x, y, cx, cy].every(Number.isFinite) || cx <= 0 || cy <= 0) return null;
  const clamp = (v: number) => Math.max(0, Math.min(100, Number(v.toFixed(2))));
  return {
    h: clamp((cy / slideH) * 100),
    w: clamp((cx / slideW) * 100),
    x: clamp((x / slideW) * 100),
    y: clamp((y / slideH) * 100),
  };
}

function resolveSlideOrder(presentationXml: string, relsXml: string): string[] {
  const targetByRel = new Map<string, string>();
  for (const relMatch of relsXml.matchAll(/<Relationship\b([^>]*?)\/?>/gu)) {
    const attrs = extractAttributeMap(relMatch[1] ?? "");
    const id = attrs.get("Id");
    const target = attrs.get("Target");
    if (id !== undefined && target !== undefined) {
      targetByRel.set(id, resolveZipTargetPath("ppt", target));
    }
  }
  const ordered: string[] = [];
  for (const sldIdMatch of presentationXml.matchAll(/<p:sldId\b([^>]*?)\/?>/gu)) {
    const attrs = extractAttributeMap(sldIdMatch[1] ?? "");
    const rId = attrs.get("r:id");
    const target = rId === undefined ? undefined : targetByRel.get(rId);
    if (target !== undefined) ordered.push(target);
  }
  return ordered;
}

export async function readPptxSlides(
  buffer: Buffer,
  limits: { endSlide?: number; startSlide?: number } = {},
): Promise<OfficePptxSlidePreview[]> {
  const zip = await loadSafeOfficeZip(buffer);
  const presXml = await (zip.file("ppt/presentation.xml")?.async("string") ?? Promise.resolve(""));
  const relsXml = await (zip.file("ppt/_rels/presentation.xml.rels")?.async("string") ?? Promise.resolve(""));
  const sldSzAttrs = extractAttributeMap(/<p:sldSz\b([^>]*)\/?>/iu.exec(presXml)?.[1] ?? "");
  const slideW = Number.parseFloat(sldSzAttrs.get("cx") ?? "") || SLIDE_WIDTH_EMU;
  const slideH = Number.parseFloat(sldSzAttrs.get("cy") ?? "") || SLIDE_HEIGHT_EMU;

  let slidePaths = resolveSlideOrder(presXml, relsXml);
  if (slidePaths.length === 0) {
    slidePaths = Object.keys(zip.files)
      .filter((name) => /^ppt\/slides\/slide\d+\.xml$/iu.test(name))
      .sort((a, b) => a.localeCompare(b, undefined, { numeric: true }));
  }

  let totalImageBytes = 0;
  const slides: OfficePptxSlidePreview[] = [];

  for (let i = 0; i < slidePaths.length; i += 1) {
    const slideNumber = i + 1;
    if (limits.startSlide !== undefined && slideNumber < limits.startSlide) continue;
    if (limits.endSlide !== undefined && slideNumber > limits.endSlide) continue;
    const slidePath = slidePaths[i];
    if (slidePath === undefined) continue;
    const slideXml = await (zip.file(slidePath)?.async("string") ?? Promise.resolve(""));
    const bodyWithoutTables = slideXml.replace(/<a:tbl\b[^>]*>[\s\S]*?<\/a:tbl>/gu, "");
    const texts = extractParagraphsFromXml(bodyWithoutTables);
    const title = texts[0] ?? `幻灯片 ${slideNumber}`;
    const bodyTexts = texts.length > 1 ? texts.slice(1) : [];
    const tables = extractTablesFromSlide(slideXml);

    const fileName = slidePath.split("/").at(-1) ?? "";
    const slideRelXml = await (zip.file(`ppt/slides/_rels/${fileName}.rels`)?.async("string") ?? Promise.resolve(""));
    const relTargets = new Map<string, { target: string; type: string }>();
    let notes = "";
    for (const relMatch of slideRelXml.matchAll(/<Relationship\b([^>]*?)\/?>/gu)) {
      const attrs = extractAttributeMap(relMatch[1] ?? "");
      const id = attrs.get("Id");
      const rawTarget = attrs.get("Target");
      const type = attrs.get("Type") ?? "";
      if (id && rawTarget) relTargets.set(id, { target: rawTarget, type });
      if (type.includes("notesSlide") && rawTarget) {
        const notesXml = await (zip.file(resolveZipTargetPath("ppt/slides", rawTarget))?.async("string") ?? Promise.resolve(""));
        notes = extractParagraphsFromXml(notesXml).join("\n");
      }
    }

    const bgHex = /<p:bg\b[^>]*>[\s\S]*?<a:srgbClr\b[^>]*val="([0-9A-F]{6})"/iu.exec(slideXml)?.[1];
    const elements: OfficePptxVisualElement[] = [];
    const spTreeXml = /<p:spTree\b[^>]*>([\s\S]*?)<\/p:spTree>/u.exec(slideXml)?.[1] ?? slideXml;
    const elementPattern = /<p:sp(?:\s+[^>]*[^/])?>([\s\S]*?)<\/p:sp>|<p:pic(?:\s+[^>]*[^/])?>([\s\S]*?)<\/p:pic>|<p:graphicFrame(?:\s+[^>]*[^/])?>([\s\S]*?)<\/p:graphicFrame>/gu;

    for (const match of spTreeXml.matchAll(elementPattern)) {
      if (match[1] !== undefined) {
        const spXml = match[1];
        const spPr = /<p:spPr\b[^>]*>([\s\S]*?)<\/p:spPr>/u.exec(spXml)?.[1] ?? "";
        const bounds = parseBoundsPct(spPr, slideW, slideH);
        if (bounds === null) continue;
        const prst = extractAttributeMap(/<a:prstGeom\b([^>]*)>/iu.exec(spPr)?.[1] ?? "").get("prst");
        const shape = prst === "roundRect" || prst === "ellipse" || prst === "line" ? prst : "rect";
        const spPrNoLn = spPr.replace(/<a:ln\b[^>]*>[\s\S]*?<\/a:ln>/gu, "");
        const fillClr = /<a:solidFill\b[^>]*>\s*<a:srgbClr\b[^>]*val="([0-9A-F]{6})"/iu.exec(spPrNoLn)?.[1];
        const lnXml = /<a:ln\b([^>]*)>([\s\S]*?)<\/a:ln>/iu.exec(spPr);
        const lnClr = lnXml ? /<a:srgbClr\b[^>]*val="([0-9A-F]{6})"/iu.exec(lnXml[2] ?? "")?.[1] : undefined;
        const lnWidthEmu = lnXml ? Number.parseFloat(extractAttributeMap(lnXml[1] ?? "").get("w") ?? "12700") : 12700;
        const txBody = /<p:txBody\b[^>]*>([\s\S]*?)<\/p:txBody>/u.exec(spXml)?.[1] ?? "";
        const paragraphs = extractRichParagraphs(txBody);
        const anchor = /<a:bodyPr\b[^>]*anchor="(t|ctr|b)"/iu.exec(txBody)?.[1];
        const verticalAlign = anchor === "ctr" ? "middle" : anchor === "b" ? "bottom" : undefined;
        elements.push({
          ...(lnClr ? { borderColor: `#${lnClr.toUpperCase()}`, borderWidth: Math.max(1, Math.round(lnWidthEmu / 12700)) } : {}),
          ...(fillClr ? { fillColor: `#${fillClr.toUpperCase()}` } : {}),
          ...bounds,
          kind: "shape",
          ...(paragraphs.length > 0 ? { paragraphs } : {}),
          shape,
          ...(verticalAlign ? { verticalAlign } : {}),
        });
      } else if (match[2] !== undefined) {
        const picXml = match[2];
        const bounds = parseBoundsPct(/<p:spPr\b[^>]*>([\s\S]*?)<\/p:spPr>/u.exec(picXml)?.[1] ?? "", slideW, slideH);
        const embedId = /<a:blip\b[^>]*r:embed="([^"]+)"/iu.exec(picXml)?.[1];
        const rel = embedId ? relTargets.get(embedId) : undefined;
        if (bounds === null || rel === undefined) continue;
        const entry = zip.file(resolveZipTargetPath("ppt/slides", rel.target));
        if (entry === null) continue;
        const imgBuf = await entry.async("nodebuffer");
        if (imgBuf.byteLength > MAX_PREVIEW_EMBEDDED_IMAGE_BYTES || totalImageBytes + imgBuf.byteLength > MAX_PREVIEW_TOTAL_IMAGE_BYTES) {
          continue;
        }
        const mime = imageMimeTypeForExt(rel.target.split(".").at(-1) ?? "");
        if (mime === null) continue;
        totalImageBytes += imgBuf.byteLength;
        elements.push({ ...bounds, dataUrl: `data:${mime};base64,${imgBuf.toString("base64")}`, kind: "image" });
      } else if (match[3] !== undefined) {
        const gfXml = match[3];
        const bounds = parseBoundsPct(/<p:xfrm\b[^>]*>([\s\S]*?)<\/p:xfrm>/u.exec(gfXml)?.[1] ?? "", slideW, slideH);
        const tblXml = /<a:tbl\b[^>]*>([\s\S]*?)<\/a:tbl>/u.exec(gfXml)?.[1];
        if (bounds === null || tblXml === undefined) continue;
        const rows: OfficePptxTableCell[][] = [];
        for (const trMatch of tblXml.matchAll(/<a:tr\b[^>]*>([\s\S]*?)<\/a:tr>/gu)) {
          const cells: OfficePptxTableCell[] = [];
          for (const tcMatch of (trMatch[1] ?? "").matchAll(/<a:tc\b[^>]*>([\s\S]*?)<\/a:tc>/gu)) {
            const tcXml = tcMatch[1] ?? "";
            const rich = extractRichParagraphs(tcXml);
            const firstRun = rich[0]?.runs[0];
            const tcPr = /<a:tcPr\b[^>]*>([\s\S]*?)<\/a:tcPr>/u.exec(tcXml)?.[1] ?? "";
            const tcPrNoLines = tcPr.replace(/<a:ln[LRTB]\b[^>]*>[\s\S]*?<\/a:ln[LRTB]>/gu, "");
            const fillHex = /<a:solidFill\b[^>]*>\s*<a:srgbClr\b[^>]*val="([0-9A-F]{6})"/iu.exec(tcPrNoLines)?.[1];
            cells.push({
              ...(rich[0]?.align ? { align: rich[0].align } : {}),
              ...(firstRun?.bold ? { bold: true } : {}),
              ...(firstRun?.color ? { color: firstRun.color } : {}),
              ...(fillHex ? { fillColor: `#${fillHex.toUpperCase()}` } : {}),
              text: extractParagraphsFromXml(tcXml).join(" "),
            });
          }
          rows.push(cells);
        }
        if (rows.length > 0) elements.push({ ...bounds, kind: "table", rows });
      }
    }

    slides.push({
      ...(bgHex ? { backgroundColor: `#${bgHex.toUpperCase()}` } : {}),
      ...(elements.length > 0 ? { elements } : {}),
      index: slideNumber,
      notes,
      tables,
      texts: bodyTexts,
      title,
    });
  }
  return slides;
}

export async function appendPptxSlidesToBuffer(
  existingBuffer: Buffer,
  slides: readonly PptxSlideInput[],
  theme?: PptxThemeInput,
  resolveImage?: OfficeImageResolver,
): Promise<Buffer> {
  return (await editPptxBuffer(existingBuffer, [{ slides: [...slides], ...(theme ? { theme } : {}), type: "append_slides" }], resolveImage)).buffer;
}

export async function editPptxBuffer(
  existingBuffer: Buffer,
  operations: readonly PptxEditOperation[],
  resolveImage?: OfficeImageResolver,
): Promise<{ appliedOperations: number; buffer: Buffer }> {
  const zip = await loadSafeOfficeZip(existingBuffer);
  const presFile = zip.file("ppt/presentation.xml");
  if (presFile === null) throw new Error("无效的 PPTX 文件：缺少 ppt/presentation.xml。");
  let presXml = await presFile.async("string");
  let presRelsXml = await (zip.file("ppt/_rels/presentation.xml.rels")?.async("string") ?? Promise.resolve(""));
  let contentTypesXml = await (zip.file("[Content_Types].xml")?.async("string") ?? Promise.resolve(""));

  const relEntries = (): { id: string; rId: string; target: string }[] => {
    const targetByRel = new Map<string, string>();
    for (const rm of presRelsXml.matchAll(/<Relationship\b([^>]*?)\/?>/gu)) {
      const a = extractAttributeMap(rm[1] ?? "");
      if (a.get("Id") && a.get("Target")) targetByRel.set(a.get("Id")!, resolveZipTargetPath("ppt", a.get("Target")!));
    }
    const list: { id: string; rId: string; target: string }[] = [];
    for (const sm of presXml.matchAll(/<p:sldId\b([^>]*?)\/?>/gu)) {
      const a = extractAttributeMap(sm[1] ?? "");
      const id = a.get("id") ?? "256";
      const rId = a.get("r:id") ?? "";
      const target = targetByRel.get(rId);
      if (target) list.push({ id, rId, target });
    }
    return list;
  };

  let applied = 0;
  for (const op of operations) {
    if (op.type === "replace_text") {
      const slidesList = relEntries();
      let changed = 0;
      for (let i = 0; i < slidesList.length; i += 1) {
        if (op.slideIndex !== undefined && i + 1 !== op.slideIndex) continue;
        const entry = slidesList[i]!;
        const xml = await (zip.file(entry.target)?.async("string") ?? Promise.resolve(""));
        const next = xml.replace(/<a:p(\s+[^>]*[^/])?>([\s\S]*?)<\/a:p>/gu, (full, attrs: string | undefined, inner: string) => {
          const plain = stripXmlTags(inner);
          if (!plain.includes(op.search)) return full;
          changed += 1;
          let singleRunReplaced = false;
          const trySingle = full.replace(/<a:t(?:\s[^>]*)?>([\s\S]*?)<\/a:t>/gu, (tf, ti: string) => {
            const dec = stripXmlTags(ti);
            if (!dec.includes(op.search)) return tf;
            singleRunReplaced = true;
            return `<a:t>${escapeXml(dec.split(op.search).join(op.replaceWith))}</a:t>`;
          });
          if (singleRunReplaced) return trySingle;
          const pPr = /<a:pPr\b[^>]*>[\s\S]*?<\/a:pPr>/u.exec(inner)?.[0] ?? "";
          const rPr = /<a:rPr\b[^>]*>[\s\S]*?<\/a:rPr>/u.exec(inner)?.[0] ?? "";
          return `<a:p${attrs ?? ""}>${pPr}<a:r>${rPr}<a:t>${escapeXml(plain.split(op.search).join(op.replaceWith))}</a:t></a:r></a:p>`;
        });
        if (next !== xml) zip.file(entry.target, next);
      }
      if (changed > 0) applied += 1;
    } else if (op.type === "update_notes") {
      const slidesList = relEntries();
      const target = slidesList[op.slideIndex - 1];
      if (target === undefined) throw new Error(`找不到第 ${op.slideIndex} 页幻灯片。`);
      const fileName = target.target.split("/").at(-1) ?? "";
      const relPath = `ppt/slides/_rels/${fileName}.rels`;
      let slideRelsXml = await (zip.file(relPath)?.async("string")
        ?? Promise.resolve('<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"></Relationships>'));
      let notesPath: string | null = null;
      for (const m of slideRelsXml.matchAll(/<Relationship\b([^>]*?)\/?>/gu)) {
        const a = extractAttributeMap(m[1] ?? "");
        if (a.get("Type")?.includes("notesSlide") && a.get("Target")) {
          notesPath = resolveZipTargetPath("ppt/slides", a.get("Target")!);
          break;
        }
      }
      if (notesPath === null) {
        let num = slidesList.length + 1;
        while (zip.file(`ppt/notesSlides/notesSlide${num}.xml`) !== null) num += 1;
        notesPath = `ppt/notesSlides/notesSlide${num}.xml`;
        slideRelsXml = appendRelationshipEntry(
          slideRelsXml,
          nextRelationshipId(slideRelsXml),
          "http://schemas.openxmlformats.org/officeDocument/2006/relationships/notesSlide",
          `../notesSlides/notesSlide${num}.xml`,
        );
        zip.file(relPath, slideRelsXml);
        contentTypesXml = ensureContentTypeOverride(
          contentTypesXml,
          `/${notesPath}`,
          "application/vnd.openxmlformats-officedocument.presentationml.notesSlide+xml",
        );
      }
      const notesXml = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><p:notes xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main" xmlns:p="http://schemas.openxmlformats.org/presentationml/2006/main"><p:cSld><p:spTree><p:nvGrpSpPr><p:cNvPr id="1" name=""/><p:cNvGrpSpPr/><p:nvPr/></p:nvGrpSpPr><p:grpSpPr/><p:sp><p:nvSpPr><p:cNvPr id="2" name="Notes"/><p:cNvSpPr txBox="1"/><p:nvPr/></p:nvSpPr><p:spPr/><p:txBody><a:bodyPr/><a:lstStyle/><a:p><a:r><a:rPr lang="zh-CN" sz="1400"/><a:t>${escapeXml(op.notes)}</a:t></a:r></a:p></p:txBody></p:sp></p:spTree></p:cSld></p:notes>`;
      zip.file(notesPath, notesXml);
      applied += 1;
    } else if (op.type === "append_slides") {
      const existingList = relEntries();
      let maxIdNum = 255;
      let maxSlideFileNum = existingList.length;
      for (const s of existingList) {
        maxIdNum = Math.max(maxIdNum, Number.parseInt(s.id, 10) || 255);
      }
      for (const name of Object.keys(zip.files)) {
        const m = /^ppt\/slides\/slide(\d+)\.xml$/iu.exec(name);
        if (m) maxSlideFileNum = Math.max(maxSlideFileNum, Number.parseInt(m[1] ?? "0", 10));
      }
      const resolvedTheme = resolvePptxTheme(op.theme);
      const ctx: PptxRenderContext = {
        contentTypesXml,
        nextMediaNum: Object.keys(zip.files).filter((n) => n.startsWith("ppt/media/")).length + 1,
        resolveImage,
        zip,
      };
      const newSldIds: string[] = [];
      const totalAfter = existingList.length + op.slides.length;
      for (let i = 0; i < op.slides.length; i += 1) {
        const fileNum = maxSlideFileNum + i + 1;
        const sldIdNum = maxIdNum + i + 1;
        const relId = nextRelationshipId(presRelsXml);
        const slidePath = `ppt/slides/slide${fileNum}.xml`;
        presRelsXml = appendRelationshipEntry(
          presRelsXml,
          relId,
          "http://schemas.openxmlformats.org/officeDocument/2006/relationships/slide",
          `slides/slide${fileNum}.xml`,
        );
        ctx.contentTypesXml = ensureContentTypeOverride(
          ctx.contentTypesXml,
          `/${slidePath}`,
          "application/vnd.openxmlformats-officedocument.presentationml.slide+xml",
        );
        const pkg = await buildSingleSlidePackage(op.slides[i]!, existingList.length + i + 1, totalAfter, resolvedTheme, ctx);
        zip.file(slidePath, pkg.slideXml);
        zip.file(`ppt/slides/_rels/slide${fileNum}.xml.rels`, pkg.relsXml);
        if (pkg.notesXml !== undefined) {
          const notesPath = `ppt/notesSlides/notesSlide${fileNum}.xml`;
          ctx.contentTypesXml = ensureContentTypeOverride(
            ctx.contentTypesXml,
            `/${notesPath}`,
            "application/vnd.openxmlformats-officedocument.presentationml.notesSlide+xml",
          );
          zip.file(notesPath, pkg.notesXml);
        }
        newSldIds.push(`<p:sldId id="${sldIdNum}" r:id="${relId}"/>`);
      }
      contentTypesXml = ctx.contentTypesXml;
      presXml = presXml.replace("</p:sldIdLst>", `${newSldIds.join("")}</p:sldIdLst>`);
      applied += 1;
    } else if (op.type === "delete_slide") {
      const list = relEntries();
      const target = list[op.slideIndex - 1];
      if (target === undefined) throw new Error(`找不到第 ${op.slideIndex} 页幻灯片。`);
      presXml = presXml.replace(new RegExp(`<p:sldId\\b[^>]*r:id=["']${target.rId}["'][^>]*\\/?>`, "u"), "");
      applied += 1;
    } else if (op.type === "reorder_slides") {
      const list = relEntries();
      if (op.order.length !== list.length || new Set(op.order).size !== list.length) {
        throw new Error(`重排幻灯片索引数量必须等于现有页数（${list.length}）。`);
      }
      const nextTags = op.order.map((oneBased) => {
        const item = list[oneBased - 1];
        if (item === undefined) throw new Error(`无效的幻灯片页码：${oneBased}`);
        return `<p:sldId id="${escapeXml(item.id)}" r:id="${escapeXml(item.rId)}"/>`;
      });
      presXml = presXml.replace(/<p:sldIdLst>[\s\S]*?<\/p:sldIdLst>/u, `<p:sldIdLst>${nextTags.join("")}</p:sldIdLst>`);
      applied += 1;
    } else if (op.type === "style_slide" || op.type === "style_text" || op.type === "update_shape_style") {
      const slidesList = relEntries();
      let changed = 0;
      for (let i = 0; i < slidesList.length; i += 1) {
        if (op.slideIndex !== undefined && i + 1 !== op.slideIndex) continue;
        const entry = slidesList[i]!;
        const xml = await (zip.file(entry.target)?.async("string") ?? Promise.resolve(""));
        const res = op.type === "style_slide"
          ? applyPptxStyleSlide(xml, op)
          : op.type === "style_text"
            ? applyPptxStyleText(xml, op)
            : applyPptxUpdateShapeStyle(xml, op);
        if (res.applied && res.xml !== xml) {
          zip.file(entry.target, res.xml);
          changed += 1;
        }
      }
      if (changed > 0) applied += 1;
    }
  }

  zip.file("ppt/presentation.xml", presXml);
  zip.file("ppt/_rels/presentation.xml.rels", presRelsXml);
  if (contentTypesXml.length > 0) zip.file("[Content_Types].xml", contentTypesXml);
  return { appliedOperations: applied, buffer: await zip.generateAsync({ compression: "DEFLATE", type: "nodebuffer" }) };
}
