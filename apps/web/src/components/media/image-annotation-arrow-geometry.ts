import type {
  ImageAnnotationArrowStyle,
  ImageAnnotationLineDash,
  ImageAnnotationPoint,
} from "./image-annotation-types.js";

/** Maps a line-dash preset into canvas `setLineDash` intervals scaled by stroke width. */
export function resolveLineDashPattern(
  lineDash: ImageAnnotationLineDash,
  strokeWidth: number,
): number[] {
  const sw = Math.max(2, strokeWidth);
  switch (lineDash) {
    case "solid":
      return [];
    case "dashed":
      return [sw * 4.2, sw * 2.4];
    case "dotted":
      return [Math.max(1.5, sw * 1.15), sw * 2.1];
    case "dash-dot":
      return [sw * 4.6, sw * 2.0, Math.max(1.5, sw * 1.15), sw * 2.0];
    case "dash-dot-dot":
      return [sw * 4.6, sw * 1.8, Math.max(1.5, sw * 1.15), sw * 1.6, Math.max(1.5, sw * 1.15), sw * 1.8];
  }
}

/** Computes the 6-vertex swept-back barbed needle-tail arrow polygon pointing from `from` to `to`. */
export function computeTaperedArrowPoints(
  from: ImageAnnotationPoint,
  to: ImageAnnotationPoint,
  strokeWidth = 4,
): ImageAnnotationPoint[] | null {
  const dx = to.x - from.x;
  const dy = to.y - from.y;
  const dist = Math.hypot(dx, dy);
  if (dist < 2) return null;

  const ux = dx / dist;
  const uy = dy / dist;
  const nx = -uy;
  const ny = ux;

  const targetHeadLen = Math.max(14, strokeWidth * 4.2 + 8);
  const headLen = Math.min(dist * 0.62, targetHeadLen);
  const headHalfW = headLen * 0.44;
  const neckBack = headLen * 0.68;
  const neckHalfW = Math.min(headHalfW * 0.52, Math.max(1.6, strokeWidth * 0.85));

  const bx = to.x - ux * headLen;
  const by = to.y - uy * headLen;
  const neckX = to.x - ux * neckBack;
  const neckY = to.y - uy * neckBack;

  return [
    { x: to.x, y: to.y },
    { x: bx + nx * headHalfW, y: by + ny * headHalfW },
    { x: neckX + nx * neckHalfW, y: neckY + ny * neckHalfW },
    { x: from.x, y: from.y },
    { x: neckX - nx * neckHalfW, y: neckY - ny * neckHalfW },
    { x: bx - nx * headHalfW, y: by - ny * headHalfW },
  ];
}

/** Computes shaft end and 4-vertex swept-back notched arrowhead for line-style arrows. */
export function computeLineArrowPoints(
  from: ImageAnnotationPoint,
  to: ImageAnnotationPoint,
  strokeWidth = 4,
  maxHeadFraction = 0.55,
): { shaftEnd: ImageAnnotationPoint; head: [ImageAnnotationPoint, ImageAnnotationPoint, ImageAnnotationPoint, ImageAnnotationPoint] } | null {
  const dx = to.x - from.x;
  const dy = to.y - from.y;
  const dist = Math.hypot(dx, dy);
  if (dist < 2) return null;

  const ux = dx / dist;
  const uy = dy / dist;
  const nx = -uy;
  const ny = ux;

  const headLen = Math.min(dist * maxHeadFraction, Math.max(12, strokeWidth * 3.8 + 6));
  const wing = headLen * 0.48;
  const bx = to.x - ux * headLen;
  const by = to.y - uy * headLen;
  const notchBack = headLen * 0.72;
  const notch = { x: to.x - ux * notchBack, y: to.y - uy * notchBack };

  return {
    shaftEnd: { x: notch.x + ux * (strokeWidth * 0.45), y: notch.y + uy * (strokeWidth * 0.45) },
    head: [
      { x: to.x, y: to.y },
      { x: bx + nx * wing, y: by + ny * wing },
      notch,
      { x: bx - nx * wing, y: by - ny * wing },
    ],
  };
}

function fillPolygon(ctx: CanvasRenderingContext2D, points: readonly ImageAnnotationPoint[]): void {
  if (points.length === 0) return;
  ctx.beginPath();
  ctx.moveTo(points[0]!.x, points[0]!.y);
  for (let i = 1; i < points.length; i += 1) {
    ctx.lineTo(points[i]!.x, points[i]!.y);
  }
  ctx.closePath();
  ctx.fill();
}

function strokeShaft(
  ctx: CanvasRenderingContext2D,
  start: ImageAnnotationPoint,
  end: ImageAnnotationPoint,
  strokeWidth: number,
  lineDash: ImageAnnotationLineDash,
): void {
  const dash = resolveLineDashPattern(lineDash, strokeWidth);
  ctx.save();
  ctx.lineWidth = strokeWidth;
  ctx.lineCap = dash.length > 0 ? "butt" : "round";
  if (dash.length > 0) ctx.setLineDash(dash);
  ctx.beginPath();
  ctx.moveTo(start.x, start.y);
  ctx.lineTo(end.x, end.y);
  ctx.stroke();
  ctx.restore();
}

function drawOpenHead(
  ctx: CanvasRenderingContext2D,
  tip: ImageAnnotationPoint,
  ux: number,
  uy: number,
  dist: number,
  strokeWidth: number,
  maxHeadFraction: number,
): void {
  const nx = -uy;
  const ny = ux;
  const headLen = Math.min(dist * maxHeadFraction, Math.max(12, strokeWidth * 3.4 + 6));
  const wing = headLen * 0.52;
  const bx = tip.x - ux * headLen;
  const by = tip.y - uy * headLen;
  ctx.save();
  ctx.lineWidth = strokeWidth;
  ctx.lineCap = "round";
  ctx.lineJoin = "round";
  ctx.setLineDash([]);
  ctx.beginPath();
  ctx.moveTo(bx + nx * wing, by + ny * wing);
  ctx.lineTo(tip.x, tip.y);
  ctx.lineTo(bx - nx * wing, by - ny * wing);
  ctx.stroke();
  ctx.restore();
}

function drawStopBar(
  ctx: CanvasRenderingContext2D,
  pt: ImageAnnotationPoint,
  nx: number,
  ny: number,
  strokeWidth: number,
): void {
  const barHalf = Math.max(6, strokeWidth * 2.4 + 3);
  ctx.save();
  ctx.lineWidth = Math.max(1.5, strokeWidth * 0.9);
  ctx.lineCap = "round";
  ctx.setLineDash([]);
  ctx.beginPath();
  ctx.moveTo(pt.x - nx * barHalf, pt.y - ny * barHalf);
  ctx.lineTo(pt.x + nx * barHalf, pt.y + ny * barHalf);
  ctx.stroke();
  ctx.restore();
}

/** Renders all 10 line & arrow endpoint styles onto the 2D canvas context. */
export function drawArrowAnnotation(
  ctx: CanvasRenderingContext2D,
  from: ImageAnnotationPoint,
  to: ImageAnnotationPoint,
  color: string,
  strokeWidth: number,
  arrowStyle: ImageAnnotationArrowStyle,
  lineDash: ImageAnnotationLineDash,
): void {
  const dx = to.x - from.x;
  const dy = to.y - from.y;
  const dist = Math.hypot(dx, dy);
  if (dist < 2) return;

  const ux = dx / dist;
  const uy = dy / dist;
  const nx = -uy;
  const ny = ux;

  ctx.fillStyle = color;
  ctx.strokeStyle = color;

  switch (arrowStyle) {
    case "tapered": {
      if (lineDash === "solid") {
        const poly = computeTaperedArrowPoints(from, to, strokeWidth);
        if (poly) fillPolygon(ctx, poly);
        break;
      }
      const line = computeLineArrowPoints(from, to, strokeWidth);
      if (line) {
        strokeShaft(ctx, from, line.shaftEnd, strokeWidth, lineDash);
        fillPolygon(ctx, line.head);
      }
      break;
    }
    case "tapered-hollow": {
      const headLen = Math.min(dist * 0.56, Math.max(14, strokeWidth * 4.0 + 8));
      const headHalfW = headLen * 0.44;
      const notchBack = headLen * 0.72;
      const bx = to.x - ux * headLen;
      const by = to.y - uy * headLen;
      const notch = { x: to.x - ux * notchBack, y: to.y - uy * notchBack };
      const outlineWidth = Math.max(1.5, strokeWidth * 0.48);
      if (lineDash === "solid") {
        const neckHalf = Math.min(headHalfW * 0.42, Math.max(1.2, strokeWidth * 0.55));
        fillPolygon(ctx, [
          from,
          { x: notch.x + nx * neckHalf, y: notch.y + ny * neckHalf },
          { x: notch.x - nx * neckHalf, y: notch.y - ny * neckHalf },
        ]);
      } else {
        strokeShaft(
          ctx,
          from,
          { x: notch.x + ux * (outlineWidth * 0.4), y: notch.y + uy * (outlineWidth * 0.4) },
          strokeWidth,
          lineDash,
        );
      }
      ctx.save();
      ctx.lineWidth = outlineWidth;
      ctx.lineJoin = "round";
      ctx.setLineDash([]);
      ctx.beginPath();
      ctx.moveTo(to.x, to.y);
      ctx.lineTo(bx + nx * headHalfW, by + ny * headHalfW);
      ctx.lineTo(notch.x, notch.y);
      ctx.lineTo(bx - nx * headHalfW, by - ny * headHalfW);
      ctx.closePath();
      ctx.stroke();
      ctx.restore();
      break;
    }
    case "open": {
      const inset = Math.min(dist * 0.15, strokeWidth * 0.35);
      strokeShaft(ctx, from, { x: to.x - ux * inset, y: to.y - uy * inset }, strokeWidth, lineDash);
      drawOpenHead(ctx, to, ux, uy, dist, strokeWidth, 0.48);
      break;
    }
    case "double-open": {
      const inset = Math.min(dist * 0.15, strokeWidth * 0.35);
      strokeShaft(
        ctx,
        { x: from.x + ux * inset, y: from.y + uy * inset },
        { x: to.x - ux * inset, y: to.y - uy * inset },
        strokeWidth,
        lineDash,
      );
      drawOpenHead(ctx, to, ux, uy, dist, strokeWidth, 0.38);
      drawOpenHead(ctx, from, -ux, -uy, dist, strokeWidth, 0.38);
      break;
    }
    case "barbed": {
      const line = computeLineArrowPoints(from, to, strokeWidth);
      if (line) {
        strokeShaft(ctx, from, line.shaftEnd, strokeWidth, lineDash);
        fillPolygon(ctx, line.head);
      }
      break;
    }
    case "double-barbed": {
      const front = computeLineArrowPoints(from, to, strokeWidth, 0.38);
      const back = computeLineArrowPoints(to, from, strokeWidth, 0.38);
      if (front && back) {
        strokeShaft(ctx, back.shaftEnd, front.shaftEnd, strokeWidth, lineDash);
        fillPolygon(ctx, front.head);
        fillPolygon(ctx, back.head);
      }
      break;
    }
    case "bar-both": {
      strokeShaft(ctx, from, to, strokeWidth, lineDash);
      drawStopBar(ctx, from, nx, ny, strokeWidth);
      drawStopBar(ctx, to, nx, ny, strokeWidth);
      break;
    }
    case "bar-arrow": {
      const line = computeLineArrowPoints(from, to, strokeWidth);
      drawStopBar(ctx, from, nx, ny, strokeWidth);
      if (line) {
        strokeShaft(ctx, from, line.shaftEnd, strokeWidth, lineDash);
        fillPolygon(ctx, line.head);
      }
      break;
    }
    case "bar-double": {
      const barInset = Math.min(dist * 0.12, Math.max(2.5, strokeWidth * 0.7));
      const pFrom = { x: from.x + ux * barInset, y: from.y + uy * barInset };
      const pTo = { x: to.x - ux * barInset, y: to.y - uy * barInset };
      const front = computeLineArrowPoints(pFrom, pTo, strokeWidth, 0.36);
      const back = computeLineArrowPoints(pTo, pFrom, strokeWidth, 0.36);
      drawStopBar(ctx, from, nx, ny, strokeWidth);
      drawStopBar(ctx, to, nx, ny, strokeWidth);
      if (front && back) {
        strokeShaft(ctx, back.shaftEnd, front.shaftEnd, strokeWidth, lineDash);
        fillPolygon(ctx, front.head);
        fillPolygon(ctx, back.head);
      } else {
        strokeShaft(ctx, from, to, strokeWidth, lineDash);
      }
      break;
    }
    case "plain": {
      strokeShaft(ctx, from, to, strokeWidth, lineDash);
      break;
    }
  }
}
