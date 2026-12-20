import { mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { describe, expect, it, vi } from "vitest";
import { pairedPiperEnglish, piperPairSpec, PIPER_PAIR_ID } from "./piper-voice-pair.js";
import { withPiperPhonemes } from "./piper-vits-engine.js";
import { VoiceModelManager } from "./voice-model-manager.js";
import type { TtsRequest } from "./voice-tts-engine.js";
import { normalizeTextForBilingualTts } from "./voice-tts-text.js";

describe("Piper bilingual pair", () => {
  it("requires both models and their respective vocabularies before offering the preset", async () => {
    const root = await mkdtemp(path.join(os.tmpdir(), "aster-piper-"));
    try {
      const dir = path.join(root, PIPER_PAIR_ID);
      await mkdir(path.join(dir, "english"), { recursive: true });
      const manager = new VoiceModelManager(root);
      for (const file of piperPairSpec.requiredAlternatives.slice(0, -1)) await writeFile(path.join(dir, file[0]!), "fixture");
      expect(manager.resolveModelFiles(PIPER_PAIR_ID)).toBeNull();
      const english = pairedPiperEnglish(dir);
      await writeFile(english.tokensPath, "en");
      const model = manager.resolveModelFiles(PIPER_PAIR_ID);
      expect(model?.files.tokens).toBe(path.join(dir, "tokens.txt"));
      expect(model?.rootDir).toBe(dir);
      expect(english.phonemeVoice).toBe("en-us");
    } finally { await rm(root, { recursive: true, force: true }); }
  });

  it("downloads both vocabularies into distinct paths and removes the pair together", async () => {
    const root = await mkdtemp(path.join(os.tmpdir(), "aster-piper-"));
    try {
      const manager = new VoiceModelManager(root, { fetchImpl: (url) => Promise.resolve(new Response(url)) });
      await manager.downloadModel(PIPER_PAIR_ID, () => undefined);
      const layout = manager.resolveModelFiles(PIPER_PAIR_ID);
      expect(layout?.files.model).toBe(path.join(root, PIPER_PAIR_ID, "zh_CN-huayan-medium.onnx"));
      const english = pairedPiperEnglish(layout!.rootDir);
      expect(await readFile(english.tokensPath, "utf8")).toContain("en_US-lessac-medium");
      expect(await readFile(layout!.files.tokens!, "utf8")).toContain("zh_CN-huayan-medium");
      await manager.deleteModel(PIPER_PAIR_ID);
      expect(manager.resolveModelFiles(PIPER_PAIR_ID)).toBeNull();
    } finally { await rm(root, { recursive: true, force: true }); }
  });

  it("preserves the letter A in API and passes English phonemes, speed and speaker to native synthesis", async () => {
    const result = { samples: new Float32Array([0.5]), sampleRate: 22050 };
    const native = vi.fn<(input: TtsRequest) => Promise<typeof result>>().mockResolvedValue(result);
    const engine = withPiperPhonemes({ numSpeakers: 1, sampleRate: 22050, generateAsync: native }, "en-us");
    const text = normalizeTextForBilingualTts("API", "piper");
    await engine.generateAsync({ text, sid: 0, speed: 1.1 });
    const request = native.mock.calls[0]![0];
    expect(request.text).toBe("");
    expect(request.generationConfig).toMatchObject({ speed: 1.1, sid: 0 });
    const config = request.generationConfig!;
    expect("phonemeCodepoints" in config && String.fromCodePoint(...config.phonemeCodepoints[0]!)).toContain("eɪ");
  });
});
