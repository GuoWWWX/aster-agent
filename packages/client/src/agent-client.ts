import type {
  ApplicationSettings,
  CapabilitySet,
  ConversationRunEvent,
  DesktopBridge,
  ManagedBrowserEvent,
  TeamCollaborationProjection,
  TeamWorkItemExecutionView,
  TerminalSessionEvent,
  VoiceEvent,
  WindowState,
  WorkspaceBrowserTabCloseRequest,
  WorkspaceBrowserTabGroupsSyncEvent,
  WorkspaceBrowserTabOpenRequest,
  WorkspaceTerminalTabCloseRequest,
  WorkspaceTerminalTabOpenRequest,
} from "@agent/protocol";

export type WindowStateListener = (state: WindowState) => void;
export type ConversationRunEventListener = (event: ConversationRunEvent) => void;
export type ApplicationSettingsListener = (settings: ApplicationSettings) => void;
export type TerminalSessionEventListener = (event: TerminalSessionEvent) => void;
export type WorkspaceTerminalTabOpenRequestListener = (
  request: WorkspaceTerminalTabOpenRequest,
) => void;
export type WorkspaceTerminalTabCloseRequestListener = (
  request: WorkspaceTerminalTabCloseRequest,
) => void;
export type WorkspaceBrowserTabOpenRequestListener = (
  request: WorkspaceBrowserTabOpenRequest,
) => void;
export type WorkspaceBrowserTabCloseRequestListener = (
  request: WorkspaceBrowserTabCloseRequest,
) => void;
export type WorkspaceBrowserTabGroupsSyncListener = (
  event: WorkspaceBrowserTabGroupsSyncEvent,
) => void;
export type ManagedBrowserEventListener = (event: ManagedBrowserEvent) => void;
export type VoiceEventListener = (event: VoiceEvent) => void;

type DesktopOnlyBridgeKeys =
  | "setConversationStreamSubscriptions"
  | "setTeamCoordinator"
  | "sendTeamMessage";

type OptionalBridgeKeys =
  | "conversationImageFileAction"
  | "getAppUpdateState"
  | "checkAppUpdate"
  | "downloadAppUpdate"
  | "pauseAppUpdate"
  | "installAppUpdate"
  | "onAppUpdateChanged"
  | "providerAccounts"
  | "listChatGptConnections"
  | "connectChatGpt"
  | "disconnectChatGpt"
  | "syncChatGptModels"
  | "syncWindowThemeAppearance";

type AdaptedBridgeKeys =
  | "getTeamWorkItemExecution"
  | "getTeamCollaborationProjection"
  | "onConversationRunEvent";

/**
 * Renderer-facing runtime port derived directly from the protocol's DesktopBridge.
 * UI code talks only to this contract so Electron, Web, and test implementations stay in sync.
 */
export interface AgentClient
  extends Omit<DesktopBridge, DesktopOnlyBridgeKeys | OptionalBridgeKeys | AdaptedBridgeKeys>,
    Partial<Pick<DesktopBridge, OptionalBridgeKeys>> {
  getCapabilities(): Promise<CapabilitySet>;
  getTeamWorkItemExecution(workItemId: string): Promise<TeamWorkItemExecutionView>;
  getTeamCollaborationProjection(workItemId: string): Promise<TeamCollaborationProjection>;
  onConversationRunEvent(
    listener: ConversationRunEventListener,
    streamingConversationIds?: readonly string[],
    /** Observe already-visible streams without requesting any additional conversations. */
    visibleStreams?: boolean,
  ): () => void;
}
