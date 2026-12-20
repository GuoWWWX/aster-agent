import {
  isReasoningOptionEnabled,
  resolveModelCapabilities,
  resolveModelType,
  type ModelCapabilityTag,
  type ModelProfile,
  type ModelReasoningOption,
  type ModelType,
} from "@agent/protocol";
import { Eye, Image, MessageSquare, Mic, Sparkles, Volume2, Wrench } from "lucide-react";
import type { ReactElement } from "react";
import "./model-capability-tags.css";

export const MODEL_TYPE_OPTIONS: readonly { label: string; value: ModelType }[] = [
  { label: "对话", value: "chat" },
  { label: "生图", value: "image" },
  { label: "语音识别", value: "stt" },
  { label: "语音合成", value: "tts" },
];

export function modelTypeLabel(type: ModelType): string {
  switch (type) {
    case "chat":
      return "对话";
    case "image":
      return "生图";
    case "stt":
      return "语音识别";
    case "tts":
      return "语音合成";
  }
}

export function modelUsageHint(type: Exclude<ModelType, "chat">): string {
  switch (type) {
    case "image":
      return "生图模型仅在触发图片生成工具时调用，不参与对话模型选择。";
    case "stt":
      return "语音识别（STT）模型可在「设置 → 语音通话」中选为在线识别引擎。";
    case "tts":
      return "语音合成（TTS）模型可在「设置 → 语音通话」中选为在线播报与音色引擎。";
  }
}

export function modelSearchTagText(
  model: Pick<ModelProfile, "capabilities" | "modelId" | "modelType" | "reasoningOptions">,
): string {
  const kind = resolveModelType(model);
  if (kind !== "chat") return modelTypeLabel(kind);
  const caps = resolveModelCapabilities(model);
  const parts = ["对话"];
  if (caps.includes("vision")) parts.push("识图", "vision");
  if (caps.includes("tools")) parts.push("工具", "tools");
  if (caps.length === 0) parts.push("纯对话");
  if (model.reasoningOptions.some(isReasoningOptionEnabled)) parts.push("推理", "reasoning");
  return parts.join(" ");
}

function modelTypeIcon(type: ModelType, size: number): ReactElement {
  switch (type) {
    case "chat":
      return <MessageSquare aria-hidden="true" size={size} />;
    case "image":
      return <Image aria-hidden="true" size={size} />;
    case "stt":
      return <Mic aria-hidden="true" size={size} />;
    case "tts":
      return <Volume2 aria-hidden="true" size={size} />;
  }
}

function TagPill({
  icon,
  iconOnly,
  label,
  title,
  tone,
}: {
  icon?: ReactElement;
  iconOnly: boolean;
  label: string;
  title?: string;
  tone: "chat" | "image" | "stt" | "tts" | "vision" | "tools" | "reasoning" | "muted";
}): ReactElement {
  return (
    <span
      className="model-tag-pill"
      data-tone={tone}
      {...(iconOnly ? { "aria-label": label, role: "img", title: title ?? label } : {})}
    >
      {icon}
      {iconOnly ? null : <span>{label}</span>}
    </span>
  );
}

export function ModelTagBadges({
  compact = false,
  iconOnly = false,
  model,
}: {
  compact?: boolean;
  iconOnly?: boolean;
  model: {
    capabilities?: readonly ModelCapabilityTag[] | undefined;
    modelId: string;
    modelType?: ModelType | undefined;
    reasoningOptions?: readonly ModelReasoningOption[] | undefined;
  };
}): ReactElement {
  const kind = resolveModelType(model);
  const dataCompact = compact ? "true" : undefined;
  const dataIconOnly = iconOnly ? "true" : undefined;
  const iconSize = compact || iconOnly ? 11 : 11;

  if (kind === "image" || kind === "stt" || kind === "tts") {
    return (
      <span className="model-tag-group" data-compact={dataCompact} data-icon-only={dataIconOnly}>
        <TagPill icon={modelTypeIcon(kind, iconSize)} iconOnly={iconOnly} label={modelTypeLabel(kind)} tone={kind} />
      </span>
    );
  }

  const capabilities = resolveModelCapabilities(model);
  const hasVision = capabilities.includes("vision");
  const hasTools = capabilities.includes("tools");
  const hasReasoning = (model.reasoningOptions ?? []).some(isReasoningOptionEnabled);

  return (
    <span className="model-tag-group" data-compact={dataCompact} data-icon-only={dataIconOnly}>
      {!hasVision && !hasTools ? (
        <TagPill
          {...(iconOnly ? { icon: <MessageSquare aria-hidden="true" size={iconSize} /> } : {})}
          iconOnly={iconOnly}
          label="纯对话"
          title="纯文本对话"
          tone="muted"
        />
      ) : (
        <>
          {hasVision ? (
            <TagPill
              icon={<Eye aria-hidden="true" size={iconSize} />}
              iconOnly={iconOnly}
              label="识图"
              title="支持识图"
              tone="vision"
            />
          ) : null}
          {hasTools ? (
            <TagPill
              icon={<Wrench aria-hidden="true" size={iconSize} />}
              iconOnly={iconOnly}
              label="工具"
              title="支持工具调用"
              tone="tools"
            />
          ) : null}
        </>
      )}
      {hasReasoning ? (
        <TagPill
          icon={<Sparkles aria-hidden="true" size={iconSize} />}
          iconOnly={iconOnly}
          label="推理"
          title="支持推理"
          tone="reasoning"
        />
      ) : null}
    </span>
  );
}

/** Interactive model purpose and capability tag bar for provider model editors. */
export function ModelClassificationEditor({
  capabilities,
  modelId,
  modelType,
  onChangeType,
  onToggleCapability,
}: {
  capabilities: readonly ModelCapabilityTag[];
  modelId: string;
  modelType: ModelType;
  onChangeType: (type: ModelType) => void;
  onToggleCapability: (tag: ModelCapabilityTag) => void;
}): ReactElement {
  const hasVision = capabilities.includes("vision");
  const hasTools = capabilities.includes("tools");

  return (
    <div className="settings-model-tag-bar">
      <div
        className="settings-model-tag-bar__group"
        role="radiogroup"
        aria-label={`${modelId || "模型"}的用途`}
      >
        <span className="settings-model-tag-bar__label">类型</span>
        {MODEL_TYPE_OPTIONS.map((option) => {
          const active = modelType === option.value;
          return (
            <button
              key={option.value}
              type="button"
              role="radio"
              aria-checked={active}
              className="settings-model-tag-button"
              data-active={active}
              data-tone={option.value}
              onClick={() => onChangeType(option.value)}
            >
              {modelTypeIcon(option.value, 13)}
              <span>{option.label}</span>
            </button>
          );
        })}
      </div>

      {modelType === "chat" ? (
        <>
          <span aria-hidden="true" className="settings-model-tag-bar__divider" />
          <div
            className="settings-model-tag-bar__group"
            role="group"
            aria-label={`${modelId || "模型"}的能力标签`}
          >
            <span className="settings-model-tag-bar__label">能力</span>
            <button
              type="button"
              aria-label={`${modelId || "模型"} 支持识图`}
              aria-pressed={hasVision}
              className="settings-model-tag-button settings-model-tag-button--toggle"
              data-active={hasVision}
              data-tone="vision"
              title={hasVision ? "点击关闭图片理解" : "点击开启图片理解"}
              onClick={() => onToggleCapability("vision")}
            >
              <Eye aria-hidden="true" size={13} />
              <span>识图</span>
            </button>
            <button
              type="button"
              aria-label={`${modelId || "模型"} 支持工具调用`}
              aria-pressed={hasTools}
              className="settings-model-tag-button settings-model-tag-button--toggle"
              data-active={hasTools}
              data-tone="tools"
              title={hasTools ? "点击关闭工具调用" : "点击开启工具调用"}
              onClick={() => onToggleCapability("tools")}
            >
              <Wrench aria-hidden="true" size={13} />
              <span>工具调用</span>
            </button>
            {!hasVision && !hasTools ? (
              <span className="settings-model-tag-bar__note">纯文本对话</span>
            ) : null}
          </div>
        </>
      ) : null}
    </div>
  );
}
