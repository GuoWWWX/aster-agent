import type {
  AcceptTeamWorkItemInput,
  AddTeamWorkItemCommentInput,
  ApplicationSettings,
  ComputerApplication,
  ComputerUseConfiguration,
  ComputerUseDriverInstallResult,
  ContextCompressionConfiguration,
  CreatePluginTemplateInput,
  CreateTeamInstanceInput,
  DeleteTeamWorkItemInput,
  DesktopBridge,
  DiscoverModelsInput,
  EnsureTeamInstanceMemberConversationInput,
  EnsureTeamMemberConversationInput,
  GetPluginDetailInput,
  GetTeamCollaborationProjectionInput,
  GetTeamWorkItemExecutionInput,
  InstallMarketplacePluginInput,
  InstallPluginFromGithubInput,
  IntegrationConfiguration,
  LinkTaskContextInput,
  ListComputerAccessRequestsInput,
  ListTaskContextsInput,
  ListTeamInstancesInput,
  ListTeamWorkItemsInput,
  MarkTeamChatReadInput,
  MergeTaskContextsInput,
  PluginCatalogEntry,
  PluginDetail,
  PluginMarketplaceItem,
  PluginUiEntryContent,
  PostTeamChatInput,
  ProviderAccountRequest,
  PublishTeamWorkItemInput,
  ReadPluginUiEntryInput,
  ReadTeamChatInput,
  RenameTeamInstanceInput,
  ReorderTeamInstancesInput,
  RequestTeamWorkItemReworkInput,
  ResolveChatReferencesInput,
  RespondComputerAccessRequestInput,
  SaveModelConfigurationInput,
  SaveScheduledTaskInput,
  ScheduledTaskReference,
  SendTeamMessageInput,
  SetDefaultModelInput,
  SetPluginConfigInput,
  SetPluginEnabledInput,
  SetPluginPermissionsInput,
  SetTaskCompletionPolicyInput,
  SetTeamCoordinatorInput,
  SetTeamInstanceArchivedInput,
  SubmitTeamWorkItemInput,
  TaskContextScope,
  TeamInstanceReferenceInput,
  TestModelConnectionInput,
  UninstallPluginInput,
  UpdateTaskContextInput,
  UpdateTeamWorkItemInput,
  UpdateTeamWorkItemPermissionInput,
} from "@agent/protocol";
import {
  applicationSettingsSchema,
  companionStateSnapshotSchema,
  IPC_CHANNELS,
  memoryStateSnapshotSchema,
  type ClearMemoryScopeInput,
  type CompanionProfile,
  type CompanionReference,
  type CompanionStateSnapshot,
  type CompanionWatcher,
  type CompanionWatcherReference,
  type ConsolidateMemoryInput,
  type DeleteMemoryEntryInput,
  type MemoryConsolidationResult,
  type MemoryEntry,
  type MemoryPersonalizationConfiguration,
  type MemoryStateSnapshot,
  type SaveCompanionInput,
  type SaveCompanionWatcherInput,
  type SaveMemoryEntryInput,
  type TriggerCompanionWatcherInput,
} from "@agent/protocol/preload";
import { invoke, subscribeIpcEvent, type BridgeResult } from "./ipc-helpers.js";

export type AgentTeamBridge = Pick<
  DesktopBridge,
  | "acceptTeamWorkItem"
  | "addTeamWorkItemComment"
  | "cancelTeamChatDelivery"
  | "chooseComputerApplication"
  | "clearMemoryScope"
  | "connectChatGpt"
  | "consolidateMemory"
  | "createPluginTemplate"
  | "createTeamInstance"
  | "deleteCompanion"
  | "deleteCompanionWatcher"
  | "deleteMemoryEntry"
  | "deleteModelProvider"
  | "deleteScheduledTask"
  | "deleteTeamInstance"
  | "deleteTeamWorkItem"
  | "disconnectChatGpt"
  | "discoverModels"
  | "ensureCompanionConversation"
  | "ensureTeamInstanceMemberConversation"
  | "ensureTeamMemberConversation"
  | "getApplicationSettings"
  | "getCompanionState"
  | "getComputerUseApplicationIcons"
  | "getComputerUseConfiguration"
  | "controlPreview"
  | "getDisplayFrame"
  | "getComputerUseStatus"
  | "getContextCompressionConfiguration"
  | "getIntegrationConfiguration"
  | "getMemoryState"
  | "getModelApiKey"
  | "getModelCatalog"
  | "getModelStatus"
  | "getPluginDetail"
  | "getTaskCompletionPolicy"
  | "getTaskContext"
  | "getTeamChatCoordinationConversation"
  | "getTeamChatMembers"
  | "getTeamCollaborationProjection"
  | "getTeamWorkItemExecution"
  | "installComputerUseVirtualDisplayDriver"
  | "installMarketplacePlugin"
  | "installPluginFromGithub"
  | "linkTaskContext"
  | "listChatGptConnections"
  | "listComputerUseAccessRequests"
  | "listMarketplacePlugins"
  | "listPlugins"
  | "listScheduledTasks"
  | "listTaskContexts"
  | "listTeamNavigation"
  | "listTeamInstances"
  | "listTeamWorkItems"
  | "markTeamChatRead"
  | "mergeTaskContexts"
  | "onApplicationSettingsChanged"
  | "onCompanionStateChanged"
  | "onMemoryStateChanged"
  | "openComputerUsePreview"
  | "openMemoryDirectory"
  | "openPluginDirectory"
  | "pauseTeamChat"
  | "postTeamChat"
  | "providerAccounts"
  | "publishTeamWorkItem"
  | "readPluginUiEntry"
  | "readTeamChat"
  | "reloadPlugins"
  | "renameTeamInstance"
  | "reorderTeamInstances"
  | "requestTeamWorkItemRework"
  | "resolveChatReferences"
  | "respondComputerUseAccessRequest"
  | "returnComputerUseWindows"
  | "resumeCompanionQuota"
  | "resumeTeamChatDelivery"
  | "runScheduledTask"
  | "saveApplicationSettings"
  | "saveCompanion"
  | "saveCompanionWatcher"
  | "saveComputerUseConfiguration"
  | "saveContextCompressionConfiguration"
  | "saveIntegrationConfiguration"
  | "saveMemoryConfiguration"
  | "saveMemoryEntry"
  | "saveModelCatalog"
  | "saveModelConfiguration"
  | "saveScheduledTask"
  | "sendTeamMessage"
  | "setDefaultModel"
  | "setPluginConfig"
  | "setPluginEnabled"
  | "setPluginPermissions"
  | "setTaskCompletionPolicy"
  | "setTeamCoordinator"
  | "setTeamInstanceArchived"
  | "startComputerUse"
  | "stopComputerUse"
  | "submitTeamWorkItem"
  | "syncChatGptModels"
  | "testModelConnection"
  | "triggerCompanionWatcher"
  | "uninstallPlugin"
  | "updateTaskContext"
  | "updateTeamWorkItem"
  | "updateTeamWorkItemPermission"
>;

export function createAgentTeamBridge(): AgentTeamBridge {
  return {
    getCompanionState() {
      return invoke<CompanionStateSnapshot>(IPC_CHANNELS.companionGetState);
    },
    saveCompanion(input: SaveCompanionInput) {
      return invoke<CompanionProfile>(IPC_CHANNELS.companionSave, input);
    },
    deleteCompanion(input: CompanionReference) {
      return invoke<void>(IPC_CHANNELS.companionDelete, input);
    },
    ensureCompanionConversation(input: CompanionReference) {
      return invoke<BridgeResult<"ensureCompanionConversation">>(
        IPC_CHANNELS.companionEnsureConversation,
        input,
      );
    },
    resumeCompanionQuota(input: CompanionReference) {
      return invoke<CompanionProfile>(IPC_CHANNELS.companionResumeQuota, input);
    },
    saveCompanionWatcher(input: SaveCompanionWatcherInput) {
      return invoke<CompanionWatcher>(IPC_CHANNELS.companionWatcherSave, input);
    },
    deleteCompanionWatcher(input: CompanionWatcherReference) {
      return invoke<void>(IPC_CHANNELS.companionWatcherDelete, input);
    },
    triggerCompanionWatcher(input: TriggerCompanionWatcherInput) {
      return invoke<void>(IPC_CHANNELS.companionWatcherTrigger, input);
    },
    onCompanionStateChanged(listener) {
      return subscribeIpcEvent(
        IPC_CHANNELS.companionStateChanged,
        (v) => companionStateSnapshotSchema.parse(v),
        listener,
      );
    },
    getMemoryState() {
      return invoke<MemoryStateSnapshot>(IPC_CHANNELS.memoryGetState);
    },
    saveMemoryConfiguration(input: MemoryPersonalizationConfiguration) {
      return invoke<MemoryPersonalizationConfiguration>(IPC_CHANNELS.memorySaveConfiguration, input);
    },
    saveMemoryEntry(input: SaveMemoryEntryInput) {
      return invoke<MemoryEntry>(IPC_CHANNELS.memorySaveEntry, input);
    },
    deleteMemoryEntry(input: DeleteMemoryEntryInput) {
      return invoke<void>(IPC_CHANNELS.memoryDeleteEntry, input);
    },
    clearMemoryScope(input: ClearMemoryScopeInput) {
      return invoke<MemoryStateSnapshot>(IPC_CHANNELS.memoryClearScope, input);
    },
    consolidateMemory(input: ConsolidateMemoryInput) {
      return invoke<MemoryConsolidationResult>(IPC_CHANNELS.memoryConsolidate, input);
    },
    openMemoryDirectory() {
      return invoke<void>(IPC_CHANNELS.memoryOpenDirectory);
    },
    onMemoryStateChanged(listener) {
      return subscribeIpcEvent(
        IPC_CHANNELS.memoryStateChanged,
        (v) => memoryStateSnapshotSchema.parse(v),
        listener,
      );
    },
    async setTeamCoordinator(input: SetTeamCoordinatorInput) {
      await invoke<void>(IPC_CHANNELS.teamSetCoordinator, input);
    },
    ensureTeamMemberConversation(input: EnsureTeamMemberConversationInput) {
      return invoke<BridgeResult<"ensureTeamMemberConversation">>(
        IPC_CHANNELS.teamEnsureMemberConversation,
        input,
      );
    },
    listTeamNavigation() {
      return invoke<BridgeResult<"listTeamNavigation">>(IPC_CHANNELS.teamNavigationList);
    },
    listTeamInstances(input: ListTeamInstancesInput) {
      return invoke<BridgeResult<"listTeamInstances">>(IPC_CHANNELS.teamInstanceList, input);
    },
    createTeamInstance(input: CreateTeamInstanceInput) {
      return invoke<BridgeResult<"createTeamInstance">>(IPC_CHANNELS.teamInstanceCreate, input);
    },
    renameTeamInstance(input: RenameTeamInstanceInput) {
      return invoke<BridgeResult<"renameTeamInstance">>(IPC_CHANNELS.teamInstanceRename, input);
    },
    reorderTeamInstances(input: ReorderTeamInstancesInput) {
      return invoke<BridgeResult<"reorderTeamInstances">>(IPC_CHANNELS.teamInstanceReorder, input);
    },
    setTeamInstanceArchived(input: SetTeamInstanceArchivedInput) {
      return invoke<BridgeResult<"setTeamInstanceArchived">>(
        IPC_CHANNELS.teamInstanceSetArchived,
        input,
      );
    },
    deleteTeamInstance(input: TeamInstanceReferenceInput) {
      return invoke<BridgeResult<"deleteTeamInstance">>(IPC_CHANNELS.teamInstanceDelete, input);
    },
    ensureTeamInstanceMemberConversation(input: EnsureTeamInstanceMemberConversationInput) {
      return invoke<BridgeResult<"ensureTeamInstanceMemberConversation">>(
        IPC_CHANNELS.teamInstanceEnsureMemberConversation,
        input,
      );
    },
    sendTeamMessage(input: SendTeamMessageInput) {
      return invoke<BridgeResult<"sendTeamMessage">>(IPC_CHANNELS.teamSendMessage, input);
    },
    getTaskCompletionPolicy(input: TaskContextScope) {
      return invoke<BridgeResult<"getTaskCompletionPolicy">>(IPC_CHANNELS.taskCompletionPolicyGet, input);
    },
    setTaskCompletionPolicy(input: SetTaskCompletionPolicyInput) {
      return invoke<BridgeResult<"setTaskCompletionPolicy">>(IPC_CHANNELS.taskCompletionPolicySet, input);
    },
    resolveChatReferences(input: ResolveChatReferencesInput) {
      return invoke<BridgeResult<"resolveChatReferences">>(IPC_CHANNELS.chatReferencesResolve, input);
    },
    listTaskContexts(input: ListTaskContextsInput) {
      return invoke<BridgeResult<"listTaskContexts">>(IPC_CHANNELS.taskContextList, input);
    },
    getTaskContext(input: { id: string; beforeSourceSequence?: number; limit?: number }) {
      return invoke<BridgeResult<"getTaskContext">>(IPC_CHANNELS.taskContextGet, input);
    },
    updateTaskContext(input: UpdateTaskContextInput) {
      return invoke<BridgeResult<"updateTaskContext">>(IPC_CHANNELS.taskContextUpdate, input);
    },
    linkTaskContext(input: LinkTaskContextInput) {
      return invoke<BridgeResult<"linkTaskContext">>(IPC_CHANNELS.taskContextLink, input);
    },
    mergeTaskContexts(input: MergeTaskContextsInput) {
      return invoke<BridgeResult<"mergeTaskContexts">>(IPC_CHANNELS.taskContextMerge, input);
    },
    readTeamChat(input: ReadTeamChatInput) {
      return invoke<BridgeResult<"readTeamChat">>(IPC_CHANNELS.teamChatRead, input);
    },
    postTeamChat(input: PostTeamChatInput) {
      return invoke<BridgeResult<"postTeamChat">>(IPC_CHANNELS.teamChatPost, input);
    },
    getTeamChatCoordinationConversation(input: { teamInstanceId: string; agentId?: string }) {
      return invoke<BridgeResult<"getTeamChatCoordinationConversation">>(
        IPC_CHANNELS.teamChatCoordinationConversation,
        input,
      );
    },
    getTeamChatMembers(input: { teamInstanceId: string }) {
      return invoke<BridgeResult<"getTeamChatMembers">>(IPC_CHANNELS.teamChatMembers, input);
    },
    markTeamChatRead(input: MarkTeamChatReadInput) {
      return invoke<BridgeResult<"markTeamChatRead">>(IPC_CHANNELS.teamChatMarkRead, input);
    },
    resumeTeamChatDelivery(input: { id: string }) {
      return invoke<BridgeResult<"resumeTeamChatDelivery">>(IPC_CHANNELS.teamChatResume, input);
    },
    cancelTeamChatDelivery(input: { id: string }) {
      return invoke<BridgeResult<"cancelTeamChatDelivery">>(IPC_CHANNELS.teamChatCancel, input);
    },
    pauseTeamChat(input: { teamInstanceId: string }) {
      return invoke<BridgeResult<"pauseTeamChat">>(IPC_CHANNELS.teamChatPause, input);
    },
    listTeamWorkItems(input: ListTeamWorkItemsInput) {
      return invoke<BridgeResult<"listTeamWorkItems">>(IPC_CHANNELS.teamWorkItemList, input);
    },
    getTeamWorkItemExecution(input: GetTeamWorkItemExecutionInput) {
      return invoke<BridgeResult<"getTeamWorkItemExecution">>(
        IPC_CHANNELS.teamWorkItemGetExecution,
        input,
      );
    },
    getTeamCollaborationProjection(input: GetTeamCollaborationProjectionInput) {
      return invoke<BridgeResult<"getTeamCollaborationProjection">>(
        IPC_CHANNELS.teamCollaborationGetProjection,
        input,
      );
    },
    submitTeamWorkItem(input: SubmitTeamWorkItemInput) {
      return invoke<BridgeResult<"submitTeamWorkItem">>(IPC_CHANNELS.teamWorkItemSubmit, input);
    },
    updateTeamWorkItem(input: UpdateTeamWorkItemInput) {
      return invoke<BridgeResult<"updateTeamWorkItem">>(IPC_CHANNELS.teamWorkItemUpdate, input);
    },
    deleteTeamWorkItem(input: DeleteTeamWorkItemInput) {
      return invoke<BridgeResult<"deleteTeamWorkItem">>(IPC_CHANNELS.teamWorkItemDelete, input);
    },
    updateTeamWorkItemPermission(input: UpdateTeamWorkItemPermissionInput) {
      return invoke<BridgeResult<"updateTeamWorkItemPermission">>(
        IPC_CHANNELS.teamWorkItemUpdatePermission,
        input,
      );
    },
    publishTeamWorkItem(input: PublishTeamWorkItemInput) {
      return invoke<BridgeResult<"publishTeamWorkItem">>(IPC_CHANNELS.teamWorkItemPublish, input);
    },
    addTeamWorkItemComment(input: AddTeamWorkItemCommentInput) {
      return invoke<BridgeResult<"addTeamWorkItemComment">>(
        IPC_CHANNELS.teamWorkItemAddComment,
        input,
      );
    },
    requestTeamWorkItemRework(input: RequestTeamWorkItemReworkInput) {
      return invoke<BridgeResult<"requestTeamWorkItemRework">>(
        IPC_CHANNELS.teamWorkItemRequestRework,
        input,
      );
    },
    acceptTeamWorkItem(input: AcceptTeamWorkItemInput) {
      return invoke<BridgeResult<"acceptTeamWorkItem">>(IPC_CHANNELS.teamWorkItemAccept, input);
    },
    listPlugins() {
      return invoke<PluginCatalogEntry[]>(IPC_CHANNELS.pluginList);
    },
    listMarketplacePlugins() {
      return invoke<PluginMarketplaceItem[]>(IPC_CHANNELS.pluginListMarketplace);
    },
    installMarketplacePlugin(input: InstallMarketplacePluginInput) {
      return invoke<PluginCatalogEntry>(IPC_CHANNELS.pluginInstallMarketplace, input);
    },
    reloadPlugins() {
      return invoke<PluginCatalogEntry[]>(IPC_CHANNELS.pluginReload);
    },
    setPluginEnabled(input: SetPluginEnabledInput) {
      return invoke<PluginCatalogEntry>(IPC_CHANNELS.pluginSetEnabled, input);
    },
    setPluginPermissions(input: SetPluginPermissionsInput) {
      return invoke<PluginCatalogEntry>(IPC_CHANNELS.pluginSetPermissions, input);
    },
    getPluginDetail(input: GetPluginDetailInput) {
      return invoke<PluginDetail>(IPC_CHANNELS.pluginGetDetail, input);
    },
    setPluginConfig(input: SetPluginConfigInput) {
      return invoke<PluginDetail>(IPC_CHANNELS.pluginSetConfig, input);
    },
    readPluginUiEntry(input: ReadPluginUiEntryInput) {
      return invoke<PluginUiEntryContent>(IPC_CHANNELS.pluginReadUiEntry, input);
    },
    async openPluginDirectory() {
      await invoke<void>(IPC_CHANNELS.pluginOpenDirectory);
    },
    createPluginTemplate(input: CreatePluginTemplateInput) {
      return invoke<PluginCatalogEntry>(IPC_CHANNELS.pluginCreateTemplate, input);
    },
    installPluginFromGithub(input: InstallPluginFromGithubInput) {
      return invoke<PluginCatalogEntry>(IPC_CHANNELS.pluginInstallFromGithub, input);
    },
    async uninstallPlugin(input: UninstallPluginInput) {
      await invoke<void>(IPC_CHANNELS.pluginUninstall, input);
    },
    discoverModels(input: DiscoverModelsInput) {
      return invoke<BridgeResult<"discoverModels">>(IPC_CHANNELS.modelDiscover, input);
    },
    providerAccounts(request: ProviderAccountRequest) {
      return invoke<BridgeResult<"providerAccounts">>(IPC_CHANNELS.modelProviderAccounts, request);
    },
    listChatGptConnections() {
      return invoke<BridgeResult<"listChatGptConnections">>(IPC_CHANNELS.modelChatGptList);
    },
    connectChatGpt(providerId?: string) {
      return invoke<BridgeResult<"connectChatGpt">>(
        IPC_CHANNELS.modelChatGptConnect,
        providerId === undefined ? {} : { providerId },
      );
    },
    disconnectChatGpt(providerId: string) {
      return invoke<BridgeResult<"disconnectChatGpt">>(
        IPC_CHANNELS.modelChatGptDisconnect,
        { providerId },
      );
    },
    syncChatGptModels(providerId: string) {
      return invoke<BridgeResult<"syncChatGptModels">>(IPC_CHANNELS.modelChatGptSync, { providerId });
    },
    testModelConnection(input: TestModelConnectionInput) {
      return invoke<BridgeResult<"testModelConnection">>(IPC_CHANNELS.modelTestConnection, input);
    },
    getModelStatus() {
      return invoke<BridgeResult<"getModelStatus">>(IPC_CHANNELS.modelGetStatus);
    },
    getContextCompressionConfiguration() {
      return invoke<BridgeResult<"getContextCompressionConfiguration">>(
        IPC_CHANNELS.contextCompressionGetConfiguration,
      );
    },
    saveContextCompressionConfiguration(input: ContextCompressionConfiguration) {
      return invoke<BridgeResult<"saveContextCompressionConfiguration">>(
        IPC_CHANNELS.contextCompressionSaveConfiguration,
        input,
      );
    },
    getApplicationSettings() {
      return invoke<BridgeResult<"getApplicationSettings">>(
        IPC_CHANNELS.applicationSettingsGetConfiguration,
      );
    },
    saveApplicationSettings(input: ApplicationSettings) {
      return invoke<BridgeResult<"saveApplicationSettings">>(
        IPC_CHANNELS.applicationSettingsSaveConfiguration,
        input,
      );
    },
    onApplicationSettingsChanged(listener) {
      return subscribeIpcEvent(
        IPC_CHANNELS.applicationSettingsChanged,
        (v) => applicationSettingsSchema.parse(v),
        listener,
      );
    },
    getModelCatalog() {
      return invoke<BridgeResult<"getModelCatalog">>(IPC_CHANNELS.modelGetCatalog);
    },
    saveModelCatalog(catalog) {
      return invoke<BridgeResult<"saveModelCatalog">>(IPC_CHANNELS.modelSaveCatalog, catalog);
    },
    saveModelConfiguration(input: SaveModelConfigurationInput) {
      return invoke<BridgeResult<"saveModelConfiguration">>(
        IPC_CHANNELS.modelSaveConfiguration,
        input,
      );
    },
    setDefaultModel(input: SetDefaultModelInput) {
      return invoke<BridgeResult<"setDefaultModel">>(IPC_CHANNELS.modelSetDefault, input);
    },
    deleteModelProvider(providerId: string) {
      return invoke<BridgeResult<"deleteModelProvider">>(
        IPC_CHANNELS.modelDeleteProvider,
        { providerId },
      );
    },
    getModelApiKey(providerId: string) {
      return invoke<BridgeResult<"getModelApiKey">>(IPC_CHANNELS.modelGetApiKey, { providerId });
    },
    getIntegrationConfiguration() {
      return invoke<BridgeResult<"getIntegrationConfiguration">>(
        IPC_CHANNELS.integrationGetConfiguration,
      );
    },
    saveIntegrationConfiguration(input: IntegrationConfiguration) {
      return invoke<BridgeResult<"saveIntegrationConfiguration">>(
        IPC_CHANNELS.integrationSaveConfiguration,
        input,
      );
    },
    getComputerUseConfiguration() {
      return invoke<BridgeResult<"getComputerUseConfiguration">>(
        IPC_CHANNELS.computerUseGetConfiguration,
      );
    },
    saveComputerUseConfiguration(
      input: ComputerUseConfiguration,
      baselineApplications?: ComputerApplication[],
    ) {
      return invoke<BridgeResult<"saveComputerUseConfiguration">>(
        IPC_CHANNELS.computerUseSaveConfiguration,
        baselineApplications === undefined ? input : { configuration: input, baselineApplications },
      );
    },
    chooseComputerApplication() {
      return invoke<BridgeResult<"chooseComputerApplication">>(
        IPC_CHANNELS.computerUseChooseApplication,
      );
    },
    getComputerUseApplicationIcons() {
      return invoke<BridgeResult<"getComputerUseApplicationIcons">>(
        IPC_CHANNELS.computerUseGetApplicationIcons,
      );
    },
    controlPreview(input) {
      return invoke<BridgeResult<"controlPreview">>(IPC_CHANNELS.controlPreview, input);
    },
    getDisplayFrame(input) {
      return invoke<BridgeResult<"getDisplayFrame">>(IPC_CHANNELS.computerUseDisplayFrame, input);
    },
    getComputerUseStatus() {
      return invoke<BridgeResult<"getComputerUseStatus">>(IPC_CHANNELS.computerUseGetStatus);
    },
    startComputerUse() {
      return invoke<BridgeResult<"startComputerUse">>(IPC_CHANNELS.computerUseStart);
    },
    stopComputerUse() {
      return invoke<BridgeResult<"stopComputerUse">>(IPC_CHANNELS.computerUseStop);
    },
    listComputerUseAccessRequests(input: ListComputerAccessRequestsInput) {
      return invoke<BridgeResult<"listComputerUseAccessRequests">>(
        IPC_CHANNELS.computerUseListAccessRequests,
        input,
      );
    },
    respondComputerUseAccessRequest(input: RespondComputerAccessRequestInput) {
      return invoke<BridgeResult<"respondComputerUseAccessRequest">>(
        IPC_CHANNELS.computerUseRespondAccessRequest,
        input,
      );
    },
    openComputerUsePreview() {
      return invoke<BridgeResult<"openComputerUsePreview">>(
        IPC_CHANNELS.computerUseOpenPreview,
      );
    },
    returnComputerUseWindows() {
      return invoke<BridgeResult<"returnComputerUseWindows">>(
        IPC_CHANNELS.computerUseReturnWindows,
      );
    },
    installComputerUseVirtualDisplayDriver() {
      return invoke<ComputerUseDriverInstallResult>(
        IPC_CHANNELS.computerUseInstallVirtualDisplayDriver,
      );
    },
    listScheduledTasks() {
      return invoke<BridgeResult<"listScheduledTasks">>(IPC_CHANNELS.scheduledTaskList);
    },
    saveScheduledTask(input: SaveScheduledTaskInput) {
      return invoke<BridgeResult<"saveScheduledTask">>(IPC_CHANNELS.scheduledTaskSave, input);
    },
    deleteScheduledTask(input: ScheduledTaskReference) {
      return invoke<BridgeResult<"deleteScheduledTask">>(IPC_CHANNELS.scheduledTaskDelete, input);
    },
    runScheduledTask(input: ScheduledTaskReference) {
      return invoke<BridgeResult<"runScheduledTask">>(IPC_CHANNELS.scheduledTaskRun, input);
    },
  };
}
