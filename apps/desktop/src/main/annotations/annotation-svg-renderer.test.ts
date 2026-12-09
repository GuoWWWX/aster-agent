import { describe, expect, it } from "vitest";
import {
  assignStepNumbers,
  buildTaperedArrowPath,
  DEFAULT_ANNOTATION_COLOR,
  DEFAULT_ANNOTATION_LABEL_FONT_SIZE,
  DEFAULT_ANNOTATION_STROKE_WIDTH,
  renderAnnotationsSvg,
  resolveAnnotationColor,
  resolveLineArrowGeometry,
  sampleSmoothCurve,
} from "./annotation-svg-renderer.js";

describe("annotation-svg-renderer", () => {
  it("resolves preset, technical palette, hex, and RGB/RGBA colors with fallback", () => {
    expect(resolveAnnotationColor("blue")).toBe("#3B82F6");
    expect(resolveAnnotationColor("cobalt")).toBe("#2563EB");
    expect(resolveAnnotationColor("emerald")).toBe("#10B981");
    expect(resolveAnnotationColor("#10B981")).toBe("#10B981");
    expect(resolveAnnotationColor("rgb(37, 99, 235)")).toBe("#2563EB");
    expect(resolveAnnotationColor("rgba(16, 185, 129, 0.75)")).toBe("rgba(16, 185, 129, 0.75)");
    expect(resolveAnnotationColor(undefined)).toBe(DEFAULT_ANNOTATION_COLOR);
  });

  it("samples smooth Catmull-Rom curves within maxOutputPoints", () => {
    const sampled = sampleSmoothCurve(
      [{ x: 10, y: 10 }, { x: 80, y: 120 }, { x: 180, y: 40 }, { x: 260, y: 140 }],
      32,
    );
    expect(sampled.length).toBeGreaterThan(4);
    expect(sampled.length).toBeLessThanOrEqual(32);
    expect(sampled[0]).toEqual({ x: 10, y: 10 });
    expect(sampled.at(-1)).toEqual({ x: 260, y: 140 });
  });

  it("builds sleek needle-tail swept-back barbed arrow path and notched line arrow geometry", () => {
    expect(buildTaperedArrowPath({ x: 10, y: 10 }, { x: 10, y: 10 })).toBe("");
    const d = buildTaperedArrowPath({ x: 20, y: 50 }, { x: 220, y: 50 }, DEFAULT_ANNOTATION_STROKE_WIDTH);
    expect(d.startsWith("M220 50 L")).toBe(true);
    expect(d).toContain(" L20 50 L");
    expect(d.endsWith("Z")).toBe(true);

    // Along +X axis: wings sweep back behind neck (wingX < neckX < tipX).
    const coords = [...d.matchAll(/(-?\d+(?:\.\d+)?)\s+(-?\d+(?:\.\d+)?)/gu)].map((m) => [Number(m[1]), Number(m[2])]);
    expect(coords).toHaveLength(6);
    const [tip, wing1, neck1, tail, neck2, wing2] = coords as Array<[number, number]>;
    expect(tip).toEqual([220, 50]);
    expect(tail).toEqual([20, 50]);
    expect(wing1![0]).toBeLessThan(neck1![0]);
    expect(wing2![0]).toBeLessThan(neck2![0]);
    expect(Math.abs(wing1![1] - 50)).toBeGreaterThan(Math.abs(neck1![1] - 50));

    const lineGeom = resolveLineArrowGeometry({ x: 20, y: 50 }, { x: 220, y: 50 }, 2);
    expect(lineGeom).not.toBeNull();
    expect(lineGeom!.wing1X).toBeLessThan(lineGeom!.notchX);
    expect(lineGeom!.notchX).toBeLessThan(lineGeom!.tipX);
  });

  it("auto-increments omitted step numbers monotonically and preserves explicit overrides", () => {
    const firstBatch = assignStepNumbers([
      { type: "step", x: 10, y: 10, radius: 16, arrowStyle: "tapered" },
      { type: "text", x: 20, y: 20, text: "说明", fontSize: 16 },
      { type: "step", x: 30, y: 30, radius: 16, arrowStyle: "tapered" },
      { type: "step", number: 5, x: 40, y: 40, radius: 16, arrowStyle: "tapered" },
      { type: "step", x: 50, y: 50, radius: 16, arrowStyle: "tapered" },
    ], 1);
    expect(firstBatch.assignedStepNumbers).toEqual([1, 2, 5, 6]);
    expect(firstBatch.nextStepNumber).toBe(7);
  });

  it("renders solid white-text steps, unwrapped plain text/labels, and userSpaceOnUse shadow", () => {
    const svg = renderAnnotationsSvg({
      width: 1000,
      height: 500,
      coordinateMode: "normalized",
      items: [
        { type: "step", x: 0.2, y: 0.2, radius: 16, targetX: 0.4, targetY: 0.4, arrowStyle: "tapered", color: "red", label: 'Step <1> & "Go"' },
        { type: "step", x: 0.25, y: 0.25, radius: 16, arrowStyle: "tapered", color: "blue" },
        { type: "arrow", fromX: 0.5, fromY: 0.1, toX: 0.6, toY: 0.3, style: "line", color: "#22C55E", dashed: true },
        { type: "circle", cx: 0.5, cy: 0.5, r: 0.1, color: "blue", fillColor: "blue", fillOpacity: 0.2 },
        { type: "ellipse", x: 0.1, y: 0.6, width: 0.2, height: 0.2, color: "orange" },
        { type: "rect", x: 0.7, y: 0.6, width: 0.15, height: 0.2, borderRadius: 8, color: "purple" },
        { type: "line", x1: 0.05, y1: 0.9, x2: 0.25, y2: 0.9, color: "cyan" },
        { type: "polyline", points: [{ x: 0.3, y: 0.8 }, { x: 0.4, y: 0.7 }, { x: 0.5, y: 0.85 }], smooth: true, closed: false },
        { type: "text", x: 0.75, y: 0.1, text: "说明 <tag>", fontSize: 16, color: "green" },
        { type: "highlight", x: 0.3, y: 0.05, width: 0.15, height: 0.08, borderRadius: 6, color: "#FACC15", opacity: 0.3, strokeWidth: 0 },
      ],
    });

    expect(svg).toContain('width="1000" height="500"');
    expect(svg).toContain('filterUnits="userSpaceOnUse"');
    expect(svg).toContain('<circle cx="200" cy="100" r="16" fill="#E04E39" />');
    expect(svg).toContain('fill="#FFFFFF" font-size="17" font-weight="700"');
    expect(svg).toContain(">1</text>");
    expect(svg).toContain(">2</text>");
    expect(svg).toContain("Step &lt;1&gt; &amp; &quot;Go&quot;");
    expect(svg).toContain("说明 &lt;tag&gt;");
    expect(svg).toContain("<ellipse");
    expect(svg).toContain("<path");
    // Only the rect item and the highlight item emit <rect>; neither `text` nor `step.label` uses a <rect> box.
    expect(svg.match(/<rect\b/gu)).toHaveLength(2);
    expect(DEFAULT_ANNOTATION_STROKE_WIDTH).toBe(2);
    expect(DEFAULT_ANNOTATION_LABEL_FONT_SIZE).toBe(12);
    expect(svg).toContain('stroke-width="2"');
    expect(svg).toContain('font-size="12"');

    // Fine custom strokeWidth (< 1) and compact text default font size (13).
    const compactSvg = renderAnnotationsSvg({
      width: 800,
      height: 600,
      items: [
        { type: "circle", cx: 200, cy: 200, r: 40, strokeWidth: 0.75, label: "细圈", fontSize: 10 },
        { type: "text", x: 100, y: 100, text: "默认字号", fontSize: 13 },
      ],
    });
    expect(compactSvg).toContain('stroke-width="0.75"');
    expect(compactSvg).toContain('font-size="10"');
    expect(compactSvg).toContain('font-size="13"');
  });
});
