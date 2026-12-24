import {
  useCallback,
  useEffect,
  useRef,
  useState,
  type CSSProperties,
  type PointerEvent as ReactPointerEvent,
  type ReactElement,
} from "react";
import { Check, List, SlidersHorizontal } from "lucide-react";
import { modelReasoningOptionKey, type ModelReasoningOption } from "@agent/protocol";
import {
  IconButton,
  Popover,
  PopoverContent,
  PopoverTrigger,
  Slider,
  SliderControl,
  SliderRange,
  SliderThumb,
  SliderTrack,
} from "@agent/ui";
import { reasoningOptionDisplayName } from "../../settings/model-reasoning-options.js";
import { ReasoningEnergyField } from "./reasoning-energy-field.js";

export type ConversationReasoningControlProps = {
  disabled: boolean;
  fallbackOption?: ModelReasoningOption | null;
  modelId: string | null;
  onValueChange: (value: string) => void;
  options: readonly ModelReasoningOption[];
  selectedKey: string;
};

export const REASONING_COLOR_STOPS = [
  { color: "var(--reasoning-blue)", progress: 0 },
  { color: "var(--reasoning-light-blue)", progress: 34 },
  { color: "var(--reasoning-blue-violet)", progress: 68 },
  { color: "var(--reasoning-maximum)", progress: 100 },
] as const;

export function reasoningEndpointColor(progress: number): string {
  const normalizedProgress = Number.isFinite(progress)
    ? Math.min(Math.max(progress, 0), 100)
    : 0;
  const upperIndex = REASONING_COLOR_STOPS.findIndex(
    (stop) => stop.progress >= normalizedProgress,
  );
  if (upperIndex <= 0) return REASONING_COLOR_STOPS[0].color;

  const lower = REASONING_COLOR_STOPS[upperIndex - 1]!;
  const upper = REASONING_COLOR_STOPS[upperIndex]!;
  if (normalizedProgress === upper.progress) return upper.color;

  const upperWeight = Math.round(
    ((normalizedProgress - lower.progress) / (upper.progress - lower.progress)) * 100,
  );
  return `color-mix(in srgb, ${lower.color} ${100 - upperWeight}%, ${upper.color} ${upperWeight}%)`;
}

export const FLAGSHIP_REASONING_EFFECTS = [
  [/^gpt-\d+(?:\.\d+)?-(?:sol|astra)(?:-|$)/iu, ["ultra"]],
  [/^claude-(?:opus|fable|mythos)-/iu, ["max"]],
  [/^gemini-\d+(?:\.\d+)?-(?:pro|argon)(?:-|$)/iu, ["high"]],
  [/^gemini-2\.5-pro(?:-|$)/iu, [32768]],
  [/^deepseek-v\d+(?:\.\d+)?-pro(?:-|$)/iu, ["max"]],
  [/^kimi-k3(?:-|$)/iu, ["max"]],
  [/^glm-5\.[23](?:-\d{4}(?:-\d{2}){0,2})?$/iu, ["max"]],
  [/^grok-4\.[67](?:-latest|-\d{4}(?:-\d{2}){0,2})?$/iu, ["xhigh"]],
  [/^grok-4\.[35](?:-latest|-\d{4}(?:-\d{2}){0,2})?$/iu, ["high"]],
  [/^qwen(?:\d+(?:\.\d+)?)?-max(?:-|$)/iu, ["max"]],
  [/^minimax-m3(?:-preview)?$/iu, ["max"]],
] as const;

export function shouldShowFlagshipReasoningEnergy(
  modelId: string | null,
  option: ModelReasoningOption | undefined,
): boolean {
  if (option === undefined || option.enabled === false) return false;
  const modelName = modelId?.trim().split("/").at(-1) ?? "";
  const value = typeof option.value === "string" ? option.value.trim().toLowerCase() : option.value;
  return FLAGSHIP_REASONING_EFFECTS.some(([pattern, levels]) => pattern.test(modelName)
    && levels.some(level => level === value));
}

interface PendingReasoningSelection {
  fromSelectedKey: string;
  key: string;
}

function clampUnitInterval(value: number): number {
  return Math.max(0, Math.min(1, value));
}

function reasoningColorProgressForRatio(floatIndex: number, optionCount: number): number {
  if (optionCount <= 0 || floatIndex <= 0) {
    return 0;
  }
  if (optionCount === 1) {
    return clampUnitInterval(floatIndex) * 100;
  }
  if (floatIndex <= 1) {
    return clampUnitInterval(floatIndex) * 34;
  }
  return 34 + (clampUnitInterval((floatIndex - 1) / (optionCount - 1)) * 66);
}

function computePointerRatio(element: HTMLElement, clientX: number): number {
  const rect = element.getBoundingClientRect();
  if (rect.width <= 0) {
    return 0;
  }
  const thumbRadius = 8;
  if (rect.width <= thumbRadius * 2) {
    return clampUnitInterval((clientX - rect.left) / rect.width);
  }
  return clampUnitInterval(
    (clientX - (rect.left + thumbRadius)) / (rect.width - (thumbRadius * 2)),
  );
}

export function ConversationReasoningControl({
  disabled,
  fallbackOption,
  modelId,
  onValueChange,
  options,
  selectedKey,
}: ConversationReasoningControlProps): ReactElement {
  const [mode, setMode] = useState<"slider" | "list">("slider");
  const [open, setOpen] = useState(false);
  const [dragRatio, setDragRatio] = useState<number | null>(null);
  const [pendingSelection, setPendingSelection] = useState<PendingReasoningSelection | null>(null);
  const controlRef = useRef<HTMLDivElement | null>(null);
  const activePointerIdRef = useRef<number | null>(null);
  const dragRatioRef = useRef<number | null>(null);

  const effectiveKey = pendingSelection !== null
    && pendingSelection.fromSelectedKey === selectedKey
    ? pendingSelection.key
    : selectedKey;

  const selectedOption = options.find(
    (option) => modelReasoningOptionKey(option) === effectiveKey,
  );
  const fallbackSelectedOption = fallbackOption !== null
    && fallbackOption !== undefined
    && modelReasoningOptionKey(fallbackOption) === effectiveKey
    ? fallbackOption
    : undefined;
  const committedIndex = selectedOption === undefined
    ? 0
    : options.findIndex((option) => modelReasoningOptionKey(option) === effectiveKey) + 1;
  const optionCount = options.length;
  const isDisabled = disabled || optionCount === 0;
  const isDragging = dragRatio !== null;
  const visualRatio = dragRatio !== null
    ? dragRatio
    : optionCount === 0
      ? 0
      : committedIndex / optionCount;
  const floatIndex = optionCount === 0 ? 0 : visualRatio * optionCount;
  const activeIndex = optionCount === 0 ? 0 : Math.round(floatIndex);
  const activeOption = activeIndex === 0 ? undefined : options[activeIndex - 1];
  const displayName = activeOption === undefined
    ? activeIndex === 0 && fallbackSelectedOption !== undefined
      ? reasoningOptionDisplayName(fallbackSelectedOption)
      : "自动"
    : reasoningOptionDisplayName(activeOption);
  const colorProgress = reasoningColorProgressForRatio(floatIndex, optionCount);
  const isMaximumStrength = optionCount > 0 && activeIndex === optionCount;
  const showEnergyField = isMaximumStrength
    || shouldShowFlagshipReasoningEnergy(modelId, activeOption);
  const isLevelActive = activeIndex > 0 || (isDragging && floatIndex > 0.02);
  const endpointColor = reasoningEndpointColor(colorProgress);
  const accentStyle = {
    "--reasoning-fill": endpointColor,
    "--reasoning-glow-strength": showEnergyField ? "1" : colorProgress.toFixed(2),
  } as CSSProperties;
  const labels = [
    "自动",
    ...options.map((option) => reasoningOptionDisplayName(option)),
  ];

  const commitReasoningKey = useCallback((nextKey: string): void => {
    setPendingSelection(nextKey === selectedKey ? null : {
      key: nextKey,
      fromSelectedKey: selectedKey,
    });
    if (nextKey !== effectiveKey) {
      onValueChange(nextKey);
    }
  }, [effectiveKey, onValueChange, selectedKey]);

  const commitSliderIndex = useCallback((index: number): void => {
    if (optionCount === 0) {
      return;
    }
    const clampedIndex = Math.max(0, Math.min(optionCount, Math.round(index)));
    const option = options[clampedIndex - 1];
    commitReasoningKey(option === undefined ? "auto" : modelReasoningOptionKey(option));
  }, [commitReasoningKey, optionCount, options]);

  const selectReasoningOption = (value: string): void => {
    commitReasoningKey(value);
    setOpen(false);
  };

  const updatePointerDrag = useCallback((pointerId: number, clientX: number): void => {
    if (activePointerIdRef.current !== pointerId || controlRef.current === null) {
      return;
    }
    const nextRatio = computePointerRatio(controlRef.current, clientX);
    if (dragRatioRef.current !== nextRatio) {
      dragRatioRef.current = nextRatio;
      setDragRatio(nextRatio);
    }
  }, []);

  const finishPointerDrag = useCallback((
    pointerId: number,
    clientX: number | null,
    shouldCommit: boolean,
  ): void => {
    if (activePointerIdRef.current !== pointerId) {
      return;
    }
    const control = controlRef.current;
    const finalRatio = clientX !== null && control !== null
      ? computePointerRatio(control, clientX)
      : (dragRatioRef.current ?? 0);
    activePointerIdRef.current = null;
    dragRatioRef.current = null;
    setDragRatio(null);
    try {
      if (control?.hasPointerCapture?.(pointerId)) {
        control.releasePointerCapture(pointerId);
      }
    } catch {
      // Synthetic pointer events in tests may not register capture.
    }
    if (shouldCommit && optionCount > 0) {
      commitSliderIndex(Math.round(finalRatio * optionCount));
    }
  }, [commitSliderIndex, optionCount]);

  useEffect(() => {
    if (!isDragging) {
      return;
    }
    const handleWindowPointerMove = (event: PointerEvent): void => {
      updatePointerDrag(event.pointerId ?? 0, event.clientX);
    };
    const handleWindowPointerUp = (event: PointerEvent): void => {
      finishPointerDrag(event.pointerId ?? 0, event.clientX, true);
    };
    const handleWindowPointerCancel = (event: PointerEvent): void => {
      finishPointerDrag(event.pointerId ?? 0, null, false);
    };
    const handleWindowBlur = (): void => {
      if (activePointerIdRef.current !== null) {
        finishPointerDrag(activePointerIdRef.current, null, false);
      }
    };
    window.addEventListener("pointermove", handleWindowPointerMove);
    window.addEventListener("pointerup", handleWindowPointerUp);
    window.addEventListener("pointercancel", handleWindowPointerCancel);
    window.addEventListener("blur", handleWindowBlur);
    return () => {
      window.removeEventListener("pointermove", handleWindowPointerMove);
      window.removeEventListener("pointerup", handleWindowPointerUp);
      window.removeEventListener("pointercancel", handleWindowPointerCancel);
      window.removeEventListener("blur", handleWindowBlur);
    };
  }, [finishPointerDrag, isDragging, updatePointerDrag]);

  const handleOpenChange = (nextOpen: boolean): void => {
    if (!nextOpen) {
      activePointerIdRef.current = null;
      dragRatioRef.current = null;
      setDragRatio(null);
      setPendingSelection(null);
    }
    setOpen(nextOpen);
  };

  const handleControlPointerDown = (event: ReactPointerEvent<HTMLElement>): void => {
    if (isDisabled || event.button !== 0) {
      return;
    }
    // Suppress Base UI's stepped pointer handler so dragging tracks the cursor smoothly at 60fps.
    event.preventDefault();
    const pointerId = event.pointerId ?? 0;
    const ratio = computePointerRatio(event.currentTarget, event.clientX);
    activePointerIdRef.current = pointerId;
    dragRatioRef.current = ratio;
    setDragRatio(ratio);
    try {
      event.currentTarget.setPointerCapture?.(pointerId);
    } catch {
      // Synthetic pointer events in tests may not support pointer capture.
    }
    const rangeInput = event.currentTarget.querySelector<HTMLInputElement>("input[type='range']");
    rangeInput?.focus?.({ preventScroll: true });
  };

  const handleControlPointerMove = (event: ReactPointerEvent<HTMLElement>): void => {
    updatePointerDrag(event.pointerId ?? 0, event.clientX);
  };

  const handleControlPointerUp = (event: ReactPointerEvent<HTMLElement>): void => {
    finishPointerDrag(event.pointerId ?? 0, event.clientX, true);
  };

  const handleControlPointerCancel = (event: ReactPointerEvent<HTMLElement>): void => {
    finishPointerDrag(event.pointerId ?? 0, null, false);
  };

  return (
    <Popover open={open} onOpenChange={handleOpenChange}>
      <PopoverTrigger render={<button
          aria-label={`推理强度：${displayName}`}
          className="conversation-workspace__reasoning-trigger"
          data-energy-active={showEnergyField ? "true" : undefined}
          data-level-active={isLevelActive ? "true" : undefined}
          disabled={isDisabled}
          style={accentStyle}
          title={`推理强度：${displayName}`}
          type="button"
        >
          {labels.map((label, index) => (
            <span aria-hidden="true" data-measure-label={label} key={index} />
          ))}
          <span>{displayName}</span>
        </button>} />
      <PopoverContent
        align="center"
        className="conversation-workspace__reasoning-popover"
        data-energy-active={showEnergyField ? "true" : undefined}
        data-level-active={isLevelActive ? "true" : undefined}
        data-mode={mode}
        side="top"
        sideOffset={8}
        style={accentStyle}
      >
        <header className="conversation-workspace__reasoning-popover-header">
          <span className="conversation-workspace__reasoning-popover-title">
            <strong>推理强度</strong>
            <span
              className="conversation-workspace__reasoning-badge"
              data-energy-active={showEnergyField ? "true" : undefined}
              data-level-active={isLevelActive ? "true" : undefined}
            >
              {displayName}
            </span>
          </span>
          <IconButton
            className="conversation-workspace__reasoning-mode-toggle"
            label={mode === "slider" ? "切换为列表选择" : "切换为滑块选择"}
            size="compact"
            variant="quiet"
            onClick={() => setMode((current) => current === "slider" ? "list" : "slider")}
          >
            {mode === "slider"
              ? <List aria-hidden="true" size={14} />
              : <SlidersHorizontal aria-hidden="true" size={14} />}
          </IconButton>
        </header>
        {mode === "slider" ? (
          <div className="conversation-workspace__reasoning-slider-panel">
            <Slider
              aria-label="推理强度"
              className="conversation-workspace__reasoning-slider"
              data-dragging={isDragging ? "true" : undefined}
              data-energy-active={showEnergyField ? "true" : undefined}
              data-level-active={isLevelActive ? "true" : undefined}
              disabled={isDisabled}
              max={Math.max(optionCount, 1)}
              min={0}
              step={1}
              style={accentStyle}
              value={activeIndex}
              onValueChange={(value) => {
                if (dragRatioRef.current === null) {
                  commitSliderIndex(Number(value));
                }
              }}
            >
              <SliderControl
                ref={controlRef}
                className="relative flex h-full w-full items-center"
                onPointerCancel={handleControlPointerCancel}
                onPointerDownCapture={handleControlPointerDown}
                onPointerMove={handleControlPointerMove}
                onPointerUp={handleControlPointerUp}
              >
                <SliderTrack className="conversation-workspace__reasoning-track">
                  <SliderRange
                    className="conversation-workspace__reasoning-range"
                    style={{ width: `${visualRatio * 100}%` }}
                  >
                    <ReasoningEnergyField active={showEnergyField} />
                  </SliderRange>
                  <div className="conversation-workspace__reasoning-ticks" aria-hidden="true">
                    {labels.map((label, index) => {
                      const stopRatio = optionCount > 0 ? index / optionCount : 0;
                      const tickOption = index > 0 ? options[index - 1] : undefined;
                      const isEnergyTick = (optionCount > 0 && index === optionCount)
                        || shouldShowFlagshipReasoningEnergy(modelId, tickOption);
                      const isReached = stopRatio <= visualRatio + 0.001;
                      const isCurrent = Math.abs(floatIndex - index) < 0.28;
                      return (
                        <span
                          className="conversation-workspace__reasoning-tick"
                          data-current={isCurrent ? "true" : undefined}
                          data-energy={isEnergyTick ? "true" : undefined}
                          data-reached={isReached ? "true" : undefined}
                          key={`${label}-tick-${index}`}
                          style={{ insetInlineStart: `calc(8px + (100% - 16px) * ${stopRatio})` }}
                        />
                      );
                    })}
                  </div>
                </SliderTrack>
                <SliderThumb
                  getAriaLabel={() => "推理强度"}
                  getAriaValueText={() => displayName}
                  className="conversation-workspace__reasoning-thumb"
                  style={{ insetInlineStart: `calc(8px + (100% - 16px) * ${visualRatio})` }}
                />
              </SliderControl>
            </Slider>
            <div
              className="conversation-workspace__reasoning-scale"
              style={{ gridTemplateColumns: `repeat(${labels.length}, minmax(0, 1fr))` }}
            >
              {labels.map((label, index) => {
                const isSelected = index === activeIndex;
                const scaleOption = index > 0 ? options[index - 1] : undefined;
                const isEnergyOption = (optionCount > 0 && index === optionCount)
                  || shouldShowFlagshipReasoningEnergy(modelId, scaleOption);
                return (
                  <button
                    className={isSelected ? "is-selected" : undefined}
                    data-energy-active={isSelected && showEnergyField ? "true" : undefined}
                    data-energy-option={isEnergyOption ? "true" : undefined}
                    data-level-active={isSelected && index > 0 ? "true" : undefined}
                    disabled={isDisabled}
                    key={`${label}-${index}`}
                    type="button"
                    onClick={() => commitSliderIndex(index)}
                  >
                    {label}
                  </button>
                );
              })}
            </div>
          </div>
        ) : (
          <div className="conversation-workspace__reasoning-option-list" role="listbox" aria-label="推理强度选项">
            <button
              aria-selected={selectedOption === undefined}
              className={selectedOption === undefined ? "is-selected" : undefined}
              role="option"
              type="button"
              onClick={() => selectReasoningOption("auto")}
            >
              <span>自动</span>
              {selectedOption === undefined ? <Check aria-hidden="true" size={14} /> : null}
            </button>
            {options.map((option, optionIndex) => {
              const optionKey = modelReasoningOptionKey(option);
              const isSelected = optionKey === effectiveKey;
              const isEnergyOption = (optionCount > 0 && optionIndex === optionCount - 1)
                || shouldShowFlagshipReasoningEnergy(modelId, option);
              return (
                <button
                  aria-selected={isSelected}
                  className={isSelected ? "is-selected" : undefined}
                  data-energy-active={isSelected && showEnergyField ? "true" : undefined}
                  data-energy-option={isEnergyOption ? "true" : undefined}
                  data-level-active={isSelected ? "true" : undefined}
                  key={optionKey}
                  role="option"
                  type="button"
                  onClick={() => selectReasoningOption(optionKey)}
                >
                  <span>{reasoningOptionDisplayName(option)}</span>
                  {isSelected ? <Check aria-hidden="true" size={14} /> : null}
                </button>
              );
            })}
          </div>
        )}
      </PopoverContent>
    </Popover>
  );
}
