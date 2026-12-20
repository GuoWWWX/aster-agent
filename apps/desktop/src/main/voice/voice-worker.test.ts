import { readFileSync } from "node:fs";
import { describe, expect, it, vi } from "vitest";
import { splitVitsLanguages } from "./vits-language-parts.js";
import { SpeechSegmentHistory } from "./speech-segment-history.js";
import { ensureTechIpaLexiconFile, TECH_IPA_LEXICON_ENTRIES } from "./voice-tts-text.js";
import {
  cleanTranscript,
  float32ToPcm16Base64,
  isNoAudioTtsError,
  normalizeTextForBilingualTts,
  normalizeTextForZhOnlyTts,
  padSpeechSegment,
  resolveEarlyVadConfig,
  synthesizeTtsTask,
} from "./voice-worker.js";
import type { VoiceWorkerResponse } from "./voice-worker-protocol.js";

describe("voice-worker TTS synthesis", () => {
  it("preserves Chinese speaker IDs, English phrases and native rates under one subtitle and one completion", async () => {
    const chinese = vi.fn(() => Promise.resolve({ samples: Float32Array.of(0.1), sampleRate: 16000 }));
    const english = vi.fn(() => Promise.resolve({ samples: Float32Array.of(0.2), sampleRate: 44100 }));
    const events: VoiceWorkerResponse[] = [];
    const text = "请打开Windows 11和 GitHub Desktop。";
    await synthesizeTtsTask({ numSpeakers: 5, sampleRate: 16000, generateAsync: chinese },
      { text, speakerId: 3, epoch: 2, sequence: 7, speed: 1.05 }, () => 2, event => events.push(event), undefined, undefined,
      { numSpeakers: 1, sampleRate: 44100, generateAsync: english });
    expect(chinese).toHaveBeenCalledWith(expect.objectContaining({ text: "请打开", sid: 3 }));
    expect(chinese).toHaveBeenCalledWith(expect.objectContaining({ text: "和", sid: 3 }));
    expect(english).toHaveBeenCalledWith(expect.objectContaining({ text: "Windows 11", sid: 0 }));
    expect(events.filter(event => event.type === "tts.audio").map(event => event.sampleRate)).toEqual([16000, 44100, 16000, 44100]);
    expect(events.filter(event => event.type === "tts.audio").every(event => event.text === text && event.sequence === 7)).toBe(true);
    expect(events.filter(event => event.type === "tts.done")).toHaveLength(1);
    expect(splitVitsLanguages("选择3D视图").map(part => part.text)).toEqual(["选择", "3D", "视图"]);
    expect(splitVitsLanguages("我们明天见。")).toHaveLength(1);
    expect(splitVitsLanguages("Please bring the report.")).toEqual([{ english: true, text: "Please bring the report.", weight: 4 }]);
  });
  it("identifies empty/OOV TTS conversion errors as non-fatal no-audio conditions", () => {
    expect(isNoAudioTtsError(new Error("TTS generation produced no audio"))).toBe(true);
    expect(isNoAudioTtsError(new Error("Failed to convert 'OK' to token IDs"))).toBe(true);
    expect(isNoAudioTtsError(new Error("ONNX session crashed"))).toBe(false);
  });

  it("skips OOV no-audio clauses cleanly without surfacing an error and continues with audio clauses", async () => {
    const emitted: VoiceWorkerResponse[] = [];
    const fakeEngine = {
      numSpeakers: 5,
      sampleRate: 16_000,
      generate: vi.fn(),
      generateAsync: vi.fn(({ text }: { text: string }) => {
        if (text === "OK") {
          return Promise.reject(new Error("TTS generation produced no audio"));
        }
        if (text === "broken") {
          return Promise.reject(new Error("Unexpected synthesis error"));
        }
        return Promise.resolve({
          sampleRate: 16_000,
          samples: new Float32Array([0.1, -0.2, 0.3]),
        });
      }),
    };

    await synthesizeTtsTask(
      fakeEngine,
      { epoch: 10, sequence: 1, speakerId: 1, speed: 1.05, text: "OK" },
      () => 10,
      (msg) => emitted.push(msg),
    );
    expect(emitted).toEqual([{ epoch: 10, sequence: 1, type: "tts.done" }]);

    emitted.length = 0;
    await synthesizeTtsTask(
      fakeEngine,
      { epoch: 10, sequence: 2, speakerId: 1, speed: 1.05, text: "你好，我是语音助手" },
      () => 10,
      (msg) => emitted.push(msg),
    );
    expect(emitted).toHaveLength(2);
    expect(emitted[0]).toMatchObject({
      epoch: 10,
      sampleRate: 16_000,
      sequence: 2,
      text: "你好，我是语音助手",
      type: "tts.audio",
    });
    expect(emitted[1]).toEqual({ epoch: 10, sequence: 2, type: "tts.done" });

    emitted.length = 0;
    await synthesizeTtsTask(
      fakeEngine,
      { epoch: 10, sequence: 3, speakerId: 1, speed: 1.05, text: "broken" },
      () => 10,
      (msg) => emitted.push(msg),
    );
    expect(emitted).toEqual([
      { epoch: 10, message: "Unexpected synthesis error", type: "error" },
      { epoch: 10, sequence: 3, type: "tts.done" },
    ]);
  });

  it("keeps real pre-roll through a ring wrap and never repeats the previous utterance", () => {
    const history = new SpeechSegmentHistory(8);
    history.append(Float32Array.of(0, 1, 2, 3, 4, 5));
    history.append(Float32Array.of(6, 7, 8, 9, 10, 11));
    expect([...history.read(history.contextStart(9, 4), 11)!]).toEqual([5, 6, 7, 8, 9, 10]);
    expect(history.read(0, 11)).toBeNull();
    history.confirm(11);
    expect([...history.read(history.contextStart(11, 4), 12)!]).toEqual([11]);
    history.reset();
    history.append(Float32Array.of(20, 21));
    expect([...history.read(history.contextStart(1, 4), 2)!]).toEqual([20, 21]);
  });

  it("delivers progress audio before synthesis completes and emits only the unstreamed tail", async () => {
    const events: VoiceWorkerResponse[] = [];
    const first = Float32Array.of(0.5, -0.5);
    await synthesizeTtsTask({
      numSpeakers: 1, sampleRate: 16_000, generate: vi.fn(),
      generateAsync(request) {
        expect(request.onProgress?.({ samples: first, progress: 0.5 })).toBe(true);
        expect(events.map((event) => event.type)).toEqual(["tts.audio"]);
        return Promise.resolve({ samples: Float32Array.of(...first, 0.2), sampleRate: 16_000 });
      },
    }, { epoch: 1, sequence: 1, text: "测试", speed: 1, speakerId: 0 }, () => 1, (e) => events.push(e));
    expect(events.map((event) => event.type)).toEqual(["tts.audio", "tts.audio", "tts.done"]);
    expect(events.flatMap(event => event.type === "tts.audio" ? [event.clauseProgress] : [])).toEqual([0.5, 1]);
    expect(events.flatMap((e) => e.type === "tts.audio" ? [Buffer.from(e.pcm16Base64, "base64").length] : [])).toEqual([4, 2]);
  });

  it("cleans SenseVoice tags and pure punctuation while padding speech segments symmetrically", () => {
    expect(cleanTranscript("<|zh|><|NEUTRAL|>  你好， Aster  ")).toBe("你好， Aster");
    expect(cleanTranscript("<|nospeech|>   。！？...  ")).toBe("");
    expect(cleanTranscript(undefined)).toBe("");

    const speech = new Float32Array([0.2, -0.4, 0.6]);
    const padded = padSpeechSegment(speech, 4);
    expect(padded.length).toBe(11);
    expect([...padded.slice(0, 4)]).toEqual([0, 0, 0, 0]);
    expect(padded[4]).toBeCloseTo(0.2);
    expect(padded[5]).toBeCloseTo(-0.4);
    expect(padded[6]).toBeCloseTo(0.6);
    expect([...padded.slice(7)]).toEqual([0, 0, 0, 0]);

    const defaultPadded = padSpeechSegment(speech);
    expect(defaultPadded.length).toBe(3 + 1_280 * 2);
  });

  it("sends speakable punctuation to synthesis while returning the original Chinese caption", async () => {
    const transcript = "198.51.100.27——念作：“一九八，点，五一，点，一零零，点，二七。”";
    const received: string[] = [];
    const events: VoiceWorkerResponse[] = [];
    const engine = { numSpeakers: 1, sampleRate: 16000, generate: vi.fn(),
      generateAsync: ({ text }: { text: string }) => {
        received.push(text);
        return Promise.resolve({ samples: Float32Array.of(0.2), sampleRate: 16000 });
      },
    };
    for (const prepare of [normalizeTextForZhOnlyTts, (text: string) => normalizeTextForBilingualTts(text, "vits"), undefined]) {
      await synthesizeTtsTask(engine, { epoch: 4, sequence: 1, speakerId: 0, speed: 1, text: transcript },
        () => 4, e => events.push(e), prepare);
    }
    expect(received).toEqual(Array<string>(3).fill("一九八点五一点一零零点二七,念作,一九八点五一点一零零点二七."));
    expect(events.filter(e => e.type === "tts.audio").map(e => e.text)).toEqual(Array<string>(3).fill(transcript));
    await synthesizeTtsTask(engine, { epoch: 4, sequence: 2, speakerId: 0, speed: 1, text: "【丢包率】＜０．５％，延迟３３　ｍｓ。" },
      () => 4, e => events.push(e));
    expect(received.at(-1)).toBe("丢包率小于百分之零点五,延迟三十三毫秒.");
  });

  it("verbalizes Ping measurements and addresses before language routing while retaining display text", async () => {
    const received: string[] = [];
    const engine = {
      numSpeakers: 1, sampleRate: 16_000, generate: vi.fn(),
      generateAsync: ({ text }: { text: string }) => {
        received.push(text);
        return Promise.resolve({ samples: Float32Array.of(0.2), sampleRate: 16_000 });
      },
    };
    const original = "4 个数据包，丢包率 0%；平均 33 ms，最高 34 ms，地址 124.237.177.164。";
    const events: VoiceWorkerResponse[] = [];
    await synthesizeTtsTask(engine, { epoch: 1, sequence: 1, speakerId: 0, speed: 1, text: original }, () => 1, e => events.push(e), undefined, undefined, engine);
    expect(received.join("")).toContain("百分之零");
    expect(received.join("")).toContain("三十三毫秒");
    expect(received.join("")).toContain("三十四毫秒");
    expect(received.join("")).toContain("一二四点二三七点一七七点一六四");
    expect(events.filter(e => e.type === "tts.audio").every(e => e.text === original)).toBe(true);

    received.length = 0;
    await synthesizeTtsTask(engine, { epoch: 2, sequence: 1, speakerId: 0, speed: 1,
      text: "Packet loss 0%, latency 33.5 ms, IP 10.0.0.1." }, () => 2, () => {});
    expect(received.join("")).toMatch(/zero percent, latency thirty three point five milliseconds, IP one zero dot zero dot zero dot one\./u);
  });

  it("gives Melo a non-spoken onset once per audible reply and keeps the subtitle verbatim", async () => {
    const inputs: string[] = [];
    const events: VoiceWorkerResponse[] = [];
    const opening = { lastAudibleEpoch: null as number | null };
    const engine = {
      numSpeakers: 1, sampleRate: 16_000, generate: vi.fn(),
      generateAsync: ({ text }: { text: string }) => {
        inputs.push(text);
        return Promise.resolve({ samples: text.includes("空片") ? new Float32Array() : Float32Array.of(0.2), sampleRate: 16_000 });
      },
    };
    const synth = (epoch: number, text: string, melo: boolean) => synthesizeTtsTask(engine,
      { epoch, sequence: 1, text, speed: 1, speakerId: 0 }, () => epoch, event => events.push(event),
      raw => normalizeTextForBilingualTts(raw, "vits"), melo ? opening : undefined);
    await synth(1, "🙂", true);
    await synth(1, "空片", true);
    await synth(1, "Hi!", true);
    await synth(1, "How can I help?", true);
    await synth(2, "你好！", true);
    await synth(3, "Hello!", false);
    expect(inputs).toEqual([",空片", ",Hi!", "How can I help?", ",你好!", "Hello!"]);
    expect(events.flatMap(event => event.type === "tts.audio" ? [event.text] : [])).toEqual(["Hi!", "How can I help?", "你好！", "Hello!"]);
  });

  it("preserves English words, separates CamelCase and CJK-Latin boundaries, and strips emojis for bilingual TTS", () => {
    expect(normalizeTextForBilingualTts("Hello，我在呢。🙂")).toBe("Hello，我在呢。");
    expect(
      normalizeTextForBilingualTts(
        "你是想新建一个 Spring Boot 项目，还是先简单讲讲 Spring Boot 怎么入门？当前工作区是 md-king 的设计资产目录；",
      ),
    ).toBe(
      "你是想新建一个 Spring Boot 项目，还是先简单讲讲 Spring Boot 怎么入门？当前工作区是 M D king 的设计资产目录；",
    );
    expect(normalizeTextForBilingualTts("请使用TypeScript和JavaScript检查Word文档！")).toBe(
      "请使用 TypeScript 和 JavaScript 检查 Word 文档！",
    );
    expect(normalizeTextForBilingualTts("请检查 voiceWorker 和 SpringBoot 的 api 接口。")).toBe(
      "请检查 voice Worker 和 Spring Boot 的 A P I 接口。",
    );
    expect(normalizeTextForBilingualTts("OK, API、CPU、MCP 和 pnpm 已就绪...🙂")).toBe(
      "OK, A P I、C P U、M C P 和 P N P M 已就绪…",
    );
    expect(normalizeTextForBilingualTts("今天测试 Hello World 然后继续工作。")).toBe(
      "今天测试 Hello World 然后继续工作。",
    );
    expect(normalizeTextForBilingualTts("我can’t用CPU。")).toBe("我 can't 用 C P U。");
    expect(
      normalizeTextForBilingualTts("我们来测试 typescript、OpenAI、ChatGPT、GitHub、Vite、JSON、Gradle、onnx 和 MCP。"),
    ).toBe("我们来测试 typescript、OpenAI、ChatGPT、GitHub、Vite、JSON、Gradle、onnx 和 M C P。");
    expect(normalizeTextForBilingualTts("OK, API 和 TypeScript", "vits")).toBe("OK, ay P I 和 Type Script");
    expect(normalizeTextForBilingualTts("🙂")).toBe("");
  });

  it("writes verified tech IPA lexicon without unsupported symbols and sanitizes non-finite PCM samples", () => {
    for (const ipa of Object.values(TECH_IPA_LEXICON_ENTRIES)) {
      expect(ipa).not.toContain("ɚ");
      expect(ipa).not.toContain("ɝ");
    }
    const lexiconPath = ensureTechIpaLexiconFile();
    const content = readFileSync(lexiconPath, "utf8");
    expect(content).toContain("milliseconds m ˈ ɪ l ə s ˌ ɛ k ə n d z");
    expect(content).toContain("gradle ");
    expect(content).toContain("vite ");
    expect(content).toContain("json ");
    expect(content).toContain("github ");

    const pcmBase64 = float32ToPcm16Base64(Float32Array.of(Number.NaN, Number.POSITIVE_INFINITY, Number.NEGATIVE_INFINITY, 2, -2));
    const decoded = Buffer.from(pcmBase64, "base64");
    expect(decoded.readInt16LE(0)).toBe(0);
    expect(decoded.readInt16LE(2)).toBe(0);
    expect(decoded.readInt16LE(4)).toBe(0);
    expect(decoded.readInt16LE(6)).toBe(32_767);
    expect(decoded.readInt16LE(8)).toBe(-32_767);
  });

  it("normalizes common English words, acronyms, punctuation, and emojis for pure-Chinese TTS", async () => {
    expect(normalizeTextForZhOnlyTts("Hello，我在呢。🙂")).toBe("哈喽，我在呢。");
    expect(normalizeTextForZhOnlyTts("OK，请查看 Word 和 Excel 的 1.5 版本：没问题！")).toBe(
      "好的，请查看 沃德文档 和 表格 的 1.5 版本，没问题！",
    );
    expect(normalizeTextForZhOnlyTts("H2 标题")).toBe("艾奇2 标题");
    expect(normalizeTextForZhOnlyTts("🙂")).toBe("");

    const emitted: VoiceWorkerResponse[] = [];
    const generateAsync = vi.fn();
    await synthesizeTtsTask(
      {
        numSpeakers: 5,
        sampleRate: 16_000,
        generate: vi.fn(),
        generateAsync,
      },
      { epoch: 12, sequence: 1, speakerId: 1, speed: 1.0, text: "🙂" },
      () => 12,
      (msg) => emitted.push(msg),
      normalizeTextForZhOnlyTts,
    );
    expect(generateAsync).not.toHaveBeenCalled();
    expect(emitted).toEqual([{ epoch: 12, sequence: 1, type: "tts.done" }]);
  });

  it("enables speculative early VAD across all presets with a readable post-roll margin", () => {
    expect(resolveEarlyVadConfig(179)).toBeNull();
    for (const ms of [180, 200, 280, 480]) {
      const config = resolveEarlyVadConfig(ms);
      expect(config).not.toBeNull();
      expect(config!.earlySilenceMs).toBeGreaterThanOrEqual(64);
      expect(config!.earlySilenceMs).toBeLessThan(ms);
      const silenceSamples = Math.floor((config!.earlySilenceMs / 1_000) * 16_000);
      expect(config!.postRollSamples).toBeGreaterThanOrEqual(512);
      expect(config!.postRollSamples).toBeLessThanOrEqual(silenceSamples - 256);
    }

  });
});
