import { useCallback, useEffect, useMemo, useRef, useState, type ReactElement } from "react";
import { AudioLines, Mic, SlidersHorizontal, Volume2 } from "lucide-react";
import {
  DEFAULT_VOICE_CONFIGURATION,
  isSpeechToTextModel,
  isTextToSpeechModel,
  type ModelProfile,
  type VoiceConfiguration,
  type VoiceCustomModelImportInput,
  type VoiceModelId,
  type VoicePreset,
  type VoiceRuntimeStatus,
} from "@agent/protocol";
import { getUserErrorMessage, type AgentClient } from "@agent/client";
import { loadModelStatus } from "@agent/client";
import { createStreamingAudioPlayer, type StreamingAudioPlayerHandle } from "../../voice/streaming-audio-player.js";
import { SettingsConfigurationGroup } from "../components/settings-configuration-card.js";
import { SettingsLoadingView } from "../components/settings-loading-view.js";
import { SettingsSectionHeader } from "../components/settings-section-header.js";
import { useErrorMessageToast } from "../../../shared/ui/use-error-message-toast.js";
import { getSettingsSnapshot, patchSettingsSnapshot } from "../settings-snapshot-cache.js";
import { VoiceCustomImportDialog } from "./voice-custom-import-dialog.js";
import { VoiceModelCatalogGroup } from "./voice-model-catalog-card.js";
import { VoiceOnlineModelSection } from "./voice-online-model-section.js";
import { VoicePresetGallery } from "./voice-preset-gallery.js";

const ONLINE_AUDITION_ID = "__online_tts__";

const SPEED_OPTIONS = [0.85, 1.0, 1.05, 1.25] as const;

const TTS_MODEL_SHORT_LABELS: Partial<Record<VoiceModelId, string>> = {
  "matcha-icefall-zh-en": "Matcha v2",
  "vits-melo-tts-zh-en": "MeloTTS",
  "vits-zh-ll": "VITS 中文",
  "vits-vctk-en": "VITS 英语",
  "piper-huayan-lessac": "Piper 中英",
  "moss-tts-nano": "MOSS-TTS-Nano",
  "qwen3-tts-0.6b-customvoice": "Qwen3-TTS",
};

const SILENCE_SPEED_OPTIONS = [
  { label: "极速", ms: 200 },
  { label: "均衡", ms: 280 },
  { label: "从容", ms: 480 },
] as const;

function nearestSilenceMs(currentMs: number): number {
  let best: number = SILENCE_SPEED_OPTIONS[0].ms;
  let bestDistance = Math.abs(currentMs - best);
  for (const option of SILENCE_SPEED_OPTIONS) {
    const distance = Math.abs(currentMs - option.ms);
    if (distance < bestDistance) {
      best = option.ms;
      bestDistance = distance;
    }
  }
  return best;
}

function auditionTextForVoice(voice: VoicePreset): string {
  switch (voice.language) {
    case "zh":
      return "你好，我是你的本地语音助手，说话自然流畅，随时都可以打断我。";
    case "en":
      return "Hello, I am your local voice assistant. Feel free to interrupt me anytime.";
    case "bilingual":
      return "你好，我是 Aster，支持中文和 English 自然混读，随时都可以打断我。";
  }
}

export function VoiceSettings({
  agentClient,
  onOpenModelSettings,
}: {
  agentClient: AgentClient;
  onOpenModelSettings?: () => void;
}): ReactElement {
  const cached = getSettingsSnapshot(agentClient).voice;
  const [config, setConfig] = useState<VoiceConfiguration>(
    () => cached?.configuration ?? DEFAULT_VOICE_CONFIGURATION,
  );
  const [status, setStatus] = useState<VoiceRuntimeStatus | null>(() => cached?.status ?? null);
  const [providerModels, setProviderModels] = useState<readonly ModelProfile[]>([]);
  const [loading, setLoading] = useState(cached === undefined);
  const [busyModelId, setBusyModelId] = useState<VoiceModelId | null>(null);
  const [customImportKind, setCustomImportKind] = useState<"stt" | "tts" | null>(null);
  const [importingCustom, setImportingCustom] = useState(false);
  const [auditionVoiceId, setAuditionVoiceId] = useState<string | null>(null);
  const [auditionState, setAuditionState] = useState<"idle" | "synthesizing" | "playing">("idle");
  const [auditionLevel, setAuditionLevel] = useState(0);
  const [error, setError] = useState<string | null>(null);
  const clearError = useCallback(() => setError(null), []);
  useErrorMessageToast(error, clearError, "voice-settings");
  const playerRef = useRef<StreamingAudioPlayerHandle | null>(null);
  const auditionEpochRef = useRef(0);
  const auditionReceivedAudioRef = useRef(false);
  const configRef = useRef(config);
  const statusRef = useRef(status);
  useEffect(() => {
    configRef.current = config;
    statusRef.current = status;
  }, [config, status]);

  useEffect(() => {
    let disposed = false;
    void loadModelStatus(agentClient).then(
      (modelStatus) => {
        if (!disposed) setProviderModels(modelStatus.models);
      },
      () => undefined,
    );
    void Promise.all([
      agentClient.getVoiceConfiguration(),
      agentClient.getVoiceStatus(),
    ]).then(
      ([nextConfig, nextStatus]) => {
        if (disposed) return;
        patchSettingsSnapshot(agentClient, {
          voice: { configuration: nextConfig, status: nextStatus },
        });
        setConfig(nextConfig);
        setStatus(nextStatus);
        setError(null);
        setLoading(false);
      },
      (loadError: unknown) => {
        if (disposed) return;
        setError(getUserErrorMessage(loadError, "无法加载语音设置"));
        setLoading(false);
      },
    );
    return () => {
      disposed = true;
    };
  }, [agentClient]);

  useEffect(() => {
    const player = createStreamingAudioPlayer({
      onOutputLevel: setAuditionLevel,
      onPlaybackChange: (playing) => {
        if (playing) {
          setAuditionState("playing");
        } else {
          setAuditionVoiceId(null);
          setAuditionState("idle");
          setAuditionLevel(0);
        }
      },
    });
    playerRef.current = player;

    const unsubscribe = agentClient.onVoiceEvent((event) => {
      if (event.type === "models.updated") {
        setStatus((current) => {
          if (current === null) return current;
          const nextStatus = { ...current, models: event.models };
          patchSettingsSnapshot(agentClient, {
            voice: { configuration: configRef.current, status: nextStatus },
          });
          return nextStatus;
        });
      } else if (event.type === "download.progress") {
        setStatus((current) => {
          if (current === null) return current;
          const nextStatus = {
            ...current,
            models: current.models.map((entry) =>
              entry.id === event.modelId
                ? {
                    ...entry,
                    downloadedBytes: event.downloadedBytes,
                    error: event.error === undefined ? entry.error : event.error,
                    state: event.state,
                    totalBytes: event.totalBytes,
                  }
                : entry,
            ),
          };
          patchSettingsSnapshot(agentClient, {
            voice: { configuration: configRef.current, status: nextStatus },
          });
          return nextStatus;
        });
      } else if (event.type === "configuration.updated") {
        setConfig(event.configuration);
        if (statusRef.current !== null) {
          patchSettingsSnapshot(agentClient, {
            voice: { configuration: event.configuration, status: statusRef.current },
          });
        }
      } else if (event.type === "tts.audio" && event.epoch === auditionEpochRef.current) {
        auditionReceivedAudioRef.current = true;
        void player.enqueuePcm16(event.pcm16Base64, event.sampleRate).catch((playError: unknown) => {
          if (event.epoch !== auditionEpochRef.current) return;
          setAuditionVoiceId(null);
          setAuditionState("idle");
          setAuditionLevel(0);
          setError(getUserErrorMessage(playError, "音色试听播放失败"));
        });
      } else if (event.type === "tts.done" && event.epoch === auditionEpochRef.current) {
        if (!auditionReceivedAudioRef.current && !player.isPlaying()) {
          setError(previous => previous ?? "该音色未生成可播放的音频。");
          setAuditionVoiceId(null);
          setAuditionState("idle");
          setAuditionLevel(0);
        }
      } else if (event.type === "error" && (event.epoch === undefined || event.epoch === auditionEpochRef.current)) {
        setAuditionVoiceId(null);
        setAuditionState("idle");
        setAuditionLevel(0);
        setError(event.message);
      }
    });

    return () => {
      unsubscribe();
      player.dispose();
      playerRef.current = null;
    };
  }, [agentClient]);

  const updateConfiguration = useCallback(async (patch: Partial<VoiceConfiguration>): Promise<void> => {
    const next = { ...config, ...patch };
    setConfig(next);
    try {
      const saved = await agentClient.saveVoiceConfiguration(next);
      setConfig(saved);
      if (statusRef.current !== null) {
        patchSettingsSnapshot(agentClient, {
          voice: { configuration: saved, status: statusRef.current },
        });
      }
      setError(null);
    } catch (saveError) {
      setError(getUserErrorMessage(saveError, "保存语音设置失败"));
    }
  }, [agentClient, config]);

  const activeTtsModel = useMemo(
    () => (status?.models ?? []).find((model) => model.id === config.activeTtsModelId) ?? null,
    [config.activeTtsModelId, status?.models],
  );

  const installedTtsModels = useMemo(
    () =>
      (status?.models ?? []).filter(
        (model) => model.kind === "tts" && model.state === "installed" && model.voices.length > 0,
      ),
    [status?.models],
  );

  const allVoices = useMemo<VoicePreset[]>(() => {
    if (installedTtsModels.length > 0) {
      const sortedModels = [...installedTtsModels].sort((left, right) => {
        if (left.id === config.activeTtsModelId) return -1;
        if (right.id === config.activeTtsModelId) return 1;
        return 0;
      });
      const hasEnglishCompanion = sortedModels.some(model => model.id === "vits-vctk-en" || model.id === "vits-melo-tts-zh-en");
      const hasChineseCompanion = sortedModels.some(model => model.id === "vits-zh-ll");
      return sortedModels.flatMap(model => (model.id === "vits-zh-ll" && hasEnglishCompanion) || (model.id === "vits-vctk-en" && hasChineseCompanion)
        ? model.voices.map(voice => ({ ...voice, language: "bilingual" as const }))
        : model.voices);
    }
    const models = status?.models ?? [];
    if (activeTtsModel !== null && activeTtsModel.voices.length > 0) return activeTtsModel.voices;
    return models.flatMap((model) => (model.kind === "tts" ? model.voices : []));
  }, [activeTtsModel, config.activeTtsModelId, installedTtsModels, status?.models]);

  const hasAnyInstalledTts = installedTtsModels.length > 0;
  const modelShortLabels = useMemo(() => {
    const labels: Partial<Record<VoiceModelId, string>> = { ...TTS_MODEL_SHORT_LABELS };
    for (const model of status?.models ?? []) {
      if (model.kind === "tts" && labels[model.id] === undefined) {
        labels[model.id] = model.name;
      }
    }
    return labels;
  }, [status?.models]);
  const meloModel = useMemo(
    () => (status?.models ?? []).find((model) => model.id === "vits-melo-tts-zh-en") ?? null,
    [status?.models],
  );
  const vctk = status?.models.find(model => model.id === "vits-vctk-en");
  const vitsSelected = activeTtsModel?.id === "vits-zh-ll";
  const upgradeId = vitsSelected ? "vits-vctk-en" : "vits-melo-tts-zh-en";
  const upgradeModel = vitsSelected ? vctk : meloModel;
  const needsBilingualUpgrade =
    activeTtsModel !== null && !activeTtsModel.languages.includes("English");

  const stopAudition = useCallback(async (): Promise<void> => {
    const cancelEpoch = Math.max(auditionEpochRef.current + 1, Date.now());
    auditionEpochRef.current = cancelEpoch;
    playerRef.current?.stopAll();
    setAuditionVoiceId(null);
    setAuditionState("idle");
    setAuditionLevel(0);
    await agentClient.cancelVoiceTts({ epoch: cancelEpoch }).catch(() => undefined);
  }, [agentClient]);

  const handleAuditionVoice = async (voice: VoicePreset): Promise<void> => {
    if (auditionVoiceId === voice.id) {
      await stopAudition();
      return;
    }
    const voiceModel = (status?.models ?? []).find((model) => model.id === voice.modelId) ?? null;
    if (voiceModel?.state !== "installed") {
      setError("请先下载或导入该音色所属的语音合成（TTS）模型，再试听音色。");
      return;
    }

    const cancelEpoch = auditionVoiceId !== null ? Math.max(auditionEpochRef.current + 1, Date.now()) : null;
    const speakEpoch = Math.max((cancelEpoch ?? auditionEpochRef.current) + 1, Date.now());
    auditionEpochRef.current = speakEpoch;
    playerRef.current?.stopAll();
    if (cancelEpoch !== null) {
      await agentClient.cancelVoiceTts({ epoch: cancelEpoch }).catch(() => undefined);
      if (auditionEpochRef.current !== speakEpoch) return;
    }

    void playerRef.current?.warmUp?.().catch(() => undefined);
    auditionReceivedAudioRef.current = false;
    setError(null);
    setAuditionVoiceId(voice.id);
    setAuditionState("synthesizing");
    setAuditionLevel(0);
    try {
      await agentClient.speakVoice({
        epoch: speakEpoch,
        sequence: 0,
        speed: config.speechSpeed,
        text: voice.modelId === "vits-zh-ll" && (vctk?.state === "installed" || meloModel?.state === "installed")
          ? "今天下午三点开会，please bring the report。我们到时见。" : auditionTextForVoice(voice),
        voiceId: voice.id,
      });
    } catch (speakError) {
      if (auditionEpochRef.current !== speakEpoch) return;
      setAuditionVoiceId(null);
      setAuditionState("idle");
      setAuditionLevel(0);
      setError(getUserErrorMessage(speakError, "音色试听失败"));
    }
  };

  const handleAuditionOnline = async (voiceOverride?: string): Promise<void> => {
    if (auditionVoiceId === ONLINE_AUDITION_ID) {
      await stopAudition();
      return;
    }
    if (config.onlineTtsModel === null) {
      setError("请先在下方选择一个在线语音合成（TTS）模型。");
      return;
    }
    const voiceName = (voiceOverride ?? config.onlineTtsVoice).trim() || "alloy";
    if (voiceName !== config.onlineTtsVoice) {
      await updateConfiguration({ onlineTtsVoice: voiceName });
    }
    const cancelEpoch = auditionVoiceId !== null ? Math.max(auditionEpochRef.current + 1, Date.now()) : null;
    const speakEpoch = Math.max((cancelEpoch ?? auditionEpochRef.current) + 1, Date.now());
    auditionEpochRef.current = speakEpoch;
    playerRef.current?.stopAll();
    if (cancelEpoch !== null) {
      await agentClient.cancelVoiceTts({ epoch: cancelEpoch }).catch(() => undefined);
      if (auditionEpochRef.current !== speakEpoch) return;
    }
    void playerRef.current?.warmUp?.().catch(() => undefined);
    auditionReceivedAudioRef.current = false;
    setError(null);
    setAuditionVoiceId(ONLINE_AUDITION_ID);
    setAuditionState("synthesizing");
    setAuditionLevel(0);
    try {
      await agentClient.speakVoice({
        epoch: speakEpoch,
        sequence: 0,
        speed: config.speechSpeed,
        text: "你好，这是在线语音合成试听效果。Hello, online speech preview.",
        voiceId: voiceName,
      });
    } catch (speakError) {
      if (auditionEpochRef.current === speakEpoch) {
        setAuditionVoiceId(null);
        setAuditionState("idle");
        setAuditionLevel(0);
      }
      setError(getUserErrorMessage(speakError, "在线音色试听失败"));
    }
  };

  const runModelAction = async (modelId: VoiceModelId, action: () => Promise<VoiceRuntimeStatus | null>): Promise<void> => {
    setBusyModelId(modelId);
    setError(null);
    try {
      const next = await action();
      if (next !== null) {
        setStatus(next);
        patchSettingsSnapshot(agentClient, {
          voice: { configuration: configRef.current, status: next },
        });
      }
    } catch (actionError) {
      setError(getUserErrorMessage(actionError, "语音模型操作失败"));
    } finally {
      setBusyModelId(null);
    }
  };

  const handleImportCustomModel = async (input: VoiceCustomModelImportInput): Promise<void> => {
    setImportingCustom(true);
    setError(null);
    try {
      const next = await agentClient.importCustomVoiceModel(input);
      if (next !== null) {
        setStatus(next);
        patchSettingsSnapshot(agentClient, {
          voice: { configuration: configRef.current, status: next },
        });
        setCustomImportKind(null);
      }
    } catch (importError) {
      setError(getUserErrorMessage(importError, "自定义语音模型导入失败"));
    } finally {
      setImportingCustom(false);
    }
  };

  const models = status?.models ?? [];
  const sttModels = models.filter((entry) => entry.kind === "stt");
  const ttsModels = models.filter((entry) => entry.kind === "tts");
  const vadModels = models.filter((entry) => entry.kind === "vad");
  const onlineSttModels = useMemo(() => providerModels.filter(isSpeechToTextModel), [providerModels]);
  const onlineTtsModels = useMemo(() => providerModels.filter(isTextToSpeechModel), [providerModels]);
  const auditioningOnline = auditionVoiceId === ONLINE_AUDITION_ID ? auditionState : "idle";
  const sttEngine = sttModels.find(model => model.id === config.activeSttModelId)?.engine;
  const activeSilenceMs = nearestSilenceMs(config.minSilenceDurationMs);

  const handleApplyBilingualUpgrade = (): void => {
    if (vitsSelected) {
      void runModelAction(upgradeId, () => agentClient.downloadVoiceModel({ modelId: upgradeId }));
      return;
    }
    if (meloModel?.state === "installed") {
      void updateConfiguration({
        activeTtsModelId: "vits-melo-tts-zh-en",
        activeVoiceId: meloModel.voices[0]?.id ?? "melo-zh-en",
      });
      return;
    }
    void runModelAction("vits-melo-tts-zh-en", async () => {
      const next = await agentClient.downloadVoiceModel({ modelId: "vits-melo-tts-zh-en" });
      await updateConfiguration({
        activeTtsModelId: "vits-melo-tts-zh-en",
        activeVoiceId: "melo-zh-en",
      });
      return next;
    });
  };

  return (
    <SettingsSectionHeader
      eyebrow="支持纯本地离线模型与供应商在线模型 · 按需选用并随时切换"
      title="语音通话"
      bodyClassName="settings-section__body--general"
    >
      {loading ? (
        <SettingsLoadingView variant="cards" cardCount={3} label="正在加载本地语音配置…" />
      ) : (
        <div className="settings-content-reveal grid min-w-0 content-start gap-[22px]">
          {status !== null && !status.engineAvailable && config.sttMode === "local" && config.ttsMode === "local" ? (
            <p role="status" className="m-0 rounded-[var(--app-radius)] border border-[var(--app-border)] bg-[var(--app-panel-subtle)] px-3 py-2 text-[length:var(--app-font-size-auxiliary)] text-[var(--app-muted-foreground)]">
              当前环境本地语音推理引擎未就绪：{status.engineError ?? "sherpa-onnx-node 不可用"}
            </p>
          ) : null}

          <VoiceOnlineModelSection
            auditioningOnline={auditioningOnline}
            config={config}
            onlineSttModels={onlineSttModels}
            onlineTtsModels={onlineTtsModels}
            onAuditionOnline={(voiceOverride) => void handleAuditionOnline(voiceOverride)}
            {...(onOpenModelSettings === undefined ? {} : { onOpenModelSettings })}
            onUpdateConfig={(patch) => void updateConfiguration(patch)}
          />

          <SettingsConfigurationGroup title="交互与音色" icon={SlidersHorizontal} cardClassName="p-0">
        <div className="settings-general-row">
          <div>
            <h4>自动语音播报回复</h4>
            <p>语音对话模式下，助手回复按句流式切分后立即本地合成播报。</p>
          </div>
          <label className="settings-switch">
            <input
              aria-label="自动语音播报回复"
              type="checkbox"
              checked={config.autoSpeakReplies}
              onChange={(event) => void updateConfiguration({ autoSpeakReplies: event.target.checked })}
            />
            <span aria-hidden="true" />
          </label>
        </div>

        <div className="settings-general-row">
          <div>
            <h4>语音打断与语速控制 · 随时开口秒打断</h4>
            <p>结合硬件回声消除与本地 VAD，播报期间开口即停播；关闭则仅手动点打断。</p>
          </div>
          <label className="settings-switch">
            <input
              aria-label="随时开口打断"
              type="checkbox"
              checked={config.bargeInEnabled}
              onChange={(event) => void updateConfiguration({ bargeInEnabled: event.target.checked })}
            />
            <span aria-hidden="true" />
          </label>
        </div>

        <div className="settings-general-row">
          <div>
            <h4>打断时同步停止模型本轮生成</h4>
            <p>插话打断播报后，自动取消还在运行中的回复与工具调用，直接聆听新指令。</p>
          </div>
          <label className="settings-switch">
            <input
              aria-label="打断时停止模型生成"
              type="checkbox"
              checked={config.autoInterruptRunOnBargeIn}
              onChange={(event) => void updateConfiguration({ autoInterruptRunOnBargeIn: event.target.checked })}
            />
            <span aria-hidden="true" />
          </label>
        </div>

        {config.ttsMode === "local" ? (
          <VoicePresetGallery
            voices={allVoices}
            activeVoiceId={config.activeVoiceId}
            activeTtsModelName={activeTtsModel?.name ?? null}
            installedTtsCount={installedTtsModels.length}
            modelShortLabels={modelShortLabels}
            ttsInstalled={hasAnyInstalledTts}
            auditionVoiceId={auditionVoiceId}
            auditionState={auditionState}
            auditionLevel={auditionLevel}
            {...(needsBilingualUpgrade
              ? {
                  bilingualUpgrade: {
                    vitsCompanion: vitsSelected,
                    meloInstalled: meloModel?.state === "installed",
                    busy: busyModelId === upgradeId,
                    downloading:
                      upgradeModel?.state === "downloading" || upgradeModel?.state === "extracting",
                    installed: upgradeModel?.state === "installed",
                    onApply: handleApplyBilingualUpgrade,
                  },
                }
              : {})}
            onSelectVoice={(voice) => {
              if (auditionVoiceId !== null) {
                void stopAudition();
              }
              void updateConfiguration({
                activeVoiceId: voice.id,
                activeTtsModelId: voice.modelId,
              });
            }}
            onAuditionVoice={(voice) => void handleAuditionVoice(voice)}
          />
        ) : null}

        {(sttEngine === "sense-voice" || sttEngine === "whisper" || config.sttMode === "online") && (
          <div className="settings-general-row">
            <div><h4>识别语言</h4><p>中英混说用自动。短句常被听成另一种语言时，可以指定主要语言。</p></div>
            <div className="settings-segmented" role="group" aria-label="识别语言">
              {([["auto", "自动"], ["zh", "中文"], ["en", "英语"]] as const).map(([value, label]) => (
                <button key={value} type="button" aria-pressed={config.recognitionLanguage === value}
                  className={config.recognitionLanguage === value ? "active" : undefined}
                  onClick={() => void updateConfiguration({ recognitionLanguage: value })}>{label}</button>
              ))}
            </div>
          </div>
        )}
        <div className="settings-general-row">
          <div><h4>停顿多久发送</h4><p>停顿期间继续说，前后两段会合成一条消息。</p></div>
          <div className="settings-segmented" role="group" aria-label="停顿多久发送">
            {([500, 1500, 2000] as const).map(ms => (
              <button key={ms} type="button" aria-pressed={config.turnPauseMs === ms}
                className={config.turnPauseMs === ms ? "active" : undefined}
                onClick={() => void updateConfiguration({ turnPauseMs: ms })}>{ms / 1000} 秒</button>
            ))}
          </div>
        </div>
        <div className="settings-general-row border-t border-[var(--settings-row-divider)]">
          <div>
            <h4>识别分句</h4>
            <p>决定识别器多快确认一小段转写。整条消息按上方的停顿时间发送。</p>
          </div>
          <div className="settings-segmented" role="group" aria-label="识别分句">
            {SILENCE_SPEED_OPTIONS.map((option) => (
              <button
                key={option.label}
                type="button"
                aria-pressed={activeSilenceMs === option.ms}
                className={activeSilenceMs === option.ms ? "active" : undefined}
                onClick={() => void updateConfiguration({ minSilenceDurationMs: option.ms })}
              >
                {option.label}
              </button>
            ))}
          </div>
        </div>

        <div className="settings-general-row border-t border-[var(--settings-row-divider)]">
          <div>
            <h4>播报语速</h4>
            <p>略快语速（如 1.05x）可让对话节奏更紧凑。</p>
          </div>
          <div className="settings-segmented" role="group" aria-label="播报语速">
            {SPEED_OPTIONS.map((speed) => (
              <button
                key={speed}
                type="button"
                aria-pressed={Math.abs(config.speechSpeed - speed) < 0.01}
                className={Math.abs(config.speechSpeed - speed) < 0.01 ? "active" : undefined}
                onClick={() => void updateConfiguration({ speechSpeed: speed })}
              >
                {speed === 1 ? "1.0x" : `${speed}x`}
              </button>
            ))}
          </div>
        </div>
      </SettingsConfigurationGroup>

      <VoiceModelCatalogGroup
        title="语音识别模型（STT · 推荐默认 SenseVoice，可展开或自由导入）"
        icon={Mic}
        kind="stt"
        models={sttModels}
        activeModelId={config.activeSttModelId}
        busyModelId={busyModelId}
        onActivate={(modelId) => void updateConfiguration({ activeSttModelId: modelId })}
        onDownload={(modelId) => void runModelAction(modelId, () => agentClient.downloadVoiceModel({ modelId }))}
        onCancelDownload={(modelId) => void runModelAction(modelId, () => agentClient.cancelVoiceDownload({ modelId }))}
        onDelete={(modelId) => void runModelAction(modelId, () => agentClient.deleteVoiceModel({ modelId }))}
        onImport={(modelId, sourceMode) =>
          void runModelAction(modelId, () =>
            agentClient.importVoiceModel({
              modelId,
              ...(sourceMode === undefined ? {} : { sourceMode }),
            }),
          )
        }
        onOpenCustomImport={() => setCustomImportKind("stt")}
      />

      <VoiceModelCatalogGroup
        title="语音合成与音色模型（TTS · 默认推荐 Matcha v2 / MeloTTS）"
        icon={Volume2}
        kind="tts"
        models={ttsModels}
        activeModelId={config.activeTtsModelId}
        busyModelId={busyModelId}
        onActivate={(modelId) => {
          const entry = ttsModels.find((model) => model.id === modelId);
          const keepsVoice = entry?.voices.some((voice) => voice.id === config.activeVoiceId) ?? false;
          const fallbackVoiceId = keepsVoice ? config.activeVoiceId : (entry?.voices[0]?.id ?? config.activeVoiceId);
          void updateConfiguration({ activeTtsModelId: modelId, activeVoiceId: fallbackVoiceId });
        }}
        onDownload={(modelId) => void runModelAction(modelId, () => agentClient.downloadVoiceModel({ modelId }))}
        onCancelDownload={(modelId) => void runModelAction(modelId, () => agentClient.cancelVoiceDownload({ modelId }))}
        onDelete={(modelId) => void runModelAction(modelId, () => agentClient.deleteVoiceModel({ modelId }))}
        onImport={(modelId, sourceMode) =>
          void runModelAction(modelId, () =>
            agentClient.importVoiceModel({
              modelId,
              ...(sourceMode === undefined ? {} : { sourceMode }),
            }),
          )
        }
        onOpenCustomImport={() => setCustomImportKind("tts")}
      />

      <VoiceModelCatalogGroup
        title="人声活动检测（VAD · 秒级打断基础）"
        icon={AudioLines}
        kind="vad"
        models={vadModels}
        activeModelId={null}
        busyModelId={busyModelId}
        onActivate={() => undefined}
        onDownload={(modelId) => void runModelAction(modelId, () => agentClient.downloadVoiceModel({ modelId }))}
        onCancelDownload={(modelId) => void runModelAction(modelId, () => agentClient.cancelVoiceDownload({ modelId }))}
        onDelete={(modelId) => void runModelAction(modelId, () => agentClient.deleteVoiceModel({ modelId }))}
        onImport={(modelId, sourceMode) =>
          void runModelAction(modelId, () =>
            agentClient.importVoiceModel({
              modelId,
              ...(sourceMode === undefined ? {} : { sourceMode }),
            }),
          )
        }
      />

      <VoiceCustomImportDialog
        open={customImportKind !== null}
        initialKind={customImportKind ?? "tts"}
        busy={importingCustom}
        onClose={() => setCustomImportKind(null)}
        onImport={handleImportCustomModel}
      />
        </div>
      )}
    </SettingsSectionHeader>
  );
}
