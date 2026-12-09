import path from "node:path";
import { piperPairSpec } from "./piper-voice-pair.js";
import { mossVoiceSpec } from "./moss-voice-model.js";
import { VCTK_PAIR_IDS } from "./vits-voice-pairs.js";
import { QWEN_CODEC, QWEN_RUNTIME, QWEN_TALKER, QWEN_TTS_ID, qwenVoicePresets } from "./bilingual-voice-presets.js";
import type {
  VoiceModelCatalogEntry,
  VoiceModelEngine,
  VoiceModelId,
  VoiceModelKind,
  VoiceModelSource,
  VoicePreset,
} from "@agent/protocol";
import {
  resolveEngineModelFiles,
  type ResolvedVoiceModelFiles,
} from "./voice-model-resolver.js";

export type { ResolvedVoiceModelFiles };

export type VoiceModelCompanionFile = {
  filename: string;
  sizeBytes: number;
  urls: readonly string[];
};

export type VoiceModelSpec = {
  id: VoiceModelId;
  kind: VoiceModelKind;
  engine?: VoiceModelEngine;
  name: string;
  description: string;
  languages: string[];
  sizeBytes: number;
  recommended: boolean;
  featured?: boolean;
  source?: VoiceModelSource;
  speakerCount?: number;
  homepageUrl?: string;
  streaming: boolean;
  archiveType: "onnx" | "tar.bz2" | "gguf" | "bundle";
  urls: readonly string[];
  companionFiles?: readonly VoiceModelCompanionFile[];
  requiredAlternatives: readonly (readonly string[])[];
  voices: readonly VoicePreset[];
};

const SHERPA_ASR_RELEASE_PAGE = "https://github.com/k2-fsa/sherpa-onnx/releases/tag/asr-models";
const SHERPA_TTS_RELEASE_PAGE = "https://github.com/k2-fsa/sherpa-onnx/releases/tag/tts-models";

export const MATCHA_VOICES: readonly VoicePreset[] = [
  {
    id: "matcha-zh-en",
    name: "清晰双语女声 · 禾",
    description: "Matcha v2 + Vocos 中英双语默认主力，CPU 极速合成（RTF ~0.03）且中英文自然清晰",
    language: "bilingual",
    speakerId: 0,
    modelId: "matcha-icefall-zh-en",
  },
];

export const MELO_VOICES: readonly VoicePreset[] = [
  { id: "melo-zh-en", name: "标准女声 · 晴", description: "MeloTTS 极速中英双语女声（RTF ~0.25）", language: "bilingual", speakerId: 0, modelId: "vits-melo-tts-zh-en" },
];

export const VITS_ZH_LL_VOICES: readonly VoicePreset[] = [
  { id: "vits-ll-1", name: "沉稳男声 · 渊", description: "低沉稳重中文男声（RTF ~0.14）", language: "zh", speakerId: 1, modelId: "vits-zh-ll" },
  { id: "vits-ll-2", name: "温润女声 · 岚", description: "柔和温润中文女声", language: "zh", speakerId: 2, modelId: "vits-zh-ll" },
  { id: "vits-ll-0", name: "清亮女声 · 溪", description: "清甜明快中文女声", language: "zh", speakerId: 0, modelId: "vits-zh-ll" },
  { id: "vits-ll-3", name: "青年男声 · 悠", description: "清朗柔和中文男声", language: "zh", speakerId: 3, modelId: "vits-zh-ll" },
  { id: "vits-ll-4", name: "磁性男声 · 朗", description: "低音磁性干练男声", language: "zh", speakerId: 4, modelId: "vits-zh-ll" },
];

export const VOICE_MODEL_SPECS: readonly VoiceModelSpec[] = [
  {
    id: "silero-vad",
    kind: "vad",
    engine: "silero-vad",
    name: "Silero VAD（秒级人声检测）",
    description: "本地 20ms 级人声起始/停顿检测与开口秒打断；安装语音识别模型时自动配齐。",
    languages: ["通用"],
    sizeBytes: 1_807_522,
    recommended: true,
    featured: true,
    homepageUrl: SHERPA_ASR_RELEASE_PAGE,
    streaming: true,
    archiveType: "onnx",
    urls: [
      "https://www.modelscope.cn/models/manyeyes/silero-vad-onnx/resolve/master/silero_vad.onnx",
      "https://github.com/k2-fsa/sherpa-onnx/releases/download/asr-models/silero_vad.onnx",
    ],
    requiredAlternatives: [["silero_vad.onnx"]],
    voices: [],
  },
  {
    id: "sense-voice-small-int8",
    kind: "stt",
    engine: "sense-voice",
    name: "SenseVoice Small（默认主力 · 中英粤日韩高精度）",
    description: "CPU 上数十毫秒出句，中英混说综合准度与速度最佳，自动带标点与数字规范化。",
    languages: ["中文", "English", "粤语", "日本語", "한국어"],
    sizeBytes: 163_002_883,
    recommended: true,
    featured: true,
    homepageUrl: SHERPA_ASR_RELEASE_PAGE,
    streaming: false,
    archiveType: "tar.bz2",
    urls: [
      "https://github.com/k2-fsa/sherpa-onnx/releases/download/asr-models/sherpa-onnx-sense-voice-zh-en-ja-ko-yue-int8-2024-07-17.tar.bz2",
    ],
    requiredAlternatives: [["model.int8.onnx", "model.onnx"], ["tokens.txt"]],
    voices: [],
  },
  {
    id: "streaming-paraformer-zh-en",
    kind: "stt",
    engine: "streaming-paraformer",
    name: "Streaming Paraformer（中英实时流式）",
    description: "边说边显示中英字幕。已安装 SenseVoice 时，停顿后会用完整语音片段复核最终文字。",
    languages: ["中文", "English"],
    sizeBytes: 1_047_319_737,
    recommended: false,
    featured: true,
    homepageUrl: SHERPA_ASR_RELEASE_PAGE,
    streaming: true,
    archiveType: "tar.bz2",
    urls: [
      "https://github.com/k2-fsa/sherpa-onnx/releases/download/asr-models/sherpa-onnx-streaming-paraformer-bilingual-zh-en.tar.bz2",
    ],
    requiredAlternatives: [["encoder.int8.onnx", "encoder.onnx"], ["decoder.int8.onnx", "decoder.onnx"], ["tokens.txt"]],
    voices: [],
  },
  {
    id: "whisper-turbo",
    kind: "stt",
    engine: "whisper",
    name: "Whisper Turbo（多语种 / 全英文高精度）",
    description: "OpenAI Whisper Turbo 离线量化版，擅长地道英语、专业术语与多语种混合识别。",
    languages: ["中文", "English", "多语种"],
    sizeBytes: 563_790_207,
    recommended: false,
    featured: false,
    homepageUrl: SHERPA_ASR_RELEASE_PAGE,
    streaming: false,
    archiveType: "tar.bz2",
    urls: [
      "https://github.com/k2-fsa/sherpa-onnx/releases/download/asr-models/sherpa-onnx-whisper-turbo.tar.bz2",
    ],
    requiredAlternatives: [["turbo-encoder.int8.onnx", "encoder.int8.onnx", "encoder.onnx"], ["turbo-decoder.int8.onnx", "decoder.int8.onnx", "decoder.onnx"], ["turbo-tokens.txt", "tokens.txt"]],
    voices: [],
  },
  {
    id: "fire-red-asr2-zh-en",
    kind: "stt",
    engine: "fire-red-asr",
    name: "FireRedASR2（中文方言和口音）",
    description: "适合带地方口音的普通话，也支持英语和粤语、四川话、湖南话等方言。下载约 800 MiB。",
    languages: ["中文", "中文方言", "English"],
    sizeBytes: 838_589_068,
    recommended: false,
    featured: true,
    homepageUrl: "https://k2-fsa.github.io/sherpa/onnx/FireRedAsr/pretrained.html",
    streaming: false,
    archiveType: "tar.bz2",
    urls: ["https://github.com/k2-fsa/sherpa-onnx/releases/download/asr-models/sherpa-onnx-fire-red-asr2-zh_en-int8-2026-02-26.tar.bz2"],
    requiredAlternatives: [["encoder.int8.onnx"], ["decoder.int8.onnx"], ["tokens.txt"]],
    voices: [],
  },
  {
    id: "fire-red-asr-zh-en",
    kind: "stt",
    engine: "fire-red-asr",
    name: "FireRedASR Large（中英混说旗舰）",
    description: "小红书开源旗舰中英双语识别模型，嘈杂环境和复杂中英切换准确率高（体积约 1.4 GB）。",
    languages: ["中文", "English"],
    sizeBytes: 1_469_513_701,
    recommended: false,
    featured: false,
    homepageUrl: SHERPA_ASR_RELEASE_PAGE,
    streaming: false,
    archiveType: "tar.bz2",
    urls: [
      "https://github.com/k2-fsa/sherpa-onnx/releases/download/asr-models/sherpa-onnx-fire-red-asr-large-zh_en-2025-02-16.tar.bz2",
    ],
    requiredAlternatives: [["encoder.int8.onnx", "encoder.onnx"], ["decoder.int8.onnx", "decoder.onnx"], ["tokens.txt"]],
    voices: [],
  },
  {
    id: "matcha-icefall-zh-en",
    kind: "tts",
    engine: "matcha",
    name: "Matcha v2 中英双语（默认主力 · 极速清晰）",
    description: "默认主力中英双语模型（约 132 MB，含 Vocos 声码器与 17.8 万美式英文词典），CPU 合成极快（RTF ~0.03，单句 ~150ms），中英混读清晰稳定。",
    languages: ["中文", "English"],
    sizeBytes: 79_033_838 + 53_882_848 + 5_956_885,
    recommended: true,
    featured: true,
    speakerCount: 1,
    homepageUrl: SHERPA_TTS_RELEASE_PAGE,
    streaming: true,
    archiveType: "tar.bz2",
    urls: [
      "https://github.com/k2-fsa/sherpa-onnx/releases/download/tts-models/matcha-icefall-zh-en.tar.bz2",
    ],
    companionFiles: [
      {
        filename: "vocos-16khz-univ.onnx",
        sizeBytes: 53_882_848,
        urls: [
          "https://modelscope.cn/models/dengcunqin/matcha_tts_zh_en_20251010/resolve/master/vocos-16khz-univ.onnx",
          "https://github.com/k2-fsa/sherpa-onnx/releases/download/vocoder-models/vocos-16khz-univ.onnx",
        ],
      },
      {
        filename: "lexicon-us-en.txt",
        sizeBytes: 5_956_885,
        urls: [
          "https://hf-mirror.com/csukuangfj/kokoro-multi-lang-v1_1/resolve/main/lexicon-us-en.txt",
          "https://huggingface.co/csukuangfj/kokoro-multi-lang-v1_1/resolve/main/lexicon-us-en.txt",
        ],
      },
    ],
    requiredAlternatives: [
      ["model-steps-3.onnx", "model.onnx"],
      ["vocos-16khz-univ.onnx"],
      ["tokens.txt"],
      ["lexicon.txt"],
      ["lexicon-us-en.txt"],
    ],
    voices: MATCHA_VOICES,
  },
  {
    id: "vits-melo-tts-zh-en",
    kind: "tts",
    engine: "vits",
    name: "MeloTTS 中英轻量（单女声 · 超低延迟）",
    description: "轻量中英双语单女声（RTF ~0.25），仅查静态词表，适合对速度敏感的场景。",
    languages: ["中文", "English"],
    sizeBytes: 167_006_755,
    recommended: false,
    featured: true,
    speakerCount: 1,
    homepageUrl: SHERPA_TTS_RELEASE_PAGE,
    streaming: true,
    archiveType: "tar.bz2",
    urls: [
      "https://github.com/k2-fsa/sherpa-onnx/releases/download/tts-models/vits-melo-tts-zh_en.tar.bz2",
    ],
    requiredAlternatives: [["model.onnx"], ["tokens.txt"], ["lexicon.txt"]],
    voices: MELO_VOICES,
  },
  piperPairSpec,
  ...(process.platform === "win32" && process.arch === "x64" ? [mossVoiceSpec] : []),
  {
    id: QWEN_TTS_ID, kind: "tts", engine: "qwen3-tts", name: "Qwen3-TTS 0.6B（九种音色）",
    description: "离线多语言播报。首句合成比 MeloTTS 慢，后续语句复用已加载的模型。",
    languages: ["中文", "English", "日本語", "한국어", "Deutsch", "Français", "Русский", "Português", "Español", "Italiano"],
    sizeBytes: 1364202878, recommended: false, featured: true, speakerCount: qwenVoicePresets.length,
    homepageUrl: "https://huggingface.co/Qwen/Qwen3-TTS-12Hz-0.6B-CustomVoice", streaming: true, archiveType: "gguf",
    urls: ["https://huggingface.co/cstr/qwen3-tts-0.6b-customvoice-GGUF/resolve/29094dcb46f19b0898616aa9aeb876aa9aa6e086/" + QWEN_TALKER, "https://hf-mirror.com/cstr/qwen3-tts-0.6b-customvoice-GGUF/resolve/29094dcb46f19b0898616aa9aeb876aa9aa6e086/" + QWEN_TALKER],
    companionFiles: [
      { filename: QWEN_CODEC, sizeBytes: 358_453_280, urls: ["https://huggingface.co/cstr/qwen3-tts-tokenizer-12hz-GGUF/resolve/344e279551177654762e5c7d39e217834325f222/" + QWEN_CODEC, "https://hf-mirror.com/cstr/qwen3-tts-tokenizer-12hz-GGUF/resolve/344e279551177654762e5c7d39e217834325f222/" + QWEN_CODEC] },
      { filename: QWEN_RUNTIME, sizeBytes: 37_769_406, urls: ["https://github.com/CrispStrobe/CrispASR/releases/download/v0.8.56/" + QWEN_RUNTIME] },
    ],
    requiredAlternatives: [[QWEN_TALKER], [QWEN_CODEC], [QWEN_RUNTIME]], voices: qwenVoicePresets,
  },
  {
    id: "vits-vctk-en", kind: "tts", engine: "vits", name: "VITS 英语多音色（VCTK）",
    description: "五个英语音色。安装 VITS 中文多音色后，同一句中的中文会自动由相应中文音色朗读。",
    languages: ["English"], sizeBytes: 151_758_892, recommended: false, featured: true, speakerCount: 109,
    homepageUrl: "https://huggingface.co/csukuangfj/vits-vctk", streaming: true, archiveType: "tar.bz2",
    urls: ["https://github.com/k2-fsa/sherpa-onnx/releases/download/tts-models/vits-vctk.tar.bz2"],
    requiredAlternatives: [["vits-vctk.onnx"], ["tokens.txt"], ["lexicon.txt"]],
    voices: VITS_ZH_LL_VOICES.map(voice => ({
      id: `vctk-en-${voice.speakerId}`, modelId: "vits-vctk-en", language: "en", speakerId: VCTK_PAIR_IDS[voice.speakerId]!,
      name: `英语 · ${voice.name}`, description: `与中文「${voice.name}」配对的英语声线。`,
    })),
  },
  {
    id: "vits-zh-ll",
    kind: "tts",
    engine: "vits",
    name: "VITS 中文极速多音色（5 种男女音色）",
    description: "内置五种中文男女声，安装 VITS 英语多音色后会自动搭配相近的英文男声或女声。",
    languages: ["中文"],
    sizeBytes: 118_803_660,
    recommended: false,
    featured: true,
    speakerCount: 5,
    homepageUrl: SHERPA_TTS_RELEASE_PAGE,
    streaming: true,
    archiveType: "tar.bz2",
    urls: [
      "https://github.com/k2-fsa/sherpa-onnx/releases/download/tts-models/sherpa-onnx-vits-zh-ll.tar.bz2",
    ],
    requiredAlternatives: [["model.onnx"], ["tokens.txt"], ["lexicon.txt"]],
    voices: VITS_ZH_LL_VOICES,
  },
];

export function getVoiceModelSpec(modelId: VoiceModelId): VoiceModelSpec {
  const spec = VOICE_MODEL_SPECS.find((item) => item.id === modelId);
  if (spec === undefined) throw new Error(`未知的本地语音模型：${modelId}`);
  return spec;
}

export function inferSpecEngine(spec: Pick<VoiceModelSpec, "id" | "kind" | "engine">): VoiceModelEngine {
  if (spec.engine !== undefined) return spec.engine;
  if (spec.kind === "vad") return "silero-vad";
  if (spec.kind === "tts") {
    return spec.id.includes("kokoro")
      ? "kokoro"
      : spec.id.includes("matcha")
        ? "matcha"
        : "vits";
  }
  return spec.id.includes("paraformer") ? "streaming-paraformer" : "sense-voice";
}

export function findVoicePreset(
  voiceId: string,
  preferredModelId?: VoiceModelId,
  specs: readonly VoiceModelSpec[] = VOICE_MODEL_SPECS,
): VoicePreset {
  const allPresets = specs.flatMap((spec) => spec.voices);
  const exact = allPresets.find((preset) => preset.id === voiceId);
  if (exact !== undefined && (preferredModelId === undefined || exact.modelId === preferredModelId)) {
    return exact;
  }
  if (preferredModelId !== undefined) {
    const modelPreset = allPresets.find((preset) => preset.modelId === preferredModelId);
    if (modelPreset !== undefined) return modelPreset;
  }
  return exact ?? MATCHA_VOICES[0]!;
}

export function resolveInstalledModelLayout(
  modelDir: string,
  spec: VoiceModelSpec,
): ResolvedVoiceModelFiles | null {
  return resolveEngineModelFiles(
    modelDir,
    inferSpecEngine(spec),
    spec.requiredAlternatives.length > 0 ? spec.requiredAlternatives : undefined,
  );
}

export function toCatalogEntry(
  spec: VoiceModelSpec,
  modelsRootPath: string,
  runtimeState?: Partial<Pick<VoiceModelCatalogEntry, "state" | "downloadedBytes" | "totalBytes" | "error">>,
): VoiceModelCatalogEntry {
  const modelDir = path.join(modelsRootPath, spec.id);
  const installed = resolveInstalledModelLayout(modelDir, spec);
  const state = runtimeState?.state ?? (installed !== null ? "installed" : "not_installed");
  return {
    archiveType: spec.archiveType,
    description: spec.description,
    downloadedBytes: runtimeState?.downloadedBytes ?? (state === "installed" ? spec.sizeBytes : 0),
    engine: inferSpecEngine(spec),
    error: runtimeState?.error ?? null,
    featured: spec.featured ?? true,
    ...(spec.homepageUrl === undefined ? {} : { homepageUrl: spec.homepageUrl }),
    id: spec.id,
    installedPath: installed?.rootDir ?? null,
    kind: spec.kind,
    languages: [...spec.languages],
    name: spec.name,
    recommended: spec.recommended,
    sizeBytes: spec.sizeBytes,
    source: spec.source ?? "builtin",
    ...(spec.speakerCount === undefined ? {} : { speakerCount: spec.speakerCount }),
    state,
    streaming: spec.streaming,
    totalBytes: runtimeState?.totalBytes ?? spec.sizeBytes,
    voices: [...spec.voices],
  };
}
