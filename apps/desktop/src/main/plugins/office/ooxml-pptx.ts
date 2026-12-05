import JSZip from "jszip";
import type { OfficePptxSlidePreview } from "@agent/protocol";
import { escapeXml, extractAttributeMap, loadSafeOfficeZip, stripXmlTags } from "./office-xml.js";

export type PptxSlideInput = {
  bullets?: readonly string[] | undefined;
  notes?: string | undefined;
  table?: readonly (readonly string[])[] | undefined;
  title: string;
};

function extractParagraphsFromXml(xml: string): string[] {
  const paragraphs: string[] = [];
  for (const pMatch of xml.matchAll(/<a:p\b[^>]*>([\s\S]*?)<\/a:p>/gu)) {
    const text = [...(pMatch[1] ?? "").matchAll(/<a:t(?:\s[^>]*)?>([\s\S]*?)<\/a:t>/gu)]
      .map((t) => stripXmlTags(t[1] ?? ""))
      .join("")
      .trim();
    if (text.length > 0) paragraphs.push(text);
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

function resolveSlideOrder(presentationXml: string, relsXml: string): string[] {
  const targetByRel = new Map<string, string>();
  for (const relMatch of relsXml.matchAll(/<Relationship\b([^>]*?)\/?>/gu)) {
    const attrs = extractAttributeMap(relMatch[1] ?? "");
    const id = attrs.get("Id");
    const target = attrs.get("Target");
    if (id !== undefined && target !== undefined) {
      targetByRel.set(id, target.startsWith("/") ? target.slice(1) : `ppt/${target.replace(/^\/+/u, "")}`);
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
  let slidePaths = resolveSlideOrder(presXml, relsXml);
  if (slidePaths.length === 0) {
    slidePaths = Object.keys(zip.files)
      .filter((name) => /^ppt\/slides\/slide\d+\.xml$/iu.test(name))
      .sort((a, b) => a.localeCompare(b, undefined, { numeric: true }));
  }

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
    let notes = "";
    for (const relMatch of slideRelXml.matchAll(/<Relationship\b([^>]*?)\/?>/gu)) {
      const attrs = extractAttributeMap(relMatch[1] ?? "");
      if (attrs.get("Type")?.includes("notesSlide")) {
        const rawTarget = attrs.get("Target") ?? "";
        const normalizedTarget = rawTarget.startsWith("../")
          ? `ppt/${rawTarget.slice(3)}`
          : rawTarget.replace(/^\/+/u, "");
        const notesXml = await (zip.file(normalizedTarget)?.async("string") ?? Promise.resolve(""));
        notes = extractParagraphsFromXml(notesXml).join("\n");
        break;
      }
    }
    slides.push({ index: slideNumber, notes, tables, texts: bodyTexts, title });
  }
  return slides;
}

const PPTX_THEME_XML = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<a:theme xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main" name="Aster Theme">
  <a:themeElements>
    <a:clrScheme name="Aster"><a:dk1><a:srgbClr val="1F2937"/></a:dk1><a:lt1><a:srgbClr val="FFFFFF"/></a:lt1><a:dk2><a:srgbClr val="334155"/></a:dk2><a:lt2><a:srgbClr val="F8FAFC"/></a:lt2><a:accent1><a:srgbClr val="2563EB"/></a:accent1><a:accent2><a:srgbClr val="0EA5E9"/></a:accent2><a:accent3><a:srgbClr val="10B981"/></a:accent3><a:accent4><a:srgbClr val="F59E0B"/></a:accent4><a:accent5><a:srgbClr val="8B5CF6"/></a:accent5><a:accent6><a:srgbClr val="EF4444"/></a:accent6><a:hlink><a:srgbClr val="2563EB"/></a:hlink><a:folHlink><a:srgbClr val="7C3AED"/></a:folHlink></a:clrScheme>
    <a:fontScheme name="Aster"><a:majorFont><a:latin typeface="Calibri"/><a:ea typeface=""/><a:cs typeface=""/></a:majorFont><a:minorFont><a:latin typeface="Calibri"/><a:ea typeface=""/><a:cs typeface=""/></a:minorFont></a:fontScheme>
    <a:fmtScheme name="Aster"><a:fillStyleLst><a:solidFill><a:schemeClr val="phClr"/></a:solidFill></a:fillStyleLst><a:lnStyleLst><a:ln w="9525"><a:solidFill><a:schemeClr val="phClr"/></a:solidFill></a:ln></a:lnStyleLst><a:effectStyleLst><a:effectStyle><a:effectLst/></a:effectStyle></a:effectStyleLst><a:bgFillStyleLst><a:solidFill><a:schemeClr val="phClr"/></a:solidFill></a:bgFillStyleLst></a:fmtScheme>
  </a:themeElements>
</a:theme>`;

const PPTX_SLIDE_LAYOUT_XML = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<p:sldLayout xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main" xmlns:p="http://schemas.openxmlformats.org/presentationml/2006/main" type="blank" preserve="1"><p:cSld name="Blank"><p:spTree><p:nvGrpSpPr><p:cNvPr id="1" name=""/><p:cNvGrpSpPr/><p:nvPr/></p:nvGrpSpPr><p:grpSpPr/></p:spTree></p:cSld></p:sldLayout>`;

const PPTX_SLIDE_MASTER_XML = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<p:sldMaster xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships" xmlns:p="http://schemas.openxmlformats.org/presentationml/2006/main"><p:cSld><p:spTree><p:nvGrpSpPr><p:cNvPr id="1" name=""/><p:cNvGrpSpPr/><p:nvPr/></p:nvGrpSpPr><p:grpSpPr/></p:spTree></p:cSld><p:txStyles/><p:sldLayoutIdLst><p:sldLayoutId id="2147483649" r:id="rId1"/></p:sldLayoutIdLst></p:sldMaster>`;

function textShapeXml(id: number, name: string, bounds: { x: number; y: number; cx: number; cy: number }, paragraphs: readonly string[], fontSize: number, bold: boolean): string {
  const pXml = paragraphs.map((line) =>
    `<a:p><a:r><a:rPr lang="zh-CN" sz="${fontSize}"${bold ? ' b="1"' : ""}/><a:t>${escapeXml(line)}</a:t></a:r></a:p>`).join("");
  return `<p:sp><p:nvSpPr><p:cNvPr id="${id}" name="${escapeXml(name)}"/><p:cNvSpPr txBox="1"/><p:nvPr/></p:nvSpPr><p:spPr><a:xfrm><a:off x="${bounds.x}" y="${bounds.y}"/><a:ext cx="${bounds.cx}" cy="${bounds.cy}"/></a:xfrm><a:prstGeom prst="rect"><a:avLst/></a:prstGeom></p:spPr><p:txBody><a:bodyPr wrap="square"/><a:lstStyle/>${pXml}</p:txBody></p:sp>`;
}

function slideTableXml(id: number, rows: readonly (readonly string[])[], topY: number): string {
  if (rows.length === 0 || (rows[0]?.length ?? 0) === 0) return "";
  const colCount = Math.max(1, rows[0]?.length ?? 1);
  const colWidth = Math.floor(10_500_000 / colCount);
  const gridCols = Array.from({ length: colCount }, () => `<a:gridCol w="${colWidth}"/>`).join("");
  const trs = rows.map((row) => {
    const tcs = row.map((cell) =>
      `<a:tc><a:txBody><a:bodyPr/><a:lstStyle/><a:p><a:r><a:rPr sz="1400"/><a:t>${escapeXml(cell)}</a:t></a:r></a:p></a:txBody></a:tc>`).join("");
    return `<a:tr h="370840">${tcs}</a:tr>`;
  }).join("");
  return `<p:graphicFrame><p:nvGraphicFramePr><p:cNvPr id="${id}" name="Table"/><p:cNvGraphicFramePr/><p:nvPr/></p:nvGraphicFramePr><p:xfrm><a:off x="685800" y="${topY}"/><a:ext cx="10500000" cy="2400000"/></p:xfrm><a:graphic><a:graphicData uri="http://schemas.openxmlformats.org/drawingml/2006/table"><a:tbl><a:tblGrid>${gridCols}</a:tblGrid>${trs}</a:tbl></a:graphicData></a:graphic></p:graphicFrame>`;
}

export async function buildPptxBuffer(slides: readonly PptxSlideInput[]): Promise<Buffer> {
  const safeSlides = slides.length > 0 ? slides : [{ bullets: [], title: "空白演示文稿" }];
  const zip = new JSZip();
  const overrides: string[] = [
    '<Override PartName="/ppt/presentation.xml" ContentType="application/vnd.openxmlformats-officedocument.presentationml.presentation.main+xml"/>',
    '<Override PartName="/ppt/slideMasters/slideMaster1.xml" ContentType="application/vnd.openxmlformats-officedocument.presentationml.slideMaster+xml"/>',
    '<Override PartName="/ppt/slideLayouts/slideLayout1.xml" ContentType="application/vnd.openxmlformats-officedocument.presentationml.slideLayout+xml"/>',
    '<Override PartName="/ppt/theme/theme1.xml" ContentType="application/vnd.openxmlformats-officedocument.theme+xml"/>',
  ];
  const sldIds: string[] = [];
  const presRels: string[] = [
    '<Relationship Id="rIdMaster1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/slideMaster" Target="slideMasters/slideMaster1.xml"/>',
    '<Relationship Id="rIdTheme1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/theme" Target="theme/theme1.xml"/>',
  ];

  safeSlides.forEach((slide, idx) => {
    const num = idx + 1;
    const relId = `rIdSlide${num}`;
    overrides.push(`<Override PartName="/ppt/slides/slide${num}.xml" ContentType="application/vnd.openxmlformats-officedocument.presentationml.slide+xml"/>`);
    sldIds.push(`<p:sldId id="${256 + idx}" r:id="${relId}"/>`);
    presRels.push(`<Relationship Id="${relId}" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/slide" Target="slides/slide${num}.xml"/>`);

    const shapes: string[] = [
      textShapeXml(2, "Title", { cx: 10_500_000, cy: 900_000, x: 685_800, y: 457_200 }, [slide.title], 2800, true),
    ];
    const bullets = slide.bullets ?? [];
    if (bullets.length > 0) {
      shapes.push(textShapeXml(3, "Body", { cx: 10_500_000, cy: 2_600_000, x: 685_800, y: 1_550_000 }, bullets.map((item) => `• ${item}`), 1800, false));
    }
    if (slide.table !== undefined && slide.table.length > 0) {
      shapes.push(slideTableXml(4, slide.table, bullets.length > 0 ? 4_100_000 : 1_650_000));
    }
    zip.file(
      `ppt/slides/slide${num}.xml`,
      `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><p:sld xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships" xmlns:p="http://schemas.openxmlformats.org/presentationml/2006/main"><p:cSld><p:spTree><p:nvGrpSpPr><p:cNvPr id="1" name=""/><p:cNvGrpSpPr/><p:nvPr/></p:nvGrpSpPr><p:grpSpPr/>${shapes.join("")}</p:spTree></p:cSld></p:sld>`,
    );

    const slideRels: string[] = [
      '<Relationship Id="rIdLayout1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/slideLayout" Target="../slideLayouts/slideLayout1.xml"/>',
    ];
    if (slide.notes !== undefined && slide.notes.trim().length > 0) {
      overrides.push(`<Override PartName="/ppt/notesSlides/notesSlide${num}.xml" ContentType="application/vnd.openxmlformats-officedocument.presentationml.notesSlide+xml"/>`);
      slideRels.push(`<Relationship Id="rIdNotes1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/notesSlide" Target="../notesSlides/notesSlide${num}.xml"/>`);
      zip.file(
        `ppt/notesSlides/notesSlide${num}.xml`,
        `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><p:notes xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main" xmlns:p="http://schemas.openxmlformats.org/presentationml/2006/main"><p:cSld><p:spTree><p:nvGrpSpPr><p:cNvPr id="1" name=""/><p:cNvGrpSpPr/><p:nvPr/></p:nvGrpSpPr><p:grpSpPr/>${textShapeXml(2, "Notes", { cx: 8_000_000, cy: 4_000_000, x: 600_000, y: 600_000 }, [slide.notes], 1400, false)}</p:spTree></p:cSld></p:notes>`,
      );
    }
    zip.file(`ppt/slides/_rels/slide${num}.xml.rels`, `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">${slideRels.join("")}</Relationships>`);
  });

  zip.file("[Content_Types].xml", `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/>${overrides.join("")}</Types>`);
  zip.file("_rels/.rels", '<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="ppt/presentation.xml"/></Relationships>');
  zip.file("ppt/presentation.xml", `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><p:presentation xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships" xmlns:p="http://schemas.openxmlformats.org/presentationml/2006/main"><p:sldMasterIdLst><p:sldMasterId id="2147483648" r:id="rIdMaster1"/></p:sldMasterIdLst><p:sldIdLst>${sldIds.join("")}</p:sldIdLst><p:sldSz cx="12192000" cy="6858000" type="screen16x9"/></p:presentation>`);
  zip.file("ppt/_rels/presentation.xml.rels", `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">${presRels.join("")}</Relationships>`);
  zip.file("ppt/slideMasters/slideMaster1.xml", PPTX_SLIDE_MASTER_XML);
  zip.file("ppt/slideMasters/_rels/slideMaster1.xml.rels", '<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/slideLayout" Target="../slideLayouts/slideLayout1.xml"/><Relationship Id="rId2" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/theme" Target="../theme/theme1.xml"/></Relationships>');
  zip.file("ppt/slideLayouts/slideLayout1.xml", PPTX_SLIDE_LAYOUT_XML);
  zip.file("ppt/theme/theme1.xml", PPTX_THEME_XML);
  return zip.generateAsync({ compression: "DEFLATE", type: "nodebuffer" });
}
