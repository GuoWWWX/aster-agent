import { expect, it } from "vitest";
import {
  inferDefaultChatCapabilities,
  isChatModel,
  isImageGenerationModel,
  isSpeechToTextModel,
  isTextToSpeechModel,
  isVoiceModel,
  modelSupportsTools,
  modelSupportsVision,
  resolveModelCapabilities,
  resolveModelType,
} from "./model-purpose.js";

it("separates explicit model purposes and infers chat, image, stt, and tts models", () => {
  expect(isImageGenerationModel({ modelId: "gpt-image-2.5-flare" })).toBe(true);
  expect(isImageGenerationModel({ modelId: "gemini-nano-banana-2.1" })).toBe(true);
  expect(isImageGenerationModel({ modelId: "gemini-3.1-flash-image" })).toBe(true);
  expect(isImageGenerationModel({ modelId: "grok-imagine-image-2.0" })).toBe(true);
  expect(isImageGenerationModel({ modelId: "wan2.7-image-pro" })).toBe(true);
  expect(isImageGenerationModel({ modelId: "glm-image" })).toBe(true);
  expect(isImageGenerationModel({ modelId: "MiniMax-H3-Image" })).toBe(true);
  expect(isImageGenerationModel({ modelId: "gemini-2.5-flash-image" })).toBe(false);
  expect(isImageGenerationModel({ modelId: "custom", modelType: "image" })).toBe(true);
  expect(isImageGenerationModel({ modelId: "gpt-image-custom", modelType: "chat" })).toBe(false);
  expect(isImageGenerationModel({ modelId: "gpt-6.1-sol" })).toBe(false);

  expect(resolveModelType({ modelId: "whisper-1" })).toBe("stt");
  expect(resolveModelType({ modelId: "gpt-transcribe" })).toBe("stt");
  expect(resolveModelType({ modelId: "gpt-live-transcribe" })).toBe("stt");
  expect(resolveModelType({ modelId: "gpt-4o-transcribe" })).toBe("stt");
  expect(resolveModelType({ modelId: "voxtral-mini-transcribe-realtime-2602" })).toBe("stt");
  expect(resolveModelType({ modelId: "mimo-v2.5-asr" })).toBe("stt");
  expect(resolveModelType({ modelId: "FunAudioLLM/SenseVoiceSmall" })).toBe("stt");
  expect(isSpeechToTextModel({ modelId: "whisper-large-v3" })).toBe(true);
  expect(isVoiceModel({ modelId: "whisper-1" })).toBe(true);
  expect(isChatModel({ modelId: "whisper-1" })).toBe(false);

  expect(resolveModelType({ modelId: "tts-1" })).toBe("tts");
  expect(resolveModelType({ modelId: "gpt-4o-mini-tts" })).toBe("tts");
  expect(resolveModelType({ modelId: "gemini-3.8-flash-tts" })).toBe("tts");
  expect(resolveModelType({ modelId: "speech-2.8-hd" })).toBe("tts");
  expect(resolveModelType({ modelId: "voxtral-mini-tts-2603" })).toBe("tts");
  expect(resolveModelType({ modelId: "stepaudio-2.5-tts" })).toBe("tts");
  expect(resolveModelType({ modelId: "FunAudioLLM/CosyVoice2-0.5B" })).toBe("tts");
  expect(isTextToSpeechModel({ modelId: "tts-1-hd" })).toBe(true);
  expect(isVoiceModel({ modelId: "tts-1" })).toBe(true);
  expect(isChatModel({ modelId: "tts-1" })).toBe(false);

  expect(resolveModelType({ modelId: "custom-audio", modelType: "stt" })).toBe("stt");
  expect(resolveModelType({ modelId: "tts-1", modelType: "chat" })).toBe("chat");
});

it("resolves default and explicit chat capabilities safely", () => {
  expect(inferDefaultChatCapabilities("deepseek-chat")).toEqual(["tools"]);
  expect(inferDefaultChatCapabilities("gpt-4o")).toEqual(["vision", "tools"]);

  expect(resolveModelCapabilities({ modelId: "gpt-4o" })).toEqual(["vision", "tools"]);
  expect(resolveModelCapabilities({ modelId: "deepseek-chat" })).toEqual(["tools"]);
  expect(resolveModelCapabilities({ modelId: "custom", modelType: "stt" })).toEqual([]);
  expect(resolveModelCapabilities({ modelId: "chat-1", capabilities: ["vision"] })).toEqual(["vision"]);

  // Legacy models without capabilities remain permissive at runtime.
  expect(modelSupportsVision({ modelId: "gpt-4o" })).toBe(true);
  expect(modelSupportsTools({ modelId: "gpt-4o" })).toBe(true);

  expect(modelSupportsVision({ modelId: "text-only", capabilities: [] })).toBe(false);
  expect(modelSupportsTools({ modelId: "text-only", capabilities: [] })).toBe(false);
  expect(modelSupportsVision({ modelId: "vision-only", capabilities: ["vision"] })).toBe(true);
  expect(modelSupportsTools({ modelId: "vision-only", capabilities: ["vision"] })).toBe(false);
  expect(modelSupportsVision({ modelId: "tts-1", modelType: "tts" })).toBe(false);
});
