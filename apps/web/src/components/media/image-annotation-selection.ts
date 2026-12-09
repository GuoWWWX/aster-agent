import type {
  ImageAnnotationEntry,
  ImageAnnotationPoint,
  ImageAnnotationStyle,
} from "./image-annotation-types.js";

export type AnnotationHandleId = "start" | "end" | "nw" | "ne" | "se" | "sw";

export type AnnotationSelectionHandle = {
  id: AnnotationHandleId;
  x: number;
  y: number;
  cursor: string;
};

export type AnnotationSelectionHit =
  | { kind: "handle"; handleId: AnnotationHandleId; cursor: string }
  | { kind: "body"; cursor: "move" };

/** Computes canvas-to-display and stroke normalization scales from natural and rendered dimensions. */
export function computeAnnotationScaleMetrics(
  naturalWidth: number,
  naturalHeight: number,
  renderedWidth: number,
): { displayScale: number; strokeScale: number } {
  const fallbackScale = Math.max(1, Math.max(naturalWidth, naturalHeight) / 1200);
  const displayScale = Math.max(
    0.05,
    naturalWidth > 0 && renderedWidth > 0 ? renderedWidth / naturalWidth : 1 / fallbackScale,
  );
  const strokeScale = Math.min(12, Math.max(1, 1 / displayScale));
  return { displayScale, strokeScale };
}

/** Computes the on-screen CSS diameter (in px) matching the active drawing stroke width. */
export function computeDotCursorDiameterPx(
  strokeWidth: number,
  displayScale: number,
  strokeScale: number,
  hasRenderedSize: boolean,
): number {
  const visualPx = hasRenderedSize ? strokeWidth * strokeScale * displayScale : strokeWidth;
  return Math.max(2, Math.min(96, Math.round(visualPx * 10) / 10));
}

/** Builds a centered colored dot SVG cursor fallback matching tool color and diameter. */
export function buildColoredDotCursor(diameterPx: number, color: string): string {
  const clamped = Math.max(4, Math.min(56, Math.round(diameterPx)));
  const box = clamped + 6;
  const center = box / 2;
  const radius = clamped / 2;
  const svg = [
    `<svg xmlns="http://www.w3.org/2000/svg" width="${box}" height="${box}" viewBox="0 0 ${box} ${box}">`,
    `<circle cx="${center}" cy="${center}" r="${radius + 1.4}" fill="none" stroke="rgba(15,23,42,0.55)" stroke-width="1"/>`,
    `<circle cx="${center}" cy="${center}" r="${radius + 0.6}" fill="none" stroke="rgba(255,255,255,0.92)" stroke-width="1.2"/>`,
    `<circle cx="${center}" cy="${center}" r="${radius}" fill="${color}"/>`,
    `</svg>`,
  ].join("");
  return `url("data:image/svg+xml,${encodeURIComponent(svg)}") ${Math.round(center)} ${Math.round(center)}, crosshair`;
}

/** Snaps a segment endpoint to 45-degree increments when Shift is held. */
export function snapSegmentEnd(
  anchor: ImageAnnotationPoint,
  target: ImageAnnotationPoint,
  shift: boolean,
): ImageAnnotationPoint {
  if (!shift) return target;
  const dx = target.x - anchor.x;
  const dy = target.y - anchor.y;
  const len = Math.hypot(dx, dy);
  if (len < 1) return target;
  const angle = Math.round(Math.atan2(dy, dx) / (Math.PI / 4)) * (Math.PI / 4);
  return { x: anchor.x + len * Math.cos(angle), y: anchor.y + len * Math.sin(angle) };
}

/** Applies compatible style fields to a selected annotation entry, returning the original ref if unchanged. */
export function applyStylePatchToAnnotationEntry(
  entry: ImageAnnotationEntry,
  patch: Partial<ImageAnnotationStyle>,
  displayScale: number,
  strokeScale: number,
): ImageAnnotationEntry {
  switch (entry.kind) {
    case "rect":
    case "ellipse":
    case "triangle": {
      const color = patch.color ?? entry.color;
      const strokeWidth = patch.strokeWidth !== undefined ? patch.strokeWidth * strokeScale : entry.strokeWidth;
      const lineDash = patch.lineDash ?? entry.lineDash;
      const fill = patch.shapeFill ?? entry.fill;
      if (color === entry.color && strokeWidth === entry.strokeWidth && lineDash === entry.lineDash && fill === entry.fill) {
        return entry;
      }
      return { ...entry, color, strokeWidth, lineDash, fill };
    }
    case "arrow": {
      const color = patch.color ?? entry.color;
      const strokeWidth = patch.strokeWidth !== undefined ? patch.strokeWidth * strokeScale : entry.strokeWidth;
      const arrowStyle = patch.arrowStyle ?? entry.arrowStyle;
      const lineDash = patch.lineDash ?? entry.lineDash;
      if (color === entry.color && strokeWidth === entry.strokeWidth && arrowStyle === entry.arrowStyle && lineDash === entry.lineDash) {
        return entry;
      }
      return { ...entry, color, strokeWidth, arrowStyle, lineDash };
    }
    case "line": {
      const color = patch.color ?? entry.color;
      const strokeWidth = patch.strokeWidth !== undefined ? patch.strokeWidth * strokeScale : entry.strokeWidth;
      const lineDash = patch.lineDash ?? entry.lineDash;
      if (color === entry.color && strokeWidth === entry.strokeWidth && lineDash === entry.lineDash) {
        return entry;
      }
      return { ...entry, color, strokeWidth, ...(lineDash === undefined ? {} : { lineDash }) };
    }
    case "pen": {
      const color = patch.color ?? entry.color;
      const strokeWidth = patch.strokeWidth !== undefined ? patch.strokeWidth * strokeScale : entry.strokeWidth;
      const lineDash = patch.lineDash ?? entry.lineDash;
      if (color === entry.color && strokeWidth === entry.strokeWidth && lineDash === entry.lineDash) {
        return entry;
      }
      return { ...entry, color, strokeWidth, ...(lineDash === undefined ? {} : { lineDash }) };
    }
    case "text": {
      const color = patch.color ?? entry.color;
      const fontSize = patch.fontSize !== undefined ? patch.fontSize / Math.max(0.05, displayScale) : entry.fontSize;
      const bold = patch.textBold ?? entry.bold;
      const background = patch.textBackground ?? entry.background;
      if (color === entry.color && fontSize === entry.fontSize && bold === entry.bold && background === entry.background) {
        return entry;
      }
      return { ...entry, color, fontSize, bold, background };
    }
    case "mosaic": {
      const brushSize = patch.mosaicBrushSize !== undefined ? patch.mosaicBrushSize * strokeScale : entry.brushSize;
      const blockSize = patch.mosaicBlockSize !== undefined ? patch.mosaicBlockSize * strokeScale : entry.blockSize;
      const style = patch.mosaicStyle ?? entry.style;
      if (brushSize === entry.brushSize && blockSize === entry.blockSize && style === entry.style) {
        return entry;
      }
      return { ...entry, brushSize, blockSize, style };
    }
  }
}

function estimateTextBounds(text: string, fontSize: number): { width: number; height: number } {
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
  return { width: width + 10, height: Math.max(lineHeight, lines.length * lineHeight + 6) };
}

/** Returns the tight axis-aligned bounding box of any annotation entry in natural image coordinates. */
export function getAnnotationBounds(entry: ImageAnnotationEntry): { x: number; y: number; width: number; height: number } {
  switch (entry.kind) {
    case "rect":
    case "triangle":
      return { x: entry.x, y: entry.y, width: entry.width, height: entry.height };
    case "ellipse":
      return { x: entry.cx - entry.rx, y: entry.cy - entry.ry, width: entry.rx * 2, height: entry.ry * 2 };
    case "arrow":
    case "line": {
      const minX = Math.min(entry.from.x, entry.to.x);
      const minY = Math.min(entry.from.y, entry.to.y);
      return {
        x: minX,
        y: minY,
        width: Math.abs(entry.to.x - entry.from.x),
        height: Math.abs(entry.to.y - entry.from.y),
      };
    }
    case "pen":
    case "mosaic": {
      if (entry.points.length === 0) return { x: 0, y: 0, width: 0, height: 0 };
      let minX = entry.points[0]!.x;
      let maxX = minX;
      let minY = entry.points[0]!.y;
      let maxY = minY;
      for (const pt of entry.points) {
        minX = Math.min(minX, pt.x);
        maxX = Math.max(maxX, pt.x);
        minY = Math.min(minY, pt.y);
        maxY = Math.max(maxY, pt.y);
      }
      return { x: minX, y: minY, width: maxX - minX, height: maxY - minY };
    }
    case "text": {
      const m = estimateTextBounds(entry.text, entry.fontSize);
      return { x: entry.x, y: entry.y, width: m.width, height: m.height };
    }
  }
}

/** Returns interactive drag handles for the given annotation entry. */
export function getSelectionHandles(entry: ImageAnnotationEntry): AnnotationSelectionHandle[] {
  if (entry.kind === "arrow" || entry.kind === "line") {
    return [
      { id: "start", x: entry.from.x, y: entry.from.y, cursor: "pointer" },
      { id: "end", x: entry.to.x, y: entry.to.y, cursor: "pointer" },
    ];
  }
  if (entry.kind === "rect" || entry.kind === "ellipse" || entry.kind === "triangle") {
    const { x, y, width, height } = getAnnotationBounds(entry);
    return [
      { id: "nw", x, y, cursor: "nwse-resize" },
      { id: "ne", x: x + width, y, cursor: "nesw-resize" },
      { id: "se", x: x + width, y: y + height, cursor: "nwse-resize" },
      { id: "sw", x, y: y + height, cursor: "nesw-resize" },
    ];
  }
  return [];
}

function distPointToSegment(pt: ImageAnnotationPoint, a: ImageAnnotationPoint, b: ImageAnnotationPoint): number {
  const vx = b.x - a.x;
  const vy = b.y - a.y;
  const lenSq = vx * vx + vy * vy;
  if (lenSq <= 1e-6) return Math.hypot(pt.x - a.x, pt.y - a.y);
  const t = Math.max(0, Math.min(1, ((pt.x - a.x) * vx + (pt.y - a.y) * vy) / lenSq));
  return Math.hypot(pt.x - (a.x + t * vx), pt.y - (a.y + t * vy));
}

function ccw(a: ImageAnnotationPoint, b: ImageAnnotationPoint, c: ImageAnnotationPoint): number {
  return (b.x - a.x) * (c.y - a.y) - (b.y - a.y) * (c.x - a.x);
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
  return !((d1 < 0 || d2 < 0 || d3 < 0) && (d1 > 0 || d2 > 0 || d3 > 0));
}

/** Hit-tests the currently selected annotation's handles and stroke/fill body. */
export function hitTestSelectedEntry(
  entry: ImageAnnotationEntry,
  pt: ImageAnnotationPoint,
  displayScale: number,
): AnnotationSelectionHit | null {
  const scale = Math.max(0.05, displayScale);
  const handleRadius = Math.max(8, 10 / scale);
  for (const handle of getSelectionHandles(entry)) {
    if (Math.hypot(pt.x - handle.x, pt.y - handle.y) <= handleRadius) {
      return { kind: "handle", handleId: handle.id, cursor: handle.cursor };
    }
  }

  const tol = Math.max(6, 8 / scale);
  switch (entry.kind) {
    case "arrow":
    case "line":
      return distPointToSegment(pt, entry.from, entry.to) <= Math.max(tol, entry.strokeWidth * 1.2)
        ? { kind: "body", cursor: "move" }
        : null;
    case "rect": {
      const edgeTol = Math.max(tol, entry.strokeWidth * 0.75);
      if (entry.fill) {
        return pt.x >= entry.x - tol && pt.x <= entry.x + entry.width + tol
          && pt.y >= entry.y - tol && pt.y <= entry.y + entry.height + tol
          ? { kind: "body", cursor: "move" }
          : null;
      }
      const tl = { x: entry.x, y: entry.y };
      const tr = { x: entry.x + entry.width, y: entry.y };
      const br = { x: entry.x + entry.width, y: entry.y + entry.height };
      const bl = { x: entry.x, y: entry.y + entry.height };
      const hit = distPointToSegment(pt, tl, tr) <= edgeTol
        || distPointToSegment(pt, tr, br) <= edgeTol
        || distPointToSegment(pt, br, bl) <= edgeTol
        || distPointToSegment(pt, bl, tl) <= edgeTol;
      return hit ? { kind: "body", cursor: "move" } : null;
    }
    case "triangle": {
      const a = { x: entry.x + entry.width / 2, y: entry.y };
      const b = { x: entry.x + entry.width, y: entry.y + entry.height };
      const c = { x: entry.x, y: entry.y + entry.height };
      const edgeTol = Math.max(tol, entry.strokeWidth * 0.75);
      const edgeHit = distPointToSegment(pt, a, b) <= edgeTol
        || distPointToSegment(pt, b, c) <= edgeTol
        || distPointToSegment(pt, c, a) <= edgeTol;
      if (edgeHit || (entry.fill && pointInTriangle(pt, a, b, c))) {
        return { kind: "body", cursor: "move" };
      }
      return null;
    }
    case "ellipse": {
      if (entry.fill) {
        const nx = (pt.x - entry.cx) / Math.max(1, entry.rx + tol);
        const ny = (pt.y - entry.cy) / Math.max(1, entry.ry + tol);
        return nx * nx + ny * ny <= 1 ? { kind: "body", cursor: "move" } : null;
      }
      const edgeTol = Math.max(tol, entry.strokeWidth * 0.75);
      const steps = 28;
      let prev = { x: entry.cx + entry.rx, y: entry.cy };
      for (let i = 1; i <= steps; i += 1) {
        const theta = (Math.PI * 2 * i) / steps;
        const cur = { x: entry.cx + entry.rx * Math.cos(theta), y: entry.cy + entry.ry * Math.sin(theta) };
        if (distPointToSegment(pt, prev, cur) <= edgeTol) return { kind: "body", cursor: "move" };
        prev = cur;
      }
      return null;
    }
    case "text": {
      const box = getAnnotationBounds(entry);
      return pt.x >= box.x - tol && pt.x <= box.x + box.width + tol
        && pt.y >= box.y - tol && pt.y <= box.y + box.height + tol
        ? { kind: "body", cursor: "move" }
        : null;
    }
    case "pen":
    case "mosaic": {
      const stroke = entry.kind === "pen" ? entry.strokeWidth : entry.brushSize;
      const hitTol = Math.max(tol, stroke * 0.6);
      if (entry.points.length === 1) {
        return Math.hypot(pt.x - entry.points[0]!.x, pt.y - entry.points[0]!.y) <= hitTol
          ? { kind: "body", cursor: "move" }
          : null;
      }
      for (let i = 1; i < entry.points.length; i += 1) {
        if (distPointToSegment(pt, entry.points[i - 1]!, entry.points[i]!) <= hitTol) {
          return { kind: "body", cursor: "move" };
        }
      }
      return null;
    }
  }
}

/** Translates any annotation entry by `(dx, dy)` in natural coordinates. */
export function translateAnnotationEntry(
  entry: ImageAnnotationEntry,
  dx: number,
  dy: number,
): ImageAnnotationEntry {
  switch (entry.kind) {
    case "rect":
    case "triangle":
    case "text":
      return { ...entry, x: entry.x + dx, y: entry.y + dy };
    case "ellipse":
      return { ...entry, cx: entry.cx + dx, cy: entry.cy + dy };
    case "arrow":
    case "line":
      return {
        ...entry,
        from: { x: entry.from.x + dx, y: entry.from.y + dy },
        to: { x: entry.to.x + dx, y: entry.to.y + dy },
      };
    case "pen":
    case "mosaic":
      return { ...entry, points: entry.points.map((pt) => ({ x: pt.x + dx, y: pt.y + dy })) };
  }
}

/** Resizes a selected annotation entry from one of its handles. */
export function resizeAnnotationEntryByHandle(
  entry: ImageAnnotationEntry,
  handleId: AnnotationHandleId,
  pt: ImageAnnotationPoint,
  shiftKey: boolean,
): ImageAnnotationEntry {
  if (entry.kind === "arrow" || entry.kind === "line") {
    if (handleId === "start") {
      return { ...entry, from: snapSegmentEnd(entry.to, pt, shiftKey) };
    }
    if (handleId === "end") {
      return { ...entry, to: snapSegmentEnd(entry.from, pt, shiftKey) };
    }
    return entry;
  }
  if (entry.kind !== "rect" && entry.kind !== "triangle" && entry.kind !== "ellipse") {
    return entry;
  }
  const box = getAnnotationBounds(entry);
  const anchorX = handleId === "nw" || handleId === "sw" ? box.x + box.width : box.x;
  const anchorY = handleId === "nw" || handleId === "ne" ? box.y + box.height : box.y;
  const defaultSignX = handleId === "nw" || handleId === "sw" ? -1 : 1;
  const defaultSignY = handleId === "nw" || handleId === "ne" ? -1 : 1;

  let dx = pt.x - anchorX;
  let dy = pt.y - anchorY;
  const sx = dx === 0 ? defaultSignX : Math.sign(dx);
  const sy = dy === 0 ? defaultSignY : Math.sign(dy);
  if (shiftKey) {
    const side = Math.max(4, Math.max(Math.abs(dx), Math.abs(dy)));
    dx = sx * side;
    dy = sy * side;
  } else {
    if (Math.abs(dx) < 4) dx = sx * 4;
    if (Math.abs(dy) < 4) dy = sy * 4;
  }

  const x = Math.min(anchorX, anchorX + dx);
  const y = Math.min(anchorY, anchorY + dy);
  const width = Math.abs(dx);
  const height = Math.abs(dy);
  if (entry.kind === "ellipse") {
    return { ...entry, cx: x + width / 2, cy: y + height / 2, rx: width / 2, ry: height / 2 };
  }
  return { ...entry, x, y, width, height };
}

/** Draws edit-only selection box & handles onto the live annotation canvas (never exported). */
export function drawSelectionOverlay(
  ctx: CanvasRenderingContext2D,
  entry: ImageAnnotationEntry,
  displayScale: number,
): void {
  const inv = 1 / Math.max(0.05, displayScale);
  ctx.save();
  if (entry.kind !== "arrow" && entry.kind !== "line") {
    const box = getAnnotationBounds(entry);
    const pad = 4 * inv;
    ctx.strokeStyle = "#38bdf8";
    ctx.lineWidth = 1.25 * inv;
    ctx.setLineDash([5 * inv, 4 * inv]);
    ctx.strokeRect(box.x - pad, box.y - pad, box.width + pad * 2, box.height + pad * 2);
  }
  ctx.setLineDash([]);
  const handleRadius = 4.5 * inv;
  ctx.fillStyle = "#ffffff";
  ctx.strokeStyle = "#2563eb";
  ctx.lineWidth = 1.75 * inv;
  for (const handle of getSelectionHandles(entry)) {
    ctx.beginPath();
    ctx.arc(handle.x, handle.y, handleRadius, 0, Math.PI * 2);
    ctx.fill();
    ctx.stroke();
  }
  ctx.restore();
}
