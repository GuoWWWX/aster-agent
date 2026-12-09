import { describe, expect, it, vi } from "vitest";
import type { ModelConfiguration } from "@agent/core";
import {
  cleanOnlineTranscript,
  encodePcm16ToWav,
  OnlineVoiceAdapter,
  OnlineVoiceError,
  OnlineVoiceSession,
  parseWavToPcm16,
} from "./online-voice-adapter.js";
import { PcmVadSegmenter } from "./pcm-vad-segmenter.js";

function makeOnlineConfig(overrides: Partial<ModelConfiguration> = {}): ModelConfiguration {
  return {
    apiFormat: "openai-chat-completions",
    apiKey: "sk-secret-voice-key",
    authentication: { type: "api-key" },
    baseUrl: "https://voice.example.test/v1",
    modelId: "whisper-1",
    reasoningOptions: [],
    ...overrides,
  };
}

function makePcmFrames(sampleCount: number, amplitude: number): Buffer {
  const buf = Buffer.alloc(sampleCount * 2);
  for (let i = 0; i < sampleCount; i += 1) {
    const val = Math.round(amplitude * Math.sin((i / 32) * Math.PI * 2) * 32_767);
    buf.writeInt16LE(Math.max(-32_768, Math.min(32_767, val)), i * 2);
  }
  return buf;
}

describe("online audio WAV utilities", () => {
  it("encodes and decodes mono and stereo 16-bit PCM WAV buffers", () => {
    const samples = makePcmFrames(160, 0.3);
    const wav = encodePcm16ToWav(samples, 16_000);
    expect(wav.toString("ascii", 0, 4)).toBe("RIFF");
    expect(wav.toString("ascii", 8, 12)).toBe("WAVE");

    const parsedMono = parseWavToPcm16(wav);
    expect(parsedMono.sampleRate).toBe(16_000);
    expect(parsedMono.pcm16).toEqual(samples);

    // Stereo WAV downmixes cleanly to mono average.
    const stereoData = Buffer.alloc(8);
    stereoData.writeInt16LE(1000, 0);
    stereoData.writeInt16LE(3000, 2);
    stereoData.writeInt16LE(-2000, 4);
    stereoData.writeInt16LE(-4000, 6);
    const stereoHeader = encodePcm16ToWav(stereoData, 24_000);
    stereoHeader.writeUInt16LE(2, 22);
    stereoHeader.writeUInt32LE(24_000 * 4, 28);
    stereoHeader.writeUInt16LE(4, 32);
    stereoHeader.writeUInt32LE(stereoData.length, 40);
    const stereoWav = Buffer.concat([stereoHeader.subarray(0, 44), stereoData]);

    const parsedStereo = parseWavToPcm16(stereoWav);
    expect(parsedStereo.sampleRate).toBe(24_000);
    expect(parsedStereo.pcm16.length).toBe(4);
    expect(parsedStereo.pcm16.readInt16LE(0)).toBe(2000);
    expect(parsedStereo.pcm16.readInt16LE(2)).toBe(-3000);
    expect(cleanOnlineTranscript(" <|zh|> 你好   世界 ")).toBe("你好 世界");
  });
});

describe("OnlineVoiceAdapter", () => {
  it("submits multipart WAV transcriptions and redacts API keys on error", async () => {
    const fetcher = vi.fn<typeof fetch>()
      .mockResolvedValueOnce(new Response(JSON.stringify({ text: "  测试 Online 识别  " }), {
        headers: { "Content-Type": "application/json" },
        status: 200,
      }))
      .mockResolvedValueOnce(new Response(JSON.stringify({ error: { message: "bad key sk-secret-voice-key" } }), {
        headers: { "Content-Type": "application/json" },
        status: 401,
      }));
    const adapter = new OnlineVoiceAdapter(fetcher);
    const pcm = makePcmFrames(3_200, 0.25);

    const text = await adapter.transcribe(makeOnlineConfig(), pcm, {
      language: "zh",
      signal: new AbortController().signal,
    });
    expect(text).toBe("测试 Online 识别");
    expect(fetcher.mock.calls[0]?.[0]).toBe("https://voice.example.test/v1/audio/transcriptions");
    const form = fetcher.mock.calls[0]?.[1]?.body as FormData;
    expect(form.get("model")).toBe("whisper-1");
    expect(form.get("language")).toBe("zh");

    await expect(
      adapter.transcribe(makeOnlineConfig(), pcm, { signal: new AbortController().signal }),
    ).rejects.toThrow("bad key [redacted]");
  });

  it("sends only narration to online TTS and emits the original punctuation with its audio", async () => {
    const content = "198.51.100.27——念作：“一九八，点，五一，点，一零零，点，二七。”";
    const fetcher = vi.fn<typeof fetch>().mockResolvedValue(new Response(new Uint8Array(2400), {
      headers: { "Content-Type": "audio/pcm" },
    }));
    const emit = vi.fn();
    const session = new OnlineVoiceSession(new OnlineVoiceAdapter(fetcher), emit);
    const config = makeOnlineConfig({ modelId: "speech", modelType: "tts" });
    await session.speak({ epoch: 3, sequence: 1, text: content }, config, "alloy", 1);
    const body = fetcher.mock.calls[0]?.[1]?.body;
    expect(typeof body === "string" && (JSON.parse(body) as unknown)).toMatchObject({
      input: "一九八点五一点一零零点二七,念作,一九八点五一点一零零点二七.",
    });
    expect(emit).toHaveBeenCalledWith(expect.objectContaining({ type: "tts.audio", text: content }));
    await session.speak({ epoch: 3, sequence: 2, text: "：“——”" }, config, "alloy", 1);
    expect(fetcher).toHaveBeenCalledTimes(1);
    expect(emit).toHaveBeenCalledWith({ type: "tts.done", epoch: 3, sequence: 2 });
  });

  it("synthesizes PCM directly and falls back to WAV when provider rejects PCM", async () => {
    const rawPcm = makePcmFrames(12_000, 0.2);
    const wavBytes = encodePcm16ToWav(makePcmFrames(4_000, 0.25), 22_050);

    const fetcher = vi.fn<typeof fetch>()
      .mockResolvedValueOnce(new Response(new Uint8Array(rawPcm), {
        headers: { "Content-Type": "audio/pcm" },
        status: 200,
      }))
      .mockResolvedValueOnce(new Response(JSON.stringify({ error: { message: "pcm unsupported" } }), {
        headers: { "Content-Type": "application/json" },
        status: 400,
      }))
      .mockResolvedValueOnce(new Response(new Uint8Array(wavBytes), {
        headers: { "Content-Type": "audio/wav" },
        status: 200,
      }));

    const adapter = new OnlineVoiceAdapter(fetcher);
    const ttsConfig = makeOnlineConfig({ modelId: "gpt-4o-mini-tts", modelType: "tts" });

    const pcmChunks: Array<{ rate: number; len: number; progress: number }> = [];
    await adapter.synthesize(
      ttsConfig,
      { signal: new AbortController().signal, speed: 1.0, text: "Hello", voice: "nova" },
      (chunk, rate, progress) => pcmChunks.push({ len: chunk.length, progress, rate }),
    );
    expect(pcmChunks.length).toBeGreaterThanOrEqual(1);
    expect(pcmChunks[0]?.rate).toBe(24_000);
    expect(pcmChunks.at(-1)?.progress).toBe(1);

    const wavChunks: Array<{ rate: number; len: number }> = [];
    await adapter.synthesize(
      ttsConfig,
      { signal: new AbortController().signal, speed: 1.1, text: "回退测试", voice: "alloy" },
      (chunk, rate) => wavChunks.push({ len: chunk.length, rate }),
    );
    expect(wavChunks).toHaveLength(1);
    expect(wavChunks[0]?.rate).toBe(22_050);
    expect(wavChunks[0]?.len).toBe(8_000);

    const unsupported = makeOnlineConfig({ apiFormat: "anthropic-messages", modelId: "tts-1", modelType: "tts" });
    await expect(
      adapter.synthesize(unsupported, { signal: new AbortController().signal, speed: 1, text: "hi", voice: "alloy" }, vi.fn()),
    ).rejects.toBeInstanceOf(OnlineVoiceError);
  });
});

describe("PcmVadSegmenter", () => {
  it("detects speech onset, ignores noise, and emits bounded segments after silence", () => {
    const events: string[] = [];
    const segments: Buffer[] = [];
    const vad = new PcmVadSegmenter({
      minSilenceDurationMs: 200,
      onSegment: (buf) => {
        segments.push(buf);
        events.push(`segment:${buf.length}`);
      },
      onSpeechEnd: () => events.push("end"),
      onSpeechStart: () => events.push("start"),
      vadThreshold: 0.5,
    });

    // Low background noise should not trigger speech.
    vad.pushPcm16(makePcmFrames(512 * 12, 0.002));
    expect(events).toEqual([]);

    // Active speech (>4 frames) triggers onset, silence (>200ms = 7 frames) triggers end & segment.
    vad.pushPcm16(makePcmFrames(512 * 8, 0.2));
    expect(events).toEqual(["start"]);

    vad.pushPcm16(makePcmFrames(512 * 8, 0.001));
    expect(events[0]).toBe("start");
    expect(events[1]).toBe("end");
    expect(segments).toHaveLength(1);
    expect(segments[0]!.length).toBeGreaterThan(512 * 8 * 2);
  });
});
