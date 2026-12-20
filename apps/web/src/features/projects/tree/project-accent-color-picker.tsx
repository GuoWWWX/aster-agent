import { Check, Pipette, RotateCcw } from "lucide-react";
import {
  useEffect,
  useRef,
  useState,
  type CSSProperties,
  type KeyboardEvent,
  type PointerEvent,
  type ReactElement,
} from "react";
import {
  deriveProjectAccentPair,
  hexToHsv,
  hsvToHex,
  normalizeProjectAccentColor,
  PROJECT_ACCENT_PRESETS,
  type HsvColor,
} from "../../../components/layout/project-accent.js";
import { ProjectAccentMark } from "../../../components/layout/project-accent-mark.js";

type EyeDropperInstance = {
  open: (options?: { signal?: AbortSignal }) => Promise<{ sRGBHex: string }>;
};

type EyeDropperConstructor = new () => EyeDropperInstance;

function getEyeDropperConstructor(): EyeDropperConstructor | null {
  if (typeof window === "undefined") {
    return null;
  }
  const candidate = (window as Window & { EyeDropper?: unknown }).EyeDropper;
  return typeof candidate === "function" ? (candidate as EyeDropperConstructor) : null;
}

function clamp(value: number, min: number, max: number): number {
  return Math.min(max, Math.max(min, value));
}

function formatHexDigits(hex: string): string {
  return hex.replace(/^#/u, "").toUpperCase();
}

function isLightHexColor(hex: string): boolean {
  const normalized = normalizeProjectAccentColor(hex);
  if (normalized === null) return false;
  const r = Number.parseInt(normalized.slice(1, 3), 16);
  const g = Number.parseInt(normalized.slice(3, 5), 16);
  const b = Number.parseInt(normalized.slice(5, 7), 16);
  return (r * 299 + g * 587 + b * 114) / 1000 > 165;
}

/** Custom HSV color board, global screen eyedropper, and 16-swatch base color palette. */
export function ProjectAccentColorPicker({
  activeAccent,
  customColor,
  onInteractionLockChange,
  onSelectColor,
}: {
  activeAccent: readonly [string, string] | null;
  customColor: string | undefined;
  onInteractionLockChange?: ((locked: boolean) => void) | undefined;
  onSelectColor: (color: string | null) => void;
}): ReactElement {
  const normalizedCustom = normalizeProjectAccentColor(customColor);
  const effectiveHex = normalizedCustom
    ?? normalizeProjectAccentColor(activeAccent?.[0])
    ?? "#6095e1";

  const [hsv, setHsv] = useState<HsvColor>(() => hexToHsv(effectiveHex));
  const [hexDraft, setHexDraft] = useState(() => formatHexDigits(effectiveHex));
  const [isHexFocused, setIsHexFocused] = useState(false);
  const [prevEffectiveHex, setPrevEffectiveHex] = useState(effectiveHex);
  const [isDraggingSv, setIsDraggingSv] = useState(false);
  const [isDraggingHue, setIsDraggingHue] = useState(false);
  const [isPicking, setIsPicking] = useState(false);

  if (prevEffectiveHex !== effectiveHex) {
    setPrevEffectiveHex(effectiveHex);
    setHsv(hexToHsv(effectiveHex));
    if (!isHexFocused) {
      setHexDraft(formatHexDigits(effectiveHex));
    }
  }

  const svDraggingRef = useRef(false);
  const hueDraggingRef = useRef(false);
  const isMountedRef = useRef(true);

  useEffect(() => {
    isMountedRef.current = true;
    return () => {
      isMountedRef.current = false;
    };
  }, []);

  const eyeDropperConstructor = getEyeDropperConstructor();
  const supportsEyeDropper = eyeDropperConstructor !== null;

  const previewPair = normalizedCustom !== null
    ? deriveProjectAccentPair(normalizedCustom)
    : (activeAccent ?? deriveProjectAccentPair(effectiveHex));

  const applyHsvColor = (nextHsv: HsvColor): void => {
    const nextHex = hsvToHex(nextHsv);
    setHsv(nextHsv);
    setHexDraft(formatHexDigits(nextHex));
    setPrevEffectiveHex(nextHex);
    onSelectColor(nextHex);
  };

  const updateSvFromPointer = (
    clientX: number,
    clientY: number,
    element: HTMLDivElement,
  ): void => {
    const rect = element.getBoundingClientRect();
    if (rect.width <= 0 || rect.height <= 0) return;
    const nextS = clamp((clientX - rect.left) / rect.width, 0, 1);
    const nextV = clamp(1 - (clientY - rect.top) / rect.height, 0, 1);
    applyHsvColor({ h: hsv.h, s: nextS, v: nextV });
  };

  const updateHueFromPointer = (clientX: number, element: HTMLDivElement): void => {
    const rect = element.getBoundingClientRect();
    if (rect.width <= 0) return;
    const ratio = clamp((clientX - rect.left) / rect.width, 0, 0.9999);
    applyHsvColor({ h: ratio * 360, s: hsv.s, v: hsv.v });
  };

  const handleSvPointerDown = (event: PointerEvent<HTMLDivElement>): void => {
    if (event.button !== 0) return;
    event.preventDefault();
    svDraggingRef.current = true;
    setIsDraggingSv(true);
    onInteractionLockChange?.(true);
    if (typeof event.currentTarget.setPointerCapture === "function") {
      event.currentTarget.setPointerCapture(event.pointerId);
    }
    updateSvFromPointer(event.clientX, event.clientY, event.currentTarget);
  };

  const handleSvPointerMove = (event: PointerEvent<HTMLDivElement>): void => {
    if (!svDraggingRef.current) return;
    updateSvFromPointer(event.clientX, event.clientY, event.currentTarget);
  };

  const handleSvPointerEnd = (): void => {
    if (!svDraggingRef.current) return;
    svDraggingRef.current = false;
    setIsDraggingSv(false);
    onInteractionLockChange?.(false);
  };

  const handleHuePointerDown = (event: PointerEvent<HTMLDivElement>): void => {
    if (event.button !== 0) return;
    event.preventDefault();
    hueDraggingRef.current = true;
    setIsDraggingHue(true);
    onInteractionLockChange?.(true);
    if (typeof event.currentTarget.setPointerCapture === "function") {
      event.currentTarget.setPointerCapture(event.pointerId);
    }
    updateHueFromPointer(event.clientX, event.currentTarget);
  };

  const handleHuePointerMove = (event: PointerEvent<HTMLDivElement>): void => {
    if (!hueDraggingRef.current) return;
    updateHueFromPointer(event.clientX, event.currentTarget);
  };

  const handleHuePointerEnd = (): void => {
    if (!hueDraggingRef.current) return;
    hueDraggingRef.current = false;
    setIsDraggingHue(false);
    onInteractionLockChange?.(false);
  };

  const handleSvKeyDown = (event: KeyboardEvent<HTMLDivElement>): void => {
    const step = event.shiftKey ? 0.1 : 0.03;
    if (event.key === "ArrowLeft") {
      event.preventDefault();
      event.stopPropagation();
      applyHsvColor({ ...hsv, s: clamp(hsv.s - step, 0, 1) });
    } else if (event.key === "ArrowRight") {
      event.preventDefault();
      event.stopPropagation();
      applyHsvColor({ ...hsv, s: clamp(hsv.s + step, 0, 1) });
    } else if (event.key === "ArrowUp") {
      event.preventDefault();
      event.stopPropagation();
      applyHsvColor({ ...hsv, v: clamp(hsv.v + step, 0, 1) });
    } else if (event.key === "ArrowDown") {
      event.preventDefault();
      event.stopPropagation();
      applyHsvColor({ ...hsv, v: clamp(hsv.v - step, 0, 1) });
    }
  };

  const handleHueKeyDown = (event: KeyboardEvent<HTMLDivElement>): void => {
    const step = event.shiftKey ? 15 : 5;
    if (event.key === "ArrowLeft" || event.key === "ArrowDown") {
      event.preventDefault();
      event.stopPropagation();
      applyHsvColor({ ...hsv, h: (hsv.h - step + 360) % 360 });
    } else if (event.key === "ArrowRight" || event.key === "ArrowUp") {
      event.preventDefault();
      event.stopPropagation();
      applyHsvColor({ ...hsv, h: (hsv.h + step) % 360 });
    }
  };

  const commitHexDraft = (raw: string): void => {
    const cleaned = raw.replace(/^#+/u, "").trim();
    const normalized = normalizeProjectAccentColor(`#${cleaned}`);
    if (normalized === null) {
      setHexDraft(formatHexDigits(effectiveHex));
      return;
    }
    setHexDraft(formatHexDigits(normalized));
    setHsv(hexToHsv(normalized));
    setPrevEffectiveHex(normalized);
    onSelectColor(normalized);
  };

  const handleHexChange = (raw: string): void => {
    const cleaned = raw.replace(/^#+/u, "").slice(0, 6).toUpperCase();
    setHexDraft(cleaned);
    if (/^[0-9A-F]{6}$/u.test(cleaned)) {
      const normalized = normalizeProjectAccentColor(`#${cleaned}`);
      if (normalized !== null) {
        setHsv(hexToHsv(normalized));
        setPrevEffectiveHex(normalized);
        onSelectColor(normalized);
      }
    }
  };

  const handlePickScreenColor = async (): Promise<void> => {
    const EyeDropperCtor = getEyeDropperConstructor();
    if (EyeDropperCtor === null || isPicking) {
      return;
    }
    setIsPicking(true);
    onInteractionLockChange?.(true);
    try {
      const result = await new EyeDropperCtor().open();
      const normalized = normalizeProjectAccentColor(result.sRGBHex);
      if (normalized !== null) {
        // Persist even if picking outside the window closed the popup.
        onSelectColor(normalized);
        if (isMountedRef.current) {
          setHsv(hexToHsv(normalized));
          setHexDraft(formatHexDigits(normalized));
          setPrevEffectiveHex(normalized);
        }
      }
    } catch {
      // Ignore user cancellation (Esc or right-click during screen sampling).
    } finally {
      onInteractionLockChange?.(false);
      if (isMountedRef.current) {
        setIsPicking(false);
      }
    }
  };

  const hueColor = `hsl(${Math.round(hsv.h)}, 100%, 50%)`;
  const boardStyle = {
    "--board-accent-start": previewPair[0],
    "--board-accent-end": previewPair[1],
  } as CSSProperties;

  return (
    <div
      className="project-color-board"
      data-project-color-board="true"
      style={boardStyle}
    >
      <div className="project-color-board__header">
        <span className="project-color-board__title">
          <ProjectAccentMark
            end={previewPair[1]}
            size={14}
            start={previewPair[0]}
          />
          <span>项目颜色</span>
        </span>
        <button
          className="project-color-board__reset"
          data-active={normalizedCustom === null ? "true" : undefined}
          disabled={normalizedCustom === null}
          type="button"
          onClick={() => onSelectColor(null)}
        >
          {normalizedCustom === null ? (
            <span>自动</span>
          ) : (
            <>
              <RotateCcw aria-hidden="true" size={11} />
              <span>恢复自动</span>
            </>
          )}
        </button>
      </div>

      <div
        aria-label="饱和度与明度"
        aria-valuemax={100}
        aria-valuemin={0}
        aria-valuenow={Math.round(hsv.s * 100)}
        className="project-color-board__sv"
        data-dragging={isDraggingSv ? "true" : undefined}
        role="slider"
        style={{ backgroundColor: hueColor }}
        tabIndex={0}
        onKeyDown={handleSvKeyDown}
        onPointerCancel={handleSvPointerEnd}
        onPointerDown={handleSvPointerDown}
        onPointerMove={handleSvPointerMove}
        onPointerUp={handleSvPointerEnd}
      >
        <span
          aria-hidden="true"
          className="project-color-board__sv-thumb"
          style={{
            backgroundColor: effectiveHex,
            left: `${hsv.s * 100}%`,
            top: `${(1 - hsv.v) * 100}%`,
          }}
        />
      </div>

      <div className="project-color-board__controls">
        <div
          aria-label="色相"
          aria-valuemax={360}
          aria-valuemin={0}
          aria-valuenow={Math.round(hsv.h)}
          className="project-color-board__hue"
          data-dragging={isDraggingHue ? "true" : undefined}
          role="slider"
          tabIndex={0}
          onKeyDown={handleHueKeyDown}
          onPointerCancel={handleHuePointerEnd}
          onPointerDown={handleHuePointerDown}
          onPointerMove={handleHuePointerMove}
          onPointerUp={handleHuePointerEnd}
        >
          <span
            aria-hidden="true"
            className="project-color-board__hue-thumb"
            style={{
              backgroundColor: hueColor,
              left: `${(hsv.h / 360) * 100}%`,
            }}
          />
        </div>

        <div className="project-color-board__hex-row">
          <span
            aria-hidden="true"
            className="project-color-board__hex-chip"
            style={{
              background: `linear-gradient(135deg, ${previewPair[0]}, ${previewPair[1]})`,
            }}
          />
          <div className="project-color-board__hex-field">
            <span aria-hidden="true" className="project-color-board__hex-prefix">#</span>
            <input
              aria-label="自定义十六进制色值"
              className="project-color-board__hex-input"
              maxLength={7}
              spellCheck={false}
              type="text"
              value={hexDraft}
              onBlur={() => {
                setIsHexFocused(false);
                onInteractionLockChange?.(false);
                commitHexDraft(hexDraft);
              }}
              onChange={(event) => handleHexChange(event.target.value)}
              onFocus={(event) => {
                setIsHexFocused(true);
                onInteractionLockChange?.(true);
                event.currentTarget.select();
              }}
              onKeyDown={(event) => {
                if (event.key === "Enter") {
                  event.preventDefault();
                  event.stopPropagation();
                  commitHexDraft(hexDraft);
                  event.currentTarget.blur();
                  return;
                }
                if (event.key !== "Escape") {
                  event.stopPropagation();
                }
              }}
            />
          </div>
          <button
            aria-label="吸取屏幕颜色"
            className="project-color-board__eyedropper"
            data-picking={isPicking ? "true" : undefined}
            disabled={!supportsEyeDropper || isPicking}
            title={
              supportsEyeDropper
                ? "吸取屏幕颜色（支持软件外取色）"
                : "当前环境不支持屏幕取色"
            }
            type="button"
            onClick={() => void handlePickScreenColor()}
          >
            <Pipette aria-hidden="true" size={14} />
          </button>
        </div>
      </div>

      <div className="project-color-board__presets-section">
        <span className="project-color-board__presets-label">基础色</span>
        <div
          aria-label="基础色"
          className="project-color-board__presets"
          role="group"
        >
          {PROJECT_ACCENT_PRESETS.map((preset) => {
            const isSelected = effectiveHex === preset.start;
            return (
              <button
                aria-label={`设为${preset.label}`}
                aria-pressed={isSelected}
                className="project-color-board__swatch"
                data-check-ink={isLightHexColor(preset.start) ? "dark" : "light"}
                data-selected={isSelected ? "true" : undefined}
                key={preset.id}
                style={{
                  background: `linear-gradient(135deg, ${preset.start}, ${preset.end})`,
                }}
                title={preset.label}
                type="button"
                onClick={() => onSelectColor(preset.start)}
              >
                {isSelected ? <Check aria-hidden="true" size={11} strokeWidth={2.75} /> : null}
              </button>
            );
          })}
        </div>
      </div>
    </div>
  );
}
