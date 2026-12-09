// @vitest-environment jsdom
import { describe, expect, it, vi } from "vitest";
import { hexToRgb, rgbToHex } from "./image-annotation-color-picker.js";
import {
  computeLineArrowPoints,
  computeTaperedArrowPoints,
  drawArrowAnnotation,
  eraseAnnotationsAlongSegment,
  MosaicSurfaceCache,
  renderCompositePngBlob,
  resolveLineDashPattern,
} from "./image-annotation-renderer.js";
import {
  applyStylePatchToAnnotationEntry,
  buildColoredDotCursor,
  hitTestSelectedEntry,
  resizeAnnotationEntryByHandle,
  translateAnnotationEntry,
} from "./image-annotation-selection.js";
import {
  adjustAnnotationStyleByWheel,
  DEFAULT_IMAGE_ANNOTATION_STYLE,
  imageAnnotationReducer,
  INITIAL_IMAGE_ANNOTATION_HISTORY,
  type ImageAnnotationArrowStyle,
  type ImageAnnotationEntry,
} from "./image-annotation-types.js";

describe("image annotation model and geometry", () => {
  it("tracks push, undo, redo, clear, and reset cleanly in history reducer", () => {
    const first: ImageAnnotationEntry = {
      id: "a1",
      kind: "rect",
      x: 10,
      y: 20,
      width: 100,
      height: 50,
      color: "#E04E39",
      strokeWidth: 2,
      lineDash: "solid",
      fill: false,
    };
    const second: ImageAnnotationEntry = {
      id: "a2",
      kind: "text",
      x: 40,
      y: 60,
      text: "说明",
      color: "#2563EB",
      fontSize: 14,
      bold: true,
      background: false,
    };

    let state = imageAnnotationReducer(INITIAL_IMAGE_ANNOTATION_HISTORY, { type: "push", entry: first });
    state = imageAnnotationReducer(state, { type: "push", entry: second });
    expect(state.present).toEqual([first, second]);
    expect(state.past).toHaveLength(2);

    state = imageAnnotationReducer(state, { type: "undo" });
    expect(state.present).toEqual([first]);
    expect(state.future).toEqual([[first, second]]);

    state = imageAnnotationReducer(state, { type: "redo" });
    expect(state.present).toEqual([first, second]);
    expect(state.future).toHaveLength(0);

    state = imageAnnotationReducer(state, { type: "clear" });
    expect(state.present).toEqual([]);
    state = imageAnnotationReducer(state, { type: "undo" });
    expect(state.present).toEqual([first, second]);

    const resizedFirst: ImageAnnotationEntry = { ...first, kind: "rect", strokeWidth: 10 };
    state = imageAnnotationReducer(state, { type: "replace", entries: [resizedFirst, second] });
    expect(state.present).toEqual([resizedFirst, second]);
    expect(state.past).toHaveLength(2);
    expect(state.future).toHaveLength(0);

    state = imageAnnotationReducer(state, { type: "reset" });
    expect(state).toEqual(INITIAL_IMAGE_ANNOTATION_HISTORY);
  });

  it("computes swept-back needle-tail tapered arrow and notched line arrow polygons", () => {
    const tapered = computeTaperedArrowPoints({ x: 20, y: 100 }, { x: 220, y: 100 }, 2);
    expect(tapered).toHaveLength(6);
    const [tip, wing1, neck1, tail, neck2, wing2] = tapered!;
    expect(tip).toEqual({ x: 220, y: 100 });
    expect(tail).toEqual({ x: 20, y: 100 });
    expect(wing1!.x).toBeLessThan(neck1!.x);
    expect(wing2!.x).toBeLessThan(neck2!.x);
    expect(Math.abs(wing1!.y - 100)).toBeGreaterThan(Math.abs(neck1!.y - 100));

    const line = computeLineArrowPoints({ x: 20, y: 100 }, { x: 220, y: 100 }, 2);
    expect(line).not.toBeNull();
    expect(line!.head).toHaveLength(4);
    expect(line!.head[1].x).toBeLessThan(line!.head[2].x);
    expect(line!.head[2].x).toBeLessThan(line!.head[0].x);

    // Tapered arrow neck and head scale freely past the old 36px cap at large stroke widths.
    const thin = computeTaperedArrowPoints({ x: 20, y: 100 }, { x: 620, y: 100 }, 4)!;
    const thick = computeTaperedArrowPoints({ x: 20, y: 100 }, { x: 620, y: 100 }, 24)!;
    const thinHeadLen = thin[0]!.x - thin[1]!.x;
    const thickHeadLen = thick[0]!.x - thick[1]!.x;
    const thinNeckWidth = Math.abs(thin[2]!.y - thin[4]!.y);
    const thickNeckWidth = Math.abs(thick[2]!.y - thick[4]!.y);
    expect(thickHeadLen).toBeGreaterThan(thinHeadLen * 3);
    expect(thickHeadLen).toBeGreaterThan(80);
    expect(thickNeckWidth).toBeGreaterThan(thinNeckWidth * 4);
  });

  it("resolves all 5 dash patterns, renders all 10 arrow styles, and adjusts sizes via wheel", () => {
    expect(resolveLineDashPattern("solid", 8)).toEqual([]);
    expect(resolveLineDashPattern("dashed", 8)).toHaveLength(2);
    expect(resolveLineDashPattern("dotted", 8)).toHaveLength(2);
    expect(resolveLineDashPattern("dash-dot", 8)).toHaveLength(4);
    expect(resolveLineDashPattern("dash-dot-dot", 8)).toHaveLength(6);

    const ctxStub = new Proxy({}, { get: () => () => {} }) as unknown as CanvasRenderingContext2D;
    const arrowStyles: readonly ImageAnnotationArrowStyle[] = [
      "open",
      "double-open",
      "barbed",
      "double-barbed",
      "tapered-hollow",
      "tapered",
      "bar-both",
      "bar-arrow",
      "bar-double",
      "plain",
    ];
    for (const arrowStyle of arrowStyles) {
      expect(() => drawArrowAnnotation(ctxStub, { x: 10, y: 50 }, { x: 200, y: 50 }, "#E04E39", 12, arrowStyle, "dashed")).not.toThrow();
    }

    expect(adjustAnnotationStyleByWheel(DEFAULT_IMAGE_ANNOTATION_STYLE, "arrow", 1)).toEqual({
      patch: { strokeWidth: 5 },
      hudLabel: "粗细 5px",
    });
    expect(adjustAnnotationStyleByWheel(DEFAULT_IMAGE_ANNOTATION_STYLE, "arrow", -1, true)).toEqual({
      patch: { strokeWidth: 3.5 },
      hudLabel: "粗细 3.5px",
    });
    expect(adjustAnnotationStyleByWheel({ ...DEFAULT_IMAGE_ANNOTATION_STYLE, strokeWidth: 32 }, "arrow", 1)).toEqual({
      patch: { strokeWidth: 32 },
      hudLabel: "粗细 32px",
    });
    expect(adjustAnnotationStyleByWheel(DEFAULT_IMAGE_ANNOTATION_STYLE, "text", 1)).toEqual({
      patch: { fontSize: 18 },
      hudLabel: "字号 18px",
    });
    expect(adjustAnnotationStyleByWheel(DEFAULT_IMAGE_ANNOTATION_STYLE, "eraser", 1)).toEqual({
      patch: { eraserSize: 32 },
      hudLabel: "橡皮 32px",
    });
  });

  it("erases hit vector shapes and splits crossed freehand and mosaic strokes", () => {
    const entries: ImageAnnotationEntry[] = [
      {
        id: "r1",
        kind: "rect",
        x: 50,
        y: 50,
        width: 80,
        height: 40,
        color: "#E04E39",
        strokeWidth: 2,
        lineDash: "solid",
        fill: false,
      },
      {
        id: "p1",
        kind: "pen",
        points: [
          { x: 200, y: 20 },
          { x: 200, y: 50 },
          { x: 200, y: 100 },
          { x: 200, y: 150 },
          { x: 200, y: 180 },
        ],
        color: "#E04E39",
        strokeWidth: 3,
      },
      {
        id: "l1",
        kind: "line",
        from: { x: 40, y: 50 },
        to: { x: 140, y: 50 },
        color: "#E04E39",
        strokeWidth: 2,
        dashed: false,
      },
      {
        id: "t1",
        kind: "triangle",
        x: 260,
        y: 20,
        width: 60,
        height: 60,
        color: "#E04E39",
        strokeWidth: 2,
        lineDash: "solid",
        fill: false,
      },
      {
        id: "t2",
        kind: "triangle",
        x: 400,
        y: 20,
        width: 80,
        height: 80,
        color: "#2563EB",
        strokeWidth: 2,
        lineDash: "solid",
        fill: true,
      },
      {
        id: "m1",
        kind: "mosaic",
        points: [
          { x: 300, y: 300 },
          { x: 340, y: 300 },
        ],
        brushSize: 20,
        blockSize: 12,
        style: "pixel",
      },
    ];

    const after = eraseAnnotationsAlongSegment(entries, { x: 40, y: 50 }, { x: 220, y: 100 }, 16);
    expect(after.some((entry) => entry.id === "r1")).toBe(false);
    expect(after.some((entry) => entry.id === "l1")).toBe(false);
    expect(after.filter((entry) => entry.kind === "pen")).toHaveLength(2);
    expect(after.some((entry) => entry.id === "m1")).toBe(true);
    expect(after.some((entry) => entry.id === "t1")).toBe(true);
    expect(after.some((entry) => entry.id === "t2")).toBe(true);

    // Hit edge of stroke triangle t1 and interior of filled triangle t2.
    const afterEdgeHit = eraseAnnotationsAlongSegment(after, { x: 275, y: 50 }, { x: 278, y: 50 }, 12);
    expect(afterEdgeHit.some((entry) => entry.id === "t1")).toBe(false);
    const afterFillHit = eraseAnnotationsAlongSegment(afterEdgeHit, { x: 440, y: 70 }, { x: 442, y: 70 }, 8);
    expect(afterFillHit.some((entry) => entry.id === "t2")).toBe(false);
  });

  it("guards unloaded or broken HTMLImageElement in MosaicSurfaceCache", () => {
    const cache = new MosaicSurfaceCache();
    const img = document.createElement("img");
    Object.defineProperties(img, {
      complete: { configurable: true, value: false },
      naturalWidth: { configurable: true, value: 0 },
    });
    expect(cache.getSurface(img, 100, 100, "pixel", 12, document)).toBeNull();

    Object.defineProperties(img, {
      complete: { configurable: true, value: true },
      naturalWidth: { configurable: true, value: 0 },
    });
    expect(cache.getSurface(img, 100, 100, "blur", 12, document)).toBeNull();
  });

  it("converts and clamps hex and RGB values consistently", () => {
    expect(hexToRgb("#e04e39")).toEqual({ r: 224, g: 78, b: 57 });
    expect(hexToRgb("#0f0")).toEqual({ r: 0, g: 255, b: 0 });
    expect(rgbToHex(255, 128, 0)).toBe("#FF8000");
    expect(rgbToHex(-10, 300, 12.6)).toBe("#00FF0D");
  });

  it("composites base image before annotations without clearing the export canvas", async () => {
    const calls: string[] = [];
    const ctxStub = new Proxy(
      {
        drawImage: (source: unknown) => {
          calls.push(source === img ? "drawImage:base" : "drawImage:other");
        },
        clearRect: () => {
          calls.push("clearRect");
        },
        strokeRect: () => {
          calls.push("strokeRect");
        },
      },
      {
        get(target, prop) {
          if (prop in target) return target[prop as keyof typeof target];
          return () => {};
        },
      },
    ) as unknown as CanvasRenderingContext2D;

    const img = document.createElement("img");
    Object.defineProperties(img, {
      naturalHeight: { configurable: true, value: 400 },
      naturalWidth: { configurable: true, value: 600 },
    });

    const getContextSpy = vi.spyOn(HTMLCanvasElement.prototype, "getContext").mockReturnValue(ctxStub);
    const toBlobSpy = vi.spyOn(HTMLCanvasElement.prototype, "toBlob").mockImplementation((cb) => {
      cb(new Blob([new Uint8Array([137, 80, 78, 71])], { type: "image/png" }));
    });

    try {
      const blob = await renderCompositePngBlob(img, [
        {
          id: "r1",
          kind: "rect",
          x: 10,
          y: 20,
          width: 100,
          height: 80,
          color: "#E04E39",
          strokeWidth: 2,
          lineDash: "solid",
          fill: false,
        },
      ]);
      expect(blob.type).toBe("image/png");
      expect(calls).toEqual(["drawImage:base", "strokeRect"]);
      expect(calls).not.toContain("clearRect");
    } finally {
      getContextSpy.mockRestore();
      toBlobSpy.mockRestore();
    }
  });

  it("patches selected entries by type, builds colored dot cursors, and hit-tests/transforms handles", () => {
    const rect: ImageAnnotationEntry = {
      id: "r1",
      kind: "rect",
      x: 20,
      y: 30,
      width: 100,
      height: 60,
      color: "#E04E39",
      strokeWidth: 4,
      lineDash: "solid",
      fill: false,
    };
    const arrow: ImageAnnotationEntry = {
      id: "a1",
      kind: "arrow",
      from: { x: 10, y: 20 },
      to: { x: 110, y: 20 },
      color: "#E04E39",
      strokeWidth: 8,
      arrowStyle: "tapered",
      lineDash: "solid",
    };
    const text: ImageAnnotationEntry = {
      id: "t1",
      kind: "text",
      x: 50,
      y: 50,
      text: "Hello",
      color: "#E04E39",
      fontSize: 32,
      bold: true,
      background: false,
    };

    expect(applyStylePatchToAnnotationEntry(arrow, { shapeKind: "triangle" }, 0.5, 2)).toBe(arrow);
    expect(applyStylePatchToAnnotationEntry(arrow, { strokeWidth: 10, color: "#2563EB" }, 0.5, 2)).toMatchObject({
      strokeWidth: 20,
      color: "#2563EB",
    });
    expect(applyStylePatchToAnnotationEntry(rect, { strokeWidth: 9 }, 0.5, 2)).toMatchObject({ strokeWidth: 18 });
    expect(applyStylePatchToAnnotationEntry(text, { fontSize: 20 }, 0.5, 2)).toMatchObject({ fontSize: 40 });

    const dotSvg = decodeURIComponent(buildColoredDotCursor(14, "#2563EB"));
    expect(dotSvg).toContain('fill="#2563EB"');
    expect(dotSvg).toContain('r="7"');

    expect(hitTestSelectedEntry(arrow, { x: 110, y: 20 }, 1)).toEqual({ kind: "handle", handleId: "end", cursor: "pointer" });
    expect(hitTestSelectedEntry(arrow, { x: 60, y: 20 }, 1)).toEqual({ kind: "body", cursor: "move" });
    expect(hitTestSelectedEntry(rect, { x: 120, y: 90 }, 1)).toEqual({ kind: "handle", handleId: "se", cursor: "nwse-resize" });
    expect(hitTestSelectedEntry(rect, { x: 70, y: 60 }, 1)).toBeNull();

    expect(translateAnnotationEntry(arrow, 15, -5)).toMatchObject({ from: { x: 25, y: 15 }, to: { x: 125, y: 15 } });
    const resizedArrow = resizeAnnotationEntryByHandle(arrow, "end", { x: 210, y: 25 }, true);
    expect(resizedArrow.kind === "arrow" && resizedArrow.to.y).toBe(20);
    expect(resizedArrow.kind === "arrow" && resizedArrow.to.x).toBeCloseTo(210.06, 2);
    expect(resizeAnnotationEntryByHandle(rect, "se", { x: 160, y: 110 }, false)).toMatchObject({ x: 20, y: 30, width: 140, height: 80 });
  });
});
