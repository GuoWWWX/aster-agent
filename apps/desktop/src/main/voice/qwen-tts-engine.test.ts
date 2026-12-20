import { mkdtemp, rm, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { expect, it } from "vitest";
import { qwenSpeechPhrases } from "./qwen-speech-phrases.js";
import { decodeSpeechWave, QwenTtsEngine } from "./qwen-tts-engine.js";

it("starts with a complete phrase while preserving English words, numbers and colon-separated times", () => {
  expect(qwenSpeechPhrases("你好，我来看看。")).toEqual(["你好，我来看看。"]);
  expect(qwenSpeechPhrases("今天下午三点开会，please bring the report.")).toEqual(["今天下午三点开会，please bring the report."]);
  expect(qwenSpeechPhrases("下午好，今天下午三点开会，请大家提前五分钟到场。")).toEqual(["下午好，今天下午三点开会，", "请大家提前五分钟到场。"]);
  expect(qwenSpeechPhrases("Meet at 12:30 with 1,000 samples.")).toEqual(["Meet at 12:30 with 1,000 samples."]);
  expect(qwenSpeechPhrases("下午好,今天下午三点开会,请大家提前五分钟到场.")).toEqual(["下午好,今天下午三点开会,", "请大家提前五分钟到场."]);
  const english = "Everyone should please introduce themselves to Dr. Evans before the meeting starts here this morning";
  expect(qwenSpeechPhrases(english)).toEqual([english]);
  expect(qwenSpeechPhrases("好的。")).toEqual(["好的。"]);
});

it("reads 24kHz mono PCM with odd-sized metadata before the samples", () => {
  const wav = Buffer.alloc(58);
  wav.write("RIFF"); wav.writeUInt32LE(50, 4); wav.write("WAVEfmt ", 8);
  wav.writeUInt32LE(16, 16); wav.writeUInt16LE(1, 20); wav.writeUInt16LE(1, 22);
  wav.writeUInt32LE(24000, 24); wav.writeUInt16LE(16, 34);
  wav.write("JUNK", 36); wav.writeUInt32LE(1, 40); wav[44] = 1;
  wav.write("data", 46); wav.writeUInt32LE(4, 50); wav.writeInt16LE(16384, 54); wav.writeInt16LE(-16384, 56);
  expect([...decodeSpeechWave(wav).samples]).toEqual([0.5, -0.5]);
  expect(() => decodeSpeechWave(wav.subarray(0, 56))).toThrow();
  wav.writeUInt16LE(2, 22);
  expect(() => decodeSpeechWave(wav)).toThrow();
});

it("rejects modified runtime archives before launching a local executable", async () => {
  const root = await mkdtemp(path.join(os.tmpdir(), "aster-tts-integrity-"));
  const archive = path.join(root, "runtime.zip");
  const engine = new QwenTtsEngine({ kind: "qwen3-tts", modelId: "test", modelPath: "", codecPath: "", runtimeArchive: archive });
  try {
    await writeFile(archive, "not the pinned release");
    await expect(engine.generateAsync({ text: "你好", sid: 0, speed: 1 })).rejects.toThrow("校验失败");
    await engine.dispose();
    await expect(engine.generateAsync({ text: "你好", sid: 0, speed: 1 })).rejects.toThrow("已关闭");
  } finally { await rm(root, { recursive: true, force: true }); }
});
