import type {
  AcceptTeamWorkItemInput,
  AddTeamWorkItemCommentInput,
  AnswerUserQuestionInput,
  ApplicationSettings,
  ApplicationStorageLocation,
  ApproveToolChangeInput,
  BackgroundCommand,
  ConversationTerminal,
  RegisterConversationTerminalInput,
  StopConversationTerminalInput,
  BackgroundCommandOutput,
  BrowserConfiguration,
  BrowserPasswordReference,
  BrowserSavedPassword,
  CancelRunInput,
  CapabilitySet,
  ChatReference,
  ClearMemoryScopeInput,
  CompanionProfile,
  CompanionReference,
  CompanionStateSnapshot,
  CompanionWatcher,
  CompanionWatcherReference,
  ComputerAccessRequest,
  ComputerApplication,
  ComputerUseConfiguration,
  ComputerUseDriverInstallResult,
  ComputerUseStatus,
  ConfigurationWorkspaceDirectoryListing,
  ConfigurationWorkspaceEntry,
  ConfigurationWorkspaceFile,
  ConsolidateMemoryInput,
  ContextCompressionConfiguration,
  ConversationAttachment,
  ConversationAttachmentPreview,
  ConversationContextUsage,
  ConversationContextUsageInput,
  ConversationMessageSubmission,
  ConversationPendingMessage,
  ConversationReferenceInput,
  ConversationSearchInput,
  ConversationSearchResult,
  ConversationSummary,
  ConversationTaskList,
  ConversationTimelineItem,
  ConversationTimelinePage,
  ConversationTimelinePageInput,
  CreateConfigurationWorkspaceEntryInput,
  CreateConversationInput,
  CreatePluginTemplateInput,
  CreateProjectEntryInput,
  CreateSkillDocumentInput,
  CreateTeamInstanceInput,
  CustomWallpaperAsset,
  DeleteConfigurationWorkspaceEntryInput,
  DeleteCustomWallpaperInput,
  DeleteMemoryEntryInput,
  DeleteTeamWorkItemInput,
  DiscoverModelsInput,
  DiscoveredModel,
  EnsureTeamInstanceMemberConversationInput,
  EnsureTeamMemberConversationInput,
  ForkConversationInput,
  GetPluginDetailInput,
  GitReviewSnapshot,
  HtmlPreview,
  HtmlPreviewRequest,
  ImportConversationAttachmentBytesInput,
  InstallMarketplacePluginInput,
  InstallPluginFromGithubInput,
  IntegrationConfiguration,
  LinkTaskContextInput,
  ListComputerAccessRequestsInput,
  ListConfigurationWorkspaceEntriesInput,
  ListProjectEntriesInput,
  ListTaskContextsInput,
  ListTeamInstancesInput,
  ListTeamWorkItemsInput,
  LocalControlStatus,
  ManagedBrowserSession,
  ManagedBrowserSnapshot,
  MarkTeamChatReadInput,
  MemoryConsolidationResult,
  MemoryEntry,
  MemoryPersonalizationConfiguration,
  MemoryStateSnapshot,
  MergeTaskContextsInput,
  ModelCatalog,
  ModelConnectionTestResult,
  ModelRuntimeStatus,
  OfficeDocumentPreview,
  PendingConversationMessageReferenceInput,
  PluginCatalogEntry,
  PluginDetail,
  PluginMarketplaceItem,
  PluginUiEntryContent,
  PostTeamChatInput,
  ProjectDirectoryListing,
  ProjectEntry,
  ProjectFile,
  ProjectPreviewImage,
  ProjectReferenceInput,
  ProjectSummary,
  PublishTeamWorkItemInput,
  ReadBackgroundCommandInput,
  ReadConfigurationWorkspaceFileInput,
  ReadPluginUiEntryInput,
  ReadProjectFileInput,
  ReadProjectOfficePreviewInput,
  ReadTeamChatInput,
  RenameConversationInput,
  RenameProjectInput,
  RenameTeamInstanceInput,
  ReorderConversationsInput,
  ReorderPendingConversationMessagesInput,
  ReorderProjectsInput,
  ReorderTeamInstancesInput,
  ReplaceLatestConversationMessageInput,
  RemoveConversationAttachmentInput,
  RequestTeamWorkItemReworkInput,
  ResolveChatReferencesInput,
  RespondComputerAccessRequestInput,
  RunAccepted,
  RuntimeInfo,
  SaveCompanionInput,
  SaveCompanionWatcherInput,
  SystemEditor,
  SaveMemoryEntryInput,
  SaveModelConfigurationInput,
  SaveScheduledTaskInput,
  ScheduledTask,
  ScheduledTaskReference,
  SendConversationMessageInput,
  SetDefaultModelInput,
  SetPluginConfigInput,
  SetPluginEnabledInput,
  SetPluginPermissionsInput,
  SetProjectPinnedInput,
  SetProjectTeamsInNavigatorInput,
  SetTaskCompletionPolicyInput,
  SetTeamInstanceArchivedInput,
  SetConversationArchivedInput,
  SetConversationModelSelectionInput,
  SetConversationPermissionModeInput,
  SetConversationPinnedInput,
  SetConversationProjectInput,
  SkillDiscoveryResult,
  SkillDocument,
  SkillDocumentReferenceInput,
  SkillDocumentSaveInput,
  StopBackgroundCommandInput,
  SubmitTeamWorkItemInput,
  TaskCompletionPolicy,
  TaskContext,
  TaskContextDetail,
  TaskContextPage,
  TaskContextScope,
  TeamChatMember,
  TeamChatMessage,
  TeamChatPage,
  TeamCollaborationProjection,
  TeamInstanceReferenceInput,
  TeamNavigationSnapshot,
  TeamInstanceView,
  TeamMemberConversationView,
  TeamWorkItemExecutionView,
  TeamWorkItemView,
  TerminalConfiguration,
  TerminalSession,
  TerminalSessionOutput,
  TestModelConnectionInput,
  TriggerCompanionWatcherInput,
  UninstallPluginInput,
  UpdatePendingConversationMessageInput,
  UpdateTaskContextInput,
  UpdateTeamWorkItemInput,
  UpdateTeamWorkItemPermissionInput,
  UserQuestion,
  VoiceAudioChunkInput,
  VoiceCancelTtsInput,
  VoiceConfiguration,
  VoiceCustomModelImportInput,
  VoiceEvent,
  VoiceFloatingState,
  VoiceModelReferenceInput,
  VoiceRuntimeStatus,
  VoiceSpeakInput,
  WindowState,
  WriteConfigurationWorkspaceFileInput,
  WriteProjectFileInput,
} from "@agent/protocol";
import type {
  AgentClient,
  ApplicationSettingsListener,
  ConversationRunEventListener,
  VoiceEventListener,
  WindowStateListener,
} from "./agent-client.js";
import * as conversationOps from "./mock/conversation-ops.js";
import * as conversationRunOps from "./mock/conversation-run-ops.js";
import * as pluginOps from "./mock/plugin-ops.js";
import * as settingsOps from "./mock/settings-ops.js";
import { MockClientState, type MockClientHost } from "./mock/state.js";
import * as teamOps from "./mock/team-ops.js";
import * as workspaceOps from "./mock/workspace-ops.js";

/**
 * Browser fallback used before a desktop preload bridge is available. It is a
 * deterministic fixture, not a substitute for a persistent runtime.
 */
export class MockAgentClient implements AgentClient, MockClientHost {
  private readonly state: MockClientState;

  public constructor(runtimeInfo?: RuntimeInfo, windowState?: WindowState) {
    this.state = new MockClientState(runtimeInfo, windowState);
  }

  public conversationPlan(): Promise<import("@agent/protocol").ConversationPlan> {
    return Promise.reject(new Error("计划文档需要桌面客户端"));
  }
  public htmlPreview(input: HtmlPreviewRequest): Promise<HtmlPreview | null> { return workspaceOps.htmlPreview(input); }
  public addProject(): Promise<ProjectSummary | null> { return workspaceOps.addProject(); }
  public pickProjectDirectories(): Promise<string[]> { return workspaceOps.pickProjectDirectories(); }
  public createProject(): Promise<ProjectSummary> { return workspaceOps.createProject(); }
  public updateProject(): Promise<ProjectSummary> { return workspaceOps.updateProject(); }
  public createProjectEntry(input: CreateProjectEntryInput): Promise<ProjectEntry> { return workspaceOps.createProjectEntry(this.state, input); }
  public approveToolChange(input: ApproveToolChangeInput): Promise<void> { return conversationRunOps.approveToolChange(input); }
  public cancelRun(input: CancelRunInput): Promise<void> { return conversationRunOps.cancelRun(this.state, this, input); }
  public closeWindow(): Promise<void> { return Promise.reject(new Error("Window control is unavailable in the mock host.")); }
  public writeClipboardText(text: string): Promise<void> { return workspaceOps.writeClipboardText(text); }
  public createConversation(input: CreateConversationInput): Promise<ConversationSummary> { return conversationOps.createConversation(this.state, input); }
  public ensureTeamMemberConversation(input: EnsureTeamMemberConversationInput): Promise<TeamMemberConversationView> { return teamOps.ensureTeamMemberConversation(this.state, this, input); }
  public async listTeamNavigation(): Promise<TeamNavigationSnapshot> {
    const [instances, workItems] = await Promise.all([this.listTeamInstances({ includeArchived: false }), this.listTeamWorkItems({})]);
    return {
      instances,
      workItems: workItems
        .filter((item) => item.executionScope === "conversation" && item.sourceConversationId !== null)
        .map(({ executionScope, sourceConversationId, participantConversationIds }) => ({
          executionScope,
          sourceConversationId,
          participantConversationIds,
        })),
    };
  }
  public listTeamInstances(input: ListTeamInstancesInput): Promise<TeamInstanceView[]> { return teamOps.listTeamInstances(this.state, input); }
  public createTeamInstance(input: CreateTeamInstanceInput): Promise<TeamInstanceView> { return teamOps.createTeamInstance(this.state, this, input); }
  public renameTeamInstance(input: RenameTeamInstanceInput): Promise<TeamInstanceView> { return teamOps.renameTeamInstance(this.state, input); }
  public reorderTeamInstances(input: ReorderTeamInstancesInput): Promise<TeamInstanceView[]> { return teamOps.reorderTeamInstances(this.state, this, input); }
  public setTeamInstanceArchived(input: SetTeamInstanceArchivedInput): Promise<TeamInstanceView> { return teamOps.setTeamInstanceArchived(this.state, input); }
  public deleteTeamInstance(input: TeamInstanceReferenceInput): Promise<void> { return teamOps.deleteTeamInstance(this.state, input); }
  public ensureTeamInstanceMemberConversation(input: EnsureTeamInstanceMemberConversationInput): Promise<TeamMemberConversationView> { return teamOps.ensureTeamInstanceMemberConversation(this.state, input); }
  public forkConversation(input: ForkConversationInput): Promise<ConversationSummary> { return conversationOps.forkConversation(this.state, input); }
  public selectConversationWorkspace(): Promise<ConversationSummary | null> { return conversationOps.selectConversationWorkspace(); }
  public clearConversationWorkspace(): Promise<ConversationSummary> { return conversationOps.clearConversationWorkspace(); }
  public getConversationContextUsage(input: ConversationContextUsageInput): Promise<ConversationContextUsage> { return conversationOps.getConversationContextUsage(this.state, input); }
  public chooseConversationAttachments(): Promise<ConversationAttachment[]> { return conversationOps.chooseConversationAttachments(); }
  public importConversationAttachmentBytes(input: ImportConversationAttachmentBytesInput): Promise<ConversationAttachment[]> { return conversationOps.importConversationAttachmentBytes(input); }
  public readConversationAttachmentPreview(): Promise<ConversationAttachmentPreview> { return conversationOps.readConversationAttachmentPreview(); }
  public listDraftConversationAttachments(): Promise<ConversationAttachment[]> { return conversationOps.listDraftConversationAttachments(); }
  public removeConversationAttachment(input: RemoveConversationAttachmentInput): Promise<void> { return conversationOps.removeConversationAttachment(input); }
  public getConversationTaskList(input: ConversationReferenceInput): Promise<ConversationTaskList | null> { return conversationOps.getConversationTaskList(this.state, input); }
  public closeConversationTaskList(input: ConversationReferenceInput): Promise<void> { return conversationOps.closeConversationTaskList(this.state, input); }
  public deleteConversationTaskList(input: ConversationReferenceInput): Promise<void> { return conversationOps.deleteConversationTaskList(this.state, input); }
  public chooseSkillDirectory(): Promise<SkillDiscoveryResult | null> { return workspaceOps.chooseSkillDirectory(); }
  public createSkillDocument(input?: CreateSkillDocumentInput): Promise<SkillDocument> { return workspaceOps.createSkillDocument(this.state, input); }
  public discoverSkillDocuments(): Promise<SkillDiscoveryResult> { return workspaceOps.discoverSkillDocuments(this.state); }
  public createConfigurationWorkspaceEntry(input: CreateConfigurationWorkspaceEntryInput): Promise<ConfigurationWorkspaceEntry> { return workspaceOps.createConfigurationWorkspaceEntry(this.state, input); }
  public deleteConversationUndoable(input: ConversationReferenceInput): Promise<void> { return conversationOps.deleteConversationUndoable(this.state, input); }
  public restoreDeletedConversation(input: ConversationReferenceInput): Promise<void> { return conversationOps.restoreDeletedConversation(this.state, input); }
  public deleteConversation(input: ConversationReferenceInput): Promise<void> { return conversationOps.deleteConversation(this.state, input); }
  public deleteConfigurationWorkspaceEntry(input: DeleteConfigurationWorkspaceEntryInput): Promise<void> { return workspaceOps.deleteConfigurationWorkspaceEntry(this.state, input); }
  public discoverModels(input: DiscoverModelsInput): Promise<DiscoveredModel[]> { return settingsOps.discoverModels(input); }
  public testModelConnection(input: TestModelConnectionInput): Promise<ModelConnectionTestResult> { return settingsOps.testModelConnection(this.state, input); }
  public getCapabilities(): Promise<CapabilitySet> { return settingsOps.getCapabilities(this.state); }
  public getModelApiKey(providerId: string): Promise<string | null> { return settingsOps.getModelApiKey(this.state, providerId); }
  public deleteModelProvider(providerId: string): Promise<ModelRuntimeStatus> { return settingsOps.deleteModelProvider(this.state, this, providerId); }
  public getModelCatalog(): Promise<ModelCatalog> { return settingsOps.getModelCatalog(this.state); }
  public saveModelCatalog(catalog: ModelCatalog): Promise<ModelCatalog> { return settingsOps.saveModelCatalog(this.state, this, catalog); }
  public getModelStatus(): Promise<ModelRuntimeStatus> { return settingsOps.getModelStatus(this.state); }
  public getContextCompressionConfiguration(): Promise<ContextCompressionConfiguration> { return settingsOps.getContextCompressionConfiguration(this.state); }
  public getApplicationSettings(): Promise<ApplicationSettings> { return settingsOps.getApplicationSettings(this.state); }
  public listCustomWallpapers(): Promise<CustomWallpaperAsset[]> { return settingsOps.listCustomWallpapers(this.state); }
  public importCustomWallpaper(): Promise<CustomWallpaperAsset | null> { return settingsOps.importCustomWallpaper(this.state); }
  public deleteCustomWallpaper(input: DeleteCustomWallpaperInput): Promise<void> { return settingsOps.deleteCustomWallpaper(this.state, input); }
  public getLocalControlStatus(): Promise<LocalControlStatus> { return settingsOps.getLocalControlStatus(this.state); }
  public getApplicationStorageLocation(): Promise<ApplicationStorageLocation> { return settingsOps.getApplicationStorageLocation(this.state); }
  public chooseApplicationStorageLocation(): Promise<ApplicationStorageLocation | null> { return Promise.resolve(null); }
  public resetApplicationStorageLocation(): Promise<ApplicationStorageLocation> { return settingsOps.resetApplicationStorageLocation(this.state, this); }
  public getIntegrationConfiguration(): Promise<IntegrationConfiguration> { return settingsOps.getIntegrationConfiguration(this.state); }
  public getComputerUseConfiguration(): Promise<ComputerUseConfiguration> { return settingsOps.getComputerUseConfiguration(this.state); }
  public saveComputerUseConfiguration(input: ComputerUseConfiguration, baselineApplications?: ComputerApplication[]): Promise<ComputerUseConfiguration> { return settingsOps.saveComputerUseConfiguration(this.state, this, input, baselineApplications); }
  public chooseComputerApplication(): Promise<ComputerApplication | null> { return Promise.resolve(null); }
  public getComputerUseApplicationIcons(): Promise<Record<string, string | null>> { return Promise.resolve({}); }
  public controlPreview(_input: import("@agent/protocol").ControlPreviewRequest): Promise<import("@agent/protocol").ControlPreviewResult> { return Promise.resolve(_input.action === "windows" ? { windows: [] } : {}); }
  public getDisplayFrame(): Promise<null> { return Promise.resolve(null); }
  public getComputerUseStatus(): Promise<ComputerUseStatus> { return settingsOps.getComputerUseStatus(); }
  public startComputerUse(): Promise<ComputerUseStatus> { return Promise.reject(new Error("请在 Windows 桌面版使用电脑控制。")); }
  public stopComputerUse(): Promise<void> { return Promise.resolve(); }
  public listComputerUseAccessRequests(input: ListComputerAccessRequestsInput): Promise<ComputerAccessRequest[]> { return settingsOps.listComputerUseAccessRequests(input); }
  public respondComputerUseAccessRequest(input: RespondComputerAccessRequestInput): Promise<ComputerAccessRequest> { return settingsOps.respondComputerUseAccessRequest(input); }
  public openComputerUsePreview(): Promise<ComputerUseStatus> { return settingsOps.getComputerUseStatus(); }
  public returnComputerUseWindows(): Promise<ComputerUseStatus> { return settingsOps.getComputerUseStatus(); }
  public installComputerUseVirtualDisplayDriver(): Promise<ComputerUseDriverInstallResult> { return Promise.reject(new Error("请在 Windows 桌面版安装虚拟副屏驱动。")); }
  public getVoiceConfiguration(): Promise<VoiceConfiguration> { return settingsOps.getVoiceConfiguration(this.state); }
  public saveVoiceConfiguration(input: VoiceConfiguration): Promise<VoiceConfiguration> { return settingsOps.saveVoiceConfiguration(this.state, this, input); }
  public getVoiceStatus(): Promise<VoiceRuntimeStatus> { return settingsOps.getVoiceStatus(this.state); }
  public downloadVoiceModel(input: VoiceModelReferenceInput): Promise<VoiceRuntimeStatus> { return settingsOps.downloadVoiceModel(this.state, this, input); }
  public cancelVoiceDownload(input: VoiceModelReferenceInput): Promise<VoiceRuntimeStatus> { return settingsOps.cancelVoiceDownload(this.state, this, input); }
  public deleteVoiceModel(input: VoiceModelReferenceInput): Promise<VoiceRuntimeStatus> { return settingsOps.deleteVoiceModel(this.state, this, input); }
  public importVoiceModel(input: VoiceModelReferenceInput): Promise<VoiceRuntimeStatus | null> { return this.downloadVoiceModel(input); }
  public importCustomVoiceModel(input: VoiceCustomModelImportInput): Promise<VoiceRuntimeStatus | null> { return settingsOps.importCustomVoiceModel(this.state, this, input); }
  public startVoiceSession(): Promise<VoiceRuntimeStatus> { return settingsOps.startVoiceSession(this.state, this); }
  public stopVoiceSession(): Promise<VoiceRuntimeStatus> { return settingsOps.stopVoiceSession(this.state, this); }
  public pushVoiceAudio(input: VoiceAudioChunkInput): Promise<void> { return settingsOps.pushVoiceAudio(input); }
  public flushVoiceUtterance(): Promise<void> { return Promise.resolve(); }
  public speakVoice(input: VoiceSpeakInput): Promise<void> { return settingsOps.speakVoice(this.state, this, input); }
  public cancelVoiceTts(input: VoiceCancelTtsInput): Promise<void> { return settingsOps.cancelVoiceTts(this.state, input); }
  public syncVoiceFloatingState(input: VoiceFloatingState): Promise<void> { return settingsOps.syncVoiceFloatingState(input); }
  public onVoiceEvent(listener: VoiceEventListener): () => void { this.state.voiceListeners.add(listener); return () => this.state.voiceListeners.delete(listener); }
  public emitMockVoiceEvent(event: VoiceEvent): void { settingsOps.emitMockVoiceEvent(this.state, event); }
  public getBrowserConfiguration(): Promise<BrowserConfiguration> { return settingsOps.getBrowserConfiguration(this.state); }
  public chooseBrowserDownloadDirectory(): Promise<string | null> { return Promise.resolve(null); }
  public getBrowserDefaultDownloadDirectory(): Promise<string> { return Promise.resolve("C:\\Users\\demo\\Downloads"); }
  public getBrowserSavedPasswords(): Promise<BrowserSavedPassword[]> { return settingsOps.getBrowserSavedPasswords(); }
  public revealBrowserPassword(input: BrowserPasswordReference): Promise<string | null> { return settingsOps.revealBrowserPassword(input); }
  public clearBrowserData(): Promise<void> { return Promise.resolve(); }
  public listScheduledTasks(): Promise<ScheduledTask[]> { return settingsOps.listScheduledTasks(this.state); }
  public saveScheduledTask(raw: SaveScheduledTaskInput): Promise<ScheduledTask> { return settingsOps.saveScheduledTask(this.state, raw); }
  public deleteScheduledTask(input: ScheduledTaskReference): Promise<void> { return settingsOps.deleteScheduledTask(this.state, input); }
  public runScheduledTask(): Promise<ScheduledTask> { return Promise.reject(new Error("定时任务执行需要桌面环境。")); }
  public getCompanionState(): Promise<CompanionStateSnapshot> { return settingsOps.getCompanionState(this.state); }
  public saveCompanion(input: SaveCompanionInput): Promise<CompanionProfile> { return settingsOps.saveCompanion(this.state, input); }
  public deleteCompanion(input: CompanionReference): Promise<void> { return settingsOps.deleteCompanion(this.state, input); }
  public ensureCompanionConversation(input: CompanionReference): Promise<ConversationSummary> { return settingsOps.ensureCompanionConversation(this.state, this, input); }
  public resumeCompanionQuota(input: CompanionReference): Promise<CompanionProfile> { return settingsOps.resumeCompanionQuota(this.state, input); }
  public saveCompanionWatcher(input: SaveCompanionWatcherInput): Promise<CompanionWatcher> { return settingsOps.saveCompanionWatcher(this.state, input); }
  public deleteCompanionWatcher(input: CompanionWatcherReference): Promise<void> { return settingsOps.deleteCompanionWatcher(this.state, input); }
  public triggerCompanionWatcher(input: TriggerCompanionWatcherInput): Promise<void> { return settingsOps.triggerCompanionWatcher(this.state, this, input); }
  public onCompanionStateChanged(listener: (state: CompanionStateSnapshot) => void): () => void { this.state.companionListeners.add(listener); return () => this.state.companionListeners.delete(listener); }
  public getMemoryState(): Promise<MemoryStateSnapshot> { return Promise.resolve(this.state.buildMockMemorySnapshot()); }
  public saveMemoryConfiguration(input: MemoryPersonalizationConfiguration): Promise<MemoryPersonalizationConfiguration> { return settingsOps.saveMemoryConfiguration(this.state, input); }
  public saveMemoryEntry(input: SaveMemoryEntryInput): Promise<MemoryEntry> { return settingsOps.saveMemoryEntry(this.state, input); }
  public deleteMemoryEntry(input: DeleteMemoryEntryInput): Promise<void> { return settingsOps.deleteMemoryEntry(this.state, input); }
  public clearMemoryScope(input: ClearMemoryScopeInput): Promise<MemoryStateSnapshot> { return settingsOps.clearMemoryScope(this.state, input); }
  public consolidateMemory(input: ConsolidateMemoryInput): Promise<MemoryConsolidationResult> { return settingsOps.consolidateMemory(this.state, input); }
  public openMemoryDirectory(): Promise<void> { return Promise.resolve(); }
  public onMemoryStateChanged(listener: (state: MemoryStateSnapshot) => void): () => void { this.state.memoryListeners.add(listener); return () => this.state.memoryListeners.delete(listener); }
  public getTerminalConfiguration(): Promise<TerminalConfiguration> { return settingsOps.getTerminalConfiguration(this.state); }
  public getGitReviewSnapshot(): Promise<GitReviewSnapshot> { return workspaceOps.getGitReviewSnapshot(); }
  public getGitFileDiff(): Promise<never> { return workspaceOps.getGitFileDiff(); }
  public runGitOperation(): Promise<GitReviewSnapshot> { return workspaceOps.runGitOperation(); }
  public openTerminalSession(): Promise<TerminalSession> { return workspaceOps.openTerminalSession(); }
  public readTerminalSessionOutput(): Promise<TerminalSessionOutput> { return workspaceOps.readTerminalSessionOutput(); }
  public writeTerminalSession(): Promise<void> { return workspaceOps.writeTerminalSession(); }
  public resizeTerminalSession(): Promise<void> { return workspaceOps.resizeTerminalSession(); }
  public closeTerminalSession(): Promise<void> { return workspaceOps.closeTerminalSession(); }
  public onTerminalSessionEvent(): () => void { return () => undefined; }
  public confirmWorkspaceTerminalTabOpened(): Promise<void> { return Promise.resolve(); }
  public onWorkspaceTerminalTabOpenRequested(): () => void { return () => undefined; }
  public onWorkspaceTerminalTabCloseRequested(): () => void { return () => undefined; }
  public confirmWorkspaceBrowserTabOpened(): Promise<void> { return Promise.resolve(); }
  public onWorkspaceBrowserTabOpenRequested(): () => void { return () => undefined; }
  public onWorkspaceBrowserTabCloseRequested(): () => void { return () => undefined; }
  public onWorkspaceBrowserTabGroupsUpdated(): () => void { return () => undefined; }
  public openManagedBrowser(): Promise<ManagedBrowserSession> { return workspaceOps.openManagedBrowser(); }
  public navigateManagedBrowser(): Promise<void> { return workspaceOps.navigateManagedBrowser(); }
  public commandManagedBrowser(): Promise<void> { return workspaceOps.commandManagedBrowser(); }
  public captureManagedBrowser(): Promise<ManagedBrowserSnapshot> { return workspaceOps.captureManagedBrowser(); }
  public setManagedBrowserBounds(): Promise<void> { return workspaceOps.setManagedBrowserBounds(); }
  public closeManagedBrowser(): Promise<void> { return workspaceOps.closeManagedBrowser(); }
  public onManagedBrowserEvent(): () => void { return () => undefined; }
  public getRuntimeInfo(): Promise<RuntimeInfo> { return settingsOps.getRuntimeInfo(this.state); }
  public getWindowState(): Promise<WindowState> { return settingsOps.getWindowState(this.state); }
  public importSkillDocument(): Promise<SkillDocument | null> { return workspaceOps.importSkillDocument(); }
  public listConversationTimeline(input: ConversationReferenceInput): Promise<ConversationTimelineItem[]> { return conversationOps.listConversationTimeline(this.state, input); }
  public listConversationTimelinePage(input: ConversationTimelinePageInput): Promise<ConversationTimelinePage> { return conversationOps.listConversationTimelinePage(this, input); }
  public searchConversations(input: ConversationSearchInput): Promise<ConversationSearchResult[]> { return conversationOps.searchConversations(this.state, input); }
  public listConversationPendingMessages(input: ConversationReferenceInput): Promise<ConversationPendingMessage[]> { return conversationRunOps.listConversationPendingMessages(this.state, input); }
  public getConversationPendingQueuePaused(input: ConversationReferenceInput): Promise<boolean> { return conversationRunOps.getConversationPendingQueuePaused(this.state, input); }
  public setConversationPendingQueuePaused(input: ConversationReferenceInput & { paused: boolean }): Promise<boolean> { return conversationRunOps.setConversationPendingQueuePaused(this.state, input); }
  public markConversationResultViewed(input: ConversationReferenceInput): Promise<ConversationSummary> { return conversationOps.markConversationResultViewed(this.state, input); }
  public listUserQuestions(input: ConversationReferenceInput): Promise<UserQuestion[]> { return conversationOps.listUserQuestions(input); }
  public answerUserQuestion(input: AnswerUserQuestionInput): Promise<UserQuestion> { return conversationOps.answerUserQuestion(input); }
  public markUserQuestionViewed(input: { questionId: string }): Promise<UserQuestion> { return conversationOps.markUserQuestionViewed(input); }
  public listConversationTerminals(input: ConversationReferenceInput): Promise<ConversationTerminal[]> { void input; return Promise.resolve([]); }
  public registerConversationTerminal(input: RegisterConversationTerminalInput): Promise<ConversationTerminal> {
    return Promise.resolve({
      connectionKind: input.connectionKind ?? "local",
      context: input.sshTarget === undefined ? { kind: "local" } : { kind: "ssh_connecting", target: input.sshTarget },
      conversationId: input.conversationId,
      endedAt: null,
      name: input.name,
      presentation: input.presentation ?? "sidebar",
      projectId: input.projectId,
      shellLabel: input.shellLabel,
      startedAt: new Date().toISOString(),
      state: "active",
      terminalId: input.sessionId,
      ...(input.sshReconnectArgs === undefined ? {} : { sshReconnectArgs: input.sshReconnectArgs }),
    });
  }
  public stopConversationTerminal(input: StopConversationTerminalInput): Promise<void> { void input; return Promise.resolve(); }
  public listBackgroundCommands(input: ConversationReferenceInput): Promise<BackgroundCommand[]> { return conversationOps.listBackgroundCommands(input); }
  public readBackgroundCommand(input: ReadBackgroundCommandInput): Promise<BackgroundCommandOutput> { return conversationOps.readBackgroundCommand(input); }
  public stopBackgroundCommand(input: StopBackgroundCommandInput): Promise<BackgroundCommand> { return conversationOps.stopBackgroundCommand(input); }
  public listConversations(): Promise<ConversationSummary[]> { return conversationOps.listConversations(this.state); }
  public listConversationHierarchy(): Promise<ConversationSummary[]> { return conversationOps.listConversationHierarchy(this.state); }
  public listConversationForks(input: ConversationReferenceInput): Promise<ConversationSummary[]> { return conversationOps.listConversationForks(this.state, input); }
  public listProjectEntries(input: ListProjectEntriesInput): Promise<ProjectDirectoryListing> { return workspaceOps.listProjectEntries(this.state, input); }
  public listConfigurationWorkspaceEntries(input: ListConfigurationWorkspaceEntriesInput): Promise<ConfigurationWorkspaceDirectoryListing> { return workspaceOps.listConfigurationWorkspaceEntries(this.state, input); }
  public listProjects(): Promise<ProjectSummary[]> { return workspaceOps.listProjects(this.state); }
  public getTaskCompletionPolicy(input: TaskContextScope): Promise<TaskCompletionPolicy> { return teamOps.getTaskCompletionPolicy(this.state, input); }
  public setTaskCompletionPolicy(input: SetTaskCompletionPolicyInput): Promise<TaskCompletionPolicy> { return teamOps.setTaskCompletionPolicy(this.state, input); }
  public resolveChatReferences(input: ResolveChatReferencesInput): Promise<ChatReference[]> { return teamOps.resolveChatReferences(this.state, input); }
  public listTaskContexts(raw: ListTaskContextsInput): Promise<TaskContextPage> { return teamOps.listTaskContexts(this.state, raw); }
  public getTaskContext(input: { id: string; beforeSourceSequence?: number; limit?: number }): Promise<TaskContextDetail> { return teamOps.getTaskContext(this.state, input); }
  public updateTaskContext(raw: UpdateTaskContextInput): Promise<TaskContext> { return teamOps.updateTaskContext(this.state, this, raw); }
  public linkTaskContext(input: LinkTaskContextInput): Promise<void> { return teamOps.linkTaskContext(this.state, input); }
  public mergeTaskContexts(input: MergeTaskContextsInput): Promise<TaskContext> { return teamOps.mergeTaskContexts(this.state, this, input); }
  public getTeamChatCoordinationConversation(input: { teamInstanceId: string; agentId?: string }): Promise<ConversationSummary> { return teamOps.getTeamChatCoordinationConversation(this.state, this, input); }
  public getTeamChatMembers(input: { teamInstanceId: string }): Promise<TeamChatMember[]> { return teamOps.getTeamChatMembers(this.state, input); }
  public readTeamChat(input: ReadTeamChatInput): Promise<TeamChatPage> { return teamOps.readTeamChat(this.state, input); }
  public postTeamChat(raw: PostTeamChatInput): Promise<TeamChatMessage> { return teamOps.postTeamChat(this.state, this, raw); }
  public markTeamChatRead(input: MarkTeamChatReadInput): Promise<void> { return teamOps.markTeamChatRead(this.state, input); }
  public resumeTeamChatDelivery(input: { id: string }): Promise<void> { return teamOps.resumeTeamChatDelivery(this.state, input); }
  public cancelTeamChatDelivery(input: { id: string }): Promise<void> { return teamOps.cancelTeamChatDelivery(this.state, input); }
  public pauseTeamChat(input: { teamInstanceId: string }): Promise<void> { return teamOps.pauseTeamChat(this.state, this, input); }
  public listTeamWorkItems(input: ListTeamWorkItemsInput): Promise<TeamWorkItemView[]> { return teamOps.listTeamWorkItems(this.state, input); }
  public getTeamWorkItemExecution(workItemId: string): Promise<TeamWorkItemExecutionView> { return teamOps.getTeamWorkItemExecution(this.state, workItemId); }
  public getTeamCollaborationProjection(workItemId: string): Promise<TeamCollaborationProjection> { return teamOps.getTeamCollaborationProjection(this.state, workItemId); }
  public submitTeamWorkItem(input: SubmitTeamWorkItemInput): Promise<TeamWorkItemView> { return teamOps.submitTeamWorkItem(this.state, input); }
  public updateTeamWorkItem(input: UpdateTeamWorkItemInput): Promise<TeamWorkItemView> { return teamOps.updateTeamWorkItem(this.state, input); }
  public updateTeamWorkItemPermission(input: UpdateTeamWorkItemPermissionInput): Promise<TeamWorkItemView> { return teamOps.updateTeamWorkItemPermission(this.state, input); }
  public publishTeamWorkItem(input: PublishTeamWorkItemInput): Promise<TeamWorkItemView> { return teamOps.publishTeamWorkItem(this.state, input); }
  public requestTeamWorkItemRework(input: RequestTeamWorkItemReworkInput): Promise<TeamWorkItemView> { return teamOps.requestTeamWorkItemRework(this.state, input); }
  public deleteTeamWorkItem(input: DeleteTeamWorkItemInput): Promise<void> { return teamOps.deleteTeamWorkItem(this.state, input); }
  public addTeamWorkItemComment(input: AddTeamWorkItemCommentInput): Promise<TeamWorkItemView> { return teamOps.addTeamWorkItemComment(this.state, input); }
  public listPlugins(): Promise<PluginCatalogEntry[]> { return pluginOps.listPlugins(this.state); }
  public listMarketplacePlugins(): Promise<PluginMarketplaceItem[]> { return pluginOps.listMarketplacePlugins(); }
  public installMarketplacePlugin(input: InstallMarketplacePluginInput): Promise<PluginCatalogEntry> { return pluginOps.installMarketplacePlugin(this.state, this, input); }
  public reloadPlugins(): Promise<PluginCatalogEntry[]> { return pluginOps.reloadPlugins(this.state); }
  public setPluginEnabled(input: SetPluginEnabledInput): Promise<PluginCatalogEntry> { return pluginOps.setPluginEnabled(this.state, input); }
  public setPluginPermissions(input: SetPluginPermissionsInput): Promise<PluginCatalogEntry> { return pluginOps.setPluginPermissions(this.state, input); }
  public getPluginDetail(input: GetPluginDetailInput): Promise<PluginDetail> { return pluginOps.getPluginDetail(this.state, input); }
  public setPluginConfig(input: SetPluginConfigInput): Promise<PluginDetail> { return pluginOps.setPluginConfig(this.state, input); }
  public readPluginUiEntry(input: ReadPluginUiEntryInput): Promise<PluginUiEntryContent> { return pluginOps.readPluginUiEntry(input); }
  public openPluginDirectory(): Promise<void> { return pluginOps.openPluginDirectory(); }
  public createPluginTemplate(input: CreatePluginTemplateInput): Promise<PluginCatalogEntry> { return pluginOps.createPluginTemplate(this.state, input); }
  public installPluginFromGithub(input: InstallPluginFromGithubInput): Promise<PluginCatalogEntry> { return pluginOps.installPluginFromGithub(this.state, input); }
  public uninstallPlugin(input: UninstallPluginInput): Promise<void> { return pluginOps.uninstallPlugin(this.state, input); }
  public readProjectOfficePreview(input: ReadProjectOfficePreviewInput): Promise<OfficeDocumentPreview> { return workspaceOps.readProjectOfficePreview(input); }
  public acceptTeamWorkItem(input: AcceptTeamWorkItemInput): Promise<TeamWorkItemView> { return teamOps.acceptTeamWorkItem(this.state, input); }
  public readProjectDocumentBytes(input: ReadProjectFileInput): Promise<Uint8Array> {
    void input;
    return Promise.reject(new Error("文档字节读取需要桌面端。"));
  }
  public readProjectFile(input: ReadProjectFileInput): Promise<ProjectFile> { return workspaceOps.readProjectFile(this.state, input); }
  public writeProjectFile(input: WriteProjectFileInput): Promise<ProjectFile> { return workspaceOps.writeProjectFile(this.state, input); }
  public readProjectPreviewImage(): Promise<ProjectPreviewImage> { return workspaceOps.readProjectPreviewImage(); }
  public readConfigurationWorkspaceFile(input: ReadConfigurationWorkspaceFileInput): Promise<ConfigurationWorkspaceFile> { return workspaceOps.readConfigurationWorkspaceFile(this.state, input); }
  public minimizeWindow(): Promise<void> { return Promise.reject(new Error("Window control is unavailable in the mock host.")); }
  public onConversationRunEvent(listener: ConversationRunEventListener): () => void { this.state.conversationListeners.add(listener); return () => this.state.conversationListeners.delete(listener); }
  public onApplicationSettingsChanged(listener: ApplicationSettingsListener): () => void { this.state.applicationSettingsListeners.add(listener); return () => this.state.applicationSettingsListeners.delete(listener); }
  public onWindowStateChanged(listener: WindowStateListener): () => void { void listener; return () => undefined; }
  public renameConversation(input: RenameConversationInput): Promise<ConversationSummary> { return conversationOps.renameConversation(this.state, input); }
  public setConversationProject(input: SetConversationProjectInput): Promise<ConversationSummary> { return conversationOps.setConversationProject(this.state, input); }
  public setConversationModelSelection(input: SetConversationModelSelectionInput): Promise<ConversationSummary> { return conversationOps.setConversationModelSelection(this.state, input); }
  public setConversationPermissionMode(input: SetConversationPermissionModeInput): Promise<ConversationSummary> { return conversationOps.setConversationPermissionMode(this.state, input); }
  public renameProject(input: RenameProjectInput): Promise<ProjectSummary> { return workspaceOps.renameProject(this.state, input); }
  public reorderConversations(input: ReorderConversationsInput): Promise<ConversationSummary[]> { return conversationOps.reorderConversations(this.state, this, input); }
  public reorderProjects(input: ReorderProjectsInput): Promise<ProjectSummary[]> { return workspaceOps.reorderProjects(this.state, this, input); }
  public openProjectDirectory(): Promise<void> { return workspaceOps.openProjectDirectory(); }
  public revealProjectFileInFolder(): Promise<void> { return workspaceOps.revealProjectFileInFolder(); }
  public openProjectFileExternal(): Promise<void> { return workspaceOps.openProjectFileExternal(); }
  public listSystemEditors(): Promise<SystemEditor[]> { return workspaceOps.listSystemEditors(); }
  public openProjectFileWithEditor(): Promise<void> { return workspaceOps.openProjectFileWithEditor(); }
  public removeProject(input: ProjectReferenceInput): Promise<void> { return workspaceOps.removeProject(this.state, input); }
  public setConversationArchived(input: SetConversationArchivedInput): Promise<ConversationSummary> { return conversationOps.setConversationArchived(this.state, input); }
  public setConversationPinned(input: SetConversationPinnedInput): Promise<ConversationSummary> { return conversationOps.setConversationPinned(this.state, input); }
  public setProjectPinned(input: SetProjectPinnedInput): Promise<ProjectSummary> { return workspaceOps.setProjectPinned(this.state, input); }
  public setProjectTeamsInNavigator(input: SetProjectTeamsInNavigatorInput): Promise<ProjectSummary> { return workspaceOps.setProjectTeamsInNavigator(this.state, input); }
  public readSkillDocument(input: SkillDocumentReferenceInput): Promise<SkillDocument> { return workspaceOps.readSkillDocument(this.state, input); }
  public deleteSkillDocument(input: SkillDocumentReferenceInput): Promise<void> { return workspaceOps.deleteSkillDocument(this.state, input); }
  public sendConversationMessage(input: SendConversationMessageInput): Promise<ConversationMessageSubmission> { return conversationRunOps.sendConversationMessage(this.state, this, input); }
  public replaceLatestConversationMessage(input: ReplaceLatestConversationMessageInput): Promise<RunAccepted> { return conversationRunOps.replaceLatestConversationMessage(this.state, this, input); }
  public promoteConversationPendingMessage(input: PendingConversationMessageReferenceInput): Promise<ConversationPendingMessage[]> { return conversationRunOps.promoteConversationPendingMessage(this.state, input); }
  public deleteConversationPendingMessage(input: PendingConversationMessageReferenceInput): Promise<ConversationPendingMessage[]> { return conversationRunOps.deleteConversationPendingMessage(this.state, input); }
  public updateConversationPendingMessage(input: UpdatePendingConversationMessageInput): Promise<ConversationPendingMessage[]> { return conversationRunOps.updateConversationPendingMessage(this.state, input); }
  public reorderConversationPendingMessages(input: ReorderPendingConversationMessagesInput): Promise<ConversationPendingMessage[]> { return conversationRunOps.reorderConversationPendingMessages(this.state, input); }
  public saveModelConfiguration(input: SaveModelConfigurationInput): Promise<ModelRuntimeStatus> { return settingsOps.saveModelConfiguration(this.state, this, input); }
  public setDefaultModel(input: SetDefaultModelInput): Promise<ModelRuntimeStatus> { return settingsOps.setDefaultModel(this.state, this, input); }
  public saveContextCompressionConfiguration(input: ContextCompressionConfiguration): Promise<ContextCompressionConfiguration> { return settingsOps.saveContextCompressionConfiguration(this.state, this, input); }
  public saveApplicationSettings(input: ApplicationSettings): Promise<ApplicationSettings> { return settingsOps.saveApplicationSettings(this.state, this, input); }
  public saveIntegrationConfiguration(input: IntegrationConfiguration): Promise<IntegrationConfiguration> { return settingsOps.saveIntegrationConfiguration(this.state, this, input); }
  public saveBrowserConfiguration(input: BrowserConfiguration): Promise<BrowserConfiguration> { return settingsOps.saveBrowserConfiguration(this.state, this, input); }
  public saveTerminalConfiguration(input: TerminalConfiguration): Promise<TerminalConfiguration> { return settingsOps.saveTerminalConfiguration(this.state, this, input); }
  public saveSkillDocument(input: SkillDocumentSaveInput): Promise<SkillDocument> { return workspaceOps.saveSkillDocument(this.state, input); }
  public writeConfigurationWorkspaceFile(input: WriteConfigurationWorkspaceFileInput): Promise<ConfigurationWorkspaceFile> { return workspaceOps.writeConfigurationWorkspaceFile(this.state, input); }
  public toggleMaximizeWindow(): Promise<void> { return Promise.reject(new Error("Window control is unavailable in the mock host.")); }
  public syncWindowThemeAppearance(): Promise<void> { return Promise.resolve(); }
}
