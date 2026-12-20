import path from "node:path";
import type { VoiceModelSpec } from "./voice-model-catalog.js";
import type { EnglishVitsFiles } from "./voice-worker-protocol.js";

export const PIPER_PAIR_ID = "piper-huayan-lessac";
const chineseModel = "zh_CN-huayan-medium.onnx";
const englishModel = "en_US-lessac-medium.onnx";
const chineseRepo = "csukuangfj/vits-piper-zh_CN-huayan-medium/resolve/8baec97632a57257b09073b7986f4d319efdc29a/";
const englishRepo = "csukuangfj/vits-piper-en_US-lessac-medium/resolve/83f7470750b36549037551ef7007fa3b4b8697e0/";
const urls = (repo: string, name: string) => ["https://huggingface.co/" + repo + name, "https://hf-mirror.com/" + repo + name];

export const piperPairSpec: VoiceModelSpec = {
  id: PIPER_PAIR_ID, kind: "tts", engine: "vits", name: "Piper · 华言 / Lessac（中英配对）",
  description: "中文使用华言，英文使用美式 Lessac。两套音色一并下载，在同一句里按语言切换。",
  languages: ["中文", "English"], sizeBytes: 126_404_676, recommended: false, featured: true, speakerCount: 1,
  homepageUrl: "https://huggingface.co/rhasspy/piper-voices/blob/main/zh/zh_CN/huayan/medium/MODEL_CARD",
  streaming: false, archiveType: "onnx", urls: urls(chineseRepo, chineseModel),
  companionFiles: [
    { filename: "tokens.txt", sizeBytes: 907, urls: urls(chineseRepo, "tokens.txt") },
    { filename: "english/" + englishModel, sizeBytes: 63_201_425, urls: urls(englishRepo, englishModel) },
    { filename: "english/tokens.txt", sizeBytes: 921, urls: urls(englishRepo, "tokens.txt") },
  ],
  requiredAlternatives: [[chineseModel], ["tokens.txt"], ["english/" + englishModel], ["english/tokens.txt"]],
  voices: [{
    id: "piper-huayan-lessac-voice", modelId: PIPER_PAIR_ID, speakerId: 0, language: "bilingual",
    name: "华言 / Lessac · 中英配对", description: "普通话与美式英语双模型配对，适合中英混读。",
  }],
};

export function pairedPiperEnglish(root: string): EnglishVitsFiles {
  return {
    kind: "piper", phonemeVoice: "en-us", modelPath: path.join(root, "english", englishModel),
    tokensPath: path.join(root, "english/tokens.txt"), lexicon: "",
  };
}
