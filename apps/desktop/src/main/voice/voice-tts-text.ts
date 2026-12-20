import { existsSync, readFileSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";

export type BilingualTtsEngine = "kokoro" | "matcha" | "vits" | "qwen3-tts" | "moss-tts-nano" | "piper";

const ZH_PHRASE_READINGS: ReadonlyArray<readonly [RegExp, string]> = [
  [/\bthank\s+you\b/giu, "谢谢"],
  [/\bgood\s+morning\b/giu, "早上好"],
  [/\bgood\s+afternoon\b/giu, "下午好"],
  [/\bgood\s+evening\b/giu, "晚上好"],
  [/\bgood\s+night\b/giu, "晚安"],
  [/\bno\s+problem\b/giu, "没问题"],
  [/\bnot\s+found\b/giu, "未找到"],
];

const ZH_WORD_READINGS: Readonly<Record<string, string>> = {
  agent: "智能体",
  ai: "人工智能",
  api: "接口",
  app: "应用",
  aster: "阿斯特",
  bug: "问题",
  bye: "拜拜",
  chat: "对话",
  check: "检查",
  chrome: "谷歌浏览器",
  claude: "克劳德",
  cli: "命令行",
  code: "代码",
  config: "配置",
  cool: "酷",
  cpu: "处理器",
  css: "样式",
  data: "数据",
  demo: "演示",
  docx: "沃德文档",
  done: "完成",
  electron: "桌面端",
  error: "错误",
  excel: "表格",
  failed: "失败",
  false: "假",
  file: "文件",
  fix: "修复",
  gemini: "双子座",
  git: "吉特",
  github: "代码托管",
  good: "好",
  goodbye: "拜拜",
  gpt: "吉皮提",
  gpu: "显卡",
  great: "太棒了",
  hello: "哈喽",
  help: "帮助",
  hey: "嘿",
  hi: "嗨",
  html: "网页",
  http: "网络协议",
  https: "安全协议",
  ide: "编辑器",
  js: "脚本",
  json: "杰森",
  linux: "利纳克斯",
  llm: "大模型",
  log: "日志",
  mac: "麦克",
  macos: "苹果系统",
  markdown: "文档",
  mcp: "插件服务",
  model: "模型",
  nice: "不错",
  no: "不",
  node: "诺德",
  ok: "好的",
  okay: "好的",
  openai: "开放人工智能",
  pdf: "皮迪艾夫",
  please: "请",
  ppt: "演示文稿",
  pptx: "演示文稿",
  prompt: "提示词",
  python: "派森",
  react: "瑞艾克特",
  ready: "准备好了",
  sdk: "开发包",
  server: "服务",
  sorry: "抱歉",
  sql: "数据库",
  start: "开始",
  stop: "停止",
  stt: "语音识别",
  success: "成功",
  sure: "当然",
  test: "测试",
  thanks: "谢谢",
  token: "词元",
  true: "真",
  ts: "脚本",
  tts: "语音合成",
  ui: "界面",
  update: "更新",
  url: "链接",
  ux: "体验",
  vad: "人声检测",
  voice: "语音",
  wait: "稍等",
  warning: "警告",
  web: "网页",
  welcome: "欢迎",
  windows: "微软系统",
  word: "沃德文档",
  xlsx: "表格",
  yes: "是的",
};

const ZH_LETTER_READINGS: Readonly<Record<string, string>> = {
  a: "诶",
  b: "比",
  c: "西",
  d: "迪",
  e: "伊",
  f: "艾夫",
  g: "吉",
  h: "艾奇",
  i: "艾",
  j: "杰",
  k: "凯",
  l: "艾尔",
  m: "艾姆",
  n: "恩",
  o: "欧",
  p: "皮",
  q: "丘",
  r: "阿尔",
  s: "艾斯",
  t: "蒂",
  u: "优",
  v: "维",
  w: "达布溜",
  x: "艾克斯",
  y: "歪",
  z: "泽",
};

/** Converts English/symbols into speakable Chinese tokens for pure-Chinese VITS models. */
export function normalizeTextForZhOnlyTts(text: string): string {
  let out = text;
  for (const [pattern, replacement] of ZH_PHRASE_READINGS) {
    out = out.replace(pattern, replacement);
  }
  out = out.replace(/(?<![A-Za-z])[A-Za-z]+(?![A-Za-z])/gu, (word) => {
    const lower = word.toLowerCase();
    const mapped = ZH_WORD_READINGS[lower];
    if (mapped !== undefined) return mapped;
    return [...lower].map((ch) => ZH_LETTER_READINGS[ch] ?? "").join("");
  });
  return out
    .replace(/\p{Extended_Pictographic}|\uFE0F/gu, "")
    .replace(/[“”‘’"'()（）【】[\]《》〈〉「」『』]/gu, "")
    .replace(/[,、;；:：]/gu, "，")
    .replace(/!/gu, "！")
    .replace(/\?/gu, "？")
    .replace(/\.{3,}|…+/gu, "…")
    .replace(/(?<!\d)\.(?!\d)/gu, "。")
    .replace(/[ \t]+/gu, " ")
    .replace(/([，。！？—…])\1+/gu, "$1")
    .replace(/^[，。！？—…\s]+/u, "")
    .trim();
}

const BILINGUAL_TECH_COMPOUND_READINGS: Readonly<Record<string, string>> = {
  backend: "back end",
  chatgpt: "Chat G P T",
  codebase: "code base",
  deepseek: "Deep Seek",
  devtools: "Dev Tools",
  docx: "doc X",
  endpoint: "end point",
  filename: "file name",
  filepath: "file path",
  frontend: "front end",
  github: "Git Hub",
  javascript: "Java Script",
  json: "jason",
  localhost: "local host",
  macos: "Mac O S",
  markdown: "Mark Down",
  nextjs: "Next J S",
  nodejs: "Node J S",
  onnx: "on nix",
  openai: "Open ay I",
  pptx: "P P T X",
  subagent: "sub agent",
  tailwind: "Tail Wind",
  typescript: "Type Script",
  vite: "veet",
  websocket: "Web Socket",
  workflow: "work flow",
  worktree: "work tree",
  xlsx: "X L S X",
};

/** Supplemental Misaki IPA pronunciations verified against Matcha v2 and Kokoro v1.1 token tables. */
export const TECH_IPA_LEXICON_ENTRIES: Readonly<Record<string, string>> = {
  backend: "b ˈ æ k ˌ ɛ n d",
  chatgpt: "ʧ ˈ æ t ʤ ˈ i p ˈ i t ˈ i",
  config: "k ə n f ˈ ɪ ɡ",
  cors: "k ˈ ɔ ɹ z",
  deepseek: "d ˈ i p s ˈ i k",
  devtools: "d ˈ ɛ v t ˈ u l z",
  docx: "d ˈ ɑ k ˈ ɛ k s",
  enum: "ˈ i n ˌ ʌ m",
  eslint: "ˈ i ˈ ɛ s l ˈ ɪ n t",
  filepath: "f ˈ I l p ˌ æ θ",
  frontend: "f ɹ ˈ ʌ n t ˌ ɛ n d",
  github: "ɡ ˈ ɪ t h ˌ ʌ b",
  gitlab: "ɡ ˈ ɪ t l ˌ æ b",
  golang: "ɡ ˈ O l ˌ æ ŋ",
  gradle: "ɡ ɹ ˈ A d ə l",
  graphql: "ɡ ɹ ˈ æ f k j ˈ u ˈ ɛ l",
  json: "ʤ ˈ A s ˌ ɑ n",
  jwt: "ʤ ˈ A d ˈ ʌ b ə l j u t ˈ i",
  kubernetes: "k ˈ u b ə ɹ n ˈ ɛ t i z",
  localhost: "l ˈ O k ə l h ˌ O s t",
  macos: "m ˈ æ k ˈ O ˈ ɛ s",
  milliseconds: "m ˈ ɪ l ə s ˌ ɛ k ə n d z",
  mysql: "m ˈ I s ˈ i k w ə l",
  nextjs: "n ˈ ɛ k s t ʤ ˈ A ˈ ɛ s",
  nginx: "ˈ ɛ n ʤ ɪ n ˈ ɛ k s",
  nodejs: "n ˈ O d ʤ ˈ A ˈ ɛ s",
  oauth: "ˈ O ˈ ɔ θ",
  onnx: "ˈ ɑ n ɪ k s",
  openai: "ˈ O p ə n ˈ A ˈ I",
  plugin: "p l ˈ ʌ ɡ ˌ ɪ n",
  postgres: "p ˈ O s t ɡ ɹ ˌ ɛ s",
  readme: "ɹ ˈ i d m ˌ i",
  redis: "ɹ ˈ ɛ d ɪ s",
  sqlite: "s ˈ i k w ə l l ˈ I t",
  struct: "s t ɹ ˈ ʌ k t",
  tauri: "t ˈ W ɹ i",
  toml: "t ˈ ɑ m ə l",
  tuple: "t ˈ u p ə l",
  vite: "v ˈ i t",
  vitest: "v ˈ i t ˌ ɛ s t",
  vscode: "v ˈ i ˈ ɛ s k ˈ O d",
  vue: "v j ˈ u",
  wasm: "w ˈ ɑ z ə m",
  webpack: "w ˈ ɛ b p ˌ æ k",
  websocket: "w ˈ ɛ b s ˌ ɑ k ɪ t",
  worktree: "w ˈ ɜ ɹ k t ɹ ˌ i",
  xcode: "ˈ ɛ k s k ˈ O d",
  yaml: "j ˈ æ m ə l",
};

const PRESERVED_IPA_COMPOUNDS = new Set<string>([
  ...Object.keys(TECH_IPA_LEXICON_ENTRIES),
  "codebase",
  "endpoint",
  "filename",
  "javascript",
  "markdown",
  "pptx",
  "subagent",
  "tailwind",
  "typescript",
  "workflow",
  "xlsx",
]);

const ACRONYM_PATTERN =
  /\b(?:API|CD|CI|CLI|CPU|CSS|DB|DNS|GPT|GPU|HTML|HTTP|HTTPS|IDE|IP|IPC|JS|LLM|MCP|MD|NPM|OS|PDF|PNPM|PR|SDK|SSH|STT|TS|TTS|UI|URL|USB|UX|VAD|XML)(?=\b|\d)/giu;

const TECH_IPA_LEXICON_CONTENT = `${Object.entries(TECH_IPA_LEXICON_ENTRIES)
  .map(([word, ipa]) => `${word} ${ipa}`)
  .join("\n")}\n`;

let cachedTechIpaLexiconPath: string | null = null;

/** Lazily writes and returns a deterministic supplemental tech IPA lexicon file for Matcha and Kokoro. */
export function ensureTechIpaLexiconFile(): string {
  const filePath = path.join(os.tmpdir(), "aster-voice-tech-ipa-v1.txt");
  if (cachedTechIpaLexiconPath === filePath && existsSync(filePath)) {
    return filePath;
  }
  let existing: string;
  try {
    existing = readFileSync(filePath, "utf8");
  } catch {
    existing = "";
  }
  if (existing !== TECH_IPA_LEXICON_CONTENT) {
    writeFileSync(filePath, TECH_IPA_LEXICON_CONTENT, "utf8");
  }
  cachedTechIpaLexiconPath = filePath;
  return filePath;
}

/** Normalizes bilingual Chinese+English text for Matcha, Kokoro, or MeloTTS without clipping English words. */
export function normalizeTextForBilingualTts(
  text: string,
  engine: BilingualTtsEngine = "matcha",
): string {
  let out = text
    .replace(/\p{Extended_Pictographic}|\uFE0F/gu, "")
    .replace(/(?<=[A-Za-z])’(?=[A-Za-z])/gu, "'")
    .replace(/(?<=[A-Za-z0-9])[-_]+(?=[A-Za-z0-9])/gu, " ")
    .replace(/[“”‘’"()（）【】[\]《》〈〉「」『』]|(?<![A-Za-z])'|'(?![A-Za-z])/gu, " ");

  if (engine === "vits") {
    out = out
      .replace(/(?<![A-Za-z])[A-Za-z]+(?![A-Za-z])/gu, (word) => {
        return BILINGUAL_TECH_COMPOUND_READINGS[word.toLowerCase()] ?? word;
      })
      .replace(/([a-z])([A-Z])/gu, "$1 $2")
      .replace(/([A-Z]+)([A-Z][a-z])/gu, "$1 $2");
  } else {
    out = out.replace(/(?<![A-Za-z])[A-Za-z]+(?![A-Za-z])/gu, (word) => {
      if (PRESERVED_IPA_COMPOUNDS.has(word.toLowerCase())) {
        return word;
      }
      return word
        .replace(/([a-z])([A-Z])/gu, "$1 $2")
        .replace(/([A-Z]+)([A-Z][a-z])/gu, "$1 $2");
    });
  }

  out = out
    .replace(/([\u4e00-\u9fff])([A-Za-z0-9])/gu, "$1 $2")
    .replace(/([A-Za-z0-9])([\u4e00-\u9fff])/gu, "$1 $2")
    .replace(ACRONYM_PATTERN, (word) =>
      engine === "piper" ? word.toUpperCase() : [...word.toUpperCase()]
        .map((letter) => (engine === "vits" && letter === "A" ? "ay" : letter))
        .join(" "),
    );

  return out
    .replace(/\.{3,}|…+/gu, "…")
    .replace(/[ \t]+/gu, " ")
    .replace(/([，。！？；：、,.!?;:—…])\1+/gu, "$1")
    .replace(/^[，。！？；：—…,\s]+/u, "")
    .trim();
}
