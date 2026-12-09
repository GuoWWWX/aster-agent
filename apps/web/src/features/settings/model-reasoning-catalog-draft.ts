import {
  DEFAULT_MODEL_REASONING_PROVIDERS,
  DEFAULT_MODEL_REASONING_RULES,
  modelReasoningPatternMatches,
  resolveCatalogRuleClassification,
  upgradeModelReasoningCatalog,
  type ModelApiFormat,
  type ModelCapabilityTag,
  type ModelCatalog,
  type ModelReasoningMatchMode,
  type ModelReasoningProvider,
  type ModelReasoningRule,
  type ModelType,
} from "@agent/protocol";
import { MODEL_REASONING_INVENTORY } from "./model-reasoning-inventory.js";

export const REASONING_API_FORMATS: { value: ModelApiFormat; label: string }[] = [
  { value: "openai-chat-completions", label: "OpenAI Chat Completions" },
  { value: "openai-responses", label: "OpenAI Responses" },
  { value: "anthropic-messages", label: "Anthropic Messages" },
  { value: "google-gemini", label: "Google Gemini" },
];

export type ModelCatalogCategoryKey =
  | "chat:vision+tools"
  | "chat:tools"
  | "chat:vision"
  | "chat:text"
  | "image"
  | "stt"
  | "tts";

export type ModelCatalogCategory = {
  key: ModelCatalogCategoryKey;
  label: string;
  shortLabel: string;
  modelType: ModelType;
  capabilities: readonly ModelCapabilityTag[];
  tone: "chat" | "tools" | "vision" | "muted" | "image" | "stt" | "tts";
  keywords: readonly string[];
};

export const MODEL_CATALOG_CATEGORIES: readonly ModelCatalogCategory[] = [
  {
    key: "chat:vision+tools",
    label: "对话 · 识图+工具",
    shortLabel: "对话 · 识图+工具",
    modelType: "chat",
    capabilities: ["vision", "tools"],
    tone: "chat",
    keywords: ["对话", "识图", "工具", "vision", "tools"],
  },
  {
    key: "chat:tools",
    label: "对话 · 工具",
    shortLabel: "对话 · 工具",
    modelType: "chat",
    capabilities: ["tools"],
    tone: "tools",
    keywords: ["对话", "工具", "tools"],
  },
  {
    key: "chat:vision",
    label: "对话 · 识图",
    shortLabel: "对话 · 识图",
    modelType: "chat",
    capabilities: ["vision"],
    tone: "vision",
    keywords: ["对话", "识图", "vision"],
  },
  {
    key: "chat:text",
    label: "对话 · 纯文本",
    shortLabel: "对话 · 纯文本",
    modelType: "chat",
    capabilities: [],
    tone: "muted",
    keywords: ["对话", "纯文本", "纯对话"],
  },
  {
    key: "image",
    label: "生图",
    shortLabel: "生图",
    modelType: "image",
    capabilities: [],
    tone: "image",
    keywords: ["生图", "图像", "image"],
  },
  {
    key: "stt",
    label: "语音识别",
    shortLabel: "语音识别",
    modelType: "stt",
    capabilities: [],
    tone: "stt",
    keywords: ["语音识别", "转写", "stt", "asr"],
  },
  {
    key: "tts",
    label: "语音合成",
    shortLabel: "语音合成",
    modelType: "tts",
    capabilities: [],
    tone: "tts",
    keywords: ["语音合成", "播报", "tts"],
  },
];

export function catalogCategoryKey(
  modelType: ModelType,
  capabilities: readonly ModelCapabilityTag[],
): ModelCatalogCategoryKey {
  if (modelType === "image" || modelType === "stt" || modelType === "tts") {
    return modelType;
  }
  const hasVision = capabilities.includes("vision");
  const hasTools = capabilities.includes("tools");
  if (hasVision && hasTools) return "chat:vision+tools";
  if (hasTools) return "chat:tools";
  if (hasVision) return "chat:vision";
  return "chat:text";
}

export function getCatalogCategory(key: ModelCatalogCategoryKey): ModelCatalogCategory {
  return MODEL_CATALOG_CATEGORIES.find(item => item.key === key) ?? MODEL_CATALOG_CATEGORIES[0]!;
}

export type ReasoningCatalogDraft = ModelCatalog & {
  reasoningProviders: ModelReasoningProvider[];
  reasoningRules: ModelReasoningRule[];
};

/** Upgrade the earlier flat catalog in the editor without writing until Save. */
export function createReasoningCatalogDraft(catalog: ModelCatalog): ReasoningCatalogDraft {
  catalog = upgradeModelReasoningCatalog(catalog);
  const providers = structuredClone(catalog.reasoningProviders ?? DEFAULT_MODEL_REASONING_PROVIDERS);
  const rules = structuredClone(catalog.reasoningRules ?? DEFAULT_MODEL_REASONING_RULES).map(rule => {
    const builtin = DEFAULT_MODEL_REASONING_RULES.find(candidate => candidate.id === rule.id);
    const providerId = rule.providerId ?? builtin?.providerId ?? "custom";
    if (!providers.some(provider => provider.id === providerId)) {
      providers.push({ id: providerId, name: "自定义供应商", icon: "auto", apiFormats: REASONING_API_FORMATS.map(format => format.value) });
    }
    return { ...rule, providerId, modelKey: rule.modelKey ?? builtin?.modelKey ?? rule.id };
  });
  return { ...catalog, reasoningProviders: providers, reasoningRules: rules };
}

export type ReasoningCatalogModel = {
  key: string;
  providerId: string;
  name: string;
  matches: string[];
  matchMode: ModelReasoningMatchMode;
  modelType: ModelType;
  capabilities: ModelCapabilityTag[];
  categoryKey: ModelCatalogCategoryKey;
  rules: ModelReasoningRule[];
  knownModelIds: string[];
};

export function reasoningCatalogModels(rules: ModelReasoningRule[]): ReasoningCatalogModel[] {
  const models: ReasoningCatalogModel[] = [];
  for (const rule of rules) {
    if (rule.modelKey === undefined || rule.providerId === undefined) continue;
    const model = models.find(candidate => candidate.key === rule.modelKey && candidate.providerId === rule.providerId);
    if (model !== undefined) {
      model.rules.push(rule);
    } else {
      const classification = resolveCatalogRuleClassification(rule);
      models.push({
        key: rule.modelKey,
        providerId: rule.providerId,
        name: rule.name,
        matches: rule.matches,
        matchMode: rule.matchMode ?? "glob",
        modelType: classification.modelType,
        capabilities: classification.capabilities,
        categoryKey: catalogCategoryKey(classification.modelType, classification.capabilities),
        rules: [rule],
        knownModelIds: [],
      });
    }
  }
  for (const model of models) {
    model.knownModelIds = (MODEL_REASONING_INVENTORY[model.providerId]?.modelIds ?? []).filter(modelId => model.rules.some(rule =>
      rules.findLast(candidate => candidate.providerId === model.providerId && candidate.apiFormat === rule.apiFormat
        && candidate.matches.some(pattern => modelReasoningPatternMatches(pattern, modelId, candidate.matchMode)))?.modelKey === model.key));
  }
  const collator = new Intl.Collator("en", { numeric: true, sensitivity: "base" });
  const providerOrder = [...new Set(models.map(model => model.providerId))];
  return models.sort((a, b) => {
    if (a.providerId !== b.providerId) return providerOrder.indexOf(a.providerId) - providerOrder.indexOf(b.providerId);
    const aVersion = a.name.match(/\d+(?:\.\d+)*/u)?.[0].split(".").map(Number) ?? [];
    const bVersion = b.name.match(/\d+(?:\.\d+)*/u)?.[0].split(".").map(Number) ?? [];
    for (let index = 0; index < Math.max(aVersion.length, bVersion.length); index += 1) {
      const difference = (bVersion[index] ?? 0) - (aVersion[index] ?? 0);
      if (difference !== 0) return difference;
    }
    return collator.compare(a.name, b.name);
  });
}

export function groupModelsByCategory(
  models: readonly ReasoningCatalogModel[],
  extraCategoryKeys: readonly ModelCatalogCategoryKey[] = [],
): {
  category: ModelCatalogCategory;
  models: ReasoningCatalogModel[];
}[] {
  const extras = new Set(extraCategoryKeys);
  return MODEL_CATALOG_CATEGORIES
    .map(category => ({
      category,
      models: models.filter(model => model.categoryKey === category.key),
    }))
    .filter(group => group.models.length > 0 || extras.has(group.category.key));
}

export function reclassifyProviderCategory(
  catalog: ReasoningCatalogDraft,
  providerId: string,
  fromKey: ModelCatalogCategoryKey,
  nextType: ModelType,
  nextCapabilities?: readonly ModelCapabilityTag[],
): ReasoningCatalogDraft {
  const targetCapabilities = nextType === "chat" ? [...new Set(nextCapabilities ?? [])] : undefined;
  return {
    ...catalog,
    reasoningRules: catalog.reasoningRules.map(item => {
      if (item.providerId !== providerId) return item;
      const current = resolveCatalogRuleClassification(item);
      if (catalogCategoryKey(current.modelType, current.capabilities) !== fromKey) return item;
      const { capabilities: _prev, ...rest } = item;
      void _prev;
      return {
        ...rest,
        modelType: nextType,
        ...(targetCapabilities === undefined ? {} : { capabilities: targetCapabilities }),
      };
    }),
  };
}

export function deleteProviderCategory(
  catalog: ReasoningCatalogDraft,
  providerId: string,
  categoryKey: ModelCatalogCategoryKey,
): ReasoningCatalogDraft {
  return {
    ...catalog,
    reasoningRules: catalog.reasoningRules.filter(item => {
      if (item.providerId !== providerId) return true;
      const current = resolveCatalogRuleClassification(item);
      return catalogCategoryKey(current.modelType, current.capabilities) !== categoryKey;
    }),
  };
}

export function reasoningCatalogModelMatchesSearch(model: ReasoningCatalogModel, providerName: string, query: string): boolean {
  const normalize = (value: string): string => value.toLocaleLowerCase().replace(/[^\p{L}\p{N}*]+/gu, "");
  const search = normalize(query);
  const category = getCatalogCategory(model.categoryKey);
  return [
    providerName,
    model.name,
    category.label,
    ...category.keywords,
    ...model.matches,
    ...model.knownModelIds,
  ].some(value => normalize(value).includes(search));
}

export function patchCatalogModel(
  catalog: ReasoningCatalogDraft,
  model: Pick<ReasoningCatalogModel, "providerId" | "key">,
  patch: Pick<Partial<ModelReasoningRule>, "name" | "matches" | "matchMode">,
): ReasoningCatalogDraft {
  return {
    ...catalog,
    reasoningRules: catalog.reasoningRules.map(item =>
      item.providerId === model.providerId && item.modelKey === model.key ? { ...item, ...patch } : item),
  };
}

export function reclassifyCatalogModel(
  catalog: ReasoningCatalogDraft,
  model: Pick<ReasoningCatalogModel, "providerId" | "key">,
  nextType: ModelType,
  nextCapabilities?: readonly ModelCapabilityTag[],
): ReasoningCatalogDraft {
  const targetCapabilities = nextType === "chat" ? [...new Set(nextCapabilities ?? [])] : undefined;
  return {
    ...catalog,
    reasoningRules: catalog.reasoningRules.map(item => {
      if (item.providerId !== model.providerId || item.modelKey !== model.key) return item;
      const { capabilities: _prev, ...rest } = item;
      void _prev;
      return {
        ...rest,
        modelType: nextType,
        ...(targetCapabilities === undefined ? {} : { capabilities: targetCapabilities }),
      };
    }),
  };
}

export function upsertCatalogProtocolRule(
  catalog: ReasoningCatalogDraft,
  selected: ReasoningCatalogModel,
  activeFormat: ModelApiFormat,
  existingRule: ModelReasoningRule | undefined,
  patch: Partial<ModelReasoningRule>,
): ReasoningCatalogDraft {
  if (existingRule !== undefined) {
    return {
      ...catalog,
      reasoningRules: catalog.reasoningRules.map(item => item.id === existingRule.id ? { ...item, ...patch } : item),
    };
  }
  return {
    ...catalog,
    reasoningRules: [
      ...catalog.reasoningRules,
      {
        id: crypto.randomUUID(),
        providerId: selected.providerId,
        modelKey: selected.key,
        name: selected.name,
        matches: [...selected.matches],
        matchMode: selected.matchMode,
        modelType: selected.modelType,
        ...(selected.modelType === "chat" ? { capabilities: [...selected.capabilities] } : {}),
        apiFormat: activeFormat,
        options: [],
        ...patch,
      },
    ],
  };
}

export function createCatalogModelEntry(
  catalog: ReasoningCatalogDraft,
  target: ModelReasoningProvider,
  presetCategory?: ModelCatalogCategory,
): { draft: ReasoningCatalogDraft; key: string; format: ModelApiFormat; categoryNodeId: string } {
  const key = crypto.randomUUID();
  const format = target.apiFormats[0]!;
  const modelType = presetCategory?.modelType ?? "chat";
  const capabilities = modelType === "chat" ? [...(presetCategory?.capabilities ?? ["vision", "tools"])] : undefined;
  return {
    draft: {
      ...catalog,
      reasoningRules: [
        ...catalog.reasoningRules,
        {
          id: crypto.randomUUID(),
          providerId: target.id,
          modelKey: key,
          name: "新模型",
          matches: ["model-id"],
          matchMode: "exact",
          modelType,
          ...(capabilities === undefined ? {} : { capabilities }),
          apiFormat: format,
          options: [],
        },
      ],
    },
    key,
    format,
    categoryNodeId: `${target.id}:${catalogCategoryKey(modelType, capabilities ?? [])}`,
  };
}

export function appendMissingBuiltinCatalogEntries(catalog: ReasoningCatalogDraft): ReasoningCatalogDraft {
  const providers = catalog.reasoningProviders;
  const rules = catalog.reasoningRules;
  const nextProviders = [
    ...providers,
    ...structuredClone(DEFAULT_MODEL_REASONING_PROVIDERS.filter(item => !providers.some(current => current.id === item.id))),
  ];
  const nextRules = structuredClone(DEFAULT_MODEL_REASONING_RULES.filter(item => !rules.some(current => current.id === item.id
    || (current.providerId === item.providerId && current.modelKey === item.modelKey && current.apiFormat === item.apiFormat))));
  // New defaults precede user rules so existing overrides retain precedence.
  return { ...catalog, reasoningProviders: nextProviders, reasoningRules: [...nextRules, ...rules] };
}
