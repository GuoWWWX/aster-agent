import {
  ArrowUpRight,
  Check,
  Circle,
  Copy,
  Download,
  Eraser,
  Grid2x2,
  Pen,
  Redo2,
  SendHorizontal,
  Square,
  Triangle,
  Type,
  Undo2,
} from "lucide-react";
import { useCallback, useLayoutEffect, useRef, useState, type ReactElement } from "react";
import { cn, TooltipAnchor } from "@agent/ui";
import { ImageAnnotationStylePopover } from "./image-annotation-style-popover.js";
import type { ImageAnnotationShapeKind, ImageAnnotationStyle, ImageAnnotationTool } from "./image-annotation-types.js";

const SHAPE_META: Record<ImageAnnotationShapeKind, { label: string; Icon: typeof Square }> = {
  rect: { label: "矩形", Icon: Square },
  ellipse: { label: "圆形", Icon: Circle },
  triangle: { label: "三角形", Icon: Triangle },
};

const OTHER_LEFT_TOOLS: ReadonlyArray<{ id: Exclude<ImageAnnotationTool, "shape" | "mosaic" | "eraser">; label: string; tooltip: string; Icon: typeof ArrowUpRight }> = [
  { id: "arrow", label: "箭头标注", tooltip: "线条与箭头", Icon: ArrowUpRight },
  { id: "pen", label: "画笔标注", tooltip: "画笔标注", Icon: Pen },
  { id: "text", label: "文字标注", tooltip: "文字标注", Icon: Type },
];

const EFFECT_TOOLS: ReadonlyArray<{ id: ImageAnnotationTool; label: string; Icon: typeof Grid2x2 }> = [
  { id: "mosaic", label: "马赛克", Icon: Grid2x2 },
  { id: "eraser", label: "橡皮擦", Icon: Eraser },
];

/** Bottom image annotation bar shared across side-panel and fullscreen image previews. */
export function ImageAnnotationToolbar({
  activeTool,
  canRedo,
  canUndo,
  exporting = false,
  hasAnnotations,
  hasUnsavedChanges,
  overlay,
  style,
  onChangeStyle,
  onClearAll,
  onCopyImage,
  onDownloadImage,
  onRedo,
  onSaveAnnotations,
  onSelectTool,
  onSendToComposer,
  onUndo,
}: {
  activeTool: ImageAnnotationTool | null;
  canRedo: boolean;
  canUndo: boolean;
  exporting?: boolean;
  hasAnnotations: boolean;
  hasUnsavedChanges: boolean;
  overlay: boolean;
  style: ImageAnnotationStyle;
  onChangeStyle: (patch: Partial<ImageAnnotationStyle>) => void;
  onClearAll: () => void;
  onCopyImage: () => void;
  onDownloadImage: () => void;
  onRedo: () => void;
  onSaveAnnotations: () => void;
  onSelectTool: (tool: ImageAnnotationTool | null) => void;
  onSendToComposer: () => void;
  onUndo: () => void;
}): ReactElement {
  const hostRef = useRef<HTMLDivElement>(null);
  const buttonRefs = useRef<Partial<Record<ImageAnnotationTool, HTMLButtonElement | null>>>({});
  const [anchorMetrics, setAnchorMetrics] = useState<{ centerX: number | null; containerWidth: number }>({
    centerX: null,
    containerWidth: 0,
  });

  const measureAnchor = useCallback((): void => {
    const host = hostRef.current;
    const btn = activeTool === null ? null : (buttonRefs.current[activeTool] ?? null);
    if (!host || !btn) {
      setAnchorMetrics({ centerX: null, containerWidth: host?.offsetWidth ?? 0 });
      return;
    }
    const hostRect = host.getBoundingClientRect();
    const btnRect = btn.getBoundingClientRect();
    if (hostRect.width <= 0 || btnRect.width <= 0) {
      setAnchorMetrics({ centerX: null, containerWidth: 0 });
      return;
    }
    setAnchorMetrics({
      centerX: btnRect.left - hostRect.left + btnRect.width / 2,
      containerWidth: hostRect.width,
    });
  }, [activeTool]);

  useLayoutEffect(() => {
    measureAnchor();
    const node = hostRef.current;
    if (!node || typeof ResizeObserver === "undefined") return;
    const observer = new ResizeObserver(measureAnchor);
    observer.observe(node);
    return () => observer.disconnect();
  }, [measureAnchor]);

  const toolButtonClass = (selected: boolean) => cn(
    "inline-flex size-7 items-center justify-center rounded-full transition-colors disabled:opacity-35 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--app-focus-ring)]",
    selected
      ? overlay
        ? "bg-white/22 text-white shadow-sm"
        : "bg-[var(--app-accent-soft)] text-[var(--app-accent)] shadow-sm"
      : overlay
        ? "text-zinc-200 hover:bg-white/12 hover:text-white"
        : "text-[var(--app-muted-foreground)] hover:bg-[var(--app-hover)] hover:text-[var(--app-foreground)]",
  );

  const dividerClass = overlay ? "mx-0.5 h-4 w-px shrink-0 bg-white/15" : "mx-0.5 h-4 w-px shrink-0 bg-[var(--app-border)]";

  const activeShapeMeta = SHAPE_META[style.shapeKind];
  const ShapeIcon = activeShapeMeta.Icon;

  return (
    <div ref={hostRef} className="pointer-events-none relative flex w-full justify-center">
      {activeTool !== null ? (
        <ImageAnnotationStylePopover
          activeTool={activeTool}
          anchorCenterX={anchorMetrics.centerX}
          containerWidth={anchorMetrics.containerWidth}
          hasAnnotations={hasAnnotations}
          overlay={overlay}
          style={style}
          onChangeStyle={onChangeStyle}
          onClearAll={onClearAll}
        />
      ) : null}
      <div
        data-annotation-toolbar="true"
        data-annotation-ui="true"
        role="toolbar"
        aria-label="图片标注工具栏"
        className={cn(
          "pointer-events-auto relative inline-flex max-w-full flex-wrap items-center justify-center gap-0.5 rounded-full border px-2 py-1 shadow-xl",
          overlay
            ? "border-white/15 bg-black/75 text-zinc-100 backdrop-blur-md"
            : "border-[var(--app-border)] bg-[var(--app-panel)]/95 text-[var(--app-foreground)] backdrop-blur-md",
        )}
        onClick={(event) => event.stopPropagation()}
        onPointerDown={(event) => event.stopPropagation()}
      >

      <div className="flex items-center gap-0.5" role="group" aria-label="图形与文字工具">
        <TooltipAnchor content={`图形标注（${activeShapeMeta.label}）`} delay={250} side="top">
          <button
            ref={(el) => { buttonRefs.current.shape = el; }}
            aria-label="图形标注"
            aria-pressed={activeTool === "shape"}
            className={toolButtonClass(activeTool === "shape")}
            data-annotation-tool-btn="shape"
            data-shape-kind={style.shapeKind}
            type="button"
            onClick={() => onSelectTool(activeTool === "shape" ? null : "shape")}
          >
            <ShapeIcon aria-hidden="true" size={16} />
          </button>
        </TooltipAnchor>
        {OTHER_LEFT_TOOLS.map(({ id, label, tooltip, Icon }) => {
          const selected = activeTool === id;
          return (
            <TooltipAnchor key={id} content={tooltip} delay={250} side="top">
              <button
                ref={(el) => { buttonRefs.current[id] = el; }}
                aria-label={label}
                aria-pressed={selected}
                className={toolButtonClass(selected)}
                data-annotation-tool-btn={id}
                type="button"
                onClick={() => onSelectTool(selected ? null : id)}
              >
                <Icon aria-hidden="true" size={16} />
              </button>
            </TooltipAnchor>
          );
        })}
      </div>

      <span className={dividerClass} aria-hidden="true" />

      <div className="flex items-center gap-0.5" role="group" aria-label="马赛克与橡皮擦">
        {EFFECT_TOOLS.map(({ id, label, Icon }) => {
          const selected = activeTool === id;
          return (
            <TooltipAnchor key={id} content={label} delay={250} side="top">
              <button
                ref={(el) => { buttonRefs.current[id] = el; }}
                aria-label={label}
                aria-pressed={selected}
                className={toolButtonClass(selected)}
                data-annotation-tool-btn={id}
                type="button"
                onClick={() => onSelectTool(selected ? null : id)}
              >
                <Icon aria-hidden="true" size={16} />
              </button>
            </TooltipAnchor>
          );
        })}
      </div>

      <span className={dividerClass} aria-hidden="true" />

      <div className="flex items-center gap-0.5" role="group" aria-label="撤销与导出">
        <TooltipAnchor content="撤销 (Ctrl+Z)" delay={250} disabled={!canUndo} side="top">
          <button aria-label="撤销标注" className={toolButtonClass(false)} disabled={!canUndo} type="button" onClick={onUndo}>
            <Undo2 aria-hidden="true" size={16} />
          </button>
        </TooltipAnchor>
        <TooltipAnchor content="恢复 (Ctrl+Y)" delay={250} disabled={!canRedo} side="top">
          <button aria-label="恢复标注" className={toolButtonClass(false)} disabled={!canRedo} type="button" onClick={onRedo}>
            <Redo2 aria-hidden="true" size={16} />
          </button>
        </TooltipAnchor>
        <TooltipAnchor content="复制标注后图片" delay={250} disabled={exporting} side="top">
          <button aria-label="复制图片" className={toolButtonClass(false)} disabled={exporting} type="button" onClick={onCopyImage}>
            <Copy aria-hidden="true" size={16} />
          </button>
        </TooltipAnchor>
        <TooltipAnchor content="下载图片" delay={250} disabled={exporting} side="top">
          <button aria-label="保存图片" className={toolButtonClass(false)} disabled={exporting} type="button" onClick={onDownloadImage}>
            <Download aria-hidden="true" size={16} />
          </button>
        </TooltipAnchor>
        <span className={dividerClass} aria-hidden="true" />
        <div className="flex items-center gap-1" role="group" aria-label="保存与发送">
          <TooltipAnchor content={hasUnsavedChanges ? "保存标注" : "暂无未保存改动"} delay={250} side="top">
            <button
              aria-label="保存标注"
              className={cn(
                "inline-flex size-7 items-center justify-center rounded-full transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--app-focus-ring)]",
                hasUnsavedChanges
                  ? "bg-emerald-500 text-white shadow-sm hover:bg-emerald-400 disabled:opacity-50"
                  : overlay
                    ? "cursor-default bg-zinc-600/55 text-zinc-400"
                    : "cursor-default bg-zinc-200 text-zinc-400 dark:bg-zinc-700/70 dark:text-zinc-500",
              )}
              data-annotation-dirty={hasUnsavedChanges ? "true" : "false"}
              data-annotation-save="true"
              disabled={!hasUnsavedChanges || exporting}
              type="button"
              onClick={onSaveAnnotations}
            >
              <Check aria-hidden="true" size={16} />
            </button>
          </TooltipAnchor>
          <TooltipAnchor content="发送到对话框" delay={250} disabled={exporting} side="top">
            <button
              aria-label="发送到对话框"
              className="inline-flex size-7 items-center justify-center rounded-full bg-blue-500 text-white shadow-sm transition-colors hover:bg-blue-400 disabled:opacity-45 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--app-focus-ring)]"
              data-annotation-send="true"
              disabled={exporting}
              type="button"
              onClick={onSendToComposer}
            >
              <SendHorizontal aria-hidden="true" size={16} />
            </button>
          </TooltipAnchor>
        </div>
      </div>
      </div>
    </div>
  );
}
