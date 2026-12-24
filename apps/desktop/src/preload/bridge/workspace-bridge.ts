import type {
  ApplicationStorageLocation,
  BrowserConfiguration,
  ConfigurationWorkspaceDirectoryListing,
  ConfigurationWorkspaceEntry,
  ConfigurationWorkspaceFile,
  CreateConfigurationWorkspaceEntryInput,
  CreateProjectEntryInput,
  CreateProjectInput,
  CreateSkillDocumentInput,
  CustomWallpaperAsset,
  DeleteConfigurationWorkspaceEntryInput,
  DeleteCustomWallpaperInput,
  DesktopBridge,
  GitFileDiffInput,
  GitOperationInput,
  GitReviewInput,
  HtmlPreviewRequest,
  ListConfigurationWorkspaceEntriesInput,
  ManagedBrowserBoundsInput,
  ManagedBrowserCommandInput,
  ManagedBrowserNavigateInput,
  ManagedBrowserOpenInput,
  ManagedBrowserReferenceInput,
  OpenProjectFileWithEditorInput,
  ProjectFileActionInput,
  ProjectReferenceInput,
  ReadConfigurationWorkspaceFileInput,
  ReadProjectFileInput,
  ReadProjectOfficePreviewInput,
  ReadProjectPreviewImageInput,
  RenameProjectInput,
  ReorderProjectsInput,
  SetProjectPinnedInput,
  SetProjectTeamsInNavigatorInput,
  SkillDiscoveryResult,
  UpdateProjectInput,
  SkillDocumentReferenceInput,
  SkillDocumentSaveInput,
  TerminalConfiguration,
  TerminalSessionOpenInput,
  TerminalSessionOutput,
  TerminalSessionOutputInput,
  TerminalSessionReferenceInput,
  TerminalSessionResizeInput,
  TerminalSessionWriteInput,
  WindowState,
  WindowThemeAppearanceInput,
  WorkspaceBrowserTabOpenedInput,
  WorkspaceTerminalTabOpenedInput,
  WriteConfigurationWorkspaceFileInput,
  WriteProjectFileInput,
} from "@agent/protocol";
import { ipcRenderer } from "electron";
import {
  appUpdateStateSchema,
  customWallpaperAssetListSchema,
  customWallpaperImportResultSchema,
  IPC_CHANNELS,
  managedBrowserEventSchema,
  terminalSessionEventSchema,
  workspaceBrowserTabCloseRequestSchema,
  workspaceBrowserTabGroupsSyncEventSchema,
  workspaceBrowserTabOpenRequestSchema,
  workspaceTerminalTabCloseRequestSchema,
  workspaceTerminalTabOpenRequestSchema,
} from "@agent/protocol/preload";
import { invoke, subscribeIpcEvent, type BridgeResult } from "./ipc-helpers.js";

export type WorkspaceBridge = Pick<
  DesktopBridge,
  | "addProject"
  | "captureManagedBrowser"
  | "checkAppUpdate"
  | "chooseApplicationStorageLocation"
  | "chooseBrowserDownloadDirectory"
  | "chooseSkillDirectory"
  | "clearBrowserData"
  | "closeManagedBrowser"
  | "closeTerminalSession"
  | "closeWindow"
  | "commandManagedBrowser"
  | "confirmWorkspaceBrowserTabOpened"
  | "confirmWorkspaceTerminalTabOpened"
  | "createConfigurationWorkspaceEntry"
  | "createProject"
  | "createProjectEntry"
  | "createSkillDocument"
  | "deleteConfigurationWorkspaceEntry"
  | "deleteCustomWallpaper"
  | "deleteSkillDocument"
  | "discoverSkillDocuments"
  | "downloadAppUpdate"
  | "getApplicationStorageLocation"
  | "getAppUpdateState"
  | "getBrowserConfiguration"
  | "getBrowserDefaultDownloadDirectory"
  | "getBrowserSavedPasswords"
  | "getGitFileDiff"
  | "getGitReviewSnapshot"
  | "getRuntimeInfo"
  | "getTerminalConfiguration"
  | "getWindowState"
  | "conversationPlan"
  | "htmlPreview"
  | "importCustomWallpaper"
  | "importSkillDocument"
  | "installAppUpdate"
  | "listConfigurationWorkspaceEntries"
  | "listCustomWallpapers"
  | "listProjectEntries"
  | "listProjects"
  | "listSystemEditors"
  | "minimizeWindow"
  | "navigateManagedBrowser"
  | "onAppUpdateChanged"
  | "onManagedBrowserEvent"
  | "onTerminalSessionEvent"
  | "onWindowStateChanged"
  | "onWorkspaceBrowserTabCloseRequested"
  | "onWorkspaceBrowserTabGroupsUpdated"
  | "onWorkspaceBrowserTabOpenRequested"
  | "onWorkspaceTerminalTabCloseRequested"
  | "onWorkspaceTerminalTabOpenRequested"
  | "openManagedBrowser"
  | "openProjectDirectory"
  | "openProjectFileExternal"
  | "openProjectFileWithEditor"
  | "openTerminalSession"
  | "pauseAppUpdate"
  | "pickProjectDirectories"
  | "readConfigurationWorkspaceFile"
  | "readProjectDocumentBytes"
  | "readProjectFile"
  | "readProjectOfficePreview"
  | "readProjectPreviewImage"
  | "readSkillDocument"
  | "readTerminalSessionOutput"
  | "removeProject"
  | "renameProject"
  | "reorderProjects"
  | "resetApplicationStorageLocation"
  | "resizeTerminalSession"
  | "revealBrowserPassword"
  | "revealProjectFileInFolder"
  | "runGitOperation"
  | "saveBrowserConfiguration"
  | "saveSkillDocument"
  | "saveTerminalConfiguration"
  | "setManagedBrowserBounds"
  | "setProjectPinned"
  | "setProjectTeamsInNavigator"
  | "updateProject"
  | "syncWindowThemeAppearance"
  | "toggleMaximizeWindow"
  | "writeClipboardText"
  | "writeConfigurationWorkspaceFile"
  | "writeProjectFile"
  | "writeTerminalSession"
>;

export function createWorkspaceBridge(): WorkspaceBridge {
  return {
    getAppUpdateState() {
      return invoke<unknown>(IPC_CHANNELS.appUpdateGetState).then((value) => appUpdateStateSchema.parse(value));
    },
    checkAppUpdate() {
      return invoke<unknown>(IPC_CHANNELS.appUpdateCheck).then((value) => appUpdateStateSchema.parse(value));
    },
    downloadAppUpdate() {
      return invoke<unknown>(IPC_CHANNELS.appUpdateDownload).then((value) => appUpdateStateSchema.parse(value));
    },
    pauseAppUpdate() {
      return invoke<unknown>(IPC_CHANNELS.appUpdatePause).then((value) => appUpdateStateSchema.parse(value));
    },
    installAppUpdate() {
      return invoke<unknown>(IPC_CHANNELS.appUpdateInstall).then((value) => appUpdateStateSchema.parse(value));
    },
    onAppUpdateChanged(listener) {
      return subscribeIpcEvent(IPC_CHANNELS.appUpdateChanged, (v) => appUpdateStateSchema.parse(v), listener);
    },
    conversationPlan(input: import("@agent/protocol").ConversationPlanRequest) {
      return invoke<BridgeResult<"conversationPlan">>(IPC_CHANNELS.conversationPlan, input);
    },
    htmlPreview(input: HtmlPreviewRequest) {
      return invoke<BridgeResult<"htmlPreview">>(IPC_CHANNELS.htmlPreview, input);
    },
    addProject() {
      return invoke<BridgeResult<"addProject">>(IPC_CHANNELS.projectAdd);
    },
    pickProjectDirectories() {
      return invoke<BridgeResult<"pickProjectDirectories">>(IPC_CHANNELS.projectPickDirectories);
    },
    createProject(input: CreateProjectInput) {
      return invoke<BridgeResult<"createProject">>(IPC_CHANNELS.projectCreate, input);
    },
    updateProject(input: UpdateProjectInput) {
      return invoke<BridgeResult<"updateProject">>(IPC_CHANNELS.projectUpdate, input);
    },
    createProjectEntry(input: CreateProjectEntryInput) {
      return invoke<BridgeResult<"createProjectEntry">>(IPC_CHANNELS.projectCreateEntry, input);
    },
    async listProjectEntries(input) {
      return invoke<BridgeResult<"listProjectEntries">>(IPC_CHANNELS.projectListEntries, input);
    },
    listProjects() {
      return invoke<BridgeResult<"listProjects">>(IPC_CHANNELS.projectList);
    },
    readProjectDocumentBytes(input: ReadProjectFileInput) {
      return invoke<BridgeResult<"readProjectDocumentBytes">>(IPC_CHANNELS.projectReadDocumentBytes, input);
    },
    readProjectFile(input: ReadProjectFileInput) {
      return invoke<BridgeResult<"readProjectFile">>(IPC_CHANNELS.projectReadFile, input);
    },
    writeProjectFile(input: WriteProjectFileInput) {
      return invoke<BridgeResult<"writeProjectFile">>(IPC_CHANNELS.projectWriteFile, input);
    },
    readProjectPreviewImage(input: ReadProjectPreviewImageInput) {
      return invoke<BridgeResult<"readProjectPreviewImage">>(IPC_CHANNELS.projectReadPreviewImage, input);
    },
    readProjectOfficePreview(input: ReadProjectOfficePreviewInput) {
      return invoke<BridgeResult<"readProjectOfficePreview">>(IPC_CHANNELS.projectReadOfficePreview, input);
    },
    async revealProjectFileInFolder(input: ProjectFileActionInput) {
      await invoke<void>(IPC_CHANNELS.projectRevealFileInFolder, input);
    },
    async openProjectFileExternal(input: ProjectFileActionInput) {
      await invoke<void>(IPC_CHANNELS.projectOpenFileExternal, input);
    },
    listSystemEditors() {
      return invoke<BridgeResult<"listSystemEditors">>(IPC_CHANNELS.projectListSystemEditors);
    },
    async openProjectFileWithEditor(input: OpenProjectFileWithEditorInput) {
      await invoke<void>(IPC_CHANNELS.projectOpenFileWithEditor, input);
    },
    async removeProject(input: ProjectReferenceInput) {
      await invoke<void>(IPC_CHANNELS.projectRemove, input);
    },
    async openProjectDirectory(input: ProjectReferenceInput) {
      await invoke<void>(IPC_CHANNELS.projectOpenDirectory, input);
    },
    renameProject(input: RenameProjectInput) {
      return invoke<BridgeResult<"renameProject">>(IPC_CHANNELS.projectRename, input);
    },
    reorderProjects(input: ReorderProjectsInput) {
      return invoke<BridgeResult<"reorderProjects">>(IPC_CHANNELS.projectReorder, input);
    },
    setProjectPinned(input: SetProjectPinnedInput) {
      return invoke<BridgeResult<"setProjectPinned">>(IPC_CHANNELS.projectSetPinned, input);
    },
    setProjectTeamsInNavigator(input: SetProjectTeamsInNavigatorInput) {
      return invoke<BridgeResult<"setProjectTeamsInNavigator">>(IPC_CHANNELS.projectSetTeamsInNavigator, input);
    },
    createConfigurationWorkspaceEntry(input: CreateConfigurationWorkspaceEntryInput) {
      return invoke<ConfigurationWorkspaceEntry>(IPC_CHANNELS.configurationWorkspaceCreateEntry, input);
    },
    async deleteConfigurationWorkspaceEntry(input: DeleteConfigurationWorkspaceEntryInput) {
      await invoke<void>(IPC_CHANNELS.configurationWorkspaceDeleteEntry, input);
    },
    listConfigurationWorkspaceEntries(input: ListConfigurationWorkspaceEntriesInput) {
      return invoke<ConfigurationWorkspaceDirectoryListing>(
        IPC_CHANNELS.configurationWorkspaceListEntries,
        input,
      );
    },
    readConfigurationWorkspaceFile(input: ReadConfigurationWorkspaceFileInput) {
      return invoke<ConfigurationWorkspaceFile>(IPC_CHANNELS.configurationWorkspaceReadFile, input);
    },
    writeConfigurationWorkspaceFile(input: WriteConfigurationWorkspaceFileInput) {
      return invoke<ConfigurationWorkspaceFile>(IPC_CHANNELS.configurationWorkspaceWriteFile, input);
    },
    createSkillDocument(input?: CreateSkillDocumentInput) {
      return invoke<BridgeResult<"createSkillDocument">>(IPC_CHANNELS.skillCreateDocument, input);
    },
    chooseSkillDirectory() {
      return invoke<SkillDiscoveryResult | null>(IPC_CHANNELS.skillChooseDirectory);
    },
    discoverSkillDocuments() {
      return invoke<SkillDiscoveryResult>(IPC_CHANNELS.skillDiscoverDocuments);
    },
    importSkillDocument() {
      return invoke<BridgeResult<"importSkillDocument">>(IPC_CHANNELS.skillImportDocument);
    },
    deleteSkillDocument(input: SkillDocumentReferenceInput) {
      return invoke<BridgeResult<"deleteSkillDocument">>(IPC_CHANNELS.skillDeleteDocument, input);
    },
    readSkillDocument(input: SkillDocumentReferenceInput) {
      return invoke<BridgeResult<"readSkillDocument">>(IPC_CHANNELS.skillReadDocument, input);
    },
    saveSkillDocument(input: SkillDocumentSaveInput) {
      return invoke<BridgeResult<"saveSkillDocument">>(IPC_CHANNELS.skillSaveDocument, input);
    },
    getGitReviewSnapshot(input: GitReviewInput) {
      return invoke<BridgeResult<"getGitReviewSnapshot">>(IPC_CHANNELS.gitReviewGetSnapshot, input);
    },
    getGitFileDiff(input: GitFileDiffInput) {
      return invoke<BridgeResult<"getGitFileDiff">>(IPC_CHANNELS.gitReviewGetFileDiff, input);
    },
    runGitOperation(input: GitOperationInput) {
      return invoke<BridgeResult<"runGitOperation">>(IPC_CHANNELS.gitReviewRunOperation, input);
    },
    getTerminalConfiguration() {
      return invoke<BridgeResult<"getTerminalConfiguration">>(IPC_CHANNELS.terminalGetConfiguration);
    },
    saveTerminalConfiguration(input: TerminalConfiguration) {
      return invoke<BridgeResult<"saveTerminalConfiguration">>(IPC_CHANNELS.terminalSaveConfiguration, input);
    },
    openTerminalSession(input: TerminalSessionOpenInput) {
      return invoke<BridgeResult<"openTerminalSession">>(IPC_CHANNELS.terminalSessionOpen, input);
    },
    readTerminalSessionOutput(input: TerminalSessionOutputInput) {
      return invoke<TerminalSessionOutput>(IPC_CHANNELS.terminalSessionReadOutput, input);
    },
    async writeTerminalSession(input: TerminalSessionWriteInput) {
      await invoke<void>(IPC_CHANNELS.terminalSessionWrite, input);
    },
    async resizeTerminalSession(input: TerminalSessionResizeInput) {
      await invoke<void>(IPC_CHANNELS.terminalSessionResize, input);
    },
    async closeTerminalSession(input: TerminalSessionReferenceInput) {
      await invoke<void>(IPC_CHANNELS.terminalSessionClose, input);
    },
    onTerminalSessionEvent(listener) {
      return subscribeIpcEvent(
        IPC_CHANNELS.terminalSessionEvent,
        (v) => terminalSessionEventSchema.parse(v),
        listener,
      );
    },
    async confirmWorkspaceTerminalTabOpened(input: WorkspaceTerminalTabOpenedInput) {
      await invoke<void>(IPC_CHANNELS.workspaceTerminalOpened, input);
    },
    onWorkspaceTerminalTabOpenRequested(listener) {
      return subscribeIpcEvent(
        IPC_CHANNELS.workspaceTerminalOpenRequested,
        (v) => workspaceTerminalTabOpenRequestSchema.parse(v),
        listener,
      );
    },
    onWorkspaceTerminalTabCloseRequested(listener) {
      return subscribeIpcEvent(
        IPC_CHANNELS.workspaceTerminalCloseRequested,
        (v) => workspaceTerminalTabCloseRequestSchema.parse(v),
        listener,
      );
    },
    async confirmWorkspaceBrowserTabOpened(input: WorkspaceBrowserTabOpenedInput) {
      await invoke<void>(IPC_CHANNELS.workspaceBrowserOpened, input);
    },
    onWorkspaceBrowserTabOpenRequested(listener) {
      return subscribeIpcEvent(
        IPC_CHANNELS.workspaceBrowserOpenRequested,
        (v) => workspaceBrowserTabOpenRequestSchema.parse(v),
        listener,
      );
    },
    onWorkspaceBrowserTabCloseRequested(listener) {
      return subscribeIpcEvent(
        IPC_CHANNELS.workspaceBrowserCloseRequested,
        (v) => workspaceBrowserTabCloseRequestSchema.parse(v),
        listener,
      );
    },
    onWorkspaceBrowserTabGroupsUpdated(listener) {
      return subscribeIpcEvent(
        IPC_CHANNELS.workspaceBrowserGroupsUpdated,
        (v) => workspaceBrowserTabGroupsSyncEventSchema.parse(v),
        listener,
      );
    },
    getBrowserConfiguration() {
      return invoke<BridgeResult<"getBrowserConfiguration">>(IPC_CHANNELS.browserGetConfiguration);
    },
    saveBrowserConfiguration(input: BrowserConfiguration) {
      return invoke<BridgeResult<"saveBrowserConfiguration">>(IPC_CHANNELS.browserSaveConfiguration, input);
    },
    clearBrowserData() {
      return invoke<BridgeResult<"clearBrowserData">>(IPC_CHANNELS.browserClearData);
    },
    chooseBrowserDownloadDirectory() {
      return invoke<BridgeResult<"chooseBrowserDownloadDirectory">>(
        IPC_CHANNELS.browserChooseDownloadDirectory,
      );
    },
    getBrowserDefaultDownloadDirectory() {
      return invoke<BridgeResult<"getBrowserDefaultDownloadDirectory">>(
        IPC_CHANNELS.browserGetDefaultDownloadDirectory,
      );
    },
    getBrowserSavedPasswords() {
      return invoke<BridgeResult<"getBrowserSavedPasswords">>(IPC_CHANNELS.browserGetSavedPasswords);
    },
    revealBrowserPassword(input) {
      return invoke<BridgeResult<"revealBrowserPassword">>(IPC_CHANNELS.browserRevealPassword, input);
    },
    openManagedBrowser(input: ManagedBrowserOpenInput) {
      return invoke<BridgeResult<"openManagedBrowser">>(IPC_CHANNELS.managedBrowserOpen, input);
    },
    async navigateManagedBrowser(input: ManagedBrowserNavigateInput) {
      await invoke<void>(IPC_CHANNELS.managedBrowserNavigate, input);
    },
    async commandManagedBrowser(input: ManagedBrowserCommandInput) {
      await invoke<void>(IPC_CHANNELS.managedBrowserCommand, input);
    },
    captureManagedBrowser(input: ManagedBrowserReferenceInput) {
      return invoke<BridgeResult<"captureManagedBrowser">>(IPC_CHANNELS.managedBrowserCapture, input);
    },
    setManagedBrowserBounds(input: ManagedBrowserBoundsInput) {
      ipcRenderer.send(IPC_CHANNELS.managedBrowserSetBounds, input);
      return Promise.resolve();
    },
    async closeManagedBrowser(input: ManagedBrowserReferenceInput) {
      await invoke<void>(IPC_CHANNELS.managedBrowserClose, input);
    },
    onManagedBrowserEvent(listener) {
      return subscribeIpcEvent(
        IPC_CHANNELS.managedBrowserEvent,
        (v) => managedBrowserEventSchema.parse(v),
        listener,
      );
    },
    listCustomWallpapers() {
      return invoke<CustomWallpaperAsset[]>(IPC_CHANNELS.appearanceListWallpapers).then((value) =>
        customWallpaperAssetListSchema.parse(value),
      );
    },
    importCustomWallpaper() {
      return invoke<CustomWallpaperAsset | null>(IPC_CHANNELS.appearanceImportWallpaper).then((value) =>
        customWallpaperImportResultSchema.parse(value),
      );
    },
    async deleteCustomWallpaper(input: DeleteCustomWallpaperInput) {
      await invoke<void>(IPC_CHANNELS.appearanceDeleteWallpaper, input);
    },
    async closeWindow() {
      await invoke<void>(IPC_CHANNELS.windowClose);
    },
    async minimizeWindow() {
      await invoke<void>(IPC_CHANNELS.windowMinimize);
    },
    async toggleMaximizeWindow() {
      await invoke<void>(IPC_CHANNELS.windowToggleMaximize);
    },
    getWindowState() {
      return invoke<BridgeResult<"getWindowState">>(IPC_CHANNELS.windowGetState);
    },
    onWindowStateChanged(listener) {
      return subscribeIpcEvent(IPC_CHANNELS.windowStateChanged, (v) => v as WindowState, listener);
    },
    async syncWindowThemeAppearance(input: WindowThemeAppearanceInput) {
      await invoke<void>(IPC_CHANNELS.windowSyncThemeAppearance, input);
    },
    async writeClipboardText(text: string) {
      await invoke<void>(IPC_CHANNELS.clipboardWriteText, text);
    },
    getRuntimeInfo() {
      return invoke<BridgeResult<"getRuntimeInfo">>(IPC_CHANNELS.runtimeGetInfo);
    },
    getApplicationStorageLocation() {
      return invoke<ApplicationStorageLocation>(IPC_CHANNELS.applicationSettingsGetStorageLocation);
    },
    chooseApplicationStorageLocation() {
      return invoke<ApplicationStorageLocation | null>(
        IPC_CHANNELS.applicationSettingsChooseStorageLocation,
      );
    },
    resetApplicationStorageLocation() {
      return invoke<ApplicationStorageLocation>(IPC_CHANNELS.applicationSettingsResetStorageLocation);
    },
  };
}
