import { ANNOTATION_COLOR_PRESETS } from "@agent/protocol";

export const IMAGE_ANNOTATION_COLOR_SWATCHES = [
  { id: "red", label: "红色", hex: ANNOTATION_COLOR_PRESETS.red },
  { id: "amber", label: "琥珀", hex: ANNOTATION_COLOR_PRESETS.amber },
  { id: "emerald", label: "翠绿", hex: ANNOTATION_COLOR_PRESETS.emerald },
  { id: "cobalt", label: "钴蓝", hex: ANNOTATION_COLOR_PRESETS.cobalt },
  { id: "violet", label: "紫罗兰", hex: ANNOTATION_COLOR_PRESETS.violet },
  { id: "rose", label: "玫红", hex: ANNOTATION_COLOR_PRESETS.rose },
  { id: "white", label: "白色", hex: ANNOTATION_COLOR_PRESETS.white },
  { id: "black", label: "墨黑", hex: ANNOTATION_COLOR_PRESETS.black },
] as const;

export const IMAGE_ANNOTATION_STROKE_PRESETS = [2, 4, 8, 14, 24] as const;
export const IMAGE_ANNOTATION_FONT_SIZE_PRESETS = [12, 16, 24, 36, 52] as const;
export const IMAGE_ANNOTATION_MOSAIC_BRUSH_PRESETS = [14, 28, 44, 68] as const;
export const IMAGE_ANNOTATION_MOSAIC_BLOCK_PRESETS = [8, 14, 24, 36] as const;
export const IMAGE_ANNOTATION_ERASER_SIZE_PRESETS = [14, 28, 44, 68] as const;

export const IMAGE_ANNOTATION_STROKE_RANGE = { min: 1, max: 32, step: 0.5 } as const;
export const IMAGE_ANNOTATION_PEN_STROKE_RANGE = { min: 1, max: 40, step: 0.5 } as const;
export const IMAGE_ANNOTATION_FONT_SIZE_RANGE = { min: 10, max: 72, step: 1 } as const;
export const IMAGE_ANNOTATION_MOSAIC_BRUSH_RANGE = { min: 8, max: 96, step: 2 } as const;
export const IMAGE_ANNOTATION_MOSAIC_BLOCK_RANGE = { min: 4, max: 48, step: 2 } as const;
export const IMAGE_ANNOTATION_ERASER_SIZE_RANGE = { min: 8, max: 96, step: 2 } as const;

export type ImageAnnotationTool = "shape" | "arrow" | "pen" | "text" | "mosaic" | "eraser";
export type ImageAnnotationShapeKind = "rect" | "ellipse" | "triangle";
export type ImageAnnotationLineDash = "solid" | "dashed" | "dotted" | "dash-dot" | "dash-dot-dot";
export type ImageAnnotationArrowStyle =
  | "open"
  | "double-open"
  | "barbed"
  | "double-barbed"
  | "tapered-hollow"
  | "tapered"
  | "bar-both"
  | "bar-arrow"
  | "bar-double"
  | "plain";
export type ImageAnnotationMosaicStyle = "pixel" | "blur";

const LAST_SHAPE_STORAGE_KEY = "aster:image-annotation:last-shape";

export function loadLastAnnotationShapeKind(): ImageAnnotationShapeKind {
  try {
    if (typeof localStorage === "undefined") return "rect";
    const stored = localStorage.getItem(LAST_SHAPE_STORAGE_KEY);
    if (stored === "rect" || stored === "ellipse" || stored === "triangle") return stored;
  } catch {
    // Ignore storage read errors in restricted environments.
  }
  return "rect";
}

export function saveLastAnnotationShapeKind(kind: ImageAnnotationShapeKind): void {
  try {
    if (typeof localStorage === "undefined") return;
    localStorage.setItem(LAST_SHAPE_STORAGE_KEY, kind);
  } catch {
    // Ignore storage write errors in restricted environments.
  }
}

export type ImageAnnotationPoint = {
  x: number;
  y: number;
};

export type ImageAnnotationStyle = {
  color: string;
  strokeWidth: number;
  shapeKind: ImageAnnotationShapeKind;
  lineDash: ImageAnnotationLineDash;
  shapeFill: boolean;
  arrowStyle: ImageAnnotationArrowStyle;
  fontSize: number;
  textBold: boolean;
  textBackground: boolean;
  mosaicStyle: ImageAnnotationMosaicStyle;
  mosaicBrushSize: number;
  mosaicBlockSize: number;
  eraserSize: number;
};

export const DEFAULT_IMAGE_ANNOTATION_STYLE: ImageAnnotationStyle = {
  color: ANNOTATION_COLOR_PRESETS.red,
  strokeWidth: 4,
  shapeKind: "rect",
  lineDash: "solid",
  shapeFill: false,
  arrowStyle: "tapered",
  fontSize: 16,
  textBold: true,
  textBackground: false,
  mosaicStyle: "pixel",
  mosaicBrushSize: 28,
  mosaicBlockSize: 12,
  eraserSize: 28,
};

export function createInitialImageAnnotationStyle(): ImageAnnotationStyle {
  return {
    ...DEFAULT_IMAGE_ANNOTATION_STYLE,
    shapeKind: loadLastAnnotationShapeKind(),
  };
}

function clampRounded(value: number, range: { min: number; max: number }, step: number): number {
  const clamped = Math.max(range.min, Math.min(range.max, value));
  return step < 1 ? Math.round(clamped * 10) / 10 : Math.round(clamped);
}

/** Adjusts the active annotation tool's thickness/size for mouse-wheel gestures. */
export function adjustAnnotationStyleByWheel(
  style: ImageAnnotationStyle,
  tool: ImageAnnotationTool,
  direction: 1 | -1,
  fine = false,
): { patch: Partial<ImageAnnotationStyle>; hudLabel: string } {
  switch (tool) {
    case "shape":
    case "arrow": {
      const step = fine ? IMAGE_ANNOTATION_STROKE_RANGE.step : 1;
      const next = clampRounded(style.strokeWidth + direction * step, IMAGE_ANNOTATION_STROKE_RANGE, step);
      return { patch: { strokeWidth: next }, hudLabel: `粗细 ${next}px` };
    }
    case "pen": {
      const step = fine ? IMAGE_ANNOTATION_PEN_STROKE_RANGE.step : 1;
      const next = clampRounded(style.strokeWidth + direction * step, IMAGE_ANNOTATION_PEN_STROKE_RANGE, step);
      return { patch: { strokeWidth: next }, hudLabel: `画笔 ${next}px` };
    }
    case "text": {
      const step = fine ? IMAGE_ANNOTATION_FONT_SIZE_RANGE.step : 2;
      const next = clampRounded(style.fontSize + direction * step, IMAGE_ANNOTATION_FONT_SIZE_RANGE, step);
      return { patch: { fontSize: next }, hudLabel: `字号 ${next}px` };
    }
    case "mosaic": {
      const step = fine ? IMAGE_ANNOTATION_MOSAIC_BRUSH_RANGE.step : 4;
      const next = clampRounded(style.mosaicBrushSize + direction * step, IMAGE_ANNOTATION_MOSAIC_BRUSH_RANGE, step);
      return { patch: { mosaicBrushSize: next }, hudLabel: `笔刷 ${next}px` };
    }
    case "eraser": {
      const step = fine ? IMAGE_ANNOTATION_ERASER_SIZE_RANGE.step : 4;
      const next = clampRounded(style.eraserSize + direction * step, IMAGE_ANNOTATION_ERASER_SIZE_RANGE, step);
      return { patch: { eraserSize: next }, hudLabel: `橡皮 ${next}px` };
    }
  }
}

export type ImageAnnotationEntry =
  | {
      id: string;
      kind: "rect";
      x: number;
      y: number;
      width: number;
      height: number;
      color: string;
      strokeWidth: number;
      lineDash: ImageAnnotationLineDash;
      fill: boolean;
    }
  | {
      id: string;
      kind: "ellipse";
      cx: number;
      cy: number;
      rx: number;
      ry: number;
      color: string;
      strokeWidth: number;
      lineDash: ImageAnnotationLineDash;
      fill: boolean;
    }
  | {
      id: string;
      kind: "triangle";
      x: number;
      y: number;
      width: number;
      height: number;
      color: string;
      strokeWidth: number;
      lineDash: ImageAnnotationLineDash;
      fill: boolean;
    }
  | {
      id: string;
      kind: "line";
      from: ImageAnnotationPoint;
      to: ImageAnnotationPoint;
      color: string;
      strokeWidth: number;
      dashed?: boolean;
      lineDash?: ImageAnnotationLineDash;
    }
  | {
      id: string;
      kind: "arrow";
      from: ImageAnnotationPoint;
      to: ImageAnnotationPoint;
      color: string;
      strokeWidth: number;
      arrowStyle: ImageAnnotationArrowStyle;
      lineDash: ImageAnnotationLineDash;
    }
  | {
      id: string;
      kind: "pen";
      points: readonly ImageAnnotationPoint[];
      color: string;
      strokeWidth: number;
      lineDash?: ImageAnnotationLineDash;
    }
  | {
      id: string;
      kind: "text";
      x: number;
      y: number;
      text: string;
      color: string;
      fontSize: number;
      bold: boolean;
      background: boolean;
    }
  | {
      id: string;
      kind: "mosaic";
      points: readonly ImageAnnotationPoint[];
      brushSize: number;
      blockSize: number;
      style: ImageAnnotationMosaicStyle;
    };

export const MAX_IMAGE_ANNOTATION_HISTORY = 50;

export type ImageAnnotationHistoryState = {
  past: readonly (readonly ImageAnnotationEntry[])[];
  present: readonly ImageAnnotationEntry[];
  future: readonly (readonly ImageAnnotationEntry[])[];
};

export const INITIAL_IMAGE_ANNOTATION_HISTORY: ImageAnnotationHistoryState = {
  past: [],
  present: [],
  future: [],
};

export type ImageAnnotationHistoryAction =
  | { type: "push"; entry: ImageAnnotationEntry }
  | { type: "commit"; entries: readonly ImageAnnotationEntry[] }
  | { type: "replace"; entries: readonly ImageAnnotationEntry[] }
  | { type: "undo" }
  | { type: "redo" }
  | { type: "clear" }
  | { type: "reset" };

function entriesEqual(left: readonly ImageAnnotationEntry[], right: readonly ImageAnnotationEntry[]): boolean {
  if (left === right) return true;
  if (left.length !== right.length) return false;
  return left.every((entry, idx) => entry === right[idx]);
}

/** Pure undo/redo reducer managing image annotation snapshots. */
export function imageAnnotationReducer(
  state: ImageAnnotationHistoryState,
  action: ImageAnnotationHistoryAction,
): ImageAnnotationHistoryState {
  switch (action.type) {
    case "push": {
      const nextPast = [...state.past, state.present].slice(-MAX_IMAGE_ANNOTATION_HISTORY);
      return { past: nextPast, present: [...state.present, action.entry], future: [] };
    }
    case "commit": {
      if (entriesEqual(state.present, action.entries)) return state;
      const nextPast = [...state.past, state.present].slice(-MAX_IMAGE_ANNOTATION_HISTORY);
      return { past: nextPast, present: [...action.entries], future: [] };
    }
    case "replace": {
      if (entriesEqual(state.present, action.entries)) return state;
      return { past: state.past, present: [...action.entries], future: [] };
    }
    case "undo": {
      if (state.past.length === 0) return state;
      const previous = state.past[state.past.length - 1]!;
      return {
        past: state.past.slice(0, -1),
        present: previous,
        future: [state.present, ...state.future].slice(0, MAX_IMAGE_ANNOTATION_HISTORY),
      };
    }
    case "redo": {
      if (state.future.length === 0) return state;
      const [next, ...restFuture] = state.future;
      return {
        past: [...state.past, state.present].slice(-MAX_IMAGE_ANNOTATION_HISTORY),
        present: next!,
        future: restFuture,
      };
    }
    case "clear": {
      if (state.present.length === 0) return state;
      return {
        past: [...state.past, state.present].slice(-MAX_IMAGE_ANNOTATION_HISTORY),
        present: [],
        future: [],
      };
    }
    case "reset":
      return INITIAL_IMAGE_ANNOTATION_HISTORY;
  }
}
