/** Public catalog IDs checked on 2026-12-06. This is a searchable
 * reference inventory, not an account's available-model response or effort data.
 * Keep it independent of the frozen legacy migration defaults in protocol.
 */
export const MODEL_REASONING_INVENTORY: Record<string, { sourceUrls: string[]; note: string; modelIds: string[] }> = {
  openai: {
    sourceUrls: ["https://developers.openai.com/api/docs/models/all", "https://developers.openai.com/api/docs/deprecations"],
    note: "包含 GPT-6.2/6.1/6/5、Codex、o 系列与图片/语音专用端点。o1/o1-pro/o3-mini/o4-mini 等已按计划退役或待停用，旧端点仅作兼容性分组参考。",
    modelIds: ["gpt-6.2-astra", "gpt-6.2-sol", "gpt-6.1-terra", "gpt-6.1-sol", "gpt-6-astra", "gpt-6-sol", "gpt-6-luna", "gpt-5.6-sol", "gpt-5.6-terra", "gpt-5.6-luna", "gpt-5.6",
      "gpt-5.5", "gpt-5.5-pro", "gpt-5.4", "gpt-5.4-pro", "gpt-5.4-mini", "gpt-5.4-nano", "gpt-5.2", "gpt-5.2-pro", "gpt-5.1", "gpt-5", "gpt-5-mini", "gpt-5-nano", "gpt-5-pro",
      "gpt-5.3-codex", "o1", "o1-pro", "o3", "o3-pro", "o3-mini", "o4-mini", "gpt-5-2025-08-07", "gpt-5-mini-2025-08-07", "gpt-5-nano-2025-08-07", "gpt-5-pro-2025-10-06", "o3-2025-04-16", "o3-pro-2025-06-10", "o1-2024-12-17", "o1-pro-2025-03-19", "o3-mini-2025-01-31", "o4-mini-2025-04-16",
      "gpt-image-2.6-sunburst", "gpt-image-2.6-flare", "gpt-image-2.5-sunburst", "gpt-image-2.5-flare", "gpt-image-1.5", "gpt-image-1", "dall-e-3",
      "gpt-transcribe", "gpt-live-transcribe", "gpt-realtime-whisper", "whisper-1", "gpt-4o-transcribe", "tts-1", "tts-1-hd", "gpt-4o-mini-tts"],
  },
  anthropic: {
    sourceUrls: ["https://platform.claude.com/docs/en/models/overview", "https://platform.claude.com/docs/en/about-claude/model-deprecations"],
    note: "包含 Fable 5.2、Mythos 5.2、Opus、Sonnet、Haiku。Mythos Preview 已弃用；Sonnet 4.5 已于 2026-11-30 退役。",
    modelIds: ["claude-fable-5-2", "claude-mythos-5-2", "claude-fable-5-1", "claude-fable-5", "claude-mythos-5-1", "claude-mythos-5", "claude-opus-5-5", "claude-opus-5", "claude-sonnet-5-5", "claude-sonnet-5", "claude-haiku-5-5",
      "claude-opus-4-8", "claude-opus-4-7", "claude-opus-4-6", "claude-sonnet-4-6", "claude-mythos-preview", "claude-opus-4-5", "claude-opus-4-5-20251101", "claude-sonnet-4-5", "claude-sonnet-4-5-20250929", "claude-haiku-4-5", "claude-haiku-4-5-20251001"],
  },
  google: {
    sourceUrls: ["https://ai.google.dev/gemini-api/docs/models"],
    note: "新增 Gemini 4 Carbon/Neon/Hydrogen、Nano Banana 2.1 / Gemini Image 3.1/3 Pro、Gemini 3.8 TTS 及 Imagen 4。",
    modelIds: ["gemini-4-carbon", "gemini-4-neon", "gemini-4-hydrogen", "gemini-4-argon", "gemini-3.8-flash", "gemini-3.6-flash", "gemini-3.5-flash-lite", "gemini-3.1-pro-preview", "gemini-3.1-flash-lite", "gemini-3-flash-preview", "gemini-3-pro-preview",
      "gemini-nano-banana-2.1", "gemini-3.1-flash-image", "gemini-3.1-flash-lite-image", "gemini-3-pro-image", "imagen-4.0-generate-001", "gemini-3.8-flash-tts", "gemini-3.8-flash-lite-tts",
      "gemini-2.5-pro", "gemini-2.5-flash", "gemini-2.5-flash-lite"],
  },
  deepseek: {
    sourceUrls: ["https://api-docs.deepseek.com/quick_start/pricing/"],
    note: "包含 V4.1 Flash / V4 Pro 多模态及 deepseek-chat / deepseek-reasoner 等纯文本兼容端点。",
    modelIds: ["deepseek-flash", "deepseek-v4-pro", "deepseek-v4-flash", "deepseek-v4-flash-vision-exp", "deepseek-chat", "deepseek-reasoner"],
  },
  moonshot: {
    sourceUrls: ["https://platform.kimi.ai/docs/models"],
    note: "当前 K3.1 Pro（kimi-k31 / kimi-k3.1-pro）、K3、K2.7 Code、K2.6；K2 系列计划 2026-12 底陆续停用。",
    modelIds: ["kimi-k31", "kimi-k3.1-pro", "kimi-k3.1-pro-highspeed", "kimi-k3", "kimi-k2.7-code", "kimi-k2.7-code-highspeed", "kimi-k2.6"],
  },
  zhipu: {
    sourceUrls: ["https://docs.z.ai/guides/overview/overview"],
    note: "按 Z.ai 当前公开目录核对，包含 GLM-5.4、GLM Image / CogView 及 GLM ASR 语音识别。",
    modelIds: ["glm-5.4", "glm-5.3", "glm-5.3-flash", "glm-5.3-flashx", "glm-5.2", "glm-5.1", "glm-5", "glm-4.7", "glm-4.6", "glm-image", "cogview-4", "cogview-3-flash", "glm-asr"],
  },
  xai: {
    sourceUrls: ["https://docs.x.ai/developers/models", "https://docs.x.ai/developers/model-capabilities/text/reasoning"],
    note: "当前推荐 Grok 4.7 与 Grok Imagine Image 2.0，保留 4.6、4.5、4.3 的兼容配置。",
    modelIds: ["grok-4.7", "grok-4.6", "grok-4.5", "grok-4.3", "grok-imagine-image-2.0", "grok-imagine-image"],
  },
  qwen: {
    sourceUrls: ["https://www.alibabacloud.com/help/en/model-studio/text-generation-model", "https://www.alibabacloud.com/en/notice/model_studio_notice_on_the_postponed_retirement_of_selected_legacy_models_7d0", "https://www.alibabacloud.com/help/en/model-studio/model-pricing", "https://www.alibabacloud.com/help/en/model-studio/models"],
    note: "包含 Qwen4 Max/35B、3.8–3、VL、Omni、Next、Coder、Qwen Image / Wan 2.7 生图与语音端点。",
    modelIds: ["qwen4-max", "qwen4-35b-a3b", "qwen3.8-max", "qwen3.8-max-0902", "qwen3.8-flash", "qwen3.7-plus", "qwen3.7-flash", "qwen3.7-max", "qwen3.7-max-preview", "qwen3.7-max-2026-06-08", "qwen3.7-max-2026-05-20", "qwen3.7-max-2026-05-17", "qwen3.6-plus", "qwen3.6-flash", "qwen3.6-flash-2026-04-16", "qwen3.5-plus", "qwen3.5-flash",
      "qwen3.5-397b-a17b", "qwen3.5-122b-a10b", "qwen3.5-27b", "qwen3.5-35b-a3b", "qwen3-max-2026-01-23", "qwen3-max-2025-09-23", "qwen3-235b-a22b", "qwen3-235b-a22b-thinking-2507", "qwen3-235b-a22b-instruct-2507", "qwen3-32b", "qwen3-30b-a3b", "qwen3-30b-a3b-thinking-2507", "qwen3-30b-a3b-instruct-2507", "qwen3-14b", "qwen3-8b", "qwen3-4b", "qwen3-1.7b", "qwen3-0.6b",
      "qwen3-vl-flash-2026-01-22", "qwen3-vl-flash-2025-10-15", "qwen3-vl-235b-a22b-instruct", "qwen3-vl-235b-a22b-thinking", "qwen3-vl-32b-thinking", "qwen3-vl-32b-instruct", "qwen3-vl-30b-a3b-thinking", "qwen3-vl-30b-a3b-instruct", "qwen3-vl-8b-thinking", "qwen3-vl-8b-instruct", "qwen3-next-80b-a3b-instruct", "qwen3-next-80b-a3b-thinking",
      "qwen3-coder-plus", "qwen3-coder-plus-2025-09-23", "qwen3-coder-plus-2025-07-22", "qwen3-coder-flash", "qwen3-coder-flash-2025-07-28", "qwen3-coder-next", "qwen3-coder-30b-a3b-instruct", "qwen3-coder-480b-a35b-instruct", "qwen3.8-omni-flash", "qwen3.5-omni-plus", "qwen-plus", "qwen-turbo",
      "qwen-image-plus", "qwen-image-max", "qwen-image-edit", "wan2.7-image-pro", "wan2.7-image", "qwen3-asr-flash", "qwen3-tts-flash"],
  },
  minimax: {
    sourceUrls: ["https://platform.minimax.io/docs/guides/models-intro"],
    note: "新增 MiniMax-M4 旗舰、H3 生图与 Speech 2.8/2.6 语音合成。",
    modelIds: ["MiniMax-M4", "MiniMax-M3.1-Flash-Preview", "MiniMax-M3", "MiniMax-M2.7", "MiniMax-M2.7-highspeed", "MiniMax-M2.5", "MiniMax-M2.5-highspeed", "MiniMax-M2.1", "MiniMax-M2.1-highspeed", "MiniMax-M2",
      "MiniMax-H3-Image", "MiniMax-H3-Image-Highspeed", "image-01", "speech-2.8-hd", "speech-2.8-turbo", "speech-2.6-hd", "speech-2.6-turbo", "speech-02-hd"],
  },
  mistral: {
    sourceUrls: ["https://docs.mistral.ai/models", "https://docs.mistral.ai/studio/conversations/reasoning"],
    note: "包含 Mistral 混合思考、Pixtral/Ministral 视觉、Codestral/Devstral 代码与 Voxtral 语音型号。",
    modelIds: ["mistral-large-4", "mistral-large-4-0", "mistral-medium-3-5", "mistral-medium-latest", "mistral-small-2603", "mistral-small-latest", "pixtral-large-2502", "ministral-8b-latest", "codestral-latest", "devstral-latest", "voxtral-mini-transcribe-realtime-2602", "voxtral-mini-tts-2603"],
  },
  meta: {
    sourceUrls: ["https://dev.meta.ai/docs/overview", "https://dev.meta.ai/docs/reasoning"],
    note: "Muse Wonder / Spark 属于 Meta Model API；Llama / Glimmer 自部署接口不能直接继承这些档位。Contributor 不支持 max。",
    modelIds: ["muse-wonder-1.0", "muse-spark-1.3", "muse-spark-1.3-contributor", "muse-spark-1.2", "muse-spark-1.2-contributor", "muse-spark-1.1"],
  },
  stepfun: {
    sourceUrls: ["https://platform.stepfun.ai/docs/en/step-plan/integrations/reasoning-api", "https://platform.stepfun.ai/docs/en/api-reference/chat/chat-completion-create"],
    note: "包含 Step 5 Preview / 3.7 Flash / 3.5 Flash 与 StepAudio 语音识别、TTS 模型。",
    modelIds: ["step-5-preview", "step-3.7-flash", "step-3.5-flash-2603", "step-3.5-flash", "stepaudio-2.5-tts", "step-audio-asr"],
  },
  xiaomi: {
    sourceUrls: ["https://mimo.mi.com/docs/en-US/quick-start/model", "https://mimo.mi.com/docs/en-US/quick-start/usage-guide/other/deep-thinking"],
    note: "包含 MiMo V2.6 全模态与 MiMo ASR 语音识别；V2.5/V2.5-Pro 已下线。",
    modelIds: ["mimo-v2.6-pro", "mimo-v2.6-pro-ultraspeed", "mimo-v2.6-flash", "mimo-v2.5-pro", "mimo-v2.5", "mimo-v2.5-asr"],
  },
  longcat: {
    sourceUrls: ["https://longcat.chat/platform/docs/"],
    note: "包含 LongCat 2.5 / 2.5 Preview / 2.0；默认不指定 effort。",
    modelIds: ["LongCat-2.5", "LongCat-2.5-Preview", "LongCat-2.0"],
  },
  cohere: {
    sourceUrls: ["https://docs.cohere.com/docs/models", "https://docs.cohere.com/docs/compatibility-api"],
    note: "包含 Command A+ / A Reasoning / Command R / North Mini Code。",
    modelIds: ["command-a-plus-05-2026", "command-a-reasoning-08-2025", "command-r-plus", "command-r", "north-mini-code-1-0"],
  },
};
