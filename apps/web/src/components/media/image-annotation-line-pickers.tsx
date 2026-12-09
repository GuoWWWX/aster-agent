import type { ReactElement } from "react";
import { cn } from "@agent/ui";
import { StyleSubControl } from "./image-annotation-style-controls.js";
import type { ImageAnnotationArrowStyle, ImageAnnotationLineDash } from "./image-annotation-types.js";

const LINE_DASH_OPTIONS: ReadonlyArray<{ id: ImageAnnotationLineDash; label: string; dashArray?: string }> = [
  { id: "solid", label: "实线" },
  { id: "dashed", label: "虚线", dashArray: "10 5" },
  { id: "dotted", label: "点线", dashArray: "2.5 4.5" },
  { id: "dash-dot", label: "点划线", dashArray: "10 4 2.5 4" },
  { id: "dash-dot-dot", label: "双点划线", dashArray: "10 3.5 2.5 3.5 2.5 3.5" },
];

const ARROW_STYLE_OPTIONS: ReadonlyArray<{ id: ImageAnnotationArrowStyle; label: string }> = [
  { id: "open", label: "折线单箭头" },
  { id: "double-open", label: "折线双箭头" },
  { id: "barbed", label: "实心单箭头" },
  { id: "double-barbed", label: "实心双箭头" },
  { id: "tapered-hollow", label: "渐变空心箭头" },
  { id: "tapered", label: "渐变实心箭头" },
  { id: "bar-both", label: "双端标尺线" },
  { id: "bar-arrow", label: "起点标尺箭头" },
  { id: "bar-double", label: "双向标尺箭头" },
  { id: "plain", label: "无箭头直线" },
];

type SubControlHandlers = {
  align?: "start" | "center" | "end";
  overlay: boolean;
  onOpenHover: (id: string) => void;
  onPin: (id: string) => void;
  onScheduleClose: (id: string) => void;
  onTogglePin: (id: string) => void;
};

function renderArrowGlyph(style: ImageAnnotationArrowStyle, className: string): ReactElement {
  return (
    <svg aria-hidden="true" className={className} fill="none" viewBox="0 0 96 18">
      {style === "open" ? (
        <>
          <line x1="8" x2="86" y1="9" y2="9" stroke="currentColor" strokeLinecap="round" strokeWidth="1.8" />
          <polyline points="77,4 87,9 77,14" stroke="currentColor" strokeLinecap="round" strokeLinejoin="round" strokeWidth="1.8" />
        </>
      ) : style === "double-open" ? (
        <>
          <line x1="10" x2="86" y1="9" y2="9" stroke="currentColor" strokeLinecap="round" strokeWidth="1.8" />
          <polyline points="19,4 9,9 19,14" stroke="currentColor" strokeLinecap="round" strokeLinejoin="round" strokeWidth="1.8" />
          <polyline points="77,4 87,9 77,14" stroke="currentColor" strokeLinecap="round" strokeLinejoin="round" strokeWidth="1.8" />
        </>
      ) : style === "barbed" ? (
        <>
          <line x1="8" x2="79" y1="9" y2="9" stroke="currentColor" strokeLinecap="round" strokeWidth="1.8" />
          <polygon fill="currentColor" points="88,9 75,3.5 79,9 75,14.5" />
        </>
      ) : style === "double-barbed" ? (
        <>
          <line x1="17" x2="79" y1="9" y2="9" stroke="currentColor" strokeLinecap="round" strokeWidth="1.8" />
          <polygon fill="currentColor" points="8,9 21,3.5 17,9 21,14.5" />
          <polygon fill="currentColor" points="88,9 75,3.5 79,9 75,14.5" />
        </>
      ) : style === "tapered-hollow" ? (
        <>
          <polygon fill="currentColor" points="8,9 77,7.5 77,10.5" />
          <polygon fill="none" points="88,9 74,3.5 78,9 74,14.5" stroke="currentColor" strokeLinejoin="round" strokeWidth="1.5" />
        </>
      ) : style === "tapered" ? (
        <polygon fill="currentColor" points="88,9 74,3.5 78,7.4 8,9 78,10.6 74,14.5" />
      ) : style === "bar-both" ? (
        <>
          <line x1="10" x2="10" y1="3.5" y2="14.5" stroke="currentColor" strokeLinecap="round" strokeWidth="1.8" />
          <line x1="10" x2="86" y1="9" y2="9" stroke="currentColor" strokeLinecap="round" strokeWidth="1.8" />
          <line x1="86" x2="86" y1="3.5" y2="14.5" stroke="currentColor" strokeLinecap="round" strokeWidth="1.8" />
        </>
      ) : style === "bar-arrow" ? (
        <>
          <line x1="10" x2="10" y1="3.5" y2="14.5" stroke="currentColor" strokeLinecap="round" strokeWidth="1.8" />
          <line x1="10" x2="79" y1="9" y2="9" stroke="currentColor" strokeLinecap="round" strokeWidth="1.8" />
          <polygon fill="currentColor" points="88,9 75,3.5 79,9 75,14.5" />
        </>
      ) : style === "bar-double" ? (
        <>
          <line x1="9" x2="9" y1="3.5" y2="14.5" stroke="currentColor" strokeLinecap="round" strokeWidth="1.8" />
          <polygon fill="currentColor" points="11,9 23,4 19,9 23,14" />
          <line x1="19" x2="77" y1="9" y2="9" stroke="currentColor" strokeLinecap="round" strokeWidth="1.8" />
          <polygon fill="currentColor" points="85,9 73,4 77,9 73,14" />
          <line x1="87" x2="87" y1="3.5" y2="14.5" stroke="currentColor" strokeLinecap="round" strokeWidth="1.8" />
        </>
      ) : (
        <line x1="8" x2="88" y1="9" y2="9" stroke="currentColor" strokeLinecap="round" strokeWidth="1.8" />
      )}
    </svg>
  );
}

/** Visual vertical line-dash selector matching the compact annotation bar. */
export function StyleLineDashSubControl({
  align = "center",
  isOpen,
  lineDash,
  overlay,
  onOpenHover,
  onPin,
  onScheduleClose,
  onSelectLineDash,
  onTogglePin,
}: SubControlHandlers & {
  isOpen: boolean;
  lineDash: ImageAnnotationLineDash;
  onSelectLineDash: (lineDash: ImageAnnotationLineDash) => void;
}): ReactElement {
  const activeOption = LINE_DASH_OPTIONS.find((item) => item.id === lineDash) ?? LINE_DASH_OPTIONS[0]!;
  return (
    <StyleSubControl
      align={align}
      ariaLabel="选择线条样式"
      id="line-dash"
      isOpen={isOpen}
      overlay={overlay}
      triggerContent={
        <svg aria-hidden="true" className="h-4 w-10" data-line-dash={lineDash} viewBox="0 0 40 16">
          <line
            x1="2"
            x2="38"
            y1="8"
            y2="8"
            stroke="currentColor"
            strokeDasharray={activeOption.dashArray}
            strokeLinecap={activeOption.dashArray ? "butt" : "round"}
            strokeWidth="2.2"
          />
        </svg>
      }
      onOpenHover={onOpenHover}
      onPin={onPin}
      onScheduleClose={onScheduleClose}
      onTogglePin={onTogglePin}
    >
      <div aria-label="线条样式" className="flex flex-col gap-0.5" role="group">
        {LINE_DASH_OPTIONS.map((item) => {
          const active = item.id === lineDash;
          return (
            <button
              key={item.id}
              aria-label={item.label}
              aria-pressed={active}
              className={cn(
                "flex h-7 w-32 items-center justify-center rounded-md px-2.5 transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--app-focus-ring)]",
                active
                  ? "bg-[var(--app-accent)] text-white"
                  : overlay
                    ? "text-zinc-200 hover:bg-white/12 hover:text-white"
                    : "text-[var(--app-foreground)] hover:bg-[var(--app-hover)]",
              )}
              data-line-dash-option={item.id}
              title={item.label}
              type="button"
              onClick={() => onSelectLineDash(item.id)}
            >
              <svg aria-hidden="true" className="h-3.5 w-24" viewBox="0 0 96 14">
                <line
                  x1="4"
                  x2="92"
                  y1="7"
                  y2="7"
                  stroke="currentColor"
                  strokeDasharray={item.dashArray}
                  strokeLinecap={item.dashArray ? "butt" : "round"}
                  strokeWidth="2"
                />
              </svg>
            </button>
          );
        })}
      </div>
    </StyleSubControl>
  );
}

/** Visual vertical line-and-arrow endpoint selector matching the compact annotation bar. */
export function StyleArrowSubControl({
  align = "start",
  arrowStyle,
  isOpen,
  overlay,
  onOpenHover,
  onPin,
  onScheduleClose,
  onSelectArrowStyle,
  onTogglePin,
}: SubControlHandlers & {
  arrowStyle: ImageAnnotationArrowStyle;
  isOpen: boolean;
  onSelectArrowStyle: (arrowStyle: ImageAnnotationArrowStyle) => void;
}): ReactElement {
  return (
    <StyleSubControl
      align={align}
      ariaLabel="选择箭头样式"
      id="arrow-style"
      isOpen={isOpen}
      overlay={overlay}
      triggerContent={
        <span className="inline-flex items-center" data-arrow-style={arrowStyle}>
          {renderArrowGlyph(arrowStyle, "h-4 w-11")}
        </span>
      }
      onOpenHover={onOpenHover}
      onPin={onPin}
      onScheduleClose={onScheduleClose}
      onTogglePin={onTogglePin}
    >
      <div aria-label="箭头样式" className="flex flex-col gap-0.5" role="group">
        {ARROW_STYLE_OPTIONS.map((item) => {
          const active = item.id === arrowStyle;
          return (
            <button
              key={item.id}
              aria-label={item.label}
              aria-pressed={active}
              className={cn(
                "flex h-7 w-32 items-center justify-center rounded-md px-2.5 transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--app-focus-ring)]",
                active
                  ? "bg-[var(--app-accent)] text-white"
                  : overlay
                    ? "text-zinc-200 hover:bg-white/12 hover:text-white"
                    : "text-[var(--app-foreground)] hover:bg-[var(--app-hover)]",
              )}
              data-arrow-style-option={item.id}
              title={item.label}
              type="button"
              onClick={() => onSelectArrowStyle(item.id)}
            >
              {renderArrowGlyph(item.id, "h-4 w-24")}
            </button>
          );
        })}
      </div>
    </StyleSubControl>
  );
}
