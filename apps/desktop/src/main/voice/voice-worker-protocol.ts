import type { VoiceEvent, VoiceModelId } from "@agent/protocol";

import type { PiperLanguage } from "./piper-vits-engine.js";

export type VitsFiles = { phonemeVoice?: PiperLanguage; modelPath: string; tokensPath: string; lexicon: string; ruleFsts?: string };

export type EnglishVitsFiles = VitsFiles & { kind: "melo" | "vctk" | "piper" };

export type VoiceWorkerInitPayload = {
  minSilenceDurationMs: number;
  turnPauseMs?: number;
  recognitionLanguage?: "auto" | "zh" | "en";
  vadThreshold: number;
  vadModelPath: string | null;
  stt:
    | {
        kind: "sense-voice" | "offline-paraformer";
        modelId: VoiceModelId;
        modelPath: string;
        tokensPath: string;
      }
    | {
        kind: "whisper" | "fire-red-asr" | "streaming-paraformer";
        finalSenseVoice?: { modelPath: string; tokensPath: string };
        modelId: VoiceModelId;
        encoderPath: string;
        decoderPath: string;
        tokensPath: string;
      }
    | {
        kind: "streaming-transducer";
        modelId: VoiceModelId;
        encoderPath: string;
        decoderPath: string;
        joinerPath: string;
        tokensPath: string;
      }
    | { kind: "vad-relay"; modelId?: undefined }
    | null;
  tts:
    | { kind: "moss-tts-nano"; modelId: VoiceModelId; rootDir: string; python: string }
    | { kind: "qwen3-tts"; modelId: VoiceModelId; modelPath: string; codecPath: string; runtimeArchive: string }
    | {
        kind: "kokoro";
        modelId: VoiceModelId;
        modelPath: string;
        voicesPath: string;
        tokensPath: string;
        dataDir?: string;
        lexicon: string;
        ruleFsts?: string;
        zhOnly?: boolean;
      }
    | {
        kind: "matcha";
        modelId: VoiceModelId;
        dataDir?: string;
        acousticModelPath: string;
        vocoderPath: string;
        tokensPath: string;
        lexicon: string;
        ruleFsts?: string;
        zhOnly?: boolean;
      }
    | {
        kind: "vits";
        modelId: VoiceModelId;
        englishCompanion?: EnglishVitsFiles;
        dataDir?: string;
        zhOnly?: boolean;
      } & VitsFiles
    | null;
};

export type VoiceWorkerRequest =
  | { type: "init"; requestId: number; payload: VoiceWorkerInitPayload }
  | { type: "audio"; pcm16Base64: string; sampleRate: 16_000 }
  | { type: "flush" }
  | { type: "reset" }
  | { type: "tts.speak"; epoch: number; sequence: number; text: string; speakerId: number; speed: number }
  | { type: "tts.cancel"; epoch: number }
  | { type: "shutdown" };

export type VoiceWorkerResponse =
  | {
      type: "initialized";
      requestId: number;
      sttLoadedModelId: VoiceModelId | null;
      ttsLoadedModelId: VoiceModelId | null;
      vadLoaded: boolean;
    }
  | { type: "init.error"; requestId: number; message: string }
  | { type: "vad.segment"; pcm16Base64: string; sampleRate: 16_000 }
  | VoiceEvent;
