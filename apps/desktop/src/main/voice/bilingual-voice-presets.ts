import type { VoicePreset } from "@agent/protocol";

export const QWEN_TTS_ID = "qwen3-tts-0.6b-customvoice";
export const QWEN_TALKER = "qwen3-tts-12hz-0.6b-customvoice-q8_0.gguf";
export const QWEN_CODEC = "qwen3-tts-tokenizer-12hz.gguf";
export const QWEN_RUNTIME = "crispasr-windows-x86_64-vulkan.zip";
export const QWEN_RUNTIME_SHA256 = "23e3e6902d8b928098e95b99706a17943192c31cc9c6246befa7e9e5da403d33";

export const QWEN_SPEAKERS = [
  ["serena", "温和女声"], ["uncle_fu", "醇厚男声"], ["vivian", "明亮女声"], ["ryan", "英文男声"],
  ["aiden", "美式男声"], ["dylan", "北京男声"], ["eric", "成都男声"], ["ono_anna", "日语女声"], ["sohee", "韩语女声"],
] as const;

export const qwenVoicePresets: VoicePreset[] = QWEN_SPEAKERS.map(([voice, label], speakerId) => ({
  id: `qwen3-tts-${voice}`, name: `${voice === "uncle_fu" ? "Uncle Fu" : voice.charAt(0).toUpperCase() + voice.slice(1)} · ${label}`,
  description: "千问原生预设音色，支持中英文混读。", language: "bilingual", modelId: QWEN_TTS_ID, speakerId,
}));
