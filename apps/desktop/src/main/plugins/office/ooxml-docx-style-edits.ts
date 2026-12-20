import type { DocxEditOperation } from "./office-types.js";
import { escapeXml, normalizeHexColor, stripXmlTags } from "./office-xml.js";

type DocxRunStylePatch = {
  bold?: boolean | undefined;
  color?: string | undefined;
  fontFamily?: string | undefined;
  fontSize?: number | undefined;
  highlight?: string | undefined;
  italic?: boolean | undefined;
  strike?: boolean | undefined;
  underline?: boolean | undefined;
};

type DocxParagraphStylePatch = DocxRunStylePatch & {
  align?: "left" | "center" | "right" | "justify" | undefined;
  backgroundColor?: string | undefined;
  firstLineIndentChars?: number | undefined;
  lineSpacing?: number | undefined;
  spaceAfterPt?: number | undefined;
  spaceBeforePt?: number | undefined;
};

function replaceOrAppendTag(xml: string, pattern: RegExp, replacement: string): string {
  if (replacement.length === 0) return xml;
  return pattern.test(xml) ? xml.replace(pattern, replacement) : `${xml}${replacement}`;
}

function patchRunProperties(existingInner: string, patch: DocxRunStylePatch): string {
  let inner = existingInner;
  if (patch.fontFamily !== undefined) {
    const f = escapeXml(patch.fontFamily);
    inner = replaceOrAppendTag(inner, /<w:rFonts\b[^>]*\/?>/gu, `<w:rFonts w:ascii="${f}" w:hAnsi="${f}" w:eastAsia="${f}"/>`);
  }
  if (patch.bold !== undefined) {
    inner = replaceOrAppendTag(inner, /<w:b\b[^>]*\/?>/gu, patch.bold ? "<w:b/>" : '<w:b w:val="0"/>');
  }
  if (patch.italic !== undefined) {
    inner = replaceOrAppendTag(inner, /<w:i\b[^>]*\/?>/gu, patch.italic ? "<w:i/>" : '<w:i w:val="0"/>');
  }
  if (patch.underline !== undefined) {
    inner = replaceOrAppendTag(inner, /<w:u\b[^>]*\/?>/gu, patch.underline ? '<w:u w:val="single"/>' : '<w:u w:val="none"/>');
  }
  if (patch.strike !== undefined) {
    inner = replaceOrAppendTag(inner, /<w:strike\b[^>]*\/?>/gu, patch.strike ? "<w:strike/>" : '<w:strike w:val="0"/>');
  }
  if (patch.color !== undefined) {
    const hex = normalizeHexColor(patch.color);
    if (hex !== null) {
      inner = replaceOrAppendTag(inner, /<w:color\b[^>]*\/?>/gu, `<w:color w:val="${hex}"/>`);
    }
  }
  if (patch.fontSize !== undefined) {
    const halfPt = Math.round(patch.fontSize * 2);
    inner = replaceOrAppendTag(inner, /<w:sz\b[^>]*\/?>/gu, `<w:sz w:val="${halfPt}"/>`);
    inner = replaceOrAppendTag(inner, /<w:szCs\b[^>]*\/?>/gu, `<w:szCs w:val="${halfPt}"/>`);
  }
  if (patch.highlight !== undefined) {
    const hex = normalizeHexColor(patch.highlight);
    if (hex !== null) {
      inner = replaceOrAppendTag(inner, /<w:shd\b[^>]*\/?>/gu, `<w:shd w:val="clear" w:color="auto" w:fill="${hex}"/>`);
    }
  }
  return inner;
}

function patchParagraphRuns(pXml: string, patch: DocxRunStylePatch): string {
  const hasRunChanges = patch.bold !== undefined
    || patch.color !== undefined
    || patch.fontFamily !== undefined
    || patch.fontSize !== undefined
    || patch.highlight !== undefined
    || patch.italic !== undefined
    || patch.strike !== undefined
    || patch.underline !== undefined;
  if (!hasRunChanges) return pXml;

  return pXml.replace(/<w:r(\s+[^>]*[^/])?>([\s\S]*?)<\/w:r>/gu, (_full, attrs: string | undefined, rInner: string) => {
    const hasRPr = /<w:rPr\b[^>]*>([\s\S]*?)<\/w:rPr>/u.exec(rInner);
    if (hasRPr !== null) {
      const updated = patchRunProperties(hasRPr[1] ?? "", patch);
      return `<w:r${attrs ?? ""}>${rInner.replace(/<w:rPr\b[^>]*>[\s\S]*?<\/w:rPr>/u, `<w:rPr>${updated}</w:rPr>`)}</w:r>`;
    }
    const created = patchRunProperties("", patch);
    return `<w:r${attrs ?? ""}>${created.length > 0 ? `<w:rPr>${created}</w:rPr>` : ""}${rInner}</w:r>`;
  });
}

function patchParagraphProperties(existingInner: string, style: DocxParagraphStylePatch): string {
  let inner = existingInner;
  if (style.align !== undefined) {
    const jc = style.align === "justify" ? "both" : style.align;
    inner = replaceOrAppendTag(inner, /<w:jc\b[^>]*\/?>/gu, `<w:jc w:val="${jc}"/>`);
  }
  if (style.firstLineIndentChars !== undefined) {
    const chars = Math.round(style.firstLineIndentChars * 100);
    inner = replaceOrAppendTag(inner, /<w:ind\b[^>]*\/?>/gu, `<w:ind w:firstLineChars="${chars}"/>`);
  }
  if (style.spaceBeforePt !== undefined || style.spaceAfterPt !== undefined || style.lineSpacing !== undefined) {
    const currentSpacing = /<w:spacing\b([^>]*)\/?>/u.exec(inner)?.[1] ?? "";
    const parts: string[] = [];
    if (style.spaceBeforePt !== undefined) parts.push(`w:before="${Math.round(style.spaceBeforePt * 20)}"`);
    else {
      const m = /\bw:before="(\d+)"/iu.exec(currentSpacing);
      if (m) parts.push(m[0]);
    }
    if (style.spaceAfterPt !== undefined) parts.push(`w:after="${Math.round(style.spaceAfterPt * 20)}"`);
    else {
      const m = /\bw:after="(\d+)"/iu.exec(currentSpacing);
      if (m) parts.push(m[0]);
    }
    if (style.lineSpacing !== undefined) {
      parts.push(`w:line="${Math.round(style.lineSpacing * 240)}" w:lineRule="auto"`);
    } else {
      const lineM = /\bw:line="(\d+)"/iu.exec(currentSpacing);
      const ruleM = /\bw:lineRule="([^"]+)"/iu.exec(currentSpacing);
      if (lineM) parts.push(lineM[0]);
      if (ruleM) parts.push(ruleM[0]);
    }
    inner = replaceOrAppendTag(inner, /<w:spacing\b[^>]*\/?>/gu, `<w:spacing ${parts.join(" ")}/>`);
  }
  if (style.backgroundColor !== undefined) {
    const hex = normalizeHexColor(style.backgroundColor);
    if (hex !== null) {
      inner = replaceOrAppendTag(inner, /<w:shd\b[^>]*\/?>/gu, `<w:shd w:val="clear" w:color="auto" w:fill="${hex}"/>`);
    }
  }
  return inner;
}

function patchWholeParagraph(pInner: string, style: DocxParagraphStylePatch): string {
  const existingPPr = /<w:pPr\b[^>]*>([\s\S]*?)<\/w:pPr>/u.exec(pInner);
  const nextPPr = patchParagraphProperties(existingPPr?.[1] ?? "", style);
  const withPPr = existingPPr !== null
    ? pInner.replace(/<w:pPr\b[^>]*>[\s\S]*?<\/w:pPr>/u, nextPPr.length > 0 ? `<w:pPr>${nextPPr}</w:pPr>` : "")
    : `${nextPPr.length > 0 ? `<w:pPr>${nextPPr}</w:pPr>` : ""}${pInner}`;
  return patchParagraphRuns(withPPr, style);
}

export function applyDocxStyleParagraphs(
  docXml: string,
  op: Extract<DocxEditOperation, { type: "style_paragraphs" }>,
): { applied: boolean; xml: string } {
  let index = -1;
  let updated = 0;
  const nextXml = docXml.replace(/<w:p(\s+[^>]*[^/])?>([\s\S]*?)<\/w:p>/gu, (full, attrs: string | undefined, inner: string) => {
    index += 1;
    const matchIndex = op.paragraphIndex === undefined || index === op.paragraphIndex;
    const matchText = op.matchText === undefined || stripXmlTags(inner).includes(op.matchText);
    const matches = op.all === true ? matchText : (matchIndex && matchText);
    if (!matches) return full;
    if (op.all !== true && op.paragraphIndex === undefined && updated > 0) return full;
    updated += 1;
    return `<w:p${attrs ?? ""}>${patchWholeParagraph(inner, op.style)}</w:p>`;
  });
  return { applied: updated > 0, xml: nextXml };
}

export function applyDocxStyleTableCells(
  docXml: string,
  op: Extract<DocxEditOperation, { type: "style_table_cells" }>,
): { applied: boolean; xml: string } {
  let tIdx = -1;
  let updated = 0;
  const nextXml = docXml.replace(/<w:tbl\b[^>]*>[\s\S]*?<\/w:tbl>/gu, (tblFull) => {
    tIdx += 1;
    if (tIdx !== op.tableIndex) return tblFull;
    let rIdx = -1;
    return tblFull.replace(/<w:tr\b[^>]*>([\s\S]*?)<\/w:tr>/gu, (trFull) => {
      rIdx += 1;
      if (op.headerRowOnly === true && rIdx !== 0) return trFull;
      if (op.rowIndex !== undefined && rIdx !== op.rowIndex) return trFull;
      let cIdx = -1;
      return trFull.replace(/<w:tc\b([^>]*)>([\s\S]*?)<\/w:tc>/gu, (tcFull, tcAttrs: string, tcInner: string) => {
        cIdx += 1;
        if (op.colIndex !== undefined && cIdx !== op.colIndex) return tcFull;
        updated += 1;
        const existingTcPr = /<w:tcPr\b[^>]*>([\s\S]*?)<\/w:tcPr>/u.exec(tcInner);
        let tcPrInner = existingTcPr?.[1] ?? "";
        if (op.style.fill !== undefined) {
          const hex = normalizeHexColor(op.style.fill);
          if (hex !== null) {
            tcPrInner = replaceOrAppendTag(tcPrInner, /<w:shd\b[^>]*\/?>/gu, `<w:shd w:val="clear" w:color="auto" w:fill="${hex}"/>`);
          }
        }
        if (op.style.verticalAlign !== undefined) {
          const val = op.style.verticalAlign === "middle" ? "center" : op.style.verticalAlign;
          tcPrInner = replaceOrAppendTag(tcPrInner, /<w:vAlign\b[^>]*\/?>/gu, `<w:vAlign w:val="${val}"/>`);
        }
        let nextTcInner = existingTcPr !== null
          ? tcInner.replace(/<w:tcPr\b[^>]*>[\s\S]*?<\/w:tcPr>/u, tcPrInner.length > 0 ? `<w:tcPr>${tcPrInner}</w:tcPr>` : "")
          : `${tcPrInner.length > 0 ? `<w:tcPr>${tcPrInner}</w:tcPr>` : ""}${tcInner}`;

        nextTcInner = nextTcInner.replace(/<w:p(\s+[^>]*[^/])?>([\s\S]*?)<\/w:p>/gu, (_pf, pAttrs: string | undefined, pInner: string) =>
          `<w:p${pAttrs ?? ""}>${patchWholeParagraph(pInner, op.style)}</w:p>`);
        return `<w:tc${tcAttrs}>${nextTcInner}</w:tc>`;
      });
    });
  });
  return { applied: updated > 0, xml: nextXml };
}

export function applyDocxUpdatePageSetup(
  docXml: string,
  op: Extract<DocxEditOperation, { type: "update_page_setup" }>,
): { applied: boolean; xml: string } {
  if (op.orientation === undefined && op.marginsMm === undefined) {
    return { applied: false, xml: docXml };
  }
  let changed = false;
  const mmToTwips = (mm: number): number => Math.round(mm * 56.6929);

  const patchSect = (sectInner: string): string => {
    let next = sectInner;
    if (op.orientation !== undefined) {
      const isLandscape = op.orientation === "landscape";
      const w = isLandscape ? 16_838 : 11_906;
      const h = isLandscape ? 11_906 : 16_838;
      next = replaceOrAppendTag(
        next,
        /<w:pgSz\b[^>]*\/?>/gu,
        `<w:pgSz w:w="${w}" w:h="${h}"${isLandscape ? ' w:orient="landscape"' : ""}/>`,
      );
      changed = true;
    }
    if (op.marginsMm !== undefined) {
      const existing = /<w:pgMar\b([^>]*)\/?>/u.exec(next)?.[1] ?? "";
      const readAttr = (name: string, fallback: number): number => {
        const m = new RegExp(`\\bw:${name}="(\\d+)"`, "iu").exec(existing);
        return m ? Number.parseInt(m[1]!, 10) : fallback;
      };
      const top = op.marginsMm.top !== undefined ? mmToTwips(op.marginsMm.top) : readAttr("top", 1440);
      const right = op.marginsMm.right !== undefined ? mmToTwips(op.marginsMm.right) : readAttr("right", 1440);
      const bottom = op.marginsMm.bottom !== undefined ? mmToTwips(op.marginsMm.bottom) : readAttr("bottom", 1440);
      const left = op.marginsMm.left !== undefined ? mmToTwips(op.marginsMm.left) : readAttr("left", 1440);
      const header = readAttr("header", 708);
      const footer = readAttr("footer", 708);
      next = replaceOrAppendTag(
        next,
        /<w:pgMar\b[^>]*\/?>/gu,
        `<w:pgMar w:top="${top}" w:right="${right}" w:bottom="${bottom}" w:left="${left}" w:header="${header}" w:footer="${footer}" w:gutter="0"/>`,
      );
      changed = true;
    }
    return next;
  };

  let nextXml: string;
  if (/<w:sectPr\b[^>]*>[\s\S]*?<\/w:sectPr>/u.test(docXml)) {
    nextXml = docXml.replace(/<w:sectPr(\s+[^>]*)?>([\s\S]*?)<\/w:sectPr>/u, (_f, attrs: string | undefined, inner: string) =>
      `<w:sectPr${attrs ?? ""}>${patchSect(inner)}</w:sectPr>`);
  } else {
    nextXml = docXml.replace("</w:body>", `<w:sectPr>${patchSect("")}</w:sectPr></w:body>`);
  }
  return { applied: changed, xml: nextXml };
}
