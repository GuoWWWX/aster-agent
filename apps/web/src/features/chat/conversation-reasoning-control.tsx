import { useState, type CSSProperties, type ReactElement } from "react";
import { Check, ChevronDown, List, SlidersHorizontal } from "lucide-react";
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
import { reasoningOptionDisplayName } from "../settings/model-reasoning-options.js";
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
  const selectedOption = options.find(
    (option) => modelReasoningOptionKey(option) === selectedKey,
  );
  const fallbackSelectedOption = fallbackOption !== null
    && fallbackOption !== undefined
    && modelReasoningOptionKey(fallbackOption) === selectedKey
    ? fallbackOption
    : undefined;
  const selectedIndex = selectedOption === undefined
    ? 0
    : options.findIndex((option) => modelReasoningOptionKey(option) === selectedKey) + 1;
  const displayName = selectedOption === undefined
    ? fallbackSelectedOption === undefined
      ? "自动"
      : reasoningOptionDisplayName(fallbackSelectedOption)
    : reasoningOptionDisplayName(selectedOption);
  const isDisabled = disabled || options.length === 0;
  const colorProgress = selectedIndex === 0
    ? 0
    : options.length <= 1
      ? 100
      : 34 + ((selectedIndex - 1) / (options.length - 1)) * 66;
  const showEnergyField = shouldShowFlagshipReasoningEnergy(modelId, selectedOption);
  const sliderStyle = {
    "--reasoning-fill": reasoningEndpointColor(colorProgress),
  } as CSSProperties;
  const labels = [
    "自动",
    ...options.map((option) => reasoningOptionDisplayName(option)),
  ];

  const selectSliderValue = (value: string): void => {
    const index = Number(value);
    const option = options[index - 1];
    onValueChange(option === undefined ? "auto" : modelReasoningOptionKey(option));
  };

  const selectReasoningOption = (value: string): void => {
    onValueChange(value);
    setOpen(false);
  };

  return (
    <Popover open={open} onOpenChange={setOpen}>
      <PopoverTrigger render={<button
          aria-label={`推理强度：${displayName}`}
          className="conversation-workspace__reasoning-trigger"
          disabled={isDisabled}
          title={`推理强度：${displayName}`}
          type="button"
        >
          <span>{displayName}</span>
          <ChevronDown aria-hidden="true" size={16} />
        </button>} />
      <PopoverContent
        align="end"
        className="conversation-workspace__reasoning-popover"
        side="top"
        sideOffset={8}
      >
        <header className="conversation-workspace__reasoning-popover-header">
          <span>
            <strong>推理强度</strong>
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
              disabled={isDisabled}
              max={Math.max(options.length, 1)}
              min={0}
              step={1}
              style={sliderStyle}
              value={selectedIndex}
              onValueChange={(value) => selectSliderValue(String(value))}
            >
              <SliderControl className="relative flex h-full w-full items-center">
              <SliderTrack className="conversation-workspace__reasoning-track">
                <SliderRange className="conversation-workspace__reasoning-range">
                  {showEnergyField ? <ReasoningEnergyField active /> : null}
                </SliderRange>
              </SliderTrack>
              <SliderThumb
                getAriaLabel={() => "推理强度"}
                getAriaValueText={() => displayName}
                className="conversation-workspace__reasoning-thumb"
              />
              </SliderControl>
            </Slider>
            <div
              className="conversation-workspace__reasoning-scale"
              style={{ gridTemplateColumns: `repeat(${labels.length}, minmax(0, 1fr))` }}
            >
              {labels.map((label, index) => (
                <span
                  className={index === selectedIndex ? "is-selected" : undefined}
                  key={`${label}-${index}`}
                >
                  {label}
                </span>
              ))}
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
            {options.map((option) => {
              const optionKey = modelReasoningOptionKey(option);
              const isSelected = optionKey === selectedKey;
              return (
                <button
                  aria-selected={isSelected}
                  className={isSelected ? "is-selected" : undefined}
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
