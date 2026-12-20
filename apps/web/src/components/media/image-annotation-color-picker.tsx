import { Pipette } from "lucide-react";
import { useEffect, useRef, useState, type KeyboardEvent, type PointerEvent, type ReactElement } from "react";
import { cn } from "@agent/ui";
import {
  hexToHsv,
  hsvToHex,
  normalizeProjectAccentColor,
  type HsvColor,
} from "../layout/project-accent.js";
import { StyleSubControl } from "./image-annotation-style-controls.js";
import { IMAGE_ANNOTATION_COLOR_SWATCHES } from "./image-annotation-types.js";

type EyeDropperCtor = new () => { open: () => Promise<{ sRGBHex: string }> };

function clampByte(value: number): number {
  return Math.min(255, Math.max(0, Math.round(value)));
}

function clampUnit(value: number, min = 0, max = 1): number {
  return Math.min(max, Math.max(min, value));
}

function getEyeDropper(): EyeDropperCtor | null {
  if (typeof window === "undefined") return null;
  const candidate = (window as Window & { EyeDropper?: unknown }).EyeDropper;
  return typeof candidate === "function" ? (candidate as EyeDropperCtor) : null;
}

/** Converts a CSS hex string into `{ r, g, b }` integers (0-255). */
export function hexToRgb(hex: string): { r: number; g: number; b: number } {
  const normalized = normalizeProjectAccentColor(hex) ?? "#e04e39";
  return {
    r: Number.parseInt(normalized.slice(1, 3), 16),
    g: Number.parseInt(normalized.slice(3, 5), 16),
    b: Number.parseInt(normalized.slice(5, 7), 16),
  };
}

/** Converts `{ r, g, b }` integers (0-255, clamped) into uppercase `#RRGGBB`. */
export function rgbToHex(r: number, g: number, b: number): string {
  const part = (n: number) => clampByte(Number.isFinite(n) ? n : 0).toString(16).padStart(2, "0");
  return `#${part(r)}${part(g)}${part(b)}`.toUpperCase();
}

function formatRgbStrings(hex: string): { r: string; g: string; b: string } {
  const { r, g, b } = hexToRgb(hex);
  return { r: String(r), g: String(g), b: String(b) };
}

/** Preset swatches plus expandable HSV/HEX/RGB custom color palette sub-popover. */
export function StyleColorSubControl({
  ariaLabel,
  color,
  isOpen,
  overlay,
  onClose,
  onOpenHover,
  onPin,
  onScheduleClose,
  onSelectColor,
  onTogglePin,
}: {
  ariaLabel: string;
  color: string;
  isOpen: boolean;
  overlay: boolean;
  onClose: () => void;
  onOpenHover: (id: string) => void;
  onPin: (id: string) => void;
  onScheduleClose: (id: string) => void;
  onSelectColor: (hex: string) => void;
  onTogglePin: (id: string) => void;
}): ReactElement {
  const effectiveHex = (normalizeProjectAccentColor(color) ?? "#e04e39").toUpperCase();
  const isPreset = IMAGE_ANNOTATION_COLOR_SWATCHES.some((s) => s.hex.toUpperCase() === effectiveHex);

  const [paletteOpen, setPaletteOpen] = useState(false);
  const [prevIsOpen, setPrevIsOpen] = useState(isOpen);
  const [hsv, setHsv] = useState<HsvColor>(() => hexToHsv(effectiveHex));
  const [hexDraft, setHexDraft] = useState(() => effectiveHex.slice(1));
  const [rgbDraft, setRgbDraft] = useState(() => formatRgbStrings(effectiveHex));
  const [prevHex, setPrevHex] = useState(effectiveHex);
  const [focusedField, setFocusedField] = useState<"hex" | "r" | "g" | "b" | null>(null);
  const [isPicking, setIsPicking] = useState(false);

  const svDraggingRef = useRef(false);
  const hueDraggingRef = useRef(false);
  const isMountedRef = useRef(true);

  useEffect(() => {
    isMountedRef.current = true;
    return () => { isMountedRef.current = false; };
  }, []);

  if (prevIsOpen !== isOpen) {
    setPrevIsOpen(isOpen);
    if (!isOpen) {
      setPaletteOpen(false);
      setFocusedField(null);
    }
  }

  if (prevHex !== effectiveHex) {
    setPrevHex(effectiveHex);
    setHsv(hexToHsv(effectiveHex));
    if (focusedField !== "hex") setHexDraft(effectiveHex.slice(1));
    const nextRgb = formatRgbStrings(effectiveHex);
    setRgbDraft((cur) => ({
      r: focusedField === "r" ? cur.r : nextRgb.r,
      g: focusedField === "g" ? cur.g : nextRgb.g,
      b: focusedField === "b" ? cur.b : nextRgb.b,
    }));
  }

  const commitHex = (hex: string, nextHsv?: HsvColor): void => {
    const upper = hex.toUpperCase();
    setPrevHex(upper);
    setHsv(nextHsv ?? hexToHsv(upper));
    if (focusedField !== "hex") setHexDraft(upper.slice(1));
    setRgbDraft(formatRgbStrings(upper));
    onSelectColor(upper);
  };

  const applyHsvColor = (nextHsv: HsvColor): void => {
    commitHex(hsvToHex(nextHsv), nextHsv);
  };

  const updateSv = (clientX: number, clientY: number, el: HTMLDivElement): void => {
    const rect = el.getBoundingClientRect();
    if (rect.width <= 0 || rect.height <= 0) return;
    applyHsvColor({ h: hsv.h, s: clampUnit((clientX - rect.left) / rect.width), v: clampUnit(1 - (clientY - rect.top) / rect.height) });
  };

  const updateHue = (clientX: number, el: HTMLDivElement): void => {
    const rect = el.getBoundingClientRect();
    if (rect.width <= 0) return;
    applyHsvColor({ h: clampUnit((clientX - rect.left) / rect.width, 0, 0.9999) * 360, s: hsv.s, v: hsv.v });
  };

  const handleSvKeyDown = (event: KeyboardEvent<HTMLDivElement>): void => {
    const step = event.shiftKey ? 0.1 : 0.03;
    if (event.key === "ArrowLeft") { event.preventDefault(); event.stopPropagation(); applyHsvColor({ ...hsv, s: clampUnit(hsv.s - step) }); }
    else if (event.key === "ArrowRight") { event.preventDefault(); event.stopPropagation(); applyHsvColor({ ...hsv, s: clampUnit(hsv.s + step) }); }
    else if (event.key === "ArrowUp") { event.preventDefault(); event.stopPropagation(); applyHsvColor({ ...hsv, v: clampUnit(hsv.v + step) }); }
    else if (event.key === "ArrowDown") { event.preventDefault(); event.stopPropagation(); applyHsvColor({ ...hsv, v: clampUnit(hsv.v - step) }); }
  };

  const handleHueKeyDown = (event: KeyboardEvent<HTMLDivElement>): void => {
    const step = event.shiftKey ? 15 : 5;
    if (event.key === "ArrowLeft" || event.key === "ArrowDown") { event.preventDefault(); event.stopPropagation(); applyHsvColor({ ...hsv, h: (hsv.h - step + 360) % 360 }); }
    else if (event.key === "ArrowRight" || event.key === "ArrowUp") { event.preventDefault(); event.stopPropagation(); applyHsvColor({ ...hsv, h: (hsv.h + step) % 360 }); }
  };

  const handleHexInput = (raw: string): void => {
    const cleaned = raw.replace(/[^0-9a-fA-F]/gu, "").slice(0, 6).toUpperCase();
    setHexDraft(cleaned);
    if (cleaned.length === 6) {
      const normalized = normalizeProjectAccentColor(`#${cleaned}`);
      if (normalized !== null) commitHex(normalized);
    }
  };

  const commitHexDraft = (): void => {
    const normalized = normalizeProjectAccentColor(`#${hexDraft.trim()}`);
    if (normalized === null) setHexDraft(effectiveHex.slice(1));
    else commitHex(normalized);
  };

  const handleRgbInput = (channel: "r" | "g" | "b", raw: string): void => {
    const digits = raw.replace(/\D/gu, "").slice(0, 3);
    const nextDraft = { ...rgbDraft, [channel]: digits };
    setRgbDraft(nextDraft);
    if (digits.length === 0) return;
    const clamped = clampByte(Number.parseInt(digits, 10));
    const currentRgb = hexToRgb(effectiveHex);
    const nextRgb = {
      r: channel === "r" ? clamped : Number.parseInt(nextDraft.r || String(currentRgb.r), 10),
      g: channel === "g" ? clamped : Number.parseInt(nextDraft.g || String(currentRgb.g), 10),
      b: channel === "b" ? clamped : Number.parseInt(nextDraft.b || String(currentRgb.b), 10),
    };
    const nextHex = rgbToHex(nextRgb.r, nextRgb.g, nextRgb.b);
    setPrevHex(nextHex);
    setHsv(hexToHsv(nextHex));
    setHexDraft(nextHex.slice(1));
    onSelectColor(nextHex);
  };

  const commitRgbDraft = (): void => {
    const parseChannel = (val: string, fallback: number) => (val.trim().length > 0 ? clampByte(Number.parseInt(val, 10)) : fallback);
    const cur = hexToRgb(effectiveHex);
    const nextHex = rgbToHex(parseChannel(rgbDraft.r, cur.r), parseChannel(rgbDraft.g, cur.g), parseChannel(rgbDraft.b, cur.b));
    commitHex(nextHex);
  };

  const handleEyeDropper = async (): Promise<void> => {
    const EyeDropper = getEyeDropper();
    if (EyeDropper === null || isPicking) return;
    setIsPicking(true);
    try {
      const result = await new EyeDropper().open();
      const normalized = normalizeProjectAccentColor(result.sRGBHex);
      if (normalized !== null) {
        onSelectColor(normalized.toUpperCase());
        if (isMountedRef.current) commitHex(normalized);
      }
    } catch {
      // Ignore user cancel.
    } finally {
      if (isMountedRef.current) setIsPicking(false);
    }
  };

  const eyeDropperAvailable = getEyeDropper() !== null;
  const hueColor = `hsl(${Math.round(hsv.h)}, 100%, 50%)`;
  const inputSurface = overlay ? "border-white/15 bg-white/8 text-zinc-100" : "border-[var(--app-border)] bg-[var(--app-canvas)] text-[var(--app-foreground)]";
  const borderSplit = overlay ? "border-white/15" : "border-[var(--app-border)]";

  return (
    <StyleSubControl
      align="end"
      ariaLabel={ariaLabel}
      id="color"
      isOpen={isOpen}
      overlay={overlay}
      triggerContent={
        <span
          aria-hidden="true"
          className={cn("size-3.5 shrink-0 rounded-full border", overlay ? "border-white/60" : "border-slate-300 dark:border-zinc-500")}
          style={{ backgroundColor: effectiveHex }}
        />
      }
      onOpenHover={onOpenHover}
      onPin={onPin}
      onScheduleClose={onScheduleClose}
      onTogglePin={onTogglePin}
    >
      <div className="space-y-2 px-0.5 py-0.5">
        <div className="flex items-center gap-1.5" role="group" aria-label="标注颜色">
          {IMAGE_ANNOTATION_COLOR_SWATCHES.map((swatch) => {
            const selected = effectiveHex === swatch.hex.toUpperCase();
            return (
              <button
                key={swatch.id}
                aria-label={`颜色 ${swatch.label}`}
                aria-pressed={selected}
                className={cn(
                  "inline-flex size-5 items-center justify-center rounded-full border transition-transform focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--app-focus-ring)]",
                  selected
                    ? overlay ? "scale-110 border-white ring-2 ring-white/50" : "scale-110 border-[var(--app-foreground)] ring-2 ring-[var(--app-accent)]/40"
                    : swatch.id === "white" ? "border-slate-300 dark:border-zinc-500" : "border-transparent",
                )}
                style={{ backgroundColor: swatch.hex }}
                type="button"
                onClick={() => {
                  onSelectColor(swatch.hex);
                  setPaletteOpen(false);
                  onClose();
                }}
              />
            );
          })}
          <span aria-hidden="true" className={cn("h-4 w-px shrink-0", overlay ? "bg-white/15" : "bg-[var(--app-border)]")} />
          <button
            aria-label="自定义颜色色盘"
            aria-pressed={paletteOpen}
            className={cn(
              "inline-flex size-5 shrink-0 items-center justify-center rounded-full border transition-transform focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--app-focus-ring)]",
              paletteOpen || !isPreset
                ? overlay ? "scale-110 border-white ring-2 ring-white/50" : "scale-110 border-[var(--app-foreground)] ring-2 ring-[var(--app-accent)]/40"
                : "border-white/30",
            )}
            data-color-palette-toggle="true"
            style={{ background: "conic-gradient(#ef4444, #f59e0b, #10b981, #06b6d4, #2563eb, #8b5cf6, #ec4899, #ef4444)" }}
            type="button"
            onClick={() => {
              onPin("color");
              setPaletteOpen((open) => !open);
            }}
          />
        </div>

        {paletteOpen ? (
          <div className={cn("w-[232px] space-y-2 border-t pt-2", borderSplit)} data-annotation-color-palette="true">
            <div
              aria-label="饱和度与明度"
              aria-valuemax={100}
              aria-valuemin={0}
              aria-valuenow={Math.round(hsv.s * 100)}
              className="relative h-28 w-full cursor-crosshair select-none touch-none overflow-hidden rounded-lg border border-white/15"
              role="slider"
              style={{ backgroundColor: hueColor }}
              tabIndex={0}
              onKeyDown={handleSvKeyDown}
              onPointerCancel={() => { svDraggingRef.current = false; }}
              onPointerDown={(event: PointerEvent<HTMLDivElement>) => {
                if (event.button !== 0) return;
                event.preventDefault();
                onPin("color");
                svDraggingRef.current = true;
                if (typeof event.currentTarget.setPointerCapture === "function") event.currentTarget.setPointerCapture(event.pointerId);
                updateSv(event.clientX, event.clientY, event.currentTarget);
              }}
              onPointerMove={(event: PointerEvent<HTMLDivElement>) => { if (svDraggingRef.current) updateSv(event.clientX, event.clientY, event.currentTarget); }}
              onPointerUp={() => { svDraggingRef.current = false; }}
            >
              <div className="pointer-events-none absolute inset-0" style={{ background: "linear-gradient(to right, #ffffff, transparent)" }} />
              <div className="pointer-events-none absolute inset-0" style={{ background: "linear-gradient(to bottom, transparent, #000000)" }} />
              <span
                aria-hidden="true"
                className="pointer-events-none absolute size-3.5 -translate-x-1/2 -translate-y-1/2 rounded-full border-2 border-white shadow"
                style={{ backgroundColor: effectiveHex, left: `${hsv.s * 100}%`, top: `${(1 - hsv.v) * 100}%` }}
              />
            </div>

            <div
              aria-label="色相"
              aria-valuemax={360}
              aria-valuemin={0}
              aria-valuenow={Math.round(hsv.h)}
              className="relative h-3 w-full cursor-pointer select-none touch-none rounded-full"
              role="slider"
              style={{ background: "linear-gradient(to right, #ff0000 0%, #ffff00 17%, #00ff00 33%, #00ffff 50%, #0000ff 67%, #ff00ff 83%, #ff0000 100%)" }}
              tabIndex={0}
              onKeyDown={handleHueKeyDown}
              onPointerCancel={() => { hueDraggingRef.current = false; }}
              onPointerDown={(event: PointerEvent<HTMLDivElement>) => {
                if (event.button !== 0) return;
                event.preventDefault();
                onPin("color");
                hueDraggingRef.current = true;
                if (typeof event.currentTarget.setPointerCapture === "function") event.currentTarget.setPointerCapture(event.pointerId);
                updateHue(event.clientX, event.currentTarget);
              }}
              onPointerMove={(event: PointerEvent<HTMLDivElement>) => { if (hueDraggingRef.current) updateHue(event.clientX, event.currentTarget); }}
              onPointerUp={() => { hueDraggingRef.current = false; }}
            >
              <span
                aria-hidden="true"
                className="pointer-events-none absolute top-1/2 size-3.5 -translate-x-1/2 -translate-y-1/2 rounded-full border-2 border-white shadow"
                style={{ backgroundColor: hueColor, left: `${(hsv.h / 360) * 100}%` }}
              />
            </div>

            <div className="flex items-center gap-1.5">
              <span aria-hidden="true" className={cn("size-6 shrink-0 rounded-md border", borderSplit)} style={{ backgroundColor: effectiveHex }} />
              <label className={cn("flex h-6 min-w-0 flex-1 items-center rounded border px-1.5 text-xs", inputSurface)}>
                <span className="mr-1 shrink-0 text-[11px] opacity-65">HEX #</span>
                <input
                  aria-label="十六进制色值"
                  className="w-full min-w-0 bg-transparent font-mono text-xs uppercase outline-none"
                  maxLength={7}
                  spellCheck={false}
                  type="text"
                  value={hexDraft}
                  onBlur={() => { setFocusedField(null); commitHexDraft(); }}
                  onChange={(event) => handleHexInput(event.target.value)}
                  onFocus={(event) => { setFocusedField("hex"); event.currentTarget.select(); }}
                  onKeyDown={(event) => {
                    if (event.key === "Enter") { event.preventDefault(); event.stopPropagation(); commitHexDraft(); event.currentTarget.blur(); }
                    else if (event.key !== "Escape") event.stopPropagation();
                  }}
                  onPointerDown={() => onPin("color")}
                />
              </label>
              {eyeDropperAvailable ? (
                <button
                  aria-label="吸取屏幕颜色"
                  className={cn("inline-flex size-6 shrink-0 items-center justify-center rounded border transition-colors", inputSurface)}
                  disabled={isPicking}
                  type="button"
                  onClick={() => void handleEyeDropper()}
                >
                  <Pipette aria-hidden="true" size={13} />
                </button>
              ) : null}
            </div>

            <div className="grid grid-cols-3 gap-1.5">
              {(["r", "g", "b"] as const).map((channel) => {
                const label = channel === "r" ? "红色通道 R" : channel === "g" ? "绿色通道 G" : "蓝色通道 B";
                return (
                  <label key={channel} className={cn("flex h-6 items-center gap-1 rounded border px-1.5 text-xs", inputSurface)}>
                    <span className="shrink-0 text-[11px] font-medium uppercase opacity-65">{channel}</span>
                    <input
                      aria-label={label}
                      className="w-full min-w-0 bg-transparent text-right font-mono text-xs tabular-nums outline-none"
                      inputMode="numeric"
                      maxLength={3}
                      type="text"
                      value={rgbDraft[channel]}
                      onBlur={() => { setFocusedField(null); commitRgbDraft(); }}
                      onChange={(event) => handleRgbInput(channel, event.target.value)}
                      onFocus={(event) => { setFocusedField(channel); event.currentTarget.select(); }}
                      onKeyDown={(event) => {
                        if (event.key === "Enter") { event.preventDefault(); event.stopPropagation(); commitRgbDraft(); event.currentTarget.blur(); }
                        else if (event.key !== "Escape") event.stopPropagation();
                      }}
                      onPointerDown={() => onPin("color")}
                    />
                  </label>
                );
              })}
            </div>
          </div>
        ) : null}
      </div>
    </StyleSubControl>
  );
}
