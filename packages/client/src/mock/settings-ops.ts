import {
  computerUseConfigurationSchema,
  mergeComputerApplicationGrants,
  modelCatalogSchema,
  saveScheduledTaskInputSchema,
  voiceConfigurationSchema,
  type ApplicationSettings,
  type ApplicationStorageLocation,
  type BrowserConfiguration,
  type BrowserPasswordReference,
  type BrowserSavedPassword,
  type CapabilitySet,
  type ClearMemoryScopeInput,
  type CompanionProfile,
  type CompanionReference,
  type CompanionStateSnapshot,
  type CompanionWatcher,
  type CompanionWatcherReference,
  type ComputerAccessRequest,
  type ComputerApplication,
  type ComputerUseConfiguration,
  type ComputerUseStatus,
  type ConsolidateMemoryInput,
  type ContextCompressionConfiguration,
  type ConversationSummary,
  type CustomWallpaperAsset,
  type DeleteCustomWallpaperInput,
  type DeleteMemoryEntryInput,
  type DiscoverModelsInput,
  type DiscoveredModel,
  type IntegrationConfiguration,
  type ListComputerAccessRequestsInput,
  type LocalControlStatus,
  type MemoryConsolidationResult,
  type MemoryEntry,
  type MemoryPersonalizationConfiguration,
  type MemoryStateSnapshot,
  type ModelCatalog,
  type ModelConnectionTestResult,
  type ModelProfile,
  type ModelRuntimeStatus,
  type RespondComputerAccessRequestInput,
  type RuntimeInfo,
  type SaveCompanionInput,
  type SaveCompanionWatcherInput,
  type SaveMemoryEntryInput,
  type SaveModelConfigurationInput,
  type SaveScheduledTaskInput,
  type ScheduledTask,
  type ScheduledTaskReference,
  type SetDefaultModelInput,
  type TerminalConfiguration,
  type TestModelConnectionInput,
  type TriggerCompanionWatcherInput,
  type VoiceAudioChunkInput,
  type VoiceCancelTtsInput,
  type VoiceConfiguration,
  type VoiceCustomModelImportInput,
  type VoiceEvent,
  type VoiceFloatingState,
  type VoiceModelCatalogEntry,
  type VoiceModelId,
  type VoiceModelReferenceInput,
  type VoiceRuntimeStatus,
  type VoiceSpeakInput,
  type WindowState,
} from "@agent/protocol";
import type { MockClientHost, MockClientState } from "./state.js";

export function discoverModels(input: DiscoverModelsInput): Promise<DiscoveredModel[]> {
  if (input.apiKey.trim().length === 0 || input.baseUrl.trim().length === 0) {
    return Promise.reject(new Error("Provider credentials are required."));
  }
  return Promise.resolve([
    { modelId: "gpt-5.6", ownedBy: "mock-provider" },
    { modelId: "mock-agent", ownedBy: "mock-provider" },
  ]);
}

export function testModelConnection(
  state: MockClientState,
  input: TestModelConnectionInput,
): Promise<ModelConnectionTestResult> {
  const model = state.modelStatus.models.find((candidate) =>
    candidate.providerId === input.providerId && candidate.modelId === input.modelId
  );
  if (model === undefined) return Promise.reject(new Error("The selected model is not configured."));
  state.setModelConnectionStatus(input.providerId, input.modelId, "healthy");
  return Promise.resolve({
    content: `Hi! ${model.displayName} 连接正常。`,
    modelId: model.modelId,
  });
}

export function getCapabilities(state: MockClientState): Promise<CapabilitySet> {
  return Promise.resolve({ ...state.runtimeInfo.capabilities });
}

export function getModelApiKey(state: MockClientState, providerId: string): Promise<string | null> {
  return Promise.resolve(state.modelApiKeys.get(providerId) ?? null);
}

export function deleteModelProvider(
  state: MockClientState,
  host: MockClientHost,
  providerId: string,
): Promise<ModelRuntimeStatus> {
  const models = state.modelStatus.models.filter((model) => model.providerId !== providerId);
  const selected = models.find((model) => model.providerId === state.modelStatus.providerId && model.modelId === state.modelStatus.modelId) ?? models[0];
  state.modelApiKeys.delete(providerId);
  state.modelStatus = {
    ...state.modelStatus,
    baseUrl: selected?.providerBaseUrl ?? null,
    configured: selected !== undefined,
    modelId: selected?.modelId ?? null,
    models,
    providerId: selected?.providerId ?? null,
    recentSelection: state.modelStatus.recentSelection?.providerId === providerId ? null : state.modelStatus.recentSelection,
  };
  return host.getModelStatus();
}

export function getModelCatalog(state: MockClientState): Promise<ModelCatalog> {
  return Promise.resolve(structuredClone(state.modelCatalog));
}

export function saveModelCatalog(
  state: MockClientState,
  host: MockClientHost,
  catalog: ModelCatalog,
): Promise<ModelCatalog> {
  state.modelCatalog = modelCatalogSchema.parse(catalog);
  return host.getModelCatalog();
}

export function getModelStatus(state: MockClientState): Promise<ModelRuntimeStatus> {
  return Promise.resolve({
    ...state.modelStatus,
    models: [...state.modelStatus.models],
  });
}

export function saveModelConfiguration(
  state: MockClientState,
  host: MockClientHost,
  input: SaveModelConfigurationInput,
): Promise<ModelRuntimeStatus> {
  const providerId = input.providerId ?? state.createProviderIdentifier();
  state.modelApiKeys.set(providerId, input.apiKey);
  const models = [
    ...state.modelStatus.models.filter((model) => model.providerId !== providerId),
    ...input.models.map((model): ModelProfile => ({
      ...model,
      connectionStatus: state.modelStatus.models.find((current) =>
        current.providerId === providerId && current.modelId === model.modelId
      )?.connectionStatus ?? "unknown",
      connectionStatusUpdatedAt: state.modelStatus.models.find((current) =>
        current.providerId === providerId && current.modelId === model.modelId
      )?.connectionStatusUpdatedAt ?? null,
      lastSuccessfulAt: state.modelStatus.models.find((current) =>
        current.providerId === providerId && current.modelId === model.modelId
      )?.lastSuccessfulAt ?? null,
      providerApiFormat: input.apiFormat,
      providerBaseUrl: input.baseUrl,
      providerId,
      providerName: input.providerName,
      ...(input.providerIcon === undefined ? {} : { providerIcon: input.providerIcon }),
      ...(input.providerNote === undefined ? {} : { providerNote: input.providerNote }),
      ...(input.providerWebsiteUrl === undefined
        ? {}
        : { providerWebsiteUrl: input.providerWebsiteUrl }),
    })),
  ];
  const defaultProviderId = state.modelStatus.configured
    ? state.modelStatus.providerId
    : providerId;
  const defaultModelId = models.some((model) =>
    model.providerId === defaultProviderId && model.modelId === state.modelStatus.modelId
  )
    ? state.modelStatus.modelId
    : models.find((model) => model.providerId === defaultProviderId)?.modelId;
  const defaultModel = models.find((model) =>
    model.providerId === defaultProviderId && model.modelId === defaultModelId
  );
  if (defaultModel === undefined) {
    return Promise.reject(new Error("The default provider must have a configured model."));
  }
  state.modelStatus = {
    baseUrl: defaultModel.providerBaseUrl,
    configured: true,
    modelId: defaultModel.modelId,
    models,
    providerId: defaultModel.providerId,
    recentSelection: state.modelStatus.recentSelection,
    supportsStreaming: true,
    supportsTools: true,
  };
  return host.getModelStatus();
}

export function setDefaultModel(
  state: MockClientState,
  host: MockClientHost,
  input: SetDefaultModelInput,
): Promise<ModelRuntimeStatus> {
  const model = state.modelStatus.models.find((candidate) =>
    candidate.providerId === input.providerId && candidate.modelId === input.modelId
  );
  if (model === undefined) {
    return Promise.reject(new Error("The default model must belong to the selected provider."));
  }
  state.modelStatus = {
    ...state.modelStatus,
    baseUrl: model.providerBaseUrl,
    modelId: model.modelId,
    providerId: model.providerId,
  };
  return host.getModelStatus();
}

export function getContextCompressionConfiguration(
  state: MockClientState,
): Promise<ContextCompressionConfiguration> {
  return Promise.resolve(structuredClone(state.contextCompressionConfiguration));
}

export function saveContextCompressionConfiguration(
  state: MockClientState,
  host: MockClientHost,
  input: ContextCompressionConfiguration,
): Promise<ContextCompressionConfiguration> {
  state.contextCompressionConfiguration = structuredClone(input);
  return host.getContextCompressionConfiguration();
}

export function getApplicationSettings(state: MockClientState): Promise<ApplicationSettings> {
  return Promise.resolve(structuredClone(state.applicationSettings));
}

export function saveApplicationSettings(
  state: MockClientState,
  host: MockClientHost,
  input: ApplicationSettings,
): Promise<ApplicationSettings> {
  state.applicationSettings = structuredClone(input);
  const saved = host.getApplicationSettings();
  void saved.then((settings) => {
    for (const listener of state.applicationSettingsListeners) listener(settings);
  });
  return saved;
}

export function listCustomWallpapers(state: MockClientState): Promise<CustomWallpaperAsset[]> {
  return Promise.resolve(structuredClone(state.customWallpapers));
}

export function importCustomWallpaper(state: MockClientState): Promise<CustomWallpaperAsset | null> {
  const id = `mock-wp-${state.customWallpapers.length + 1}`;
  const asset: CustomWallpaperAsset = {
    createdAt: new Date().toISOString(),
    fileName: `${id}.png`,
    id,
    kind: "image",
    mimeType: "image/png",
    name: `自定义壁纸 ${state.customWallpapers.length + 1}`,
    sizeBytes: 1024,
    url: "data:image/svg+xml;utf8," + encodeURIComponent('<svg xmlns="http://www.w3.org/2000/svg" width="320" height="180"><defs><linearGradient id="g" x1="0" y1="0" x2="1" y2="1"><stop offset="0%" stop-color="#2956d4"/><stop offset="100%" stop-color="#0ea5e9"/></linearGradient></defs><rect width="320" height="180" fill="url(#g)"/></svg>'),
  };
  state.customWallpapers = [asset, ...state.customWallpapers];
  return Promise.resolve(structuredClone(asset));
}

export function deleteCustomWallpaper(
  state: MockClientState,
  input: DeleteCustomWallpaperInput,
): Promise<void> {
  state.customWallpapers = state.customWallpapers.filter((item) => item.id !== input.id);
  return Promise.resolve();
}

export function getLocalControlStatus(state: MockClientState): Promise<LocalControlStatus> {
  const enabled = state.applicationSettings.general.localControlEnabled;
  return Promise.resolve({
    connectionPath: enabled ? "C:\\Users\\demo\\AppData\\Roaming\\Aster\\local-control.json" : null,
    enabled,
    envForced: false,
    running: enabled,
  });
}

export function getApplicationStorageLocation(
  state: MockClientState,
): Promise<ApplicationStorageLocation> {
  return Promise.resolve(structuredClone(state.applicationStorageLocation));
}

export function resetApplicationStorageLocation(
  state: MockClientState,
  host: MockClientHost,
): Promise<ApplicationStorageLocation> {
  state.applicationStorageLocation = {
    ...state.applicationStorageLocation,
    configuredPath: state.applicationStorageLocation.defaultPath,
    restartRequired:
      state.applicationStorageLocation.activePath !== state.applicationStorageLocation.defaultPath,
    source: "default",
  };
  return host.getApplicationStorageLocation();
}

export function getIntegrationConfiguration(
  state: MockClientState,
): Promise<IntegrationConfiguration> {
  return Promise.resolve(structuredClone(state.integrationConfiguration));
}

export function saveIntegrationConfiguration(
  state: MockClientState,
  host: MockClientHost,
  input: IntegrationConfiguration,
): Promise<IntegrationConfiguration> {
  state.integrationConfiguration = structuredClone(input);
  for (const server of input.mcpServers) {
    const workspace = state.ensureMockMcpWorkspace(server);
    workspace.files.set("mcp.json", `${JSON.stringify(server, null, 2)}\n`);
  }
  return host.getIntegrationConfiguration();
}

export function getComputerUseConfiguration(
  state: MockClientState,
): Promise<ComputerUseConfiguration> {
  return Promise.resolve(structuredClone(state.computerUseConfiguration));
}

export function saveComputerUseConfiguration(
  state: MockClientState,
  host: MockClientHost,
  input: ComputerUseConfiguration,
  baselineApplications?: ComputerApplication[],
): Promise<ComputerUseConfiguration> {
  state.computerUseConfiguration = computerUseConfigurationSchema.parse(
    baselineApplications === undefined
      ? input
      : {
          ...input,
          applications: mergeComputerApplicationGrants(
            baselineApplications,
            input.applications,
            state.computerUseConfiguration.applications,
          ),
        },
  );
  return host.getComputerUseConfiguration();
}

export function listComputerUseAccessRequests(
  input: ListComputerAccessRequestsInput,
): Promise<ComputerAccessRequest[]> {
  void input;
  return Promise.resolve([]);
}

export function respondComputerUseAccessRequest(
  input: RespondComputerAccessRequestInput,
): Promise<ComputerAccessRequest> {
  void input;
  return Promise.reject(new Error("未找到对应的软件授权请求。"));
}

export function getComputerUseStatus(): Promise<ComputerUseStatus> {
  return Promise.resolve({ supported: false, running: false, elevated: false });
}

export function getVoiceConfiguration(state: MockClientState): Promise<VoiceConfiguration> {
  return Promise.resolve(structuredClone(state.voiceConfiguration));
}

export function saveVoiceConfiguration(
  state: MockClientState,
  host: MockClientHost,
  input: VoiceConfiguration,
): Promise<VoiceConfiguration> {
  state.voiceConfiguration = voiceConfigurationSchema.parse(input);
  host.emitMockVoiceEvent({
    configuration: structuredClone(state.voiceConfiguration),
    type: "configuration.updated",
  });
  return host.getVoiceConfiguration();
}

export function getVoiceStatus(state: MockClientState): Promise<VoiceRuntimeStatus> {
  const installed = (id: VoiceModelId): boolean =>
    state.voiceModels.some((model) => model.id === id && model.state === "installed");
  return Promise.resolve({
    engineAvailable: true,
    engineError: null,
    models: structuredClone(state.voiceModels),
    sessionActive: state.voiceSessionActive,
    sttLoadedModelId: state.voiceSessionActive && installed(state.voiceConfiguration.activeSttModelId)
      ? state.voiceConfiguration.activeSttModelId
      : null,
    supported: true,
    ttsLoadedModelId: state.voiceSessionActive && installed(state.voiceConfiguration.activeTtsModelId)
      ? state.voiceConfiguration.activeTtsModelId
      : null,
    vadLoaded: state.voiceSessionActive && installed("silero-vad"),
  });
}

export async function downloadVoiceModel(
  state: MockClientState,
  host: MockClientHost,
  input: VoiceModelReferenceInput,
): Promise<VoiceRuntimeStatus> {
  const model = state.voiceModels.find((candidate) => candidate.id === input.modelId);
  if (model !== undefined) {
    if (model.kind === "stt") {
      const vad = state.voiceModels.find((candidate) => candidate.id === "silero-vad");
      if (vad !== undefined && vad.state !== "installed") {
        vad.state = "installed";
        vad.downloadedBytes = vad.sizeBytes;
        vad.installedPath = "C:\\Users\\demo\\.aster\\voice-models\\silero-vad";
      }
    }
    model.state = "downloading";
    model.downloadedBytes = Math.round(model.sizeBytes / 2);
    host.emitMockVoiceEvent({
      downloadedBytes: model.downloadedBytes,
      modelId: model.id,
      state: "downloading",
      totalBytes: model.sizeBytes,
      type: "download.progress",
    });
    await Promise.resolve();
    model.state = "installed";
    model.downloadedBytes = model.sizeBytes;
    model.installedPath = `C:\\Users\\demo\\.aster\\voice-models\\${model.id}`;
    host.emitMockVoiceEvent({
      downloadedBytes: model.sizeBytes,
      modelId: model.id,
      state: "installed",
      totalBytes: model.sizeBytes,
      type: "download.progress",
    });
    host.emitMockVoiceEvent({ models: structuredClone(state.voiceModels), type: "models.updated" });
  }
  return host.getVoiceStatus();
}

export function cancelVoiceDownload(
  state: MockClientState,
  host: MockClientHost,
  input: VoiceModelReferenceInput,
): Promise<VoiceRuntimeStatus> {
  const model = state.voiceModels.find((candidate) => candidate.id === input.modelId);
  if (model !== undefined && model.state === "downloading") {
    model.state = "not_installed";
    model.downloadedBytes = 0;
    host.emitMockVoiceEvent({ models: structuredClone(state.voiceModels), type: "models.updated" });
  }
  return host.getVoiceStatus();
}

export function deleteVoiceModel(
  state: MockClientState,
  host: MockClientHost,
  input: VoiceModelReferenceInput,
): Promise<VoiceRuntimeStatus> {
  const model = state.voiceModels.find((candidate) => candidate.id === input.modelId);
  if (model !== undefined) {
    model.state = "not_installed";
    model.downloadedBytes = 0;
    model.installedPath = null;
    host.emitMockVoiceEvent({ models: structuredClone(state.voiceModels), type: "models.updated" });
  }
  return host.getVoiceStatus();
}

export function importCustomVoiceModel(
  state: MockClientState,
  host: MockClientHost,
  input: VoiceCustomModelImportInput,
): Promise<VoiceRuntimeStatus | null> {
  const id = `custom-${input.kind}-${Date.now()}`;
  const displayName = input.name?.trim() || (input.kind === "tts" ? "自定义音色模型" : "自定义识别模型");
  const entry: VoiceModelCatalogEntry = {
    archiveType: "tar.bz2",
    description: `用户本地导入 · ${input.engine}`,
    downloadedBytes: 64_000_000,
    engine: input.engine === "auto" ? (input.kind === "tts" ? "vits" : "sense-voice") : input.engine,
    error: null,
    featured: true,
    id,
    installedPath: `C:\\Users\\demo\\.aster\\voice-models\\${id}`,
    kind: input.kind,
    languages: ["中文", "English"],
    name: displayName,
    recommended: false,
    sizeBytes: 64_000_000,
    source: "custom",
    ...(input.kind === "tts" ? { speakerCount: 1 } : {}),
    state: "installed",
    streaming: true,
    totalBytes: 64_000_000,
    voices:
      input.kind === "tts"
        ? [
            {
              description: "自定义导入音色",
              id: `${id}-default`,
              language: "bilingual",
              modelId: id,
              name: displayName,
              speakerId: 0,
            },
          ]
        : [],
  };
  state.voiceModels = [...state.voiceModels, entry];
  host.emitMockVoiceEvent({ models: structuredClone(state.voiceModels), type: "models.updated" });
  return host.getVoiceStatus();
}

export function startVoiceSession(
  state: MockClientState,
  host: MockClientHost,
): Promise<VoiceRuntimeStatus> {
  const hasModel = state.voiceModels.some((model) => model.state === "installed" && model.kind !== "vad");
  if (!hasModel) {
    return Promise.reject(new Error("尚未安装本地语音模型，请先在「设置 → 语音」下载模型。"));
  }
  state.voiceSessionActive = true;
  return host.getVoiceStatus();
}

export function stopVoiceSession(
  state: MockClientState,
  host: MockClientHost,
): Promise<VoiceRuntimeStatus> {
  state.voiceSessionActive = false;
  return host.getVoiceStatus();
}

export function pushVoiceAudio(input: VoiceAudioChunkInput): Promise<void> {
  void input;
  return Promise.resolve();
}

export function speakVoice(
  state: MockClientState,
  host: MockClientHost,
  input: VoiceSpeakInput,
): Promise<void> {
  if (input.epoch < state.voiceActiveTtsEpoch) return Promise.resolve();
  state.voiceSessionActive = true;
  const pcmBytes = new Uint8Array(64);
  const pcm16Base64 = btoa(String.fromCharCode(...pcmBytes));
  host.emitMockVoiceEvent({
    epoch: input.epoch,
    pcm16Base64,
    sampleRate: 24_000,
    sequence: input.sequence,
    text: input.text,
    type: "tts.audio",
  });
  host.emitMockVoiceEvent({ epoch: input.epoch, sequence: input.sequence, type: "tts.done" });
  return Promise.resolve();
}

export function cancelVoiceTts(state: MockClientState, input: VoiceCancelTtsInput): Promise<void> {
  state.voiceActiveTtsEpoch = Math.max(state.voiceActiveTtsEpoch, input.epoch);
  return Promise.resolve();
}

export function syncVoiceFloatingState(input: VoiceFloatingState): Promise<void> {
  void input;
  return Promise.resolve();
}

export function emitMockVoiceEvent(state: MockClientState, event: VoiceEvent): void {
  for (const listener of [...state.voiceListeners]) {
    listener(event);
  }
}

export function getBrowserConfiguration(state: MockClientState): Promise<BrowserConfiguration> {
  return Promise.resolve(structuredClone(state.browserConfiguration));
}

export function saveBrowserConfiguration(
  state: MockClientState,
  host: MockClientHost,
  input: BrowserConfiguration,
): Promise<BrowserConfiguration> {
  state.browserConfiguration = structuredClone(input);
  return host.getBrowserConfiguration();
}

export function revealBrowserPassword(input: BrowserPasswordReference): Promise<string | null> {
  void input;
  return Promise.resolve(null);
}

export function getBrowserSavedPasswords(): Promise<BrowserSavedPassword[]> {
  return Promise.resolve([]);
}

export function listScheduledTasks(state: MockClientState): Promise<ScheduledTask[]> {
  return Promise.resolve(structuredClone(state.scheduledTasks));
}

export function saveScheduledTask(
  state: MockClientState,
  raw: SaveScheduledTaskInput,
): Promise<ScheduledTask> {
  const input = saveScheduledTaskInputSchema.parse(raw);
  const previous = state.scheduledTasks.find((task) => task.id === input.id);
  const now = new Date().toISOString();
  const task: ScheduledTask = {
    ...input,
    id: previous?.id ?? crypto.randomUUID(),
    createdAt: previous?.createdAt ?? now,
    updatedAt: now,
    nextRunAt: input.enabled && input.recurrence.kind === "once" ? input.recurrence.at : null,
    executions: previous?.executions ?? [],
  };
  state.scheduledTasks = previous === undefined
    ? [...state.scheduledTasks, task]
    : state.scheduledTasks.map((item) => item.id === task.id ? task : item);
  return Promise.resolve(structuredClone(task));
}

export function deleteScheduledTask(
  state: MockClientState,
  input: ScheduledTaskReference,
): Promise<void> {
  state.scheduledTasks = state.scheduledTasks.filter((task) => task.id !== input.id);
  return Promise.resolve();
}

export function getCompanionState(state: MockClientState): Promise<CompanionStateSnapshot> {
  return Promise.resolve(structuredClone(state.companionState));
}

export function saveCompanion(
  state: MockClientState,
  input: SaveCompanionInput,
): Promise<CompanionProfile> {
  const now = new Date().toISOString();
  const existing = input.id === undefined ? undefined : state.companionState.companions.find((c) => c.id === input.id);
  const saved: CompanionProfile = {
    id: existing?.id ?? input.id ?? `companion-${crypto.randomUUID().slice(0, 8)}`,
    name: input.name,
    avatar: input.avatar,
    role: input.role,
    instructions: input.instructions,
    projectScope: input.projectScope,
    permissionMode: input.permissionMode,
    skillIds: input.skillIds,
    enabled: input.enabled,
    isDefault: existing?.isDefault ?? false,
    conversationId: existing?.conversationId ?? null,
    quotaCircuitOpen: existing?.quotaCircuitOpen ?? false,
    quotaPausedReason: existing?.quotaPausedReason ?? null,
    createdAt: existing?.createdAt ?? now,
    updatedAt: now,
  };
  state.companionState = {
    ...state.companionState,
    companions: existing === undefined
      ? [...state.companionState.companions, saved]
      : state.companionState.companions.map((c) => (c.id === saved.id ? saved : c)),
  };
  state.emitCompanionStateChanged();
  return Promise.resolve(structuredClone(saved));
}

export function deleteCompanion(
  state: MockClientState,
  input: CompanionReference,
): Promise<void> {
  state.companionState = {
    ...state.companionState,
    companions: state.companionState.companions.filter((c) => c.id !== input.id || c.isDefault),
    watchers: state.companionState.watchers.filter((w) => w.companionId !== input.id),
  };
  state.emitCompanionStateChanged();
  return Promise.resolve();
}

export async function ensureCompanionConversation(
  state: MockClientState,
  host: MockClientHost,
  input: CompanionReference,
): Promise<ConversationSummary> {
  const target = state.companionState.companions.find((c) => c.id === input.id);
  if (target === undefined) throw new Error("常驻机器人不存在。");
  if (target.conversationId !== null) {
    const existing = state.conversations.find((c) => c.id === target.conversationId && !c.isArchived);
    if (existing !== undefined) return structuredClone(existing);
  }
  const created = await host.createConversation({
    projectId: null,
    agent: {
      avatarIcon: target.avatar.kind === "icon" ? target.avatar.icon : null,
      id: target.id,
      instructions: target.instructions,
      isDefault: target.isDefault,
      name: target.name,
      role: target.role,
    },
  });
  const configured = await host.setConversationPermissionMode({
    conversationId: created.id,
    coordinationMode: target.permissionMode === "full_access" ? "parallel_queue" : "direct",
    permissionMode: target.permissionMode,
  });
  const renamed = await host.renameConversation({ conversationId: configured.id, title: target.name });
  state.companionState = {
    ...state.companionState,
    companions: state.companionState.companions.map((c) => (c.id === target.id ? { ...c, conversationId: renamed.id } : c)),
  };
  state.emitCompanionStateChanged();
  return renamed;
}

export function resumeCompanionQuota(
  state: MockClientState,
  input: CompanionReference,
): Promise<CompanionProfile> {
  const existing = state.companionState.companions.find((c) => c.id === input.id);
  if (existing === undefined) return Promise.reject(new Error("常驻机器人不存在。"));
  const updated: CompanionProfile = { ...existing, quotaCircuitOpen: false, quotaPausedReason: null };
  state.companionState = {
    ...state.companionState,
    companions: state.companionState.companions.map((c) => (c.id === input.id ? updated : c)),
    watchers: state.companionState.watchers.map((w) =>
      w.companionId === input.id && w.enabled ? { ...w, status: "listening", lastError: null } : w,
    ),
  };
  state.emitCompanionStateChanged();
  return Promise.resolve(structuredClone(updated));
}

export function saveCompanionWatcher(
  state: MockClientState,
  input: SaveCompanionWatcherInput,
): Promise<CompanionWatcher> {
  const existing = input.id === undefined ? undefined : state.companionState.watchers.find((w) => w.id === input.id);
  const saved: CompanionWatcher = {
    id: existing?.id ?? input.id ?? crypto.randomUUID(),
    companionId: input.companionId,
    name: input.name,
    enabled: input.enabled,
    trigger: input.trigger,
    promptTemplate: input.promptTemplate,
    projectId: input.projectId ?? null,
    status: input.enabled ? "listening" : "disabled",
    lastTriggeredAt: existing?.lastTriggeredAt ?? null,
    lastError: null,
    triggerCount: existing?.triggerCount ?? 0,
  };
  state.companionState = {
    ...state.companionState,
    watchers: existing === undefined
      ? [...state.companionState.watchers, saved]
      : state.companionState.watchers.map((w) => (w.id === saved.id ? saved : w)),
  };
  state.emitCompanionStateChanged();
  return Promise.resolve(structuredClone(saved));
}

export function deleteCompanionWatcher(
  state: MockClientState,
  input: CompanionWatcherReference,
): Promise<void> {
  state.companionState = {
    ...state.companionState,
    watchers: state.companionState.watchers.filter((w) => w.id !== input.id),
  };
  state.emitCompanionStateChanged();
  return Promise.resolve();
}

export async function triggerCompanionWatcher(
  state: MockClientState,
  host: MockClientHost,
  input: TriggerCompanionWatcherInput,
): Promise<void> {
  const watcher = state.companionState.watchers.find((w) => w.id === input.watcherId);
  if (watcher === undefined || !watcher.enabled) return;
  const conv = await host.ensureCompanionConversation({ id: watcher.companionId });
  state.companionState = {
    ...state.companionState,
    watchers: state.companionState.watchers.map((w) =>
      w.id === watcher.id ? { ...w, lastTriggeredAt: new Date().toISOString(), triggerCount: w.triggerCount + 1 } : w,
    ),
  };
  state.emitCompanionStateChanged();
  await host.sendConversationMessage({
    conversationId: conv.id,
    content: `[监听器触发 · ${watcher.name}] ${input.payload}`,
  });
}

export function saveMemoryConfiguration(
  state: MockClientState,
  input: MemoryPersonalizationConfiguration,
): Promise<MemoryPersonalizationConfiguration> {
  state.memoryConfiguration = structuredClone(input);
  state.emitMemoryStateChanged();
  return Promise.resolve(structuredClone(state.memoryConfiguration));
}

export function saveMemoryEntry(
  state: MockClientState,
  input: SaveMemoryEntryInput,
): Promise<MemoryEntry> {
  const now = new Date().toISOString();
  const companionId = input.scope === "companion" ? input.companionId ?? null : null;
  const existing = input.id === undefined
    ? state.memoryEntries.find(
        (item) =>
          item.scope === input.scope
          && item.companionId === companionId
          && item.content.toLocaleLowerCase() === input.content.trim().toLocaleLowerCase(),
      )
    : state.memoryEntries.find((item) => item.id === input.id);
  const saved: MemoryEntry = existing !== undefined
    ? {
        ...existing,
        category: input.category,
        content: input.content.trim(),
        pinned: input.pinned ?? existing.pinned,
        source: input.source ?? existing.source,
        updatedAt: now,
      }
    : {
        id: input.id ?? `mem_${crypto.randomUUID().slice(0, 8)}`,
        scope: input.scope,
        companionId,
        category: input.category,
        content: input.content.trim(),
        pinned: input.pinned ?? false,
        source: input.source ?? "manual",
        createdAt: now,
        updatedAt: now,
      };
  state.memoryEntries = existing !== undefined
    ? state.memoryEntries.map((item) => (item.id === saved.id ? saved : item))
    : [saved, ...state.memoryEntries];
  state.emitMemoryStateChanged();
  return Promise.resolve(structuredClone(saved));
}

export function deleteMemoryEntry(
  state: MockClientState,
  input: DeleteMemoryEntryInput,
): Promise<void> {
  state.memoryEntries = state.memoryEntries.filter((item) => item.id !== input.id);
  state.emitMemoryStateChanged();
  return Promise.resolve();
}

export function clearMemoryScope(
  state: MockClientState,
  input: ClearMemoryScopeInput,
): Promise<MemoryStateSnapshot> {
  const companionId = input.scope === "companion" ? input.companionId ?? null : null;
  state.memoryEntries = state.memoryEntries.filter(
    (item) => !(item.scope === input.scope && item.companionId === companionId),
  );
  const snapshot = state.buildMockMemorySnapshot();
  state.emitMemoryStateChanged();
  return Promise.resolve(snapshot);
}

export function consolidateMemory(
  state: MockClientState,
  input: ConsolidateMemoryInput,
): Promise<MemoryConsolidationResult> {
  const now = new Date().toISOString();
  const companionId = input.scope === "companion" ? input.companionId ?? null : null;
  const key = input.scope === "global" ? "global" : `companion:${companionId ?? ""}`;
  state.memoryConsolidatedAt.set(key, now);
  const snapshot = state.buildMockMemorySnapshot();
  state.emitMemoryStateChanged();
  return Promise.resolve({
    scope: input.scope,
    companionId,
    added: 0,
    updated: 0,
    removed: 0,
    summary: "已完成记忆梳理，当前暂无冲突条目。",
    consolidatedAt: now,
    snapshot,
  });
}

export function getTerminalConfiguration(state: MockClientState): Promise<TerminalConfiguration> {
  return Promise.resolve(structuredClone(state.terminalConfiguration));
}

export function saveTerminalConfiguration(
  state: MockClientState,
  host: MockClientHost,
  input: TerminalConfiguration,
): Promise<TerminalConfiguration> {
  state.terminalConfiguration = structuredClone(input);
  return host.getTerminalConfiguration();
}

export function getRuntimeInfo(state: MockClientState): Promise<RuntimeInfo> {
  return Promise.resolve({
    ...state.runtimeInfo,
    capabilities: { ...state.runtimeInfo.capabilities },
  });
}

export function getWindowState(state: MockClientState): Promise<WindowState> {
  return Promise.resolve({ ...state.windowState });
}
