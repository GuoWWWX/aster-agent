import type { VoiceModelSpec } from "./voice-model-catalog.js";

export const MOSS_ID = "moss-tts-nano";
export const STREAMVOX_WHEEL = "streamvox-2.1.2-cp312-none-win_amd64.whl";
export const STREAMVOX_UV = "uv-x86_64-pc-windows-msvc.zip";
export const MOSS_VOICES = [
  ["Junhao", "俊豪 · 男声"], ["Xiaoyu", "小雨 · 女声"],
  ["Lingyu", "凌语 · 女声"], ["Zhiming", "志明 · 男声"],
] as const;

const root = "https://modelscope.cn/models/ChengHee/moss-tts-nano-onnx/resolve/1a02e96fb85101d2b204f1bdd0cf3e1569c7438f/";
const weights: ReadonlyArray<readonly [string, number]> = [
  ["ckpt/MOSS-Audio-Tokenizer-Nano-ONNX/codec_browser_onnx_meta.json", 16144],
  ["ckpt/MOSS-Audio-Tokenizer-Nano-ONNX/moss_audio_tokenizer_decode_shared.data", 44198912],
  ["ckpt/MOSS-Audio-Tokenizer-Nano-ONNX/moss_audio_tokenizer_decode_step.onnx", 351400],
  ["ckpt/MOSS-Audio-Tokenizer-Nano-ONNX/moss_audio_tokenizer_encode.data", 44507136],
  ["ckpt/MOSS-Audio-Tokenizer-Nano-ONNX/moss_audio_tokenizer_encode.onnx", 815775],
  ["ckpt/MOSS-TTS-Nano-100M-ONNX/browser_poc_manifest.json", 470720],
  ["ckpt/MOSS-TTS-Nano-100M-ONNX/moss_tts_decode_step.onnx", 291483],
  ["ckpt/MOSS-TTS-Nano-100M-ONNX/moss_tts_global_shared.data", 440813568],
  ["ckpt/MOSS-TTS-Nano-100M-ONNX/moss_tts_local_fixed_sampled_frame.onnx", 471262],
  ["ckpt/MOSS-TTS-Nano-100M-ONNX/moss_tts_local_shared.data", 229678080],
  ["ckpt/MOSS-TTS-Nano-100M-ONNX/moss_tts_prefill.onnx", 283305],
  ["ckpt/MOSS-TTS-Nano-100M-ONNX/tokenizer.model", 470897],
  ["ckpt/MOSS-TTS-Nano-100M-ONNX/tts_browser_onnx_meta.json", 3651],
];
const companionFiles = [
  ...weights.map(([filename, sizeBytes]) => ({ filename, sizeBytes, urls: [root + filename] })),
  { filename: STREAMVOX_WHEEL, sizeBytes: 242868095, urls: ["https://github.com/RoversCode/StreamVox/releases/download/v2.1.2/" + STREAMVOX_WHEEL] },
  { filename: STREAMVOX_UV, sizeBytes: 21934170, urls: ["https://github.com/astral-sh/uv/releases/download/0.10.2/" + STREAMVOX_UV] },
];

export const mossVoiceSpec: VoiceModelSpec = {
  id: MOSS_ID, kind: "tts", engine: "moss-tts-nano", name: "MOSS-TTS-Nano（中英流式）",
  description: "StreamVox 在本地 CPU 上边合成边播放，提供四种中英音色。首次安装会联网准备独立的 Windows x64 运行环境。",
  languages: ["中文", "English"], recommended: false, featured: true, streaming: true,
  archiveType: "bundle", urls: [root + "manifest.json"], companionFiles,
  sizeBytes: 2409 + companionFiles.reduce((sum, file) => sum + file.sizeBytes, 0),
  homepageUrl: "https://github.com/RoversCode/StreamVox", speakerCount: MOSS_VOICES.length,
  requiredAlternatives: [["manifest.json"], ...companionFiles.map(file => [file.filename])],
  voices: MOSS_VOICES.map(([role, name], speakerId) => ({
    id: "moss-" + role.toLowerCase(), name, modelId: MOSS_ID, speakerId, language: "bilingual",
    description: "MOSS-TTS-Nano 内置参考音色，支持中英文混读。",
  })),
};
