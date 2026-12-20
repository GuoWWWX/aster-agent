import { prepareTtsNarration, ttsProsody } from "./tts-punctuation.js";
import { numberSpeechLanguage, type NumberSpeechLanguage } from "./tts-numeric-expressions.js";
import { z } from "zod";
import type { VoiceEvent } from "@agent/protocol";
import type { ModelConfiguration } from "@agent/core";
import { PcmVadSegmenter } from "./pcm-vad-segmenter.js";
import { SpeechTurn } from "./speech-turn.js";

const TTS_DEFAULT_PCM_RATE = 24_000;
const CHUNK_DURATION_SECONDS = 0.4;
const MIN_STT_SEGMENT_BYTES = 3_200;

export class OnlineVoiceError extends Error {}

export function cleanOnlineTranscript(raw: string): string {
  const cleaned = raw.replace(/<\|[^|]+\|>/gu, "").replace(/\s+/gu, " ").trim();
  if (cleaned.length === 0 || !/[\p{L}\p{N}]/u.test(cleaned)) return "";
  return cleaned;
}

export function encodePcm16ToWav(pcm16: Buffer, sampleRate = 16_000): Buffer {
  const alignedLength = pcm16.length - (pcm16.length % 2);
  const data = alignedLength === pcm16.length ? pcm16 : pcm16.subarray(0, alignedLength);
  const header = Buffer.alloc(44);
  header.write("RIFF", 0, "ascii");
  header.writeUInt32LE(36 + data.length, 4);
  header.write("WAVE", 8, "ascii");
  header.write("fmt ", 12, "ascii");
  header.writeUInt32LE(16, 16);
  header.writeUInt16LE(1, 20);
  header.writeUInt16LE(1, 22);
  header.writeUInt32LE(sampleRate, 24);
  header.writeUInt32LE(sampleRate * 2, 28);
  header.writeUInt16LE(2, 32);
  header.writeUInt16LE(16, 34);
  header.write("data", 36, "ascii");
  header.writeUInt32LE(data.length, 40);
  return Buffer.concat([header, data]);
}

export function parseWavToPcm16(wav: Buffer): { pcm16: Buffer; sampleRate: number } {
  if (wav.length < 44 || wav.toString("ascii", 0, 4) !== "RIFF" || wav.toString("ascii", 8, 12) !== "WAVE") {
    throw new OnlineVoiceError("在线语音合成返回的 WAV 音频格式无效。");
  }
  let channels = 0;
  let sampleRate = 0;
  let bitsPerSample = 0;
  let audioFormat = 0;
  let dataStart = -1;
  let dataEnd = 0;
  let offset = 12;

  while (offset + 8 <= wav.length) {
    const chunkId = wav.toString("ascii", offset, offset + 4);
    const chunkSize = wav.readUInt32LE(offset + 4);
    const bodyStart = offset + 8;
    const bodyEnd = chunkSize === 0xffff_ffff ? wav.length : Math.min(wav.length, bodyStart + chunkSize);
    if (chunkId === "fmt " && bodyEnd - bodyStart >= 16) {
      audioFormat = wav.readUInt16LE(bodyStart);
      channels = wav.readUInt16LE(bodyStart + 2);
      sampleRate = wav.readUInt32LE(bodyStart + 4);
      bitsPerSample = wav.readUInt16LE(bodyStart + 14);
    } else if (chunkId === "data") {
      dataStart = bodyStart;
      dataEnd = bodyEnd;
      break;
    }
    offset = bodyStart + chunkSize + (chunkSize % 2);
  }

  if (audioFormat !== 1 || bitsPerSample !== 16 || channels < 1 || sampleRate <= 0 || dataStart < 0) {
    throw new OnlineVoiceError("在线语音合成返回的音频不是 16-bit PCM WAV 格式。");
  }

  const raw = wav.subarray(dataStart, dataEnd);
  if (channels === 1) {
    const evenLength = raw.length - (raw.length % 2);
    return { pcm16: Buffer.from(raw.subarray(0, evenLength)), sampleRate };
  }

  const bytesPerFrame = channels * 2;
  const frameCount = Math.floor(raw.length / bytesPerFrame);
  const mono = Buffer.allocUnsafe(frameCount * 2);
  for (let frame = 0; frame < frameCount; frame += 1) {
    let sum = 0;
    for (let ch = 0; ch < channels; ch += 1) {
      sum += raw.readInt16LE(frame * bytesPerFrame + ch * 2);
    }
    const avg = Math.max(-32_768, Math.min(32_767, Math.round(sum / channels)));
    mono.writeInt16LE(avg, frame * 2);
  }
  return { pcm16: mono, sampleRate };
}

function isWavBuffer(buf: Buffer): boolean {
  return buf.length >= 12 && buf.toString("ascii", 0, 4) === "RIFF" && buf.toString("ascii", 8, 12) === "WAVE";
}

function looksLikeNonPcmAudio(contentType: string, bytes: Buffer): boolean {
  if (/(?:mpeg|mp3|ogg|opus|aac|flac|webm)/iu.test(contentType)) return true;
  if (bytes.length >= 3 && bytes.toString("ascii", 0, 3) === "ID3") return true;
  return bytes.length >= 2 && bytes[0] === 0xff && (bytes[1]! & 0xe0) === 0xe0;
}

function validateOnlineConfig(configuration: ModelConfiguration): void {
  if (configuration.authentication !== undefined && configuration.authentication.type !== "api-key") {
    throw new OnlineVoiceError("当前账号授权暂不支持在线语音接口，请选择 API Key 供应商。");
  }
  if (!["openai-responses", "openai-chat-completions"].includes(configuration.apiFormat)) {
    throw new OnlineVoiceError("当前在线语音仅支持 OpenAI 兼容格式供应商（OpenAI Chat Completions / Responses）。");
  }
}

function redactErrorReason(raw: string, apiKey: string): string {
  const safe = apiKey.length > 0 ? raw.replaceAll(apiKey, "[redacted]") : raw;
  return safe.trim().slice(0, 500);
}

async function readErrorReason(response: Response, apiKey: string): Promise<string> {
  try {
    const raw = (await response.text()).slice(0, 8_192);
    const parsed = z.union([
      z.object({ error: z.object({ message: z.string() }) }),
      z.object({ message: z.string() }),
    ]).safeParse(JSON.parse(raw));
    if (parsed.success) {
      const msg = "error" in parsed.data ? parsed.data.error.message : parsed.data.message;
      return redactErrorReason(msg, apiKey);
    }
    return redactErrorReason(raw, apiKey);
  } catch {
    return "";
  }
}

/** OpenAI-compatible HTTP client for online speech-to-text and text-to-speech. */
export class OnlineVoiceAdapter {
  public constructor(private readonly fetcher: typeof fetch = fetch) {}

  public async transcribe(
    configuration: ModelConfiguration,
    pcm16: Buffer,
    options: { language?: "auto" | "zh" | "en"; sampleRate?: number; signal: AbortSignal },
  ): Promise<string> {
    options.signal.throwIfAborted();
    validateOnlineConfig(configuration);
    const wav = encodePcm16ToWav(pcm16, options.sampleRate ?? 16_000);
    const form = new FormData();
    form.set("file", new Blob([new Uint8Array(wav)], { type: "audio/wav" }), "audio.wav");
    form.set("model", configuration.modelId);
    form.set("response_format", "json");
    if (options.language === "zh" || options.language === "en") {
      form.set("language", options.language);
    }

    const endpoint = `${configuration.baseUrl.replace(/\/+$/u, "")}/audio/transcriptions`;
    const response = await this.fetcher(endpoint, {
      body: form,
      headers: { Authorization: `Bearer ${configuration.apiKey}` },
      method: "POST",
      redirect: "error",
      signal: AbortSignal.any([options.signal, AbortSignal.timeout(45_000)]),
    });
    if (!response.ok) {
      const reason = await readErrorReason(response, configuration.apiKey);
      throw new OnlineVoiceError(`在线语音识别请求失败（HTTP ${response.status}）${reason ? `：${reason}` : ""}。`);
    }

    const bodyText = await response.text();
    const contentType = response.headers.get("content-type") ?? "";
    if (!contentType.includes("json")) {
      const trimmed = bodyText.trim();
      if (!trimmed.startsWith("{")) return cleanOnlineTranscript(trimmed);
    }
    const parsed = z.object({ text: z.string() }).safeParse(JSON.parse(bodyText));
    if (!parsed.success) {
      throw new OnlineVoiceError("在线语音识别服务未返回有效文本内容。");
    }
    return cleanOnlineTranscript(parsed.data.text);
  }

  public async synthesize(
    configuration: ModelConfiguration,
    input: { signal: AbortSignal; speed: number; text: string; voice: string },
    onPcmChunk: (chunk: Buffer, sampleRate: number, progress: number) => void,
  ): Promise<void> {
    input.signal.throwIfAborted();
    validateOnlineConfig(configuration);
    const endpoint = `${configuration.baseUrl.replace(/\/+$/u, "")}/audio/speech`;
    const voiceName = input.voice.trim() || "alloy";

    const sendSpeech = (responseFormat: "pcm" | "wav"): Promise<Response> =>
      this.fetcher(endpoint, {
        body: JSON.stringify({
          input: input.text,
          model: configuration.modelId,
          response_format: responseFormat,
          speed: input.speed,
          voice: voiceName,
        }),
        headers: {
          Authorization: `Bearer ${configuration.apiKey}`,
          "Content-Type": "application/json",
        },
        method: "POST",
        redirect: "error",
        signal: AbortSignal.any([input.signal, AbortSignal.timeout(60_000)]),
      });

    let response = await sendSpeech("pcm");
    if (!response.ok && (response.status === 400 || response.status === 422)) {
      await response.body?.cancel();
      response = await sendSpeech("wav");
    } else if (response.ok) {
      const contentType = response.headers.get("content-type") ?? "";
      if (looksLikeNonPcmAudio(contentType, Buffer.alloc(0))) {
        await response.body?.cancel();
        response = await sendSpeech("wav");
      }
    }

    if (!response.ok) {
      const reason = await readErrorReason(response, configuration.apiKey);
      throw new OnlineVoiceError(`在线语音合成请求失败（HTTP ${response.status}）${reason ? `：${reason}` : ""}。`);
    }

    let payloadBytes = Buffer.from(await response.arrayBuffer());
    if (looksLikeNonPcmAudio(response.headers.get("content-type") ?? "", payloadBytes)) {
      const wavRetry = await sendSpeech("wav");
      if (!wavRetry.ok) {
        const reason = await readErrorReason(wavRetry, configuration.apiKey);
        throw new OnlineVoiceError(`在线语音合成请求失败（HTTP ${wavRetry.status}）${reason ? `：${reason}` : ""}。`);
      }
      payloadBytes = Buffer.from(await wavRetry.arrayBuffer());
    }

    input.signal.throwIfAborted();
    const { pcm16, sampleRate } = isWavBuffer(payloadBytes)
      ? parseWavToPcm16(payloadBytes)
      : {
          pcm16: payloadBytes.subarray(0, payloadBytes.length - (payloadBytes.length % 2)),
          sampleRate: TTS_DEFAULT_PCM_RATE,
        };
    if (pcm16.length === 0) return;

    const chunkBytes = Math.max(2, Math.floor(sampleRate * CHUNK_DURATION_SECONDS) * 2);
    for (let offset = 0; offset < pcm16.length; offset += chunkBytes) {
      input.signal.throwIfAborted();
      const end = Math.min(pcm16.length, offset + chunkBytes);
      onPcmChunk(pcm16.subarray(offset, end), sampleRate, end / pcm16.length);
    }
  }
}

export type OnlineVoiceSessionConfig = {
  minSilenceDurationMs: number;
  recognitionLanguage: "auto" | "zh" | "en";
  sttConfig: ModelConfiguration | null;
  turnPauseMs: number;
  useInternalVad: boolean;
  vadThreshold: number;
};

/** Coordinates online STT segmentation/queueing and abortable ordered online TTS playback. */
export class OnlineVoiceSession {
  private readonly vad: PcmVadSegmenter;
  private turn: SpeechTurn | null = null;
  private sttConfig: ModelConfiguration | null = null;
  private recognitionLanguage: "auto" | "zh" | "en" = "auto";
  private useInternalVad = false;
  private sessionToken = 0;
  private sttQueue: Promise<void> = Promise.resolve();
  private sttAbortControllers = new Set<AbortController>();
  private activeTtsEpoch = 0;
  private precedingSpeech: { epoch: number; language: NumberSpeechLanguage } | undefined;
  private ttsQueue: Promise<void> = Promise.resolve();
  private ttsControllers = new Map<AbortController, number>();

  public constructor(
    private readonly adapter: OnlineVoiceAdapter,
    private readonly emit: (event: VoiceEvent) => void,
  ) {
    this.vad = new PcmVadSegmenter({
      minSilenceDurationMs: 280,
      onSegment: (pcm16) => this.enqueueTranscription(pcm16, 16_000),
      onSpeechEnd: () => {
        this.turn?.end();
        this.emit({ timestampMs: Date.now(), type: "vad.speech_ended" });
      },
      onSpeechStart: () => {
        this.turn?.start();
        this.emit({ timestampMs: Date.now(), type: "vad.speech_started" });
      },
      vadThreshold: 0.5,
    });
  }

  public configure(config: OnlineVoiceSessionConfig): void {
    this.sessionToken += 1;
    this.abortStt();
    this.sttConfig = config.sttConfig;
    this.recognitionLanguage = config.recognitionLanguage;
    this.useInternalVad = config.useInternalVad;
    this.vad.reset();
    this.vad.updateConfig({
      minSilenceDurationMs: config.minSilenceDurationMs,
      vadThreshold: config.vadThreshold,
    });
    this.turn?.reset();
    if (config.sttConfig !== null) {
      const silenceMs = config.useInternalVad ? Math.max(180, config.minSilenceDurationMs) : config.minSilenceDurationMs;
      this.turn = new SpeechTurn(Math.max(0, config.turnPauseMs - silenceMs), (event) => this.emit(event));
    } else {
      this.turn = null;
    }
  }

  public pushPcm16(pcm16: Buffer): void {
    if (this.useInternalVad && this.sttConfig !== null) {
      this.vad.pushPcm16(pcm16);
    }
  }

  public handleExternalVadStart(): void {
    if (this.sttConfig !== null && !this.useInternalVad) {
      this.turn?.start();
    }
  }

  public handleExternalVadEnd(): void {
    if (this.sttConfig !== null && !this.useInternalVad) {
      this.turn?.end();
    }
  }

  public handleExternalVadSegment(pcm16: Buffer, sampleRate = 16_000): void {
    if (this.sttConfig !== null) {
      this.enqueueTranscription(pcm16, sampleRate);
    }
  }

  public flush(): void {
    if (this.useInternalVad) {
      this.vad.flush();
    }
    this.turn?.flush();
  }

  public reset(): void {
    this.sessionToken += 1;
    this.abortStt();
    this.vad.reset();
    this.turn?.reset();
    this.sttConfig = null;
    this.useInternalVad = false;
    this.cancelTts(Math.max(this.activeTtsEpoch + 1, Date.now()));
  }

  public cancelTts(epoch: number): void {
    this.activeTtsEpoch = Math.max(this.activeTtsEpoch, epoch);
    for (const [controller, taskEpoch] of this.ttsControllers.entries()) {
      if (taskEpoch < this.activeTtsEpoch) {
        controller.abort();
      }
    }
  }

  public speak(
    input: { epoch: number; sequence: number; text: string },
    ttsConfig: ModelConfiguration,
    voice: string,
    speed: number,
  ): Promise<void> {
    if (input.epoch < this.activeTtsEpoch) {
      return Promise.resolve();
    }
    const controller = new AbortController();
    this.ttsControllers.set(controller, input.epoch);
    const run = this.ttsQueue.then(async () => {
      if (controller.signal.aborted || input.epoch < this.activeTtsEpoch) return;
      try {
        const fallback = this.precedingSpeech?.epoch === input.epoch ? this.precedingSpeech.language : "zh";
        const language = numberSpeechLanguage(input.text, fallback);
        this.precedingSpeech = { epoch: input.epoch, language };
        const text = ttsProsody(prepareTtsNarration(input.text, language));
        if (!/[\p{L}\p{N}]/u.test(text)) {
          this.emit({ epoch: input.epoch, sequence: input.sequence, type: "tts.done" });
          return;
        }
        await this.adapter.synthesize(
          ttsConfig,
          { signal: controller.signal, speed, text, voice },
          (chunk, sampleRate, progress) => {
            if (controller.signal.aborted || input.epoch < this.activeTtsEpoch) return;
            this.emit({
              clauseProgress: progress,
              epoch: input.epoch,
              pcm16Base64: chunk.toString("base64"),
              sampleRate,
              sequence: input.sequence,
              text: input.text,
              type: "tts.audio",
            });
          },
        );
        if (!controller.signal.aborted && input.epoch >= this.activeTtsEpoch) {
          this.emit({ epoch: input.epoch, sequence: input.sequence, type: "tts.done" });
        }
      } catch (error) {
        if (!controller.signal.aborted && input.epoch >= this.activeTtsEpoch) {
          this.emit({
            epoch: input.epoch,
            message: error instanceof Error ? error.message : String(error),
            type: "error",
          });
          this.emit({ epoch: input.epoch, sequence: input.sequence, type: "tts.done" });
        }
      } finally {
        this.ttsControllers.delete(controller);
      }
    });
    this.ttsQueue = run.then(() => undefined, () => undefined);
    return run;
  }

  private abortStt(): void {
    for (const controller of this.sttAbortControllers) {
      controller.abort();
    }
    this.sttAbortControllers.clear();
  }

  private enqueueTranscription(pcm16: Buffer, sampleRate: number): void {
    const config = this.sttConfig;
    const turn = this.turn;
    if (config === null || turn === null || pcm16.length < MIN_STT_SEGMENT_BYTES) return;
    const session = this.sessionToken;
    const language = this.recognitionLanguage;
    turn.ensureEndpoint();
    turn.beginDecode();
    const controller = new AbortController();
    this.sttAbortControllers.add(controller);

    this.sttQueue = this.sttQueue.then(async () => {
      if (session !== this.sessionToken || controller.signal.aborted) return;
      try {
        const text = await this.adapter.transcribe(config, pcm16, {
          language,
          sampleRate,
          signal: controller.signal,
        });
        if (session !== this.sessionToken || controller.signal.aborted) return;
        turn.appendSegment(text);
      } catch (error) {
        if (session !== this.sessionToken || controller.signal.aborted) return;
        this.emit({
          message: error instanceof Error ? error.message : String(error),
          type: "error",
        });
      } finally {
        this.sttAbortControllers.delete(controller);
        if (session === this.sessionToken) {
          turn.endDecode();
        }
      }
    });
  }
}
