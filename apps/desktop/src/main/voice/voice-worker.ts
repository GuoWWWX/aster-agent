import { createRequire } from "node:module";
import os from "node:os";
import { isMainThread, workerData } from "node:worker_threads";
import { EnglishVitsWorker, runEnglishVitsWorker } from "./vits-english-worker.js";
import { withPiperPhonemes } from "./piper-vits-engine.js";
import { prepareTtsNarration, ttsProsody } from "./tts-punctuation.js";
import { numberSpeechLanguage, type NumberSpeechLanguage } from "./tts-numeric-expressions.js";
import { splitVitsLanguages } from "./vits-language-parts.js";
import { MossTtsEngine } from "./moss-tts-engine.js";
import { QwenTtsEngine } from "./qwen-tts-engine.js";
import type { VoiceTtsEngine } from "./voice-tts-engine.js";
import { SpeechTurn } from "./speech-turn.js";
import { SpeechSegmentHistory } from "./speech-segment-history.js";
import type { VoiceModelId } from "@agent/protocol";
import { unpackedExecutablePath } from "../tools/bundled-executable-path.js";
import type {
  EnglishVitsFiles,
  VitsFiles,
  VoiceWorkerInitPayload,
  VoiceWorkerRequest,
  VoiceWorkerResponse,
} from "./voice-worker-protocol.js";
import {
  type BilingualTtsEngine,
  ensureTechIpaLexiconFile,
  normalizeTextForBilingualTts,
  normalizeTextForZhOnlyTts,
} from "./voice-tts-text.js";

export { normalizeTextForBilingualTts, normalizeTextForZhOnlyTts };

type SherpaVad = {
  acceptWaveform(samples: Float32Array): void;
  isDetected(): boolean;
  isEmpty(): boolean;
  front(enableExternalBuffer?: boolean): { start: number; samples: Float32Array };
  pop(): void;
  flush(): void;
  reset(): void;
};

type SherpaOfflineStream = {
  acceptWaveform(wave: { sampleRate: number; samples: Float32Array }): void;
};

type SherpaOfflineRecognizer = {
  createStream(): SherpaOfflineStream;
  decodeAsync(stream: SherpaOfflineStream): Promise<{ text?: string }>;
  getResult(stream: SherpaOfflineStream): { text?: string };
};

type SherpaOnlineStream = {
  acceptWaveform(wave: { sampleRate: number; samples: Float32Array }): void;
};

type SherpaOnlineRecognizer = {
  createStream(): SherpaOnlineStream;
  isReady(stream: SherpaOnlineStream): boolean;
  decode(stream: SherpaOnlineStream): void;
  isEndpoint(stream: SherpaOnlineStream): boolean;
  reset(stream: SherpaOnlineStream): void;
  getResult(stream: SherpaOnlineStream): { text?: string };
};

type SherpaOfflineTts = VoiceTtsEngine;

type SherpaModule = {
  Vad: new (config: Record<string, unknown>, bufferSizeInSeconds: number) => SherpaVad;
  OfflineRecognizer: new (config: Record<string, unknown>) => SherpaOfflineRecognizer;
  OnlineRecognizer: new (config: Record<string, unknown>) => SherpaOnlineRecognizer;
  OfflineTts: new (config: Record<string, unknown>) => SherpaOfflineTts;
};

function loadSherpa(): SherpaModule {
  const nativeRequire = createRequire(
    typeof __filename === "string" ? __filename : import.meta.url,
  );
  const entry = unpackedExecutablePath(nativeRequire.resolve("sherpa-onnx-node"));
  return nativeRequire(entry) as SherpaModule;
}

export function pcm16Base64ToFloat32(base64: string): Float32Array {
  const raw = Buffer.from(base64, "base64");
  const sampleCount = Math.floor(raw.byteLength / 2);
  const floatSamples = new Float32Array(sampleCount);
  for (let i = 0; i < sampleCount; i += 1) {
    floatSamples[i] = raw.readInt16LE(i * 2) / 32_768;
  }
  return floatSamples;
}

export function float32ToPcm16Base64(samples: Float32Array): string {
  const buffer = Buffer.allocUnsafe(samples.length * 2);
  for (let i = 0; i < samples.length; i += 1) {
    const raw = samples[i] ?? 0;
    const finite = Number.isFinite(raw) ? raw : 0;
    const clamped = Math.max(-1, Math.min(1, finite));
    buffer.writeInt16LE(Math.round(clamped * 32_767), i * 2);
  }
  return buffer.toString("base64");
}

export function cleanTranscript(text: string | undefined): string {
  if (!text) return "";
  const cleaned = text.replace(/<\|[^|]+\|>/gu, "").replace(/\s+/gu, " ").trim();
  if (cleaned.length === 0 || !/[\p{L}\p{N}]/u.test(cleaned)) return "";
  return cleaned;
}

export function padSpeechSegment(samples: Float32Array, padSamples = 1_280): Float32Array {
  if (samples.length === 0 || padSamples <= 0) return samples;
  const padded = new Float32Array(samples.length + padSamples * 2);
  padded.set(samples, padSamples);
  return padded;
}

type TtsTask = {
  epoch: number;
  sequence: number;
  text: string;
  speakerId: number;
  speed: number;
};

function send(message: VoiceWorkerResponse): void {
  process.send?.(message);
}

let sherpa: SherpaModule | null = null;
let vad: SherpaVad | null = null;
let vadRelayMode = false;
let offlineAsr: SherpaOfflineRecognizer | null = null;
let onlineAsr: SherpaOnlineRecognizer | null = null;
let onlineStream: SherpaOnlineStream | null = null;
let tts: SherpaOfflineTts | null = null;
let activeTtsEngine: BilingualTtsEngine | null = null;
let activeTtsModelId: VoiceModelId | null = null;
let activeTtsZhOnly = false;
let englishCompanion: EnglishVitsWorker | undefined;

let speechTurn: SpeechTurn | null = null;
const PARTIAL_MIN_SAMPLES = 6_400;
const PARTIAL_DELTA_SAMPLES = 8_000;
const VAD_MAX_SPEECH_SECONDS = 20;
const PRE_ROLL_SAMPLES = 4_800;
const POST_ROLL_SAMPLES = 2_048;
let earlyVad: SherpaVad | null = null;
let earlyStart: number | null = null;
type EarlyTranscript = { cancelled: boolean; from: number; to: number; text: string | null };
let earlyTranscript: EarlyTranscript | null = null;
let activePostRollSamples = POST_ROLL_SAMPLES;
let segmentHistory: SpeechSegmentHistory | null = null;
let recognitionSession = 0;
const PARTIAL_INTERVAL_MS = 550;

let speechActive = false;
let speechGeneration = 0;
let previewStart = 0;
let lastPartialDecodeAt = 0;
let lastPartialSamples = 0;
let lastPartial = "";
let activeTtsEpoch = 0;
type MeloOpeningState = { lastAudibleEpoch: number | null };
const meloOpeningState: MeloOpeningState = { lastAudibleEpoch: null };
let precedingSpeech: { epoch: number; language: NumberSpeechLanguage } | undefined;
let ttsQueue: TtsTask[] = [];
let drainingTts = false;
let synthesizingEpoch: number | null = null;
let asrQueue: Promise<void> = Promise.resolve();
let asrBusy = false;
let lastOfflineDecodeMs = 0;

export function resolveEarlyVadConfig(
  minSilenceDurationMs: number,
): { earlySilenceMs: number; postRollSamples: number } | null {
  if (minSilenceDurationMs < 180) return null;
  const leadMs = minSilenceDurationMs >= 320 ? 160 : 128;
  const earlySilenceMs = Math.max(64, minSilenceDurationMs - leadMs);
  const availableSilenceSamples = Math.floor((earlySilenceMs / 1_000) * 16_000);
  const postRollSamples = Math.min(POST_ROLL_SAMPLES, Math.max(512, availableSilenceSamples - 256));
  return { earlySilenceMs, postRollSamples };
}

function cancelEarlyTranscript(): void {
  if (earlyTranscript !== null) {
    earlyTranscript.cancelled = true;
    earlyTranscript = null;
  }
}

function buildIpaLexiconArg(rawLexicon: string, zhOnly?: boolean): string {
  if (!rawLexicon || zhOnly) return rawLexicon;
  return `${ensureTechIpaLexiconFile()},${rawLexicon}`;
}

function createVits(native: SherpaModule, files: VitsFiles, isMelo: boolean, numThreads: number): VoiceTtsEngine {
  const engine = new native.OfflineTts({
    maxNumSentences: 1, ...(files.ruleFsts ? { ruleFsts: files.ruleFsts } : {}),
    model: { debug: 0, numThreads, provider: "cpu", vits: {
      lengthScale: 1, lexicon: files.lexicon, model: files.modelPath, tokens: files.tokensPath,
      ...(isMelo ? { noiseScale: 0.45, noiseScaleW: 0.6 } : {}),
    } },
  });
  return files.phonemeVoice ? withPiperPhonemes(engine, files.phonemeVoice) : engine;
}

function createRecognizerThreads(): number {
  return Math.min(8, Math.max(1, Math.floor(os.availableParallelism() / 2)));
}

function resetPreview(): void {
  speechGeneration += 1;
  previewStart = 0;
  lastPartialDecodeAt = 0;
  lastPartialSamples = 0;
  lastPartial = "";
}

function initializeEngines(payload: VoiceWorkerInitPayload): {
  sttLoadedModelId: VoiceModelId | null;
  ttsLoadedModelId: VoiceModelId | null;
  vadLoaded: boolean;
} {
  sherpa ??= loadSherpa();
  const numThreads = createRecognizerThreads();
  const isVadRelay = payload.stt?.kind === "vad-relay";
  const isOfflineStt =
    payload.stt !== null &&
    !isVadRelay &&
    payload.stt.kind !== "streaming-paraformer" &&
    payload.stt.kind !== "streaming-transducer";
  const finalSenseVoice = payload.stt?.kind === "streaming-paraformer" && payload.vadModelPath ? payload.stt.finalSenseVoice : undefined;
  speechTurn?.reset();
  const silenceMs = payload.vadModelPath ? payload.minSilenceDurationMs : 0;
  speechTurn = payload.stt !== null && !isVadRelay
    ? new SpeechTurn(Math.max(0, (payload.turnPauseMs ?? 2_000) - silenceMs), send)
    : null;
  const language = payload.recognitionLanguage === "auto" ? "" : payload.recognitionLanguage ?? "";
  recognitionSession += 1;
  earlyVad = null;
  earlyStart = null;
  cancelEarlyTranscript();
  segmentHistory = (isOfflineStt || isVadRelay || finalSenseVoice !== undefined) && payload.vadModelPath !== null
    ? new SpeechSegmentHistory((VAD_MAX_SPEECH_SECONDS + 2) * 16_000 + PRE_ROLL_SAMPLES)
    : null;
  vad = null;
  vadRelayMode = isVadRelay;
  offlineAsr = null;
  onlineAsr = null;
  onlineStream = null;
  tts = null;
  activeTtsEngine = null;
  activeTtsModelId = null;
  activeTtsZhOnly = false;
  englishCompanion = undefined;
  meloOpeningState.lastAudibleEpoch = null;
  speechActive = false;
  resetPreview();
  asrBusy = false;
  lastOfflineDecodeMs = 0;

  if (payload.vadModelPath !== null) {
    const vadConfig = {
      debug: 0, numThreads: 1, provider: "cpu", sampleRate: 16_000,
      sileroVad: {
        maxSpeechDuration: VAD_MAX_SPEECH_SECONDS,
        minSilenceDuration: Math.max(0.18, payload.minSilenceDurationMs / 1_000),
        minSpeechDuration: 0.12, model: payload.vadModelPath,
        threshold: payload.vadThreshold, windowSize: 512,
      },
    };
    vad = new sherpa.Vad(vadConfig, 60);
    const earlyConfig = !isVadRelay && segmentHistory !== null ? resolveEarlyVadConfig(payload.minSilenceDurationMs) : null;
    activePostRollSamples = earlyConfig?.postRollSamples ?? POST_ROLL_SAMPLES;
    if (earlyConfig !== null) {
      // Same window/speech bounds with shorter silence runs speculative STT before final confirmation.
      earlyVad = new sherpa.Vad({
        ...vadConfig,
        sileroVad: { ...vadConfig.sileroVad, minSilenceDuration: earlyConfig.earlySilenceMs / 1_000 },
      }, 60);
    }
  }

  let sttLoadedModelId: VoiceModelId | null = null;
  const senseVoice = payload.stt?.kind === "sense-voice" ? payload.stt : finalSenseVoice;
  if (senseVoice) {
    offlineAsr = new sherpa.OfflineRecognizer({
      featConfig: { featureDim: 80, sampleRate: 16_000 },
      modelConfig: {
        debug: 0,
        numThreads,
        provider: "cpu",
        senseVoice: {
          language,
          model: senseVoice.modelPath,
          useInverseTextNormalization: 1,
        },
        tokens: senseVoice.tokensPath,
      },
    });
  }
  if (payload.stt?.kind === "sense-voice") {
    sttLoadedModelId = payload.stt.modelId;
  } else if (payload.stt?.kind === "offline-paraformer") {
    offlineAsr = new sherpa.OfflineRecognizer({
      featConfig: { featureDim: 80, sampleRate: 16_000 },
      modelConfig: {
        debug: 0,
        numThreads,
        paraformer: { model: payload.stt.modelPath },
        provider: "cpu",
        tokens: payload.stt.tokensPath,
      },
    });
    sttLoadedModelId = payload.stt.modelId;
  } else if (payload.stt?.kind === "whisper") {
    offlineAsr = new sherpa.OfflineRecognizer({
      featConfig: { featureDim: 80, sampleRate: 16_000 },
      modelConfig: {
        debug: 0,
        numThreads,
        provider: "cpu",
        tokens: payload.stt.tokensPath,
        whisper: {
          decoder: payload.stt.decoderPath,
          encoder: payload.stt.encoderPath,
          language,
          task: "transcribe",
        },
      },
    });
    sttLoadedModelId = payload.stt.modelId;
  } else if (payload.stt?.kind === "fire-red-asr") {
    offlineAsr = new sherpa.OfflineRecognizer({
      featConfig: { featureDim: 80, sampleRate: 16_000 },
      modelConfig: {
        debug: 0,
        fireRedAsr: {
          decoder: payload.stt.decoderPath,
          encoder: payload.stt.encoderPath,
        },
        numThreads,
        provider: "cpu",
        tokens: payload.stt.tokensPath,
      },
    });
    sttLoadedModelId = payload.stt.modelId;
  } else if (payload.stt?.kind === "streaming-paraformer") {
    onlineAsr = new sherpa.OnlineRecognizer({
      decodingMethod: "greedy_search",
      enableEndpoint: 1,
      featConfig: { featureDim: 80, sampleRate: 16_000 },
      modelConfig: {
        debug: 0,
        numThreads,
        paraformer: {
          decoder: payload.stt.decoderPath,
          encoder: payload.stt.encoderPath,
        },
        provider: "cpu",
        tokens: payload.stt.tokensPath,
      },
      rule1MinTrailingSilence: 1.6,
      rule2MinTrailingSilence: Math.max(0.18, payload.minSilenceDurationMs / 1_000),
      rule3MinUtteranceLength: 20,
    });
    onlineStream = onlineAsr.createStream();
    sttLoadedModelId = payload.stt.modelId;
  } else if (payload.stt?.kind === "streaming-transducer") {
    onlineAsr = new sherpa.OnlineRecognizer({
      decodingMethod: "greedy_search",
      enableEndpoint: 1,
      featConfig: { featureDim: 80, sampleRate: 16_000 },
      modelConfig: {
        debug: 0,
        numThreads,
        provider: "cpu",
        tokens: payload.stt.tokensPath,
        transducer: {
          decoder: payload.stt.decoderPath,
          encoder: payload.stt.encoderPath,
          joiner: payload.stt.joinerPath,
        },
      },
      rule1MinTrailingSilence: 1.6,
      rule2MinTrailingSilence: Math.max(0.18, payload.minSilenceDurationMs / 1_000),
      rule3MinUtteranceLength: 20,
    });
    onlineStream = onlineAsr.createStream();
    sttLoadedModelId = payload.stt.modelId;
  }

  let ttsLoadedModelId: VoiceModelId | null = null;
  if (payload.tts?.kind === "moss-tts-nano") {
    tts = new MossTtsEngine(payload.tts);
    ttsLoadedModelId = payload.tts.modelId;
  } else if (payload.tts?.kind === "qwen3-tts") {
    tts = new QwenTtsEngine(payload.tts);
    ttsLoadedModelId = payload.tts.modelId;
  } else if (payload.tts?.kind === "kokoro") {
    const kokoroLexicon = buildIpaLexiconArg(payload.tts.lexicon, payload.tts.zhOnly);
    tts = new sherpa.OfflineTts({
      maxNumSentences: 1,
      ...(payload.tts.ruleFsts ? { ruleFsts: payload.tts.ruleFsts } : {}),
      model: {
        debug: 0,
        kokoro: {
          lengthScale: 1.0,
          ...(kokoroLexicon ? { lexicon: kokoroLexicon } : {}),
          model: payload.tts.modelPath,
          tokens: payload.tts.tokensPath,
          voices: payload.tts.voicesPath,
        },
        numThreads,
        provider: "cpu",
      },
    });
    ttsLoadedModelId = payload.tts.modelId;
    activeTtsZhOnly = Boolean(payload.tts.zhOnly);
  } else if (payload.tts?.kind === "matcha") {
    const matchaLexicon = buildIpaLexiconArg(payload.tts.lexicon, payload.tts.zhOnly);
    tts = new sherpa.OfflineTts({
      maxNumSentences: 1,
      ...(payload.tts.ruleFsts ? { ruleFsts: payload.tts.ruleFsts } : {}),
      model: {
        debug: 0,
        matcha: {
          acousticModel: payload.tts.acousticModelPath,
          lengthScale: 1.0,
          ...(matchaLexicon ? { lexicon: matchaLexicon } : {}),
          tokens: payload.tts.tokensPath,
          vocoder: payload.tts.vocoderPath,
        },
        numThreads: Math.min(4, numThreads),
        provider: "cpu",
      },
    });
    ttsLoadedModelId = payload.tts.modelId;
    activeTtsZhOnly = Boolean(payload.tts.zhOnly);
  } else if (payload.tts?.kind === "vits") {
    if (payload.tts.englishCompanion) {
      englishCompanion = new EnglishVitsWorker(__filename, payload.tts.englishCompanion);
      if (payload.tts.englishCompanion.kind === "piper" || payload.tts.modelId === "vits-vctk-en") {
        void englishCompanion.warmUp().catch(() => undefined);
      }
    }
    tts = createVits(sherpa, payload.tts, payload.tts.modelId === "vits-melo-tts-zh-en", numThreads);
    ttsLoadedModelId = payload.tts.modelId;
    activeTtsZhOnly = payload.tts.zhOnly ?? ttsLoadedModelId === "vits-zh-ll";
  }

  if (tts !== null && payload.tts !== null) {
    activeTtsEngine = payload.tts.kind;
    activeTtsModelId = ttsLoadedModelId;
  }

  return {
    sttLoadedModelId,
    ttsLoadedModelId,
    vadLoaded: vad !== null,
  };
}

async function decodeOfflineText(recognizer: SherpaOfflineRecognizer, samples: Float32Array): Promise<string> {
  const stream = recognizer.createStream();
  stream.acceptWaveform({ sampleRate: 16_000, samples: padSpeechSegment(samples) });
  return cleanTranscript((await recognizer.decodeAsync(stream)).text);
}

function checkEarlyEndpoint(samples: Float32Array): void {
  const recognizer = offlineAsr;
  if (earlyVad === null || segmentHistory === null || recognizer === null) return;
  const session = recognitionSession;
  earlyVad.acceptWaveform(samples);
  if (earlyTranscript !== null && earlyVad.isDetected()) cancelEarlyTranscript();
  while (!earlyVad.isEmpty()) {
    const part = earlyVad.front(false);
    earlyVad.pop();
    // A brief pause can split the early detector's segments while the actual utterance continues.
    earlyStart ??= part.start;
    const from = segmentHistory.contextStart(earlyStart, PRE_ROLL_SAMPLES);
    const to = part.start + part.samples.length + activePostRollSamples;
    const audio = segmentHistory.read(from, to);
    if (audio === null) continue;
    cancelEarlyTranscript();
    const candidate: EarlyTranscript = { cancelled: false, from, to, text: null };
    earlyTranscript = candidate;
    asrQueue = asrQueue.then(async () => {
      if (candidate.cancelled || session !== recognitionSession) return;
      asrBusy = true;
      const startedAt = Date.now();
      try {
        candidate.text = await decodeOfflineText(recognizer, audio);
        if (session === recognitionSession) {
          lastOfflineDecodeMs = Date.now() - startedAt;
        }
      } catch {
        // The confirmed endpoint retries through the normal error-reporting path.
      } finally {
        asrBusy = false;
      }
    });
  }
}

function enqueueOfflineDecode(samples: Float32Array, hint: EarlyTranscript | null, streamingDraft = ""): void {
  const recognizer = offlineAsr;
  const turn = speechTurn;
  if (recognizer === null || turn === null || samples.length < 1_600) return;
  turn.ensureEndpoint();
  turn.beginDecode();
  const session = recognitionSession;
  asrQueue = asrQueue.then(async () => {
    if (session !== recognitionSession) return;
    asrBusy = true;
    const startedAt = Date.now();
    try {
      const text = hint?.text ?? await decodeOfflineText(recognizer, samples);
      if (session !== recognitionSession) return;
      if (hint?.text == null) lastOfflineDecodeMs = Date.now() - startedAt;
      turn.appendSegment(text || streamingDraft, samples, (pair, availableMs) => {
        // Use the normal serial recognizer queue; this speculative pass never holds the send timer.
        const estimateMs = Math.max(250, 1.5 * lastOfflineDecodeMs * pair.length / samples.length);
        const review = asrQueue.then(async () => {
          if (session !== recognitionSession || availableMs() <= estimateMs) return null;
          asrBusy = true;
          try {
            return await decodeOfflineText(recognizer, pair);
          } finally {
            asrBusy = false;
          }
        });
        asrQueue = review.then(() => undefined, () => undefined);
        return review;
      });
    } catch (error) {
      if (session !== recognitionSession) return;
      if (streamingDraft) { turn.appendSegment(streamingDraft); return; }
      send({
        message: error instanceof Error ? error.message : String(error),
        type: "error",
      });
    } finally {
      if (session === recognitionSession) turn.endDecode();
      asrBusy = false;
    }
  });
}

function enqueueOfflinePartialPreview(samples: Float32Array, generation: number): void {
  const recognizer = offlineAsr;
  if (recognizer === null || samples.length < PARTIAL_MIN_SAMPLES) return;
  lastPartialDecodeAt = Date.now();
  const padded = padSpeechSegment(samples, 640);
  asrQueue = asrQueue.then(async () => {
    if (generation !== speechGeneration || !speechActive || recognizer !== offlineAsr) return;
    asrBusy = true;
    const startedAt = Date.now();
    try {
      const stream = recognizer.createStream();
      stream.acceptWaveform({ sampleRate: 16_000, samples: padded });
      const result = await recognizer.decodeAsync(stream);
      lastOfflineDecodeMs = Date.now() - startedAt;
      if (generation !== speechGeneration || !speechActive || recognizer !== offlineAsr) return;
      const text = cleanTranscript(result.text);
      if (text.length > 0 && text !== lastPartial) {
        lastPartial = text;
        speechTurn?.preview(text);
      }
    } catch {
      // Ignore transient partial decode failures; final utterance decode still reports real errors.
    } finally {
      asrBusy = false;
    }
  });
}

function drainVadSegments(): void {
  if (vad === null) return;
  while (!vad.isEmpty()) {
    const segment = vad.front(false);
    vad.pop();
    if (offlineAsr !== null || vadRelayMode) {
      const end = segment.start + segment.samples.length;
      const from = segmentHistory?.contextStart(segment.start, PRE_ROLL_SAMPLES) ?? segment.start;
      const to = vad.isDetected() ? end : end + activePostRollSamples;
      const audio = segmentHistory?.read(from, to);
      if (vadRelayMode) {
        const segmentAudio = audio ?? segmentHistory?.read(from, end) ?? segment.samples;
        send({
          pcm16Base64: float32ToPcm16Base64(padSpeechSegment(segmentAudio, 1_280)),
          sampleRate: 16_000,
          type: "vad.segment",
        });
        segmentHistory?.confirm(end);
        if (speechActive) {
          resetPreview();
          previewStart = end;
        }
      } else {
        const hint = audio && earlyTranscript?.from === from && earlyTranscript.to === to ? earlyTranscript : null;
        if (earlyTranscript !== null && earlyTranscript !== hint) {
          earlyTranscript.cancelled = true;
        }
        const draft = onlineAsr && onlineStream ? cleanTranscript(onlineAsr.getResult(onlineStream).text) : "";
        enqueueOfflineDecode(audio ?? segmentHistory?.read(from, end) ?? segment.samples, hint, draft);
        if (onlineAsr) onlineStream = onlineAsr.createStream();
        segmentHistory?.confirm(end);
        if (speechActive) {
          resetPreview();
          previewStart = end;
        }
        earlyStart = null;
        earlyTranscript = null;
      }
    }
  }
}

function handleAudioChunk(pcm16Base64: string): void {
  const samples = pcm16Base64ToFloat32(pcm16Base64);
  if (samples.length === 0) return;

  let speechEndedThisChunk = false;
  if (vad !== null) {
    const prevSpeechActive = speechActive;
    segmentHistory?.append(samples);
    checkEarlyEndpoint(samples);
    vad.acceptWaveform(samples);
    const detected = vad.isDetected();
    if (!prevSpeechActive && detected) {
      speechActive = true;
      resetPreview();
      if (segmentHistory !== null) previewStart = segmentHistory.contextStart(segmentHistory.endSample - samples.length, PRE_ROLL_SAMPLES);
      speechTurn?.start();
      send({ timestampMs: Date.now(), type: "vad.speech_started" });
    } else if (prevSpeechActive && !detected) {
      speechActive = false;
      speechEndedThisChunk = true;
      resetPreview();
      speechTurn?.end();
      send({ timestampMs: Date.now(), type: "vad.speech_ended" });
    }
    drainVadSegments();
    const activeSpeechSamples = (segmentHistory?.endSample ?? previewStart) - previewStart;
    if (
      offlineAsr !== null && onlineAsr === null &&
      speechActive &&
      !asrBusy &&
      earlyTranscript === null &&
      (earlyVad === null || earlyVad.isDetected()) &&
      segmentHistory !== null &&
      activeSpeechSamples - lastPartialSamples >= (lastPartialSamples === 0 ? PARTIAL_MIN_SAMPLES : PARTIAL_DELTA_SAMPLES) &&
      Date.now() - lastPartialDecodeAt >= Math.max(PARTIAL_INTERVAL_MS, lastOfflineDecodeMs * 3)
    ) {
      lastPartialSamples = activeSpeechSamples;
      const audio = segmentHistory.read(previewStart, segmentHistory.endSample);
      if (audio !== null) enqueueOfflinePartialPreview(audio, speechGeneration);
    }
  }

  if (onlineAsr !== null && onlineStream !== null) {
    onlineStream.acceptWaveform({ sampleRate: 16_000, samples });
    while (onlineAsr.isReady(onlineStream)) {
      onlineAsr.decode(onlineStream);
    }
    const endpoint = onlineAsr.isEndpoint(onlineStream) || speechEndedThisChunk;
    if (offlineAsr !== null && !speechActive) {
      if (endpoint) onlineStream = onlineAsr.createStream();
      return;
    }
    if (endpoint && offlineAsr === null) {
      onlineStream.acceptWaveform({ sampleRate: 16_000, samples: new Float32Array(3_200) });
      while (onlineAsr.isReady(onlineStream)) {
        onlineAsr.decode(onlineStream);
      }
      const finalText = cleanTranscript(onlineAsr.getResult(onlineStream).text);
      if (finalText && vad === null) speechTurn?.end();
      else if (finalText) speechTurn?.ensureEndpoint();
      speechTurn?.appendSegment(finalText);
      onlineAsr.reset(onlineStream);
      lastPartial = "";
      return;
    }
    const partialText = cleanTranscript(onlineAsr.getResult(onlineStream).text);
    if (partialText.length > 0 && partialText !== lastPartial) {
      lastPartial = partialText;
      if (vad === null) speechTurn?.start();
      speechTurn?.preview(partialText);
    }
  }
}

function handleFlush(): void {
  speechActive = false;
  resetPreview();
  earlyVad?.flush();
  while (earlyVad !== null && !earlyVad.isEmpty()) earlyVad.pop();
  vad?.flush();
  drainVadSegments();
  earlyStart = null;
  cancelEarlyTranscript();
  if (onlineAsr !== null && onlineStream !== null) {
    if (offlineAsr === null) speechTurn?.appendSegment(cleanTranscript(onlineAsr.getResult(onlineStream).text));
    onlineStream = onlineAsr.createStream();
  }
  speechTurn?.flush();
}

export function isNoAudioTtsError(error: unknown): boolean {
  const message = error instanceof Error ? error.message : String(error);
  return /produced no audio/iu.test(message) || /failed to convert/iu.test(message);
}

export async function synthesizeTtsTask(
  engine: SherpaOfflineTts,
  task: TtsTask,
  getActiveEpoch: () => number,
  emitMessage: (message: VoiceWorkerResponse) => void,
  prepareText?: (text: string) => string,
  meloOpening?: MeloOpeningState,
  english?: VoiceTtsEngine & { readonly kind?: EnglishVitsFiles["kind"] },
  language = numberSpeechLanguage(task.text),
): Promise<void> {
  try {
    const narration = prepareTtsNarration(task.text, language);
    const parts = english ? splitVitsLanguages(narration) : [{ text: narration, english: false, weight: 1 }];
    // A cold bilingual audition must not fall silent mid-sentence while the English model loads.
    if (english && parts.some(part => part.english)) await english.warmUp?.();
    const totalWeight = parts.reduce((sum, part) => sum + part.weight, 0);
    let previousWeight = 0;
    for (const part of parts) {
      if (task.epoch < getActiveEpoch()) return;
      const prepared = part.english
        ? normalizeTextForBilingualTts(part.text, english?.kind === "piper" ? "piper" : "vits")
        : prepareText?.(part.text) ?? part.text;
      const spoken = ttsProsody(prepared);
      if (/[\p{L}\p{N}]/u.test(spoken)) {
        const source = part.english && english ? english : engine;
        const sid = Math.max(0, Math.min(task.speakerId, Math.max(0, source.numSpeakers - 1)));
        const opening = english && !part.english ? undefined : meloOpening;
        const needsPause = opening !== undefined && opening.lastAudibleEpoch !== task.epoch && /^[\p{L}\p{N}]/u.test(spoken);
        let emitted = 0;
        const emitAudio = (samples: Float32Array, sampleRate: number, progress: number): void => {
          if (!samples.length) return;
          emitMessage({ epoch: task.epoch, sequence: task.sequence, text: task.text, type: "tts.audio", sampleRate,
            pcm16Base64: float32ToPcm16Base64(samples),
            ...(progress > 0 && progress <= 1 ? { clauseProgress: (previousWeight + progress * part.weight) / totalWeight } : {}),
          });
          emitted += samples.length;
          if (opening) opening.lastAudibleEpoch = task.epoch;
        };
        const audio = await source.generateAsync({
          enableExternalBuffer: false, sid, speed: task.speed, text: needsPause ? `,${spoken}` : spoken,
          onProgress: ({ samples, progress }) => {
            if (task.epoch < getActiveEpoch()) return false;
            emitAudio(samples, source.sampleRate, progress);
            return true;
          },
        }).catch((error: unknown) => {
          if (isNoAudioTtsError(error)) return null;
          throw error;
        });
        if (task.epoch < getActiveEpoch()) return;
        if (audio) emitAudio(audio.samples.subarray(emitted), audio.sampleRate, 1);
      }
      previousWeight += part.weight;
    }
    if (task.epoch >= getActiveEpoch()) emitMessage({ epoch: task.epoch, sequence: task.sequence, type: "tts.done" });
  } catch (error) {
    if (task.epoch >= getActiveEpoch() && !isNoAudioTtsError(error)) {
      emitMessage({
        epoch: task.epoch,
        message: error instanceof Error ? error.message : String(error),
        type: "error",
      });
    }
    if (task.epoch >= getActiveEpoch()) {
      emitMessage({ epoch: task.epoch, sequence: task.sequence, type: "tts.done" });
    }
  }
}

async function drainTtsQueue(): Promise<void> {
  if (drainingTts) return;
  drainingTts = true;
  try {
    const engine = activeTtsEngine ?? "matcha";
    const prepareText = engine === "qwen3-tts" || engine === "moss-tts-nano" ? (text: string) => text :
      activeTtsZhOnly || activeTtsModelId === "vits-zh-ll"
        ? normalizeTextForZhOnlyTts
        : (text: string) => normalizeTextForBilingualTts(text, engine);
    while (ttsQueue.length > 0) {
      const task = ttsQueue.shift();
      if (task === undefined || task.epoch < activeTtsEpoch || tts === null) continue;
      synthesizingEpoch = task.epoch;
      const defaultLanguage = activeTtsModelId === "vits-vctk-en" ? "en" : "zh";
      const fallback = precedingSpeech?.epoch === task.epoch ? precedingSpeech.language : defaultLanguage;
      const language = activeTtsZhOnly && !englishCompanion ? "zh" : numberSpeechLanguage(task.text, fallback);
      precedingSpeech = { epoch: task.epoch, language };
      await synthesizeTtsTask(tts, task, () => activeTtsEpoch, send, prepareText,
        activeTtsModelId === "vits-melo-tts-zh-en" || englishCompanion?.isMelo ? meloOpeningState : undefined, englishCompanion, language);
    }
  } finally {
    synthesizingEpoch = null;
    drainingTts = false;
  }
}

function handleReset(): void {
  recognitionSession += 1;
  tts?.cancel?.();
  segmentHistory?.reset();
  earlyVad?.reset();
  earlyStart = null;
  cancelEarlyTranscript();
  activeTtsEpoch = Math.max(activeTtsEpoch + 1, Date.now());
  meloOpeningState.lastAudibleEpoch = null;
  ttsQueue = [];
  vad?.reset();
  if (onlineAsr !== null && onlineStream !== null) {
    onlineAsr.reset(onlineStream);
  }
  speechActive = false;
  resetPreview();
  speechTurn?.reset();
}

const threadData = workerData as { kind?: string; files: EnglishVitsFiles } | null;
if (!isMainThread && threadData?.kind === "aster-vits-english") {
  runEnglishVitsWorker(createVits(loadSherpa(), threadData.files, threadData.files.kind === "melo", 4));
} else if (typeof process.send === "function" && !process.env.VITEST) {
  let closing = false;
  const shutdown = (): void => {
    if (closing) return;
    closing = true;
    activeTtsEpoch = Number.MAX_SAFE_INTEGER;
    ttsQueue = [];
    void Promise.allSettled([tts?.dispose?.(), englishCompanion?.dispose()]).finally(() => process.exit(0));
  };
  process.once("disconnect", shutdown);
  process.on("message", (rawMessage: VoiceWorkerRequest) => {
    switch (rawMessage.type) {
      case "init":
        try {
          const result = initializeEngines(rawMessage.payload);
          send({
            requestId: rawMessage.requestId,
            sttLoadedModelId: result.sttLoadedModelId,
            ttsLoadedModelId: result.ttsLoadedModelId,
            type: "initialized",
            vadLoaded: result.vadLoaded,
          });
          const initializedTts = tts;
          const initializedOfflineAsr = offlineAsr;
          if (rawMessage.payload.stt !== null) void englishCompanion?.warmUp().catch(() => undefined);
          setImmediate(() => {
            if (rawMessage.payload.stt !== null && initializedTts && tts === initializedTts && ttsQueue.length === 0) {
              void initializedTts.warmUp?.().catch(() => undefined);
            }
            if (initializedOfflineAsr !== null && offlineAsr === initializedOfflineAsr && !speechActive && !asrBusy) {
              asrQueue = asrQueue.then(async () => {
                if (offlineAsr !== initializedOfflineAsr || speechActive || asrBusy) return;
                asrBusy = true;
                try {
                  const stream = initializedOfflineAsr.createStream();
                  stream.acceptWaveform({ sampleRate: 16_000, samples: new Float32Array(4_800) });
                  await initializedOfflineAsr.decodeAsync(stream);
                } catch {
                  // Ignore warmup failures; actual recognition requests report errors normally.
                } finally {
                  asrBusy = false;
                }
              });
            }
          });
        } catch (error) {
          send({
            message: error instanceof Error ? error.message : String(error),
            requestId: rawMessage.requestId,
            type: "init.error",
          });
        }
        return;
      case "audio":
        handleAudioChunk(rawMessage.pcm16Base64);
        return;
      case "flush":
        handleFlush();
        return;
      case "reset":
        handleReset();
        return;
      case "tts.speak":
        if (rawMessage.epoch < activeTtsEpoch) return;
        ttsQueue.push({
          epoch: rawMessage.epoch,
          sequence: rawMessage.sequence,
          speakerId: rawMessage.speakerId,
          speed: rawMessage.speed,
          text: rawMessage.text,
        });
        void drainTtsQueue();
        return;
      case "tts.cancel":
        activeTtsEpoch = Math.max(activeTtsEpoch, rawMessage.epoch);
        if (synthesizingEpoch !== null && synthesizingEpoch < activeTtsEpoch) tts?.cancel?.();
        ttsQueue = ttsQueue.filter((item) => item.epoch >= activeTtsEpoch);
        return;
      case "shutdown":
        shutdown();
        return;
    }
  });
}
