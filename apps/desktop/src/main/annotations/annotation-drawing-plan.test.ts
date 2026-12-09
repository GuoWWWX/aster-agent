import { describe, expect, it } from "vitest";
import type { AnnotationItem } from "@agent/protocol";
import {
  buildAnnotationDrawingPlan,
  DEFAULT_LEAD_IN_MS,
  MAX_CURSOR_KEYFRAMES,
  MAX_TOTAL_ANIMATION_MS,
} from "./annotation-drawing-plan.js";

describe("annotation-drawing-plan", () => {
  it("plans cursor trajectories across all 9 annotation types with non-decreasing timestamps and resolved colors", () => {
    const items: AnnotationItem[] = [
      { type: "step", number: 1, x: 100, y: 120, radius: 16, targetX: 240, targetY: 200, arrowStyle: "tapered", color: "cobalt" },
      { type: "arrow", fromX: 260, fromY: 120, toX: 460, toY: 260, style: "line", color: "rgb(16, 185, 129)" },
      { type: "circle", cx: 600, cy: 300, r: 60, color: "#0EA5E9" },
      { type: "ellipse", cx: 800, cy: 300, rx: 90, ry: 45, color: "violet" },
      { type: "rect", x: 150, y: 400, width: 200, height: 100, borderRadius: 12, color: "amber" },
      { type: "line", x1: 420, y1: 420, x2: 640, y2: 480, color: "rgba(244, 63, 94, 0.8)" },
      { type: "polyline", points: [{ x: 700, y: 420 }, { x: 760, y: 500 }, { x: 840, y: 450 }], smooth: true, closed: false },
      { type: "highlight", x: 120, y: 600, width: 280, height: 48, borderRadius: 6, color: "#FACC15", opacity: 0.3, strokeWidth: 0 },
      { type: "text", x: 480, y: 620, text: "点击保存按钮", fontSize: 16, color: "emerald" },
    ];

    const plan = buildAnnotationDrawingPlan({ width: 1920, height: 1080, items });
    expect(plan.animated).toBe(true);
    expect(plan.leadInMs).toBe(DEFAULT_LEAD_IN_MS);
    expect(plan.animatedStartIndex).toBe(0);
    expect(plan.itemSpecs).toHaveLength(9);
    expect(plan.keyframes[0]?.tMs).toBe(DEFAULT_LEAD_IN_MS);
    expect(plan.keyframes[0]).toMatchObject({ x: 100, y: 120, pulse: true, strokeColor: "#2563EB" });
    expect(plan.keyframes.at(-1)).toMatchObject({ tMs: plan.totalDurationMs, drawing: false, pulse: true, label: "标注完成" });

    for (let i = 1; i < plan.keyframes.length; i++) {
      expect(plan.keyframes[i]!.tMs).toBeGreaterThanOrEqual(plan.keyframes[i - 1]!.tMs);
    }

    // Circle begins at 3 o'clock (cx + r, cy) to match SVG stroke-dashoffset winding.
    const circleSpec = plan.itemSpecs[2]!;
    const circleStart = plan.keyframes.find((kf) => kf.tMs === circleSpec.startMs && kf.label === "绘制圆圈");
    expect(circleStart).toMatchObject({ x: 660, y: 300, strokeColor: "#0EA5E9" });

    // Rect begins at (x + borderRadius, y) clockwise.
    const rectSpec = plan.itemSpecs[4]!;
    const rectStart = plan.keyframes.find((kf) => kf.tMs === rectSpec.startMs && kf.label === "绘制标注框");
    expect(rectStart).toMatchObject({ x: 162, y: 400, strokeColor: "#F59E0B" });

    // Arrow RGB/RGBA colors propagate into ink nib telemetry.
    const arrowSpec = plan.itemSpecs[1]!;
    const arrowStart = plan.keyframes.find((kf) => kf.tMs === arrowSpec.startMs && kf.label === "绘制箭头");
    expect(arrowStart?.strokeColor).toBe("#10B981");

    const lineSpec = plan.itemSpecs[5]!;
    const lineStart = plan.keyframes.find((kf) => kf.tMs === lineSpec.startMs && kf.label === "绘制线段");
    expect(lineStart?.strokeColor).toBe("rgba(244, 63, 94, 0.8)");
  });

  it("animates only newly appended items and bounds duration and keyframe count for large batches", () => {
    const items: AnnotationItem[] = Array.from({ length: 20 }, (_, i) => ({
      type: "rect" as const,
      x: 40 + (i % 5) * 200,
      y: 40 + Math.floor(i / 5) * 160,
      width: 140,
      height: 80,
      borderRadius: 6,
      color: "cyan",
    }));

    const appendedPlan = buildAnnotationDrawingPlan({
      width: 1920,
      height: 1080,
      items: items.slice(0, 5),
      animatedStartIndex: 3,
    });
    expect(appendedPlan.animated).toBe(true);
    expect(appendedPlan.animatedStartIndex).toBe(3);
    expect(appendedPlan.itemSpecs.map((spec) => spec.itemIndex)).toEqual([3, 4]);

    const largePlan = buildAnnotationDrawingPlan({ width: 1920, height: 1080, items });
    expect(largePlan.animated).toBe(true);
    expect(largePlan.totalDurationMs).toBeLessThanOrEqual(MAX_TOTAL_ANIMATION_MS);
    expect(largePlan.keyframes.length).toBeLessThanOrEqual(MAX_CURSOR_KEYFRAMES);

    const disabledPlan = buildAnnotationDrawingPlan({ width: 1920, height: 1080, items, animate: false });
    expect(disabledPlan).toEqual({
      animated: false,
      leadInMs: 0,
      totalDurationMs: 0,
      animatedStartIndex: 20,
      itemSpecs: [],
      keyframes: [],
    });

    const partialUpdatePlan = buildAnnotationDrawingPlan({
      width: 1920,
      height: 1080,
      items: items.slice(0, 4),
      animatedIndices: [3, 1, 1],
    });
    expect(partialUpdatePlan.animated).toBe(true);
    expect(partialUpdatePlan.itemSpecs.map((spec) => spec.itemIndex)).toEqual([1, 3]);

    const removeOnlyPlan = buildAnnotationDrawingPlan({
      width: 1920,
      height: 1080,
      items: items.slice(0, 2),
      animatedIndices: [],
    });
    expect(removeOnlyPlan.animated).toBe(false);
  });
});
