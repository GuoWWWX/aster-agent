import { z } from "zod";
import { modelReasoningPatternMatches } from "./model-reasoning-matcher.js";

import { modelReasoningOptionSchema, isReasoningOptionSupportedByApiFormat, type ModelApiFormat, type ModelReasoningOption } from "../conversation/index.js";
import { inferDefaultChatCapabilities, resolveModelType, type ModelCapabilityTag, type ModelType } from "./model-purpose.js";
import { DEFAULT_MODEL_REASONING_PROVIDERS, DEFAULT_MODEL_REASONING_RULES, LEGACY_EXACT_MODEL_REASONING_RULES, modelReasoningProviderSchema, modelReasoningRuleSchema, type ModelReasoningRule } from "./model-reasoning-catalog.js";

const modelCatalogPatternSchema = z.string().trim().min(1).max(200);

export const modelCatalogRuleSchema = z.object({
  contextWindow: z.number().int().min(1).max(10_000_000),
  id: z.string().trim().min(1).max(100),
  matches: z.array(modelCatalogPatternSchema).min(1).max(20),
  name: z.string().trim().min(1).max(200),
  reasoningOptions: z.array(modelReasoningOptionSchema).max(16).optional(),
}).strict();

export const CURRENT_MODEL_CATALOG_REVISION = 2;

export const modelCatalogSchema = z.object({
  defaultContextWindow: z.number().int().min(1).max(10_000_000),
  models: z.array(modelCatalogRuleSchema).max(500),
  reasoningCatalogRevision: z.number().int().min(1).max(10_000).optional(),
  reasoningProviders: z.array(modelReasoningProviderSchema).max(100)
    .refine(providers => new Set(providers.map(provider => provider.id)).size === providers.length, "Provider IDs must be unique.").optional(),
  reasoningRules: z.array(modelReasoningRuleSchema).max(500)
    .refine(rules => new Set(rules.map(rule => rule.id)).size === rules.length, "Reasoning rule IDs must be unique.").optional(),
  version: z.literal(1),
}).strict().superRefine((catalog, context) => {
  if (catalog.reasoningProviders === undefined) return;
  const providers = new Set(catalog.reasoningProviders.map(provider => provider.id));
  const keys = new Set<string>();
  catalog.reasoningRules?.forEach((rule, index) => {
    const key = JSON.stringify([rule.providerId, rule.modelKey, rule.apiFormat]);
    if (!rule.providerId || !providers.has(rule.providerId) || !rule.modelKey || keys.has(key)) {
      context.addIssue({ code: "custom", path: ["reasoningRules", index], message: "Unknown provider, missing model key, or duplicate model protocol." });
    }
    keys.add(key);
  });
});

export type ModelCatalog = z.infer<typeof modelCatalogSchema>;
export type ModelCatalogRule = z.infer<typeof modelCatalogRuleSchema>;

const LEGACY_PRIOR_RULE_NAMES: Readonly<Record<string, readonly string[]>> = {
  "gpt-sol": ["GPT-6 Sol / GPT-5.6 Sol、Terra"],
  gpt6: ["GPT-6.1 Sol / GPT Astra", "OpenAI GPT-6 / GPT-6.1"],
  "claude-latest": ["Claude 5.5 / Fable、Mythos 5.1、5 / Opus 4.8、4.7"],
  "gemini-medium": ["Gemini 4 Argon / 3.8 Flash / 3.1 Pro"],
  "gemini-image": ["Gemini 3.1 Flash-Lite Image"],
  "google-imagen": ["Imagen 4 / 3"],
  "openai-image": ["GPT Image 2.6 / 2.5 / DALL·E"],
  "openai-stt": ["Whisper / GPT-4o Transcribe"],
  "openai-tts": ["TTS-1 / GPT-4o Mini TTS"],
  kimi3: ["Kimi K3"],
  glm: ["GLM 5.3（含 Flash、FlashX）/ 5.2", "GLM 5.4 / 5.3（含 Flash、FlashX）/ 5.2"],
  "zhipu-image": ["CogView 4 / 3"],
  qwen: ["Qwen 3.8–3 / VL、Next、Coder / Plus、Turbo（服务默认）"],
  "qwen-image": ["Qwen Image / Wanx"],
  minimax31: ["MiniMax M3.1 Flash Preview"],
  "minimax-tts": ["MiniMax Speech / TTS"],
  "longcat-thinking": ["LongCat 2.5 Preview / 2.0（服务默认）"],
  "cohere-reasoning": ["Command A+ / A Reasoning / North Mini Code"],
};

/** Compact previous exact baselines, refresh untouched built-ins on revision bump, and preserve user overrides. */
export function upgradeModelReasoningCatalog(catalog: ModelCatalog): ModelCatalog {
  const updatedProviders = catalog.reasoningProviders?.map(provider => {
    if (provider.icon !== "auto" || provider.imageDataUrl !== undefined) return provider;
    const builtin = DEFAULT_MODEL_REASONING_PROVIDERS.find(candidate => candidate.id === provider.id);
    return builtin !== undefined && builtin.icon !== "auto"
      ? { ...provider, icon: builtin.icon }
      : provider;
  });
  const hasProviderUpgrade = updatedProviders?.some((provider, index) => provider !== catalog.reasoningProviders?.[index]) ?? false;
  let workingCatalog = hasProviderUpgrade ? { ...catalog, reasoningProviders: updatedProviders } : catalog;

  const rules = workingCatalog.reasoningRules;
  // Replace only the unchanged pre-Ultra built-in group; edited options remain user-owned.
  const updatedRules = rules?.map(rule => {
    const current = DEFAULT_MODEL_REASONING_RULES.find(candidate => candidate.modelKey === "gpt6" && candidate.id === rule.id);
    if (current === undefined) return rule;
    const preUltraNote = "直接 API 不支持 none/minimal；GPT-6.1 Sol 工具调用使用 Responses。Codex 的 Ultra 为子代理并行运行模式，不是 API effort 值。";
    const previous = { ...current, options: current.options.filter(option => option.value !== "ultra"),
      note: preUltraNote };
    const { modelType: _mt, capabilities: _cap, ...withoutClassification } = previous;
    void _mt;
    void _cap;
    const serialized = JSON.stringify(rule);
    return serialized === JSON.stringify(previous) || serialized === JSON.stringify(withoutClassification)
      ? structuredClone(current)
      : rule;
  });
  if (updatedRules?.some((rule, index) => rule !== rules?.[index])) {
    workingCatalog = { ...workingCatalog, reasoningRules: updatedRules };
  }

  const workingRules = workingCatalog.reasoningRules;
  const legacy = LEGACY_EXACT_MODEL_REASONING_RULES;
  if (workingRules !== undefined && workingRules.length >= legacy.length) {
    const prefix = workingRules.slice(0, legacy.length);
    if (prefix.every((rule, index) => {
      const original = legacy[index]!;
      return rule.id === original.id && rule.providerId === original.providerId && rule.modelKey === original.modelKey
        && rule.matchMode === original.matchMode && JSON.stringify(rule.matches) === JSON.stringify(original.matches);
    })) {
      const overrides = prefix.filter((rule, index) => JSON.stringify(rule) !== JSON.stringify(legacy[index]));
      const retained = [...overrides, ...workingRules.slice(legacy.length)];
      const defaults = DEFAULT_MODEL_REASONING_RULES.filter(rule => !retained.some(override => override.id === rule.id
        || (override.providerId === rule.providerId && override.modelKey === rule.modelKey && override.apiFormat === rule.apiFormat)));
      const providers = workingCatalog.reasoningProviders;
      const missingProviders = providers === undefined ? [] : DEFAULT_MODEL_REASONING_PROVIDERS.filter(provider =>
        defaults.some(rule => rule.providerId === provider.id) && !providers.some(existing => existing.id === provider.id));
      return {
        ...workingCatalog,
        ...(providers === undefined ? {} : { reasoningProviders: [...providers, ...structuredClone(missingProviders)] }),
        reasoningRules: [...structuredClone(defaults), ...retained],
        reasoningCatalogRevision: CURRENT_MODEL_CATALOG_REVISION,
      };
    }
  }

  const hasBuiltinRule = workingRules !== undefined && workingRules.some(rule =>
    DEFAULT_MODEL_REASONING_RULES.some(builtin => builtin.id === rule.id
      || (builtin.providerId === rule.providerId && builtin.modelKey === rule.modelKey && builtin.apiFormat === rule.apiFormat)));
  if ((workingCatalog.reasoningCatalogRevision ?? 1) < CURRENT_MODEL_CATALOG_REVISION
    && workingCatalog.reasoningProviders !== undefined
    && workingRules !== undefined && workingRules.length > 0 && hasBuiltinRule) {
    const presentProviders = new Set(workingCatalog.reasoningProviders.map(provider => provider.id));
    const remaining = [...workingRules];
    const takeMatching = (builtin: ModelReasoningRule): ModelReasoningRule | undefined => {
      const index = remaining.findIndex(rule => rule.id === builtin.id
        || (rule.providerId === builtin.providerId && rule.modelKey === builtin.modelKey && rule.apiFormat === builtin.apiFormat));
      return index >= 0 ? remaining.splice(index, 1)[0] : undefined;
    };
    const mergedBuiltins: ModelReasoningRule[] = [];
    for (const builtin of DEFAULT_MODEL_REASONING_RULES) {
      const existing = takeMatching(builtin);
      if (existing === undefined) {
        if (builtin.providerId !== undefined && presentProviders.has(builtin.providerId)) {
          mergedBuiltins.push(structuredClone(builtin));
        }
        continue;
      }
      const knownNames = LEGACY_PRIOR_RULE_NAMES[existing.modelKey ?? builtin.modelKey ?? ""];
      const untouched = JSON.stringify(existing.options) === JSON.stringify(builtin.options)
        && (existing.name === builtin.name || (knownNames?.includes(existing.name) ?? false));
      mergedBuiltins.push(untouched ? structuredClone(builtin) : existing);
    }
    const existingModelRuleIds = new Set(workingCatalog.models.map(rule => rule.id));
    const missingContextRules = DEFAULT_MODEL_CATALOG.models.filter(rule => !existingModelRuleIds.has(rule.id));
    return {
      ...workingCatalog,
      ...(missingContextRules.length === 0 ? {} : { models: [...structuredClone(missingContextRules), ...workingCatalog.models] }),
      reasoningCatalogRevision: CURRENT_MODEL_CATALOG_REVISION,
      reasoningRules: [...mergedBuiltins, ...remaining],
    };
  }

  return workingCatalog;
}

/**
 * Seeded into settings.jsonc/modelCatalog on first desktop launch.
 * Values are intentionally limited to mainstream text/chat model identifiers;
 * providers can expose additional models and users can add local rules.
 */
export const DEFAULT_MODEL_CATALOG = modelCatalogSchema.parse({
  defaultContextWindow: 128_000,
  reasoningCatalogRevision: CURRENT_MODEL_CATALOG_REVISION,
  reasoningRules: DEFAULT_MODEL_REASONING_RULES,
  reasoningProviders: DEFAULT_MODEL_REASONING_PROVIDERS,
  models: [
    {
      contextWindow: 1_050_000,
      id: "openai-gpt-6",
      matches: ["gpt-6", "gpt-6-*", "gpt-6.1-*", "gpt-6.2-*"],
      name: "OpenAI GPT-6 / 6.1 / 6.2",
    },
    {
      contextWindow: 1_050_000,
      id: "openai-gpt-5.6",
      matches: ["gpt-5.6", "gpt-5.6-*"],
      name: "OpenAI GPT-5.6",
    },
    {
      contextWindow: 1_050_000,
      id: "openai-gpt-5.5",
      matches: ["gpt-5.5", "gpt-5.5-pro"],
      name: "OpenAI GPT-5.5",
    },
    {
      contextWindow: 1_050_000,
      id: "openai-gpt-5.4-large",
      matches: ["gpt-5.4", "gpt-5.4-pro"],
      name: "OpenAI GPT-5.4",
    },
    {
      contextWindow: 400_000,
      id: "openai-gpt-5.4-small",
      matches: ["gpt-5.4-mini", "gpt-5.4-nano"],
      name: "OpenAI GPT-5.4 Mini/Nano",
    },
    {
      contextWindow: 400_000,
      id: "openai-gpt-5.3-codex",
      matches: ["gpt-5.3-codex"],
      name: "OpenAI GPT-5.3 Codex",
    },
    {
      contextWindow: 128_000,
      id: "openai-gpt-5.3-chat",
      matches: ["gpt-5.3-chat-latest", "gpt-5.3-codex-spark"],
      name: "OpenAI GPT-5.3 Chat",
    },
    {
      contextWindow: 400_000,
      id: "openai-gpt-5.2",
      matches: ["gpt-5.2", "gpt-5.2-pro"],
      name: "OpenAI GPT-5.2",
    },
    {
      contextWindow: 128_000,
      id: "openai-gpt-5.2-chat",
      matches: ["gpt-5.2-chat-latest"],
      name: "OpenAI GPT-5.2 Chat",
    },
    {
      contextWindow: 400_000,
      id: "openai-gpt-5-family",
      matches: ["gpt-5", "gpt-5-mini", "gpt-5-nano", "gpt-5-pro", "gpt-5.1"],
      name: "OpenAI GPT-5",
    },
    {
      contextWindow: 1_047_576,
      id: "openai-gpt-4.1",
      matches: ["gpt-4.1", "gpt-4.1-*"],
      name: "OpenAI GPT-4.1",
    },
    {
      contextWindow: 128_000,
      id: "openai-gpt-4o",
      matches: ["gpt-4o", "gpt-4o-*", "chatgpt-4o-latest"],
      name: "OpenAI GPT-4o",
    },
    {
      contextWindow: 128_000,
      id: "openai-gpt-4-turbo",
      matches: ["gpt-4-turbo", "gpt-4-turbo-*"],
      name: "OpenAI GPT-4 Turbo",
    },
    {
      contextWindow: 8_192,
      id: "openai-gpt-4",
      matches: ["gpt-4"],
      name: "OpenAI GPT-4",
    },
    {
      contextWindow: 200_000,
      id: "openai-o-series",
      matches: ["o1", "o1-*", "o3", "o3-*", "o4", "o4-*"],
      name: "OpenAI o-series",
    },
    {
      contextWindow: 16_385,
      id: "openai-gpt-3.5-turbo",
      matches: ["gpt-3.5-turbo", "gpt-3.5-turbo-*"],
      name: "OpenAI GPT-3.5 Turbo",
    },
    {
      contextWindow: 1_000_000,
      id: "anthropic-claude-million",
      matches: [
        "claude-fable-5*",
        "claude-mythos-5*",
        "claude-haiku-5-5*",
        "claude-opus-4-6*",
        "claude-opus-4-7*",
        "claude-opus-4-8*",
        "claude-opus-5*",
        "claude-sonnet-4-5*",
        "claude-sonnet-4-6*",
        "claude-sonnet-5*",
      ],
      name: "Anthropic Claude 1M",
    },
    {
      contextWindow: 200_000,
      id: "anthropic-claude-200k",
      matches: [
        "claude-haiku-4-5*",
        "claude-opus-4-5*",
        "claude-3*",
      ],
      name: "Anthropic Claude 200K",
    },
    {
      contextWindow: 1_048_576,
      id: "google-gemini-million",
      matches: [
        "gemini-2.0-flash",
        "gemini-2.5-flash",
        "gemini-2.5-flash-lite",
        "gemini-2.5-pro",
        "gemini-3-flash-preview",
        "gemini-3.1-flash-lite",
        "gemini-3.1-flash-lite-preview",
        "gemini-3.1-pro-preview*",
        "gemini-3.5-flash",
        "gemini-3.5-flash-lite",
        "gemini-3.6-flash",
        "gemini-3.7-flash",
        "gemini-3.8-flash*",
        "gemini-4-argon*",
        "gemini-4-carbon*",
        "gemini-4-neon*",
        "gemini-4-hydrogen*",
        "gemini-flash-latest",
        "gemini-flash-lite-latest",
      ],
      name: "Google Gemini 1M",
    },
    {
      contextWindow: 1_000_000,
      id: "deepseek-million",
      matches: ["deepseek-chat", "deepseek-reasoner", "deepseek-v4-*"],
      name: "DeepSeek 1M",
    },
    {
      contextWindow: 1_000_000,
      id: "qwen-million",
      matches: [
        "qwen-flash",
        "qwen-plus",
        "qwen-turbo",
        "qwen3-coder-flash",
        "qwen3.5-plus",
        "qwen3.6-flash",
        "qwen3.6-plus",
        "qwen3.7-max",
        "qwen3.7-plus",
        "qwen3.8-max",
        "qwen4-max*",
      ],
      name: "Qwen 1M",
    },
    {
      contextWindow: 1_048_576,
      id: "qwen3-coder-plus",
      matches: ["qwen3-coder-plus"],
      name: "Qwen3 Coder Plus",
    },
    {
      contextWindow: 262_144,
      id: "qwen-262k",
      matches: [
        "qwen3-coder-30b-a3b-instruct",
        "qwen3-coder-480b-a35b-instruct",
        "qwen3-max",
        "qwen3.5-122b-a10b",
        "qwen3.5-27b",
        "qwen3.5-35b-a3b",
        "qwen3.5-397b-a17b",
        "qwen3.6-27b",
        "qwen3.6-35b-a3b",
      ],
      name: "Qwen 262K",
    },
    {
      contextWindow: 131_072,
      id: "qwen-131k",
      matches: ["qwen3-8b", "qwen3-14b", "qwen3-32b", "qwen3-235b-a22b"],
      name: "Qwen 131K",
    },
    {
      contextWindow: 32_768,
      id: "qwen-max",
      matches: ["qwen-max"],
      name: "Qwen Max",
    },
    {
      contextWindow: 1_048_576,
      id: "moonshot-kimi-k3",
      matches: ["kimi-k3*", "kimi-k31*"],
      name: "Moonshot Kimi K3",
    },
    {
      contextWindow: 262_144,
      id: "moonshot-kimi-k2",
      matches: ["kimi-k2.5", "kimi-k2.6", "kimi-k2.7-code*", "kimi-k2-thinking*", "kimi-k2-turbo-preview"],
      name: "Moonshot Kimi K2",
    },
    {
      contextWindow: 131_072,
      id: "moonshot-kimi-k2-0711",
      matches: ["kimi-k2-0711-preview"],
      name: "Moonshot Kimi K2 0711",
    },
    {
      contextWindow: 128_000,
      id: "moonshot-v1-128k",
      matches: ["moonshot-v1-128k"],
      name: "Moonshot v1 128K",
    },
    {
      contextWindow: 32_768,
      id: "moonshot-v1-32k",
      matches: ["moonshot-v1-32k"],
      name: "Moonshot v1 32K",
    },
    {
      contextWindow: 8_192,
      id: "moonshot-v1-8k",
      matches: ["moonshot-v1-8k"],
      name: "Moonshot v1 8K",
    },
    {
      contextWindow: 1_000_000,
      id: "zhipu-glm-5.2",
      matches: ["glm-5.2*", "glm-5.3*", "glm-5.4*"],
      name: "Zhipu GLM-5.2+",
    },
    {
      contextWindow: 204_800,
      id: "zhipu-glm-4.6-plus",
      matches: ["glm-4.6", "glm-4.7", "glm-5", "glm-5.1", "glm-5v-turbo"],
      name: "Zhipu GLM 200K",
    },
    {
      contextWindow: 200_000,
      id: "zhipu-glm-4.7-flash",
      matches: ["glm-4.7-flash", "glm-4.7-flashx"],
      name: "Zhipu GLM-4.7 Flash",
    },
    {
      contextWindow: 131_072,
      id: "zhipu-glm-4.5",
      matches: ["glm-4.5", "glm-4.5-air", "glm-4.5-flash"],
      name: "Zhipu GLM-4.5",
    },
    {
      contextWindow: 1_000_000,
      id: "zhipu-glm-4-long",
      matches: ["glm-4-long"],
      name: "Zhipu GLM-4 Long",
    },
    {
      contextWindow: 1_000_000,
      id: "minimax-m3",
      matches: ["minimax-m3*", "minimax-m4*"],
      name: "MiniMax M3+",
    },
    {
      contextWindow: 204_800,
      id: "minimax-m2-latest",
      matches: ["minimax-m2.1", "minimax-m2.5*", "minimax-m2.7*"],
      name: "MiniMax M2.1+",
    },
    {
      contextWindow: 196_608,
      id: "minimax-m2",
      matches: ["minimax-m2"],
      name: "MiniMax M2",
    },
    {
      contextWindow: 262_144,
      id: "mistral-large-latest",
      matches: ["mistral-large-latest", "mistral-large-2512", "mistral-medium-latest", "mistral-medium-2508", "mistral-medium-2604"],
      name: "Mistral Large/Medium 262K",
    },
    {
      contextWindow: 256_000,
      id: "mistral-small-latest",
      matches: ["mistral-small-latest", "mistral-small-2603", "codestral-latest"],
      name: "Mistral Small/Codestral 256K",
    },
    {
      contextWindow: 262_144,
      id: "mistral-devstral",
      matches: ["devstral-latest", "devstral-2512", "devstral-medium-latest", "labs-devstral-small-2512"],
      name: "Mistral Devstral 262K",
    },
    {
      contextWindow: 128_000,
      id: "mistral-128k",
      matches: ["mistral-nemo", "ministral-3b-latest", "ministral-8b-latest", "magistral-small"],
      name: "Mistral 128K",
    },
    {
      contextWindow: 1_000_000,
      id: "xai-grok-million",
      matches: ["grok-4.20-*", "grok-4.3"],
      name: "xAI Grok 1M",
    },
    {
      contextWindow: 500_000,
      id: "xai-grok-500k",
      matches: ["grok-4.5", "grok-4.6", "grok-4.7*"],
      name: "xAI Grok 500K",
    },
    {
      contextWindow: 256_000,
      id: "cohere-command-a",
      matches: ["command-a-03-2025", "command-a-reasoning-08-2025", "north-mini-code-1-0"],
      name: "Cohere Command A",
    },
    {
      contextWindow: 128_000,
      id: "cohere-command-r",
      matches: ["command-r-08-2024", "command-r-plus-08-2024", "command-r7b-*"],
      name: "Cohere Command R",
    },
    {
      contextWindow: 10_000_000,
      id: "meta-llama-4-scout",
      matches: ["llama-4-scout*"],
      name: "Meta Llama 4 Scout",
    },
    {
      contextWindow: 1_000_000,
      id: "meta-llama-4-maverick",
      matches: ["llama-4-maverick*"],
      name: "Meta Llama 4 Maverick",
    },
    {
      contextWindow: 131_072,
      id: "meta-llama-3",
      matches: ["llama-3.1*", "llama-3.2*", "llama-3.3*"],
      name: "Meta Llama 3",
    },
  ],
  version: 1,
});

function normalizeModelId(value: string): string {
  return value.trim().toLocaleLowerCase();
}

export function modelCatalogPatternMatches(pattern: string, modelId: string): boolean {
  const normalizedPattern = normalizeModelId(pattern);
  const normalizedModelId = normalizeModelId(modelId);
  if (normalizedPattern.length === 0 || normalizedModelId.length === 0) return false;
  const matcher = new RegExp(
    `^${normalizedPattern
      .replace(/[.+?^${}()|[\]\\]/g, "\\$&")
      .replaceAll("*", ".*")}$`,
  );
  const trailingModelId = normalizedModelId.split("/").at(-1) ?? normalizedModelId;
  return matcher.test(normalizedModelId) || matcher.test(trailingModelId);
}

export function resolveModelCatalogRule(
  catalog: ModelCatalog,
  modelId: string,
): ModelCatalogRule | undefined {
  for (let index = catalog.models.length - 1; index >= 0; index -= 1) {
    const rule = catalog.models[index];
    if (rule?.matches.some((pattern) => modelCatalogPatternMatches(pattern, modelId))) {
      return rule;
    }
  }
  return undefined;
}

export function resolveModelContextWindow(catalog: ModelCatalog, modelId: string): number {
  return resolveModelCatalogRule(catalog, modelId)?.contextWindow
    ?? catalog.defaultContextWindow;
}

export function resolveModelReasoningOptions(catalog: ModelCatalog, apiFormat: ModelApiFormat, modelId: string): ModelReasoningOption[] {
  const rules = catalog.reasoningRules ?? DEFAULT_MODEL_REASONING_RULES;
  const rule = [...rules].reverse().find(candidate => candidate.apiFormat === apiFormat
    && candidate.matches.some(pattern => modelReasoningPatternMatches(pattern, modelId, candidate.matchMode)));
  const provider = catalog.reasoningProviders?.find(candidate => candidate.id === rule?.providerId);
  if (provider !== undefined && !provider.apiFormats.includes(apiFormat)) return [];
  // Legacy catalogs stored effort presets without a protocol dimension. Keep
  // those OpenAI-compatible overrides, but never leak them into native Gemini.
  const legacyOptions = apiFormat === "openai-chat-completions" || apiFormat === "openai-responses"
    ? resolveModelCatalogRule(catalog, modelId)?.reasoningOptions : undefined;
  const options = rule?.options ?? legacyOptions ?? [];
  return options.filter(option => isReasoningOptionSupportedByApiFormat(apiFormat, option, modelId))
    .map(option => ({ ...option }));
}

export type ModelCatalogClassification = {
  modelType: ModelType;
  capabilities: ModelCapabilityTag[];
};

export type ResolvedModelCatalogClassification = ModelCatalogClassification & {
  matchedRule: boolean;
};

/** Resolve purpose and chat capability tags for a catalog rule, falling back to built-in or ID heuristics. */
export function resolveCatalogRuleClassification(
  rule: Pick<ModelReasoningRule, "id" | "matches" | "modelType" | "capabilities">,
  fallbackModelId?: string,
): ModelCatalogClassification {
  const builtin = DEFAULT_MODEL_REASONING_RULES.find(candidate => candidate.id === rule.id);
  const sampleModelId = fallbackModelId ?? rule.matches[0]?.replaceAll("*", "") ?? "";
  const modelType = rule.modelType ?? builtin?.modelType ?? resolveModelType({ modelId: sampleModelId });
  if (modelType !== "chat") {
    return { modelType, capabilities: [] };
  }
  const capabilities = rule.capabilities ?? builtin?.capabilities ?? inferDefaultChatCapabilities(sampleModelId);
  return { modelType, capabilities: [...new Set(capabilities)] };
}

/** Resolve default model purpose and capability tags from catalog rules before regex heuristics. */
export function resolveModelCatalogClassification(
  catalog: ModelCatalog,
  modelId: string,
): ResolvedModelCatalogClassification {
  const rules = catalog.reasoningRules ?? DEFAULT_MODEL_REASONING_RULES;
  const rule = [...rules].reverse().find(candidate =>
    candidate.matches.some(pattern => modelReasoningPatternMatches(pattern, modelId, candidate.matchMode)));
  if (rule !== undefined) {
    return {
      ...resolveCatalogRuleClassification(rule, modelId),
      matchedRule: true,
    };
  }
  const modelType = resolveModelType({ modelId });
  return {
    modelType,
    capabilities: modelType === "chat" ? inferDefaultChatCapabilities(modelId) : [],
    matchedRule: false,
  };
}
