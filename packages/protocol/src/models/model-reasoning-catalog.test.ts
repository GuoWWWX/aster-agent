import { describe, expect, it } from "vitest";
import { isReasoningOptionSupportedByApiFormat } from "../conversation/index.js";
import { CURRENT_MODEL_CATALOG_REVISION, DEFAULT_MODEL_CATALOG, modelCatalogSchema, resolveModelCatalogClassification, resolveModelReasoningOptions, upgradeModelReasoningCatalog } from "./model-catalog.js";
import { DEFAULT_MODEL_REASONING_PROVIDERS, DEFAULT_MODEL_REASONING_RULES, LEGACY_EXACT_MODEL_REASONING_RULES, modelReasoningRuleSchema } from "./model-reasoning-catalog.js";
import { modelReasoningPatternMatches } from "./model-reasoning-matcher.js";

describe("model-specific reasoning capabilities", () => {
  it.each(["openai-chat-completions", "openai-responses"] as const)("includes Ultra in GPT-6.1 Sol recommended defaults for %s", (apiFormat) => {
    expect(resolveModelReasoningOptions(DEFAULT_MODEL_CATALOG, apiFormat, "gpt-6.1-sol").at(-1))
      .toMatchObject({ kind: "custom_effort", value: "ultra", enabled: true });
  });

  it("adds Ultra to unchanged saved GPT defaults while retaining user edits", () => {
    const original = DEFAULT_MODEL_REASONING_RULES.find(rule => rule.id === "gpt6-openai-responses")!;
    const previous = { ...original,
      options: original.options.filter(option => option.value !== "ultra"),
      note: "直接 API 不支持 none/minimal；GPT-6.1 Sol 工具调用使用 Responses。Codex 的 Ultra 为子代理并行运行模式，不是 API effort 值。",
    };
    const untouched = { ...DEFAULT_MODEL_CATALOG, reasoningRules: [previous] };
    const upgraded = upgradeModelReasoningCatalog(untouched);
    expect(resolveModelReasoningOptions(upgraded, "openai-responses", "gpt-6.1-sol").at(-1)?.value).toBe("ultra");
    expect(upgradeModelReasoningCatalog(upgraded)).toBe(upgraded);
    const edited = { ...untouched, reasoningRules: [{ ...previous, options: [] }] };
    expect(upgradeModelReasoningCatalog(edited)).toBe(edited);
  });

  it.each([
    ["openai-chat-completions", "openai/gpt-6.1-sol", ["low", "medium", "high", "xhigh", "max", "ultra"]],
    ["openai-responses", "gpt-6.2-astra", ["low", "medium", "high", "xhigh", "max", "ultra"]],
    ["openai-responses", "gpt-6.2-sol", ["low", "medium", "high", "xhigh", "max", "ultra"]],
    ["openai-responses", "gpt-6.1-terra", ["none", "low", "medium", "high", "xhigh", "max"]],
    ["openai-responses", "gpt-6-sol", ["none", "low", "medium", "high", "xhigh", "max"]],
    ["openai-responses", "gpt-6-astra", ["low", "medium", "high", "xhigh", "max", "ultra"]],
    ["openai-responses", "gpt-5.6-sol", ["none", "low", "medium", "high", "xhigh", "max"]],
    ["openai-responses", "gpt-5.6-terra", ["none", "low", "medium", "high", "xhigh", "max"]],
    ["openai-chat-completions", "gpt-5.6-luna", ["none", "low", "medium", "high", "xhigh", "max"]],
    ["openai-chat-completions", "gpt-6-luna", ["none", "low", "medium", "high", "xhigh", "max"]],
    ["openai-responses", "gpt-5", ["minimal", "low", "medium", "high"]],
    ["anthropic-messages", "claude-opus-4-6", ["low", "medium", "high", "max"]],
    ["anthropic-messages", "claude-sonnet-5", ["low", "medium", "high", "xhigh", "max"]],
    ["anthropic-messages", "claude-opus-5-5", ["low", "medium", "high", "xhigh", "max"]],
    ["anthropic-messages", "claude-sonnet-5-5", ["low", "medium", "high", "xhigh", "max"]],
    ["anthropic-messages", "claude-haiku-5-5", ["low", "medium", "high", "xhigh", "max"]],
    ["anthropic-messages", "claude-fable-5-1", ["low", "medium", "high", "xhigh", "max"]],
    ["anthropic-messages", "claude-fable-5-2", ["low", "medium", "high", "xhigh", "max"]],
    ["anthropic-messages", "claude-mythos-5-2", ["low", "medium", "high", "xhigh", "max"]],
    ["anthropic-messages", "claude-sonnet-4-5", [1024, 2048, 4096, 8191]],
    ["google-gemini", "models/gemini-3.1-pro-preview", ["low", "medium", "high"]],
    ["google-gemini", "gemini-3-flash-preview", ["minimal", "low", "medium", "high"]],
    ["google-gemini", "gemini-4-argon", ["low", "medium", "high"]],
    ["google-gemini", "gemini-4-carbon", ["low", "medium", "high"]],
    ["google-gemini", "gemini-4-neon", ["low", "medium", "high", "xhigh"]],
    ["google-gemini", "gemini-4-hydrogen", ["low", "medium", "high", "xhigh"]],
    ["google-gemini", "gemini-2.5-pro", [-1, 128, 1024, 4096, 8192, 32768]],
    ["openai-chat-completions", "deepseek-v4-pro", ["none", "low", "high", "max"]],
    ["anthropic-messages", "deepseek-v4-pro", ["low", "high", "max"]],
    ["openai-responses", "deepseek-v4-pro", ["none", "low", "high", "max"]],
    ["openai-chat-completions", "kimi-k3", ["low", "high", "max"]],
    ["openai-chat-completions", "kimi-k31", ["low", "high", "max"]],
    ["openai-chat-completions", "kimi-k3.1-pro", ["low", "high", "max"]],
    ["openai-chat-completions", "glm-5.2", ["low", "high", "max"]],
    ["openai-chat-completions", "glm-5.4", ["low", "high", "max"]],
    ["openai-chat-completions", "qwen4-max", ["none", "low", "high", "xhigh"]],
    ["openai-chat-completions", "qwen-plus", []],
    ["anthropic-messages", "MiniMax-M4", ["low", "medium", "high", "xhigh", "max"]],
    ["openai-chat-completions", "mistral-large-4", ["none", "high"]],
    ["openai-responses", "muse-wonder-1.0", ["minimal", "low", "medium", "high", "xhigh", "max"]],
    ["openai-responses", "muse-spark-1.3-contributor", ["minimal", "low", "medium", "high", "xhigh"]],
    ["anthropic-messages", "step-5-preview", ["low", "medium", "high"]],
    ["openai-chat-completions", "step-3.5-flash-2603", ["low", "high"]],
    ["openai-chat-completions", "mimo-v2.6-pro", []],
    ["anthropic-messages", "LongCat-2.5-Preview", []],
    ["google-gemini", "gpt-6-sol", []],
    ["google-gemini", "gpt-5.6", []],
    ["openai-chat-completions", "unknown-model", []],
  ] as const)("resolves %s / %s", (apiFormat, modelId, expected) => {
    expect(resolveModelReasoningOptions(DEFAULT_MODEL_CATALOG, apiFormat, modelId).map(option => option.value)).toEqual(expected);
  });

  it("lets a later explicit empty override suppress built-in options", () => {
    const catalog = { ...DEFAULT_MODEL_CATALOG, reasoningRules: [...DEFAULT_MODEL_REASONING_RULES,
      { id: "my-rule", name: "Gateway", matches: ["gpt-5.6-*"], apiFormat: "openai-chat-completions" as const, options: [] }] };
    expect(resolveModelReasoningOptions(catalog, "openai-chat-completions", "gpt-5.6-luna")).toEqual([]);
    expect(resolveModelReasoningOptions(catalog, "openai-responses", "gpt-5.6-luna")).toHaveLength(6);
  });

  it("rejects incompatible, duplicate, and unsafe rule inputs", () => {
    const rule = DEFAULT_MODEL_REASONING_RULES[0]!;
    expect(modelReasoningRuleSchema.safeParse({ ...rule, options: [{ kind: "token_budget", value: 1024 }] }).success).toBe(false);
    expect(modelReasoningRuleSchema.safeParse({ ...rule, options: [rule.options[0], rule.options[0]] }).success).toBe(false);
    expect(modelReasoningRuleSchema.safeParse({ ...rule, sourceUrl: "javascript:alert(1)" }).success).toBe(false);
  });

  it("validates provider references, unique model protocols, and uploaded logo URLs", () => {
    expect(modelCatalogSchema.safeParse(DEFAULT_MODEL_CATALOG).success).toBe(true);
    const rule = DEFAULT_MODEL_REASONING_RULES[0]!;
    const provider = DEFAULT_MODEL_CATALOG.reasoningProviders![0]!;
    expect(modelCatalogSchema.safeParse({ ...DEFAULT_MODEL_CATALOG, reasoningRules: [{ ...rule, providerId: "missing" }] }).success).toBe(false);
    expect(modelCatalogSchema.safeParse({ ...DEFAULT_MODEL_CATALOG, reasoningRules: [rule, { ...rule, id: "duplicate-protocol" }] }).success).toBe(false);
    expect(modelCatalogSchema.safeParse({ ...DEFAULT_MODEL_CATALOG, reasoningProviders: [provider, provider] }).success).toBe(false);
    expect(modelCatalogSchema.safeParse({ ...DEFAULT_MODEL_CATALOG, reasoningProviders: [{ ...provider, apiFormats: [] }] }).success).toBe(false);
    expect(modelCatalogSchema.safeParse({ ...DEFAULT_MODEL_CATALOG, reasoningProviders: [{ ...provider, imageDataUrl: "https://example.test/logo.png" }], reasoningRules: [] }).success).toBe(false);
    expect(modelCatalogSchema.safeParse({ ...DEFAULT_MODEL_CATALOG, reasoningProviders: [{ ...provider, imageDataUrl: "data:image/svg+xml;base64,PHN2Zz4=" }], reasoningRules: [] }).success).toBe(false);
    expect(modelCatalogSchema.safeParse({ ...DEFAULT_MODEL_CATALOG, reasoningProviders: [{ ...provider, imageDataUrl: "data:image/png;base64,aGVsbG8=" }], reasoningRules: [] }).success).toBe(true);
  });

  it("retains but stops resolving a provider's unchecked protocol until it is enabled again", () => {
    const catalog = structuredClone(DEFAULT_MODEL_CATALOG);
    const provider = catalog.reasoningProviders!.find(item => item.id === "openai")!;
    provider.apiFormats = ["openai-chat-completions"];
    expect(modelCatalogSchema.safeParse(catalog).success).toBe(true);
    expect(resolveModelReasoningOptions(catalog, "openai-responses", "gpt-6.1-sol")).toEqual([]);
    expect(resolveModelReasoningOptions(catalog, "openai-chat-completions", "gpt-6.1-sol")).toHaveLength(6);
    provider.apiFormats.push("openai-responses");
    expect(resolveModelReasoningOptions(catalog, "openai-responses", "gpt-6.1-sol")).toHaveLength(6);
  });

  it("groups equivalent options while covering every previously listed model and alias", () => {
    for (const provider of DEFAULT_MODEL_CATALOG.reasoningProviders!) {
      const rules = DEFAULT_MODEL_REASONING_RULES.filter(rule => rule.providerId === provider.id);
      expect(rules.length, provider.id).toBeGreaterThan(0);
    }
    const legacyProviders = new Set(LEGACY_EXACT_MODEL_REASONING_RULES.map(rule => rule.providerId));
    expect(DEFAULT_MODEL_REASONING_RULES.filter(rule => legacyProviders.has(rule.providerId) && (rule.modelType ?? "chat") === "chat").length).toBeLessThan(LEGACY_EXACT_MODEL_REASONING_RULES.length / 2);
    expect(DEFAULT_MODEL_REASONING_RULES.every(rule => rule.matchMode === "glob" || rule.matchMode === "exact")).toBe(true);
    for (const rule of LEGACY_EXACT_MODEL_REASONING_RULES) {
      for (const modelId of rule.matches) {
        const matching = DEFAULT_MODEL_REASONING_RULES.filter(candidate => candidate.apiFormat === rule.apiFormat
          && candidate.matches.some(pattern => modelReasoningPatternMatches(pattern, modelId, candidate.matchMode)));
        expect(matching.length, `${modelId} / ${rule.apiFormat}`).toBeGreaterThan(0);
        const expected = modelId === "gpt-6.1-sol" || modelId === "gpt-6-astra"
          ? [...rule.options, { kind: "custom_effort", value: "ultra", displayName: "超高", enabled: true }]
          : modelId === "gpt-6-sol"
          ? LEGACY_EXACT_MODEL_REASONING_RULES.find(candidate => candidate.modelKey === "gpt-6-luna" && candidate.apiFormat === rule.apiFormat)!.options
          : rule.options;
        expect(resolveModelReasoningOptions(DEFAULT_MODEL_CATALOG, rule.apiFormat, modelId), modelId).toEqual(expected);
      }
    }
    expect(resolveModelReasoningOptions(DEFAULT_MODEL_CATALOG, "openai-chat-completions", "gpt-6-unknown")).toEqual([]);
  });

  it("adds providers referenced by migrated defaults while preserving the original nine provider edits", () => {
    const legacyProviders = new Set(LEGACY_EXACT_MODEL_REASONING_RULES.map(rule => rule.providerId));
    const providers = structuredClone(DEFAULT_MODEL_CATALOG.reasoningProviders!.filter(provider => legacyProviders.has(provider.id)));
    providers[0]!.name = "My OpenAI";
    const upgraded = upgradeModelReasoningCatalog({ ...DEFAULT_MODEL_CATALOG, reasoningProviders: providers, reasoningRules: structuredClone(LEGACY_EXACT_MODEL_REASONING_RULES) });
    expect(modelCatalogSchema.safeParse(upgraded).success).toBe(true);
    expect(upgraded.reasoningProviders?.slice(0, providers.length)).toEqual(providers);
    expect(upgraded.reasoningProviders?.some(provider => provider.id === "meta")).toBe(true);
  });

  it("uses simple family wildcards with later exceptions for different capabilities", () => {
    const match = (id: string) => [...DEFAULT_MODEL_REASONING_RULES].reverse().find(rule => rule.matches.some(pattern => modelReasoningPatternMatches(pattern, id, rule.matchMode)))?.modelKey;
    expect(match("gpt-5.6-sol")).not.toBe(match("gpt-5.6-luna"));
    expect(match("gpt-6-luna")).toBe(match("gpt-5.6-luna"));
    expect(match("gpt-6-sol")).toBe(match("gpt-5.6-sol"));
    expect(match("gpt-6.1-sol")).not.toBe(match("gpt-6-sol"));
    expect(match("gpt-6-astra")).not.toBe(match("gpt-6-luna"));
    expect(match("gpt-5.5")).not.toBe(match("gpt-5.5-pro"));
    expect(match("claude-opus-5-5")).toBe(match("claude-sonnet-5-5"));
    expect(match("claude-opus-4-6")).not.toBe(match("claude-opus-5-5"));
    expect(match("gemini-3.1-flash-lite-image")).not.toBe(match("gemini-3.1-flash-lite"));
    expect(match("gpt-6.2-sol")).toBe(match("gpt-6.1-sol"));
    expect(match("gpt-6.3-sol")).toBe(match("gpt-6-sol"));
    expect(match("gateway/gpt-6.2-astra")).toBe(match("gpt-6-astra"));
    expect(match("gpt-5.6-sol-2026-10-15")).toBe(match("gpt-6-sol"));
    for (const id of ["gpt-5.6-pro", "claude-haiku-5", "gemini-3.8-pro", "gemini-2.5-flash-image"]) expect(match(id), id).toBeUndefined();
    expect(resolveModelReasoningOptions(DEFAULT_MODEL_CATALOG, "openai-chat-completions", "gpt-5.5-pro")).toEqual([]);
    expect(resolveModelReasoningOptions(DEFAULT_MODEL_CATALOG, "openai-responses", "gpt-6-sol")).toHaveLength(6);
    expect(resolveModelReasoningOptions(DEFAULT_MODEL_CATALOG, "openai-responses", "gpt-5.6-sol-2026-10-15")).toHaveLength(6);
    expect(resolveModelReasoningOptions(DEFAULT_MODEL_CATALOG, "google-gemini", "gemini-3.1-flash-lite-image").map(option => option.value)).toEqual(["minimal", "high"]);
  });

  it("upgrades a complete exact catalog and retains edited exact overrides and custom suffixes", () => {
    const legacy = structuredClone(LEGACY_EXACT_MODEL_REASONING_RULES);
    legacy[0]!.options = [];
    const custom = { ...legacy[0]!, id: DEFAULT_MODEL_REASONING_RULES[0]!.id, modelKey: "custom", matches: ["my-model"] };
    const customGroup = { ...DEFAULT_MODEL_REASONING_RULES[1]!, id: "custom-group", matches: ["my-other-model"] };
    const catalog = { ...DEFAULT_MODEL_CATALOG, reasoningRules: [...legacy, customGroup, custom] };
    expect(modelCatalogSchema.safeParse(catalog).success).toBe(true);
    const upgraded = upgradeModelReasoningCatalog(catalog);
    expect(modelCatalogSchema.safeParse(upgraded).success).toBe(true);
    expect(upgraded.reasoningRules?.at(-1)).toEqual(custom);
    expect(upgraded.reasoningRules?.at(-2)).toEqual(customGroup);
    expect(upgraded.reasoningRules?.find(rule => rule.id === legacy[0]!.id)).toEqual(legacy[0]);
    expect(resolveModelReasoningOptions(upgraded, "openai-chat-completions", "gpt-6.1-sol")).toEqual([]);
    expect(resolveModelReasoningOptions(upgraded, "openai-responses", "gpt-6.1-sol")).toHaveLength(6);
    expect(upgradeModelReasoningCatalog(upgraded)).toBe(upgraded);
    for (const rules of [[], legacy.slice(1), [...legacy].reverse(), legacy.map((rule, index) => index === 0 ? { ...rule, matches: ["custom-*"] } : rule)]) {
      const partial = { ...catalog, reasoningRules: rules };
      expect(upgradeModelReasoningCatalog(partial)).toBe(partial);
    }
  });

  it("distinguishes exact, wildcard and regex matching and rejects invalid regex at save time", () => {
    expect(modelReasoningPatternMatches("claude-opus-5-5", "anthropic/CLAUDE-OPUS-5-5", "exact")).toBe(true);
    expect(modelReasoningPatternMatches("claude-*", "claude-opus-5-5", "exact")).toBe(false);
    expect(modelReasoningPatternMatches("claude-*", "claude-opus-5-5", "glob")).toBe(true);
    expect(modelReasoningPatternMatches("^claude-(opus|sonnet)-5(-5)?$", "anthropic/claude-sonnet-5-5", "regex")).toBe(true);
    expect(modelReasoningPatternMatches("^claude-(opus|sonnet)-5(-5)?$", "claude-haiku-5-5", "regex")).toBe(false);
    expect(modelReasoningPatternMatches("[", "anything", "regex")).toBe(false);
    const rule = DEFAULT_MODEL_REASONING_RULES[0]!;
    expect(modelReasoningRuleSchema.safeParse({ ...rule, matchMode: "regex", matches: ["["] }).success).toBe(false);
    expect(modelReasoningRuleSchema.safeParse({ ...rule, matchMode: "regex", matches: ["(a+)+$"] }).success).toBe(true);
    expect(modelReasoningPatternMatches("(a+)+$", `${"a".repeat(10000)}!`, "regex")).toBe(false);
    const catalog = { ...DEFAULT_MODEL_CATALOG, reasoningRules: [{ ...rule, matchMode: "regex" as const, matches: ["^my-model-[0-9]{1,3}$"] }] };
    expect(resolveModelReasoningOptions(catalog, rule.apiFormat, "my-model-12")).toEqual(rule.options);
  });

  it("supports Gemini xhigh effort and resolves built-in and custom catalog classification rules", () => {
    expect(isReasoningOptionSupportedByApiFormat("google-gemini", { kind: "effort", value: "xhigh" })).toBe(true);

    expect(resolveModelCatalogClassification(DEFAULT_MODEL_CATALOG, "gpt-6.2-astra")).toEqual({
      modelType: "chat",
      capabilities: ["vision", "tools"],
      matchedRule: true,
    });
    expect(resolveModelCatalogClassification(DEFAULT_MODEL_CATALOG, "deepseek-chat")).toEqual({
      modelType: "chat",
      capabilities: ["tools"],
      matchedRule: true,
    });
    expect(resolveModelCatalogClassification(DEFAULT_MODEL_CATALOG, "qwen3-coder-plus")).toEqual({
      modelType: "chat",
      capabilities: ["tools"],
      matchedRule: true,
    });
    for (const imageModel of [
      "gpt-image-2.6-sunburst",
      "gemini-nano-banana-2.1",
      "gemini-3.1-flash-image",
      "gemini-3.1-flash-lite-image",
      "gemini-3-pro-image",
      "imagen-4.0-generate-001",
      "grok-imagine-image-2.0",
      "qwen-image-plus",
      "wan2.7-image-pro",
      "glm-image",
      "cogview-4",
      "MiniMax-H3-Image",
    ]) {
      expect(resolveModelCatalogClassification(DEFAULT_MODEL_CATALOG, imageModel), imageModel).toEqual({
        modelType: "image",
        capabilities: [],
        matchedRule: true,
      });
    }
    for (const sttModel of [
      "whisper-1",
      "gpt-transcribe",
      "gpt-live-transcribe",
      "voxtral-mini-transcribe-realtime-2602",
      "mimo-v2.5-asr",
    ]) {
      expect(resolveModelCatalogClassification(DEFAULT_MODEL_CATALOG, sttModel), sttModel).toEqual({
        modelType: "stt",
        capabilities: [],
        matchedRule: true,
      });
    }
    for (const ttsModel of [
      "tts-1",
      "gemini-3.8-flash-tts",
      "speech-2.8-hd",
      "voxtral-mini-tts-2603",
      "stepaudio-2.5-tts",
    ]) {
      expect(resolveModelCatalogClassification(DEFAULT_MODEL_CATALOG, ttsModel), ttsModel).toEqual({
        modelType: "tts",
        capabilities: [],
        matchedRule: true,
      });
    }
    expect(resolveModelCatalogClassification(DEFAULT_MODEL_CATALOG, "LongCat-2.5")).toEqual({
      modelType: "chat",
      capabilities: ["vision", "tools"],
      matchedRule: true,
    });

    const baseRule = DEFAULT_MODEL_REASONING_RULES[0]!;
    const overridden = {
      ...DEFAULT_MODEL_CATALOG,
      reasoningRules: [
        ...DEFAULT_MODEL_REASONING_RULES,
        {
          ...baseRule,
          id: "override-my-chat",
          modelKey: "override-my-chat",
          matches: ["gpt-6.2-astra"],
          modelType: "stt" as const,
        },
      ],
    };
    expect(resolveModelCatalogClassification(overridden, "gpt-6.2-astra")).toEqual({
      modelType: "stt",
      capabilities: [],
      matchedRule: true,
    });
  });

  it("assigns dedicated non-auto icons to all built-in providers and upgrades legacy auto icons", () => {
    expect(DEFAULT_MODEL_REASONING_PROVIDERS.every(provider => provider.icon !== "auto")).toBe(true);

    const png = "data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVQIHWP4z8DwHwAFgAI/ScLbtAAAAABJRU5ErkJggg==";
    const savedProviders = DEFAULT_MODEL_REASONING_PROVIDERS.map(provider => {
      if (provider.id === "stepfun" || provider.id === "xiaomi" || provider.id === "longcat") {
        return { ...provider, icon: "auto" as const };
      }
      if (provider.id === "cohere") {
        return { ...provider, icon: "auto" as const, imageDataUrl: png };
      }
      if (provider.id === "moonshot") {
        return { ...provider, icon: "openai" as const };
      }
      return provider;
    });
    const catalog = { ...DEFAULT_MODEL_CATALOG, reasoningProviders: savedProviders };
    const upgraded = upgradeModelReasoningCatalog(catalog);

    expect(upgraded.reasoningProviders?.find(provider => provider.id === "stepfun")?.icon).toBe("stepfun");
    expect(upgraded.reasoningProviders?.find(provider => provider.id === "xiaomi")?.icon).toBe("xiaomi");
    expect(upgraded.reasoningProviders?.find(provider => provider.id === "longcat")?.icon).toBe("longcat");
    expect(upgraded.reasoningProviders?.find(provider => provider.id === "cohere")).toMatchObject({ icon: "auto", imageDataUrl: png });
    expect(upgraded.reasoningProviders?.find(provider => provider.id === "moonshot")?.icon).toBe("openai");
    expect(upgradeModelReasoningCatalog(upgraded)).toBe(upgraded);
  });

  it("upgrades Revision 1 saved built-in catalogs once while keeping user edits, custom rules, and deleted providers", () => {
    const baseGpt6 = DEFAULT_MODEL_REASONING_RULES.find(rule => rule.id === "gpt6-openai-responses")!;
    const baseGpt5 = DEFAULT_MODEL_REASONING_RULES.find(rule => rule.id === "gpt5-openai-chat-completions")!;
    const legacyUntouchedGpt6 = {
      id: baseGpt6.id,
      modelKey: baseGpt6.modelKey,
      providerId: "openai",
      name: "GPT-6.1 Sol / GPT Astra",
      matchMode: "glob" as const,
      matches: ["gpt-*-*astra", "gpt-*-*astra-*", "gpt-6.1-sol*"],
      apiFormat: "openai-responses" as const,
      options: baseGpt6.options,
    };
    const userEditedGpt5 = {
      id: baseGpt5.id,
      modelKey: baseGpt5.modelKey,
      providerId: "openai",
      name: "My Edited GPT-5",
      matchMode: "glob" as const,
      matches: ["gpt-5"],
      apiFormat: "openai-chat-completions" as const,
      options: [],
    };
    const customRule = {
      id: "user-custom-rule",
      modelKey: "user-custom-rule",
      providerId: "openai",
      name: "My Custom Model",
      matchMode: "exact" as const,
      matches: ["custom-model-v1"],
      apiFormat: "openai-chat-completions" as const,
      options: [],
    };
    const revision1Providers = structuredClone(DEFAULT_MODEL_REASONING_PROVIDERS.filter(provider => provider.id !== "cohere"));
    const revision1Catalog = {
      defaultContextWindow: DEFAULT_MODEL_CATALOG.defaultContextWindow,
      models: DEFAULT_MODEL_CATALOG.models.filter(rule => rule.id !== "openai-gpt-6"),
      reasoningProviders: revision1Providers,
      reasoningRules: [legacyUntouchedGpt6, userEditedGpt5, customRule],
      version: 1 as const,
    };

    const upgraded = upgradeModelReasoningCatalog(revision1Catalog);
    expect(upgraded.reasoningCatalogRevision).toBe(CURRENT_MODEL_CATALOG_REVISION);
    expect(upgraded.models.some(rule => rule.id === "openai-gpt-6")).toBe(true);
    const upgradedGpt6 = upgraded.reasoningRules?.find(rule => rule.id === "gpt6-openai-responses");
    expect(upgradedGpt6?.name).toBe(baseGpt6.name);
    expect(upgradedGpt6?.matches).toContain("gpt-6.2-sol*");
    expect(upgradedGpt6?.modelType).toBe("chat");
    expect(upgraded.reasoningRules?.some(rule => rule.id === "openai-image-openai-chat-completions")).toBe(true);
    expect(upgraded.reasoningRules?.some(rule => rule.providerId === "cohere")).toBe(false);
    expect(upgraded.reasoningRules?.find(rule => rule.id === baseGpt5.id)).toEqual(userEditedGpt5);
    expect(upgraded.reasoningRules?.at(-1)).toEqual(customRule);
    expect(upgradeModelReasoningCatalog(upgraded)).toBe(upgraded);
  });
});
