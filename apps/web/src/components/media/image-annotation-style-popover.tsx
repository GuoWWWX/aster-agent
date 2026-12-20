import { Circle, Square, Trash2, Triangle } from "lucide-react";
import { useEffect, useLayoutEffect, useRef, useState, type ReactElement } from "react";
import { cn } from "@agent/ui";
import { StyleColorSubControl } from "./image-annotation-color-picker.js";
import { StyleArrowSubControl, StyleLineDashSubControl } from "./image-annotation-line-pickers.js";
import {
  StyleChoiceSubControl,
  StyleSliderSubControl,
} from "./image-annotation-style-controls.js";
import {
  IMAGE_ANNOTATION_ERASER_SIZE_RANGE,
  IMAGE_ANNOTATION_FONT_SIZE_RANGE,
  IMAGE_ANNOTATION_MOSAIC_BLOCK_RANGE,
  IMAGE_ANNOTATION_MOSAIC_BRUSH_RANGE,
  IMAGE_ANNOTATION_PEN_STROKE_RANGE,
  IMAGE_ANNOTATION_STROKE_RANGE,
  saveLastAnnotationShapeKind,
  type ImageAnnotationShapeKind,
  type ImageAnnotationStyle,
  type ImageAnnotationTool,
} from "./image-annotation-types.js";

const SHAPE_OPTIONS: ReadonlyArray<{ id: ImageAnnotationShapeKind; label: string; Icon: typeof Square }> = [
  { id: "rect", label: "矩形", Icon: Square },
  { id: "ellipse", label: "圆形", Icon: Circle },
  { id: "triangle", label: "三角形", Icon: Triangle },
];

/** Contextual floating style bar whose compact controls open upward sub-popovers on hover or click. */
export function ImageAnnotationStylePopover({
  activeTool,
  anchorCenterX,
  containerWidth,
  hasAnnotations,
  overlay,
  style,
  onChangeStyle,
  onClearAll,
}: {
  activeTool: ImageAnnotationTool;
  anchorCenterX: number | null;
  containerWidth: number;
  hasAnnotations: boolean;
  overlay: boolean;
  style: ImageAnnotationStyle;
  onChangeStyle: (patch: Partial<ImageAnnotationStyle>) => void;
  onClearAll: () => void;
}): ReactElement {
  const popoverRef = useRef<HTMLDivElement>(null);
  const closeTimerRef = useRef<number | null>(null);
  const isSubMenuOpenRef = useRef(false);
  const [leftPx, setLeftPx] = useState<number | null>(null);
  const [subMenu, setSubMenu] = useState<{ tool: ImageAnnotationTool; id: string; pinned: boolean } | null>(null);
  const openSubId = subMenu?.tool === activeTool ? subMenu.id : null;

  useEffect(() => {
    isSubMenuOpenRef.current = openSubId !== null;
  }, [openSubId]);

  const clearCloseTimer = (): void => {
    if (closeTimerRef.current !== null) {
      window.clearTimeout(closeTimerRef.current);
      closeTimerRef.current = null;
    }
  };
  useEffect(() => clearCloseTimer, []);

  useLayoutEffect(() => {
    const node = popoverRef.current;
    if (!node || anchorCenterX === null || containerWidth <= 0) {
      setLeftPx(null);
      return;
    }
    const update = () => {
      const width = node.offsetWidth;
      if (width <= 0) {
        setLeftPx(Math.max(0, anchorCenterX));
        return;
      }
      setLeftPx(Math.round(Math.max(0, Math.min(Math.max(0, containerWidth - width), anchorCenterX - width / 2))));
    };
    update();
    if (typeof ResizeObserver === "undefined") return;
    const observer = new ResizeObserver(() => {
      if (isSubMenuOpenRef.current) return;
      update();
    });
    observer.observe(node);
    return () => observer.disconnect();
  }, [activeTool, anchorCenterX, containerWidth, style.shapeKind, style.lineDash, style.shapeFill, style.arrowStyle]);

  const handleOpenHover = (id: string): void => {
    clearCloseTimer();
    setSubMenu((current) => (current?.tool === activeTool && current.id === id && current.pinned ? current : { tool: activeTool, id, pinned: false }));
  };
  const handleScheduleClose = (id: string): void => {
    clearCloseTimer();
    closeTimerRef.current = window.setTimeout(() => {
      closeTimerRef.current = null;
      setSubMenu((current) => (current?.tool === activeTool && current.id === id && !current.pinned ? null : current));
    }, 150);
  };
  const handleTogglePin = (id: string): void => {
    clearCloseTimer();
    setSubMenu((current) => (current?.tool === activeTool && current.id === id && current.pinned ? null : { tool: activeTool, id, pinned: true }));
  };
  const handlePin = (id: string): void => {
    clearCloseTimer();
    setSubMenu({ tool: activeTool, id, pinned: true });
  };
  const closeSubMenu = (): void => {
    clearCloseTimer();
    setSubMenu(null);
  };

  const dividerClass = overlay ? "h-4 w-px shrink-0 bg-white/15" : "h-4 w-px shrink-0 bg-[var(--app-border)]";
  const currentShapeOption = SHAPE_OPTIONS.find((item) => item.id === style.shapeKind) ?? SHAPE_OPTIONS[0]!;
  const CurrentShapeIcon = currentShapeOption.Icon;
  const textStyleSummary = style.textBold && style.textBackground ? "粗体·底色" : style.textBold ? "加粗" : style.textBackground ? "底色" : "常规";
  const subProps = { overlay, onOpenHover: handleOpenHover, onPin: handlePin, onScheduleClose: handleScheduleClose, onTogglePin: handleTogglePin };

  return (
    <div
      ref={popoverRef}
      data-annotation-style-popover="true"
      data-annotation-tool={activeTool}
      data-annotation-ui="true"
      role="group"
      aria-label="标注样式选项"
      className={cn(
        "pointer-events-auto absolute bottom-full z-30 mb-2 flex w-max max-w-full items-center gap-1 rounded-xl border px-2 py-1 shadow-xl",
        overlay ? "border-white/15 bg-black/85 text-zinc-100 backdrop-blur-md" : "border-[var(--app-border)] bg-[var(--app-panel)] text-[var(--app-foreground)]",
        leftPx === null && "left-1/2 -translate-x-1/2",
      )}
      style={leftPx === null ? undefined : { left: `${leftPx}px` }}
      onClick={(event) => event.stopPropagation()}
      onMouseDown={(event) => {
        if ((event.target as HTMLElement | null)?.tagName !== "INPUT") event.preventDefault();
      }}
      onPointerDown={(event) => event.stopPropagation()}
    >
      {activeTool === "shape" ? (
        <>
          <StyleChoiceSubControl
            {...subProps}
            align="start"
            ariaLabel="选择图形"
            groupLabel="图形类型"
            id="shape-kind"
            isOpen={openSubId === "shape-kind"}
            options={SHAPE_OPTIONS.map(({ id, label, Icon }) => ({
              id,
              label,
              active: style.shapeKind === id,
              icon: <Icon aria-hidden="true" size={13} />,
              onSelect: () => {
                saveLastAnnotationShapeKind(id);
                onChangeStyle({ shapeKind: id });
                closeSubMenu();
              },
            }))}
            triggerContent={<><CurrentShapeIcon aria-hidden="true" size={13} /><span>{currentShapeOption.label}</span></>}
          />
          <span className={dividerClass} aria-hidden="true" />
          <StyleLineDashSubControl
            {...subProps}
            align="center"
            isOpen={openSubId === "line-dash"}
            lineDash={style.lineDash}
            onSelectLineDash={(lineDash) => {
              onChangeStyle({ lineDash });
              closeSubMenu();
            }}
          />
          <span className={dividerClass} aria-hidden="true" />
          <button
            aria-label="图形填充"
            aria-pressed={style.shapeFill}
            className={cn(
              "inline-flex h-6 items-center rounded-md px-1.5 text-xs font-medium whitespace-nowrap transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--app-focus-ring)]",
              style.shapeFill
                ? overlay
                  ? "bg-white/20 text-white"
                  : "bg-[var(--app-accent-soft)] text-[var(--app-accent)]"
                : overlay
                  ? "text-zinc-300 hover:bg-white/12 hover:text-white"
                  : "text-[var(--app-muted-foreground)] hover:bg-[var(--app-hover)] hover:text-[var(--app-foreground)]",
            )}
            data-style-control="shape-fill"
            type="button"
            onClick={() => onChangeStyle({ shapeFill: !style.shapeFill })}
          >
            填充
          </button>
          <span className={dividerClass} aria-hidden="true" />
          <StyleSliderSubControl
            {...subProps}
            align="center"
            ariaLabel="调整线条粗细"
            id="stroke-width"
            isOpen={openSubId === "stroke-width"}
            max={IMAGE_ANNOTATION_STROKE_RANGE.max}
            min={IMAGE_ANNOTATION_STROKE_RANGE.min}
            sliderLabel="线条粗细"
            step={IMAGE_ANNOTATION_STROKE_RANGE.step}
            value={style.strokeWidth}
            onChange={(strokeWidth) => onChangeStyle({ strokeWidth })}
          />
          <span className={dividerClass} aria-hidden="true" />
          <StyleColorSubControl {...subProps} ariaLabel="选择标注颜色" color={style.color} isOpen={openSubId === "color"} onClose={closeSubMenu} onSelectColor={(color) => onChangeStyle({ color })} />
        </>
      ) : null}

      {activeTool === "arrow" ? (
        <>
          <StyleArrowSubControl
            {...subProps}
            align="start"
            arrowStyle={style.arrowStyle}
            isOpen={openSubId === "arrow-style"}
            onSelectArrowStyle={(arrowStyle) => {
              onChangeStyle({ arrowStyle });
              closeSubMenu();
            }}
          />
          <span className={dividerClass} aria-hidden="true" />
          <StyleLineDashSubControl
            {...subProps}
            align="center"
            isOpen={openSubId === "line-dash"}
            lineDash={style.lineDash}
            onSelectLineDash={(lineDash) => {
              onChangeStyle({ lineDash });
              closeSubMenu();
            }}
          />
          <span className={dividerClass} aria-hidden="true" />
          <StyleSliderSubControl
            {...subProps}
            align="center"
            ariaLabel="调整线条粗细"
            id="stroke-width"
            isOpen={openSubId === "stroke-width"}
            max={IMAGE_ANNOTATION_STROKE_RANGE.max}
            min={IMAGE_ANNOTATION_STROKE_RANGE.min}
            sliderLabel="线条粗细"
            step={IMAGE_ANNOTATION_STROKE_RANGE.step}
            value={style.strokeWidth}
            onChange={(strokeWidth) => onChangeStyle({ strokeWidth })}
          />
          <span className={dividerClass} aria-hidden="true" />
          <StyleColorSubControl {...subProps} ariaLabel="选择标注颜色" color={style.color} isOpen={openSubId === "color"} onClose={closeSubMenu} onSelectColor={(color) => onChangeStyle({ color })} />
        </>
      ) : null}

      {activeTool === "pen" ? (
        <>
          <StyleLineDashSubControl
            {...subProps}
            align="start"
            isOpen={openSubId === "line-dash"}
            lineDash={style.lineDash}
            onSelectLineDash={(lineDash) => {
              onChangeStyle({ lineDash });
              closeSubMenu();
            }}
          />
          <span className={dividerClass} aria-hidden="true" />
          <StyleSliderSubControl
            {...subProps}
            align="center"
            ariaLabel="调整画笔粗细"
            id="stroke-width"
            isOpen={openSubId === "stroke-width"}
            max={IMAGE_ANNOTATION_PEN_STROKE_RANGE.max}
            min={IMAGE_ANNOTATION_PEN_STROKE_RANGE.min}
            sliderLabel="画笔粗细"
            step={IMAGE_ANNOTATION_PEN_STROKE_RANGE.step}
            value={style.strokeWidth}
            onChange={(strokeWidth) => onChangeStyle({ strokeWidth })}
          />
          <span className={dividerClass} aria-hidden="true" />
          <StyleColorSubControl {...subProps} ariaLabel="选择标注颜色" color={style.color} isOpen={openSubId === "color"} onClose={closeSubMenu} onSelectColor={(color) => onChangeStyle({ color })} />
        </>
      ) : null}

      {activeTool === "text" ? (
        <>
          <StyleSliderSubControl
            {...subProps}
            align="start"
            ariaLabel="调整文字大小"
            id="font-size"
            isOpen={openSubId === "font-size"}
            max={IMAGE_ANNOTATION_FONT_SIZE_RANGE.max}
            min={IMAGE_ANNOTATION_FONT_SIZE_RANGE.min}
            prefixLabel="字"
            sliderLabel="文字大小"
            step={IMAGE_ANNOTATION_FONT_SIZE_RANGE.step}
            value={style.fontSize}
            onChange={(fontSize) => onChangeStyle({ fontSize })}
          />
          <span className={dividerClass} aria-hidden="true" />
          <StyleChoiceSubControl
            {...subProps}
            align="center"
            ariaLabel="选择文字样式"
            groupLabel="文字样式"
            id="text-style"
            isOpen={openSubId === "text-style"}
            options={[
              { id: "bold", label: "加粗", active: style.textBold, onSelect: () => onChangeStyle({ textBold: !style.textBold }) },
              { id: "bg", label: "底色", active: style.textBackground, onSelect: () => onChangeStyle({ textBackground: !style.textBackground }) },
            ]}
            triggerContent={<span>{textStyleSummary}</span>}
          />
          <span className={dividerClass} aria-hidden="true" />
          <StyleColorSubControl {...subProps} ariaLabel="选择标注颜色" color={style.color} isOpen={openSubId === "color"} onClose={closeSubMenu} onSelectColor={(color) => onChangeStyle({ color })} />
        </>
      ) : null}

      {activeTool === "mosaic" ? (
        <>
          <StyleChoiceSubControl
            {...subProps}
            align="start"
            ariaLabel="选择马赛克样式"
            groupLabel="马赛克样式"
            id="mosaic-style"
            isOpen={openSubId === "mosaic-style"}
            options={[
              { id: "pixel", label: "像素", active: style.mosaicStyle === "pixel", onSelect: () => { onChangeStyle({ mosaicStyle: "pixel" }); closeSubMenu(); } },
              { id: "blur", label: "模糊", active: style.mosaicStyle === "blur", onSelect: () => { onChangeStyle({ mosaicStyle: "blur" }); closeSubMenu(); } },
            ]}
            triggerContent={<span>{style.mosaicStyle === "pixel" ? "像素" : "模糊"}</span>}
          />
          <span className={dividerClass} aria-hidden="true" />
          <StyleSliderSubControl
            {...subProps}
            align="center"
            ariaLabel="调整涂抹画笔大小"
            id="mosaic-brush"
            isOpen={openSubId === "mosaic-brush"}
            max={IMAGE_ANNOTATION_MOSAIC_BRUSH_RANGE.max}
            min={IMAGE_ANNOTATION_MOSAIC_BRUSH_RANGE.min}
            prefixLabel="笔刷"
            sliderLabel="马赛克画笔大小"
            step={IMAGE_ANNOTATION_MOSAIC_BRUSH_RANGE.step}
            value={style.mosaicBrushSize}
            onChange={(mosaicBrushSize) => onChangeStyle({ mosaicBrushSize })}
          />
          <span className={dividerClass} aria-hidden="true" />
          <StyleSliderSubControl
            {...subProps}
            align="end"
            ariaLabel="调整马赛克力度"
            id="mosaic-block"
            isOpen={openSubId === "mosaic-block"}
            max={IMAGE_ANNOTATION_MOSAIC_BLOCK_RANGE.max}
            min={IMAGE_ANNOTATION_MOSAIC_BLOCK_RANGE.min}
            prefixLabel="力度"
            sliderLabel="马赛克力度"
            step={IMAGE_ANNOTATION_MOSAIC_BLOCK_RANGE.step}
            unit=""
            value={style.mosaicBlockSize}
            onChange={(mosaicBlockSize) => onChangeStyle({ mosaicBlockSize })}
          />
        </>
      ) : null}

      {activeTool === "eraser" ? (
        <>
          <StyleSliderSubControl
            {...subProps}
            align="start"
            ariaLabel="调整橡皮擦大小"
            hollowPreview
            id="eraser-size"
            isOpen={openSubId === "eraser-size"}
            max={IMAGE_ANNOTATION_ERASER_SIZE_RANGE.max}
            min={IMAGE_ANNOTATION_ERASER_SIZE_RANGE.min}
            sliderLabel="橡皮擦大小"
            step={IMAGE_ANNOTATION_ERASER_SIZE_RANGE.step}
            value={style.eraserSize}
            onChange={(eraserSize) => onChangeStyle({ eraserSize })}
          />
          <span className={dividerClass} aria-hidden="true" />
          <button
            aria-label="清空全部标注"
            className={cn(
              "inline-flex h-6 items-center gap-1 rounded px-2 text-xs font-medium whitespace-nowrap transition-colors disabled:opacity-40 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--app-focus-ring)]",
              overlay ? "text-rose-300 hover:bg-white/10" : "text-[var(--app-status-danger-fg)] hover:bg-[var(--app-hover)]",
            )}
            disabled={!hasAnnotations}
            type="button"
            onClick={onClearAll}
          >
            <Trash2 aria-hidden="true" size={13} />
            <span>清空</span>
          </button>
        </>
      ) : null}
    </div>
  );
}
