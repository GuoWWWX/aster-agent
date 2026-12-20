import {
  DEFAULT_ANNOTATION_LABEL_FONT_SIZE,
  DEFAULT_ANNOTATION_STROKE_WIDTH,
  parseAnnotationColor,
  type AnnotationCoordinateMode,
  type AnnotationItem,
  type AnnotationPoint,
  type EllipseAnnotation,
} from "@agent/protocol";

export const DEFAULT_ANNOTATION_COLOR = "#E04E39";
export { DEFAULT_ANNOTATION_LABEL_FONT_SIZE, DEFAULT_ANNOTATION_STROKE_WIDTH };
export const ANNOTATION_FONT_STACK = '"Microsoft YaHei", "Segoe UI", system-ui, sans-serif';

export function escapeXml(value: string): string {
  return value
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;")
    .replaceAll("'", "&apos;");
}

export function fmt(value: number): string {
  return Number.isFinite(value) ? String(Number(value.toFixed(2))) : "0";
}

/** Assigns monotonic 1-based step numbers when `step.number` is omitted. */
export function assignStepNumbers(
  items: readonly AnnotationItem[],
  startNumber = 1,
): {
  items: AnnotationItem[];
  nextStepNumber: number;
  assignedStepNumbers: number[];
} {
  let next = Math.max(1, Math.floor(startNumber));
  const assignedStepNumbers: number[] = [];
  const resolved = items.map((item) => {
    if (item.type !== "step") return item;
    const assigned = item.number ?? next;
    assignedStepNumbers.push(assigned);
    next = Math.max(next, assigned + 1);
    return { ...item, number: assigned };
  });
  return { items: resolved, nextStepNumber: next, assignedStepNumbers };
}

export function estimateTextWidth(text: string, fontSize: number): number {
  let width = 0;
  for (const ch of text) {
    width += /[\u2e80-\uffff]/u.test(ch) ? fontSize : fontSize * 0.62;
  }
  return Math.max(fontSize, width);
}

/** Computes clamped multi-line text coordinates shared across static, animated, and cursor-trace layers. */
export function computeTextBlockLayout(
  text: string,
  x: number,
  y: number,
  fontSize: number,
  canvasWidth: number,
  canvasHeight: number,
): { clampedX: number; clampedY: number; maxLineW: number; lineHeight: number; totalH: number; lines: string[] } {
  const lines = text.split(/\r?\n/u);
  const maxLineW = Math.max(...lines.map((line) => estimateTextWidth(line, fontSize)));
  const lineHeight = Math.round(fontSize * 1.32);
  const totalH = lines.length * lineHeight;
  const clampedX = Math.max(4, Math.min(Math.max(4, canvasWidth - maxLineW - 4), x));
  const clampedY = Math.max(4, Math.min(Math.max(4, canvasHeight - totalH - 4), y));
  return { clampedX, clampedY, maxLineW, lineHeight, totalH, lines };
}

/** Resolves preset names, hex values, or RGB/RGBA strings into safe CSS color values. */
export function resolveAnnotationColor(color?: string, fallback = DEFAULT_ANNOTATION_COLOR): string {
  if (color === undefined) return fallback;
  return parseAnnotationColor(color) ?? fallback;
}

/** Evaluates a Centripetal Catmull-Rom curve into evenly spaced points within maxOutputPoints. */
export function sampleSmoothCurve(
  points: readonly AnnotationPoint[],
  maxOutputPoints: number,
): AnnotationPoint[] {
  const limit = Math.max(2, Math.floor(maxOutputPoints));
  if (points.length === 0) return [];
  if (points.length === 1) return [{ x: points[0]!.x, y: points[0]!.y }];
  if (points.length === 2) {
    const [p0, p1] = [points[0]!, points[1]!];
    const dist = Math.hypot(p1.x - p0.x, p1.y - p0.y);
    const segments = Math.min(limit - 1, Math.max(1, Math.ceil(dist / 24)));
    return Array.from({ length: segments + 1 }, (_, i) => {
      const t = i / segments;
      return { x: p0.x + (p1.x - p0.x) * t, y: p0.y + (p1.y - p0.y) * t };
    });
  }

  const spans = points.length - 1;
  const stepsPerSpan = Math.max(2, Math.floor((limit - 1) / spans));
  const out: AnnotationPoint[] = [];

  for (let i = 0; i < spans; i += 1) {
    const p0 = points[Math.max(0, i - 1)]!;
    const p1 = points[i]!;
    const p2 = points[i + 1]!;
    const p3 = points[Math.min(points.length - 1, i + 2)]!;

    const t0 = 0;
    const t1 = t0 + Math.max(1e-3, Math.hypot(p1.x - p0.x, p1.y - p0.y) ** 0.5);
    const t2 = t1 + Math.max(1e-3, Math.hypot(p2.x - p1.x, p2.y - p1.y) ** 0.5);
    const t3 = t2 + Math.max(1e-3, Math.hypot(p3.x - p2.x, p3.y - p2.y) ** 0.5);

    const endStep = i === spans - 1 ? stepsPerSpan : stepsPerSpan - 1;
    for (let s = 0; s <= endStep; s += 1) {
      const t = t1 + ((t2 - t1) * s) / stepsPerSpan;
      const lerpPt = (a: AnnotationPoint, b: AnnotationPoint, ta: number, tb: number): AnnotationPoint => {
        const denom = tb - ta || 1;
        const wa = (tb - t) / denom;
        const wb = (t - ta) / denom;
        return { x: a.x * wa + b.x * wb, y: a.y * wa + b.y * wb };
      };
      const a1 = lerpPt(p0, p1, t0, t1);
      const a2 = lerpPt(p1, p2, t1, t2);
      const a3 = lerpPt(p2, p3, t2, t3);
      const b1 = lerpPt(a1, a2, t0, t2);
      const b2 = lerpPt(a2, a3, t1, t3);
      out.push(lerpPt(b1, b2, t1, t2));
    }
  }
  return out.slice(0, limit);
}

/** Builds a sleek swept-back barbed arrow pointing from a razor-sharp tail at `from` to `to`. */
export function buildTaperedArrowPath(
  from: AnnotationPoint,
  to: AnnotationPoint,
  strokeWidth = DEFAULT_ANNOTATION_STROKE_WIDTH,
  headSize?: number,
): string {
  const dx = to.x - from.x;
  const dy = to.y - from.y;
  const dist = Math.hypot(dx, dy);
  if (dist < 2) return "";

  const ux = dx / dist;
  const uy = dy / dist;
  const nx = -uy;
  const ny = ux;

  const targetHeadLen = headSize ?? Math.max(15, Math.min(28, 13 + strokeWidth * 3.5));
  const headLen = Math.min(dist * 0.58, targetHeadLen);
  const headHalfW = headLen * 0.44;
  const neckBack = headLen * 0.66;
  const neckHalfW = Math.min(headHalfW * 0.36, Math.max(1.8, strokeWidth * 1.1 + 0.5));

  const bx = to.x - ux * headLen;
  const by = to.y - uy * headLen;
  const nxBack = to.x - ux * neckBack;
  const nyBack = to.y - uy * neckBack;

  const pts: Array<[number, number]> = [
    [to.x, to.y],
    [bx + nx * headHalfW, by + ny * headHalfW],
    [nxBack + nx * neckHalfW, nyBack + ny * neckHalfW],
    [from.x, from.y],
    [nxBack - nx * neckHalfW, nyBack - ny * neckHalfW],
    [bx - nx * headHalfW, by - ny * headHalfW],
  ];
  return `${pts.map(([px, py], i) => `${i === 0 ? "M" : "L"}${fmt(px)} ${fmt(py)}`).join(" ")} Z`;
}

export type LineArrowGeometry = {
  shaftEndX: number;
  shaftEndY: number;
  tipX: number;
  tipY: number;
  wing1X: number;
  wing1Y: number;
  notchX: number;
  notchY: number;
  wing2X: number;
  wing2Y: number;
};

/** Computes shaft and swept-back notched head vertices for a line-style arrow. */
export function resolveLineArrowGeometry(
  from: AnnotationPoint,
  to: AnnotationPoint,
  strokeWidth: number,
  headSize?: number,
): LineArrowGeometry | null {
  const dx = to.x - from.x;
  const dy = to.y - from.y;
  const dist = Math.hypot(dx, dy);
  if (dist < 2) return null;
  const ux = dx / dist;
  const uy = dy / dist;
  const nx = -uy;
  const ny = ux;
  const headLen = Math.min(dist * 0.55, headSize ?? Math.max(12, strokeWidth * 4.2 + 2));
  const wing = headLen * 0.46;
  const bx = to.x - ux * headLen;
  const by = to.y - uy * headLen;
  const notchBack = headLen * 0.72;
  const notchX = to.x - ux * notchBack;
  const notchY = to.y - uy * notchBack;
  return {
    shaftEndX: notchX + ux * (strokeWidth * 0.45),
    shaftEndY: notchY + uy * (strokeWidth * 0.45),
    tipX: to.x,
    tipY: to.y,
    wing1X: bx + nx * wing,
    wing1Y: by + ny * wing,
    notchX,
    notchY,
    wing2X: bx - nx * wing,
    wing2Y: by - ny * wing,
  };
}

function buildLineArrowSvg(
  from: AnnotationPoint,
  to: AnnotationPoint,
  color: string,
  strokeWidth: number,
  headSize?: number,
  dashed?: boolean,
): string {
  const geom = resolveLineArrowGeometry(from, to, strokeWidth, headSize);
  if (geom === null) return "";
  const dashAttr = dashed ? ` stroke-dasharray="${fmt(strokeWidth * 2.5)} ${fmt(strokeWidth * 1.6)}"` : "";
  return [
    `<line x1="${fmt(from.x)}" y1="${fmt(from.y)}" x2="${fmt(geom.shaftEndX)}" y2="${fmt(geom.shaftEndY)}" stroke="${color}" stroke-width="${fmt(strokeWidth)}" stroke-linecap="round"${dashAttr} />`,
    `<polygon points="${fmt(geom.tipX)},${fmt(geom.tipY)} ${fmt(geom.wing1X)},${fmt(geom.wing1Y)} ${fmt(geom.notchX)},${fmt(geom.notchY)} ${fmt(geom.wing2X)},${fmt(geom.wing2Y)}" fill="${color}" />`,
  ].join("");
}

export function renderLabelText(
  anchorX: number,
  anchorY: number,
  label: string,
  color: string,
  fontSize: number,
  canvasWidth: number,
  canvasHeight: number,
  centerVertically = false,
  extraAttrs = "",
): string {
  const textW = estimateTextWidth(label, fontSize);
  const clampedX = Math.max(4, Math.min(Math.max(4, canvasWidth - textW - 4), anchorX));
  const minY = fontSize / 2 + 4;
  const maxY = Math.max(minY, canvasHeight - fontSize / 2 - 4);
  const candidateY = centerVertically
    ? anchorY
    : anchorY - fontSize * 0.65 - 4 >= minY
      ? anchorY - fontSize * 0.65 - 4
      : anchorY + fontSize * 0.65 + 4;
  const clampedY = Math.max(minY, Math.min(maxY, candidateY));
  const attrs = extraAttrs.length > 0 ? ` ${extraAttrs.trim()}` : "";

  return `<text${attrs} x="${fmt(clampedX)}" y="${fmt(clampedY)}" fill="${color}" font-size="${fmt(fontSize)}" font-weight="600" dominant-baseline="central" font-family='${ANNOTATION_FONT_STACK}'>${escapeXml(label)}</text>`;
}

export function resolveEllipseCoords(
  item: EllipseAnnotation,
  sx: number,
  sy: number,
): { cx: number; cy: number; rx: number; ry: number } {
  if (item.cx !== undefined && item.cy !== undefined && item.rx !== undefined && item.ry !== undefined) {
    return { cx: item.cx * sx, cy: item.cy * sy, rx: item.rx * sx, ry: item.ry * sy };
  }
  const w = (item.width ?? 10) * sx;
  const h = (item.height ?? 10) * sy;
  return { cx: (item.x ?? 0) * sx + w / 2, cy: (item.y ?? 0) * sy + h / 2, rx: w / 2, ry: h / 2 };
}

export function renderSmoothSvgPath(points: readonly AnnotationPoint[], closed: boolean): string {
  if (points.length === 0) return "";
  const sampled = sampleSmoothCurve(points, Math.min(512, points.length * 10));
  const d = sampled.map((pt, idx) => `${idx === 0 ? "M" : "L"}${fmt(pt.x)} ${fmt(pt.y)}`).join(" ");
  return closed ? `${d} Z` : d;
}

/** Renders unified annotation items into a transparent full-canvas SVG document string. */
export function renderAnnotationsSvg(input: {
  width: number;
  height: number;
  coordinateMode?: AnnotationCoordinateMode;
  items: readonly AnnotationItem[];
  includeDropShadow?: boolean;
}): string {
  const width = Math.max(1, Math.round(input.width));
  const height = Math.max(1, Math.round(input.height));
  const isNormalized = input.coordinateMode === "normalized";
  const sx = isNormalized ? width : 1;
  const sy = isNormalized ? height : 1;
  const sMin = isNormalized ? Math.min(width, height) : 1;
  const useShadow = input.includeDropShadow !== false;

  const { items: resolvedItems } = assignStepNumbers(input.items, 1);
  const layers: string[] = [];

  for (const item of resolvedItems) {
    const color = resolveAnnotationColor(item.color);
    const opacityAttr = item.opacity !== undefined ? ` opacity="${fmt(item.opacity)}"` : "";
    const labelFontSize = ("fontSize" in item && item.fontSize !== undefined)
      ? item.fontSize
      : DEFAULT_ANNOTATION_LABEL_FONT_SIZE;
    const labelTextColor = ("textColor" in item && item.textColor !== undefined)
      ? resolveAnnotationColor(item.textColor, color)
      : color;

    switch (item.type) {
      case "highlight": {
        const x = item.x * sx;
        const y = item.y * sy;
        const w = item.width * sx;
        const h = item.height * sy;
        const sw = item.strokeWidth ?? 0;
        const hlColor = resolveAnnotationColor(item.color, DEFAULT_ANNOTATION_COLOR);
        const parts = [
          `<rect x="${fmt(x)}" y="${fmt(y)}" width="${fmt(w)}" height="${fmt(h)}" rx="${fmt(item.borderRadius)}" fill="${hlColor}" fill-opacity="${fmt(item.opacity)}"${sw > 0 ? ` stroke="${hlColor}" stroke-width="${fmt(sw)}"` : ""} />`,
        ];
        if (item.label !== undefined) {
          parts.push(renderLabelText(x, y, item.label, resolveAnnotationColor(item.textColor ?? item.color, DEFAULT_ANNOTATION_COLOR), labelFontSize, width, height));
        }
        layers.push(`<g>${parts.join("")}</g>`);
        break;
      }

      case "rect": {
        const x = item.x * sx;
        const y = item.y * sy;
        const w = item.width * sx;
        const h = item.height * sy;
        const sw = item.strokeWidth ?? DEFAULT_ANNOTATION_STROKE_WIDTH;
        const fill = item.fillColor !== undefined ? resolveAnnotationColor(item.fillColor) : "none";
        const fillOpacity = item.fillColor !== undefined ? ` fill-opacity="${fmt(item.fillOpacity ?? 0.18)}"` : "";
        const dash = item.dashed ? ` stroke-dasharray="${fmt(sw * 2.5)} ${fmt(sw * 1.6)}"` : "";
        const parts = [
          `<rect x="${fmt(x)}" y="${fmt(y)}" width="${fmt(w)}" height="${fmt(h)}" rx="${fmt(item.borderRadius)}" fill="${fill}"${fillOpacity} stroke="${color}" stroke-width="${fmt(sw)}"${dash} />`,
        ];
        if (item.label !== undefined) {
          parts.push(renderLabelText(x, y, item.label, labelTextColor, labelFontSize, width, height));
        }
        layers.push(`<g${opacityAttr}>${parts.join("")}</g>`);
        break;
      }

      case "circle": {
        const cx = item.cx * sx;
        const cy = item.cy * sy;
        const r = item.r * sMin;
        const sw = item.strokeWidth ?? DEFAULT_ANNOTATION_STROKE_WIDTH;
        const fill = item.fillColor !== undefined ? resolveAnnotationColor(item.fillColor) : "none";
        const fillOpacity = item.fillColor !== undefined ? ` fill-opacity="${fmt(item.fillOpacity ?? 0.18)}"` : "";
        const dash = item.dashed ? ` stroke-dasharray="${fmt(sw * 2.5)} ${fmt(sw * 1.6)}"` : "";
        const parts = [
          `<circle cx="${fmt(cx)}" cy="${fmt(cy)}" r="${fmt(r)}" fill="${fill}"${fillOpacity} stroke="${color}" stroke-width="${fmt(sw)}"${dash} />`,
        ];
        if (item.label !== undefined) {
          parts.push(renderLabelText(cx - r, cy - r, item.label, labelTextColor, labelFontSize, width, height));
        }
        layers.push(`<g${opacityAttr}>${parts.join("")}</g>`);
        break;
      }

      case "ellipse": {
        const { cx, cy, rx, ry } = resolveEllipseCoords(item, sx, sy);
        const sw = item.strokeWidth ?? DEFAULT_ANNOTATION_STROKE_WIDTH;
        const fill = item.fillColor !== undefined ? resolveAnnotationColor(item.fillColor) : "none";
        const fillOpacity = item.fillColor !== undefined ? ` fill-opacity="${fmt(item.fillOpacity ?? 0.18)}"` : "";
        const dash = item.dashed ? ` stroke-dasharray="${fmt(sw * 2.5)} ${fmt(sw * 1.6)}"` : "";
        const parts = [
          `<ellipse cx="${fmt(cx)}" cy="${fmt(cy)}" rx="${fmt(rx)}" ry="${fmt(ry)}" fill="${fill}"${fillOpacity} stroke="${color}" stroke-width="${fmt(sw)}"${dash} />`,
        ];
        if (item.label !== undefined) {
          parts.push(renderLabelText(cx - rx, cy - ry, item.label, labelTextColor, labelFontSize, width, height));
        }
        layers.push(`<g${opacityAttr}>${parts.join("")}</g>`);
        break;
      }

      case "line": {
        const x1 = item.x1 * sx;
        const y1 = item.y1 * sy;
        const x2 = item.x2 * sx;
        const y2 = item.y2 * sy;
        const sw = item.strokeWidth ?? DEFAULT_ANNOTATION_STROKE_WIDTH;
        const dash = item.dashed ? ` stroke-dasharray="${fmt(sw * 2.5)} ${fmt(sw * 1.6)}"` : "";
        const parts = [
          `<line x1="${fmt(x1)}" y1="${fmt(y1)}" x2="${fmt(x2)}" y2="${fmt(y2)}" stroke="${color}" stroke-width="${fmt(sw)}" stroke-linecap="round"${dash} />`,
        ];
        if (item.label !== undefined) {
          parts.push(renderLabelText((x1 + x2) / 2 - 20, Math.min(y1, y2), item.label, labelTextColor, labelFontSize, width, height));
        }
        layers.push(`<g${opacityAttr}>${parts.join("")}</g>`);
        break;
      }

      case "polyline": {
        const pts = item.points.map((p) => ({ x: p.x * sx, y: p.y * sy }));
        const sw = item.strokeWidth ?? DEFAULT_ANNOTATION_STROKE_WIDTH;
        const fill = item.fillColor !== undefined ? resolveAnnotationColor(item.fillColor) : "none";
        const fillOpacity = item.fillColor !== undefined ? ` fill-opacity="${fmt(item.fillOpacity ?? 0.18)}"` : "";
        const dash = item.dashed ? ` stroke-dasharray="${fmt(sw * 2.5)} ${fmt(sw * 1.6)}"` : "";
        const d = item.smooth
          ? renderSmoothSvgPath(pts, item.closed)
          : `${pts.map((p, idx) => `${idx === 0 ? "M" : "L"}${fmt(p.x)} ${fmt(p.y)}`).join(" ")}${item.closed ? " Z" : ""}`;
        const parts = [
          `<path d="${d}" fill="${fill}"${fillOpacity} stroke="${color}" stroke-width="${fmt(sw)}" stroke-linecap="round" stroke-linejoin="round"${dash} />`,
        ];
        if (item.label !== undefined && pts[0] !== undefined) {
          parts.push(renderLabelText(pts[0].x, pts[0].y, item.label, labelTextColor, labelFontSize, width, height));
        }
        layers.push(`<g${opacityAttr}>${parts.join("")}</g>`);
        break;
      }

      case "arrow": {
        const from = { x: item.fromX * sx, y: item.fromY * sy };
        const to = { x: item.toX * sx, y: item.toY * sy };
        const sw = item.strokeWidth ?? DEFAULT_ANNOTATION_STROKE_WIDTH;
        const arrowBody = item.style === "tapered" && !item.dashed
          ? `<path d="${buildTaperedArrowPath(from, to, sw, item.headSize)}" fill="${color}" />`
          : buildLineArrowSvg(from, to, color, sw, item.headSize, item.dashed);
        const parts = [arrowBody];
        if (item.label !== undefined) {
          parts.push(renderLabelText(from.x, from.y, item.label, labelTextColor, labelFontSize, width, height));
        }
        layers.push(`<g${opacityAttr}>${parts.join("")}</g>`);
        break;
      }

      case "step": {
        const cx = item.x * sx;
        const cy = item.y * sy;
        const r = item.radius;
        const sw = item.strokeWidth ?? DEFAULT_ANNOTATION_STROKE_WIDTH;
        const fontSize = item.fontSize ?? Math.max(11, Math.round(r * 1.05));
        const stepNumber = item.number ?? 1;
        const parts: string[] = [];

        if (item.targetX !== undefined && item.targetY !== undefined) {
          const tx = item.targetX * sx;
          const ty = item.targetY * sy;
          const dx = tx - cx;
          const dy = ty - cy;
          const dist = Math.hypot(dx, dy);
          if (dist > r + 6) {
            const start = {
              x: cx + (dx / dist) * (r + 4),
              y: cy + (dy / dist) * (r + 4),
            };
            parts.push(
              item.arrowStyle === "tapered"
                ? `<path d="${buildTaperedArrowPath(start, { x: tx, y: ty }, sw)}" fill="${color}" />`
                : buildLineArrowSvg(start, { x: tx, y: ty }, color, sw),
            );
          }
        }

        parts.push(
          `<circle cx="${fmt(cx)}" cy="${fmt(cy)}" r="${fmt(r)}" fill="${color}" />`,
          `<text x="${fmt(cx)}" y="${fmt(cy)}" fill="#FFFFFF" font-size="${fmt(fontSize)}" font-weight="700" text-anchor="middle" dominant-baseline="central" font-family='${ANNOTATION_FONT_STACK}'>${stepNumber}</text>`,
        );
        if (item.label !== undefined) {
          parts.push(renderLabelText(cx + r + 8, cy, item.label, resolveAnnotationColor(item.textColor ?? item.color, color), item.fontSize ?? DEFAULT_ANNOTATION_LABEL_FONT_SIZE, width, height, true));
        }
        layers.push(`<g${opacityAttr}>${parts.join("")}</g>`);
        break;
      }

      case "text": {
        const x = item.x * sx;
        const y = item.y * sy;
        const txtColor = resolveAnnotationColor(item.textColor ?? item.color, DEFAULT_ANNOTATION_COLOR);
        const { clampedX, clampedY, lineHeight, lines } = computeTextBlockLayout(item.text, x, y, item.fontSize, width, height);
        const textLines = lines.map((line, index) => {
          const ly = clampedY + lineHeight * (index + 0.5);
          return `<text x="${fmt(clampedX)}" y="${fmt(ly)}" fill="${txtColor}" font-size="${fmt(item.fontSize)}" font-weight="600" dominant-baseline="central" font-family='${ANNOTATION_FONT_STACK}'>${escapeXml(line)}</text>`;
        }).join("");
        layers.push(`<g${opacityAttr}>${textLines}</g>`);
        break;
      }
    }
  }

  const defs = useShadow
    ? `<defs><filter id="aster-ann-shadow" filterUnits="userSpaceOnUse" x="0" y="0" width="${width}" height="${height}"><feDropShadow dx="0" dy="1.5" stdDeviation="2.2" flood-color="#000000" flood-opacity="0.45" /></filter></defs>`
    : "";
  const content = useShadow
    ? `<g filter="url(#aster-ann-shadow)">${layers.join("")}</g>`
    : layers.join("");

  return `<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${height}" viewBox="0 0 ${width} ${height}">${defs}${content}</svg>`;
}
