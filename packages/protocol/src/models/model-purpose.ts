import { z } from "zod";

export const modelTypeSchema = z.enum(["chat", "image", "stt", "tts"]);
export type ModelType = z.infer<typeof modelTypeSchema>;

export const modelCapabilityTagSchema = z.enum(["vision", "tools"]);
export type ModelCapabilityTag = z.infer<typeof modelCapabilityTagSchema>;

export const modelCapabilitiesSchema = z
  .array(modelCapabilityTagSchema)
  .max(8)
  .refine((tags) => new Set(tags).size === tags.length, {
    message: "Duplicate model capability tags.",
  });
export type ModelCapabilities = z.infer<typeof modelCapabilitiesSchema>;

const IMAGE_MODEL_PATTERN =
  /(?:^|\/)(?:gpt-image(?:-|$)|dall-e(?:-|$)|imagen(?:-|$)|gemini-nano-banana(?:-|$)|gemini-3(?:\.1)?-(?:pro|flash(?:-lite)?)-image(?:-|$)|grok-(?:imagine|2)-image(?:-|$)|flux(?:[.-]|$)|seedream(?:-|$)|cogview(?:-|$)|glm-image(?:-|$)|wanx(?:-|$)|wan2\.[0-9]+-image(?:-|$)|kolors(?:-|$)|qwen-image(?:-|$)|qwen3-text-to-image(?:-|$)|minimax-h3-image(?:-|$)|image-01(?:-|$))/iu;

const STT_MODEL_PATTERN =
  /(?:^|\/)(?:whisper(?:[.-]|$)|gpt-(?:live-)?transcribe(?:[.-]|$)|gpt-realtime-whisper(?:[.-]|$)|gpt-4o(?:-[a-z0-9.]+)*-transcribe(?:[.-]|$)|sensevoice|paraformer|fun-asr|fireredasr|glm-asr|qwen[a-z0-9.-]*-asr|voxtral-[a-z0-9.-]*(?:transcribe|realtime)|step-audio-asr|stepaudio-[a-z0-9.-]*-asr|mimo-[a-z0-9.-]*-asr|speech-to-text|stt(?:-|$))/iu;

const TTS_MODEL_PATTERN =
  /(?:^|\/)(?:tts-[0-9]|gpt-4o(?:-[a-z0-9.]+)*-tts(?:[.-]|$)|gemini-[a-z0-9.-]*-tts(?:[.-]|$)|voxtral-[a-z0-9.-]*-tts|cosyvoice|fish-speech|kokoro|melotts|chattts|edge-tts|qwen[a-z0-9.-]*-tts|moss-tts|stepaudio-[a-z0-9.-]*-tts|step-tts(?:-|$)|speech-(?:0[12]|2\.[0-9])|minimax-tts|eleven[_-]|text-to-speech)/iu;

const TEXT_ONLY_CHAT_PATTERN =
  /(?:^|\/)(?:deepseek-(?:chat|reasoner|r1|v3)(?:[.-]|$)|gpt-3\.5(?:-|$)|qwen[0-9.]*-coder(?:-|$)|codestral(?:-|$)|o1-mini(?:-|$))/iu;

/** Explicit configuration wins; known model families remain safely classified for legacy configs. */
export function resolveModelType(model: {
  modelId: string;
  modelType?: ModelType | undefined;
}): ModelType {
  if (model.modelType !== undefined) return model.modelType;
  const trimmed = model.modelId.trim();
  if (IMAGE_MODEL_PATTERN.test(trimmed)) return "image";
  if (STT_MODEL_PATTERN.test(trimmed)) return "stt";
  if (TTS_MODEL_PATTERN.test(trimmed)) return "tts";
  return "chat";
}

export function isChatModel(model: {
  modelId: string;
  modelType?: ModelType | undefined;
}): boolean {
  return resolveModelType(model) === "chat";
}

/** Explicit configuration wins; known image-only model families remain safe for old configurations. */
export function isImageGenerationModel(model: {
  modelId: string;
  modelType?: ModelType | undefined;
}): boolean {
  return resolveModelType(model) === "image";
}

export function isSpeechToTextModel(model: {
  modelId: string;
  modelType?: ModelType | undefined;
}): boolean {
  return resolveModelType(model) === "stt";
}

export function isTextToSpeechModel(model: {
  modelId: string;
  modelType?: ModelType | undefined;
}): boolean {
  return resolveModelType(model) === "tts";
}

export function isVoiceModel(model: {
  modelId: string;
  modelType?: ModelType | undefined;
}): boolean {
  const kind = resolveModelType(model);
  return kind === "stt" || kind === "tts";
}

export function inferDefaultChatCapabilities(modelId: string): ModelCapabilityTag[] {
  if (TEXT_ONLY_CHAT_PATTERN.test(modelId.trim())) {
    return ["tools"];
  }
  return ["vision", "tools"];
}

export function resolveModelCapabilities(model: {
  capabilities?: readonly ModelCapabilityTag[] | undefined;
  modelId: string;
  modelType?: ModelType | undefined;
}): ModelCapabilityTag[] {
  if (!isChatModel(model)) return [];
  if (model.capabilities !== undefined) return [...new Set(model.capabilities)];
  return inferDefaultChatCapabilities(model.modelId);
}

/** Legacy models without explicit capabilities retain full runtime support. */
export function modelSupportsVision(model: {
  capabilities?: readonly ModelCapabilityTag[] | undefined;
  modelId: string;
  modelType?: ModelType | undefined;
}): boolean {
  return isChatModel(model) && (model.capabilities === undefined || model.capabilities.includes("vision"));
}

/** Legacy models without explicit capabilities retain full runtime support. */
export function modelSupportsTools(model: {
  capabilities?: readonly ModelCapabilityTag[] | undefined;
  modelId: string;
  modelType?: ModelType | undefined;
}): boolean {
  return isChatModel(model) && (model.capabilities === undefined || model.capabilities.includes("tools"));
}
