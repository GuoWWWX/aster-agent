import { z } from "zod";

export const ANNOTATION_COLOR_PRESETS = {
  amber: "#F59E0B",
  black: "#111827",
  blue: "#3B82F6",
  cobalt: "#2563EB",
  crimson: "#DC2626",
  cyan: "#06B6D4",
  emerald: "#10B981",
  gold: "#EAB308",
  gray: "#6B7280",
  green: "#22C55E",
  indigo: "#6366F1",
  ink: "#0F172A",
  lime: "#84CC16",
  magenta: "#D946EF",
  mint: "#34D399",
  orange: "#F97316",
  pink: "#EC4899",
  purple: "#A855F7",
  red: "#E04E39",
  rose: "#F43F5E",
  sky: "#0EA5E9",
  slate: "#64748B",
  teal: "#14B8A6",
  violet: "#8B5CF6",
  white: "#FFFFFF",
  yellow: "#FACC15",
} as const;

export type AnnotationColorPreset = keyof typeof ANNOTATION_COLOR_PRESETS;

const HEX_COLOR_PATTERN = /^#(?:[0-9a-fA-F]{3}|[0-9a-fA-F]{4}|[0-9a-fA-F]{6}|[0-9a-fA-F]{8})$/u;
const RGB_WRAPPER_PATTERN = /^rgba?\(\s*([^)]+)\s*\)$/iu;
const DECIMAL_TOKEN_PATTERN = /^(?:\d+(?:\.\d+)?|\.\d+)$/u;
const PERCENT_TOKEN_PATTERN = /^(?:\d+(?:\.\d+)?|\.\d+)%$/u;

function toHexByte(channel: number): string {
  return Math.max(0, Math.min(255, Math.round(channel))).toString(16).toUpperCase().padStart(2, "0");
}

function parseRgbChannel(token: string): number | null {
  if (!DECIMAL_TOKEN_PATTERN.test(token)) return null;
  const num = Number(token);
  if (!Number.isFinite(num) || num < 0 || num > 255) return null;
  return Math.round(num);
}

function parseRgbAlpha(token: string): number | null {
  if (PERCENT_TOKEN_PATTERN.test(token)) {
    const pct = Number(token.slice(0, -1));
    return Number.isFinite(pct) && pct >= 0 && pct <= 100 ? pct / 100 : null;
  }
  if (!DECIMAL_TOKEN_PATTERN.test(token)) return null;
  const alpha = Number(token);
  return Number.isFinite(alpha) && alpha >= 0 && alpha <= 1 ? alpha : null;
}

/**
 * Parses and normalizes an annotation color from a built-in palette preset, Hex (`#RGB`/`#RGBA`/`#RRGGBB`/`#RRGGBBAA`),
 * or CSS `rgb(...)` / `rgba(...)` expression. Returns `null` when invalid.
 */
export function parseAnnotationColor(value: string): string | null {
  const trimmed = value.trim();
  if (trimmed.length === 0) return null;

  const lower = trimmed.toLowerCase();
  if (Object.hasOwn(ANNOTATION_COLOR_PRESETS, lower)) {
    return ANNOTATION_COLOR_PRESETS[lower as AnnotationColorPreset];
  }
  if (HEX_COLOR_PATTERN.test(trimmed)) {
    return trimmed;
  }

  const match = RGB_WRAPPER_PATTERN.exec(trimmed);
  if (match === null) return null;

  const inner = match[1]!.trim();
  if (inner.length === 0 || (inner.includes(",") && inner.includes("/"))) return null;

  let rgbTokens: string[];
  let alphaToken: string | undefined;
  if (inner.includes(",")) {
    const parts = inner.split(",").map((part) => part.trim());
    if ((parts.length !== 3 && parts.length !== 4) || parts.some((part) => part.length === 0)) {
      return null;
    }
    rgbTokens = parts.slice(0, 3);
    alphaToken = parts[3];
  } else {
    if (inner.includes("/")) {
      const slashParts = inner.split("/");
      if (slashParts.length !== 2) return null;
      const colorPart = slashParts[0]!.trim();
      const alphaPart = slashParts[1]!.trim();
      if (colorPart.length === 0 || alphaPart.length === 0) return null;
      rgbTokens = colorPart.split(/\s+/u);
      alphaToken = alphaPart;
    } else {
      rgbTokens = inner.split(/\s+/u);
    }
    if (rgbTokens.length !== 3) return null;
  }

  const r = parseRgbChannel(rgbTokens[0]!);
  const g = parseRgbChannel(rgbTokens[1]!);
  const b = parseRgbChannel(rgbTokens[2]!);
  if (r === null || g === null || b === null) return null;

  let alpha: number | undefined;
  if (alphaToken !== undefined) {
    const parsedAlpha = parseRgbAlpha(alphaToken);
    if (parsedAlpha === null) return null;
    alpha = parsedAlpha;
  }

  if (alpha === undefined || alpha >= 0.9995) {
    return `#${toHexByte(r)}${toHexByte(g)}${toHexByte(b)}`;
  }
  const normalizedAlpha = Number(alpha.toFixed(3));
  return `rgba(${r}, ${g}, ${b}, ${normalizedAlpha})`;
}

export const annotationColorSchema = z.string()
  .trim()
  .min(1)
  .max(48)
  .refine(
    (value) => parseAnnotationColor(value) !== null,
    "颜色支持内置色盘预设（red/orange/yellow/green/blue/purple/cyan/cobalt/emerald/violet/amber/rose/teal/indigo/pink/sky/slate/white/black 等）、十六进制（#RGB/#RGBA/#RRGGBB/#RRGGBBAA）或 RGB/RGBA（如 rgb(37, 99, 235)、rgba(37, 99, 235, 0.8)）。",
  );

export const DEFAULT_ANNOTATION_STROKE_WIDTH = 2;
export const DEFAULT_ANNOTATION_STEP_RADIUS = 14;
export const DEFAULT_ANNOTATION_TEXT_FONT_SIZE = 13;
export const DEFAULT_ANNOTATION_LABEL_FONT_SIZE = 12;

export const annotationIdSchema = z.string()
  .trim()
  .min(1)
  .max(64)
  .regex(/^[a-zA-Z0-9][a-zA-Z0-9._-]{0,63}$/u, "标注 id 只能包含字母、数字、点、下划线和连字符。");

export const annotationCoordinateModeSchema = z.enum(["pixel", "normalized"]).default("pixel");

export const annotationCoordSchema = z.number().finite().min(0).max(32_768);
export const annotationPositiveLengthSchema = z.number().finite().positive().max(32_768);

export const annotationPointSchema = z.object({
  x: annotationCoordSchema,
  y: annotationCoordSchema,
}).strict();

const commonStyleFields = {
  color: annotationColorSchema.optional(),
  dashed: z.boolean().optional(),
  fillColor: annotationColorSchema.optional(),
  fillOpacity: z.number().finite().min(0).max(1).optional(),
  fontSize: z.number().finite().min(9).max(72).optional(),
  id: annotationIdSchema.optional(),
  label: z.string().trim().min(1).max(120).optional(),
  opacity: z.number().finite().min(0.05).max(1).optional(),
  strokeWidth: z.number().finite().min(0.5).max(24).optional(),
  textColor: annotationColorSchema.optional(),
} as const;

export const stepAnnotationSchema = z.object({
  arrowStyle: z.enum(["tapered", "line"]).default("tapered"),
  ...commonStyleFields,
  number: z.number().int().min(1).max(99).optional(),
  radius: z.number().finite().min(8).max(64).default(DEFAULT_ANNOTATION_STEP_RADIUS),
  targetX: annotationCoordSchema.optional(),
  targetY: annotationCoordSchema.optional(),
  type: z.literal("step"),
  x: annotationCoordSchema,
  y: annotationCoordSchema,
}).strict().superRefine((value, context) => {
  if ((value.targetX === undefined) !== (value.targetY === undefined)) {
    context.addIssue({
      code: "custom",
      message: "step 标注的 targetX 和 targetY 必须同时提供或同时省略。",
    });
  }
});

export const arrowAnnotationSchema = z.object({
  ...commonStyleFields,
  fromX: annotationCoordSchema,
  fromY: annotationCoordSchema,
  headSize: z.number().finite().min(8).max(48).optional(),
  style: z.enum(["tapered", "line"]).default("tapered"),
  toX: annotationCoordSchema,
  toY: annotationCoordSchema,
  type: z.literal("arrow"),
}).strict();

export const circleAnnotationSchema = z.object({
  ...commonStyleFields,
  cx: annotationCoordSchema,
  cy: annotationCoordSchema,
  r: z.number().finite().positive().max(16_384),
  type: z.literal("circle"),
}).strict();

export const ellipseAnnotationSchema = z.object({
  ...commonStyleFields,
  cx: annotationCoordSchema.optional(),
  cy: annotationCoordSchema.optional(),
  height: annotationPositiveLengthSchema.optional(),
  rx: annotationPositiveLengthSchema.optional(),
  ry: annotationPositiveLengthSchema.optional(),
  type: z.literal("ellipse"),
  width: annotationPositiveLengthSchema.optional(),
  x: annotationCoordSchema.optional(),
  y: annotationCoordSchema.optional(),
}).strict().superRefine((value, context) => {
  const hasCenterForm = value.cx !== undefined && value.cy !== undefined
    && value.rx !== undefined && value.ry !== undefined;
  const hasAnyCenter = value.cx !== undefined || value.cy !== undefined
    || value.rx !== undefined || value.ry !== undefined;
  const hasBoxForm = value.x !== undefined && value.y !== undefined
    && value.width !== undefined && value.height !== undefined;
  const hasAnyBox = value.x !== undefined || value.y !== undefined
    || value.width !== undefined || value.height !== undefined;

  if (!hasCenterForm && !hasBoxForm) {
    context.addIssue({
      code: "custom",
      message: "ellipse 需要提供完整中心半径 {cx, cy, rx, ry} 或外接矩形 {x, y, width, height}。",
    });
  } else if ((hasCenterForm && hasAnyBox) || (hasBoxForm && hasAnyCenter)) {
    context.addIssue({
      code: "custom",
      message: "ellipse 不能混用 {cx, cy, rx, ry} 与 {x, y, width, height} 两种坐标形式。",
    });
  }
});

export const rectAnnotationSchema = z.object({
  borderRadius: z.number().finite().min(0).max(200).default(0),
  ...commonStyleFields,
  height: annotationPositiveLengthSchema,
  type: z.literal("rect"),
  width: annotationPositiveLengthSchema,
  x: annotationCoordSchema,
  y: annotationCoordSchema,
}).strict();

export const lineAnnotationSchema = z.object({
  ...commonStyleFields,
  type: z.literal("line"),
  x1: annotationCoordSchema,
  x2: annotationCoordSchema,
  y1: annotationCoordSchema,
  y2: annotationCoordSchema,
}).strict();

export const polylineAnnotationSchema = z.object({
  closed: z.boolean().default(false),
  ...commonStyleFields,
  points: z.array(annotationPointSchema).min(2).max(256),
  smooth: z.boolean().default(true),
  type: z.literal("polyline"),
}).strict();

export const textAnnotationSchema = z.object({
  color: annotationColorSchema.optional(),
  fontSize: z.number().finite().min(9).max(72).default(DEFAULT_ANNOTATION_TEXT_FONT_SIZE),
  id: annotationIdSchema.optional(),
  opacity: z.number().finite().min(0.05).max(1).optional(),
  text: z.string().trim().min(1).max(300),
  textColor: annotationColorSchema.optional(),
  type: z.literal("text"),
  x: annotationCoordSchema,
  y: annotationCoordSchema,
}).strict();

export const highlightAnnotationSchema = z.object({
  borderRadius: z.number().finite().min(0).max(100).default(6),
  color: annotationColorSchema.default(ANNOTATION_COLOR_PRESETS.red),
  fontSize: z.number().finite().min(9).max(72).optional(),
  height: annotationPositiveLengthSchema,
  id: annotationIdSchema.optional(),
  label: z.string().trim().min(1).max(120).optional(),
  opacity: z.number().finite().min(0.05).max(0.85).default(0.28),
  strokeWidth: z.number().finite().min(0).max(12).default(0),
  textColor: annotationColorSchema.optional(),
  type: z.literal("highlight"),
  width: annotationPositiveLengthSchema,
  x: annotationCoordSchema,
  y: annotationCoordSchema,
}).strict();

export const annotationItemSchema = z.discriminatedUnion("type", [
  stepAnnotationSchema,
  arrowAnnotationSchema,
  circleAnnotationSchema,
  ellipseAnnotationSchema,
  rectAnnotationSchema,
  lineAnnotationSchema,
  polylineAnnotationSchema,
  textAnnotationSchema,
  highlightAnnotationSchema,
]);

export const annotationListSchema = z.array(annotationItemSchema).min(1).max(100);

export const annotationTypeSchema = z.enum([
  "step",
  "arrow",
  "circle",
  "ellipse",
  "rect",
  "line",
  "polyline",
  "text",
  "highlight",
]);

export const screenAnnotationSummarySchema = z.object({
  id: annotationIdSchema,
  type: annotationTypeSchema,
  stepNumber: z.number().int().min(1).max(99).optional(),
  label: z.string().optional(),
  color: z.string(),
}).strict();

export type AnnotationId = z.infer<typeof annotationIdSchema>;
export type AnnotationType = z.infer<typeof annotationTypeSchema>;
export type ScreenAnnotationSummary = z.infer<typeof screenAnnotationSummarySchema>;
export type AnnotationCoordinateMode = z.infer<typeof annotationCoordinateModeSchema>;
export type AnnotationPoint = z.infer<typeof annotationPointSchema>;
export type StepAnnotation = z.infer<typeof stepAnnotationSchema>;
export type ArrowAnnotation = z.infer<typeof arrowAnnotationSchema>;
export type CircleAnnotation = z.infer<typeof circleAnnotationSchema>;
export type EllipseAnnotation = z.infer<typeof ellipseAnnotationSchema>;
export type RectAnnotation = z.infer<typeof rectAnnotationSchema>;
export type LineAnnotation = z.infer<typeof lineAnnotationSchema>;
export type PolylineAnnotation = z.infer<typeof polylineAnnotationSchema>;
export type TextAnnotation = z.infer<typeof textAnnotationSchema>;
export type HighlightAnnotation = z.infer<typeof highlightAnnotationSchema>;
export type AnnotationItem = z.infer<typeof annotationItemSchema>;
