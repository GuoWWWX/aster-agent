import { ControlPreviews } from "../computer-use/control-previews.js";
import { ControlSnapshots } from "../storage/control-snapshots.js";
import { app, type BrowserWindow, nativeImage, nativeTheme, net, Notification, shell } from "electron";
import path from "node:path";
import {
  ARCHIVED_CONVERSATION_RETENTION_DAYS,
  LOCAL_BROWSER_CDP_PLUGIN_ID,
  parseLocalBrowserCdpConfig,
  resolveMessageCodeBlock,
} from "@agent/protocol";
import { AgentRuntime } from "../agent/agent-runtime.js";
import { ConversationTitleGenerator } from "../agent/conversation-title-generator.js";
import { SYSTEM_SKILLS } from "../agent/prompts/prompt-assets.js";
import { SkillRuntime } from "../agent/skill-runtime.js";
import { ImageAnnotationService } from "../annotations/image-annotation-service.js";
import { CompanionController } from "../companions/companion-controller.js";
import { CompanionStore } from "../companions/companion-store.js";
import { createCompanionToolPlugin } from "../companions/companion-tool-plugin.js";
import {
  ComputerApplicationAccessService,
  loadComputerApplicationIconDataUrl,
} from "../computer-use/computer-application-access-service.js";
import { ComputerApplicationPermissions } from "../computer-use/computer-application-permissions.js";
import { createPlatformComputerController } from "../computer-use/computer-control-platform.js";
import type { DesktopComputerControlPort } from "../computer-use/computer-control-port.js";
import { ComputerUseTool } from "../computer-use/computer-use-tool.js";
import { ConversationControl } from "../control/conversation-control.js";
import { LocalControlRuntime } from "../control/local-control-runtime.js";
import { LocalControlServer } from "../control/local-control-server.js";
import { reportMainError, toMainAgentError } from "@agent/core";
import { MemoryConsolidator } from "../memory/memory-consolidator.js";
import { MemoryController } from "../memory/memory-controller.js";
import { MemoryStore } from "../memory/memory-store.js";
import { createMemoryToolPlugin } from "../memory/memory-tool-plugin.js";
import { ChatGptPlanAuth } from "../model/chatgpt-plan-auth.js";
import { ChatGptPlanStore } from "../model/chatgpt-plan-store.js";
import { AgentServer } from "../agent-server/agent-server.js";
import { ModelCatalogStore } from "../model/model-catalog-store.js";
import { ModelCredentialStore } from "../model/model-credential-store.js";
import { ModelGateway } from "../model/model-gateway.js";
import { OpenRouterAccountAuth } from "../model/openrouter-account-auth.js";
import { OpenRouterAccountStore } from "../model/openrouter-account-store.js";
import { createImageAnnotationToolPlugin } from "../plugins/annotations/image-annotation-tool-plugin.js";
import { BrowserToolPlugin } from "../plugins/browser-tool-plugin.js";
import { BUILTIN_TOOL_PLUGIN_IDS, createBuiltinToolPlugins } from "../plugins/builtin-tool-plugins.js";
import { ExternalCodePluginRuntime } from "../plugins/code-plugin-runtime.js";
import { createExternalCodeToolPlugin } from "../plugins/code-plugin-tool.js";
import { createLocalBrowserToolPlugin } from "../plugins/local-browser-tool-plugin.js";
import { createAppManualToolPlugin } from "../plugins/manual/app-manual-tool-plugin.js";
import { createMcpToolPlugin } from "../plugins/mcp-tool-plugin.js";
import { McpToolRuntime } from "../plugins/mcp-tool-runtime.js";
import { OfficeDocumentService } from "../plugins/office/office-document-service.js";
import { createOfficeToolPlugin } from "../plugins/office/office-tool-plugin.js";
import { PluginCatalog, migrateLegacyPluginSettings } from "../plugins/plugin-catalog.js";
import { PluginSkillSource } from "../plugins/plugin-skill-source.js";
import { PreviewLibraries } from "../preview/preview-libraries.js";
import { HtmlPreviewServer } from "../preview/html-preview-server.js";
import { PreviewInspector } from "../preview/preview-inspector.js";
import { ProjectRegistry } from "@agent/core";
import { ElectronOffscreenRenderer } from "../rendering/offscreen-html-renderer.js";
import { AgentScheduledTaskRunner } from "../schedules/agent-scheduled-task-runner.js";
import { ScheduledTaskController } from "../schedules/scheduled-task-controller.js";
import { ScheduledTaskStore } from "../schedules/scheduled-task-store.js";
import { ApplicationSettingsStore } from "../settings/application-settings-store.js";
import { BrowserConfigurationStore } from "../settings/browser-configuration-store.js";
import { BrowserPasswordStore } from "../settings/browser-password-store.js";
import { ComputerUseConfigurationStore } from "../settings/computer-use-configuration-store.js";
import { ConfigurationWorkspaceStore } from "../settings/configuration-workspace-store.js";
import { ContextCompressionConfigurationStore } from "../settings/context-compression-configuration-store.js";
import { IntegrationConfigurationStore } from "../settings/integration-configuration-store.js";
import { SettingsJsoncFile } from "../settings/settings-jsonc-file.js";
import { SkillDocumentStore } from "../settings/skill-document-store.js";
import { TerminalConfigurationStore } from "../settings/terminal-configuration-store.js";
import { VoiceConfigurationStore } from "../settings/voice-configuration-store.js";
import { WallpaperAssetStore } from "../settings/wallpaper-asset-store.js";
import { registerWallpaperProtocolHandler } from "../settings/wallpaper-protocol.js";
import { AgentDatabase } from "../storage/agent-database.js";
import { initializeAgentHome } from "@agent/core";
import { ApplicationStorageLocationStore } from "../storage/application-storage-location-store.js";
import { ConversationAttachmentStore } from "../storage/conversation-attachment-store.js";
import { ConversationDeletionService } from "../storage/conversation-deletion-service.js";
import { ConversationLifecycleService } from "../storage/conversation-lifecycle-service.js";
import { EventProjector } from "../storage/event-projector.js";
import { ConversationStartupIndex } from "../storage/conversation-startup-index.js";
import { backupLegacyTeamChatDatabase, TeamChatJournal } from "../storage/team-chat-journal.js";
import { ThreadLogLegacyImporter } from "../storage/thread-log-legacy-importer.js";
import { ThreadLogReader } from "../storage/thread-log-reader.js";
import { ThreadLog } from "../storage/thread-log.js";
import { ToolOutputStore } from "../storage/tool-output-store.js";
import { TeamWorkItemRuntime } from "../teams/team-work-item-runtime.js";
import { unpackedExecutablePath } from "../tools/bundled-executable-path.js";
import { GitReviewReader } from "../tools/git-review-reader.js";
import { HtmlPresentationTool, resolveHtmlPresentationSource } from "../tools/html-presentation-tool.js";
import { ProjectToolRegistry } from "../tools/project-tool-registry.js";
import { TerminalSessionController } from "../tools/terminal-session-controller.js";
import { TerminalTranscriptStore } from "../tools/terminal-transcript-store.js";
import { WorkspaceBrowserTabController } from "../tools/workspace-browser-tab-controller.js";
import { WorkspaceTerminalTabController } from "../tools/workspace-terminal-tab-controller.js";
import { WorkspaceTerminalTool } from "../tools/workspace-terminal-tool.js";
import { AppUpdateController } from "../updates/app-update-controller.js";
import { ResumableNsisUpdater } from "../updates/resumable-nsis-updater.js";
import { createVoiceCallToolPlugin } from "../voice/voice-call-tool.js";
import { VoiceRuntimeController } from "../voice/voice-runtime-controller.js";
import { ExternalBrowserController } from "../windows/external-browser/external-browser-controller.js";
import { ManagedBrowserController } from "../windows/managed-browser-controller.js";
import { ScreenAnnotationOverlayController } from "../windows/screen-annotation-overlay.js";
import { VirtualDisplayPreviewController } from "../windows/virtual-display-preview.js";

export type DesktopServices = {
  agentServer: AgentServer;
  appUpdates: AppUpdateController;
  localControl: LocalControlRuntime;
  conversationControl: ConversationControl;
  htmlPreviews: HtmlPreviewServer;
  scheduledTasks: ScheduledTaskController;
  companions: CompanionController;
  memory: MemoryController;
  agentRuntime: AgentRuntime;
  applicationStorageLocation: ApplicationStorageLocationStore;
  applicationSettings: ApplicationSettingsStore;
  browserConfiguration: BrowserConfigurationStore;
  computerUseConfiguration: ComputerUseConfigurationStore;
  computerAccess: ComputerApplicationAccessService;
  controlPreviews: ControlPreviews;
  computerUse: DesktopComputerControlPort;
  screenPresentation: ScreenAnnotationOverlayController;
  virtualDisplayPreview: VirtualDisplayPreviewController;
  attachments: ConversationAttachmentStore;
  conversationDeletion: ConversationDeletionService;
  conversationLifecycle: ConversationLifecycleService;
  modelCatalog: ModelCatalogStore;
  officeDocuments: OfficeDocumentService;
  pluginCatalog: PluginCatalog;
  mcpRuntime: McpToolRuntime;
  codePluginRuntime: ExternalCodePluginRuntime;
  credentials: ModelCredentialStore;
  database: AgentDatabase;
  eventProjector: EventProjector;
  conversationReads: ThreadLogReader;
  integrationConfiguration: IntegrationConfigurationStore;
  contextCompression: ContextCompressionConfigurationStore;
  gitReview: GitReviewReader;
  configurationWorkspaces: ConfigurationWorkspaceStore;
  skillDocuments: SkillDocumentStore;
  skillRuntime: SkillRuntime;
  terminalConfiguration: TerminalConfigurationStore;
  teamWorkItems: TeamWorkItemRuntime;
  terminalSessions: TerminalSessionController;
  wallpapers: WallpaperAssetStore;
  workspaceTerminalTabs: WorkspaceTerminalTabController;
  workspaceBrowserTabs: WorkspaceBrowserTabController;
  managedBrowser: ManagedBrowserController;
  projectRegistry: ProjectRegistry;
  threadLogLegacyImporter: ThreadLogLegacyImporter;
  tools: ProjectToolRegistry;
  voice: VoiceRuntimeController;
};

export type InitializeServicesOptions = {
  applicationStorageLocation: ApplicationStorageLocationStore;
  getMainWindow: () => BrowserWindow | undefined;
  legacyPackageUserDataPath: string;
  legacyUserDataPath: string;
  preferredStoragePath: string | undefined;
  reportUnhandledError: (reason: unknown, operation: string, details?: Record<string, unknown>) => void;
  sendConversationRunEvent: (event: unknown) => void;
};

export async function initializeServices({
  applicationStorageLocation,
  getMainWindow,
  legacyPackageUserDataPath,
  legacyUserDataPath,
  preferredStoragePath,
  reportUnhandledError,
  sendConversationRunEvent,
}: InitializeServicesOptions): Promise<DesktopServices> {
  const appUpdates: AppUpdateController = new AppUpdateController(
    new ResumableNsisUpdater((progress) => appUpdates.reportProgress(progress)),
    path.join(app.getPath("userData"), "update-downloads"),
    app.getVersion(),
    app.isPackaged && process.platform === "win32",
  );
  const agentHome = await initializeAgentHome({
    additionalLegacyRootPaths: [legacyPackageUserDataPath],
    environment: process.env,
    legacyRootPath: legacyUserDataPath,
    migrateLegacy: process.env.AGENT_HOME_SKIP_LEGACY_MIGRATION !== "1",
    ...(preferredStoragePath === undefined ? {} : { preferredPath: preferredStoragePath }),
  });
  const settings = new SettingsJsoncFile(agentHome.paths.settingsPath);
  settings.ensureFile();
  migrateLegacyPluginSettings(settings, agentHome.paths.databasePath);
  await backupLegacyTeamChatDatabase(agentHome.paths.databasePath);
  const conversationReads = new ThreadLogReader(
    unpackedExecutablePath(path.join(__dirname, "storage", "thread-log-reader-worker.cjs")),
  );
  const threadLog = new ThreadLog(agentHome.paths.conversationsPath, { reader: conversationReads });
  const database = new AgentDatabase(
    agentHome.paths.databasePath,
    new TeamChatJournal(path.join(agentHome.paths.rootPath, "team-chats")),
    threadLog.directories,
  );
  const pluginCatalog = new PluginCatalog(settings, agentHome.paths.pluginsPath);
  await pluginCatalog.synchronize();
  const credentials = new ModelCredentialStore(
    settings,
    agentHome.paths.credentialsPath,
    new ChatGptPlanAuth(
      new ChatGptPlanStore(path.join(agentHome.paths.rootPath, "chatgpt-authorization.json")),
      { openExternal: (url) => shell.openExternal(url) },
    ),
    new OpenRouterAccountAuth(
      new OpenRouterAccountStore(path.join(agentHome.paths.rootPath, "openrouter-authorization.json")),
      { openExternal: (url) => shell.openExternal(url) },
    ),
  );
  credentials.importFromEnvironment();
  credentials.pruneOrphanedChatGptProviders();
  const modelCatalog = new ModelCatalogStore(
    settings,
    agentHome.paths.modelCatalogPath,
  );
  modelCatalog.ensureFile();
  const projectRegistry = new ProjectRegistry(database, agentHome.paths.workspacesPath);
  const attachments = new ConversationAttachmentStore(database, projectRegistry, threadLog.directories);
  await attachments.migrateLegacyManagedRoots([
    agentHome.paths.conversationFilesPath,
    ...agentHome.legacyConversationFilesPaths,
  ]);
  const toolOutputStore = new ToolOutputStore(threadLog.directories);
  const eventProjector = new EventProjector(
    database,
    threadLog,
    (attachment) => attachments.resolveThreadLogPaths(attachment),
    conversationReads,
    new ConversationStartupIndex(path.join(agentHome.paths.rootPath, "conversation-index.sqlite")),
  );
  const conversationLifecycle = new ConversationLifecycleService(
    database,
    threadLog,
    eventProjector,
    credentials,
  );
  const threadLogLegacyImporter = new ThreadLogLegacyImporter(
    database,
    threadLog,
    eventProjector,
  );
  try {
    const alreadyFinalized = database.isJsonlConversationStorageFinalized();
    if (!alreadyFinalized) {
      threadLogLegacyImporter.recoverUnreadableConversationLogs();
      threadLogLegacyImporter.importMissingConversationLogs();
      database.activateVolatileConversationProjection();
    }
    eventProjector.projectAllConversationLogs({ releaseHistory: true });
    // A restored conversation can open a file or preview before its next agent turn.
    // Registration only restores authorization metadata; it does not create or copy files.
    for (const conversation of database.listConversationHierarchy()) {
      if (conversation.projectId === null && conversation.workspaceRootPath === null) {
        projectRegistry.registerDefaultConversationWorkspace(conversation.id);
      }
    }
    if (!alreadyFinalized) database.finalizeJsonlConversationStorage();
    for (const recovered of database.interruptRecoveredThreadLogRuns()) {
      threadLog.journal.record(recovered.conversationId, recovered.event,
        event => eventProjector.projectEvent(recovered.conversationId, event));
    }
    eventProjector.checkpointInactiveConversations();
    eventProjector.releaseInactiveConversationHistories();
  } catch (error) {
    reportMainError(
      toMainAgentError(error, { operation: "thread_log.startup_projection" }),
      error,
    );
    throw error;
  }
  const conversationDeletion = new ConversationDeletionService(
    database,
    attachments,
    projectRegistry,
    null,
    threadLog.journal,
    toolOutputStore,
  );
  await conversationDeletion.resumeIncompleteTasks();
  await conversationDeletion.deleteExpiredArchivedConversations(
    new Date(
      Date.now() - ARCHIVED_CONVERSATION_RETENTION_DAYS * 24 * 60 * 60 * 1_000,
    ).toISOString(),
  );
  for (const workspace of database.listConversationWorkspaces()) {
    try {
      await projectRegistry.mountConversationWorkspace(
        workspace.conversationId,
        workspace.rootPath,
      );
    } catch (error) {
      console.warn(
        `Conversation workspace could not be restored: ${workspace.rootPath}`,
        error,
      );
    }
  }
  const integrationConfiguration = new IntegrationConfigurationStore(
    settings,
    agentHome.paths.integrationSettingsPath,
  );
  const applicationSettings = new ApplicationSettingsStore(
    settings,
    agentHome.paths.applicationSettingsPath,
  );
  applicationSettings.ensureFile();
  const initialApplicationSettings = applicationSettings.getConfiguration();
  nativeTheme.themeSource = initialApplicationSettings.appearance.themeMode;
  database.syncTeamDirectory(initialApplicationSettings.agentDirectory);
  applicationSettings.onChanged((configuration) => {
    if (nativeTheme.themeSource !== configuration.appearance.themeMode) {
      nativeTheme.themeSource = configuration.appearance.themeMode;
    }
    database.syncTeamDirectory(configuration.agentDirectory);
  });
  const contextCompression = new ContextCompressionConfigurationStore(
    settings,
    agentHome.paths.contextCompressionSettingsPath,
  );
  contextCompression.ensureFile();
  const skillDocuments = new SkillDocumentStore(
    integrationConfiguration,
    agentHome.paths.skillsPath,
  );
  for (const content of SYSTEM_SKILLS) {
    try {
      skillDocuments.ensureManagedDocument(content);
    } catch (error) {
      console.warn("Built-in Skill could not be installed.", error);
    }
  }
  skillDocuments.discoverDocuments();
  const pluginSkillSource = new PluginSkillSource(pluginCatalog);
  const mcpRuntime = new McpToolRuntime(integrationConfiguration, pluginCatalog);
  const codePluginRuntime = new ExternalCodePluginRuntime(pluginCatalog);
  await codePluginRuntime.synchronize();
  void mcpRuntime.warmEnabledServers();
  pluginCatalog.onChanged(() => {
    pluginSkillSource.invalidate();
    mcpRuntime.invalidate();
    void mcpRuntime.warmEnabledServers();
    void codePluginRuntime.synchronize();
  });
  integrationConfiguration.onChanged(() => {
    mcpRuntime.invalidate();
    void mcpRuntime.warmEnabledServers();
  });
  const skillRuntime = new SkillRuntime(skillDocuments, integrationConfiguration, mcpRuntime, pluginSkillSource);
  const configurationWorkspaces = new ConfigurationWorkspaceStore(
    integrationConfiguration,
    agentHome.paths.mcpPath,
  );
  await configurationWorkspaces.synchronizeMcpDocuments(
    integrationConfiguration.getConfiguration(),
  );
  const terminalConfiguration = new TerminalConfigurationStore(
    settings,
    agentHome.paths.terminalSettingsPath,
  );
  const wallpapers = new WallpaperAssetStore(agentHome.paths.wallpapersPath);
  registerWallpaperProtocolHandler(wallpapers);
  const browserConfiguration = new BrowserConfigurationStore(
    settings,
    agentHome.paths.browserSettingsPath,
  );
  // Keep approval, workspace locks and the journal in one authority. Only
  // launch approved commands and model I/O across the private child channel.
  const agentServer = new AgentServer(unpackedExecutablePath(path.join(__dirname, "agent-server.cjs")));
  const tools = new ProjectToolRegistry(projectRegistry, terminalConfiguration, toolOutputStore, agentServer.launch);
  const gitReview = new GitReviewReader(projectRegistry);
  const terminalSessions = new TerminalSessionController(projectRegistry, terminalConfiguration);
  const workspaceTerminalTabs = new WorkspaceTerminalTabController();
  const workspaceBrowserTabs = new WorkspaceBrowserTabController();
  const previewLibrariesEnabled = () => pluginCatalog.isBuiltinEnabled("builtin.preview-libraries");
  const htmlPreviews = new HtmlPreviewServer(
    async (conversationId) => {
      const conversation = database.getConversation(conversationId);
      return (await projectRegistry.ensureWorkspaceRoot(conversation.projectId ?? conversation.id)).rootPath;
    },
    (conversationId, reference) => resolveMessageCodeBlock(
      eventProjector.listTimeline(conversationId).filter((item) => item.kind === "message"),
      reference,
    ),
    new PreviewLibraries(
      agentHome.paths.rootPath,
      previewLibrariesEnabled,
      (url, options) => net.fetch(url, options),
    ),
  );
  const managedBrowser = new ManagedBrowserController(
    getMainWindow,
    browserConfiguration,
    undefined,
    new BrowserPasswordStore(path.join(agentHome.paths.rootPath, "browser-passwords.json")),
  );
  const browserToolPlugin = new BrowserToolPlugin(managedBrowser, workspaceBrowserTabs);
  const externalBrowser = new ExternalBrowserController({
    onChromeApprovalPending: () => {
      if (Notification.isSupported()) new Notification({
        title: "Aster 正在等待 Chrome 连接",
        body: "请查看 Chrome 的远程调试请求，确认由你发起后再允许。",
        silent: true,
      }).show();
    },
    getConfig: () => parseLocalBrowserCdpConfig(pluginCatalog.getConfig(LOCAL_BROWSER_CDP_PLUGIN_ID)),
    profilesRootPath: path.join(agentHome.paths.rootPath, "local-browser-profiles"),
  });
  const localBrowserToolPlugin = createLocalBrowserToolPlugin({
    controller: externalBrowser,
    onBrowserWait: (event) => sendConversationRunEvent({ type: "browser.wait", ...event }),
    getConfig: () => parseLocalBrowserCdpConfig(pluginCatalog.getConfig(LOCAL_BROWSER_CDP_PLUGIN_ID)),
    isAvailable: () => pluginCatalog.isInstalledEnabled(LOCAL_BROWSER_CDP_PLUGIN_ID),
  });
  const offscreenRenderer = new ElectronOffscreenRenderer();
  const screenPresentation = new ScreenAnnotationOverlayController();
  const computerUseRef: { current: DesktopComputerControlPort | undefined } = { current: undefined };
  const virtualDisplayPreview = new VirtualDisplayPreviewController((action) => {
    if (action === "stop") {
      computerUseRef.current?.stop();
    } else if (action === "return_windows") {
      void computerUseRef.current?.returnWindows().catch(() => undefined);
    }
  });
  const computerUseConfiguration = new ComputerUseConfigurationStore(settings);
  const computerAccess = new ComputerApplicationAccessService({
    conversation: (id) => {
      try {
        return database.getConversation(id);
      } catch {
        return null;
      }
    },
    emit: sendConversationRunEvent,
    loadIcon: (executablePath) => loadComputerApplicationIconDataUrl(executablePath),
  });
  const computerPermissions = new ComputerApplicationPermissions(
    computerUseConfiguration,
    (application, signal, context) => computerAccess.request(application, signal, context),
  );
  const computerUse = createPlatformComputerController({
    configuration: computerUseConfiguration,
    permissions: computerPermissions,
    presentation: screenPresentation,
    preview: virtualDisplayPreview,
    resolveConversationTitle: (conversationId) => {
      try {
        return database.getConversation(conversationId).title;
      } catch {
        return null;
      }
    },
  });
  computerUseRef.current = computerUse;
  const controlPreviews = new ControlPreviews({
    timeline: eventProjector,
    snapshots: new ControlSnapshots(threadLog.directories, bytes => {
      const image = nativeImage.createFromBuffer(bytes);
      const { width, height } = image.getSize();
      if (image.isEmpty()) throw new Error("Empty control preview");
      const scale = Math.min(1, 756 / width, 756 / height);
      return (scale < 1 ? image.resize({ width: Math.max(1, Math.round(width * scale)) }) : image).toJPEG(75);
    }),
    releaseDisplayFeed: () => virtualDisplayPreview.releaseFeed(),
    computer: computerUse, browser: managedBrowser, local: externalBrowser, history: database,
    reveal: (conversationId, browserId, signal) => browserToolPlugin.reveal(conversationId, browserId, signal),
  });
  const computerUseTool = new ComputerUseTool(computerUse, computerUseConfiguration);
  pluginCatalog.onChanged(() => {
    if (!pluginCatalog.isBuiltinEnabled(BUILTIN_TOOL_PLUGIN_IDS.computerUse)) {
      computerUse.stop();
    }
    if (!pluginCatalog.isInstalledEnabled(LOCAL_BROWSER_CDP_PLUGIN_ID)) {
      externalBrowser.disconnect();
    }
  });
  const voice = new VoiceRuntimeController({
    modelCredentials: credentials,
    modelsRootPath: agentHome.paths.voiceModelsPath,
    voiceConfiguration: new VoiceConfigurationStore(settings),
  });
  const officeDocuments = new OfficeDocumentService(projectRegistry, offscreenRenderer);
  const imageAnnotationToolPlugin = createImageAnnotationToolPlugin(
    new ImageAnnotationService({
      projects: projectRegistry,
      attachments,
      renderer: offscreenRenderer,
    }),
  );
  const terminalTranscriptStore = new TerminalTranscriptStore(threadLog.directories);
  const workspaceTerminalTool = new WorkspaceTerminalTool(
    workspaceTerminalTabs,
    terminalSessions,
    tools,
    terminalTranscriptStore,
  );
  let companionController: CompanionController | null = null;
  let memoryController: MemoryController | null = null;
  let scheduledTaskController: ScheduledTaskController | null = null;
  const companionToolPlugin = createCompanionToolPlugin({
    getController: () => companionController,
    getScheduledTasks: () => scheduledTaskController,
    projects: projectRegistry,
  });
  const memoryToolPlugin = createMemoryToolPlugin({
    getCompanionByConversationId: (conversationId) =>
      companionController?.findCompanionByConversationId(conversationId) ?? null,
    getController: () => memoryController,
  });
  const externalCodeToolPlugin = createExternalCodeToolPlugin(codePluginRuntime, {
    resolveWorkspaceRoot: async (conversationId, projectId) => {
      if (projectId !== undefined) {
        return (await projectRegistry.ensureWorkspaceRoot(projectId)).rootPath;
      }
      if (!database.hasConversation(conversationId)) return null;
      const conversation = database.getConversation(conversationId);
      return (await projectRegistry.ensureWorkspaceRoot(conversation.projectId ?? conversationId)).rootPath;
    },
  });
  const builtinToolPlugins = createBuiltinToolPlugins({
    appManualToolPlugin: createAppManualToolPlugin({ pluginCatalog }),
    browserToolPlugin,
    computerUseTool,
    extraPlugins: [
      companionToolPlugin,
      memoryToolPlugin,
      imageAnnotationToolPlugin,
      localBrowserToolPlugin,
      externalCodeToolPlugin,
    ],
    isPluginEnabled: (pluginId) => pluginCatalog.isBuiltinEnabled(pluginId),
    mcpToolPlugin: createMcpToolPlugin(mcpRuntime),
    officeToolPlugin: createOfficeToolPlugin(officeDocuments),
    voiceToolPlugin: createVoiceCallToolPlugin(voice),
    workspaceTerminalTool,
  });
  await attachments.resumeCancelledPendingMessageAttachmentCleanup();
  eventProjector.releaseInactiveConversationHistories();

  const agentRuntime = new AgentRuntime(
    database,
    credentials,
    projectRegistry,
    tools,
    agentServer,
    undefined,
    contextCompression,
    null,
    attachments,
    {
      getConfiguration: () => applicationSettings.getConfiguration().agentDirectory,
    },
    skillRuntime,
    null,
    undefined,
    applicationSettings,
    threadLog,
    eventProjector,
    threadLogLegacyImporter,
    pluginCatalog,
    workspaceTerminalTabs,
    terminalSessions,
    null,
    {
      controlPreviews,
      generateTurnSummaries: true,
      progressiveToolDisclosure: true,
      toolOutputStore,
      toolPlugins: builtinToolPlugins,
      workspaceTerminalTool,
      companionBindingFor: (id) => companionController?.getConversationAgentBinding(id),
      memoryPromptFor: ({ conversationId, role, latestUserContent }) =>
        role === "team_coordinator"
          ? null
          : (memoryController?.buildPromptContext({
              companionId: companionController?.findCompanionByConversationId(conversationId)?.id ?? null,
              latestUserContent,
            }) ?? null),
    },
    conversationLifecycle,
    computerUseTool,
    new ConversationTitleGenerator(agentServer),
    new HtmlPresentationTool(
      async (conversationId) => {
        const conversation = database.getConversation(conversationId);
        return (await projectRegistry.ensureWorkspaceRoot(conversation.projectId ?? conversation.id)).rootPath;
      },
      new PreviewInspector(htmlPreviews, managedBrowser),
      (conversationId, reference) => resolveHtmlPresentationSource(
        database.listTimeline(conversationId).filter((item) => item.kind === "tool" || item.kind === "message"),
        reference,
      ),
      () => getMainWindow()?.getContentBounds() ?? { width: 1280, height: 800 },
      previewLibrariesEnabled,
    ),
  );
  const teamWorkItems = new TeamWorkItemRuntime(
    database,
    conversationLifecycle,
    agentRuntime,
    credentials,
    projectRegistry,
    { getConfiguration: () => applicationSettings.getConfiguration().agentDirectory },
  );
  agentRuntime.setTeamWorkItemDispatcher(teamWorkItems);
  applicationSettings.onChanged(() => {
    teamWorkItems.resumeQueued(sendConversationRunEvent);
  });
  database.blockInterruptedTeamWorkItems();

  const scheduledTasks = new ScheduledTaskController(
    new ScheduledTaskStore(path.join(agentHome.paths.rootPath, "scheduled-tasks.json")),
    new AgentScheduledTaskRunner(conversationLifecycle, agentRuntime, database, projectRegistry, applicationSettings),
    sendConversationRunEvent,
    (error) => reportMainError(toMainAgentError(error, { operation: "scheduled_task.execute" }), error),
  );
  scheduledTaskController = scheduledTasks;
  const companions = new CompanionController({
    store: new CompanionStore(path.join(agentHome.paths.rootPath, "companions.json")),
    database,
    lifecycle: conversationLifecycle,
    runtime: agentRuntime,
    projects: projectRegistry,
    credentials,
    emitConversationRunEvent: sendConversationRunEvent,
    reportError: (error) => reportMainError(toMainAgentError(error, { operation: "companion.execute" }), error),
  });
  companionController = companions;
  const memoryStore = new MemoryStore(path.join(agentHome.paths.rootPath, "memory"));
  const memoryConsolidator = new MemoryConsolidator({
    companions,
    credentials,
    database,
    modelGateway: new ModelGateway(agentServer),
    onMutated: () => memoryController?.emitChanged(),
    store: memoryStore,
  });
  const memory = new MemoryController(
    memoryStore,
    memoryConsolidator,
    () => companions.getState().companions,
    (error) => reportMainError(toMainAgentError(error, { operation: "memory.execute" }), error),
  );
  memoryController = memory;
  agentRuntime.setCompanionProjectAccessGuard((conversationId, projectId) =>
    companions.canAccessProject(conversationId, projectId),
  );
  const conversationControl = new ConversationControl(
    database, conversationLifecycle, agentRuntime, eventProjector, applicationSettings,
    teamWorkItems, sendConversationRunEvent, credentials, computerUse,
  );
  const localControl = new LocalControlRuntime({
    connectionPath: path.join(app.getPath("userData"), "local-control.json"),
    createServer: () => new LocalControlServer(
      (command) => conversationControl.execute(command),
      (error) => reportUnhandledError(error, "local_control.command"),
    ),
    envForced: process.env.ASTER_CONTROL_ENABLED === "1",
    onStarted: (connectionPath) => {
      console.log(`[local-control] connection file: ${connectionPath}`);
    },
    reportError: (error) => reportUnhandledError(error, "local_control.command"),
  });
  await localControl.sync(initialApplicationSettings.general.localControlEnabled);
  applicationSettings.onChanged((configuration) => {
    void localControl.sync(configuration.general.localControlEnabled).catch((error: unknown) => {
      reportUnhandledError(error, "local_control.toggle");
    });
  });
  return {
    agentServer,
    appUpdates,
    localControl,
    conversationControl,
    scheduledTasks,
    companions,
    memory,
    agentRuntime,
    applicationStorageLocation,
    applicationSettings,
    browserConfiguration,
    computerUseConfiguration,
    computerAccess,
    controlPreviews,
    computerUse,
    screenPresentation,
    virtualDisplayPreview,
    attachments,
    conversationDeletion,
    conversationLifecycle,
    credentials,
    contextCompression,
    gitReview,
    configurationWorkspaces,
    modelCatalog,
    officeDocuments,
    pluginCatalog,
    mcpRuntime,
    codePluginRuntime,
    database,
    eventProjector,
    integrationConfiguration,
    conversationReads,
    projectRegistry,
    threadLogLegacyImporter,
    skillDocuments,
    skillRuntime,
    terminalConfiguration,
    teamWorkItems,
    terminalSessions,
    wallpapers,
    workspaceTerminalTabs,
    workspaceBrowserTabs,
    managedBrowser,
    htmlPreviews,
    tools,
    voice,
  };
}
