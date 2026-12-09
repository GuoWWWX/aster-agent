import { describe, expect, it } from "vitest";
import {
  DEFAULT_VOICE_CONFIGURATION,
  voiceAudioChunkInputSchema,
  voiceCancelTtsInputSchema,
  voiceConfigurationSchema,
  voiceCustomModelImportInputSchema,
  voiceEventSchema,
  voiceFloatingStateSchema,
  voiceModelCatalogEntrySchema,
  voiceModelIdSchema,
  voiceModelReferenceInputSchema,
  voiceRuntimeStatusSchema,
  voiceSpeakInputSchema,
} from "./voice.js";

describe("voice protocol schemas", () => {
  it("provides strict defaults with enabled=false and parses valid runtime statuses", () => {
    expect(DEFAULT_VOICE_CONFIGURATION).toMatchObject({
      activeSttModelId: "sense-voice-small-int8",
      activeTtsModelId: "matcha-icefall-zh-en",
      activeVoiceId: "matcha-zh-en",
      autoSpeakReplies: true,
      bargeInEnabled: true,
      enabled: false,
      minSilenceDurationMs: 280,
      onlineSttModel: null,
      onlineTtsModel: null,
      onlineTtsVoice: "alloy",
      recognitionLanguage: "auto",
      sttMode: "local",
      turnPauseMs: 2_000,
      ttsMode: "local",
    });

    const onlineConfig = voiceConfigurationSchema.parse({
      onlineSttModel: { modelId: "FunAudioLLM/SenseVoiceSmall", providerId: "11111111-1111-4111-8111-111111111111" },
      onlineTtsModel: { modelId: "gpt-4o-mini-tts", providerId: "11111111-1111-4111-8111-111111111111" },
      onlineTtsVoice: "nova",
      sttMode: "online",
      ttsMode: "online",
      version: 1,
    });
    expect(onlineConfig.sttMode).toBe("online");
    expect(onlineConfig.ttsMode).toBe("online");
    expect(onlineConfig.onlineSttModel?.modelId).toBe("FunAudioLLM/SenseVoiceSmall");
    expect(onlineConfig.onlineTtsVoice).toBe("nova");

    const vitsConfig = voiceConfigurationSchema.parse({
      activeTtsModelId: "vits-zh-ll",
      activeVoiceId: "vits-ll-1",
      minSilenceDurationMs: 180,
      version: 1,
    });
    expect(vitsConfig.activeTtsModelId).toBe("vits-zh-ll");
    expect(vitsConfig.minSilenceDurationMs).toBe(180);
    expect(
      voiceConfigurationSchema.safeParse({
        ...DEFAULT_VOICE_CONFIGURATION,
        minSilenceDurationMs: 179,
      }).success,
    ).toBe(false);

    const entry = voiceModelCatalogEntrySchema.parse({
      archiveType: "onnx",
      description: "本地人声检测模型",
      downloadedBytes: 0,
      engine: "silero-vad",
      error: null,
      featured: true,
      id: "silero-vad",
      installedPath: null,
      kind: "vad",
      languages: ["multi"],
      name: "Silero VAD",
      recommended: true,
      sizeBytes: 643_854,
      source: "builtin",
      state: "not_installed",
      streaming: true,
      totalBytes: 0,
      voices: [],
    });

    expect(voiceModelIdSchema.safeParse("custom-tts-my_voice.v1").success).toBe(true);
    expect(voiceModelIdSchema.safeParse("../bad-path").success).toBe(false);
    expect(voiceModelReferenceInputSchema.parse({ modelId: "custom-tts-my_voice", sourceMode: "directory" })).toEqual({
      modelId: "custom-tts-my_voice",
      sourceMode: "directory",
    });
    expect(voiceCustomModelImportInputSchema.parse({ kind: "tts" })).toEqual({
      engine: "auto",
      kind: "tts",
      sourceMode: "directory",
    });

    const status = voiceRuntimeStatusSchema.parse({
      engineAvailable: true,
      engineError: null,
      models: [entry],
      sessionActive: false,
      sttLoadedModelId: null,
      sttReady: true,
      supported: true,
      ttsLoadedModelId: null,
      ttsReady: false,
      vadLoaded: false,
    });
    expect(status.models).toHaveLength(1);
    expect(status.sttReady).toBe(true);
  });

  it("validates audio chunks, speak payloads, cancel payloads, and voice events", () => {
    expect(voiceAudioChunkInputSchema.parse({ pcm16Base64: "AAAA", sampleRate: 16_000 }).sampleRate).toBe(16_000);
    expect(voiceAudioChunkInputSchema.safeParse({ pcm16Base64: "", sampleRate: 16_000 }).success).toBe(false);
    expect(voiceAudioChunkInputSchema.safeParse({ pcm16Base64: "AAAA", sampleRate: 44_100 }).success).toBe(false);

    expect(voiceSpeakInputSchema.parse({ epoch: 1, sequence: 0, text: "你好" }).text).toBe("你好");
    expect(voiceSpeakInputSchema.safeParse({ epoch: 1, sequence: 0, text: "   " }).success).toBe(false);
    expect(voiceCancelTtsInputSchema.parse({ epoch: 2 }).epoch).toBe(2);
    expect(voiceConfigurationSchema.safeParse({ ...DEFAULT_VOICE_CONFIGURATION, extra: 1 }).success).toBe(false);

    expect(
      voiceEventSchema.parse({
        epoch: 1,
        pcm16Base64: "AAAA",
        sampleRate: 24_000,
        sequence: 0,
        text: "你好",
        type: "tts.audio",
      }).type,
    ).toBe("tts.audio");
    expect(voiceEventSchema.parse({ timestampMs: 120, type: "vad.speech_started" }).type).toBe("vad.speech_started");
    expect(voiceEventSchema.parse({ type: "error", message: "播报失败", epoch: 7 })).toEqual({ type: "error", message: "播报失败", epoch: 7 });
    expect(voiceEventSchema.safeParse({ type: "error", message: "会话引擎断开" }).success).toBe(true);
    expect(voiceEventSchema.safeParse({ type: "error", message: "播报失败", epoch: -1 }).success).toBe(false);
    expect(
      voiceEventSchema.parse({
        configuration: DEFAULT_VOICE_CONFIGURATION,
        type: "configuration.updated",
      }).type,
    ).toBe("configuration.updated");
    expect(
      voiceEventSchema.parse({
        action: "hang_up",
        type: "floating.action",
      }),
    ).toEqual({ action: "hang_up", type: "floating.action" });
    expect(
      voiceEventSchema.parse({
        action: "start",
        conversationId: "conv-123",
        type: "call.requested",
      }),
    ).toEqual({ action: "start", conversationId: "conv-123", type: "call.requested" });
    expect(
      voiceFloatingStateSchema.parse({
        active: true,
        conversationTitle: "测试对话",
        isMuted: false,
        isSpeaking: true,
        isStarting: false,
        isTranscribing: false,
        isUserSpeaking: false,
        level: 0.4,
        levelHistory: [0.1, 0.4],
        phase: "speaking",
        pinned: true,
        startedAtMs: 1_700_000_000_000,
        subtitle: "你好，我在呢。",
        subtitleRole: "assistant",
        themeMode: "dark",
      }).phase,
    ).toBe("speaking");
    expect(
      voiceFloatingStateSchema.safeParse({
        active: true,
        conversationTitle: "测试",
        isMuted: false,
        isSpeaking: false,
        isStarting: false,
        isTranscribing: false,
        isUserSpeaking: false,
        level: 1.5,
        phase: "listening",
        subtitle: "",
        subtitleRole: "status",
      }).success,
    ).toBe(false);
  });
});
