import { existsSync, readdirSync, readFileSync, statSync } from "node:fs";
import { readdir, stat } from "node:fs/promises";
import path from "node:path";
import { QWEN_CODEC, QWEN_RUNTIME, QWEN_TALKER } from "./bilingual-voice-presets.js";
import {
  isRecord,
  type VoiceModelEngine,
  type VoiceModelId,
  type VoicePreset,
} from "@agent/protocol";

export type ResolvedVoiceModelFiles = {
  rootDir: string;
  files: Record<string, string>;
};

const MAX_DISCOVERED_VOICES = 32;

/** Collects root, depth-1, and depth-2 directories in breadth-first order. */
export function collectCandidateDirs(modelDir: string): string[] {
  if (!existsSync(modelDir)) return [];
  const queue: Array<{ dir: string; depth: number }> = [{ depth: 0, dir: modelDir }];
  const dirs: string[] = [];

  while (queue.length > 0) {
    const current = queue.shift()!;
    dirs.push(current.dir);
    if (current.depth >= 2) continue;
    try {
      for (const entry of readdirSync(current.dir, { withFileTypes: true })) {
        if (entry.isDirectory() && !entry.name.startsWith(".")) {
          queue.push({ depth: current.depth + 1, dir: path.join(current.dir, entry.name) });
        }
      }
    } catch {
      // Ignore unreadable directories while scanning model bundles.
    }
  }
  return dirs;
}

function pickMatchedEntry(
  entries: readonly string[],
  patterns: readonly RegExp[],
  exclude?: RegExp,
): string | undefined {
  for (const pattern of patterns) {
    const found = entries.find((name) => pattern.test(name) && !(exclude?.test(name) ?? false));
    if (found !== undefined) return found;
  }
  return undefined;
}

function collectOptionalTtsSideFiles(
  entries: readonly string[],
  rootDir: string,
  files: Record<string, string>,
): void {
  const hasUsLexicon = entries.some((name) => /^lexicon-us-en\.txt$/iu.test(name));
  const lexiconFiles = entries
    .filter((name) => /^lexicon.*\.txt$/iu.test(name) && !(hasUsLexicon && /^lexicon-gb-en\.txt$/iu.test(name)))
    .sort()
    .map((name) => path.join(rootDir, name));
  if (lexiconFiles.length > 0) {
    files.lexiconList = lexiconFiles.join(",");
    const exactLexicon = entries.find((name) => /^lexicon\.txt$/iu.test(name));
    files.lexicon = exactLexicon !== undefined ? path.join(rootDir, exactLexicon) : lexiconFiles[0]!;
    files["lexicon.txt"] = files.lexicon;
  }

  const fstFiles = entries
    .filter((name) => /\.fst$/iu.test(name))
    .sort()
    .map((name) => path.join(rootDir, name));
  if (fstFiles.length > 0) {
    files.ruleFsts = fstFiles.join(",");
  }

  const dictPath = path.join(rootDir, "dict");
  if (existsSync(dictPath) && statSync(dictPath).isDirectory()) {
    files.dictDir = dictPath;
  }

  const espeakPath = path.join(rootDir, "espeak-ng-data");
  if (existsSync(espeakPath) && statSync(espeakPath).isDirectory()) {
    files.dataDir = espeakPath;
  }
}

function isRegularFile(rootDir: string, name: string): boolean {
  try {
    return statSync(path.join(rootDir, name)).isFile();
  } catch {
    return false;
  }
}

function resolveInSingleDir(
  rootDir: string,
  entries: readonly string[],
  engine: VoiceModelEngine,
  requiredAlternatives?: readonly (readonly string[])[],
): ResolvedVoiceModelFiles | null {
  if (requiredAlternatives !== undefined && requiredAlternatives.length > 0) {
    for (const group of requiredAlternatives) {
      if (!group.some((name) => existsSync(path.join(rootDir, name)))) {
        return null;
      }
    }
  }

  const regularFiles = entries.filter((name) => isRegularFile(rootDir, name));
  const files: Record<string, string> = {};
  const tokensName = pickMatchedEntry(regularFiles, [/^tokens\.txt$/iu, /tokens.*\.txt$/iu]);

  switch (engine) {
    case "silero-vad": {
      const modelName = pickMatchedEntry(regularFiles, [/^silero_vad\.onnx$/iu, /vad.*\.onnx$/iu, /\.onnx$/iu]);
      if (modelName === undefined) return null;
      const modelPath = path.join(rootDir, modelName);
      files.model = modelPath;
      files["silero_vad.onnx"] = modelPath;
      return { files, rootDir };
    }
    case "sense-voice":
    case "offline-paraformer": {
      if (tokensName === undefined) return null;
      const modelName = pickMatchedEntry(regularFiles, [
        /^model\.int8\.onnx$/iu,
        /^model\.onnx$/iu,
        /\.int8\.onnx$/iu,
        /\.onnx$/iu,
      ]);
      if (modelName === undefined) return null;
      const modelPath = path.join(rootDir, modelName);
      const tokensPath = path.join(rootDir, tokensName);
      files.model = modelPath;
      files.tokens = tokensPath;
      files["model.int8.onnx"] = modelPath;
      files["model.onnx"] = modelPath;
      files["tokens.txt"] = tokensPath;
      return { files, rootDir };
    }
    case "whisper":
    case "fire-red-asr":
    case "streaming-paraformer": {
      if (tokensName === undefined) return null;
      const encoderName = pickMatchedEntry(regularFiles, [/encoder.*\.int8\.onnx$/iu, /encoder.*\.onnx$/iu]);
      const decoderName = pickMatchedEntry(regularFiles, [/decoder.*\.int8\.onnx$/iu, /decoder.*\.onnx$/iu]);
      if (encoderName === undefined || decoderName === undefined) return null;
      const encoderPath = path.join(rootDir, encoderName);
      const decoderPath = path.join(rootDir, decoderName);
      const tokensPath = path.join(rootDir, tokensName);
      files.encoder = encoderPath;
      files.decoder = decoderPath;
      files.tokens = tokensPath;
      files["encoder.int8.onnx"] = encoderPath;
      files["decoder.int8.onnx"] = decoderPath;
      files["tokens.txt"] = tokensPath;
      return { files, rootDir };
    }
    case "streaming-transducer": {
      if (tokensName === undefined) return null;
      const encoderName = pickMatchedEntry(regularFiles, [/encoder.*\.int8\.onnx$/iu, /encoder.*\.onnx$/iu]);
      const decoderName = pickMatchedEntry(regularFiles, [/decoder.*\.int8\.onnx$/iu, /decoder.*\.onnx$/iu]);
      const joinerName = pickMatchedEntry(regularFiles, [/joiner.*\.int8\.onnx$/iu, /joiner.*\.onnx$/iu]);
      if (encoderName === undefined || decoderName === undefined || joinerName === undefined) return null;
      files.encoder = path.join(rootDir, encoderName);
      files.decoder = path.join(rootDir, decoderName);
      files.joiner = path.join(rootDir, joinerName);
      files.tokens = path.join(rootDir, tokensName);
      return { files, rootDir };
    }
    case "moss-tts-nano":
      return regularFiles.includes("manifest.json") ? { rootDir, files: { manifest: path.join(rootDir, "manifest.json") } } : null;
    case "qwen3-tts": {
      if (![QWEN_TALKER, QWEN_CODEC, QWEN_RUNTIME].every(name => regularFiles.includes(name))) return null;
      return { rootDir, files: { model: path.join(rootDir, QWEN_TALKER), codec: path.join(rootDir, QWEN_CODEC), runtime: path.join(rootDir, QWEN_RUNTIME) } };
    }
    case "kokoro": {
      if (tokensName === undefined) return null;
      const modelName = pickMatchedEntry(regularFiles, [
        /^model\.int8\.onnx$/iu,
        /^model\.onnx$/iu,
        /\.int8\.onnx$/iu,
        /\.onnx$/iu,
      ]);
      const voicesName = pickMatchedEntry(regularFiles, [/^voices\.bin$/iu]);
      if (modelName === undefined || voicesName === undefined) return null;
      const modelPath = path.join(rootDir, modelName);
      const tokensPath = path.join(rootDir, tokensName);
      const voicesPath = path.join(rootDir, voicesName);
      files.model = modelPath;
      files.tokens = tokensPath;
      files.voices = voicesPath;
      files["model.int8.onnx"] = modelPath;
      files["tokens.txt"] = tokensPath;
      files["voices.bin"] = voicesPath;
      collectOptionalTtsSideFiles(entries, rootDir, files);
      return { files, rootDir };
    }
    case "matcha": {
      if (tokensName === undefined) return null;
      const vocoderName = pickMatchedEntry(regularFiles, [/^(?:vocos|hifigan).*\.onnx$/iu, /(?:vocos|hifigan).*\.onnx$/iu]);
      if (vocoderName === undefined) return null;
      const acousticName = pickMatchedEntry(
        regularFiles,
        [/model.*\.int8\.onnx$/iu, /model.*\.onnx$/iu, /\.onnx$/iu],
        /(?:vocos|hifigan)/iu,
      );
      if (acousticName === undefined) return null;
      files.acousticModel = path.join(rootDir, acousticName);
      files.vocoder = path.join(rootDir, vocoderName);
      files.tokens = path.join(rootDir, tokensName);
      collectOptionalTtsSideFiles(entries, rootDir, files);
      return { files, rootDir };
    }
    case "vits": {
      if (tokensName === undefined) return null;
      const modelName = pickMatchedEntry(
        regularFiles,
        [/^model\.onnx$/iu, /^vits-vctk\.onnx$/iu, /^model\.int8\.onnx$/iu, /\.onnx$/iu],
        /vad/iu,
      );
      if (modelName === undefined) return null;
      const modelPath = path.join(rootDir, modelName);
      const tokensPath = path.join(rootDir, tokensName);
      files.model = modelPath;
      files.tokens = tokensPath;
      files["model.onnx"] = modelPath;
      files["tokens.txt"] = tokensPath;
      collectOptionalTtsSideFiles(entries, rootDir, files);
      return { files, rootDir };
    }
  }
}

/** Resolves weights and helper files inside an installed model directory for a target engine. */
export function resolveEngineModelFiles(
  modelDir: string,
  engine: VoiceModelEngine,
  requiredAlternatives?: readonly (readonly string[])[],
): ResolvedVoiceModelFiles | null {
  for (const rootDir of collectCandidateDirs(modelDir)) {
    let entries: string[];
    try {
      entries = readdirSync(rootDir);
    } catch {
      continue;
    }
    const resolved = resolveInSingleDir(rootDir, entries, engine, requiredAlternatives);
    if (resolved !== null) return resolved;
  }
  return null;
}

/** Detects the compatible sherpa-onnx engine from extracted files and naming hints. */
export function detectCustomModelEngine(
  modelDir: string,
  kind: "stt" | "tts",
  hintName?: string,
): VoiceModelEngine | null {
  const candidates = kind === "tts"
    ? (["kokoro", "matcha", "vits"] as const)
    : (["streaming-transducer", "whisper", "fire-red-asr", "streaming-paraformer", "offline-paraformer", "sense-voice"] as const);

  for (const dir of collectCandidateDirs(modelDir)) {
    let entries: string[];
    try {
      entries = readdirSync(dir);
    } catch {
      continue;
    }
    const combinedHint = `${hintName ?? ""} ${path.basename(dir)} ${entries.join(" ")}`.toLowerCase();
    for (const engine of candidates) {
      if (resolveInSingleDir(dir, entries, engine) === null) continue;
      if (kind === "stt") {
        if (engine === "whisper" && !combinedHint.includes("whisper")) continue;
        if (engine === "fire-red-asr" && !/fire[-_]?red/u.test(combinedHint)) continue;
        if (engine === "offline-paraformer" && !combinedHint.includes("paraformer")) continue;
      }
      return engine;
    }
  }
  return null;
}

function defaultLanguageForHint(hintText: string): "zh" | "en" | "bilingual" {
  const lower = hintText.toLowerCase();
  if (/zh[-_]?en|bilingual|multi[-_]?lang|melo|kokoro-multi|whisper|sense/iu.test(lower)) {
    return "bilingual";
  }
  if (/(?:^|[-_])en(?:[-_]|$)|english|en_us|en_gb|ljspeech/iu.test(lower)) {
    return "en";
  }
  return "zh";
}

function readSpeakerMetadata(rootDir: string): {
  entries: Array<{ name: string; speakerId: number }>;
  totalSpeakers: number | null;
} {
  let jsonFiles: string[];
  try {
    jsonFiles = readdirSync(rootDir).filter((name) => /\.json$/iu.test(name)).sort();
  } catch {
    return { entries: [], totalSpeakers: null };
  }

  for (const filename of jsonFiles) {
    try {
      const parsed = JSON.parse(readFileSync(path.join(rootDir, filename), "utf8")) as unknown;
      if (!isRecord(parsed)) continue;
      const mapCandidate = isRecord(parsed.speakers)
        ? parsed.speakers
        : isRecord(parsed.speaker_id_map)
          ? parsed.speaker_id_map
          : null;
      const dataNumSpeakers =
        isRecord(parsed.data) && typeof parsed.data.n_speakers === "number"
          ? parsed.data.n_speakers
          : typeof parsed.num_speakers === "number"
            ? parsed.num_speakers
            : null;
      if (mapCandidate !== null) {
        const mapped = Object.entries(mapCandidate)
          .filter((entry): entry is [string, number] => typeof entry[1] === "number" && Number.isInteger(entry[1]) && entry[1] >= 0)
          .sort((a, b) => a[1] - b[1])
          .map(([name, speakerId]) => ({ name, speakerId }));
        if (mapped.length > 0) {
          return { entries: mapped, totalSpeakers: dataNumSpeakers ?? mapped.length };
        }
      }
      if (dataNumSpeakers !== null && dataNumSpeakers > 1) {
        return { entries: [], totalSpeakers: Math.round(dataNumSpeakers) };
      }
    } catch {
      // Ignore non-metadata JSON files.
    }
  }
  return { entries: [], totalSpeakers: null };
}

/** Discovers usable speaker presets for a custom imported TTS model bundle. */
export function discoverCustomTtsVoices(
  rootDir: string,
  modelId: VoiceModelId,
  modelName: string,
  engine: VoiceModelEngine,
): { speakerCount: number; voices: VoicePreset[] } {
  const hint = `${modelName} ${path.basename(rootDir)}`;
  const language = defaultLanguageForHint(hint);
  const { entries, totalSpeakers } = readSpeakerMetadata(rootDir);

  if (entries.length > 0) {
    const voices: VoicePreset[] = entries.slice(0, MAX_DISCOVERED_VOICES).map((item) => ({
      description: `自定义导入 ${modelName}（说话人 #${item.speakerId}）`,
      id: `${modelId}-sp-${item.speakerId}`,
      language,
      modelId,
      name: `${modelName} · ${item.name}`,
      speakerId: item.speakerId,
    }));
    return { speakerCount: totalSpeakers ?? entries.length, voices };
  }

  if (totalSpeakers !== null && totalSpeakers > 1) {
    const sampleCount = Math.min(totalSpeakers, 12);
    const step = totalSpeakers <= sampleCount ? 1 : Math.max(1, Math.floor(totalSpeakers / sampleCount));
    const voices: VoicePreset[] = [];
    for (let sid = 0; sid < totalSpeakers && voices.length < sampleCount; sid += step) {
      voices.push({
        description: `自定义导入多音色（共 ${totalSpeakers} 种 · 编号 #${sid}）`,
        id: `${modelId}-sp-${sid}`,
        language,
        modelId,
        name: `${modelName} · 音色 #${sid + 1}`,
        speakerId: sid,
      });
    }
    return { speakerCount: totalSpeakers, voices };
  }

  if (engine === "kokoro") {
    const sampleIds = language === "en" ? [0, 1, 2, 3, 4, 5] : [3, 10, 22, 58, 68, 0];
    return {
      speakerCount: language === "en" ? 11 : 103,
      voices: sampleIds.map((sid, index) => ({
        description: `自定义 Kokoro 声线（编号 #${sid}）`,
        id: `${modelId}-sp-${sid}`,
        language,
        modelId,
        name: `${modelName} · 声线 ${index + 1}`,
        speakerId: sid,
      })),
    };
  }

  return {
    speakerCount: 1,
    voices: [
      {
        description: `自定义导入本地音色（${engine.toUpperCase()}）`,
        id: `${modelId}-default`,
        language,
        modelId,
        name: modelName,
        speakerId: 0,
      },
    ],
  };
}

/** Computes total file byte size recursively for a local model directory. */
export async function computeDirectorySizeBytes(dirPath: string): Promise<number> {
  let total = 0;
  try {
    const entries = await readdir(dirPath, { withFileTypes: true });
    for (const entry of entries) {
      const fullPath = path.join(dirPath, entry.name);
      if (entry.isDirectory()) {
        total += await computeDirectorySizeBytes(fullPath);
      } else if (entry.isFile()) {
        total += (await stat(fullPath)).size;
      }
    }
  } catch {
    return 0;
  }
  return Math.max(1, total);
}
