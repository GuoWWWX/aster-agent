import type { PptxEditOperation } from "./office-types.js";
import { escapeXml, normalizeHexColor, stripXmlTags } from "./office-xml.js";

function mapPptxAlign(align: "left" | "center" | "right"): string {
  return align === "center" ? "ctr" : align === "right" ? "r" : "l";
}

function patchPptxRunProperties(
  attrs: string,
  inner: string,
  style: Extract<PptxEditOperation, { type: "style_text" }>["style"],
): { attrs: string; inner: string } {
  let nextAttrs = attrs;
  let nextInner = inner;

  const setAttr = (name: string, value: string): void => {
    const pattern = new RegExp(`\\b${name}="[^"]*"`, "iu");
    if (pattern.test(nextAttrs)) nextAttrs = nextAttrs.replace(pattern, `${name}="${value}"`);
    else nextAttrs = `${nextAttrs} ${name}="${value}"`;
  };

  if (style.fontSize !== undefined) setAttr("sz", String(Math.round(style.fontSize * 100)));
  if (style.bold !== undefined) setAttr("b", style.bold ? "1" : "0");
  if (style.italic !== undefined) setAttr("i", style.italic ? "1" : "0");
  if (style.underline !== undefined) setAttr("u", style.underline ? "sng" : "none");

  if (style.color !== undefined) {
    const hex = normalizeHexColor(style.color);
    if (hex !== null) {
      const fillXml = `<a:solidFill><a:srgbClr val="${hex}"/></a:solidFill>`;
      if (/<a:solidFill\b[^>]*>[\s\S]*?<\/a:solidFill>/u.test(nextInner)) {
        nextInner = nextInner.replace(/<a:solidFill\b[^>]*>[\s\S]*?<\/a:solidFill>/u, fillXml);
      } else {
        nextInner = `${fillXml}${nextInner}`;
      }
    }
  }
  if (style.fontFamily !== undefined) {
    const f = escapeXml(style.fontFamily);
    if (/<a:latin\b[^>]*\/?>/u.test(nextInner)) {
      nextInner = nextInner.replace(/<a:latin\b[^>]*\/?>/u, `<a:latin typeface="${f}"/>`);
    } else {
      nextInner = `${nextInner}<a:latin typeface="${f}"/>`;
    }
    if (/<a:ea\b[^>]*\/?>/u.test(nextInner)) {
      nextInner = nextInner.replace(/<a:ea\b[^>]*\/?>/u, `<a:ea typeface="${f}"/>`);
    } else {
      nextInner = `${nextInner}<a:ea typeface="${f}"/>`;
    }
  }
  return { attrs: nextAttrs, inner: nextInner };
}

export function applyPptxStyleSlide(
  slideXml: string,
  op: Extract<PptxEditOperation, { type: "style_slide" }>,
): { applied: boolean; xml: string } {
  const hex = normalizeHexColor(op.backgroundColor);
  if (hex === null) return { applied: false, xml: slideXml };
  const bgXml = `<p:bg><p:bgPr><a:solidFill><a:srgbClr val="${hex}"/></a:solidFill><a:effectLst/></p:bgPr></p:bg>`;
  if (/<p:bg\b[^>]*>[\s\S]*?<\/p:bg>/u.test(slideXml)) {
    return {
      applied: true,
      xml: slideXml.replace(/<p:bg\b[^>]*>[\s\S]*?<\/p:bg>/u, bgXml),
    };
  }
  if (/<p:cSld\b[^>]*>/u.test(slideXml)) {
    return {
      applied: true,
      xml: slideXml.replace(/(<p:cSld\b[^>]*>)/u, `$1${bgXml}`),
    };
  }
  return { applied: false, xml: slideXml };
}

export function applyPptxStyleText(
  slideXml: string,
  op: Extract<PptxEditOperation, { type: "style_text" }>,
): { applied: boolean; xml: string } {
  let updated = 0;
  const nextXml = slideXml.replace(/<a:p(\s+[^>]*[^/])?>([\s\S]*?)<\/a:p>/gu, (full, pAttrs: string | undefined, pInner: string) => {
    if (op.matchText !== undefined && !stripXmlTags(pInner).includes(op.matchText)) {
      return full;
    }
    updated += 1;
    let nextInner = pInner;
    if (op.style.align !== undefined) {
      const algn = mapPptxAlign(op.style.align);
      if (/<a:pPr\b([^>]*)\/>/u.test(nextInner)) {
        nextInner = nextInner.replace(/<a:pPr\b([^>]*)\/>/u, (_m, a: string) => {
          const patched = /\balgn="[^"]*"/iu.test(a) ? a.replace(/\balgn="[^"]*"/iu, `algn="${algn}"`) : `${a} algn="${algn}"`;
          return `<a:pPr${patched}/>`;
        });
      } else if (/<a:pPr\b([^>]*)>/u.test(nextInner)) {
        nextInner = nextInner.replace(/<a:pPr\b([^>]*)>/u, (_m, a: string) => {
          const patched = /\balgn="[^"]*"/iu.test(a) ? a.replace(/\balgn="[^"]*"/iu, `algn="${algn}"`) : `${a} algn="${algn}"`;
          return `<a:pPr${patched}>`;
        });
      } else {
        nextInner = `<a:pPr algn="${algn}"/>${nextInner}`;
      }
    }

    const hasRunChanges = op.style.bold !== undefined
      || op.style.color !== undefined
      || op.style.fontFamily !== undefined
      || op.style.fontSize !== undefined
      || op.style.italic !== undefined
      || op.style.underline !== undefined;

    if (hasRunChanges) {
      nextInner = nextInner.replace(/<a:r(\s+[^>]*[^/])?>([\s\S]*?)<\/a:r>/gu, (_rf, rAttrs: string | undefined, rInner: string) => {
        const selfClosing = /<a:rPr\b([^>]*)\/>/u.exec(rInner);
        if (selfClosing !== null) {
          const patched = patchPptxRunProperties(selfClosing[1] ?? "", "", op.style);
          const tag = patched.inner.length > 0 ? `<a:rPr${patched.attrs}>${patched.inner}</a:rPr>` : `<a:rPr${patched.attrs}/>`;
          return `<a:r${rAttrs ?? ""}>${rInner.replace(/<a:rPr\b([^>]*)\/>/u, tag)}</a:r>`;
        }
        const pairMatch = /<a:rPr\b([^>]*)>([\s\S]*?)<\/a:rPr>/u.exec(rInner);
        if (pairMatch !== null) {
          const patched = patchPptxRunProperties(pairMatch[1] ?? "", pairMatch[2] ?? "", op.style);
          return `<a:r${rAttrs ?? ""}>${rInner.replace(/<a:rPr\b([^>]*)>[\s\S]*?<\/a:rPr>/u, `<a:rPr${patched.attrs}>${patched.inner}</a:rPr>`)}</a:r>`;
        }
        const patched = patchPptxRunProperties(' lang="zh-CN" dirty="0"', "", op.style);
        const tag = patched.inner.length > 0 ? `<a:rPr${patched.attrs}>${patched.inner}</a:rPr>` : `<a:rPr${patched.attrs}/>`;
        return `<a:r${rAttrs ?? ""}>${tag}${rInner}</a:r>`;
      });
    }
    return `<a:p${pAttrs ?? ""}>${nextInner}</a:p>`;
  });
  return { applied: updated > 0, xml: nextXml };
}

export function applyPptxUpdateShapeStyle(
  slideXml: string,
  op: Extract<PptxEditOperation, { type: "update_shape_style" }>,
): { applied: boolean; xml: string } {
  let spIdx = -1;
  let updated = 0;
  const nextXml = slideXml.replace(/<p:sp(\s+[^>]*[^/])?>([\s\S]*?)<\/p:sp>/gu, (full, attrs: string | undefined, inner: string) => {
    spIdx += 1;
    if (op.shapeIndex !== undefined && spIdx !== op.shapeIndex) return full;
    if (op.matchText !== undefined && !stripXmlTags(inner).includes(op.matchText)) return full;
    updated += 1;

    const patchSpPr = (spPrInner: string): string => {
      let next = spPrInner;
      const lnHolder = next.match(/<a:ln\b[^>]*>[\s\S]*?<\/a:ln>/u)?.[0];
      let withoutLn = lnHolder !== undefined ? next.replace(lnHolder, "__ASTER_LN__") : next;

      if (op.style.fillColor !== undefined) {
        const hex = normalizeHexColor(op.style.fillColor);
        if (hex !== null) {
          const fillXml = `<a:solidFill><a:srgbClr val="${hex}"/></a:solidFill>`;
          if (/<a:solidFill\b[^>]*>[\s\S]*?<\/a:solidFill>/u.test(withoutLn)) {
            withoutLn = withoutLn.replace(/<a:solidFill\b[^>]*>[\s\S]*?<\/a:solidFill>/u, fillXml);
          } else if (/<a:noFill\s*\/>/u.test(withoutLn)) {
            withoutLn = withoutLn.replace(/<a:noFill\s*\/>/u, fillXml);
          } else {
            withoutLn = `${withoutLn}${fillXml}`;
          }
        }
      }

      next = lnHolder !== undefined ? withoutLn.replace("__ASTER_LN__", lnHolder) : withoutLn;

      if (op.style.borderColor !== undefined || op.style.borderWidth !== undefined) {
        const wEmu = op.style.borderWidth !== undefined
          ? Math.max(0, Math.round(op.style.borderWidth * 12_700))
          : Number.parseFloat(/\bw="(\d+)"/iu.exec(lnHolder ?? "")?.[1] ?? "12700");
        const existingHex = lnHolder !== undefined
          ? /<a:srgbClr\b[^>]*val="([0-9A-F]{6})"/iu.exec(lnHolder)?.[1]
          : undefined;
        const hex = op.style.borderColor !== undefined
          ? normalizeHexColor(op.style.borderColor)
          : existingHex ?? "CBD5E1";
        const newLn = hex !== null && wEmu > 0
          ? `<a:ln w="${wEmu}"><a:solidFill><a:srgbClr val="${hex}"/></a:solidFill></a:ln>`
          : "<a:ln><a:noFill/></a:ln>";
        next = /<a:ln\b[^>]*>[\s\S]*?<\/a:ln>/u.test(next)
          ? next.replace(/<a:ln\b[^>]*>[\s\S]*?<\/a:ln>/u, newLn)
          : `${next}${newLn}`;
      }
      return next;
    };

    const spPrPair = /<p:spPr\b[^>]*>([\s\S]*?)<\/p:spPr>/u.exec(inner);
    if (spPrPair !== null) {
      const patched = patchSpPr(spPrPair[1] ?? "");
      return `<p:sp${attrs ?? ""}>${inner.replace(/<p:spPr\b[^>]*>[\s\S]*?<\/p:spPr>/u, `<p:spPr>${patched}</p:spPr>`)}</p:sp>`;
    }
    return full;
  });
  return { applied: updated > 0, xml: nextXml };
}
