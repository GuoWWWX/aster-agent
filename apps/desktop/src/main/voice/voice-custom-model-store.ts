import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import path from "node:path";
import { z } from "zod";
import {
  voiceModelEngineSchema,
  voiceModelIdSchema,
  voicePresetSchema,
  type VoiceModelEngine,
  type VoiceModelId,
  type VoicePreset,
} from "@agent/protocol";
import type { VoiceModelSpec } from "./voice-model-catalog.js";

const customVoiceModelRecordSchema = z
  .object({
    description: z.string().trim().min(1).max(400),
    engine: voiceModelEngineSchema,
    id: voiceModelIdSchema,
    kind: z.enum(["stt", "tts"]),
    languages: z.array(z.string().trim().min(1).max(32)).min(1).max(16),
    name: z.string().trim().min(1).max(160),
    sizeBytes: z.number().int().positive(),
    speakerCount: z.number().int().positive().optional(),
    streaming: z.boolean(),
    voices: z.array(voicePresetSchema).max(128),
  })
  .strict();

const customVoiceModelFileSchema = z.array(customVoiceModelRecordSchema).max(64);

export type CustomVoiceModelRecord = z.infer<typeof customVoiceModelRecordSchema>;

const CUSTOM_MODELS_FILENAME = "custom-models.json";

function slugifyModelName(rawName: string): string {
  const asciiSlug = rawName
    .toLowerCase()
    .replace(/[^a-z0-9]+/gu, "-")
    .replace(/^-+|-+$/gu, "")
    .slice(0, 48);
  return asciiSlug.length > 0 ? asciiSlug : "model";
}

function recordToSpec(record: CustomVoiceModelRecord): VoiceModelSpec {
  return {
    archiveType: "tar.bz2",
    description: record.description,
    engine: record.engine,
    featured: true,
    id: record.id,
    kind: record.kind,
    languages: [...record.languages],
    name: record.name,
    recommended: false,
    requiredAlternatives: [],
    sizeBytes: record.sizeBytes,
    source: "custom",
    ...(record.speakerCount === undefined ? {} : { speakerCount: record.speakerCount }),
    streaming: record.streaming,
    urls: [],
    voices: record.voices,
  };
}

/** Persists metadata for user-imported custom local voice models under modelsRootPath. */
export class VoiceCustomModelStore {
  private readonly registryPath: string;

  public constructor(private readonly modelsRootPath: string) {
    this.registryPath = path.join(modelsRootPath, CUSTOM_MODELS_FILENAME);
  }

  public loadRecords(): CustomVoiceModelRecord[] {
    if (!existsSync(this.registryPath)) return [];
    try {
      const parsed = JSON.parse(readFileSync(this.registryPath, "utf8")) as unknown;
      const result = customVoiceModelFileSchema.safeParse(parsed);
      return result.success ? result.data : [];
    } catch {
      return [];
    }
  }

  public listSpecs(): VoiceModelSpec[] {
    return this.loadRecords().map(recordToSpec);
  }

  public upsertRecord(record: CustomVoiceModelRecord): void {
    const validated = customVoiceModelRecordSchema.parse(record);
    const existing = this.loadRecords().filter((item) => item.id !== validated.id);
    existing.push(validated);
    this.saveRecords(existing);
  }

  public removeRecord(modelId: VoiceModelId): void {
    if (!existsSync(this.registryPath)) return;
    const existing = this.loadRecords();
    const filtered = existing.filter((item) => item.id !== modelId);
    if (filtered.length !== existing.length) {
      this.saveRecords(filtered);
    }
  }

  public createUniqueId(
    kind: "stt" | "tts",
    rawName: string,
    existingIds: ReadonlySet<string>,
  ): VoiceModelId {
    const base = `custom-${kind}-${slugifyModelName(rawName)}`;
    if (!existingIds.has(base)) return base;
    for (let suffix = 2; suffix < 1_000; suffix += 1) {
      const candidate = `${base}-${suffix}`;
      if (!existingIds.has(candidate)) return candidate;
    }
    return `${base}-${Date.now()}`;
  }

  private saveRecords(records: readonly CustomVoiceModelRecord[]): void {
    mkdirSync(this.modelsRootPath, { recursive: true });
    writeFileSync(this.registryPath, `${JSON.stringify(records, null, 2)}\n`, "utf8");
  }
}

export function engineLabelForDisplay(engine: VoiceModelEngine): string {
  switch (engine) {
    case "silero-vad":
      return "Silero VAD";
    case "sense-voice":
      return "SenseVoice";
    case "offline-paraformer":
      return "Paraformer";
    case "whisper":
      return "Whisper";
    case "fire-red-asr":
      return "FireRedASR";
    case "streaming-paraformer":
      return "Streaming Paraformer";
    case "streaming-transducer":
      return "Zipformer Transducer";
    case "vits":
      return "VITS";
    case "kokoro":
      return "Kokoro";
    case "moss-tts-nano": return "MOSS-TTS-Nano";
    case "qwen3-tts": return "Qwen3-TTS";
    case "matcha":
      return "Matcha";
  }
}

export function defaultLanguagesForCustomModel(
  kind: "stt" | "tts",
  hint: string,
  voices: readonly VoicePreset[],
): string[] {
  if (kind === "tts" && voices.some((voice) => voice.language === "bilingual")) {
    return ["中文", "English"];
  }
  const lower = hint.toLowerCase();
  if (/zh[-_]?en|bilingual|multi[-_]?lang|sense|whisper|fire[-_]?red/iu.test(lower)) {
    return ["中文", "English"];
  }
  if (/(?:^|[-_])en(?:[-_]|$)|english/iu.test(lower)) {
    return ["English"];
  }
  return ["中文"];
}
