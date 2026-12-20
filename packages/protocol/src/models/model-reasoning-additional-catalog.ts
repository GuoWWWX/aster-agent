import type { ModelReasoningProvider, ModelReasoningRule } from "./model-reasoning-catalog.js";
import type { ModelApiFormat, ModelReasoningOption } from "../conversation/index.js";
import type { ModelCapabilities, ModelType } from "./model-purpose.js";

/** Official service documentation checked 2026-12-06. Discovery registries are
 * not used as effort defaults: their host-specific mappings may differ. */
export const ADDITIONAL_MODEL_REASONING_PROVIDERS: ModelReasoningProvider[] = [
  { id: "mistral", name: "Mistral AI", icon: "mistral", apiFormats: ["openai-chat-completions"], sourceUrl: "https://docs.mistral.ai/studio/conversations/reasoning" },
  { id: "meta", name: "Meta Muse", icon: "meta", apiFormats: ["openai-chat-completions", "openai-responses"], sourceUrl: "https://dev.meta.ai/docs/reasoning" },
  { id: "stepfun", name: "阶跃星辰 StepFun", icon: "stepfun", apiFormats: ["openai-chat-completions", "anthropic-messages"], sourceUrl: "https://platform.stepfun.ai/docs/en/step-plan/integrations/reasoning-api" },
  { id: "xiaomi", name: "小米 MiMo", icon: "xiaomi", apiFormats: ["openai-chat-completions", "anthropic-messages"], sourceUrl: "https://mimo.mi.com/docs/en-US/quick-start/usage-guide/other/deep-thinking" },
  { id: "longcat", name: "美团 LongCat", icon: "longcat", apiFormats: ["openai-chat-completions", "anthropic-messages"], sourceUrl: "https://longcat.chat/platform/docs/" },
  { id: "cohere", name: "Cohere", icon: "cohere", apiFormats: ["openai-chat-completions"], sourceUrl: "https://docs.cohere.com/docs/compatibility-api" },
];

const labels = { none: "无", minimal: "极低", low: "低", medium: "中", high: "高", xhigh: "极高", max: "最高" } as const;
const efforts = (values: (keyof typeof labels)[]): ModelReasoningOption[] => values.map(value => ({ kind: "effort", value, displayName: labels[value], enabled: true }));
const chatAllCapabilities: ModelCapabilities = ["vision", "tools"];
const chatToolsOnly: ModelCapabilities = ["tools"];
const definitions: {
  providerId: string;
  key: string;
  name: string;
  matches: string[];
  modelType: ModelType;
  capabilities?: ModelCapabilities;
  formats?: ModelApiFormat[];
  options: ModelReasoningOption[];
  note: string;
}[] = [
  { providerId: "mistral", key: "mistral-hybrid", name: "Mistral Large 4 / Medium 3.5 / Small 4", matches: ["mistral-large-4", "mistral-large-4-0", "mistral-medium-3-5", "mistral-medium-latest", "mistral-small-2603", "mistral-small-latest"], modelType: "chat", capabilities: chatAllCapabilities, options: efforts(["none", "high"]), note: "原厂 Chat 的 reasoning_effort 只有 none/high。旧 Magistral 已退役，不当作最新在售型号。" },
  { providerId: "mistral", key: "mistral-pixtral", name: "Pixtral Large / Ministral", matches: ["pixtral-*", "ministral-*"], modelType: "chat", capabilities: chatAllCapabilities, options: [], note: "多模态与端侧视觉对话模型，沿用服务默认。" },
  { providerId: "mistral", key: "mistral-codestral", name: "Codestral / Devstral", matches: ["codestral-*", "devstral-*"], modelType: "chat", capabilities: chatToolsOnly, options: [], note: "代码与工具专用模型，不支持识图。" },
  { providerId: "mistral", key: "mistral-stt", name: "Voxtral Transcribe", matches: ["voxtral-*-transcribe*", "voxtral-*-realtime*"], modelType: "stt", options: [], note: "语音识别与实时转写模型。" },
  { providerId: "mistral", key: "mistral-tts", name: "Voxtral TTS", matches: ["voxtral-*-tts*"], modelType: "tts", options: [], note: "语音合成模型。" },
  { providerId: "meta", key: "muse-standard-max", name: "Muse Wonder 1.0 / Spark 1.3", matches: ["muse-wonder-1.0", "muse-spark-1.3"], modelType: "chat", capabilities: chatAllCapabilities, options: efforts(["minimal", "low", "medium", "high", "xhigh", "max"]), note: "原厂 Chat/Responses 支持 max；none 会返回 400。Wonder Full 属于 Muse Code 的独立模式。" },
  { providerId: "meta", key: "muse-spark", name: "Muse Spark 1.1 / 1.2 / Contributor", matches: ["muse-spark-1.1", "muse-spark-1.2", "muse-spark-1.2-contributor", "muse-spark-1.3-contributor"], modelType: "chat", capabilities: chatAllCapabilities, options: efforts(["minimal", "low", "medium", "high", "xhigh"]), note: "Contributor 变体不继承普通 Spark 1.3 的 max；不能关闭推理。" },
  { providerId: "stepfun", key: "step-three-levels", name: "Step 5 Preview / 3.7 Flash", matches: ["step-5-preview", "step-3.7-flash"], modelType: "chat", capabilities: chatAllCapabilities, options: efforts(["low", "medium", "high"]), note: "Chat 发送 reasoning_effort，Messages 发送 output_config.effort；需使用对应服务端点。" },
  { providerId: "stepfun", key: "step-flash-2603", name: "Step 3.5 Flash 2603", matches: ["step-3.5-flash-2603"], modelType: "chat", capabilities: chatAllCapabilities, options: efforts(["low", "high"]), note: "2603 版本只有 low/high，不套用 Step 5 的 medium。" },
  { providerId: "stepfun", key: "step-flash-default", name: "Step 3.5 Flash（服务默认）", matches: ["step-3.5-flash"], modelType: "chat", capabilities: chatAllCapabilities, options: [], note: "基础版本与 2603 分开；本目录默认不指定 effort。" },
  { providerId: "stepfun", key: "stepfun-stt", name: "StepAudio ASR", matches: ["step-audio-asr*", "stepaudio-*-asr*"], modelType: "stt", formats: ["openai-chat-completions"], options: [], note: "语音识别模型。" },
  { providerId: "stepfun", key: "stepfun-tts", name: "StepAudio 2.5 TTS", matches: ["stepaudio-*-tts*", "step-tts-*"], modelType: "tts", formats: ["openai-chat-completions"], options: [], note: "语音合成模型。" },
  { providerId: "xiaomi", key: "mimo-thinking", name: "MiMo V2.6 / V2.5（思考开关）", matches: ["mimo-v2.6-*", "mimo-v2.5", "mimo-v2.5-pro"], modelType: "chat", capabilities: chatAllCapabilities, options: [], note: "原厂使用 thinking.type enabled/disabled，并非固定 effort 档位，本应用此处沿用服务默认。V2.5/V2.5-Pro 官方预告 2026-10-21 退役。" },
  { providerId: "xiaomi", key: "xiaomi-stt", name: "MiMo ASR", matches: ["mimo-*-asr*"], modelType: "stt", formats: ["openai-chat-completions"], options: [], note: "语音识别模型。" },
  { providerId: "longcat", key: "longcat-thinking", name: "LongCat 2.5 / 2.0（服务默认）", matches: ["LongCat-2.5*", "LongCat-2.0*"], modelType: "chat", capabilities: chatAllCapabilities, options: [], note: "已核实 Chat/Messages 型号；默认不指定 effort，不把思考开关当作标准推理档位。" },
  { providerId: "cohere", key: "cohere-reasoning", name: "Command A+ / A Reasoning / Command R / North Mini Code", matches: ["command-a-*", "command-r*", "north-mini-code-*"], modelType: "chat", capabilities: chatToolsOnly, options: [], note: "使用 Cohere 的 OpenAI 兼容端点；原生 thinking 开关及预算不等同于标准 effort，此处沿用服务默认。" },
];

export const ADDITIONAL_MODEL_REASONING_RULES: ModelReasoningRule[] = definitions.flatMap(definition => {
  const provider = ADDITIONAL_MODEL_REASONING_PROVIDERS.find(item => item.id === definition.providerId)!;
  const formats = definition.formats ?? provider.apiFormats;
  return formats.map(apiFormat => ({ id: `${definition.key}-${apiFormat}`, modelKey: definition.key,
    providerId: provider.id, name: definition.name, matches: definition.matches, matchMode: definition.matches.some(value => value.includes("*")) ? "glob" as const : "exact" as const,
    modelType: definition.modelType,
    ...(definition.modelType === "chat" && definition.capabilities !== undefined ? { capabilities: definition.capabilities } : {}),
    apiFormat, options: definition.options, note: definition.note, sourceUrl: provider.sourceUrl! }));
});
