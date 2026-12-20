import { createRequire } from "node:module";
import { unpackedExecutablePath } from "../tools/bundled-executable-path.js";
import type { TtsRequest, VoiceTtsEngine } from "./voice-tts-engine.js";

export type PiperLanguage = "cmn" | "en-us";
type PiperPhonemizer = { phonemize(text: string, voice: PiperLanguage): number[][] | null };

export function withPiperPhonemes(engine: VoiceTtsEngine, voice: PiperLanguage): VoiceTtsEngine {
  // Each worker owns its own WASM/eSpeak state, including the active pronunciation language.
  const localRequire = createRequire(typeof __filename === "string" ? __filename : import.meta.url);
  const entry = unpackedExecutablePath(localRequire.resolve("piper-phonemize"));
  const frontend = localRequire(entry) as PiperPhonemizer;
  const prepare = (request: TtsRequest): TtsRequest => {
    const phonemeCodepoints = frontend.phonemize(request.text, voice)?.filter(sentence => sentence.length > 0);
    if (!phonemeCodepoints?.length) throw new Error("Piper 没有找到可朗读的文字。");
    return { ...request, text: "", generationConfig: { phonemeCodepoints, speed: request.speed, sid: request.sid } };
  };
  return {
    numSpeakers: engine.numSpeakers, sampleRate: engine.sampleRate,
    generate: (request) => engine.generate!(prepare(request)),
    generateAsync: (request) => engine.generateAsync(prepare(request)),
  };
}
