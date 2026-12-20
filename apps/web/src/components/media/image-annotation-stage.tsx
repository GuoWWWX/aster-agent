import {
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type KeyboardEvent,
  type PointerEvent,
  type ReactElement,
  type RefObject,
} from "react";
import { cn } from "@agent/ui";
import {
  eraseAnnotationsAlongSegment,
  MosaicSurfaceCache,
  renderAnnotationsToCanvas,
} from "./image-annotation-renderer.js";
import {
  buildColoredDotCursor,
  computeAnnotationScaleMetrics,
  computeDotCursorDiameterPx,
  drawSelectionOverlay,
  hitTestSelectedEntry,
  resizeAnnotationEntryByHandle,
  snapSegmentEnd,
  translateAnnotationEntry,
  type AnnotationHandleId,
} from "./image-annotation-selection.js";
import type {
  ImageAnnotationEntry,
  ImageAnnotationPoint,
  ImageAnnotationStyle,
  ImageAnnotationTool,
} from "./image-annotation-types.js";

function nextAnnotationId(): string {
  return typeof crypto !== "undefined" && typeof crypto.randomUUID === "function"
    ? crypto.randomUUID()
    : `ann-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
}

type StageGesture =
  | {
      kind: "draw";
      pointerId: number;
      tool: Exclude<ImageAnnotationTool, "text" | "eraser">;
      start: ImageAnnotationPoint;
      last: ImageAnnotationPoint;
      points: ImageAnnotationPoint[];
    }
  | {
      kind: "eraser";
      pointerId: number;
      last: ImageAnnotationPoint;
      workingEntries: ImageAnnotationEntry[];
      erasedChanged: boolean;
    }
  | {
      kind: "transform";
      mode: "move" | "resize-handle";
      pointerId: number;
      originEntry: ImageAnnotationEntry;
      latestEntry: ImageAnnotationEntry;
      start: ImageAnnotationPoint;
      handleId?: AnnotationHandleId;
      moved: boolean;
    };

function buildEraserCursor(sizePx: number): string {
  const diameter = Math.max(18, Math.min(96, Math.round(sizePx)));
  const box = diameter + 4;
  const center = box / 2;
  const radius = diameter / 2;
  const svg = [
    `<svg xmlns="http://www.w3.org/2000/svg" width="${box}" height="${box}" viewBox="0 0 ${box} ${box}">`,
    `<circle cx="${center}" cy="${center}" r="${radius}" fill="rgba(255,255,255,0.16)" stroke="rgba(15,23,42,0.78)" stroke-width="1.6"/>`,
    `<circle cx="${center}" cy="${center}" r="${Math.max(1, radius - 0.8)}" fill="none" stroke="rgba(255,255,255,0.95)" stroke-width="1.1"/>`,
    `<g transform="translate(${center},${center}) rotate(-32)">`,
    `<rect x="-5.5" y="-3.2" width="11" height="6.4" rx="1.4" fill="#ffffff" stroke="#0f172a" stroke-width="1.2"/>`,
    `<rect x="-5.5" y="-3.2" width="4.4" height="6.4" rx="1.2" fill="#f43f5e"/>`,
    `<line x1="-1.1" y1="-3" x2="-1.1" y2="3" stroke="#0f172a" stroke-width="0.9"/>`,
    `</g>`,
    `</svg>`,
  ].join("");
  return `url("data:image/svg+xml,${encodeURIComponent(svg)}") ${Math.round(center)} ${Math.round(center)}, crosshair`;
}

function buildShapeDraft(
  tool: Exclude<ImageAnnotationTool, "text" | "eraser">,
  start: ImageAnnotationPoint,
  current: ImageAnnotationPoint,
  points: readonly ImageAnnotationPoint[],
  shift: boolean,
  style: ImageAnnotationStyle,
  strokeScale: number,
): ImageAnnotationEntry | null {
  const sw = style.strokeWidth * strokeScale;
  switch (tool) {
    case "shape": {
      let dx = current.x - start.x;
      let dy = current.y - start.y;
      if (shift) {
        const side = Math.max(Math.abs(dx), Math.abs(dy));
        dx = dx >= 0 ? side : -side;
        dy = dy >= 0 ? side : -side;
      }
      if (style.shapeKind === "ellipse") {
        return {
          id: "draft",
          kind: "ellipse",
          cx: start.x + dx / 2,
          cy: start.y + dy / 2,
          rx: Math.abs(dx) / 2,
          ry: Math.abs(dy) / 2,
          color: style.color,
          strokeWidth: sw,
          lineDash: style.lineDash,
          fill: style.shapeFill,
        };
      }
      if (style.shapeKind === "triangle") {
        return {
          id: "draft",
          kind: "triangle",
          x: Math.min(start.x, start.x + dx),
          y: Math.min(start.y, start.y + dy),
          width: Math.abs(dx),
          height: Math.abs(dy),
          color: style.color,
          strokeWidth: sw,
          lineDash: style.lineDash,
          fill: style.shapeFill,
        };
      }
      return {
        id: "draft",
        kind: "rect",
        x: Math.min(start.x, start.x + dx),
        y: Math.min(start.y, start.y + dy),
        width: Math.abs(dx),
        height: Math.abs(dy),
        color: style.color,
        strokeWidth: sw,
        lineDash: style.lineDash,
        fill: style.shapeFill,
      };
    }
    case "arrow":
      return {
        id: "draft",
        kind: "arrow",
        from: start,
        to: snapSegmentEnd(start, current, shift),
        color: style.color,
        strokeWidth: sw,
        arrowStyle: style.arrowStyle,
        lineDash: style.lineDash,
      };
    case "pen":
      return {
        id: "draft",
        kind: "pen",
        points: [...points],
        color: style.color,
        strokeWidth: sw,
        lineDash: style.lineDash,
      };
    case "mosaic":
      return {
        id: "draft",
        kind: "mosaic",
        points: [...points],
        brushSize: style.mosaicBrushSize * strokeScale,
        blockSize: style.mosaicBlockSize * strokeScale,
        style: style.mosaicStyle,
      };
  }
}

/** Transparent drawing surface synced tightly to natural image coordinates. */
export function ImageAnnotationStage({
  activeTool,
  entries,
  imageRef,
  naturalSize,
  selectedEntryId,
  style,
  onCommitEntries,
  onCommitEntry,
  onSelectEntry,
}: {
  activeTool: ImageAnnotationTool | null;
  entries: readonly ImageAnnotationEntry[];
  imageRef: RefObject<HTMLImageElement | null>;
  naturalSize: { width: number; height: number };
  selectedEntryId: string | null;
  style: ImageAnnotationStyle;
  onCommitEntries: (entries: readonly ImageAnnotationEntry[]) => void;
  onCommitEntry: (entry: ImageAnnotationEntry) => void;
  onSelectEntry: (id: string | null) => void;
}): ReactElement | null {
  const stageRef = useRef<HTMLDivElement>(null);
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const textareaRef = useRef<HTMLTextAreaElement>(null);
  const mosaicCacheRef = useRef(new MosaicSurfaceCache());
  const gestureRef = useRef<StageGesture | null>(null);

  const [stageSize, setStageSize] = useState({ width: 0, height: 0 });
  const [pointerStagePos, setPointerStagePos] = useState<{ x: number; y: number } | null>(null);
  const [hoverCursor, setHoverCursor] = useState<string | null>(null);
  const [transformingEntry, setTransformingEntry] = useState<ImageAnnotationEntry | null>(null);
  const [draftSnapshot, setDraftSnapshot] = useState<{
    tool: Exclude<ImageAnnotationTool, "text" | "eraser">;
    start: ImageAnnotationPoint;
    last: ImageAnnotationPoint;
    points: readonly ImageAnnotationPoint[];
    shiftKey: boolean;
  } | null>(null);
  const [erasingEntries, setErasingEntries] = useState<readonly ImageAnnotationEntry[] | null>(null);
  const [textInput, setTextInput] = useState<{
    x: number;
    y: number;
    leftPct: number;
    topPct: number;
    value: string;
  } | null>(null);

  useEffect(() => {
    const node = stageRef.current;
    if (!node || typeof ResizeObserver === "undefined") return;
    const sync = () => {
      const nextW = Math.round(node.clientWidth);
      const nextH = Math.round(node.clientHeight);
      setStageSize((cur) => (cur.width === nextW && cur.height === nextH ? cur : { width: nextW, height: nextH }));
    };
    sync();
    const observer = new ResizeObserver(sync);
    observer.observe(node);
    return () => observer.disconnect();
  }, []);

  const width = naturalSize.width > 0 ? naturalSize.width : stageSize.width;
  const height = naturalSize.height > 0 ? naturalSize.height : stageSize.height;
  const { displayScale, strokeScale } = computeAnnotationScaleMetrics(width, height, stageSize.width);
  const hasRenderedStage = stageSize.width > 0 && width > 0;
  const usesDotCursor = activeTool === "arrow" || activeTool === "pen";
  const dotDiameterPx = computeDotCursorDiameterPx(style.strokeWidth, displayScale, strokeScale, hasRenderedStage);
  const dotFallbackCursor = useMemo(
    () => buildColoredDotCursor(dotDiameterPx, style.color),
    [dotDiameterPx, style.color],
  );
  const eraserCursor = useMemo(() => buildEraserCursor(style.eraserSize), [style.eraserSize]);
  const selectedEntry = useMemo(
    () => (selectedEntryId === null ? null : entries.find((entry) => entry.id === selectedEntryId) ?? null),
    [entries, selectedEntryId],
  );
  const draftEntry = useMemo(
    () => (draftSnapshot === null
      ? null
      : buildShapeDraft(
          draftSnapshot.tool,
          draftSnapshot.start,
          draftSnapshot.last,
          draftSnapshot.points,
          draftSnapshot.shiftKey,
          style,
          strokeScale,
        )),
    [draftSnapshot, strokeScale, style],
  );

  const textInputKey = textInput === null ? null : `${textInput.x}:${textInput.y}`;
  useEffect(() => {
    if (textInputKey === null) return;
    const node = textareaRef.current;
    const win = node?.ownerDocument.defaultView ?? window;
    const raf = win.requestAnimationFrame(() => textareaRef.current?.focus());
    return () => win.cancelAnimationFrame(raf);
  }, [textInputKey]);

  useLayoutEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas || width <= 0 || height <= 0) return;
    const ctx = canvas.getContext("2d");
    if (!ctx) return;
    const list = erasingEntries
      ?? (transformingEntry !== null
        ? entries.map((entry) => (entry.id === transformingEntry.id ? transformingEntry : entry))
        : draftEntry
          ? [...entries, draftEntry]
          : entries);
    renderAnnotationsToCanvas(ctx, width, height, imageRef.current, list, mosaicCacheRef.current);
    if (activeTool !== null && activeTool !== "eraser" && draftEntry === null && erasingEntries === null) {
      const activeSelected = transformingEntry ?? selectedEntry;
      if (activeSelected !== null) {
        drawSelectionOverlay(ctx, activeSelected, displayScale);
      }
    }
  }, [activeTool, displayScale, draftEntry, entries, erasingEntries, height, imageRef, selectedEntry, transformingEntry, width]);

  const hasCanvasSize = width > 0 && height > 0;

  const updatePointerStagePos = (clientX: number, clientY: number): void => {
    const target = canvasRef.current ?? stageRef.current;
    if (!target) return;
    const rect = target.getBoundingClientRect();
    if (rect.width <= 0 || rect.height <= 0) return;
    setPointerStagePos({ x: clientX - rect.left, y: clientY - rect.top });
  };

  const toNaturalPoint = (clientX: number, clientY: number): ImageAnnotationPoint => {
    const canvas = canvasRef.current;
    if (!canvas || !hasCanvasSize) return { x: 0, y: 0 };
    const rect = canvas.getBoundingClientRect();
    const scaleX = rect.width > 0 ? width / rect.width : 1;
    const scaleY = rect.height > 0 ? height / rect.height : 1;
    return {
      x: Math.max(0, Math.min(width, (clientX - rect.left) * scaleX)),
      y: Math.max(0, Math.min(height, (clientY - rect.top) * scaleY)),
    };
  };

  const commitTextDraft = (): void => {
    if (textInput === null) return;
    const trimmed = textInput.value.trim();
    if (trimmed.length > 0) {
      onCommitEntry({
        id: nextAnnotationId(),
        kind: "text",
        x: textInput.x,
        y: textInput.y,
        text: trimmed,
        color: style.color,
        fontSize: style.fontSize / displayScale,
        bold: style.textBold,
        background: style.textBackground,
      });
    }
    setTextInput(null);
  };

  const handlePointerDown = (event: PointerEvent<HTMLCanvasElement>): void => {
    if (activeTool === null || !hasCanvasSize || event.button !== 0) return;
    event.preventDefault();
    event.stopPropagation();
    updatePointerStagePos(event.clientX, event.clientY);
    const pt = toNaturalPoint(event.clientX, event.clientY);

    if (activeTool !== "eraser" && textInput === null && selectedEntry !== null) {
      const hit = hitTestSelectedEntry(selectedEntry, pt, displayScale);
      if (hit !== null) {
        if (typeof event.currentTarget.setPointerCapture === "function") {
          event.currentTarget.setPointerCapture(event.pointerId);
        }
        gestureRef.current = {
          kind: "transform",
          mode: hit.kind === "handle" ? "resize-handle" : "move",
          pointerId: event.pointerId,
          originEntry: selectedEntry,
          latestEntry: selectedEntry,
          start: pt,
          ...(hit.kind === "handle" ? { handleId: hit.handleId } : {}),
          moved: false,
        };
        setHoverCursor(hit.cursor);
        setTransformingEntry(selectedEntry);
        return;
      }
      onSelectEntry(null);
      setHoverCursor(null);
    }

    if (activeTool === "text") {
      commitTextDraft();
      const tx = Math.min(Math.max(4, width - 24), Math.max(4, pt.x));
      const ty = Math.min(Math.max(4, height - 24), Math.max(4, pt.y));
      setTextInput({
        x: tx,
        y: ty,
        leftPct: (tx / width) * 100,
        topPct: (ty / height) * 100,
        value: "",
      });
      return;
    }

    if (typeof event.currentTarget.setPointerCapture === "function") {
      event.currentTarget.setPointerCapture(event.pointerId);
    }
    if (activeTool === "eraser") {
      const radius = (style.eraserSize / 2) / displayScale;
      const erased = eraseAnnotationsAlongSegment(entries, pt, pt, radius);
      const changed = erased.length !== entries.length || erased.some((e, i) => e !== entries[i]);
      gestureRef.current = {
        kind: "eraser",
        pointerId: event.pointerId,
        last: pt,
        workingEntries: erased,
        erasedChanged: changed,
      };
      setErasingEntries(erased);
      return;
    }

    const points = [pt];
    gestureRef.current = {
      kind: "draw",
      pointerId: event.pointerId,
      tool: activeTool,
      start: pt,
      last: pt,
      points,
    };
    setDraftSnapshot({
      tool: activeTool,
      start: pt,
      last: pt,
      points,
      shiftKey: event.shiftKey,
    });
  };

  const handlePointerMove = (event: PointerEvent<HTMLCanvasElement>): void => {
    updatePointerStagePos(event.clientX, event.clientY);
    const pt = toNaturalPoint(event.clientX, event.clientY);
    const g = gestureRef.current;

    if (!g) {
      if (activeTool !== null && activeTool !== "eraser" && selectedEntry !== null && textInput === null) {
        const hit = hitTestSelectedEntry(selectedEntry, pt, displayScale);
        setHoverCursor(hit?.cursor ?? null);
      } else {
        setHoverCursor(null);
      }
      return;
    }

    if (g.pointerId !== event.pointerId) return;
    event.preventDefault();
    event.stopPropagation();

    if (g.kind === "transform") {
      const dist = Math.hypot(pt.x - g.start.x, pt.y - g.start.y);
      if (dist >= 1 / Math.max(0.05, displayScale)) g.moved = true;
      const nextEntry = g.mode === "move"
        ? translateAnnotationEntry(g.originEntry, pt.x - g.start.x, pt.y - g.start.y)
        : resizeAnnotationEntryByHandle(g.originEntry, g.handleId!, pt, event.shiftKey);
      g.latestEntry = nextEntry;
      setTransformingEntry(nextEntry);
      return;
    }

    if (g.kind === "eraser") {
      const radius = (style.eraserSize / 2) / displayScale;
      const next = eraseAnnotationsAlongSegment(g.workingEntries, g.last, pt, radius);
      if (next.length !== g.workingEntries.length || next.some((e, i) => e !== g.workingEntries[i])) {
        g.workingEntries = next;
        g.erasedChanged = true;
        setErasingEntries(next);
      }
      g.last = pt;
      return;
    }

    if (g.tool === "pen" || g.tool === "mosaic") {
      if (Math.hypot(pt.x - g.last.x, pt.y - g.last.y) >= 2 * strokeScale) {
        g.points.push(pt);
        g.last = pt;
      }
    } else {
      g.last = pt;
    }
    setDraftSnapshot({
      tool: g.tool,
      start: g.start,
      last: g.last,
      points: [...g.points],
      shiftKey: event.shiftKey,
    });
  };

  const handlePointerUp = (event: PointerEvent<HTMLCanvasElement>): void => {
    const g = gestureRef.current;
    if (!g || g.pointerId !== event.pointerId) return;
    gestureRef.current = null;
    if (typeof event.currentTarget.hasPointerCapture === "function" && event.currentTarget.hasPointerCapture(event.pointerId)) {
      event.currentTarget.releasePointerCapture(event.pointerId);
    }

    if (g.kind === "transform") {
      let finalEntry = g.latestEntry;
      if (g.moved && event.type === "pointerup" && (event.clientX !== 0 || event.clientY !== 0)) {
        const endPt = toNaturalPoint(event.clientX, event.clientY);
        finalEntry = g.mode === "move"
          ? translateAnnotationEntry(g.originEntry, endPt.x - g.start.x, endPt.y - g.start.y)
          : resizeAnnotationEntryByHandle(g.originEntry, g.handleId!, endPt, event.shiftKey);
      }
      setTransformingEntry(null);
      if (g.moved && finalEntry !== g.originEntry) {
        onCommitEntries(entries.map((entry) => (entry.id === g.originEntry.id ? finalEntry : entry)));
        onSelectEntry(g.originEntry.id);
      }
      return;
    }

    if (g.kind === "eraser") {
      if (event.type === "pointerup" && (event.clientX !== 0 || event.clientY !== 0)) {
        const endPt = toNaturalPoint(event.clientX, event.clientY);
        if (Math.hypot(endPt.x - g.last.x, endPt.y - g.last.y) >= 1) {
          const radius = (style.eraserSize / 2) / displayScale;
          const next = eraseAnnotationsAlongSegment(g.workingEntries, g.last, endPt, radius);
          if (next.length !== g.workingEntries.length || next.some((e, i) => e !== g.workingEntries[i])) {
            g.workingEntries = next;
            g.erasedChanged = true;
          }
        }
      }
      if (g.erasedChanged) onCommitEntries(g.workingEntries);
      setErasingEntries(null);
      return;
    }

    if (event.type === "pointerup" && (event.clientX !== 0 || event.clientY !== 0)) {
      const endPt = toNaturalPoint(event.clientX, event.clientY);
      if (g.tool === "pen" || g.tool === "mosaic") {
        if (Math.hypot(endPt.x - g.last.x, endPt.y - g.last.y) >= 1) {
          g.points.push(endPt);
          g.last = endPt;
        }
      } else {
        g.last = endPt;
      }
    }

    const finalDraft = buildShapeDraft(g.tool, g.start, g.last, g.points, event.shiftKey, style, strokeScale);
    setDraftSnapshot(null);
    if (!finalDraft) return;
    if ((finalDraft.kind === "rect" && (finalDraft.width < 3 || finalDraft.height < 3))
      || (finalDraft.kind === "ellipse" && (finalDraft.rx < 2 || finalDraft.ry < 2))
      || (finalDraft.kind === "triangle" && (finalDraft.width < 3 || finalDraft.height < 3))
      || (finalDraft.kind === "line" && Math.hypot(finalDraft.to.x - finalDraft.from.x, finalDraft.to.y - finalDraft.from.y) < 3)
      || (finalDraft.kind === "arrow" && Math.hypot(finalDraft.to.x - finalDraft.from.x, finalDraft.to.y - finalDraft.from.y) < 4)
      || ((finalDraft.kind === "pen" || finalDraft.kind === "mosaic") && finalDraft.points.length < 1)) {
      return;
    }
    onCommitEntry({ ...finalDraft, id: nextAnnotationId() });
  };

  const handleTextKeyDown = (event: KeyboardEvent<HTMLTextAreaElement>): void => {
    if (event.key === "Escape") {
      event.preventDefault();
      event.stopPropagation();
      setTextInput(null);
    } else if (event.key === "Enter" && !event.shiftKey) {
      event.preventDefault();
      event.stopPropagation();
      commitTextDraft();
    }
  };

  const textLines = textInput === null ? [] : textInput.value.split("\n");
  const longestTextLineCh = textLines.reduce((max, line) => Math.max(max, [...line].length), 0);
  const activeHoverCursor = activeTool === null || activeTool === "eraser" ? null : hoverCursor;
  const activePointerStagePos = activeTool === null ? null : pointerStagePos;
  const showLiveDot = usesDotCursor && activePointerStagePos !== null && activeHoverCursor === null && transformingEntry === null;
  const canvasStyleCursor = activeHoverCursor
    ?? (showLiveDot
      ? "none"
      : activeTool === "eraser"
        ? eraserCursor
        : usesDotCursor
          ? dotFallbackCursor
          : undefined);

  return (
    <div
      ref={stageRef}
      className={cn("absolute inset-0 z-10", activeTool === null ? "pointer-events-none" : "pointer-events-auto")}
      data-annotation-ui="true"
      data-selected-entry-id={selectedEntry?.id ?? ""}
    >
      {hasCanvasSize ? (
        <canvas
          ref={canvasRef}
          aria-label="图片标注画布"
          className={cn(
            "block h-full w-full select-none touch-none",
            activeTool === "text"
              ? "cursor-text"
              : activeTool === "shape" || activeTool === "mosaic"
                ? "cursor-crosshair"
                : activeTool === null
                  ? "pointer-events-none"
                  : "",
          )}
          height={height}
          style={canvasStyleCursor !== undefined ? { cursor: canvasStyleCursor } : undefined}
          width={width}
          onClick={(event) => event.stopPropagation()}
          onPointerCancel={handlePointerUp}
          onPointerDown={handlePointerDown}
          onPointerEnter={(event) => updatePointerStagePos(event.clientX, event.clientY)}
          onPointerLeave={() => {
            if (!gestureRef.current) {
              setPointerStagePos(null);
              setHoverCursor(null);
            }
          }}
          onPointerMove={handlePointerMove}
          onPointerUp={handlePointerUp}
        />
      ) : null}
      {showLiveDot ? (
        <span
          aria-hidden="true"
          className="pointer-events-none absolute z-20 rounded-full"
          data-annotation-dot-cursor="true"
          data-cursor-color={style.color}
          data-cursor-diameter={String(dotDiameterPx)}
          style={{
            left: `${activePointerStagePos.x}px`,
            top: `${activePointerStagePos.y}px`,
            width: `${dotDiameterPx}px`,
            height: `${dotDiameterPx}px`,
            transform: "translate(-50%, -50%)",
            backgroundColor: style.color,
            boxShadow: "0 0 0 1px rgba(255, 255, 255, 0.88), 0 0 0 2px rgba(15, 23, 42, 0.45)",
          }}
        />
      ) : null}
      {textInput !== null ? (
        <textarea
          ref={textareaRef}
          aria-label="输入标注文字"
          className="absolute z-20 resize-none overflow-hidden rounded-[3px] px-1 py-0.5 outline-none placeholder:opacity-55"
          data-annotation-ui="true"
          placeholder="输入文字 (Enter)"
          rows={Math.max(1, textLines.length)}
          style={{
            left: `${textInput.leftPct}%`,
            top: `${textInput.topPct}%`,
            transform: "translate(-5.5px, -3.5px)",
            minWidth: `${Math.max(72, Math.round(style.fontSize * 4))}px`,
            width: `${Math.max(80, Math.min(360, Math.round(longestTextLineCh * style.fontSize + 24)))}px`,
            maxWidth: "calc(100% - 8px)",
            border: `1.5px solid ${style.color}`,
            backgroundColor: style.textBackground ? "rgba(15, 23, 42, 0.78)" : "transparent",
            color: style.color,
            caretColor: style.color,
            fontFamily: '"Microsoft YaHei", "Segoe UI", system-ui, sans-serif',
            fontSize: `${style.fontSize}px`,
            fontWeight: style.textBold ? 700 : 500,
            lineHeight: 1.35,
            textShadow: style.textBackground ? "none" : "0 1px 3px rgba(0, 0, 0, 0.45)",
          }}
          value={textInput.value}
          onBlur={commitTextDraft}
          onChange={(event) => setTextInput((current) => current ? { ...current, value: event.target.value } : null)}
          onClick={(event) => event.stopPropagation()}
          onKeyDown={handleTextKeyDown}
          onPointerDown={(event) => event.stopPropagation()}
        />
      ) : null}
    </div>
  );
}
