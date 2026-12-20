import { Cloud, Settings2, Square, Volume2 } from "lucide-react";
import { useState, type ReactElement } from "react";
import type { ModelProfile, VoiceConfiguration, VoiceOnlineModelRef } from "@agent/protocol";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
  Spinner,
} from "@agent/ui";
import { SettingsConfigurationGroup } from "../components/settings-configuration-card.js";

const ONLINE_TTS_VOICE_PRESETS = ["alloy", "coral", "nova", "shimmer", "ash", "sage"] as const;

function modelRefKey(ref: Pick<VoiceOnlineModelRef, "providerId" | "modelId">): string {
  return `${encodeURIComponent(ref.providerId)}/${encodeURIComponent(ref.modelId)}`;
}

function findModelByKey(models: readonly ModelProfile[], key: string | null): ModelProfile | null {
  if (key === null) return null;
  return models.find((model) => modelRefKey(model) === key) ?? null;
}

export function VoiceOnlineModelSection({
  auditioningOnline,
  config,
  onlineSttModels,
  onlineTtsModels,
  onAuditionOnline,
  onOpenModelSettings,
  onUpdateConfig,
}: {
  auditioningOnline: "idle" | "synthesizing" | "playing";
  config: VoiceConfiguration;
  onlineSttModels: readonly ModelProfile[];
  onlineTtsModels: readonly ModelProfile[];
  onAuditionOnline: (voiceOverride?: string) => void;
  onOpenModelSettings?: () => void;
  onUpdateConfig: (patch: Partial<VoiceConfiguration>) => void;
}): ReactElement {
  const [editingVoice, setEditingVoice] = useState<string | null>(null);
  const voiceInputValue = editingVoice ?? config.onlineTtsVoice;

  const selectedSttKey =
    config.onlineSttModel !== null && onlineSttModels.some((m) => modelRefKey(m) === modelRefKey(config.onlineSttModel!))
      ? modelRefKey(config.onlineSttModel)
      : "";
  const selectedTtsKey =
    config.onlineTtsModel !== null && onlineTtsModels.some((m) => modelRefKey(m) === modelRefKey(config.onlineTtsModel!))
      ? modelRefKey(config.onlineTtsModel)
      : "";

  const commitVoiceDraft = (): void => {
    if (editingVoice === null) return;
    const trimmed = editingVoice.trim() || "alloy";
    setEditingVoice(null);
    if (trimmed !== config.onlineTtsVoice) {
      onUpdateConfig({ onlineTtsVoice: trimmed });
    }
  };

  return (
    <SettingsConfigurationGroup title="语音模型来源" icon={Cloud} cardClassName="p-0">
      <div className="settings-general-row">
        <div>
          <h4>语音识别来源（STT）</h4>
          <p>可选本地离线识别，或切换为供应商里标记「语音识别」的在线 API 模型。</p>
        </div>
        <div className="settings-segmented" role="group" aria-label="语音识别来源">
          <button
            type="button"
            aria-pressed={config.sttMode === "local"}
            className={config.sttMode === "local" ? "active" : undefined}
            onClick={() => onUpdateConfig({ sttMode: "local" })}
          >
            本地模型
          </button>
          <button
            type="button"
            aria-pressed={config.sttMode === "online"}
            className={config.sttMode === "online" ? "active" : undefined}
            onClick={() => {
              const first = onlineSttModels[0];
              onUpdateConfig({
                sttMode: "online",
                ...(config.onlineSttModel === null && first !== undefined
                  ? { onlineSttModel: { modelId: first.modelId, providerId: first.providerId } }
                  : {}),
              });
            }}
          >
            在线模型
          </button>
        </div>
      </div>

      {config.sttMode === "online" ? (
        <div className="voice-online-subrow">
          {onlineSttModels.length > 0 ? (
            <div className="voice-online-subrow__field">
              <span className="voice-online-subrow__label">识别模型</span>
              <Select
                value={selectedSttKey}
                onValueChange={(value) => {
                  const matched = findModelByKey(onlineSttModels, value);
                  if (matched !== null) {
                    onUpdateConfig({
                      onlineSttModel: { modelId: matched.modelId, providerId: matched.providerId },
                    });
                  }
                }}
              >
                <SelectTrigger aria-label="选择在线语音识别模型" className="min-w-[240px] flex-1">
                  <SelectValue placeholder="请选择供应商下的语音识别模型" />
                </SelectTrigger>
                <SelectContent align="start">
                  {onlineSttModels.map((model) => (
                    <SelectItem key={modelRefKey(model)} value={modelRefKey(model)}>
                      {model.providerName} · {model.displayName || model.modelId}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>
          ) : (
            <div className="voice-online-empty">
              <span>尚未在供应商中配置用途为「语音识别」的模型（需 OpenAI 兼容协议）。</span>
              {onOpenModelSettings !== undefined ? (
                <button type="button" className="settings-secondary-button" onClick={onOpenModelSettings}>
                  <Settings2 aria-hidden="true" size={14} />
                  去模型配置添加
                </button>
              ) : null}
            </div>
          )}
        </div>
      ) : null}

      <div className="settings-general-row border-t border-[var(--settings-row-divider)]">
        <div>
          <h4>语音合成来源（TTS）</h4>
          <p>可选本地音色模型，或切换为供应商里标记「语音合成」的在线音色模型。</p>
        </div>
        <div className="settings-segmented" role="group" aria-label="语音合成来源">
          <button
            type="button"
            aria-pressed={config.ttsMode === "local"}
            className={config.ttsMode === "local" ? "active" : undefined}
            onClick={() => onUpdateConfig({ ttsMode: "local" })}
          >
            本地模型
          </button>
          <button
            type="button"
            aria-pressed={config.ttsMode === "online"}
            className={config.ttsMode === "online" ? "active" : undefined}
            onClick={() => {
              const first = onlineTtsModels[0];
              onUpdateConfig({
                ttsMode: "online",
                ...(config.onlineTtsModel === null && first !== undefined
                  ? { onlineTtsModel: { modelId: first.modelId, providerId: first.providerId } }
                  : {}),
              });
            }}
          >
            在线模型
          </button>
        </div>
      </div>

      {config.ttsMode === "online" ? (
        <div className="voice-online-subrow">
          {onlineTtsModels.length > 0 ? (
            <>
              <div className="voice-online-subrow__field">
                <span className="voice-online-subrow__label">合成模型</span>
                <Select
                  value={selectedTtsKey}
                  onValueChange={(value) => {
                    const matched = findModelByKey(onlineTtsModels, value);
                    if (matched !== null) {
                      onUpdateConfig({
                        onlineTtsModel: { modelId: matched.modelId, providerId: matched.providerId },
                      });
                    }
                  }}
                >
                  <SelectTrigger aria-label="选择在线语音合成模型" className="min-w-[240px] flex-1">
                    <SelectValue placeholder="请选择供应商下的语音合成模型" />
                  </SelectTrigger>
                  <SelectContent align="start">
                    {onlineTtsModels.map((model) => (
                      <SelectItem key={modelRefKey(model)} value={modelRefKey(model)}>
                        {model.providerName} · {model.displayName || model.modelId}
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              </div>

              <div className="voice-online-subrow__field">
                <label className="voice-online-subrow__label" htmlFor="voice-online-tts-voice">
                  在线音色
                </label>
                <input
                  id="voice-online-tts-voice"
                  aria-label="在线音色名称"
                  className="voice-online-voice-input"
                  placeholder="例如 alloy、nova 或厂商自定义 voice"
                  value={voiceInputValue}
                  onBlur={commitVoiceDraft}
                  onChange={(event) => setEditingVoice(event.target.value)}
                  onKeyDown={(event) => {
                    if (event.key === "Enter") {
                      event.preventDefault();
                      commitVoiceDraft();
                    }
                  }}
                />
                <button
                  type="button"
                  className="settings-secondary-button"
                  disabled={selectedTtsKey === ""}
                  onClick={() => onAuditionOnline(voiceInputValue.trim() || "alloy")}
                >
                  {auditioningOnline === "synthesizing" ? (
                    <Spinner aria-hidden="true" size={14} />
                  ) : auditioningOnline === "playing" ? (
                    <Square aria-hidden="true" size={14} />
                  ) : (
                    <Volume2 aria-hidden="true" size={14} />
                  )}
                  {auditioningOnline === "playing" ? "停止试听" : auditioningOnline === "synthesizing" ? "合成中…" : "试听"}
                </button>
              </div>

              <div className="voice-online-chips" role="group" aria-label="常用在线音色">
                {ONLINE_TTS_VOICE_PRESETS.map((preset) => (
                  <button
                    key={preset}
                    type="button"
                    aria-pressed={voiceInputValue.trim() === preset}
                    className="settings-model-capability-chip"
                    data-active={voiceInputValue.trim() === preset}
                    onClick={() => {
                      setEditingVoice(null);
                      onUpdateConfig({ onlineTtsVoice: preset });
                    }}
                  >
                    {preset}
                  </button>
                ))}
              </div>
            </>
          ) : (
            <div className="voice-online-empty">
              <span>尚未在供应商中配置用途为「语音合成」的模型（需 OpenAI 兼容协议）。</span>
              {onOpenModelSettings !== undefined ? (
                <button type="button" className="settings-secondary-button" onClick={onOpenModelSettings}>
                  <Settings2 aria-hidden="true" size={14} />
                  去模型配置添加
                </button>
              ) : null}
            </div>
          )}
        </div>
      ) : null}
    </SettingsConfigurationGroup>
  );
}
