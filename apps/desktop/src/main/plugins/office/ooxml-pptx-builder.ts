import JSZip from "jszip";
import type {
  PptxCustomElementInput,
  PptxSlideInput,
  PptxTableInput,
  PptxThemeInput,
  PptxThemePreset,
} from "./office-types.js";
import {
  appendRelationshipEntry,
  ensureContentTypeExtension,
  escapeXml,
  imageMimeTypeForExt,
  normalizeHexColor,
  readImageDimensions,
  type OfficeImageResolver,
} from "./office-xml.js";

export const SLIDE_WIDTH_EMU = 12_192_000;
export const SLIDE_HEIGHT_EMU = 6_858_000;
const REL_IMAGE = "http://schemas.openxmlformats.org/officeDocument/2006/relationships/image";

export type ResolvedPptxTheme = {
  accentColor: string;
  backgroundColor: string;
  borderColor: string;
  coverBackground: string;
  coverText: string;
  fontFamily: string;
  footer?: string;
  mutedColor: string;
  primaryColor: string;
  showSlideNumbers: boolean;
  surfaceColor: string;
  textColor: string;
};

const PRESET_THEMES: Readonly<Record<PptxThemePreset, Omit<ResolvedPptxTheme, "footer" | "showSlideNumbers">>> = {
  business_blue: {
    accentColor: "2563EB",
    backgroundColor: "FFFFFF",
    borderColor: "CBD5E1",
    coverBackground: "1E3A5F",
    coverText: "FFFFFF",
    fontFamily: "Microsoft YaHei",
    mutedColor: "64748B",
    primaryColor: "1E3A5F",
    surfaceColor: "EFF6FF",
    textColor: "1F2937",
  },
  dark_tech: {
    accentColor: "38BDF8",
    backgroundColor: "0F172A",
    borderColor: "334155",
    coverBackground: "0B1120",
    coverText: "F8FAFC",
    fontFamily: "Microsoft YaHei",
    mutedColor: "94A3B8",
    primaryColor: "1E293B",
    surfaceColor: "1E293B",
    textColor: "F8FAFC",
  },
  forest_green: {
    accentColor: "16A34A",
    backgroundColor: "F8FAF9",
    borderColor: "BBF7D0",
    coverBackground: "14532D",
    coverText: "FFFFFF",
    fontFamily: "Microsoft YaHei",
    mutedColor: "64748B",
    primaryColor: "14532D",
    surfaceColor: "ECFDF5",
    textColor: "1E293B",
  },
  minimal_light: {
    accentColor: "4F46E5",
    backgroundColor: "FFFFFF",
    borderColor: "E5E7EB",
    coverBackground: "FFFFFF",
    coverText: "111827",
    fontFamily: "Microsoft YaHei",
    mutedColor: "6B7280",
    primaryColor: "111827",
    surfaceColor: "F3F4F6",
    textColor: "111827",
  },
  warm_editorial: {
    accentColor: "D97706",
    backgroundColor: "FDFBF7",
    borderColor: "FDE68A",
    coverBackground: "7C2D12",
    coverText: "FFFBEB",
    fontFamily: "Microsoft YaHei",
    mutedColor: "78716C",
    primaryColor: "7C2D12",
    surfaceColor: "FEF3C7",
    textColor: "292524",
  },
};

export function resolvePptxTheme(input?: PptxThemeInput): ResolvedPptxTheme {
  const base = PRESET_THEMES[input?.preset ?? "business_blue"];
  const primaryColor = normalizeHexColor(input?.primaryColor) ?? base.primaryColor;
  const accentColor = normalizeHexColor(input?.accentColor) ?? base.accentColor;
  const backgroundColor = normalizeHexColor(input?.backgroundColor) ?? base.backgroundColor;
  const textColor = normalizeHexColor(input?.textColor) ?? base.textColor;
  return {
    ...base,
    accentColor,
    backgroundColor,
    coverBackground: normalizeHexColor(input?.backgroundColor) ?? base.coverBackground,
    fontFamily: input?.fontFamily?.trim() || base.fontFamily,
    ...(input?.footer ? { footer: input.footer } : {}),
    primaryColor,
    showSlideNumbers: input?.showSlideNumbers ?? true,
    textColor,
  };
}

function pctX(pct: number): number {
  return Math.round((pct / 100) * SLIDE_WIDTH_EMU);
}

function pctY(pct: number): number {
  return Math.round((pct / 100) * SLIDE_HEIGHT_EMU);
}

type BoxPct = { h: number; w: number; x: number; y: number };

function shapeXml(opts: {
  align?: "l" | "ctr" | "r";
  bold?: boolean;
  borderColor?: string;
  borderWidthPt?: number;
  bounds: BoxPct;
  fillColor?: string;
  fontFamily?: string;
  fontSizePt?: number;
  id: number;
  name: string;
  paragraphs?: readonly { bold?: boolean; color?: string; fontSizePt?: number; text: string }[];
  preset?: "rect" | "roundRect" | "ellipse";
  textColor?: string;
  verticalAlign?: "t" | "ctr" | "b";
}): string {
  const fillXml = opts.fillColor
    ? `<a:solidFill><a:srgbClr val="${opts.fillColor}"/></a:solidFill>`
    : "<a:noFill/>";
  const lnXml = opts.borderColor && (opts.borderWidthPt ?? 1) > 0
    ? `<a:ln w="${Math.round((opts.borderWidthPt ?? 1) * 12700)}"><a:solidFill><a:srgbClr val="${opts.borderColor}"/></a:solidFill></a:ln>`
    : "<a:ln><a:noFill/></a:ln>";
  const align = opts.align ?? "l";
  const font = escapeXml(opts.fontFamily ?? "Microsoft YaHei");
  const pList = (opts.paragraphs ?? []).map((p) => {
    const sz = Math.round((p.fontSizePt ?? opts.fontSizePt ?? 16) * 100);
    const b = (p.bold ?? opts.bold) ? ' b="1"' : "";
    const clr = p.color ?? opts.textColor ?? "1F2937";
    return `<a:p><a:pPr algn="${align}"/><a:r><a:rPr lang="zh-CN" sz="${sz}"${b}><a:solidFill><a:srgbClr val="${clr}"/></a:solidFill><a:latin typeface="${font}"/><a:ea typeface="${font}"/></a:rPr><a:t>${escapeXml(p.text)}</a:t></a:r></a:p>`;
  }).join("");
  const anchor = opts.verticalAlign ?? "t";
  return `<p:sp><p:nvSpPr><p:cNvPr id="${opts.id}" name="${escapeXml(opts.name)}"/><p:cNvSpPr${opts.paragraphs ? ' txBox="1"' : ""}/><p:nvPr/></p:nvSpPr><p:spPr><a:xfrm><a:off x="${pctX(opts.bounds.x)}" y="${pctY(opts.bounds.y)}"/><a:ext cx="${pctX(opts.bounds.w)}" cy="${pctY(opts.bounds.h)}"/></a:xfrm><a:prstGeom prst="${opts.preset ?? "rect"}"><a:avLst/></a:prstGeom>${fillXml}${lnXml}</p:spPr><p:txBody><a:bodyPr anchor="${anchor}" lIns="114300" rIns="114300" tIns="68580" bIns="68580" wrap="square"/><a:lstStyle/>${pList || "<a:p/>"}</p:txBody></p:sp>`;
}

function slideTableXml(
  id: number,
  table: PptxTableInput,
  bounds: BoxPct,
  theme: ResolvedPptxTheme,
): string {
  const isObj = !Array.isArray(table);
  const rawRows: { cells: readonly string[]; isHeader: boolean; bodyIdx: number }[] = [];
  if (isObj && table.headers && table.headers.length > 0) {
    rawRows.push({ bodyIdx: -1, cells: table.headers, isHeader: true });
  }
  const bodyRows = isObj ? table.rows : table;
  bodyRows.forEach((row, idx) => {
    rawRows.push({ bodyIdx: idx, cells: row, isHeader: !isObj && idx === 0 });
  });
  if (rawRows.length === 0) return "";
  const colCount = Math.max(1, ...rawRows.map((r) => r.cells.length));
  const totalW = pctX(bounds.w);
  const colW = Math.floor(totalW / colCount);
  const rowH = Math.max(320_000, Math.floor(pctY(bounds.h) / Math.max(1, rawRows.length)));
  const hdrFill = isObj ? (normalizeHexColor(table.headerFill) ?? theme.primaryColor) : theme.primaryColor;
  const hdrText = isObj ? (normalizeHexColor(table.headerTextColor) ?? "FFFFFF") : "FFFFFF";
  const zebra = isObj ? normalizeHexColor(table.zebraFill) : theme.surfaceColor;
  const border = isObj ? (normalizeHexColor(table.borderColor) ?? theme.borderColor) : theme.borderColor;
  const font = escapeXml(theme.fontFamily);

  const gridCols = Array.from({ length: colCount }, () => `<a:gridCol w="${colW}"/>`).join("");
  const trs = rawRows.map(({ cells, isHeader, bodyIdx }) => {
    const tcs = Array.from({ length: colCount }, (_, ci) => {
      const cellText = cells[ci] ?? "";
      const fillHex = isHeader
        ? hdrFill
        : zebra !== null && bodyIdx % 2 === 1
          ? zebra
          : theme.backgroundColor;
      const textHex = isHeader ? hdrText : theme.textColor;
      const tcBorders = `<a:lnL w="12700"><a:solidFill><a:srgbClr val="${border}"/></a:solidFill></a:lnL><a:lnR w="12700"><a:solidFill><a:srgbClr val="${border}"/></a:solidFill></a:lnR><a:lnT w="12700"><a:solidFill><a:srgbClr val="${border}"/></a:solidFill></a:lnT><a:lnB w="12700"><a:solidFill><a:srgbClr val="${border}"/></a:solidFill></a:lnB>`;
      return `<a:tc><a:txBody><a:bodyPr anchor="ctr"/><a:lstStyle/><a:p><a:r><a:rPr lang="zh-CN" sz="1300"${isHeader ? ' b="1"' : ""}><a:solidFill><a:srgbClr val="${textHex}"/></a:solidFill><a:latin typeface="${font}"/><a:ea typeface="${font}"/></a:rPr><a:t>${escapeXml(cellText)}</a:t></a:r></a:p></a:txBody><a:tcPr marL="91440" marR="91440" marT="45720" marB="45720">${tcBorders}<a:solidFill><a:srgbClr val="${fillHex}"/></a:solidFill></a:tcPr></a:tc>`;
    }).join("");
    return `<a:tr h="${rowH}">${tcs}</a:tr>`;
  }).join("");

  return `<p:graphicFrame><p:nvGraphicFramePr><p:cNvPr id="${id}" name="Table"/><p:cNvGraphicFramePr><a:graphicFrameLocks noGrp="1"/></p:cNvGraphicFramePr><p:nvPr/></p:nvGraphicFramePr><p:xfrm><a:off x="${pctX(bounds.x)}" y="${pctY(bounds.y)}"/><a:ext cx="${totalW}" cy="${pctY(bounds.h)}"/></p:xfrm><a:graphic><a:graphicData uri="http://schemas.openxmlformats.org/drawingml/2006/table"><a:tbl><a:tblPr/><a:tblGrid>${gridCols}</a:tblGrid>${trs}</a:tbl></a:graphicData></a:graphic></p:graphicFrame>`;
}

export type PptxRenderContext = {
  contentTypesXml: string;
  nextMediaNum: number;
  resolveImage?: OfficeImageResolver | undefined;
  zip: JSZip;
};

async function pictureXml(
  id: number,
  imagePath: string,
  bounds: BoxPct,
  slideRels: string[],
  context: PptxRenderContext,
): Promise<string> {
  if (context.resolveImage === undefined) {
    throw new Error(`插入幻灯片图片需要工作区读取上下文：${imagePath}`);
  }
  const asset = await context.resolveImage(imagePath);
  const mime = imageMimeTypeForExt(asset.ext);
  if (mime === null) throw new Error(`不支持的图片格式：${asset.ext}`);
  const mediaName = `media${context.nextMediaNum}.${asset.ext.toLowerCase()}`;
  context.nextMediaNum += 1;
  context.zip.file(`ppt/media/${mediaName}`, asset.buffer);
  context.contentTypesXml = ensureContentTypeExtension(context.contentTypesXml, asset.ext, mime);
  const rId = `rIdImg${context.nextMediaNum}`;
  slideRels.push(`<Relationship Id="${rId}" Type="${REL_IMAGE}" Target="../media/${mediaName}"/>`);

  // Fit inside bounds while preserving natural aspect ratio.
  const dim = readImageDimensions(asset.buffer, asset.ext);
  let { x, y, w, h } = bounds;
  if (dim !== null && dim.width > 0 && dim.height > 0) {
    const boxRatio = (w * 16) / (h * 9);
    const imgRatio = dim.width / dim.height;
    if (imgRatio > boxRatio) {
      const nextH = (w * 16) / (imgRatio * 9);
      y += (h - nextH) / 2;
      h = nextH;
    } else {
      const nextW = (h * 9 * imgRatio) / 16;
      x += (w - nextW) / 2;
      w = nextW;
    }
  }
  return `<p:pic><p:nvPicPr><p:cNvPr id="${id}" name="${escapeXml(mediaName)}"/><p:cNvPicPr><a:picLocks noChangeAspect="1"/></p:cNvPicPr><p:nvPr/></p:nvPicPr><p:blipFill><a:blip r:embed="${rId}"/><a:stretch><a:fillRect/></a:stretch></p:blipFill><p:spPr><a:xfrm><a:off x="${pctX(x)}" y="${pctY(y)}"/><a:ext cx="${pctX(w)}" cy="${pctY(h)}"/></a:xfrm><a:prstGeom prst="rect"><a:avLst/></a:prstGeom></p:spPr></p:pic>`;
}

export async function buildSingleSlidePackage(
  slide: PptxSlideInput,
  slideNum: number,
  totalSlides: number,
  theme: ResolvedPptxTheme,
  context: PptxRenderContext,
): Promise<{ notesXml?: string; relsXml: string; slideXml: string }> {
  const layout = slide.layout ?? (slide.cards?.length ? "cards" : slide.columns?.length ? "two_column" : slide.image ? "image_right" : "content");
  const accent = normalizeHexColor(slide.accentColor) ?? theme.accentColor;
  const isCoverOrSection = layout === "cover" || layout === "section";
  const bg = normalizeHexColor(slide.backgroundColor)
    ?? (layout === "cover" ? theme.coverBackground : layout === "section" ? theme.primaryColor : theme.backgroundColor);
  const fg = isCoverOrSection ? (layout === "cover" ? theme.coverText : "FFFFFF") : theme.textColor;
  const slideRels: string[] = [
    '<Relationship Id="rIdLayout1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/slideLayout" Target="../slideLayouts/slideLayout1.xml"/>',
  ];

  const shapes: string[] = [];
  let shapeId = 2;
  const nextId = () => shapeId++;

  if (layout === "cover") {
    shapes.push(shapeXml({ bounds: { h: 1.4, w: 12, x: 8, y: 26 }, fillColor: accent, id: nextId(), name: "AccentBar" }));
    shapes.push(shapeXml({
      bold: true,
      bounds: { h: 18, w: 84, x: 8, y: 31 },
      fontFamily: theme.fontFamily,
      fontSizePt: 34,
      id: nextId(),
      name: "Title",
      paragraphs: [{ bold: true, color: fg, fontSizePt: 34, text: slide.title }],
      verticalAlign: "ctr",
    }));
    if (slide.subtitle || (slide.bullets && slide.bullets.length > 0)) {
      const subLines = slide.subtitle ? [slide.subtitle] : (slide.bullets ?? []);
      shapes.push(shapeXml({
        bounds: { h: 20, w: 84, x: 8, y: 52 },
        fontFamily: theme.fontFamily,
        fontSizePt: 17,
        id: nextId(),
        name: "Subtitle",
        paragraphs: subLines.map((t) => ({ color: fg === "FFFFFF" ? "E2E8F0" : theme.mutedColor, fontSizePt: 17, text: t })),
      }));
    }
  } else if (layout === "section") {
    shapes.push(shapeXml({ bounds: { h: 100, w: 2.2, x: 0, y: 0 }, fillColor: accent, id: nextId(), name: "SideStripe" }));
    shapes.push(shapeXml({
      align: "l",
      bold: true,
      bounds: { h: 20, w: 80, x: 10, y: 36 },
      fontFamily: theme.fontFamily,
      fontSizePt: 30,
      id: nextId(),
      name: "Title",
      paragraphs: [{ bold: true, color: fg, fontSizePt: 30, text: slide.title }],
      verticalAlign: "ctr",
    }));
    if (slide.subtitle) {
      shapes.push(shapeXml({
        bounds: { h: 14, w: 80, x: 10, y: 56 },
        fontFamily: theme.fontFamily,
        fontSizePt: 16,
        id: nextId(),
        name: "Subtitle",
        paragraphs: [{ color: "E2E8F0", fontSizePt: 16, text: slide.subtitle }],
      }));
    }
  } else if (layout === "blank" && slide.elements && slide.elements.length > 0) {
    // Render custom positioned elements below.
  } else {
    // Standard header chrome for content / two_column / cards / image_* / blank
    shapes.push(shapeXml({ bounds: { h: 1.1, w: 100, x: 0, y: 0 }, fillColor: accent, id: nextId(), name: "TopBar" }));
    shapes.push(shapeXml({
      bold: true,
      bounds: { h: 10, w: 88, x: 6, y: 5 },
      fontFamily: theme.fontFamily,
      fontSizePt: 23,
      id: nextId(),
      name: "Title",
      paragraphs: [{ bold: true, color: fg, fontSizePt: 23, text: slide.title }],
      verticalAlign: "ctr",
    }));
    if (slide.subtitle) {
      shapes.push(shapeXml({
        bounds: { h: 6, w: 88, x: 6, y: 15 },
        fontFamily: theme.fontFamily,
        fontSizePt: 13,
        id: nextId(),
        name: "Subtitle",
        paragraphs: [{ color: theme.mutedColor, fontSizePt: 13, text: slide.subtitle }],
      }));
    }
    shapes.push(shapeXml({ bounds: { h: 0.35, w: 88, x: 6, y: slide.subtitle ? 21.5 : 16.5 }, fillColor: theme.borderColor, id: nextId(), name: "HeaderRule" }));

    const bodyTop = slide.subtitle ? 24 : 20;
    const bodyHeight = 88 - bodyTop;

    if (layout === "cards" && slide.cards && slide.cards.length > 0) {
      const cards = slide.cards;
      const cols = cards.length <= 3 ? cards.length : cards.length === 4 ? 2 : 3;
      const rowsCount = Math.ceil(cards.length / cols);
      const gapX = 2.5;
      const gapY = 3.5;
      const cardW = (88 - gapX * (cols - 1)) / cols;
      const cardH = (bodyHeight - gapY * (rowsCount - 1)) / rowsCount;
      cards.forEach((card, idx) => {
        const cCol = idx % cols;
        const cRow = Math.floor(idx / cols);
        const cx = 6 + cCol * (cardW + gapX);
        const cy = bodyTop + cRow * (cardH + gapY);
        const paras: { bold?: boolean; color?: string; fontSizePt?: number; text: string }[] = [];
        if (card.metric) paras.push({ bold: true, color: accent, fontSizePt: 22, text: card.metric });
        paras.push({ bold: true, color: fg, fontSizePt: 15, text: card.title });
        paras.push({ color: theme.mutedColor, fontSizePt: 13, text: card.body });
        shapes.push(shapeXml({
          borderColor: theme.borderColor,
          borderWidthPt: 1,
          bounds: { h: cardH, w: cardW, x: cx, y: cy },
          fillColor: theme.surfaceColor,
          fontFamily: theme.fontFamily,
          id: nextId(),
          name: `Card${idx + 1}`,
          paragraphs: paras,
          preset: "roundRect",
        }));
      });
    } else if (layout === "two_column" && slide.columns && slide.columns.length === 2) {
      slide.columns.forEach((col, colIdx) => {
        const cx = colIdx === 0 ? 6 : 51.5;
        shapes.push(shapeXml({
          borderColor: theme.borderColor,
          borderWidthPt: 1,
          bounds: { h: bodyHeight, w: 42.5, x: cx, y: bodyTop },
          fillColor: theme.surfaceColor,
          fontFamily: theme.fontFamily,
          id: nextId(),
          name: `Column${colIdx + 1}`,
          paragraphs: [
            { bold: true, color: accent, fontSizePt: 16, text: col.heading },
            ...col.bullets.map((b) => ({ color: fg, fontSizePt: 14, text: `• ${b}` })),
          ],
          preset: "roundRect",
        }));
      });
    } else if ((layout === "image_left" || layout === "image_right") && slide.image) {
      const imgOnLeft = layout === "image_left";
      const imgBounds: BoxPct = { h: bodyHeight - (slide.image.caption ? 7 : 0), w: 42, x: imgOnLeft ? 6 : 52, y: bodyTop };
      shapes.push(await pictureXml(nextId(), slide.image.path, imgBounds, slideRels, context));
      if (slide.image.caption) {
        shapes.push(shapeXml({
          align: "ctr",
          bounds: { h: 6, w: 42, x: imgBounds.x, y: bodyTop + bodyHeight - 6 },
          fontFamily: theme.fontFamily,
          id: nextId(),
          name: "Caption",
          paragraphs: [{ color: theme.mutedColor, fontSizePt: 11, text: slide.image.caption }],
        }));
      }
      const bullets = slide.bullets ?? [];
      if (bullets.length > 0) {
        shapes.push(shapeXml({
          bounds: { h: bodyHeight, w: 43, x: imgOnLeft ? 51 : 6, y: bodyTop },
          fontFamily: theme.fontFamily,
          id: nextId(),
          name: "Body",
          paragraphs: bullets.map((b) => ({ color: fg, fontSizePt: 15, text: `• ${b}` })),
        }));
      }
    } else {
      const bullets = slide.bullets ?? [];
      const hasTable = slide.table !== undefined && (Array.isArray(slide.table) ? slide.table.length > 0 : slide.table.rows.length > 0);
      if (bullets.length > 0) {
        shapes.push(shapeXml({
          bounds: { h: hasTable ? 28 : bodyHeight, w: 88, x: 6, y: bodyTop },
          fontFamily: theme.fontFamily,
          id: nextId(),
          name: "Body",
          paragraphs: bullets.map((b) => ({ color: fg, fontSizePt: 16, text: `• ${b}` })),
        }));
      }
      if (hasTable && slide.table !== undefined) {
        const tblTop = bullets.length > 0 ? bodyTop + 30 : bodyTop;
        shapes.push(slideTableXml(nextId(), slide.table, { h: Math.max(24, 88 - tblTop), w: 88, x: 6, y: tblTop }, theme));
      }
    }
  }

  for (const el of slide.elements ?? []) {
    await appendCustomElement(el, nextId, shapes, slideRels, theme, context);
  }

  if (!isCoverOrSection && (theme.footer || theme.showSlideNumbers)) {
    if (theme.footer) {
      shapes.push(shapeXml({
        bounds: { h: 5, w: 68, x: 6, y: 92 },
        fontFamily: theme.fontFamily,
        id: nextId(),
        name: "Footer",
        paragraphs: [{ color: theme.mutedColor, fontSizePt: 10, text: theme.footer }],
      }));
    }
    if (theme.showSlideNumbers) {
      shapes.push(shapeXml({
        align: "r",
        bounds: { h: 5, w: 20, x: 74, y: 92 },
        fontFamily: theme.fontFamily,
        id: nextId(),
        name: "SlideNumber",
        paragraphs: [{ color: theme.mutedColor, fontSizePt: 10, text: `${slideNum} / ${totalSlides}` }],
      }));
    }
  }

  const slideXml = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><p:sld xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships" xmlns:p="http://schemas.openxmlformats.org/presentationml/2006/main"><p:cSld><p:bg><p:bgPr><a:solidFill><a:srgbClr val="${bg}"/></a:solidFill><a:effectLst/></p:bgPr></p:bg><p:spTree><p:nvGrpSpPr><p:cNvPr id="1" name=""/><p:cNvGrpSpPr/><p:nvPr/></p:nvGrpSpPr><p:grpSpPr/>${shapes.join("")}</p:spTree></p:cSld></p:sld>`;

  let notesXml: string | undefined;
  if (slide.notes !== undefined && slide.notes.trim().length > 0) {
    slideRels.push('<Relationship Id="rIdNotes1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/notesSlide" Target="../notesSlides/notesSlide' + slideNum + '.xml"/>');
    const noteShape = shapeXml({
      bounds: { h: 60, w: 80, x: 10, y: 10 },
      id: 2,
      name: "Notes",
      paragraphs: [{ color: "1F2937", fontSizePt: 14, text: slide.notes }],
    });
    notesXml = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><p:notes xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main" xmlns:p="http://schemas.openxmlformats.org/presentationml/2006/main"><p:cSld><p:spTree><p:nvGrpSpPr><p:cNvPr id="1" name=""/><p:cNvGrpSpPr/><p:nvPr/></p:nvGrpSpPr><p:grpSpPr/>${noteShape}</p:spTree></p:cSld></p:notes>`;
  }

  const relsXml = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">${slideRels.join("")}</Relationships>`;
  return { ...(notesXml === undefined ? {} : { notesXml }), relsXml, slideXml };
}

async function appendCustomElement(
  el: PptxCustomElementInput,
  nextId: () => number,
  shapes: string[],
  slideRels: string[],
  theme: ResolvedPptxTheme,
  context: PptxRenderContext,
): Promise<void> {
  if (el.kind === "image") {
    shapes.push(await pictureXml(nextId(), el.path, { h: el.h, w: el.w, x: el.x, y: el.y }, slideRels, context));
    return;
  }
  if (el.kind === "text") {
    const fillHex = normalizeHexColor(el.fillColor);
    shapes.push(shapeXml({
      align: el.align === "center" ? "ctr" : el.align === "right" ? "r" : "l",
      ...(el.bold === undefined ? {} : { bold: el.bold }),
      bounds: { h: el.h, w: el.w, x: el.x, y: el.y },
      ...(fillHex === null ? {} : { fillColor: fillHex }),
      fontFamily: theme.fontFamily,
      fontSizePt: el.fontSize ?? 16,
      id: nextId(),
      name: "TextBox",
      paragraphs: el.text.split("\n").map((line) => ({
        ...(el.bold === undefined ? {} : { bold: el.bold }),
        color: normalizeHexColor(el.color) ?? theme.textColor,
        fontSizePt: el.fontSize ?? 16,
        text: line,
      })),
    }));
    return;
  }
  const borderHex = normalizeHexColor(el.borderColor);
  const fillHex = normalizeHexColor(el.fillColor);
  shapes.push(shapeXml({
    align: "ctr",
    ...(borderHex === null ? {} : { borderColor: borderHex }),
    borderWidthPt: el.borderWidthPt ?? 1,
    bounds: { h: el.h, w: el.w, x: el.x, y: el.y },
    fillColor: fillHex ?? theme.surfaceColor,
    fontFamily: theme.fontFamily,
    id: nextId(),
    name: "Shape",
    ...(el.text ? { paragraphs: [{ color: normalizeHexColor(el.textColor) ?? theme.textColor, fontSizePt: 14, text: el.text }] } : {}),
    preset: el.shape ?? "roundRect",
    verticalAlign: "ctr",
  }));
}

const PPTX_THEME_XML = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<a:theme xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main" name="Aster Theme">
  <a:themeElements>
    <a:clrScheme name="Aster"><a:dk1><a:srgbClr val="1F2937"/></a:dk1><a:lt1><a:srgbClr val="FFFFFF"/></a:lt1><a:dk2><a:srgbClr val="334155"/></a:dk2><a:lt2><a:srgbClr val="F8FAFC"/></a:lt2><a:accent1><a:srgbClr val="2563EB"/></a:accent1><a:accent2><a:srgbClr val="0EA5E9"/></a:accent2><a:accent3><a:srgbClr val="10B981"/></a:accent3><a:accent4><a:srgbClr val="F59E0B"/></a:accent4><a:accent5><a:srgbClr val="8B5CF6"/></a:accent5><a:accent6><a:srgbClr val="EF4444"/></a:accent6><a:hlink><a:srgbClr val="2563EB"/></a:hlink><a:folHlink><a:srgbClr val="7C3AED"/></a:folHlink></a:clrScheme>
    <a:fontScheme name="Aster"><a:majorFont><a:latin typeface="Calibri"/><a:ea typeface="Microsoft YaHei"/><a:cs typeface=""/></a:majorFont><a:minorFont><a:latin typeface="Calibri"/><a:ea typeface="Microsoft YaHei"/><a:cs typeface=""/></a:minorFont></a:fontScheme>
    <a:fmtScheme name="Aster"><a:fillStyleLst><a:solidFill><a:schemeClr val="phClr"/></a:solidFill></a:fillStyleLst><a:lnStyleLst><a:ln w="9525"><a:solidFill><a:schemeClr val="phClr"/></a:solidFill></a:ln></a:lnStyleLst><a:effectStyleLst><a:effectStyle><a:effectLst/></a:effectStyle></a:effectStyleLst><a:bgFillStyleLst><a:solidFill><a:schemeClr val="phClr"/></a:solidFill></a:bgFillStyleLst></a:fmtScheme>
  </a:themeElements>
</a:theme>`;

const PPTX_SLIDE_LAYOUT_XML = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<p:sldLayout xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main" xmlns:p="http://schemas.openxmlformats.org/presentationml/2006/main" type="blank" preserve="1"><p:cSld name="Blank"><p:spTree><p:nvGrpSpPr><p:cNvPr id="1" name=""/><p:cNvGrpSpPr/><p:nvPr/></p:nvGrpSpPr><p:grpSpPr/></p:spTree></p:cSld></p:sldLayout>`;

const PPTX_SLIDE_MASTER_XML = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<p:sldMaster xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships" xmlns:p="http://schemas.openxmlformats.org/presentationml/2006/main"><p:cSld><p:spTree><p:nvGrpSpPr><p:cNvPr id="1" name=""/><p:cNvGrpSpPr/><p:nvPr/></p:nvGrpSpPr><p:grpSpPr/></p:spTree></p:cSld><p:txStyles/><p:sldLayoutIdLst><p:sldLayoutId id="2147483649" r:id="rId1"/></p:sldLayoutIdLst></p:sldMaster>`;

export async function buildPptxBuffer(
  slides: readonly PptxSlideInput[],
  theme?: PptxThemeInput,
  resolveImage?: OfficeImageResolver,
): Promise<Buffer> {
  const safeSlides = slides.length > 0 ? slides : [{ bullets: [], title: "空白演示文稿" }];
  const resolvedTheme = resolvePptxTheme(theme);
  const zip = new JSZip();
  const baseContentTypes = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Override PartName="/ppt/presentation.xml" ContentType="application/vnd.openxmlformats-officedocument.presentationml.presentation.main+xml"/><Override PartName="/ppt/slideMasters/slideMaster1.xml" ContentType="application/vnd.openxmlformats-officedocument.presentationml.slideMaster+xml"/><Override PartName="/ppt/slideLayouts/slideLayout1.xml" ContentType="application/vnd.openxmlformats-officedocument.presentationml.slideLayout+xml"/><Override PartName="/ppt/theme/theme1.xml" ContentType="application/vnd.openxmlformats-officedocument.theme+xml"/></Types>`;

  const context: PptxRenderContext = { contentTypesXml: baseContentTypes, nextMediaNum: 1, resolveImage, zip };
  const sldIds: string[] = [];
  let presRelsXml = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rIdMaster1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/slideMaster" Target="slideMasters/slideMaster1.xml"/><Relationship Id="rIdTheme1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/theme" Target="theme/theme1.xml"/></Relationships>`;
  const extraOverrides: string[] = [];

  for (let idx = 0; idx < safeSlides.length; idx += 1) {
    const num = idx + 1;
    const relId = `rIdSlide${num}`;
    extraOverrides.push(`<Override PartName="/ppt/slides/slide${num}.xml" ContentType="application/vnd.openxmlformats-officedocument.presentationml.slide+xml"/>`);
    sldIds.push(`<p:sldId id="${256 + idx}" r:id="${relId}"/>`);
    presRelsXml = appendRelationshipEntry(
      presRelsXml,
      relId,
      "http://schemas.openxmlformats.org/officeDocument/2006/relationships/slide",
      `slides/slide${num}.xml`,
    );

    const pkg = await buildSingleSlidePackage(safeSlides[idx]!, num, safeSlides.length, resolvedTheme, context);
    zip.file(`ppt/slides/slide${num}.xml`, pkg.slideXml);
    zip.file(`ppt/slides/_rels/slide${num}.xml.rels`, pkg.relsXml);
    if (pkg.notesXml !== undefined) {
      extraOverrides.push(`<Override PartName="/ppt/notesSlides/notesSlide${num}.xml" ContentType="application/vnd.openxmlformats-officedocument.presentationml.notesSlide+xml"/>`);
      zip.file(`ppt/notesSlides/notesSlide${num}.xml`, pkg.notesXml);
    }
  }

  zip.file("[Content_Types].xml", context.contentTypesXml.replace("</Types>", `${extraOverrides.join("")}</Types>`));
  zip.file("_rels/.rels", '<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="ppt/presentation.xml"/></Relationships>');
  zip.file("ppt/presentation.xml", `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><p:presentation xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships" xmlns:p="http://schemas.openxmlformats.org/presentationml/2006/main"><p:sldMasterIdLst><p:sldMasterId id="2147483648" r:id="rIdMaster1"/></p:sldMasterIdLst><p:sldIdLst>${sldIds.join("")}</p:sldIdLst><p:sldSz cx="${SLIDE_WIDTH_EMU}" cy="${SLIDE_HEIGHT_EMU}" type="screen16x9"/></p:presentation>`);
  zip.file("ppt/_rels/presentation.xml.rels", presRelsXml);
  zip.file("ppt/slideMasters/slideMaster1.xml", PPTX_SLIDE_MASTER_XML);
  zip.file("ppt/slideMasters/_rels/slideMaster1.xml.rels", '<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/slideLayout" Target="../slideLayouts/slideLayout1.xml"/><Relationship Id="rId2" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/theme" Target="../theme/theme1.xml"/></Relationships>');
  zip.file("ppt/slideLayouts/slideLayout1.xml", PPTX_SLIDE_LAYOUT_XML);
  zip.file("ppt/theme/theme1.xml", PPTX_THEME_XML);
  return zip.generateAsync({ compression: "DEFLATE", type: "nodebuffer" });
}
