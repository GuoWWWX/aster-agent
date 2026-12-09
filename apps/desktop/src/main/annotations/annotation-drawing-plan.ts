import type { AnnotationItem, AnnotationPoint } from "@agent/protocol";
import {
  computeTextBlockLayout,
  DEFAULT_ANNOTATION_COLOR,
  resolveAnnotationColor,
  resolveEllipseCoords,
  sampleSmoothCurve,
} from "./annotation-svg-renderer.js";

export const DEFAULT_LEAD_IN_MS = 240;
export const INTER_ITEM_GLIDE_MS = 150;
export const MAX_TOTAL_ANIMATION_MS = 3200;
export const MAX_CURSOR_KEYFRAMES = 220;

export type AnnotationCursorKeyframe = {
  tMs: number;
  x: number;
  y: number;
  drawing: boolean;
  pulse: boolean;
  label: string;
  strokeColor: string | null;
};

export type AnnotationItemAnimationSpec = {
  itemIndex: number;
  kind: "stroke" | "tapered_arrow" | "line_arrow" | "step" | "highlight" | "text";
  startMs: number;
  endMs: number;
  stampEndMs?: number;
  arrowStartMs?: number;
  arrowEndMs?: number;
};

export type AnnotationDrawingPlan = {
  animated: boolean;
  leadInMs: number;
  totalDurationMs: number;
  animatedStartIndex: number;
  itemSpecs: AnnotationItemAnimationSpec[];
  keyframes: AnnotationCursorKeyframe[];
};

export function easeInOutQuad(u: number): number {
  const t = Math.max(0, Math.min(1, u));
  return t < 0.5 ? 2 * t * t : 1 - Math.pow(-2 * t + 2, 2) / 2;
}

function clampCoord(value: number, min: number, max: number): number {
  return Math.max(min, Math.min(max, Math.round(value)));
}

function samplePolylineAtFraction(points: readonly AnnotationPoint[], frac: number): AnnotationPoint {
  if (points.length === 0) return { x: 0, y: 0 };
  if (points.length === 1) return points[0]!;
  const u = Math.max(0, Math.min(1, frac));
  if (u <= 0) return points[0]!;
  if (u >= 1) return points.at(-1)!;

  let totalLen = 0;
  const segLens: number[] = [];
  for (let i = 0; i < points.length - 1; i++) {
    const len = Math.hypot(points[i + 1]!.x - points[i]!.x, points[i + 1]!.y - points[i]!.y);
    segLens.push(len);
    totalLen += len;
  }
  if (totalLen <= 0.001) return points[0]!;

  const target = totalLen * u;
  let acc = 0;
  for (let i = 0; i < segLens.length; i++) {
    const len = segLens[i]!;
    if (acc + len >= target || i === segLens.length - 1) {
      const local = len > 0 ? Math.max(0, Math.min(1, (target - acc) / len)) : 0;
      const a = points[i]!;
      const b = points[i + 1]!;
      return { x: a.x + (b.x - a.x) * local, y: a.y + (b.y - a.y) * local };
    }
    acc += len;
  }
  return points.at(-1)!;
}

function buildEllipsePerimeter(cx: number, cy: number, rx: number, ry: number, segments = 24): AnnotationPoint[] {
  const pts: AnnotationPoint[] = [];
  for (let i = 0; i <= segments; i++) {
    const angle = (Math.PI * 2 * i) / segments;
    pts.push({ x: cx + rx * Math.cos(angle), y: cy + ry * Math.sin(angle) });
  }
  return pts;
}

function buildRectPerimeter(x: number, y: number, w: number, h: number, radius: number): AnnotationPoint[] {
  const r = Math.max(0, Math.min(radius, w / 2, h / 2));
  const raw: AnnotationPoint[] = [
    { x: x + r, y },
    { x: x + w - r, y },
    ...(r > 0 ? [{ x: x + w - r * 0.293, y: y + r * 0.293 }] : []),
    { x: x + w, y: y + r },
    { x: x + w, y: y + h - r },
    ...(r > 0 ? [{ x: x + w - r * 0.293, y: y + h - r * 0.293 }] : []),
    { x: x + w - r, y: y + h },
    { x: x + r, y: y + h },
    ...(r > 0 ? [{ x: x + r * 0.293, y: y + h - r * 0.293 }] : []),
    { x, y: y + h - r },
    { x, y: y + r },
    ...(r > 0 ? [{ x: x + r * 0.293, y: y + r * 0.293 }] : []),
    { x: x + r, y },
  ];
  const deduped: AnnotationPoint[] = [raw[0]!];
  for (let i = 1; i < raw.length; i++) {
    const prev = deduped.at(-1)!;
    const curr = raw[i]!;
    if (Math.hypot(curr.x - prev.x, curr.y - prev.y) >= 0.5 || i === raw.length - 1) {
      deduped.push(curr);
    }
  }
  if (deduped.length < 2) deduped.push({ x: x + r, y });
  return deduped;
}

type PlannedMotion = {
  kind: AnnotationItemAnimationSpec["kind"];
  label: string;
  strokeColor: string;
  rawDurationMs: number;
  rawStampMs?: number;
  rawArrowMs?: number;
  points: AnnotationPoint[];
  arrowPoints?: AnnotationPoint[];
  stepNumber?: number;
  pulseAtEnd?: boolean;
};

function describeItemMotion(item: AnnotationItem, width: number, height: number): PlannedMotion {
  const color = resolveAnnotationColor(item.color);
  switch (item.type) {
    case "line":
      return { kind: "stroke", label: "绘制线段", strokeColor: color, rawDurationMs: 340, points: [{ x: item.x1, y: item.y1 }, { x: item.x2, y: item.y2 }] };
    case "arrow":
      return {
        kind: item.style === "tapered" && !item.dashed ? "tapered_arrow" : "line_arrow",
        label: "绘制箭头",
        strokeColor: color,
        rawDurationMs: 340,
        points: [{ x: item.fromX, y: item.fromY }, { x: item.toX, y: item.toY }],
        pulseAtEnd: true,
      };
    case "rect":
      return { kind: "stroke", label: "绘制标注框", strokeColor: color, rawDurationMs: 460, points: buildRectPerimeter(item.x, item.y, item.width, item.height, item.borderRadius) };
    case "circle":
      return { kind: "stroke", label: "绘制圆圈", strokeColor: color, rawDurationMs: 460, points: buildEllipsePerimeter(item.cx, item.cy, item.r, item.r) };
    case "ellipse": {
      const { cx, cy, rx, ry } = resolveEllipseCoords(item, 1, 1);
      return { kind: "stroke", label: "绘制椭圆", strokeColor: color, rawDurationMs: 460, points: buildEllipsePerimeter(cx, cy, rx, ry) };
    }
    case "polyline": {
      const sampled = item.smooth ? sampleSmoothCurve(item.points, Math.min(48, item.points.length * 6)) : [...item.points];
      const closed = item.closed && sampled.length > 0 ? [...sampled, sampled[0]!] : sampled;
      return { kind: "stroke", label: "绘制轨迹", strokeColor: color, rawDurationMs: 480, points: closed };
    }
    case "highlight":
      return {
        kind: "highlight",
        label: "绘制高亮",
        strokeColor: resolveAnnotationColor(item.color, DEFAULT_ANNOTATION_COLOR),
        rawDurationMs: 320,
        points: [{ x: item.x, y: item.y + item.height / 2 }, { x: item.x + item.width, y: item.y + item.height / 2 }],
      };
    case "text": {
      const { clampedX, clampedY, maxLineW, totalH } = computeTextBlockLayout(item.text, item.x, item.y, item.fontSize, width, height);
      const txtColor = resolveAnnotationColor(item.textColor ?? item.color, DEFAULT_ANNOTATION_COLOR);
      return {
        kind: "text",
        label: "添加文字",
        strokeColor: txtColor,
        rawDurationMs: 300,
        points: [{ x: clampedX, y: clampedY + totalH / 2 }, { x: clampedX + Math.min(maxLineW, 260), y: clampedY + totalH / 2 }],
      };
    }
    case "step": {
      const dist = item.targetX !== undefined && item.targetY !== undefined
        ? Math.hypot(item.targetX - item.x, item.targetY - item.y)
        : 0;
      const hasArrow = item.targetX !== undefined && item.targetY !== undefined && dist > item.radius + 6;
      const arrowPoints = hasArrow
        ? [
            { x: item.x + ((item.targetX! - item.x) / dist) * (item.radius + 4), y: item.y + ((item.targetY! - item.y) / dist) * (item.radius + 4) },
            { x: item.targetX!, y: item.targetY! },
          ]
        : undefined;
      return {
        kind: "step",
        label: `标注步骤 ${item.number ?? 1}`,
        strokeColor: color,
        rawDurationMs: hasArrow ? 500 : 180,
        rawStampMs: 180,
        ...(hasArrow ? { rawArrowMs: 320 } : {}),
        points: [{ x: item.x, y: item.y }],
        ...(arrowPoints === undefined ? {} : { arrowPoints }),
        stepNumber: item.number ?? 1,
        pulseAtEnd: true,
      };
    }
  }
}

function downsampleKeyframes(frames: AnnotationCursorKeyframe[], maxCount: number): AnnotationCursorKeyframe[] {
  if (frames.length <= maxCount || maxCount < 3) return frames;
  const keepIndices = new Set<number>([0, frames.length - 1]);
  for (let i = 1; i < frames.length - 1; i++) {
    if (frames[i]!.pulse || !frames[i]!.drawing || !frames[i - 1]!.drawing) {
      keepIndices.add(i);
    }
  }
  const optional: number[] = [];
  for (let i = 1; i < frames.length - 1; i++) {
    if (!keepIndices.has(i)) optional.push(i);
  }
  const budget = Math.max(0, maxCount - keepIndices.size);
  if (budget > 0 && optional.length > 0) {
    for (let k = 0; k < budget; k++) {
      const idx = optional[Math.min(optional.length - 1, Math.floor((k * optional.length) / budget))]!;
      keepIndices.add(idx);
    }
  }
  const sorted = [...keepIndices].sort((a, b) => a - b);
  return sorted.slice(0, maxCount).map((idx) => frames[idx]!);
}

/** Builds a synchronized cursor movement & SVG drawing schedule for the newly added annotations. */
export function buildAnnotationDrawingPlan(input: {
  width: number;
  height: number;
  items: readonly AnnotationItem[];
  animatedStartIndex?: number;
  animatedIndices?: readonly number[];
  animate?: boolean;
}): AnnotationDrawingPlan {
  const startIndex = Math.max(0, Math.min(input.items.length, input.animatedStartIndex ?? 0));
  const targetIndices = input.animatedIndices !== undefined
    ? [...new Set(input.animatedIndices)]
        .filter((idx) => Number.isInteger(idx) && idx >= 0 && idx < input.items.length)
        .sort((a, b) => a - b)
    : Array.from({ length: input.items.length - startIndex }, (_, i) => startIndex + i);
  if (input.animate === false || targetIndices.length === 0) {
    return { animated: false, leadInMs: 0, totalDurationMs: 0, animatedStartIndex: input.items.length, itemSpecs: [], keyframes: [] };
  }

  const width = Math.max(1, Math.round(input.width));
  const height = Math.max(1, Math.round(input.height));
  const entries = targetIndices.map((itemIndex) => ({
    itemIndex,
    motion: describeItemMotion(input.items[itemIndex]!, width, height),
  }));
  const rawBodyMs = entries.reduce((sum, entry, idx) => sum + entry.motion.rawDurationMs + (idx > 0 ? INTER_ITEM_GLIDE_MS : 0), 0);
  const availableMs = Math.max(100, MAX_TOTAL_ANIMATION_MS - DEFAULT_LEAD_IN_MS);
  const scale = rawBodyMs > availableMs ? availableMs / rawBodyMs : 1;

  const itemSpecs: AnnotationItemAnimationSpec[] = [];
  const rawKeyframes: AnnotationCursorKeyframe[] = [];
  const samplesPerStroke = Math.max(2, Math.min(18, Math.floor((MAX_CURSOR_KEYFRAMES - entries.length * 2 - 2) / Math.max(1, entries.length))));
  let cursorMs = DEFAULT_LEAD_IN_MS;

  for (let i = 0; i < entries.length; i++) {
    const { itemIndex, motion } = entries[i]!;
    if (i > 0) {
      cursorMs += INTER_ITEM_GLIDE_MS * scale;
    }
    const startTime = cursorMs;
    const startMs = Math.round(startTime);
    const startPt = motion.points[0]!;
    const pushFrame = (tMs: number, pt: AnnotationPoint, drawing: boolean, pulse: boolean, color: string | null): void => {
      rawKeyframes.push({
        tMs: Math.max(0, Math.round(tMs)),
        x: clampCoord(pt.x, 0, width - 1),
        y: clampCoord(pt.y, 0, height - 1),
        drawing,
        pulse,
        label: motion.label,
        strokeColor: color,
      });
    };

    if (motion.kind === "step") {
      const stampMs = Math.max(40, (motion.rawStampMs ?? 180) * scale);
      const stampEndTime = startTime + stampMs;
      const stampEndMs = Math.round(stampEndTime);
      pushFrame(startTime, startPt, true, true, motion.strokeColor);
      pushFrame(stampEndTime, startPt, motion.arrowPoints !== undefined, false, motion.strokeColor);

      if (motion.arrowPoints !== undefined) {
        const arrowDur = Math.max(50, (motion.rawArrowMs ?? 320) * scale);
        const arrowEndTime = stampEndTime + arrowDur;
        const arrowEndMs = Math.round(arrowEndTime);
        const arrowSamples = Math.max(2, Math.min(10, samplesPerStroke));
        for (let s = 1; s <= arrowSamples; s++) {
          const frac = s / arrowSamples;
          const isLast = s === arrowSamples;
          const pt = samplePolylineAtFraction(motion.arrowPoints, easeInOutQuad(frac));
          pushFrame(stampEndTime + arrowDur * frac, pt, !isLast, isLast, motion.strokeColor);
        }
        itemSpecs.push({ itemIndex, kind: "step", startMs, endMs: arrowEndMs, stampEndMs, arrowStartMs: stampEndMs, arrowEndMs });
        cursorMs = arrowEndTime;
      } else {
        itemSpecs.push({ itemIndex, kind: "step", startMs, endMs: stampEndMs, stampEndMs });
        cursorMs = stampEndTime;
      }
      continue;
    }

    const durMs = Math.max(50, motion.rawDurationMs * scale);
    const endTime = startTime + durMs;
    const endMs = Math.round(endTime);
    const strokeSamples = motion.kind === "tapered_arrow" || motion.kind === "line_arrow" || motion.kind === "highlight" || motion.kind === "text"
      ? Math.max(2, Math.min(8, samplesPerStroke))
      : samplesPerStroke;
    for (let s = 0; s <= strokeSamples; s++) {
      const frac = s / strokeSamples;
      const pt = samplePolylineAtFraction(motion.points, easeInOutQuad(frac));
      const isLast = s === strokeSamples;
      pushFrame(startTime + durMs * frac, pt, !isLast, isLast && motion.pulseAtEnd === true, motion.strokeColor);
    }
    itemSpecs.push({ itemIndex, kind: motion.kind, startMs, endMs });
    cursorMs = endTime;
  }

  const lastPt = rawKeyframes.at(-1) ?? { x: 0, y: 0 };
  const totalDurationMs = Math.max(DEFAULT_LEAD_IN_MS, Math.round(cursorMs));
  rawKeyframes.push({
    tMs: totalDurationMs,
    x: lastPt.x,
    y: lastPt.y,
    drawing: false,
    pulse: true,
    label: "标注完成",
    strokeColor: null,
  });

  // Guarantee non-decreasing timestamps after rounding.
  for (let i = 1; i < rawKeyframes.length; i++) {
    if (rawKeyframes[i]!.tMs < rawKeyframes[i - 1]!.tMs) {
      rawKeyframes[i]!.tMs = rawKeyframes[i - 1]!.tMs;
    }
  }

  return {
    animated: true,
    leadInMs: DEFAULT_LEAD_IN_MS,
    totalDurationMs,
    animatedStartIndex: targetIndices[0]!,
    itemSpecs,
    keyframes: downsampleKeyframes(rawKeyframes, MAX_CURSOR_KEYFRAMES),
  };
}
