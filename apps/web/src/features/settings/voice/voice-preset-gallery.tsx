import { Fragment, useMemo, type ReactElement } from "react";
import { Play, Square } from "lucide-react";
import type { VoicePreset } from "@agent/protocol";
import {
  Badge,
  Select,
  SelectContent,
  SelectGroup,
  SelectGroupLabel,
  SelectItem,
  SelectSeparator,
  SelectTrigger,
  SelectValue,
} from "@agent/ui";
import { VoiceLevelBars } from "../../voice/voice-level-bars.js";

function voiceLanguageLabel(language: VoicePreset["language"]): string {
  switch (language) {
    case "zh":
      return "中文";
    case "en":
      return "English";
    case "bilingual":
      return "中英双语";
  }
}

type VoiceGroup = {
  modelId: VoicePreset["modelId"];
  voices: VoicePreset[];
};

export function VoicePresetGallery({
  voices,
  activeVoiceId,
  activeTtsModelName,
  installedTtsCount = 0,
  modelShortLabels,
  ttsInstalled,
  auditionVoiceId,
  auditionState,
  auditionLevel,
  bilingualUpgrade,
  onSelectVoice,
  onAuditionVoice,
}: {
  voices: readonly VoicePreset[];
  activeVoiceId: string;
  activeTtsModelName: string | null;
  installedTtsCount?: number;
  modelShortLabels?: Partial<Record<VoicePreset["modelId"], string>>;
  ttsInstalled: boolean;
  auditionVoiceId: string | null;
  auditionState: "idle" | "synthesizing" | "playing";
  auditionLevel: number;
  bilingualUpgrade?: {
    vitsCompanion: boolean;
    meloInstalled: boolean;
    installed: boolean;
    downloading: boolean;
    busy: boolean;
    onApply: () => void;
  };
  onSelectVoice: (voice: VoicePreset) => void;
  onAuditionVoice: (voice: VoicePreset) => void;
}): ReactElement {
  const selectedVoice = useMemo(
    () => voices.find((voice) => voice.id === activeVoiceId) ?? voices[0] ?? null,
    [activeVoiceId, voices],
  );

  const voiceGroups = useMemo<VoiceGroup[]>(() => {
    const groups: VoiceGroup[] = [];
    for (const voice of voices) {
      const existing = groups.find((group) => group.modelId === voice.modelId);
      if (existing !== undefined) {
        existing.voices.push(voice);
      } else {
        groups.push({ modelId: voice.modelId, voices: [voice] });
      }
    }
    return groups;
  }, [voices]);

  const isAuditioning = selectedVoice !== null && auditionVoiceId === selectedVoice.id;
  const isSynthesizing = isAuditioning && auditionState === "synthesizing";
  const isPlaying = isAuditioning && auditionState === "playing";
  const selectedModelLabel = selectedVoice !== null ? modelShortLabels?.[selectedVoice.modelId] : undefined;

  return (
    <div className="border-t border-[var(--settings-row-divider)]">
      <div className="settings-general-row">
        <div>
          <h4>播报音色</h4>
          <p>
            {installedTtsCount > 1
              ? `已汇总 ${installedTtsCount} 个已安装模型的全部 ${voices.length} 种音色，切换音色自动匹配对应模型。`
              : activeTtsModelName !== null
                ? `当前音色模型：${activeTtsModelName}。`
                : "从已配置的本地 TTS 模型中选择播报音色。"}
          </p>
        </div>

        <Select
          value={selectedVoice?.id ?? ""}
          disabled={voices.length === 0}
          onValueChange={(nextVoiceId) => {
            const matched = voices.find((item) => item.id === nextVoiceId);
            if (matched !== undefined) onSelectVoice(matched);
          }}
        >
          <SelectTrigger aria-label="选择播报音色" className="w-[260px] max-w-full shrink-0">
            <SelectValue placeholder="暂无可用音色" />
          </SelectTrigger>
          <SelectContent align="end">
            {voiceGroups.length > 1
              ? voiceGroups.map((group, groupIndex) => (
                  <Fragment key={group.modelId}>
                    {groupIndex > 0 ? <SelectSeparator /> : null}
                    <SelectGroup>
                      <SelectGroupLabel>{modelShortLabels?.[group.modelId] ?? group.modelId}</SelectGroupLabel>
                      {group.voices.map((voice) => (
                        <SelectItem key={voice.id} value={voice.id}>
                          {`${voice.name} · ${voiceLanguageLabel(voice.language)}`}
                        </SelectItem>
                      ))}
                    </SelectGroup>
                  </Fragment>
                ))
              : voices.map((voice) => (
                  <SelectItem key={voice.id} value={voice.id}>
                    {`${voice.name} · ${voiceLanguageLabel(voice.language)}`}
                  </SelectItem>
                ))}
          </SelectContent>
        </Select>
      </div>

      <div className="space-y-2.5 px-[18px] pb-[14px]">
        <div
          data-voice-audition-panel=""
          data-voice-auditioning={isAuditioning ? "true" : "false"}
          className={`rounded-[var(--app-radius)] border px-3.5 py-3 transition-colors ${
            isAuditioning
              ? "border-[var(--app-accent)] bg-[var(--app-accent)]/6"
              : "border-[var(--app-border)] bg-[var(--app-panel-subtle)]"
          }`}
        >
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div className="min-w-0 flex-1 space-y-1.5">
              <div className="flex flex-wrap items-center gap-1.5">
                <span className="text-[length:var(--app-font-size-body)] font-medium text-[var(--app-foreground)]">
                  {selectedVoice?.name ?? "未选择音色"}
                </span>
                {selectedVoice !== null ? (
                  <Badge tone="neutral" className="shrink-0">
                    {voiceLanguageLabel(selectedVoice.language)}
                  </Badge>
                ) : null}
                {selectedModelLabel !== undefined ? (
                  <Badge tone="neutral" className="shrink-0">
                    {selectedModelLabel}
                  </Badge>
                ) : null}
              </div>

              <p className="m-0 text-[length:var(--app-font-size-auxiliary)] text-[var(--app-muted-foreground)]">
                {selectedVoice?.description ?? "请先下载或启用本地语音合成模型。"}
              </p>

              <div className="flex items-center gap-2 pt-0.5">
                <VoiceLevelBars
                  level={isPlaying ? auditionLevel : 0}
                  active={isPlaying}
                  pulse={isSynthesizing}
                  tone={isAuditioning ? "speaking" : "accent"}
                />
                <span className="truncate text-[length:var(--app-font-size-caption)] text-[var(--app-muted-foreground)]">
                  {!ttsInstalled
                    ? "安装并启用下方 TTS 模型后即可试听"
                    : isSynthesizing
                      ? "正在合成试听音频…"
                      : isPlaying
                        ? "正在试听当前音色"
                        : "选好上方音色后，点击右侧按钮即可试听"}
                </span>
              </div>
            </div>

            <button
              type="button"
              disabled={selectedVoice === null || !ttsInstalled}
              aria-label={
                selectedVoice === null
                  ? "试听音色"
                  : isAuditioning
                    ? `停止试听 ${selectedVoice.name}`
                    : `试听 ${selectedVoice.name}`
              }
              className={
                isAuditioning
                  ? "settings-primary-button inline-flex shrink-0 items-center gap-1.5 px-3 py-1.5 text-[length:var(--app-font-size-control)]"
                  : "settings-secondary-button inline-flex shrink-0 items-center gap-1.5 px-3 py-1.5 text-[length:var(--app-font-size-control)]"
              }
              onClick={() => {
                if (selectedVoice !== null) onAuditionVoice(selectedVoice);
              }}
            >
              {isAuditioning ? (
                <>
                  <Square aria-hidden="true" size={12} />
                  停止试听
                </>
              ) : (
                <>
                  <Play aria-hidden="true" size={12} />
                  试听音色
                </>
              )}
            </button>
          </div>
        </div>

        {bilingualUpgrade !== undefined ? (
          <div
            className="flex flex-wrap items-center justify-between gap-3 rounded-[var(--app-radius)] border border-[var(--app-accent)]/30 bg-[var(--app-accent)]/6 px-3 py-2"
            role="note"
          >
            <p className="m-0 min-w-0 flex-1 text-[length:var(--app-font-size-auxiliary)] text-[var(--app-foreground)]">
              {bilingualUpgrade.vitsCompanion
                ? (bilingualUpgrade.installed ? "中英文已配对：中文用当前 VITS 声线，英文自动搭配相近的男声或女声。" : (bilingualUpgrade.meloInstalled ? "英文目前用 MeloTTS 女声。安装英语 VITS 后，男声和女声可以分别配对。" : "安装英语 VITS 后，系统会为当前中文音色搭配相近的英文声线。"))
                : bilingualUpgrade.installed
                ? "当前为纯中文音色。朗读中英混合内容时，可切换到 MeloTTS 双语音色。"
                : "当前为纯中文音色。安装 MeloTTS 后可以朗读中英混合内容。"}
            </p>
            {!(bilingualUpgrade.vitsCompanion && bilingualUpgrade.installed) && <button
              type="button"
              className="settings-primary-button shrink-0 px-2.5 py-1 text-[length:var(--app-font-size-caption)]"
              disabled={bilingualUpgrade.busy || bilingualUpgrade.downloading}
              onClick={bilingualUpgrade.onApply}
            >
              {bilingualUpgrade.downloading
                ? "正在安装中英双语…"
                : bilingualUpgrade.installed
                  ? "切换到 MeloTTS 中英极速"
                  : bilingualUpgrade.vitsCompanion ? "安装配对英文音色" : "下载并启用中英双语"}
            </button>}
          </div>
        ) : null}
      </div>
    </div>
  );
}
