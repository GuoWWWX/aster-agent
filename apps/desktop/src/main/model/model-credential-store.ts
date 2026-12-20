import {
  randomUUID,
} from "node:crypto";
import {
  existsSync,
} from "node:fs";
import {
  conversationModelSelectionSchema,
  DEFAULT_MODEL_CATALOG,
  isReasoningOptionEnabled,
  isReasoningOptionSupportedByApiFormat,
  modelReasoningOptionKey,
  modelRuntimeStatusSchema,
  resolveModelCatalogClassification,
  resolveModelContextWindow,
  resolveModelReasoningOptions,
  type DiscoverModelsInput,
  type DiscoveredModel,
  type ConversationModelSelection,
  type ModelConnectionStatus,
  type ModelCatalog,
  type ModelProfile,
  type ModelRuntimeStatus,
  type SaveModelConfigurationInput,
  type SetDefaultModelInput,
} from "@agent/protocol";
import {
  z,
} from "zod";
import {
  isChatModel,
  isImageGenerationModel,
  isSpeechToTextModel,
  isTextToSpeechModel,
  resolveModelType,
} from "@agent/protocol";
import {
  readJsonDocument,
  writeJsonDocument,
  type SecretCipher,
} from "@agent/core";
import { createElectronSafeStorageCipher } from "../security/electron-secret-cipher.js";
import {
  SettingsJsoncFile,
} from "../settings/settings-jsonc-file.js";
import {
  ModelAdapterRegistry,
} from "./model-adapter-registry.js";
import {
  ModelGateway,
} from "./model-gateway.js";
import type {
  ModelConfiguration,
  ModelContextConfiguration,
} from "@agent/core";
import {
  ModelResponseError,
} from "@agent/core";
import type { ChatGptPlanAuth } from "./chatgpt-plan-auth.js";
import type { OpenRouterAccountAuth } from "./openrouter-account-auth.js";
import {
  storedModelSchema,
  storedProviderSchema,
  storedConfigurationV6Schema,
  type StoredConfiguration,
  type StoredProvider,
  type StoredModel,
  settingsModelConfigurationSchema,
  parseLegacyModelConfiguration,
} from "./model-configuration-schema.js";

export type { ModelConfiguration, ModelContextConfiguration } from "@agent/core";

type SelectedStoredModel = {
  model: StoredModel;
  modelId: string;
  provider: StoredProvider;
};

function normalizeBaseUrl(value: string): string {
  return new URL(value.trim()).toString().replace(/\/$/, "");
}

function modelProfile(
  provider: z.infer<typeof storedProviderSchema>,
  model: z.infer<typeof storedModelSchema>
): ModelProfile {
    return {
      ...(model.capabilities === undefined ? {} : { capabilities: model.capabilities }),
      ...(model.modelType === undefined ? {} : { modelType: model.modelType }),
      ...(model.contextCompression === undefined
        ? {}
        : { contextCompression: model.contextCompression }),
      contextWindow: model.contextWindow,
      connectionStatus: model.connectionStatus ?? "unknown",
      connectionStatusUpdatedAt: model.connectionStatusUpdatedAt ?? null,
    displayName: model.displayName ?? model.modelId,
      modelId: model.modelId,
      lastSuccessfulAt: model.lastSuccessfulAt ?? null,
    providerApiFormat: provider.apiFormat,
    ...(provider.authentication === undefined ? {} : { providerAuthentication: provider.authentication }),
    providerBaseUrl: provider.baseUrl,
    providerId: provider.id,
    providerName: provider.name,
    ...(provider.icon === undefined ? {} : { providerIcon: provider.icon }),
    ...(provider.note === undefined ? {} : { providerNote: provider.note }),
    ...(provider.websiteUrl === undefined
      ? {}
      : { providerWebsiteUrl: provider.websiteUrl }),
    reasoningOptions: model.reasoningOptions.filter((option) =>
      isReasoningOptionSupportedByApiFormat(provider.apiFormat, option, model.modelId)
    )
  };
}

function modelEndpoint(baseUrl: string, pathname: string): string {
  return new URL(pathname, `${normalizeBaseUrl(baseUrl)}/`).toString();
}

function discoveryRequest(input: DiscoverModelsInput): { endpoint: string; headers: HeadersInit } {
  if (input.apiFormat === "anthropic-messages") {
    return {
      endpoint: modelEndpoint(input.baseUrl, "models"),
      headers: {
        "anthropic-version": "2023-06-01",
        "x-api-key": input.apiKey
      }
    };
  }
  if (input.apiFormat === "google-gemini") {
    return {
      endpoint: modelEndpoint(input.baseUrl, "models"),
      headers: { "x-goog-api-key": input.apiKey }
    };
  }
  return {
    endpoint: modelEndpoint(input.baseUrl, "models"),
    headers: { Authorization: `Bearer ${input.apiKey}` }
  };
}

function openAiStyleModels(payload: unknown): DiscoveredModel[] {
  const candidates = Array.isArray(
    payload !== null && typeof payload === "object"
      ? (payload as { data?: unknown }).data
      : undefined
  )
    ? (payload as { data: unknown[] }).data
    : [];
  return candidates.flatMap((candidate) => {
    if (candidate === null || typeof candidate !== "object") return [];
    const id = (candidate as { id?: unknown }).id;
    const ownedBy = (candidate as { owned_by?: unknown; ownedBy?: unknown }).owned_by
      ?? (candidate as { ownedBy?: unknown }).ownedBy;
    if (typeof id !== "string" || id.trim().length === 0) return [];
    const modelId = id.trim();
    const inferredType = (candidate as { type?: unknown }).type === "image"
      ? ("image" as const)
      : resolveModelType({ modelId });
    return [{
      modelId,
      ...(inferredType !== "chat" ? { modelType: inferredType } : {}),
      ownedBy: typeof ownedBy === "string" && ownedBy.trim().length > 0
        ? ownedBy.trim()
        : null
    }];
  });
}

function googleModels(payload: unknown): DiscoveredModel[] {
  const candidates = Array.isArray(
    payload !== null && typeof payload === "object"
      ? (payload as { models?: unknown }).models
      : undefined
  )
    ? (payload as { models: unknown[] }).models
    : [];
  return candidates.flatMap((candidate) => {
    if (candidate === null || typeof candidate !== "object") return [];
    const name = (candidate as { name?: unknown }).name;
    const displayName = (candidate as { displayName?: unknown }).displayName;
    if (typeof name !== "string" || name.trim().length === 0) return [];
    return [{
      modelId: name.trim().replace(/^models\//, ""),
      ownedBy: typeof displayName === "string" && displayName.trim().length > 0
        ? displayName.trim()
        : "Google"
    }];
  });
}

function uniqueModels(models: readonly DiscoveredModel[]): DiscoveredModel[] {
  const byId = new Map<string, DiscoveredModel>();
  for (const model of models) {
    if (!byId.has(model.modelId)) byId.set(model.modelId, model);
  }
  return [...byId.values()].sort((left, right) =>
    left.modelId.localeCompare(right.modelId)
  );
}

export class ModelCredentialStore {
  private readonly configurationPath: string | null;
  private readonly legacyConfigurationPath: string | null;
  private readonly settings: SettingsJsoncFile | null;

  public constructor(configuration: string | SettingsJsoncFile, legacyConfigurationPath?: string,
    private readonly chatGpt?: ChatGptPlanAuth,
    private readonly openRouter?: OpenRouterAccountAuth,
    private readonly cipher: SecretCipher = createElectronSafeStorageCipher({ rejectBasicTextOnLinux: false })) {
    this.configurationPath = typeof configuration === "string" ? configuration : null;
    this.legacyConfigurationPath = legacyConfigurationPath ?? null;
    this.settings = typeof configuration === "string" ? null : configuration;
  }

  public importFromEnvironment(): void {
    this.migrateLegacyConfiguration();
    if (this.settings?.has("providers") || (this.configurationPath !== null && existsSync(this.configurationPath)) || this.hasConfigurationSection()) return;
    const baseUrl = process.env.AGENT_MODEL_BASE_URL?.trim();
    const apiKey = process.env.AGENT_MODEL_API_KEY?.trim();
    const modelId = process.env.AGENT_MODEL_ID?.trim();
    if (baseUrl === undefined || apiKey === undefined || modelId === undefined) {
      return;
    }
    const providerId = randomUUID();
    const stored = storedConfigurationV6Schema.parse({
      defaultModelId: modelId,
      defaultProviderId: providerId,
      providers: [{
        apiFormat: "openai-chat-completions",
        baseUrl: normalizeBaseUrl(baseUrl),
        encryptedApiKey: this.encodeApiKey(apiKey),
        id: providerId,
        models: [{
          contextWindow: 0,
          displayName: modelId,
          modelId,
          reasoningOptions: []
        }],
        name: "环境变量供应商"
      }],
      recentSelection: null,
      version: 6
    });
    this.writeStoredConfiguration(stored);
  }

  public getConfiguration(providerId?: string, modelId?: string): ModelConfiguration {
    const selected = this.getSelectedModel(providerId, modelId);
    if (selected.provider.authentication === "chatgpt") {
      if (selected.provider.baseUrl !== "https://api.openai.com/v1" || selected.provider.apiFormat !== "openai-responses") {
        throw new Error("ChatGPT 套餐供应商配置无效。");
      }
      const auth = this.chatGpt;
      if (auth === undefined) throw new Error("ChatGPT 授权服务不可用。");
      return {
        ...this.toContextConfiguration(selected),
        apiKey: "chatgpt-plan",
        authentication: {
          type: "chatgpt-plan",
          getAccessToken: (signal) => (signal === undefined
            ? auth.getAccessToken(selected.provider.id)
            : auth.getAccessToken(selected.provider.id, signal)),
        },
      };
    }
    return {
      ...this.toContextConfiguration(selected),
      apiKey: this.decodeApiKey(selected.provider.encryptedApiKey),
      authentication: { type: "api-key" },
    };
  }

  public getContextConfiguration(
    providerId?: string,
    modelId?: string,
  ): ModelContextConfiguration {
    return this.toContextConfiguration(this.getSelectedModel(providerId, modelId));
  }

  private getSelectedModel(providerId?: string, modelId?: string): SelectedStoredModel {
    const stored = this.readStoredConfiguration();
    const provider = this.getProvider(stored, providerId);
    const selectedModelId = modelId ?? (
      provider.id === stored.defaultProviderId
        ? stored.defaultModelId
        : provider.models[0]?.modelId
    );
    if (selectedModelId === undefined || selectedModelId === null) {
      throw new Error("The selected provider has no configured models.");
    }
    const model = provider.models.find((candidate) => candidate.modelId === selectedModelId);
    if (model === undefined) {
      throw new Error("The selected model is not configured.");
    }
    return { model, modelId: selectedModelId, provider };
  }

  private toContextConfiguration(selected: SelectedStoredModel): ModelContextConfiguration {
    const { model, modelId, provider } = selected;
    return {
      ...(model.capabilities === undefined ? {} : { capabilities: model.capabilities }),
      ...(model.modelType === undefined ? {} : { modelType: model.modelType }),
      apiFormat: provider.apiFormat,
      baseUrl: provider.baseUrl,
      ...(model.contextCompression === undefined
        ? {}
        : { contextCompression: model.contextCompression }),
      contextWindow: model.contextWindow,
      modelId,
      reasoningOptions: model.reasoningOptions.filter((option) =>
        isReasoningOptionSupportedByApiFormat(provider.apiFormat, option, model.modelId)
      )
    };
  }

  public getPreferredSelection(): ConversationModelSelection | null {
    this.migrateLegacyConfiguration();
    if (!this.hasConfigurationSection()) return null;
    const stored = this.readStoredConfiguration();
    if (stored.defaultModelId === null || stored.defaultProviderId === null) return null;
    const configuredDefault = this.settings === null
      ? null
      : conversationModelSelectionSchema.safeParse(
          this.settings.readValue("defaultModelSelection"),
        ).data ?? null;
    return this.normalizeSelection(stored, stored.recentSelection ?? configuredDefault ?? {
      modelId: stored.defaultModelId,
      providerId: stored.defaultProviderId,
      reasoning: null,
    }) ?? this.normalizeSelection(stored, {
      modelId: stored.defaultModelId,
      providerId: stored.defaultProviderId,
      reasoning: null,
    });
  }

  public setRecentSelection(selection: ConversationModelSelection): ModelRuntimeStatus {
    const existing = this.readStoredConfiguration();
    const normalized = this.normalizeSelection(existing, selection);
    if (normalized === null) {
      throw new Error("The selected model or reasoning option is not configured.");
    }
    this.writeStoredConfiguration(storedConfigurationV6Schema.parse({
      ...existing,
      recentSelection: {
        ...normalized,
        updatedAt: new Date().toISOString(),
      },
    }));
    return this.getStatus();
  }

  public resolveSelection(selection: ConversationModelSelection): ConversationModelSelection {
    const normalized = this.normalizeSelection(this.readStoredConfiguration(), selection);
    if (normalized === null) {
      throw new Error("The selected model or reasoning option is not configured.");
    }
    return normalized;
  }

  public getApiKey(providerId: string): string | null {
    this.migrateLegacyConfiguration();
    if (!this.hasConfigurationSection()) return null;
    const stored = this.readStoredConfiguration();
    const provider = this.getProvider(stored, providerId);
    return this.decodeApiKey(provider.encryptedApiKey);
  }

  public listChatGptConnections(): Array<{ providerId: string; label: string; email: string | null; signedIn: boolean; connected: boolean }> {
    if (this.chatGpt === undefined) throw new Error("ChatGPT 授权服务不可用。");
    return this.chatGpt.listConnections();
  }

  public async connectChatGpt(providerId?: string): Promise<{ providerId: string; email: string | null; planEnabled: boolean }> {
    if (this.chatGpt === undefined) throw new Error("ChatGPT 授权服务不可用。");
    return this.chatGpt.signIn(providerId);
  }

  public async disconnectChatGpt(providerId: string): Promise<boolean> {
    if (this.chatGpt === undefined) throw new Error("ChatGPT 授权服务不可用。");
    return this.chatGpt.signOut(providerId);
  }

  public async removeChatGpt(providerId: string): Promise<boolean> {
    if (this.chatGpt === undefined) throw new Error("ChatGPT 授权服务不可用。");
    const removed = await this.chatGpt.remove(providerId);
    this.removeSyncedProvider(providerId);
    return removed;
  }

  public async syncChatGptModels(providerId: string, catalog: ModelCatalog = DEFAULT_MODEL_CATALOG): Promise<ModelRuntimeStatus> {
    if (this.chatGpt === undefined) throw new Error("ChatGPT 授权服务不可用。");
    const connection = this.chatGpt.listConnections().find((item) => item.providerId === providerId);
    if (connection === undefined || !connection.connected) throw new Error("ChatGPT 账号未连接，请先登录。");
    this.pruneOrphanedChatGptProviders();
    const status = this.getStatus();
    const currentModels = status.models.filter((model) => model.providerId === providerId);
    if (currentModels.some((model) => model.providerAuthentication !== "chatgpt")) {
      throw new Error("供应商标识冲突，无法同步 ChatGPT 模型。");
    }
    const remaining = 100 - status.models.length + currentModels.length;
    if (remaining <= 0) throw new Error("模型配置已达到上限，请先删除不需要的模型。");
    const discovered = await this.chatGpt.listModels(providerId);
    const distinct = [...new Map(discovered.map((model) => [model.modelId, model])).values()].slice(0, remaining);
    if (distinct.length === 0) throw new Error("此 ChatGPT 账号没有可用模型。");
    return this.saveConfiguration({
      apiFormat: "openai-responses", apiKey: "chatgpt-plan", baseUrl: "https://api.openai.com/v1",
      providerId, providerIcon: "openai", providerName: connection.email === null ? connection.label : `${connection.label} · ${connection.email}`.slice(0, 100),
      models: distinct.map((model) => {
        const current = currentModels.find((item) => item.modelId === model.modelId);
        const catalogClass = resolveModelCatalogClassification(catalog, model.modelId);
        const resolvedType = current?.modelType ?? (catalogClass.modelType === "chat" ? undefined : catalogClass.modelType);
        const resolvedCapabilities = (resolvedType ?? "chat") === "chat"
          ? (current?.capabilities ?? (catalogClass.modelType === "chat" ? catalogClass.capabilities : undefined))
          : undefined;
        return {
          ...model,
          ...(resolvedType === undefined ? {} : { modelType: resolvedType }),
          ...(resolvedCapabilities === undefined ? {} : { capabilities: resolvedCapabilities }),
          contextWindow: current?.contextWindow ?? resolveModelContextWindow(catalog, model.modelId),
          reasoningOptions: current?.reasoningOptions ?? resolveModelReasoningOptions(catalog, "openai-responses", model.modelId),
          ...(current?.contextCompression === undefined ? {} : { contextCompression: current.contextCompression }),
        };
      }),
    }, "chatgpt");
  }

  public hasOpenRouterAuth(): boolean {
    return this.openRouter !== undefined;
  }

  public listOpenRouterConnections(): Array<{ providerId: string; label: string; email: string | null; signedIn: boolean; connected: boolean }> {
    if (this.openRouter === undefined) throw new Error("OpenRouter 授权服务不可用。");
    return this.openRouter.listConnections();
  }

  public async connectOpenRouter(providerId?: string): Promise<{ providerId: string; email: string | null; authorized: boolean }> {
    if (this.openRouter === undefined) throw new Error("OpenRouter 授权服务不可用。");
    return this.openRouter.signIn(providerId);
  }

  public disconnectOpenRouter(providerId: string): Promise<boolean> {
    if (this.openRouter === undefined) throw new Error("OpenRouter 授权服务不可用。");
    const revoked = this.openRouter.signOut(providerId);
    this.removeSyncedProvider(providerId);
    return Promise.resolve(revoked);
  }

  public removeOpenRouter(providerId: string): boolean {
    if (this.openRouter === undefined) throw new Error("OpenRouter 授权服务不可用。");
    const removed = this.openRouter.remove(providerId);
    this.removeSyncedProvider(providerId);
    return removed;
  }

  private removeSyncedProvider(providerId: string): void {
    this.migrateLegacyConfiguration();
    if (this.hasConfigurationSection() && this.readStoredConfiguration().providers.some((provider) => provider.id === providerId)) {
      this.deleteProvider(providerId);
    }
  }

  public async syncOpenRouterModels(providerId: string, catalog: ModelCatalog = DEFAULT_MODEL_CATALOG): Promise<ModelRuntimeStatus> {
    if (this.openRouter === undefined) throw new Error("OpenRouter 授权服务不可用。");
    const connection = this.openRouter.listConnections().find((item) => item.providerId === providerId);
    if (connection === undefined || !connection.connected) throw new Error("OpenRouter 账号未连接，请先登录。");
    const apiKey = this.openRouter.getApiKey(providerId);
    const status = this.getStatus();
    const currentModels = status.models.filter((model) => model.providerId === providerId);
    const remaining = 100 - status.models.length + currentModels.length;
    if (remaining <= 0) throw new Error("模型配置已达到上限，请先删除不需要的模型。");
    const discovered = await this.openRouter.listModels(providerId, remaining);
    const mergedMap = new Map<string, { contextWindow?: number; displayName: string; modelId: string }>();
    for (const model of currentModels) {
      mergedMap.set(model.modelId, { contextWindow: model.contextWindow, displayName: model.displayName, modelId: model.modelId });
    }
    for (const model of discovered) {
      if (mergedMap.size >= remaining) break;
      if (!mergedMap.has(model.modelId)) mergedMap.set(model.modelId, model);
    }
    const distinct = [...mergedMap.values()].slice(0, remaining);
    if (distinct.length === 0) throw new Error("此 OpenRouter 账号没有可用模型。");
    return this.saveConfiguration({
      apiFormat: "openai-chat-completions",
      apiKey,
      baseUrl: "https://openrouter.ai/api/v1",
      providerId,
      providerIcon: "openrouter",
      providerName: connection.email === null ? connection.label : `${connection.label} · ${connection.email}`.slice(0, 100),
      providerWebsiteUrl: "https://openrouter.ai",
      models: distinct.map((model) => {
        const current = currentModels.find((item) => item.modelId === model.modelId);
        const catalogClass = resolveModelCatalogClassification(catalog, model.modelId);
        const resolvedType = current?.modelType ?? (catalogClass.modelType === "chat" ? undefined : catalogClass.modelType);
        const resolvedCapabilities = (resolvedType ?? "chat") === "chat"
          ? (current?.capabilities ?? (catalogClass.modelType === "chat" ? catalogClass.capabilities : undefined))
          : undefined;
        return {
          modelId: model.modelId,
          displayName: model.displayName,
          ...(resolvedType === undefined ? {} : { modelType: resolvedType }),
          ...(resolvedCapabilities === undefined ? {} : { capabilities: resolvedCapabilities }),
          contextWindow: current?.contextWindow ?? model.contextWindow ?? resolveModelContextWindow(catalog, model.modelId),
          reasoningOptions: current?.reasoningOptions ?? resolveModelReasoningOptions(catalog, "openai-chat-completions", model.modelId),
          ...(current?.contextCompression === undefined ? {} : { contextCompression: current.contextCompression }),
        };
      }),
    });
  }

  public async discoverModels(
    input: DiscoverModelsInput
  ): Promise<DiscoveredModel[]> {
    const request = discoveryRequest(input);
    const response = await fetch(request.endpoint, {
      headers: request.headers,
      signal: AbortSignal.timeout(15_000)
    });
    if (!response.ok) {
      throw new Error(`Unable to fetch models (${response.status}).`);
    }

    const payload: unknown = await response.json();
    const models = input.apiFormat === "google-gemini"
      ? googleModels(payload)
      : openAiStyleModels(payload);
    if (models.length === 0) {
      throw new Error("The provider did not return any compatible models.");
    }
    return uniqueModels(models);
  }

  public async testModelConnection(
    providerId: string,
    modelId: string,
  ): Promise<{ content: string; modelId: string }> {
    try {
      const configuration = this.getConfiguration(providerId, modelId);
      if (isImageGenerationModel(configuration)) {
        if (configuration.authentication !== undefined && configuration.authentication.type !== "api-key") {
          throw new Error("当前账号授权暂不支持此生图接口，请选择 API Key 供应商。");
        }
        const models = await this.discoverModels({ apiKey: configuration.apiKey, apiFormat: configuration.apiFormat, baseUrl: configuration.baseUrl });
        if (!models.some(model => model.modelId === modelId)) throw new Error("供应商未列出此生图模型。");
        this.setModelConnectionStatus(providerId, modelId, "healthy");
        return { modelId, content: "已在供应商模型列表中找到此生图模型；未执行付费生成。请在对话中生成图片验证实际生图能力。" };
      }
      if (isSpeechToTextModel(configuration) || isTextToSpeechModel(configuration)) {
        if (configuration.authentication !== undefined && configuration.authentication.type !== "api-key") {
          throw new Error("当前账号授权暂不支持在线语音接口，请选择 API Key 供应商。");
        }
        if (!["openai-responses", "openai-chat-completions"].includes(configuration.apiFormat)) {
          throw new Error("当前在线语音仅支持 OpenAI 兼容格式供应商（OpenAI Chat Completions / Responses）。");
        }
        const models = await this.discoverModels({ apiKey: configuration.apiKey, apiFormat: configuration.apiFormat, baseUrl: configuration.baseUrl });
        if (!models.some(model => model.modelId === modelId)) {
          throw new Error("供应商未列出此语音模型，请核对模型 ID。");
        }
        this.setModelConnectionStatus(providerId, modelId, "healthy");
        return {
          modelId,
          content: isSpeechToTextModel(configuration)
            ? "已在供应商模型列表中找到此语音识别模型；未发起付费转写。请在「设置 → 语音通话」中选用。"
            : "已在供应商模型列表中找到此语音合成模型；未发起付费合成。请在「设置 → 语音通话」中试听验证。",
        };
      }
      let receivedReasoning = false;
      const result = await new ModelGateway(new ModelAdapterRegistry()).completeBackgroundTurn({
        purpose: "connection_test",
        configuration,
        messages: [{
          attachments: [],
          content: "hi!",
          role: "user",
          toolCallId: null,
          toolCalls: [],
        }],
        onReasoningDelta: ({ delta }) => {
          if (delta.trim().length > 0) receivedReasoning = true;
        },
        onTextDelta: () => undefined,
        signal: AbortSignal.timeout(20_000),
      });
      const content = result.content.trim();
      if (content.length === 0 && !receivedReasoning) {
        throw new ModelResponseError("Model did not return a reply.");
      }
      this.setModelConnectionStatus(providerId, modelId, "healthy");
      return {
        content: content.length === 0 ? "模型已返回有效推理响应。" : content.slice(0, 2_000),
        modelId,
      };
    } catch (error) {
      this.setModelConnectionStatus(providerId, modelId, "error");
      throw error;
    }
  }

  public setModelConnectionStatus(
    providerId: string,
    modelId: string,
    connectionStatus: Exclude<ModelConnectionStatus, "unknown">
  ): void {
    const existing = this.readStoredConfiguration();
    const provider = this.getProvider(existing, providerId);
    const modelIndex = provider.models.findIndex(model => model.modelId === modelId);
    if (modelIndex < 0) throw new Error("The selected model is not configured.");
    const updatedAt = new Date().toISOString();
    const changes = {
      connectionStatus,
      connectionStatusUpdatedAt: updatedAt,
      ...(connectionStatus === "healthy" ? { lastSuccessfulAt: updatedAt } : {}),
    };
    if (this.settings !== null) {
      // Reformatting the entire provider list on each turn blocks the desktop.
      const prefix = ["providers", existing.providers.indexOf(provider), "models", modelIndex];
      this.settings.writeValues(Object.entries(changes).map(([field, value]) => ({
        key: [...prefix, field], value,
      })));
      return;
    }
    this.writeStoredConfiguration(storedConfigurationV6Schema.parse({
      ...existing,
      providers: existing.providers.map((current) => current.id !== provider.id ? current : {
        ...current,
        models: current.models.map((model) => model.modelId === modelId
          ? { ...model, ...changes }
          : model)
      })
    }));
  }

  public saveConfiguration(
    input: SaveModelConfigurationInput,
    authentication?: "chatgpt",
  ): ModelRuntimeStatus {
    const providerId = input.providerId ?? randomUUID();
    this.migrateLegacyConfiguration();
    const existing = this.hasConfigurationSection()
      ? this.readStoredConfiguration()
      : null;
    const existingProvider = existing?.providers.find((provider) => provider.id === providerId);
    const authMode = existingProvider?.authentication ?? authentication;
    if (authMode === "chatgpt" && (input.apiFormat !== "openai-responses"
      || normalizeBaseUrl(input.baseUrl) !== "https://api.openai.com/v1" || input.apiKey !== "chatgpt-plan")) {
      throw new Error("ChatGPT 套餐只能使用官方 Responses API 和登录授权。");
    }
    const existingStatuses = new Map(existingProvider?.models.map((model) => [
      model.modelId,
      {
        connectionStatus: model.connectionStatus,
        connectionStatusUpdatedAt: model.connectionStatusUpdatedAt,
        lastSuccessfulAt: model.lastSuccessfulAt,
      },
    ]));
    const provider = storedProviderSchema.parse({
      ...(authMode === undefined ? {} : { authentication: authMode }),
      apiFormat: input.apiFormat,
      ...(existingProvider?.apiKeyRef !== undefined && input.apiKey.length === 0
        ? { apiKeyRef: existingProvider.apiKeyRef }
        : {}),
      baseUrl: normalizeBaseUrl(input.baseUrl),
      encryptedApiKey: this.encodeApiKey(input.apiKey),
      id: providerId,
      ...(input.providerIcon === undefined ? {} : { icon: input.providerIcon }),
      models: input.models.map((model) => ({
        ...model,
        ...(existingStatuses.get(model.modelId) === undefined
          ? {}
          : existingStatuses.get(model.modelId))
      })),
      name: input.providerName,
      ...(input.providerNote === undefined ? {} : { note: input.providerNote }),
      ...(input.providerWebsiteUrl === undefined
        ? {}
        : { websiteUrl: input.providerWebsiteUrl })
    });
    const providers = existing === null
      ? [provider]
      : existing.providers.some((current) => current.id === providerId)
        ? existing.providers.map((current) => current.id === providerId ? provider : current)
        : [...existing.providers, provider];
    const defaultProviderId = existing?.defaultProviderId ?? providerId;
    const defaultProvider = providers.find(
      (current) => current.id === defaultProviderId
    );
    const defaultModelId = defaultProvider?.models.some(
      (model) => model.modelId === existing?.defaultModelId
    )
      ? existing?.defaultModelId
      : defaultProvider?.models[0]?.modelId;
    if (defaultProvider === undefined || defaultModelId === undefined) {
      throw new Error("The default provider must have a configured model.");
    }
    const candidateRecentSelection = existing?.recentSelection ?? null;
    const storedWithoutRecentSelection = {
      defaultModelId,
      defaultProviderId,
      providers,
      recentSelection: null,
      version: 6 as const,
    };
    const recentSelection = candidateRecentSelection === null
      ? null
      : this.normalizeSelection(storedWithoutRecentSelection, candidateRecentSelection);
    const stored = storedConfigurationV6Schema.parse({
      ...storedWithoutRecentSelection,
      recentSelection: recentSelection === null ? null : {
        ...recentSelection,
        updatedAt: candidateRecentSelection?.updatedAt,
      },
    });
    this.writeStoredConfiguration(stored);
    return this.getStatus();
  }

  /** Prune ChatGPT providers from settings whose OAuth registration no longer exists. */
  public pruneOrphanedChatGptProviders(): boolean {
    if (this.chatGpt === undefined) return false;
    this.migrateLegacyConfiguration();
    if (!this.hasConfigurationSection()) return false;
    const stored = this.readStoredConfiguration();
    if (!stored.providers.some((provider) => provider.authentication === "chatgpt")) return false;
    let knownProviderIds: Set<string>;
    try {
      knownProviderIds = new Set(this.chatGpt.listConnections().map((item) => item.providerId));
    } catch {
      return false;
    }
    const removedIds = new Set(
      stored.providers
        .filter((provider) => provider.authentication === "chatgpt" && !knownProviderIds.has(provider.id))
        .map((provider) => provider.id),
    );
    if (removedIds.size === 0) return false;
    this.writeAfterRemovingProviders(stored, removedIds);
    return true;
  }

  public deleteProvider(providerId: string): ModelRuntimeStatus {
    this.migrateLegacyConfiguration();
    if (!this.hasConfigurationSection()) return this.getStatus();
    const stored = this.readStoredConfiguration();
    if (stored.providers.find((provider) => provider.id === providerId)?.authentication === "chatgpt"
      && this.chatGpt?.listConnections().some((connection) => connection.providerId === providerId && connection.connected)) {
      throw new Error("请先在 ChatGPT 登录授权中断开账号，再删除供应商。");
    }
    this.writeAfterRemovingProviders(stored, new Set([providerId]));
    return this.getStatus();
  }

  private writeAfterRemovingProviders(
    stored: StoredConfiguration,
    removedIds: ReadonlySet<string>,
  ): void {
    const providers = stored.providers.filter((provider) => !removedIds.has(provider.id));
    const defaultProvider = providers.find((provider) => provider.id === stored.defaultProviderId) ?? providers[0];
    this.writeStoredConfiguration(storedConfigurationV6Schema.parse({
      ...stored,
      defaultProviderId: defaultProvider?.id ?? null,
      defaultModelId: defaultProvider?.id === stored.defaultProviderId
        && defaultProvider?.models.some((model) => model.modelId === stored.defaultModelId)
        ? stored.defaultModelId
        : defaultProvider?.models[0]?.modelId ?? null,
      providers,
      recentSelection: providers.length === 0
        || (stored.recentSelection !== null && removedIds.has(stored.recentSelection.providerId))
        ? null
        : stored.recentSelection,
    }));
  }

  public setDefaultModel(input: SetDefaultModelInput): ModelRuntimeStatus {
    const existing = this.readStoredConfiguration();
    const provider = this.getProvider(existing, input.providerId);
    if (!provider.models.some((model) => model.modelId === input.modelId)) {
      throw new Error("The default model must belong to the selected provider.");
    }
    const stored = storedConfigurationV6Schema.parse({
      ...existing,
      defaultModelId: input.modelId,
      defaultProviderId: input.providerId
    });
    this.writeStoredConfiguration(stored);
    return this.getStatus();
  }

  public getStatus(): ModelRuntimeStatus {
    this.migrateLegacyConfiguration();
    if (!this.hasConfigurationSection()) {
      return modelRuntimeStatusSchema.parse({
        baseUrl: null,
        configured: false,
        modelId: null,
        models: [],
        providerId: null,
        recentSelection: null,
        supportsStreaming: true,
        supportsTools: true
      });
    }
    const stored = this.readStoredConfiguration();
    const defaultProvider = this.getProvider(stored);
    return modelRuntimeStatusSchema.parse({
      baseUrl: defaultProvider.baseUrl,
      configured: true,
      modelId: stored.defaultModelId,
      models: stored.providers.flatMap((provider) =>
        provider.models.map((model) => modelProfile(provider, model))
      ),
      providerId: stored.defaultProviderId,
      recentSelection: stored.recentSelection === null
        ? null
        : this.normalizeSelection(stored, stored.recentSelection),
      supportsStreaming: true,
      supportsTools: true
    });
  }

  private readStoredConfiguration(): StoredConfiguration {
    if (this.settings !== null) {
      const sections = this.settings.readValues(["defaultModelSelection", "providers", "recentSelection"]);
      const configuration = settingsModelConfigurationSchema.parse({
        ...sections,
        recentSelection: sections.recentSelection ?? null,
      });
      return storedConfigurationV6Schema.parse({
        defaultModelId: configuration.defaultModelSelection?.modelId ?? null,
        defaultProviderId: configuration.defaultModelSelection?.providerId ?? null,
        providers: configuration.providers.map(({ apiKey, ...provider }) => ({
          ...provider,
          encryptedApiKey: Buffer.from(apiKey ?? "", "utf8").toString("base64"),
        })),
        recentSelection: configuration.recentSelection,
        version: 6,
      });
    }
    if (this.configurationPath === null || !existsSync(this.configurationPath)) {
      throw new Error("No model provider is configured.");
    }
    return this.readLegacyStoredConfiguration(this.configurationPath);
  }

  private readLegacyStoredConfiguration(configurationPath: string): StoredConfiguration {
    return parseLegacyModelConfiguration(readJsonDocument(configurationPath));
  }

  private getProvider(
    stored: StoredConfiguration,
    providerId?: string
  ): z.infer<typeof storedProviderSchema> {
    const id = providerId ?? stored.defaultProviderId;
    const provider = stored.providers.find((candidate) => candidate.id === id);
    if (provider === undefined) throw new Error("The selected provider is not configured.");
    return provider;
  }

  private normalizeSelection(
    stored: Pick<StoredConfiguration, "defaultModelId" | "defaultProviderId" | "providers">,
    selection: ConversationModelSelection,
  ): ConversationModelSelection | null {
    const provider = stored.providers.find((candidate) => candidate.id === selection.providerId);
    const model = provider?.models.find((candidate) => candidate.modelId === selection.modelId);
    if (model === undefined || !isChatModel(model)) return null;
    if (selection.reasoning === null) return {
      modelId: selection.modelId,
      providerId: selection.providerId,
      reasoning: null,
    };
    const key = modelReasoningOptionKey(selection.reasoning);
    const reasoning = model.reasoningOptions.find((candidate) =>
      modelReasoningOptionKey(candidate) === key && isReasoningOptionEnabled(candidate)
    );
    return reasoning === undefined ? null : {
      modelId: selection.modelId,
      providerId: selection.providerId,
      reasoning,
    };
  }

  private writeStoredConfiguration(stored: StoredConfiguration): void {
    if (this.settings !== null) {
      const previousDefault = conversationModelSelectionSchema.safeParse(
        this.settings.readValue("defaultModelSelection"),
      ).data;
      const defaultReasoning = previousDefault?.providerId === stored.defaultProviderId
        && previousDefault.modelId === stored.defaultModelId
        ? previousDefault.reasoning
        : null;
      this.settings.writeValues([
        {
          key: "providers",
          value: stored.providers.map(({ encryptedApiKey, ...provider }) => {
            const apiKey = Buffer.from(encryptedApiKey, "base64").toString("utf8");
            if (
              apiKey.length === 0
              && (provider.apiKeyRef !== undefined || provider.authentication === "chatgpt")
            ) {
              return provider;
            }
            return {
              ...provider,
              apiKey,
            };
          }),
        },
        {
          key: "defaultModelSelection",
          value: stored.defaultProviderId === null ? null : {
            modelId: stored.defaultModelId,
            providerId: stored.defaultProviderId,
            reasoning: defaultReasoning,
          },
        },
        { key: "recentSelection", value: stored.recentSelection },
      ]);
      return;
    }
    if (this.configurationPath === null) throw new Error("Model configuration path is missing.");
    writeJsonDocument(this.configurationPath, stored);
  }

  private hasConfigurationSection(): boolean {
    if (this.settings !== null) {
      const providers = this.settings.readValue("providers");
      return Array.isArray(providers) && providers.length > 0;
    }
    if (this.configurationPath === null || !existsSync(this.configurationPath)) return false;
    const document = readJsonDocument(this.configurationPath);
    return !(typeof document === "object" && document !== null && "providers" in document
      && Array.isArray(document.providers) && document.providers.length === 0);
  }

  private migrateLegacyConfiguration(): void {
    if (
      this.settings === null
      || this.settings.has("providers")
      || this.legacyConfigurationPath === null
      || !existsSync(this.legacyConfigurationPath)
    ) return;
    const legacy = this.readLegacyStoredConfiguration(this.legacyConfigurationPath);
    const migrated = storedConfigurationV6Schema.parse({
      ...legacy,
      providers: legacy.providers.map((provider) => {
        let apiKey = "";
        try {
          if (provider.encryptedApiKey.length > 0) apiKey = this.decodeLegacyApiKey(provider.encryptedApiKey);
        } catch {
          // Preserve the original ciphertext file; an unavailable old OS key
          // must not prevent editing the new plaintext JSONC configuration.
        }
        return { ...provider, encryptedApiKey: Buffer.from(apiKey, "utf8").toString("base64") };
      }),
    });
    this.writeStoredConfiguration(migrated);
  }

  private encodeApiKey(apiKey: string): string {
    if (this.settings !== null) return Buffer.from(apiKey, "utf8").toString("base64");
    if (!this.cipher.isAvailable()) {
      throw new Error("Operating-system credential encryption is unavailable.");
    }
    return this.cipher.encrypt(apiKey);
  }

  private decodeApiKey(encodedApiKey: string): string {
    return this.settings === null
      ? this.decodeLegacyApiKey(encodedApiKey)
      : Buffer.from(encodedApiKey, "base64").toString("utf8");
  }

  private decodeLegacyApiKey(encodedApiKey: string): string {
    if (!this.cipher.isAvailable()) {
      throw new Error("Operating-system credential decryption is unavailable.");
    }
    return this.cipher.decrypt(encodedApiKey);
  }
}
