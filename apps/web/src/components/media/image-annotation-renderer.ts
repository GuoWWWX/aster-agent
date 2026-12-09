import {
  computeLineArrowPoints,
  computeTaperedArrowPoints,
  drawArrowAnnotation,
  resolveLineDashPattern,
} from "./image-annotation-arrow-geometry.js";
import type {
  ImageAnnotationEntry,
  ImageAnnotationMosaicStyle,
  ImageAnnotationPoint,
} from "./image-annotation-types.js";

export {
  computeLineArrowPoints,
  computeTaperedArrowPoints,
  drawArrowAnnotation,
  resolveLineDashPattern,
};

const FONT_STACK = '"Microsoft YaHei", "Segoe UI", system-ui, sans-serif';

function clamp(value: number, min: number, max: number): number {
  return Math.max(min, Math.min(max, value));
}

function distPointToSegment(pt: ImageAnnotationPoint, a: ImageAnnotationPoint, b: ImageAnnotationPoint): number {
  const vx = b.x - a.x;
  const vy = b.y - a.y;
  const lenSq = vx * vx + vy * vy;
  if (lenSq <= 1e-6) return Math.hypot(pt.x - a.x, pt.y - a.y);
  const t = clamp(((pt.x - a.x) * vx + (pt.y - a.y) * vy) / lenSq, 0, 1);
  return Math.hypot(pt.x - (a.x + t * vx), pt.y - (a.y + t * vy));
}

function ccw(a: ImageAnnotationPoint, b: ImageAnnotationPoint, c: ImageAnnotationPoint): number {
  return (b.x - a.x) * (c.y - a.y) - (b.y - a.y) * (c.x - a.x);
}

function segmentsIntersect(
  a1: ImageAnnotationPoint,
  a2: ImageAnnotationPoint,
  b1: ImageAnnotationPoint,
  b2: ImageAnnotationPoint,
): boolean {
  const maxAx = Math.max(a1.x, a2.x), minAx = Math.min(a1.x, a2.x);
  const maxAy = Math.max(a1.y, a2.y), minAy = Math.min(a1.y, a2.y);
  const maxBx = Math.max(b1.x, b2.x), minBx = Math.min(b1.x, b2.x);
  const maxBy = Math.max(b1.y, b2.y), minBy = Math.min(b1.y, b2.y);
  if (maxAx < minBx || maxBx < minAx || maxAy < minBy || maxBy < minAy) return false;
  const d1 = ccw(a1, a2, b1);
  const d2 = ccw(a1, a2, b2);
  const d3 = ccw(b1, b2, a1);
  const d4 = ccw(b1, b2, a2);
  return ((d1 > 0 && d2 < 0) || (d1 < 0 && d2 > 0))
    && ((d3 > 0 && d4 < 0) || (d3 < 0 && d4 > 0));
}

function distSegments(
  a1: ImageAnnotationPoint,
  a2: ImageAnnotationPoint,
  b1: ImageAnnotationPoint,
  b2: ImageAnnotationPoint,
): number {
  if (segmentsIntersect(a1, a2, b1, b2)) return 0;
  return Math.min(
    distPointToSegment(a1, b1, b2),
    distPointToSegment(a2, b1, b2),
    distPointToSegment(b1, a1, a2),
    distPointToSegment(b2, a1, a2),
  );
}

function pointInRect(pt: ImageAnnotationPoint, x: number, y: number, w: number, h: number, pad: number): boolean {
  return pt.x >= x - pad && pt.x <= x + w + pad && pt.y >= y - pad && pt.y <= y + h + pad;
}

function estimateTextBlockMetrics(text: string, fontSize: number): { width: number; height: number; lineHeight: number; lines: string[] } {
  const lines = text.split(/\r?\n/u);
  const lineHeight = Math.round(fontSize * 1.35);
  let width = fontSize;
  for (const line of lines) {
    let w = 0;
    for (const ch of line) {
      w += /[\u2e80-\uffff]/u.test(ch) ? fontSize : fontSize * 0.6;
    }
    width = Math.max(width, w);
  }
  return { width: width + 10, height: Math.max(lineHeight, lines.length * lineHeight + 6), lineHeight, lines };
}

function hitRectEdges(x: number, y: number, w: number, h: number, p1: ImageAnnotationPoint, p2: ImageAnnotationPoint, threshold: number): boolean {
  const tl = { x, y };
  const tr = { x: x + w, y };
  const br = { x: x + w, y: y + h };
  const bl = { x, y: y + h };
  return distSegments(tl, tr, p1, p2) <= threshold
    || distSegments(tr, br, p1, p2) <= threshold
    || distSegments(br, bl, p1, p2) <= threshold
    || distSegments(bl, tl, p1, p2) <= threshold;
}

function triangleVertices(
  x: number,
  y: number,
  w: number,
  h: number,
): [ImageAnnotationPoint, ImageAnnotationPoint, ImageAnnotationPoint] {
  return [
    { x: x + w / 2, y },
    { x: x + w, y: y + h },
    { x, y: y + h },
  ];
}

function pointInTriangle(
  pt: ImageAnnotationPoint,
  a: ImageAnnotationPoint,
  b: ImageAnnotationPoint,
  c: ImageAnnotationPoint,
): boolean {
  const d1 = ccw(a, b, pt);
  const d2 = ccw(b, c, pt);
  const d3 = ccw(c, a, pt);
  const hasNeg = d1 < 0 || d2 < 0 || d3 < 0;
  const hasPos = d1 > 0 || d2 > 0 || d3 > 0;
  return !(hasNeg && hasPos);
}

function hitTriangleEdges(
  a: ImageAnnotationPoint,
  b: ImageAnnotationPoint,
  c: ImageAnnotationPoint,
  p1: ImageAnnotationPoint,
  p2: ImageAnnotationPoint,
  threshold: number,
): boolean {
  return distSegments(a, b, p1, p2) <= threshold
    || distSegments(b, c, p1, p2) <= threshold
    || distSegments(c, a, p1, p2) <= threshold;
}

function splitPolylineByEraser(
  points: readonly ImageAnnotationPoint[],
  p1: ImageAnnotationPoint,
  p2: ImageAnnotationPoint,
  threshold: number,
): ImageAnnotationPoint[][] {
  if (points.length === 0) return [];
  if (points.length === 1) {
    return distPointToSegment(points[0]!, p1, p2) <= threshold ? [] : [[points[0]!]];
  }
  const survivors: ImageAnnotationPoint[][] = [];
  let current: ImageAnnotationPoint[] = [];

  for (let i = 0; i < points.length; i++) {
    const pt = points[i]!;
    const hitPoint = distPointToSegment(pt, p1, p2) <= threshold;
    if (hitPoint) {
      if (current.length >= 2) survivors.push(current);
      current = [];
      continue;
    }
    if (current.length > 0 && distSegments(current[current.length - 1]!, pt, p1, p2) <= threshold) {
      if (current.length >= 2) survivors.push(current);
      current = [pt];
      continue;
    }
    current.push(pt);
  }
  if (current.length >= 2) survivors.push(current);
  return survivors;
}

/** Erases intersected shapes and splits crossed freehand/mosaic strokes into surviving segments. */
export function eraseAnnotationsAlongSegment(
  entries: readonly ImageAnnotationEntry[],
  p1: ImageAnnotationPoint,
  p2: ImageAnnotationPoint,
  eraserRadius: number,
): ImageAnnotationEntry[] {
  const next: ImageAnnotationEntry[] = [];
  let splitSeq = 0;

  for (const entry of entries) {
    switch (entry.kind) {
      case "rect": {
        const tol = eraserRadius + entry.strokeWidth * 0.6;
        const hit = entry.fill
          ? pointInRect(p1, entry.x, entry.y, entry.width, entry.height, eraserRadius)
            || pointInRect(p2, entry.x, entry.y, entry.width, entry.height, eraserRadius)
            || hitRectEdges(entry.x, entry.y, entry.width, entry.height, p1, p2, eraserRadius)
          : hitRectEdges(entry.x, entry.y, entry.width, entry.height, p1, p2, tol);
        if (!hit) next.push(entry);
        break;
      }
      case "triangle": {
        const [a, b, c] = triangleVertices(entry.x, entry.y, entry.width, entry.height);
        const tol = eraserRadius + entry.strokeWidth * 0.6;
        const hit = entry.fill
          ? pointInTriangle(p1, a, b, c)
            || pointInTriangle(p2, a, b, c)
            || hitTriangleEdges(a, b, c, p1, p2, eraserRadius)
          : hitTriangleEdges(a, b, c, p1, p2, tol);
        if (!hit) next.push(entry);
        break;
      }
      case "ellipse": {
        const tol = eraserRadius + entry.strokeWidth * 0.6;
        if (entry.fill) {
          const checkFill = (pt: ImageAnnotationPoint) => {
            const nx = (pt.x - entry.cx) / Math.max(1, entry.rx + eraserRadius);
            const ny = (pt.y - entry.cy) / Math.max(1, entry.ry + eraserRadius);
            return nx * nx + ny * ny <= 1;
          };
          if (checkFill(p1) || checkFill(p2)) break;
        }
        const steps = 28;
        let hit = false;
        let prev = { x: entry.cx + entry.rx, y: entry.cy };
        for (let i = 1; i <= steps; i++) {
          const theta = (Math.PI * 2 * i) / steps;
          const cur = { x: entry.cx + entry.rx * Math.cos(theta), y: entry.cy + entry.ry * Math.sin(theta) };
          if (distSegments(prev, cur, p1, p2) <= tol) {
            hit = true;
            break;
          }
          prev = cur;
        }
        if (!hit) next.push(entry);
        break;
      }
      case "arrow": {
        const tol = eraserRadius + Math.max(5, entry.strokeWidth * 1.4);
        if (distSegments(entry.from, entry.to, p1, p2) > tol) next.push(entry);
        break;
      }
      case "line": {
        const tol = eraserRadius + Math.max(3, entry.strokeWidth * 0.8);
        if (distSegments(entry.from, entry.to, p1, p2) > tol) next.push(entry);
        break;
      }
      case "text": {
        const m = estimateTextBlockMetrics(entry.text, entry.fontSize);
        const hit = pointInRect(p1, entry.x, entry.y, m.width, m.height, eraserRadius)
          || pointInRect(p2, entry.x, entry.y, m.width, m.height, eraserRadius)
          || hitRectEdges(entry.x, entry.y, m.width, m.height, p1, p2, eraserRadius);
        if (!hit) next.push(entry);
        break;
      }
      case "pen": {
        const pieces = splitPolylineByEraser(entry.points, p1, p2, eraserRadius + entry.strokeWidth * 0.6);
        for (const pts of pieces) {
          next.push(pieces.length === 1 && pts.length === entry.points.length
            ? entry
            : { ...entry, id: `${entry.id}-s${++splitSeq}`, points: pts });
        }
        break;
      }
      case "mosaic": {
        const pieces = splitPolylineByEraser(entry.points, p1, p2, eraserRadius + entry.brushSize * 0.45);
        for (const pts of pieces) {
          next.push(pieces.length === 1 && pts.length === entry.points.length
            ? entry
            : { ...entry, id: `${entry.id}-s${++splitSeq}`, points: pts });
        }
        break;
      }
    }
  }
  return next;
}

/** Caches offscreen pixelated and blurred image surfaces for real-time mosaic painting. */
export class MosaicSurfaceCache {
  private source: CanvasImageSource | null = null;
  private sourceKey = "";
  private width = 0;
  private height = 0;
  private readonly surfaces = new Map<string, HTMLCanvasElement>();
  private maskCanvas: HTMLCanvasElement | null = null;

  public getMaskCanvas(width: number, height: number, ownerDocument?: Document | null): HTMLCanvasElement | null {
    const doc = ownerDocument ?? (typeof document !== "undefined" ? document : null);
    if (doc === null || width <= 0 || height <= 0) return null;
    if (this.maskCanvas === null || this.maskCanvas.ownerDocument !== doc) {
      this.maskCanvas = doc.createElement("canvas");
    }
    if (this.maskCanvas.width !== width || this.maskCanvas.height !== height) {
      this.maskCanvas.width = width;
      this.maskCanvas.height = height;
    }
    return this.maskCanvas;
  }

  public getSurface(
    source: CanvasImageSource,
    width: number,
    height: number,
    style: ImageAnnotationMosaicStyle,
    blockSize: number,
    ownerDocument?: Document | null,
  ): HTMLCanvasElement | null {
    const doc = ownerDocument ?? (typeof document !== "undefined" ? document : null);
    if (doc === null || width <= 0 || height <= 0) return null;
    const isHtmlImage = typeof HTMLImageElement !== "undefined" && source instanceof HTMLImageElement;
    if (isHtmlImage && (!source.complete || source.naturalWidth === 0)) return null;
    const nextSourceKey = isHtmlImage ? (source.currentSrc || source.src) : "";
    if (
      this.source !== source
      || this.sourceKey !== nextSourceKey
      || this.width !== width
      || this.height !== height
    ) {
      this.source = source;
      this.sourceKey = nextSourceKey;
      this.width = width;
      this.height = height;
      this.surfaces.clear();
    }
    const clampedBlock = Math.max(4, Math.round(blockSize));
    const key = `${style}:${clampedBlock}`;
    const cached = this.surfaces.get(key);
    if (cached !== undefined && cached.ownerDocument === doc) return cached;

    const out = doc.createElement("canvas");
    out.width = width;
    out.height = height;
    const outCtx = out.getContext("2d");
    if (!outCtx) return null;

    if (style === "pixel") {
      const tiny = doc.createElement("canvas");
      tiny.width = Math.max(1, Math.ceil(width / clampedBlock));
      tiny.height = Math.max(1, Math.ceil(height / clampedBlock));
      const tinyCtx = tiny.getContext("2d");
      if (!tinyCtx) return null;
      tinyCtx.imageSmoothingEnabled = false;
      tinyCtx.drawImage(source, 0, 0, tiny.width, tiny.height);
      outCtx.imageSmoothingEnabled = false;
      outCtx.drawImage(tiny, 0, 0, width, height);
    } else {
      const blurRadius = Math.max(4, Math.round(clampedBlock * 0.9));
      outCtx.filter = `blur(${blurRadius}px)`;
      outCtx.drawImage(source, 0, 0, width, height);
      outCtx.filter = "none";
    }

    this.surfaces.set(key, out);
    return out;
  }
}

function strokeSmoothPath(ctx: CanvasRenderingContext2D, points: readonly ImageAnnotationPoint[]): void {
  if (points.length === 0) return;
  ctx.beginPath();
  ctx.moveTo(points[0]!.x, points[0]!.y);
  if (points.length === 1) {
    ctx.lineTo(points[0]!.x + 0.1, points[0]!.y + 0.1);
    return;
  }
  for (let i = 1; i < points.length - 1; i++) {
    const midX = (points[i]!.x + points[i + 1]!.x) / 2;
    const midY = (points[i]!.y + points[i + 1]!.y) / 2;
    ctx.quadraticCurveTo(points[i]!.x, points[i]!.y, midX, midY);
  }
  const last = points[points.length - 1]!;
  ctx.lineTo(last.x, last.y);
}

function drawVectorEntry(ctx: CanvasRenderingContext2D, entry: Exclude<ImageAnnotationEntry, { kind: "mosaic" }>): void {
  ctx.save();
  switch (entry.kind) {
    case "rect": {
      ctx.lineWidth = entry.strokeWidth;
      ctx.strokeStyle = entry.color;
      ctx.fillStyle = entry.color;
      const dash = resolveLineDashPattern(entry.lineDash, entry.strokeWidth);
      if (dash.length > 0) {
        ctx.setLineDash(dash);
        ctx.lineCap = "butt";
      }
      if (entry.fill) {
        ctx.save();
        ctx.globalAlpha = 0.22;
        ctx.fillRect(entry.x, entry.y, entry.width, entry.height);
        ctx.restore();
      }
      ctx.strokeRect(entry.x, entry.y, entry.width, entry.height);
      break;
    }
    case "ellipse": {
      ctx.lineWidth = entry.strokeWidth;
      ctx.strokeStyle = entry.color;
      ctx.fillStyle = entry.color;
      const dash = resolveLineDashPattern(entry.lineDash, entry.strokeWidth);
      if (dash.length > 0) {
        ctx.setLineDash(dash);
        ctx.lineCap = "butt";
      }
      ctx.beginPath();
      ctx.ellipse(entry.cx, entry.cy, Math.max(1, entry.rx), Math.max(1, entry.ry), 0, 0, Math.PI * 2);
      if (entry.fill) {
        ctx.save();
        ctx.globalAlpha = 0.22;
        ctx.fill();
        ctx.restore();
      }
      ctx.stroke();
      break;
    }
    case "triangle": {
      const [a, b, c] = triangleVertices(entry.x, entry.y, entry.width, entry.height);
      ctx.lineWidth = entry.strokeWidth;
      ctx.strokeStyle = entry.color;
      ctx.fillStyle = entry.color;
      ctx.lineJoin = "round";
      const dash = resolveLineDashPattern(entry.lineDash, entry.strokeWidth);
      if (dash.length > 0) {
        ctx.setLineDash(dash);
        ctx.lineCap = "butt";
      }
      ctx.beginPath();
      ctx.moveTo(a.x, a.y);
      ctx.lineTo(b.x, b.y);
      ctx.lineTo(c.x, c.y);
      ctx.closePath();
      if (entry.fill) {
        ctx.save();
        ctx.globalAlpha = 0.22;
        ctx.fill();
        ctx.restore();
      }
      ctx.stroke();
      break;
    }
    case "arrow": {
      drawArrowAnnotation(ctx, entry.from, entry.to, entry.color, entry.strokeWidth, entry.arrowStyle, entry.lineDash);
      break;
    }
    case "line": {
      ctx.strokeStyle = entry.color;
      ctx.lineWidth = entry.strokeWidth;
      const dash = resolveLineDashPattern(entry.lineDash ?? (entry.dashed ? "dashed" : "solid"), entry.strokeWidth);
      ctx.lineCap = dash.length > 0 ? "butt" : "round";
      if (dash.length > 0) ctx.setLineDash(dash);
      ctx.beginPath();
      ctx.moveTo(entry.from.x, entry.from.y);
      ctx.lineTo(entry.to.x, entry.to.y);
      ctx.stroke();
      break;
    }
    case "pen": {
      if (entry.points.length === 1) {
        const pt = entry.points[0]!;
        ctx.fillStyle = entry.color;
        ctx.beginPath();
        ctx.arc(pt.x, pt.y, Math.max(1, entry.strokeWidth / 2), 0, Math.PI * 2);
        ctx.fill();
        break;
      }
      ctx.strokeStyle = entry.color;
      ctx.lineWidth = entry.strokeWidth;
      const dash = resolveLineDashPattern(entry.lineDash ?? "solid", entry.strokeWidth);
      ctx.lineCap = dash.length > 0 ? "butt" : "round";
      ctx.lineJoin = "round";
      if (dash.length > 0) ctx.setLineDash(dash);
      strokeSmoothPath(ctx, entry.points);
      ctx.stroke();
      break;
    }
    case "text": {
      const m = estimateTextBlockMetrics(entry.text, entry.fontSize);
      ctx.font = `${entry.bold ? "700" : "500"} ${entry.fontSize}px ${FONT_STACK}`;
      ctx.textBaseline = "top";
      if (entry.background) {
        ctx.save();
        ctx.fillStyle = "rgba(15, 23, 42, 0.78)";
        ctx.beginPath();
        ctx.roundRect(entry.x - 4, entry.y - 2, m.width + 2, m.height, 4);
        ctx.fill();
        ctx.restore();
      } else {
        ctx.shadowColor = "rgba(0, 0, 0, 0.45)";
        ctx.shadowBlur = 3;
        ctx.shadowOffsetY = 1;
      }
      ctx.fillStyle = entry.color;
      m.lines.forEach((line, idx) => {
        ctx.fillText(line, entry.x, entry.y + idx * m.lineHeight);
      });
      break;
    }
  }
  ctx.restore();
}

/** Draws all annotation entries (mosaics first, then vectors) onto the overlay canvas. */
export function renderAnnotationsToCanvas(
  ctx: CanvasRenderingContext2D,
  width: number,
  height: number,
  baseImage: CanvasImageSource | null,
  entries: readonly ImageAnnotationEntry[],
  cache: MosaicSurfaceCache,
  options?: { clear?: boolean },
): void {
  if (options?.clear !== false) {
    ctx.clearRect(0, 0, width, height);
  }
  const ownerDocument = ctx.canvas?.ownerDocument ?? (typeof document !== "undefined" ? document : null);
  for (const entry of entries) {
    if (entry.kind !== "mosaic" || baseImage === null) continue;
    const mosaicSurface = cache.getSurface(baseImage, width, height, entry.style, entry.blockSize, ownerDocument);
    const maskCanvas = cache.getMaskCanvas(width, height, ownerDocument);
    const maskCtx = maskCanvas?.getContext("2d");
    if (!mosaicSurface || !maskCanvas || !maskCtx) continue;

    maskCtx.save();
    maskCtx.clearRect(0, 0, width, height);
    if (entry.points.length === 1) {
      const pt = entry.points[0]!;
      maskCtx.fillStyle = "#000000";
      maskCtx.beginPath();
      maskCtx.arc(pt.x, pt.y, Math.max(1, entry.brushSize / 2), 0, Math.PI * 2);
      maskCtx.fill();
    } else {
      maskCtx.strokeStyle = "#000000";
      maskCtx.lineWidth = entry.brushSize;
      maskCtx.lineCap = "round";
      maskCtx.lineJoin = "round";
      strokeSmoothPath(maskCtx, entry.points);
      maskCtx.stroke();
    }
    maskCtx.globalCompositeOperation = "source-in";
    maskCtx.drawImage(mosaicSurface, 0, 0, width, height);
    maskCtx.restore();

    ctx.drawImage(maskCanvas, 0, 0, width, height);
  }

  for (const entry of entries) {
    if (entry.kind === "mosaic") continue;
    drawVectorEntry(ctx, entry);
  }
}

/** Composites the source image and all annotations into a PNG Blob for copying or downloading. */
export async function renderCompositePngBlob(
  baseImage: HTMLImageElement,
  entries: readonly ImageAnnotationEntry[],
): Promise<Blob> {
  const width = Math.max(1, baseImage.naturalWidth || baseImage.clientWidth);
  const height = Math.max(1, baseImage.naturalHeight || baseImage.clientHeight);
  const ownerDocument = baseImage.ownerDocument ?? document;
  const canvas = ownerDocument.createElement("canvas");
  canvas.width = width;
  canvas.height = height;
  const ctx = canvas.getContext("2d");
  if (!ctx) throw new Error("无法创建图片导出画布。");

  ctx.drawImage(baseImage, 0, 0, width, height);
  if (entries.length > 0) {
    const cache = new MosaicSurfaceCache();
    renderAnnotationsToCanvas(ctx, width, height, baseImage, entries, cache, { clear: false });
  }

  return await new Promise<Blob>((resolve, reject) => {
    canvas.toBlob((blob) => {
      if (blob) resolve(blob);
      else reject(new Error("图片编码失败，请重试。"));
    }, "image/png");
  });
}

/** Encodes a Blob into a raw base64 payload string (without data-URL prefix). */
export async function readBlobAsBase64(blob: Blob, ownerDocument?: Document): Promise<string> {
  return await new Promise<string>((resolve, reject) => {
    const FileReaderCtor = ownerDocument?.defaultView?.FileReader ?? FileReader;
    const reader = new FileReaderCtor();
    reader.onerror = () => reject(reader.error ?? new Error("无法编码图片数据。"));
    reader.onload = () => {
      if (typeof reader.result !== "string") {
        reject(new Error("无法编码图片数据。"));
        return;
      }
      const sep = reader.result.indexOf(",");
      if (sep < 0) {
        reject(new Error("无法编码图片数据。"));
        return;
      }
      resolve(reader.result.slice(sep + 1));
    };
    reader.readAsDataURL(blob);
  });
}
