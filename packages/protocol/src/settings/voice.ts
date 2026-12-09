import { z } from "zod";

export const voiceModelKindSchema = z.enum(["vad", "stt", "tts"]);

export const voiceProviderModeSchema = z.enum(["local", "online"]);

export const voiceOnlineModelRefSchema = z
  .object({
    modelId: z.string().trim().min(1).max(200),
    providerId: z.string().uuid(),
  })
  .strict();

export const BUILTIN_VOICE_MODEL_IDS = [
  "silero-vad",
  "sense-voice-small-int8",
  "streaming-paraformer-zh-en",
  "whisper-turbo",
  "fire-red-asr-zh-en",
  "fire-red-asr2-zh-en",
  "matcha-icefall-zh-en",
  "vits-melo-tts-zh-en",
  "moss-tts-nano",
  "qwen3-tts-0.6b-customvoice",
  "vits-zh-ll",
  "vits-vctk-en",
  "piper-huayan-lessac",
] as const;

export const voiceModelIdSchema = z
  .string()
  .trim()
  .min(1)
  .max(120)
  .regex(/^[a-z0-9][a-z0-9._-]*$/iu, "模型 ID 仅支持字母、数字及 . _ -");

export const voiceModelSourceSchema = z.enum(["builtin", "custom"]);

export const voiceModelEngineSchema = z.enum([
  "silero-vad",
  "sense-voice",
  "offline-paraformer",
  "whisper",
  "fire-red-asr",
  "streaming-paraformer",
  "streaming-transducer",
  "vits",
  "kokoro",
  "matcha",
  "moss-tts-nano",
  "qwen3-tts",
]);

export const voiceCustomModelEngineSchema = z.enum([
  "auto",
  "vits",
  "kokoro",
  "matcha",
  "sense-voice",
  "whisper",
  "fire-red-asr",
  "offline-paraformer",
  "streaming-paraformer",
  "streaming-transducer",
]);

export const voicePresetSchema = z
  .object({
    description: z.string().trim().min(1).max(200),
    id: z.string().trim().min(1).max(120),
    language: z.enum(["zh", "en", "bilingual"]),
    modelId: voiceModelIdSchema,
    name: z.string().trim().min(1).max(120),
    speakerId: z.number().int().nonnegative(),
  })
  .strict();

export const voiceModelDownloadStateSchema = z.enum([
  "not_installed",
  "downloading",
  "extracting",
  "installed",
  "error",
]);

export const voiceModelCatalogEntrySchema = z
  .object({
    archiveType: z.enum(["onnx", "tar.bz2", "gguf", "bundle"]),
    description: z.string().trim().min(1).max(400),
    downloadedBytes: z.number().int().nonnegative(),
    engine: voiceModelEngineSchema.optional(),
    error: z.string().max(1_000).nullable(),
    featured: z.boolean().optional(),
    homepageUrl: z.string().url().max(500).optional(),
    id: voiceModelIdSchema,
    installedPath: z.string().max(4_096).nullable(),
    kind: voiceModelKindSchema,
    languages: z.array(z.string().trim().min(1).max(32)).min(1).max(16),
    name: z.string().trim().min(1).max(160),
    recommended: z.boolean(),
    sizeBytes: z.number().int().positive(),
    source: voiceModelSourceSchema.optional(),
    speakerCount: z.number().int().nonnegative().optional(),
    state: voiceModelDownloadStateSchema,
    streaming: z.boolean(),
    totalBytes: z.number().int().nonnegative(),
    voices: z.array(voicePresetSchema).max(128),
  })
  .strict();

export const voiceConfigurationSchema = z
  .object({
    activeSttModelId: voiceModelIdSchema.default("sense-voice-small-int8"),
    activeTtsModelId: voiceModelIdSchema.default("matcha-icefall-zh-en"),
    activeVoiceId: z.string().trim().min(1).max(120).default("matcha-zh-en"),
    autoInterruptRunOnBargeIn: z.boolean().default(true),
    autoSpeakReplies: z.boolean().default(true),
    bargeInEnabled: z.boolean().default(true),
    enabled: z.boolean().default(false),
    minSilenceDurationMs: z.number().int().min(180).max(1_500).default(280),
    onlineSttModel: voiceOnlineModelRefSchema.nullable().default(null),
    onlineTtsModel: voiceOnlineModelRefSchema.nullable().default(null),
    onlineTtsVoice: z.string().trim().min(1).max(120).default("alloy"),
    recognitionLanguage: z.enum(["auto", "zh", "en"]).default("auto"),
    sttMode: voiceProviderModeSchema.default("local"),
    turnPauseMs: z.number().int().min(500).max(2_000).default(2_000),
    ttsMode: voiceProviderModeSchema.default("local"),
    speechSpeed: z.number().min(0.7).max(1.5).default(1.05),
    vadThreshold: z.number().min(0.2).max(0.9).default(0.5),
    version: z.literal(1).default(1),
  })
  .strict();

export const DEFAULT_VOICE_CONFIGURATION = voiceConfigurationSchema.parse({
  version: 1,
});

export const voiceRuntimeStatusSchema = z
  .object({
    engineAvailable: z.boolean(),
    engineError: z.string().max(1_000).nullable(),
    models: z.array(voiceModelCatalogEntrySchema).max(128),
    sessionActive: z.boolean(),
    sttLoadedModelId: voiceModelIdSchema.nullable(),
    sttReady: z.boolean().optional(),
    supported: z.boolean(),
    ttsLoadedModelId: voiceModelIdSchema.nullable(),
    ttsReady: z.boolean().optional(),
    vadLoaded: z.boolean(),
  })
  .strict();

export const voiceModelReferenceInputSchema = z
  .object({
    modelId: voiceModelIdSchema,
    sourceMode: z.enum(["file", "directory"]).optional(),
  })
  .strict();

export const voiceCustomModelImportInputSchema = z
  .object({
    engine: voiceCustomModelEngineSchema.default("auto"),
    kind: z.enum(["stt", "tts"]),
    name: z.string().trim().max(120).optional(),
    sourceMode: z.enum(["file", "directory"]).default("directory"),
  })
  .strict();

export const voiceAudioChunkInputSchema = z
  .object({
    pcm16Base64: z.string().min(1).max(2_000_000),
    sampleRate: z.literal(16_000),
  })
  .strict();

export const voiceSpeakInputSchema = z
  .object({
    epoch: z.number().int().nonnegative(),
    sequence: z.number().int().nonnegative(),
    speed: z.number().min(0.7).max(1.5).optional(),
    text: z.string().trim().min(1).max(2_000),
    voiceId: z.string().trim().min(1).max(120).optional(),
  })
  .strict();

export const voiceCancelTtsInputSchema = z
  .object({
    epoch: z.number().int().nonnegative(),
  })
  .strict();

export const voiceFloatingActionSchema = z.enum([
  "hang_up",
  "toggle_mute",
  "interrupt",
  "focus_main",
  "unpin",
]);

export const voiceFloatingStateSchema = z
  .object({
    active: z.boolean(),
    conversationTitle: z.string().max(200),
    isMuted: z.boolean(),
    isSpeaking: z.boolean(),
    isStarting: z.boolean(),
    isTranscribing: z.boolean(),
    isUserSpeaking: z.boolean(),
    level: z.number().min(0).max(1),
    levelHistory: z.array(z.number().min(0).max(1)).max(24).optional(),
    phase: z.enum(["idle", "starting", "listening", "thinking", "speaking"]),
    pinned: z.boolean().optional(),
    startedAtMs: z.number().int().nonnegative().nullable().optional(),
    subtitle: z.string().max(400),
    subtitleRole: z.enum(["assistant", "user", "status"]),
    themeMode: z.enum(["dark", "light"]).optional(),
  })
  .strict();

export const voiceEventSchema = z.discriminatedUnion("type", [
  z
    .object({
      configuration: voiceConfigurationSchema,
      type: z.literal("configuration.updated"),
    })
    .strict(),
  z
    .object({
      models: z.array(voiceModelCatalogEntrySchema).max(128),
      type: z.literal("models.updated"),
    })
    .strict(),
  z
    .object({
      downloadedBytes: z.number().int().nonnegative(),
      error: z.string().max(1_000).nullable().optional(),
      modelId: voiceModelIdSchema,
      state: voiceModelDownloadStateSchema,
      totalBytes: z.number().int().nonnegative(),
      type: z.literal("download.progress"),
    })
    .strict(),
  z
    .object({
      timestampMs: z.number().int().nonnegative(),
      type: z.literal("vad.speech_started"),
    })
    .strict(),
  z
    .object({
      timestampMs: z.number().int().nonnegative(),
      type: z.literal("vad.speech_ended"),
    })
    .strict(),
  z
    .object({
      text: z.string().max(20_000),
      type: z.literal("stt.partial"),
    })
    .strict(),
  z
    .object({
      text: z.string().max(20_000),
      type: z.literal("stt.final"),
    })
    .strict(),
  z
    .object({
      epoch: z.number().int().nonnegative(),
      pcm16Base64: z.string().min(1).max(8_000_000),
      sampleRate: z.number().int().min(8_000).max(96_000),
      sequence: z.number().int().nonnegative(),
      text: z.string().max(2_000),
      clauseProgress: z.number().min(0).max(1).optional(),
      type: z.literal("tts.audio"),
    })
    .strict(),
  z
    .object({
      epoch: z.number().int().nonnegative(),
      sequence: z.number().int().nonnegative(),
      type: z.literal("tts.done"),
    })
    .strict(),
  z
    .object({
      message: z.string().trim().min(1).max(1_000),
      epoch: z.number().int().nonnegative().optional(),
      type: z.literal("error"),
    })
    .strict(),
  z
    .object({
      action: voiceFloatingActionSchema,
      type: z.literal("floating.action"),
    })
    .strict(),
  z
    .object({
      action: z.enum(["start", "hang_up"]),
      conversationId: z.string().min(1).max(120),
      type: z.literal("call.requested"),
    })
    .strict(),
]);

export type VoiceModelKind = z.infer<typeof voiceModelKindSchema>;
export type VoiceProviderMode = z.infer<typeof voiceProviderModeSchema>;
export type VoiceOnlineModelRef = z.infer<typeof voiceOnlineModelRefSchema>;
export type VoiceModelId = z.infer<typeof voiceModelIdSchema>;
export type VoiceModelSource = z.infer<typeof voiceModelSourceSchema>;
export type VoiceModelEngine = z.infer<typeof voiceModelEngineSchema>;
export type VoiceCustomModelEngine = z.infer<typeof voiceCustomModelEngineSchema>;
export type VoicePreset = z.infer<typeof voicePresetSchema>;
export type VoiceModelDownloadState = z.infer<typeof voiceModelDownloadStateSchema>;
export type VoiceModelCatalogEntry = z.infer<typeof voiceModelCatalogEntrySchema>;
export type VoiceConfiguration = z.infer<typeof voiceConfigurationSchema>;
export type VoiceRuntimeStatus = z.infer<typeof voiceRuntimeStatusSchema>;
export type VoiceModelReferenceInput = z.infer<typeof voiceModelReferenceInputSchema>;
export type VoiceCustomModelImportInput = z.infer<typeof voiceCustomModelImportInputSchema>;
export type VoiceAudioChunkInput = z.infer<typeof voiceAudioChunkInputSchema>;
export type VoiceSpeakInput = z.infer<typeof voiceSpeakInputSchema>;
export type VoiceCancelTtsInput = z.infer<typeof voiceCancelTtsInputSchema>;
export type VoiceFloatingAction = z.infer<typeof voiceFloatingActionSchema>;
export type VoiceFloatingState = z.infer<typeof voiceFloatingStateSchema>;
export type VoiceEvent = z.infer<typeof voiceEventSchema>;
