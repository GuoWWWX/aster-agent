import {
  DEFAULT_APPLICATION_SETTINGS,
  DEFAULT_BROWSER_CONFIGURATION,
  DEFAULT_COMPUTER_USE_CONFIGURATION,
  DEFAULT_CONTEXT_COMPRESSION_CONFIGURATION,
  DEFAULT_MEMORY_PERSONALIZATION_CONFIGURATION,
  DEFAULT_MODEL_CATALOG,
  DEFAULT_TERMINAL_CONFIGURATION,
  DEFAULT_USAGE_TELEMETRY_CONFIG,
  DEFAULT_VOICE_CONFIGURATION,
  USAGE_TELEMETRY_CONFIG_SCHEMA,
  USAGE_TELEMETRY_PLUGIN_ID,
  type ApplicationSettings,
  type ApplicationStorageLocation,
  type BrowserConfiguration,
  type CompanionStateSnapshot,
  type ComputerUseConfiguration,
  type ContextCompressionConfiguration,
  type ConversationPendingMessage,
  type ConversationRunEvent,
  type ConversationSummary,
  type ConversationTaskList,
  type ConversationTimelineItem,
  type CustomWallpaperAsset,
  type IntegrationConfiguration,
  type McpServerConfiguration,
  type MemoryEntry,
  type MemoryPersonalizationConfiguration,
  type MemoryStateSnapshot,
  type ModelCatalog,
  type ModelProfile,
  type ModelRuntimeStatus,
  type PluginCatalogEntry,
  type PluginDetail,
  type ProjectEntry,
  type ProjectSummary,
  type RuntimeInfo,
  type ScheduledTask,
  type SkillDocument,
  type TaskContext,
  type TaskContextDetail,
  type TeamChatMessage,
  type TeamInstanceView,
  type TeamWorkItemEvent,
  type TeamWorkItemView,
  type TerminalConfiguration,
  type VoiceConfiguration,
  type VoiceEvent,
  type VoiceModelCatalogEntry,
  type WindowState,
} from "@agent/protocol";
import type {
  AgentClient,
  ApplicationSettingsListener,
  ConversationRunEventListener,
  VoiceEventListener,
} from "../agent-client.js";
import {
  DEFAULT_MOCK_STORAGE_LOCATION,
  DEFAULT_RUNTIME_INFO,
  DEFAULT_WINDOW_STATE,
  MOCK_ENTRIES_BY_DIRECTORY,
  MOCK_FILE_CONTENTS,
  MOCK_MODEL_STATUS,
  MOCK_PROJECT,
  createDefaultCompanionState,
  createDefaultMockPlugins,
  createDefaultVoiceModels,
} from "./fixtures.js";

export type MockRun = {
  conversationId: string;
  modelId: string;
  timeout: ReturnType<typeof setTimeout> | null;
};

export type MockConfigurationWorkspace = {
  directories: Set<string>;
  files: Map<string, string>;
};

/** Subset of AgentClient public methods invoked across domain handlers so subclass overrides still fire. */
export type MockClientHost = Pick<
  AgentClient,
  | "cancelRun"
  | "createConversation"
  | "downloadVoiceModel"
  | "ensureCompanionConversation"
  | "getApplicationSettings"
  | "getApplicationStorageLocation"
  | "getBrowserConfiguration"
  | "getComputerUseConfiguration"
  | "getContextCompressionConfiguration"
  | "getIntegrationConfiguration"
  | "getModelCatalog"
  | "getModelStatus"
  | "getTaskContext"
  | "getTeamChatMembers"
  | "getTerminalConfiguration"
  | "getVoiceConfiguration"
  | "getVoiceStatus"
  | "linkTaskContext"
  | "listConversationTimeline"
  | "listConversations"
  | "listMarketplacePlugins"
  | "listProjects"
  | "listTeamInstances"
  | "renameConversation"
  | "sendConversationMessage"
  | "setConversationPendingQueuePaused"
  | "setConversationPermissionMode"
> & {
  emitMockVoiceEvent(event: VoiceEvent): void;
};

export function createMockUuid(sequence: number): string {
  return `00000000-0000-4000-8000-${sequence.toString().padStart(12, "0")}`;
}

export function createConversationTitle(content: string): string {
  const title = Array.from(content.trim().replaceAll(/\s+/g, " ")).slice(0, 20).join("");
  return title.length > 0 ? title : "新会话";
}

export function resolveMockForkBoundary(
  timeline: readonly ConversationTimelineItem[],
  throughMessageId: string,
): number {
  const index = timeline.findIndex((item) => item.id === throughMessageId);
  const message = timeline[index];
  if (
    index < 0
    || message?.kind !== "message"
    || message.role !== "assistant"
    || message.status !== "completed"
  ) {
    throw new Error("A mock conversation can only be forked from a completed assistant message.");
  }
  return index;
}

export class MockClientState {
  public scheduledTasks: ScheduledTask[] = [];
  public companionState: CompanionStateSnapshot = createDefaultCompanionState();
  public readonly companionListeners = new Set<(state: CompanionStateSnapshot) => void>();
  public memoryConfiguration: MemoryPersonalizationConfiguration = structuredClone(
    DEFAULT_MEMORY_PERSONALIZATION_CONFIGURATION,
  );
  public memoryEntries: MemoryEntry[] = [];
  public readonly memoryConsolidatedAt = new Map<string, string>();
  public readonly memoryListeners = new Set<(state: MemoryStateSnapshot) => void>();
  public customWallpapers: CustomWallpaperAsset[] = [];
  public readonly activeRuns = new Map<string, MockRun>();
  public readonly conversationListeners = new Set<ConversationRunEventListener>();
  public readonly applicationSettingsListeners = new Set<ApplicationSettingsListener>();
  public readonly conversations: ConversationSummary[] = [];
  public readonly projectEntriesByDirectory = new Map<string, ProjectEntry[]>(
    Object.entries(MOCK_ENTRIES_BY_DIRECTORY).map(([directoryPath, entries]) => [
      directoryPath,
      entries.map((entry) => ({ ...entry })),
    ]),
  );
  public readonly projectFileContents = new Map<string, string>(
    Object.entries(MOCK_FILE_CONTENTS),
  );
  public project: ProjectSummary | null = { ...MOCK_PROJECT };
  public readonly conversationParents = new Map<string, string>();
  public readonly inheritedTimelines = new Map<string, ConversationTimelineItem[]>();
  public readonly timelines = new Map<string, ConversationTimelineItem[]>();
  public readonly pendingMessages = new Map<string, ConversationPendingMessage[]>();
  public readonly pendingQueuePaused = new Map<string, boolean>();
  public readonly taskLists = new Map<string, ConversationTaskList>();
  public readonly teamWorkItems: TeamWorkItemView[] = [];
  public readonly teamInstances: TeamInstanceView[] = [];
  public readonly pluginDetails = new Map<string, PluginDetail>();
  public plugins: PluginCatalogEntry[] = createDefaultMockPlugins();
  public readonly skillDocuments = new Map<string, SkillDocument>();
  public readonly configurationWorkspaces = new Map<string, MockConfigurationWorkspace>();
  public nextIdentifier = 1;
  public readonly runtimeInfo: RuntimeInfo;
  public modelStatus: ModelRuntimeStatus = { ...MOCK_MODEL_STATUS };
  public integrationConfiguration: IntegrationConfiguration = {
    mcpServers: [],
    skillDirectories: [],
    skills: [],
    version: 1,
  };
  public terminalConfiguration: TerminalConfiguration = structuredClone(
    DEFAULT_TERMINAL_CONFIGURATION,
  );
  public browserConfiguration: BrowserConfiguration = structuredClone(
    DEFAULT_BROWSER_CONFIGURATION,
  );
  public contextCompressionConfiguration: ContextCompressionConfiguration = structuredClone(
    DEFAULT_CONTEXT_COMPRESSION_CONFIGURATION,
  );
  public applicationSettings: ApplicationSettings = structuredClone(
    DEFAULT_APPLICATION_SETTINGS,
  );
  public applicationStorageLocation: ApplicationStorageLocation = structuredClone(
    DEFAULT_MOCK_STORAGE_LOCATION,
  );
  public readonly modelApiKeys = new Map<string, string>();
  public nextProviderIdentifier = 1;
  public readonly windowState: WindowState;
  public readonly undoDeletedIds = new Set<string>();
  public modelCatalog: ModelCatalog = structuredClone(DEFAULT_MODEL_CATALOG);
  public computerUseConfiguration: ComputerUseConfiguration = structuredClone(
    DEFAULT_COMPUTER_USE_CONFIGURATION,
  );
  public voiceConfiguration: VoiceConfiguration = structuredClone(DEFAULT_VOICE_CONFIGURATION);
  public readonly voiceListeners = new Set<VoiceEventListener>();
  public voiceSessionActive = false;
  public voiceActiveTtsEpoch = 0;
  public voiceModels: VoiceModelCatalogEntry[] = createDefaultVoiceModels();
  public directoryTasks: TaskContext[] = [];
  public readonly directorySources = new Map<string, TaskContextDetail["sources"]>();
  public readonly groupMessages: TeamChatMessage[] = [];
  public readonly pausedGroupIds = new Set<string>();
  public readonly groupRead = new Map<string, number>();
  public readonly taskCompletionPolicies = new Map<string, boolean>();
  public readonly coordinationConversations = new Map<string, string>();

  public constructor(
    runtimeInfo: RuntimeInfo = DEFAULT_RUNTIME_INFO,
    windowState: WindowState = DEFAULT_WINDOW_STATE,
  ) {
    this.runtimeInfo = {
      ...runtimeInfo,
      capabilities: { ...runtimeInfo.capabilities },
    };
    this.windowState = { ...windowState };
    this.pluginDetails.set(USAGE_TELEMETRY_PLUGIN_ID, {
      configSchema: [...USAGE_TELEMETRY_CONFIG_SCHEMA],
      configValues: { ...DEFAULT_USAGE_TELEMETRY_CONFIG },
      hasMainEntry: false,
      pluginId: USAGE_TELEMETRY_PLUGIN_ID,
      runtimeTools: [],
      screenshots: [],
    });
  }

  public createIdentifier(): string {
    const identifier = createMockUuid(this.nextIdentifier);
    this.nextIdentifier += 1;
    return identifier;
  }

  public createProviderIdentifier(): string {
    const identifier = `00000000-0000-4000-8000-${this.nextProviderIdentifier
      .toString()
      .padStart(12, "0")}`;
    this.nextProviderIdentifier += 1;
    return identifier;
  }

  public emitConversationRunEvent(event: ConversationRunEvent): void {
    for (const listener of this.conversationListeners) {
      listener(event);
    }
  }

  public emitCompanionStateChanged(): void {
    const copy = structuredClone(this.companionState);
    for (const listener of this.companionListeners) listener(copy);
  }

  public buildMockMemorySnapshot(): MemoryStateSnapshot {
    const scopes: MemoryStateSnapshot["scopes"] = [
      {
        scopeKey: "global",
        scope: "global",
        companionId: null,
        label: "全局个人记忆",
        filePath: "C:/mock-aster/memory/global.md",
        lastConsolidatedAt: this.memoryConsolidatedAt.get("global") ?? null,
        lastConsolidatedSequence: 0,
        entryCount: this.memoryEntries.filter((item) => item.scope === "global").length,
      },
      ...this.companionState.companions.map((companion) => {
        const key = `companion:${companion.id}`;
        return {
          scopeKey: key,
          scope: "companion" as const,
          companionId: companion.id,
          label: companion.name,
          filePath: `C:/mock-aster/memory/companions/${companion.id}.md`,
          lastConsolidatedAt: this.memoryConsolidatedAt.get(key) ?? null,
          lastConsolidatedSequence: 0,
          entryCount: this.memoryEntries.filter(
            (item) => item.scope === "companion" && item.companionId === companion.id,
          ).length,
        };
      }),
    ];
    return structuredClone({
      configuration: this.memoryConfiguration,
      entries: [...this.memoryEntries].sort(
        (a, b) => Number(b.pinned) - Number(a.pinned) || b.updatedAt.localeCompare(a.updatedAt),
      ),
      scopes,
      storageDirectory: "C:/mock-aster/memory",
    });
  }

  public emitMemoryStateChanged(): void {
    const snapshot = this.buildMockMemorySnapshot();
    for (const listener of this.memoryListeners) listener(structuredClone(snapshot));
  }

  public setModelConnectionStatus(
    providerId: string,
    modelId: string,
    connectionStatus: ModelProfile["connectionStatus"],
  ): void {
    const updatedAt = new Date().toISOString();
    this.modelStatus = {
      ...this.modelStatus,
      models: this.modelStatus.models.map((model) => (
        model.providerId === providerId && model.modelId === modelId
          ? {
              ...model,
              connectionStatus,
              connectionStatusUpdatedAt: updatedAt,
              ...(connectionStatus === "healthy" ? { lastSuccessfulAt: updatedAt } : {}),
            }
          : model
      )),
    };
  }

  public mutatePendingMessage(
    pendingMessageId: string,
    update: (message: ConversationPendingMessage) => ConversationPendingMessage,
  ): Promise<ConversationPendingMessage[]> {
    for (const [conversationId, pending] of this.pendingMessages) {
      const index = pending.findIndex((message) => message.id === pendingMessageId);
      if (index < 0) continue;
      const updated = pending.map((message, messageIndex) =>
        messageIndex === index ? update(message) : message
      );
      this.pendingMessages.set(conversationId, updated);
      this.emitConversationRunEvent({
        conversationId,
        pendingMessages: structuredClone(updated),
        type: "pending_messages.updated",
      });
      return Promise.resolve(structuredClone(updated));
    }
    return Promise.reject(new Error("The mock pending message is unavailable."));
  }

  public ensureMockMcpWorkspace(server: McpServerConfiguration): MockConfigurationWorkspace {
    const key = `mcp:${server.id}`;
    let workspace = this.configurationWorkspaces.get(key);
    if (workspace === undefined) {
      workspace = {
        directories: new Set(["", "scripts"]),
        files: new Map([["mcp.json", `${JSON.stringify(server, null, 2)}\n`]]),
      };
      this.configurationWorkspaces.set(key, workspace);
    }
    return workspace;
  }

  public appendTeamWorkItemEvent(
    item: TeamWorkItemView,
    type: TeamWorkItemEvent["type"],
    detail: string,
    createdAt: string = item.updatedAt,
  ): TeamWorkItemEvent {
    const nextSequence = this.teamWorkItems
      .filter((candidate) => candidate.teamId === item.teamId)
      .flatMap((candidate) => candidate.events)
      .reduce((sequence, event) => Math.max(sequence, event.sequence), 0) + 1;
    const event: TeamWorkItemEvent = {
      createdAt,
      detail,
      id: this.createIdentifier(),
      sequence: nextSequence,
      type,
    };
    item.events.push(event);
    return event;
  }
}
