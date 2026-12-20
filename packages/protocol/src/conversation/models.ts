import { z } from "zod";
import { contextCompressionThresholdSchema } from "./context-compression.js";
import { modelCapabilitiesSchema, modelTypeSchema } from "../models/model-purpose.js";
import {
  conversationModelSelectionSchema,
  isoTimestampSchema,
  modelReasoningOptionSchema,
  providerIdSchema,
  type ModelReasoningOption,
} from "./core.js";

export const providerNameSchema = z.string().trim().min(1).max(100);
export const modelProviderIconSchema = z.enum([
  "aihubmix",
  "anthropic",
  "baidu",
  "cloudflare",
  "cohere",
  "deepseek",
  "google",
  "huggingface",
  "longcat",
  "meta",
  "minimax",
  "mistral",
  "modelscope",
  "moonshot",
  "new-api",
  "nvidia",
  "one-api",
  "ollama",
  "openai",
  "openrouter",
  "qwen",
  "replicate",
  "siliconflow",
  "stepfun",
  "xai",
  "xiaomi",
  "zhipu",
  "auto"
]);
export const modelApiFormatSchema = z.enum([
  "openai-chat-completions",
  "openai-responses",
  "anthropic-messages",
  "google-gemini"
]);

export type ModelApiFormat = z.infer<typeof modelApiFormatSchema>;

const GEMINI_THINKING_LEVELS = new Set(["minimal", "low", "medium", "high", "xhigh"]);

export function isGptReasoningSummaryModel(modelId: string): boolean {
  const normalizedModelId = modelId.trim().toLocaleLowerCase().split("/").at(-1) ?? "";
  return /^gpt-\d+(?:[.-]|$)/u.test(normalizedModelId);
}

export function isGeminiThinkingLevelModel(modelId: string): boolean {
  const normalizedModelId = modelId.trim().toLocaleLowerCase().replace(/^models\//, "");
  return /^gemini-[34](?:[.-]|$)/u.test(normalizedModelId);
}

export function isReasoningOptionSupportedByApiFormat(
  apiFormat: ModelApiFormat,
  option: ModelReasoningOption,
  _modelId = ""
): boolean {
  // This boundary validates transport shape. Model-specific supported levels
  // belong to the editable reasoning catalog, not protocol-wide allowlists.
  void _modelId; // Retain the existing call signature for saved-profile callers.
  if (apiFormat === "openai-chat-completions" || apiFormat === "openai-responses") {
    return option.kind === "custom_effort" || option.kind === "effort";
  }
  if (apiFormat === "anthropic-messages") {
    return option.kind === "effort" || option.kind === "custom_effort"
      || (option.kind === "token_budget" && option.value >= 1_024 && option.value < 8_192);
  }
  return (option.kind === "effort" && GEMINI_THINKING_LEVELS.has(option.value))
    || (option.kind === "token_budget" && option.value >= -1);
}

export function isReasoningOptionEnabled(option: ModelReasoningOption): boolean {
  return option.enabled !== false;
}

export function modelReasoningOptionKey(option: ModelReasoningOption): string {
  if (option.kind === "token_budget") return `token_budget:${option.value}`;
  if (option.kind === "custom_effort") return `custom_effort:${option.value}`;
  return `effort:${option.value}`;
}

export const modelConnectionStatusSchema = z.enum(["unknown", "healthy", "error"]);

export const modelProfileSchema = z
  .object({
    capabilities: modelCapabilitiesSchema.optional(),
    modelType: modelTypeSchema.optional(),
    connectionStatus: modelConnectionStatusSchema.default("unknown"),
    connectionStatusUpdatedAt: isoTimestampSchema.nullable().default(null),
    contextCompression: contextCompressionThresholdSchema.optional(),
    contextWindow: z.number().int().min(0).max(10_000_000),
    displayName: z.string().trim().min(1).max(200),
    modelId: z.string().trim().min(1).max(200),
    lastSuccessfulAt: isoTimestampSchema.nullable().default(null),
    providerApiFormat: modelApiFormatSchema,
    providerAuthentication: z.literal("chatgpt").optional(),
    providerBaseUrl: z.string().url(),
    providerId: providerIdSchema,
    providerName: providerNameSchema,
    providerIcon: modelProviderIconSchema.optional(),
    providerNote: z.string().trim().max(500).optional(),
    providerWebsiteUrl: z.string().url().optional(),
    reasoningOptions: z.array(modelReasoningOptionSchema).max(16)
  })
  .strict();

export const discoveredModelSchema = z
  .object({
    modelType: modelTypeSchema.optional(),
    modelId: z.string().trim().min(1).max(200),
    ownedBy: z.string().trim().min(1).max(200).nullable()
  })
  .strict();

export const discoverModelsInputSchema = z
  .object({
    apiKey: z.string().trim().min(1).max(2_000),
    apiFormat: modelApiFormatSchema,
    baseUrl: z.string().url()
  })
  .strict();

export const testModelConnectionInputSchema = z
  .object({
    modelId: z.string().trim().min(1).max(200),
    providerId: providerIdSchema
  })
  .strict();

export const modelConnectionTestResultSchema = z
  .object({
    content: z.string().trim().min(1).max(2_000),
    modelId: z.string().trim().min(1).max(200)
  })
  .strict();

export const saveModelConfigurationInputSchema = z
  .object({
    apiKey: z.string().trim().min(1).max(2_000),
    apiFormat: modelApiFormatSchema,
    baseUrl: z.string().url(),
    models: z
      .array(
        modelProfileSchema.pick({
          capabilities: true,
          modelType: true,
          contextCompression: true,
          contextWindow: true,
          displayName: true,
          modelId: true,
          reasoningOptions: true
        })
      )
      .min(1)
      .max(100),
    providerId: providerIdSchema.optional(),
    providerIcon: modelProviderIconSchema.optional(),
    providerName: providerNameSchema,
    providerNote: z.string().trim().max(500).optional(),
    providerWebsiteUrl: z.string().url().optional()
  })
  .strict()
  .superRefine((value, context) => {
    const modelIds = new Set<string>();
    for (const [modelIndex, model] of value.models.entries()) {
      if (modelIds.has(model.modelId)) {
        context.addIssue({
          code: "custom",
          message: "A model ID can only be configured once per provider.",
          path: ["models", modelIndex, "modelId"]
        });
      }
      modelIds.add(model.modelId);
      const optionKeys = new Set<string>();
      for (const [optionIndex, option] of model.reasoningOptions.entries()) {
        const key = modelReasoningOptionKey(option);
        if (optionKeys.has(key)) {
          context.addIssue({
            code: "custom",
            message: "A reasoning option can only be configured once per model.",
            path: ["models", modelIndex, "reasoningOptions", optionIndex]
          });
        }
        optionKeys.add(key);
        if (!isReasoningOptionSupportedByApiFormat(value.apiFormat, option, model.modelId)) {
          context.addIssue({
            code: "custom",
            message: "The reasoning option is not supported by this API format.",
            path: ["models", modelIndex, "reasoningOptions", optionIndex]
          });
        }
      }
    }
  });

export const setDefaultModelInputSchema = z
  .object({
    modelId: z.string().trim().min(1).max(200),
    providerId: providerIdSchema
  })
  .strict();

export const modelRuntimeStatusSchema = z
  .object({
    baseUrl: z.string().url().nullable(),
    configured: z.boolean(),
    modelId: z.string().min(1).max(200).nullable(),
    models: z.array(modelProfileSchema).max(100),
    providerId: providerIdSchema.nullable(),
    recentSelection: conversationModelSelectionSchema.nullable().default(null),
    supportsStreaming: z.boolean(),
    supportsTools: z.boolean()
  })
  .strict();

export const modelApiKeySchema = z.string().trim().min(1).max(2_000).nullable();

export const getModelApiKeyInputSchema = z
  .object({ providerId: providerIdSchema })
  .strict();

export type ModelProviderIcon = z.infer<typeof modelProviderIconSchema>;
export type ModelProfile = z.infer<typeof modelProfileSchema>;
export type ModelConnectionStatus = z.infer<typeof modelConnectionStatusSchema>;
export type DiscoveredModel = z.infer<typeof discoveredModelSchema>;
export type DiscoverModelsInput = z.infer<typeof discoverModelsInputSchema>;
export type TestModelConnectionInput = z.infer<typeof testModelConnectionInputSchema>;
export type ModelConnectionTestResult = z.infer<typeof modelConnectionTestResultSchema>;
export type SaveModelConfigurationInput = z.infer<typeof saveModelConfigurationInputSchema>;
export type SetDefaultModelInput = z.infer<typeof setDefaultModelInputSchema>;
export type GetModelApiKeyInput = z.infer<typeof getModelApiKeyInputSchema>;
export type ModelRuntimeStatus = z.infer<typeof modelRuntimeStatusSchema>;
