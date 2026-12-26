import type { WindowThemeAppearanceInput } from "../core/window.js";
import type { ProviderAccountRequest, ProviderAccountResponse } from "../models/provider-accounts.js";
import type { TaskContextScope, TaskCompletionPolicy, SetTaskCompletionPolicyInput, ResolveChatReferencesInput, ChatReference, ListTaskContextsInput, TaskContextPage, TaskContextDetail, UpdateTaskContextInput, TaskContext, LinkTaskContextInput, MergeTaskContextsInput } from "../team/task-context.js";
import type { ChatGptConnection, ChatGptConnectResult } from "../models/chatgpt-plan.js";
import type { AppUpdateState } from "../core/app-update.js";
import type { ReadTeamChatInput, TeamChatPage, PostTeamChatInput, TeamChatMessage, TeamChatMember, MarkTeamChatReadInput } from "../team/team-chat.js";
import type { HtmlPreview, HtmlPreviewRequest } from "../conversation/html-preview.js";
import type { AnswerUserQuestionInput, UserQuestion } from "../conversation/user-question.js";
import type { BackgroundCommand, StopBackgroundCommandInput, BackgroundCommandOutput, ReadBackgroundCommandInput } from "../conversation/background-command.js";
import type { ScheduledTask, SaveScheduledTaskInput, ScheduledTaskReference } from "../team/scheduled-task.js";
import type {
  CompanionProfile,
  CompanionReference,
  CompanionStateSnapshot,
  CompanionWatcher,
  CompanionWatcherReference,
  SaveCompanionInput,
  SaveCompanionWatcherInput,
  TriggerCompanionWatcherInput,
} from "../team/companion.js";
import type {
  ClearMemoryScopeInput,
  ConsolidateMemoryInput,
  DeleteMemoryEntryInput,
  MemoryConsolidationResult,
  MemoryEntry,
  MemoryPersonalizationConfiguration,
  MemoryStateSnapshot,
  SaveMemoryEntryInput,
} from "../settings/memory.js";
import type {
  ApproveToolChangeInput,
  CancelRunInput,
  ConversationContextUsage,
  ConversationContextUsageInput,
  ConversationAttachment,
  ConversationAttachmentPreview,
  ConversationMessageSubmission,
  ConversationPendingMessage,
  ConversationReferenceInput,
  ConversationSearchInput,
  ConversationSearchResult,
  ForkConversationInput,
  ConversationRunEvent,
  ConversationSummary,
  ConversationTaskList,
  ConversationTimelineItem,
  ConversationTimelinePage,
  ConversationTimelinePageInput,
  CreateConversationInput,
  EnsureTeamMemberConversationInput,
  DiscoverModelsInput,
  DiscoveredModel,
  ModelConnectionTestResult,
  ModelRuntimeStatus,
  RenameConversationInput,
  ReorderConversationsInput,
  ReplaceLatestConversationMessageInput,
  RunAccepted,
  ImportConversationAttachmentBytesInput,
  RemoveConversationAttachmentInput,
  PendingConversationMessageReferenceInput,
  ReorderPendingConversationMessagesInput,
  ReadConversationAttachmentPreviewInput,
  SetConversationArchivedInput,
  SetConversationModelSelectionInput,
  SetConversationPermissionModeInput,
  SetConversationProjectInput,
  SetConversationPinnedInput,
  SetTeamCoordinatorInput,
  TeamMemberConversationView,
  SaveModelConfigurationInput,
  TestModelConnectionInput,
  SetDefaultModelInput,
  SendConversationMessageInput,
  SendTeamMessageInput,
  UpdatePendingConversationMessageInput
} from "../conversation/index.js";
import type {
  CreatePluginTemplateInput,
  GetPluginDetailInput,
  InstallMarketplacePluginInput,
  InstallPluginFromGithubInput,
  PluginCatalogEntry,
  PluginDetail,
  PluginMarketplaceItem,
  PluginUiEntryContent,
  ReadPluginUiEntryInput,
  SetPluginConfigInput,
  SetPluginEnabledInput,
  SetPluginPermissionsInput,
  UninstallPluginInput,
} from "../settings/plugin.js";
import type { ContextCompressionConfiguration } from "../conversation/context-compression.js";
import type { ApplicationSettings } from "../settings/application-settings.js";
import type {
  CustomWallpaperAsset,
  DeleteCustomWallpaperInput,
} from "../settings/wallpaper.js";
import type { ApplicationStorageLocation } from "../core/application-storage.js";
import type { ModelCatalog } from "../models/model-catalog.js";
import type {
  CreateProjectEntryInput,
  CreateProjectInput,
  ListProjectEntriesInput,
  OfficeDocumentPreview,
  OpenProjectFileWithEditorInput,
  ProjectDirectoryListing,
  ProjectEntry,
  ProjectFile,
  ProjectFileActionInput,
  ProjectPreviewImage,
  ProjectReferenceInput,
  ReadProjectFileInput,
  ReadProjectOfficePreviewInput,
  ReadProjectPreviewImageInput,
  RenameProjectInput,
  ReorderProjectsInput,
  SetProjectPinnedInput,
  SetProjectTeamsInNavigatorInput,
  ProjectSummary,
  SystemEditor,
  UpdateProjectInput,
  WriteProjectFileInput
} from "../workspace/project.js";
import type { RuntimeInfo } from "../core/runtime.js";
import type { LocalControlStatus } from "../workspace/local-control.js";
import type { WindowState } from "../core/window.js";
import type { IntegrationConfiguration } from "../settings/integration.js";
import type { BrowserConfiguration, BrowserSavedPassword, BrowserPasswordReference } from "../workspace/browser.js";
import type { TerminalConfiguration } from "../workspace/terminal.js";
import type {
  GitFileDiff,
  GitFileDiffInput,
  GitOperationInput,
  GitReviewInput,
  GitReviewSnapshot,
  ManagedBrowserBoundsInput,
  ManagedBrowserCommandInput,
  ManagedBrowserEvent,
  ManagedBrowserNavigateInput,
  ManagedBrowserOpenInput,
  ManagedBrowserReferenceInput,
  ManagedBrowserSession,
  ManagedBrowserSnapshot,
  TerminalSession,
  ConversationTerminal,
  RegisterConversationTerminalInput,
  StopConversationTerminalInput,
  TerminalSessionEvent,
  TerminalSessionOpenInput,
  TerminalSessionOutput,
  TerminalSessionOutputInput,
  TerminalSessionReferenceInput,
  TerminalSessionResizeInput,
  TerminalSessionWriteInput,
  WorkspaceTerminalTabOpenRequest,
  WorkspaceTerminalTabOpenedInput,
  WorkspaceTerminalTabCloseRequest,
  WorkspaceBrowserTabOpenRequest,
  WorkspaceBrowserTabOpenedInput,
  WorkspaceBrowserTabCloseRequest,
  WorkspaceBrowserTabGroupsSyncEvent,
} from "../workspace/developer-tools.js";
import type {
  ConfigurationWorkspaceDirectoryListing,
  ConfigurationWorkspaceEntry,
  ConfigurationWorkspaceFile,
  CreateConfigurationWorkspaceEntryInput,
  DeleteConfigurationWorkspaceEntryInput,
  ListConfigurationWorkspaceEntriesInput,
  ReadConfigurationWorkspaceFileInput,
  WriteConfigurationWorkspaceFileInput,
} from "../workspace/configuration-workspace.js";
import type {
  CreateSkillDocumentInput,
  SkillDocument,
  SkillDiscoveryResult,
  SkillDocumentReferenceInput,
  SkillDocumentSaveInput,
} from "../settings/skill-document.js";
import type {
  AddTeamWorkItemCommentInput,
  DeleteTeamWorkItemInput,
  GetTeamWorkItemExecutionInput,
  ListTeamWorkItemsInput,
  PublishTeamWorkItemInput,
  RequestTeamWorkItemReworkInput,
  SubmitTeamWorkItemInput,
  UpdateTeamWorkItemInput,
  UpdateTeamWorkItemPermissionInput,
  AcceptTeamWorkItemInput,
  TeamWorkItemExecutionView,
  TeamNavigationSnapshot,
  TeamWorkItemView,
} from "../team/team-work-item.js";
import type {
  GetTeamCollaborationProjectionInput,
  TeamCollaborationProjection,
} from "../team/team-collaboration.js";
import type {
  CreateTeamInstanceInput,
  EnsureTeamInstanceMemberConversationInput,
  ListTeamInstancesInput,
  RenameTeamInstanceInput,
  ReorderTeamInstancesInput,
  SetTeamInstanceArchivedInput,
  TeamInstanceReferenceInput,
  TeamInstanceView,
} from "../team/team-instance.js";

/**
 * The complete renderer-facing desktop surface for the initial application
 * shell. It deliberately exposes operations, not a generic IPC transport.
 */
export interface DesktopBridge {
  getAppUpdateState(): Promise<AppUpdateState>;
  checkAppUpdate(): Promise<AppUpdateState>;
  downloadAppUpdate(): Promise<AppUpdateState>;
  pauseAppUpdate(): Promise<AppUpdateState>;
  installAppUpdate(): Promise<AppUpdateState>;
  onAppUpdateChanged(listener: (state: AppUpdateState) => void): () => void;
  conversationPlan(input: import("../conversation/plan.js").ConversationPlanRequest): Promise<import("../conversation/plan.js").ConversationPlan>;
  htmlPreview(input: HtmlPreviewRequest): Promise<HtmlPreview | null>;
  listUserQuestions(input: ConversationReferenceInput): Promise<UserQuestion[]>;
  answerUserQuestion(input: AnswerUserQuestionInput): Promise<UserQuestion>;
  markUserQuestionViewed(input: { questionId: string }): Promise<UserQuestion>;
  listBackgroundCommands(input: ConversationReferenceInput): Promise<BackgroundCommand[]>;
  listConversationTerminals(input: ConversationReferenceInput): Promise<ConversationTerminal[]>;
  registerConversationTerminal(input: RegisterConversationTerminalInput): Promise<ConversationTerminal>;
  stopConversationTerminal(input: StopConversationTerminalInput): Promise<void>;
  readBackgroundCommand(input: ReadBackgroundCommandInput): Promise<BackgroundCommandOutput>;
  stopBackgroundCommand(input: StopBackgroundCommandInput): Promise<BackgroundCommand>;
  listScheduledTasks(): Promise<ScheduledTask[]>;
  saveScheduledTask(input: SaveScheduledTaskInput): Promise<ScheduledTask>;
  deleteScheduledTask(input: ScheduledTaskReference): Promise<void>;
  runScheduledTask(input: ScheduledTaskReference): Promise<ScheduledTask>;
  getCompanionState(): Promise<CompanionStateSnapshot>;
  saveCompanion(input: SaveCompanionInput): Promise<CompanionProfile>;
  deleteCompanion(input: CompanionReference): Promise<void>;
  ensureCompanionConversation(input: CompanionReference): Promise<ConversationSummary>;
  resumeCompanionQuota(input: CompanionReference): Promise<CompanionProfile>;
  saveCompanionWatcher(input: SaveCompanionWatcherInput): Promise<CompanionWatcher>;
  deleteCompanionWatcher(input: CompanionWatcherReference): Promise<void>;
  triggerCompanionWatcher(input: TriggerCompanionWatcherInput): Promise<void>;
  onCompanionStateChanged(listener: (state: CompanionStateSnapshot) => void): () => void;
  getMemoryState(): Promise<MemoryStateSnapshot>;
  saveMemoryConfiguration(
    input: MemoryPersonalizationConfiguration
  ): Promise<MemoryPersonalizationConfiguration>;
  saveMemoryEntry(input: SaveMemoryEntryInput): Promise<MemoryEntry>;
  deleteMemoryEntry(input: DeleteMemoryEntryInput): Promise<void>;
  clearMemoryScope(input: ClearMemoryScopeInput): Promise<MemoryStateSnapshot>;
  consolidateMemory(input: ConsolidateMemoryInput): Promise<MemoryConsolidationResult>;
  openMemoryDirectory(): Promise<void>;
  onMemoryStateChanged(listener: (state: MemoryStateSnapshot) => void): () => void;

  addProject(): Promise<ProjectSummary | null>;
  pickProjectDirectories(): Promise<string[]>;
  createProject(input: CreateProjectInput): Promise<ProjectSummary>;
  updateProject(input: UpdateProjectInput): Promise<ProjectSummary>;
  createProjectEntry(input: CreateProjectEntryInput): Promise<ProjectEntry>;
  createConfigurationWorkspaceEntry(
    input: CreateConfigurationWorkspaceEntryInput
  ): Promise<ConfigurationWorkspaceEntry>;
  approveToolChange(input: ApproveToolChangeInput): Promise<void>;
  cancelRun(input: CancelRunInput): Promise<void>;
  createConversation(input: CreateConversationInput): Promise<ConversationSummary>;
  selectConversationWorkspace(
    input: ConversationReferenceInput
  ): Promise<ConversationSummary | null>;
  clearConversationWorkspace(input: ConversationReferenceInput): Promise<ConversationSummary>;
  forkConversation(input: ForkConversationInput): Promise<ConversationSummary>;
  getConversationContextUsage(
    input: ConversationContextUsageInput
  ): Promise<ConversationContextUsage>;
  chooseConversationAttachments(
    input: ConversationReferenceInput
  ): Promise<ConversationAttachment[]>;
  importConversationAttachmentBytes(
    input: ImportConversationAttachmentBytesInput
  ): Promise<ConversationAttachment[]>;
  conversationImageFileAction(input: ReadConversationAttachmentPreviewInput & {
    action: "reveal" | "open" | "copyPath";
  }): Promise<void>;
  readConversationAttachmentPreview(
    input: ReadConversationAttachmentPreviewInput
  ): Promise<ConversationAttachmentPreview>;
  listDraftConversationAttachments(
    input: ConversationReferenceInput
  ): Promise<ConversationAttachment[]>;
  removeConversationAttachment(input: RemoveConversationAttachmentInput): Promise<void>;
  setTeamCoordinator(input: SetTeamCoordinatorInput): Promise<void>;
  ensureTeamMemberConversation(
    input: EnsureTeamMemberConversationInput
  ): Promise<TeamMemberConversationView>;
  listTeamNavigation(): Promise<TeamNavigationSnapshot>;
  listTeamInstances(input: ListTeamInstancesInput): Promise<TeamInstanceView[]>;
  createTeamInstance(input: CreateTeamInstanceInput): Promise<TeamInstanceView>;
  renameTeamInstance(input: RenameTeamInstanceInput): Promise<TeamInstanceView>;
  reorderTeamInstances(input: ReorderTeamInstancesInput): Promise<TeamInstanceView[]>;
  setTeamInstanceArchived(input: SetTeamInstanceArchivedInput): Promise<TeamInstanceView>;
  deleteTeamInstance(input: TeamInstanceReferenceInput): Promise<void>;
  ensureTeamInstanceMemberConversation(
    input: EnsureTeamInstanceMemberConversationInput,
  ): Promise<TeamMemberConversationView>;
  sendTeamMessage(input: SendTeamMessageInput): Promise<ConversationMessageSubmission>;
  getTaskCompletionPolicy(input: TaskContextScope): Promise<TaskCompletionPolicy>;
  setTaskCompletionPolicy(input: SetTaskCompletionPolicyInput): Promise<TaskCompletionPolicy>;
  resolveChatReferences(input: ResolveChatReferencesInput): Promise<ChatReference[]>;
  listTaskContexts(input: ListTaskContextsInput): Promise<TaskContextPage>;
  getTaskContext(input: { id: string; beforeSourceSequence?: number; limit?: number }): Promise<TaskContextDetail>;
  updateTaskContext(input: UpdateTaskContextInput): Promise<TaskContext>;
  linkTaskContext(input: LinkTaskContextInput): Promise<void>;
  mergeTaskContexts(input: MergeTaskContextsInput): Promise<TaskContext>;
  readTeamChat(input: ReadTeamChatInput): Promise<TeamChatPage>;
  postTeamChat(input: PostTeamChatInput): Promise<TeamChatMessage>;
  getTeamChatMembers(input: { teamInstanceId: string }): Promise<TeamChatMember[]>;
  getTeamChatCoordinationConversation(input: { teamInstanceId: string; agentId?: string }): Promise<ConversationSummary>;
  markTeamChatRead(input: MarkTeamChatReadInput): Promise<void>;
  resumeTeamChatDelivery(input: { id: string }): Promise<void>;
  cancelTeamChatDelivery(input: { id: string }): Promise<void>;
  pauseTeamChat(input: { teamInstanceId: string }): Promise<void>;
  listTeamWorkItems(input: ListTeamWorkItemsInput): Promise<TeamWorkItemView[]>;
  getTeamWorkItemExecution(
    input: GetTeamWorkItemExecutionInput,
  ): Promise<TeamWorkItemExecutionView>;
  getTeamCollaborationProjection(
    input: GetTeamCollaborationProjectionInput,
  ): Promise<TeamCollaborationProjection>;
  submitTeamWorkItem(input: SubmitTeamWorkItemInput): Promise<TeamWorkItemView>;
  updateTeamWorkItem(input: UpdateTeamWorkItemInput): Promise<TeamWorkItemView>;
  deleteTeamWorkItem(input: DeleteTeamWorkItemInput): Promise<void>;
  updateTeamWorkItemPermission(
    input: UpdateTeamWorkItemPermissionInput,
  ): Promise<TeamWorkItemView>;
  publishTeamWorkItem(input: PublishTeamWorkItemInput): Promise<TeamWorkItemView>;
  addTeamWorkItemComment(input: AddTeamWorkItemCommentInput): Promise<TeamWorkItemView>;
  requestTeamWorkItemRework(input: RequestTeamWorkItemReworkInput): Promise<TeamWorkItemView>;
  acceptTeamWorkItem(input: AcceptTeamWorkItemInput): Promise<TeamWorkItemView>;
  listPlugins(): Promise<PluginCatalogEntry[]>;
  listMarketplacePlugins(): Promise<PluginMarketplaceItem[]>;
  installMarketplacePlugin(input: InstallMarketplacePluginInput): Promise<PluginCatalogEntry>;
  reloadPlugins(): Promise<PluginCatalogEntry[]>;
  setPluginEnabled(input: SetPluginEnabledInput): Promise<PluginCatalogEntry>;
  setPluginPermissions(input: SetPluginPermissionsInput): Promise<PluginCatalogEntry>;
  getPluginDetail(input: GetPluginDetailInput): Promise<PluginDetail>;
  setPluginConfig(input: SetPluginConfigInput): Promise<PluginDetail>;
  readPluginUiEntry(input: ReadPluginUiEntryInput): Promise<PluginUiEntryContent>;
  getLocalControlStatus(): Promise<LocalControlStatus>;
  openPluginDirectory(): Promise<void>;
  createPluginTemplate(input: CreatePluginTemplateInput): Promise<PluginCatalogEntry>;
  installPluginFromGithub(input: InstallPluginFromGithubInput): Promise<PluginCatalogEntry>;
  uninstallPlugin(input: UninstallPluginInput): Promise<void>;
  getConversationTaskList(
    input: ConversationReferenceInput
  ): Promise<ConversationTaskList | null>;
  closeConversationTaskList(
    input: ConversationReferenceInput
  ): Promise<void>;
  deleteConversationTaskList(input: ConversationReferenceInput): Promise<void>;
  deleteConversation(input: ConversationReferenceInput): Promise<void>;
  deleteConversationUndoable(input: ConversationReferenceInput): Promise<void>;
  restoreDeletedConversation(input: ConversationReferenceInput): Promise<void>;
  deleteConfigurationWorkspaceEntry(
    input: DeleteConfigurationWorkspaceEntryInput
  ): Promise<void>;
  discoverModels(input: DiscoverModelsInput): Promise<DiscoveredModel[]>;
  providerAccounts(request: ProviderAccountRequest): Promise<ProviderAccountResponse>;
  listChatGptConnections(): Promise<ChatGptConnection[]>;
  connectChatGpt(providerId?: string): Promise<ChatGptConnectResult>;
  disconnectChatGpt(providerId: string): Promise<boolean>;
  syncChatGptModels(providerId: string): Promise<ModelRuntimeStatus>;
  testModelConnection(input: TestModelConnectionInput): Promise<ModelConnectionTestResult>;
  getModelApiKey(providerId: string): Promise<string | null>;
  getModelCatalog(): Promise<ModelCatalog>;
  saveModelCatalog(catalog: ModelCatalog): Promise<ModelCatalog>;
  getModelStatus(): Promise<ModelRuntimeStatus>;
  getContextCompressionConfiguration(): Promise<ContextCompressionConfiguration>;
  getApplicationSettings(): Promise<ApplicationSettings>;
  listCustomWallpapers(): Promise<CustomWallpaperAsset[]>;
  importCustomWallpaper(): Promise<CustomWallpaperAsset | null>;
  deleteCustomWallpaper(input: DeleteCustomWallpaperInput): Promise<void>;
  getApplicationStorageLocation(): Promise<ApplicationStorageLocation>;
  chooseApplicationStorageLocation(): Promise<ApplicationStorageLocation | null>;
  resetApplicationStorageLocation(): Promise<ApplicationStorageLocation>;
  getIntegrationConfiguration(): Promise<IntegrationConfiguration>;
  getBrowserConfiguration(): Promise<BrowserConfiguration>;
  getComputerUseConfiguration(): Promise<ComputerUseConfiguration>;
  saveComputerUseConfiguration(input: ComputerUseConfiguration, baselineApplications?: ComputerApplication[]): Promise<ComputerUseConfiguration>;
  chooseComputerApplication(): Promise<ComputerApplication | null>;
  getComputerUseApplicationIcons(): Promise<ComputerApplicationIcons>;
  getComputerUseStatus(): Promise<ComputerUseStatus>;
  controlPreview(input: import("../workspace/control-preview.js").ControlPreviewRequest): Promise<import("../workspace/control-preview.js").ControlPreviewResult>;
  getDisplayFrame(input: DisplayFrameRequest): Promise<DisplayFrame>;
  startComputerUse(): Promise<ComputerUseStatus>;
  stopComputerUse(): Promise<void>;
  listComputerUseAccessRequests(input: ListComputerAccessRequestsInput): Promise<ComputerAccessRequest[]>;
  respondComputerUseAccessRequest(input: RespondComputerAccessRequestInput): Promise<ComputerAccessRequest>;
  openComputerUsePreview(): Promise<ComputerUseStatus>;
  returnComputerUseWindows(): Promise<ComputerUseStatus>;
  installComputerUseVirtualDisplayDriver(): Promise<ComputerUseDriverInstallResult>;
  clearBrowserData(): Promise<void>;
  chooseBrowserDownloadDirectory(): Promise<string | null>;
  getBrowserDefaultDownloadDirectory(): Promise<string>;
  getBrowserSavedPasswords(): Promise<BrowserSavedPassword[]>;
  revealBrowserPassword(input: BrowserPasswordReference): Promise<string | null>;
  getTerminalConfiguration(): Promise<TerminalConfiguration>;
  getGitReviewSnapshot(input: GitReviewInput): Promise<GitReviewSnapshot>;
  getGitFileDiff(input: GitFileDiffInput): Promise<GitFileDiff>;
  runGitOperation(input: GitOperationInput): Promise<GitReviewSnapshot>;
  openTerminalSession(input: TerminalSessionOpenInput): Promise<TerminalSession>;
  readTerminalSessionOutput(input: TerminalSessionOutputInput): Promise<TerminalSessionOutput>;
  writeTerminalSession(input: TerminalSessionWriteInput): Promise<void>;
  resizeTerminalSession(input: TerminalSessionResizeInput): Promise<void>;
  closeTerminalSession(input: TerminalSessionReferenceInput): Promise<void>;
  onTerminalSessionEvent(listener: (event: TerminalSessionEvent) => void): () => void;
  confirmWorkspaceTerminalTabOpened(input: WorkspaceTerminalTabOpenedInput): Promise<void>;
  onWorkspaceTerminalTabOpenRequested(
    listener: (request: WorkspaceTerminalTabOpenRequest) => void,
  ): () => void;
  onWorkspaceTerminalTabCloseRequested(
    listener: (request: WorkspaceTerminalTabCloseRequest) => void,
  ): () => void;
  confirmWorkspaceBrowserTabOpened(input: WorkspaceBrowserTabOpenedInput): Promise<void>;
  onWorkspaceBrowserTabOpenRequested(
    listener: (request: WorkspaceBrowserTabOpenRequest) => void,
  ): () => void;
  onWorkspaceBrowserTabCloseRequested(
    listener: (request: WorkspaceBrowserTabCloseRequest) => void,
  ): () => void;
  onWorkspaceBrowserTabGroupsUpdated(
    listener: (event: WorkspaceBrowserTabGroupsSyncEvent) => void,
  ): () => void;
  openManagedBrowser(input: ManagedBrowserOpenInput): Promise<ManagedBrowserSession>;
  navigateManagedBrowser(input: ManagedBrowserNavigateInput): Promise<void>;
  commandManagedBrowser(input: ManagedBrowserCommandInput): Promise<void>;
  captureManagedBrowser(input: ManagedBrowserReferenceInput): Promise<ManagedBrowserSnapshot>;
  setManagedBrowserBounds(input: ManagedBrowserBoundsInput): Promise<void>;
  closeManagedBrowser(input: ManagedBrowserReferenceInput): Promise<void>;
  onManagedBrowserEvent(listener: (event: ManagedBrowserEvent) => void): () => void;
  getRuntimeInfo(): Promise<RuntimeInfo>;
  getWindowState(): Promise<WindowState>;
  listProjectEntries(input: ListProjectEntriesInput): Promise<ProjectDirectoryListing>;
  listConfigurationWorkspaceEntries(
    input: ListConfigurationWorkspaceEntriesInput
  ): Promise<ConfigurationWorkspaceDirectoryListing>;
  listProjects(): Promise<ProjectSummary[]>;
  listConversationTimeline(
    input: ConversationReferenceInput
  ): Promise<ConversationTimelineItem[]>;
  listConversationTimelinePage(
    input: ConversationTimelinePageInput
  ): Promise<ConversationTimelinePage>;
  searchConversations(input: ConversationSearchInput): Promise<ConversationSearchResult[]>;
  listConversationPendingMessages(
    input: ConversationReferenceInput
  ): Promise<ConversationPendingMessage[]>;
  getConversationPendingQueuePaused(input: ConversationReferenceInput): Promise<boolean>;
  setConversationPendingQueuePaused(input: ConversationReferenceInput & { paused: boolean }): Promise<boolean>;
  listConversations(): Promise<ConversationSummary[]>;
  listConversationHierarchy(): Promise<ConversationSummary[]>;
  listConversationForks(input: ConversationReferenceInput): Promise<ConversationSummary[]>;
  markConversationResultViewed(
    input: ConversationReferenceInput
  ): Promise<ConversationSummary>;
  readProjectDocumentBytes(input: ReadProjectFileInput): Promise<Uint8Array>;
  readProjectFile(input: ReadProjectFileInput): Promise<ProjectFile>;
  writeProjectFile(input: WriteProjectFileInput): Promise<ProjectFile>;
  readProjectPreviewImage(input: ReadProjectPreviewImageInput): Promise<ProjectPreviewImage>;
  readProjectOfficePreview(input: ReadProjectOfficePreviewInput): Promise<OfficeDocumentPreview>;
  revealProjectFileInFolder(input: ProjectFileActionInput): Promise<void>;
  openProjectFileExternal(input: ProjectFileActionInput): Promise<void>;
  listSystemEditors(): Promise<SystemEditor[]>;
  openProjectFileWithEditor(input: OpenProjectFileWithEditorInput): Promise<void>;
  readConfigurationWorkspaceFile(
    input: ReadConfigurationWorkspaceFileInput
  ): Promise<ConfigurationWorkspaceFile>;
  removeProject(input: ProjectReferenceInput): Promise<void>;
  openProjectDirectory(input: ProjectReferenceInput): Promise<void>;
  minimizeWindow(): Promise<void>;
  onConversationRunEvent(listener: (event: ConversationRunEvent) => void): () => void;
  setConversationStreamSubscriptions(conversationIds: readonly string[]): Promise<void>;
  onApplicationSettingsChanged(listener: (settings: ApplicationSettings) => void): () => void;
  toggleMaximizeWindow(): Promise<void>;
  closeWindow(): Promise<void>;
  syncWindowThemeAppearance(input: WindowThemeAppearanceInput): Promise<void>;
  writeClipboardText(text: string): Promise<void>;
  renameConversation(input: RenameConversationInput): Promise<ConversationSummary>;
  reorderConversations(input: ReorderConversationsInput): Promise<ConversationSummary[]>;
  renameProject(input: RenameProjectInput): Promise<ProjectSummary>;
  reorderProjects(input: ReorderProjectsInput): Promise<ProjectSummary[]>;
  setProjectPinned(input: SetProjectPinnedInput): Promise<ProjectSummary>;
  setProjectTeamsInNavigator(
    input: SetProjectTeamsInNavigatorInput
  ): Promise<ProjectSummary>;
  setConversationArchived(input: SetConversationArchivedInput): Promise<ConversationSummary>;
  setConversationModelSelection(
    input: SetConversationModelSelectionInput
  ): Promise<ConversationSummary>;
  setConversationPermissionMode(
    input: SetConversationPermissionModeInput
  ): Promise<ConversationSummary>;
  setConversationProject(input: SetConversationProjectInput): Promise<ConversationSummary>;
  setConversationPinned(input: SetConversationPinnedInput): Promise<ConversationSummary>;
  sendConversationMessage(input: SendConversationMessageInput): Promise<ConversationMessageSubmission>;
  replaceLatestConversationMessage(
    input: ReplaceLatestConversationMessageInput
  ): Promise<RunAccepted>;
  promoteConversationPendingMessage(
    input: PendingConversationMessageReferenceInput
  ): Promise<ConversationPendingMessage[]>;
  deleteConversationPendingMessage(
    input: PendingConversationMessageReferenceInput
  ): Promise<ConversationPendingMessage[]>;
  updateConversationPendingMessage(
    input: UpdatePendingConversationMessageInput
  ): Promise<ConversationPendingMessage[]>;
  reorderConversationPendingMessages(
    input: ReorderPendingConversationMessagesInput
  ): Promise<ConversationPendingMessage[]>;
  saveModelConfiguration(
    input: SaveModelConfigurationInput
  ): Promise<ModelRuntimeStatus>;
  deleteModelProvider(providerId: string): Promise<ModelRuntimeStatus>;
  setDefaultModel(input: SetDefaultModelInput): Promise<ModelRuntimeStatus>;
  saveContextCompressionConfiguration(
    input: ContextCompressionConfiguration
  ): Promise<ContextCompressionConfiguration>;
  saveApplicationSettings(
    input: ApplicationSettings
  ): Promise<ApplicationSettings>;
  saveIntegrationConfiguration(
    input: IntegrationConfiguration
  ): Promise<IntegrationConfiguration>;
  saveBrowserConfiguration(
    input: BrowserConfiguration
  ): Promise<BrowserConfiguration>;
  saveTerminalConfiguration(
    input: TerminalConfiguration
  ): Promise<TerminalConfiguration>;
  getVoiceConfiguration(): Promise<VoiceConfiguration>;
  saveVoiceConfiguration(input: VoiceConfiguration): Promise<VoiceConfiguration>;
  getVoiceStatus(): Promise<VoiceRuntimeStatus>;
  downloadVoiceModel(input: VoiceModelReferenceInput): Promise<VoiceRuntimeStatus>;
  cancelVoiceDownload(input: VoiceModelReferenceInput): Promise<VoiceRuntimeStatus>;
  deleteVoiceModel(input: VoiceModelReferenceInput): Promise<VoiceRuntimeStatus>;
  importVoiceModel(input: VoiceModelReferenceInput): Promise<VoiceRuntimeStatus | null>;
  importCustomVoiceModel(input: VoiceCustomModelImportInput): Promise<VoiceRuntimeStatus | null>;
  startVoiceSession(): Promise<VoiceRuntimeStatus>;
  stopVoiceSession(): Promise<VoiceRuntimeStatus>;
  pushVoiceAudio(input: VoiceAudioChunkInput): Promise<void>;
  flushVoiceUtterance(): Promise<void>;
  speakVoice(input: VoiceSpeakInput): Promise<void>;
  cancelVoiceTts(input: VoiceCancelTtsInput): Promise<void>;
  syncVoiceFloatingState(input: VoiceFloatingState): Promise<void>;
  onVoiceEvent(listener: (event: VoiceEvent) => void): () => void;
  chooseSkillDirectory(): Promise<SkillDiscoveryResult | null>;
  createSkillDocument(input?: CreateSkillDocumentInput): Promise<SkillDocument>;
  discoverSkillDocuments(): Promise<SkillDiscoveryResult>;
  importSkillDocument(): Promise<SkillDocument | null>;
  readSkillDocument(input: SkillDocumentReferenceInput): Promise<SkillDocument>;
  deleteSkillDocument(input: SkillDocumentReferenceInput): Promise<void>;
  saveSkillDocument(input: SkillDocumentSaveInput): Promise<SkillDocument>;
  writeConfigurationWorkspaceFile(
    input: WriteConfigurationWorkspaceFileInput
  ): Promise<ConfigurationWorkspaceFile>;
  onWindowStateChanged(listener: (state: WindowState) => void): () => void;
}
import type {
  ComputerAccessRequest,
  ComputerApplication,
  ComputerApplicationIcons,
  ComputerUseConfiguration,
  ComputerUseDriverInstallResult,
  ComputerUseStatus,
  DisplayFrame,
  DisplayFrameRequest,
  ListComputerAccessRequestsInput,
  RespondComputerAccessRequestInput,
} from "../workspace/computer-use.js";
import type {
  VoiceAudioChunkInput,
  VoiceCancelTtsInput,
  VoiceConfiguration,
  VoiceCustomModelImportInput,
  VoiceEvent,
  VoiceFloatingState,
  VoiceModelReferenceInput,
  VoiceRuntimeStatus,
  VoiceSpeakInput,
} from "../settings/voice.js";
