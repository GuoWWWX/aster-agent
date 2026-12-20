import { describe, expect, it } from "vitest";
import {
  ANNOTATION_COLOR_PRESETS,
  DEFAULT_ANNOTATION_LABEL_FONT_SIZE,
  DEFAULT_ANNOTATION_STEP_RADIUS,
  DEFAULT_ANNOTATION_STROKE_WIDTH,
  DEFAULT_ANNOTATION_TEXT_FONT_SIZE,
  annotationColorSchema,
  annotationItemSchema,
  annotationListSchema,
  parseAnnotationColor,
} from "./annotations.js";

describe("annotations schema", () => {
  it("accepts named color presets, hex colors, and RGB/RGBA formats", () => {
    for (const preset of [
      "red", "orange", "yellow", "green", "blue", "purple", "cyan", "white", "black",
      "crimson", "rose", "pink", "magenta", "amber", "gold", "lime", "emerald", "mint",
      "teal", "sky", "cobalt", "indigo", "violet", "slate", "gray", "ink",
    ]) {
      expect(annotationColorSchema.safeParse(preset).success).toBe(true);
      expect(annotationColorSchema.safeParse(preset.toUpperCase()).success).toBe(true);
      expect(parseAnnotationColor(preset.toUpperCase())).toBe(
        ANNOTATION_COLOR_PRESETS[preset as keyof typeof ANNOTATION_COLOR_PRESETS],
      );
    }

    expect(annotationColorSchema.safeParse("#E04E39").success).toBe(true);
    expect(annotationColorSchema.safeParse("#0af").success).toBe(true);
    expect(annotationColorSchema.safeParse("#0af8").success).toBe(true);
    expect(annotationColorSchema.safeParse("#11223388").success).toBe(true);

    expect(parseAnnotationColor("rgb(37, 99, 235)")).toBe("#2563EB");
    expect(parseAnnotationColor("rgb(37 99 235)")).toBe("#2563EB");
    expect(parseAnnotationColor("rgba(37, 99, 235, 0.75)")).toBe("rgba(37, 99, 235, 0.75)");
    expect(parseAnnotationColor("rgb(37 99 235 / 80%)")).toBe("rgba(37, 99, 235, 0.8)");
    expect(parseAnnotationColor("RGBA( 255 , 0 , 128 , .5 )")).toBe("rgba(255, 0, 128, 0.5)");

    for (const validRgb of [
      "rgb(37, 99, 235)",
      "rgb(37 99 235)",
      "rgba(37, 99, 235, 0.8)",
      "rgb(37 99 235 / 80%)",
      "RGBA( 255 , 0 , 128 , .5 )",
    ]) {
      expect(annotationColorSchema.safeParse(validRgb).success).toBe(true);
    }

    for (const invalid of [
      "javascript:alert(1)",
      "not-a-color",
      "rgb(256, 0, 0)",
      "rgb(-1, 0, 0)",
      "rgba(0, 0, 0, 1.5)",
      "rgb(1, 2)",
      "rgb(0, 0, 0) extra",
      "rgb(10, 20 30 / 0.5)",
    ]) {
      expect(parseAnnotationColor(invalid)).toBeNull();
      expect(annotationColorSchema.safeParse(invalid).success).toBe(false);
    }
  });

  it("validates all 9 annotation types and rejects invalid combinations", () => {
    const valid = annotationListSchema.parse([
      { type: "step", number: 1, x: 100, y: 80, targetX: 220, targetY: 160, color: "red" },
      { type: "step", x: 150, y: 80 },
      { type: "arrow", fromX: 300, fromY: 120, toX: 420, toY: 220, style: "tapered", color: "#2563EB" },
      { type: "circle", cx: 500, cy: 260, r: 48, strokeWidth: 3 },
      { type: "ellipse", cx: 200, cy: 300, rx: 80, ry: 40 },
      { type: "ellipse", x: 100, y: 200, width: 160, height: 80 },
      { type: "rect", x: 350, y: 180, width: 140, height: 90, borderRadius: 8, label: "按钮" },
      { type: "line", x1: 10, y1: 20, x2: 110, y2: 120, dashed: true },
      { type: "polyline", points: [{ x: 10, y: 10 }, { x: 40, y: 60 }, { x: 90, y: 30 }], smooth: true },
      { type: "text", x: 60, y: 40, text: "点击这里", color: "blue" },
      { type: "highlight", x: 20, y: 20, width: 200, height: 40 },
    ]);
    expect(valid).toHaveLength(11);
    expect(valid[10]).toMatchObject({ type: "highlight", color: ANNOTATION_COLOR_PRESETS.red });

    expect(annotationItemSchema.safeParse({ type: "step", number: 1, x: 10, y: 10, targetX: 20 }).success).toBe(false);
    expect(annotationItemSchema.safeParse({ type: "ellipse", cx: 10, cy: 10 }).success).toBe(false);
    expect(annotationItemSchema.safeParse({ type: "ellipse", cx: 10, cy: 10, rx: 5, ry: 5, x: 1 }).success).toBe(false);
    expect(annotationItemSchema.safeParse({ type: "rect", x: 0, y: 0, width: 0, height: 10 }).success).toBe(false);
    expect(annotationItemSchema.safeParse({ type: "polyline", points: [{ x: 1, y: 1 }] }).success).toBe(false);
    expect(annotationItemSchema.safeParse({ type: "text", x: 10, y: 20, text: "hi", backgroundColor: "red" }).success).toBe(false);
    expect(annotationItemSchema.safeParse({ type: "text", x: 10, y: 20, text: "hi", borderRadius: 6 }).success).toBe(false);
    expect(annotationItemSchema.safeParse({ type: "text", x: 10, y: 20, text: "hi", padding: 6 }).success).toBe(false);
  });

  it("supports fine stroke widths, smaller default font/step sizes, and optional item ids", () => {
    expect(DEFAULT_ANNOTATION_STROKE_WIDTH).toBe(2);
    expect(DEFAULT_ANNOTATION_TEXT_FONT_SIZE).toBe(13);
    expect(DEFAULT_ANNOTATION_LABEL_FONT_SIZE).toBe(12);
    expect(DEFAULT_ANNOTATION_STEP_RADIUS).toBe(14);

    const parsedStep = annotationItemSchema.parse({ type: "step", id: "step-1", x: 10, y: 20, strokeWidth: 0.75, fontSize: 9 });
    expect(parsedStep).toMatchObject({ id: "step-1", radius: 14, strokeWidth: 0.75, fontSize: 9 });

    const parsedText = annotationItemSchema.parse({ type: "text", id: "note_1", x: 10, y: 20, text: "说明" });
    expect(parsedText).toMatchObject({ id: "note_1", fontSize: 13 });

    const parsedHighlight = annotationItemSchema.parse({ type: "highlight", id: "hl.main", x: 0, y: 0, width: 40, height: 20, fontSize: 9 });
    expect(parsedHighlight).toMatchObject({ id: "hl.main", fontSize: 9 });

    expect(annotationItemSchema.safeParse({ type: "rect", id: "bad id!", x: 0, y: 0, width: 10, height: 10 }).success).toBe(false);
    expect(annotationItemSchema.safeParse({ type: "circle", cx: 10, cy: 10, r: 5, strokeWidth: 0.4 }).success).toBe(false);
    expect(annotationItemSchema.safeParse({ type: "text", x: 10, y: 20, text: "hi", fontSize: 8 }).success).toBe(false);
  });
});
