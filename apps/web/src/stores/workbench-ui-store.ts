import { startupSession } from "./workbench-session.js";
import { setMermaidThemes as configureMermaidThemes } from "../lib/mermaid.js";
import { normalizeMermaidThemes } from "../lib/mermaid-theme-settings.js";
import type { MermaidThemeSettings } from "@agent/protocol";
import type { TaskContextScope } from "@agent/protocol";
import { create } from "zustand";
import { teamChatTabId } from "../features/chat/workbench-split/workbench-tabs.js";
import {
  DEFAULT_APPEARANCE_WALLPAPER,
  DEFAULT_APPLICATION_SETTINGS,
  DEFAULT_ICON_THEME_ID,
  DEFAULT_TERMINAL_CONFIGURATION,
  type AppearanceWallpaperConfiguration,
  type ApplicationAppearanceConfiguration,
  type ConfigurationWorkspaceKind,
  type IconThemeId,
  type TerminalConfiguration,
  type ThemeMode,
} from "@agent/protocol";
import type { ComposerQuoteSourceKind } from "../components/selection/text-selection-actions.js";

export type { ThemeMode };

export type ActivityView = "conversations" | "team" | "tasks" | "settings" | "schedules" | "display";

export type AppearanceThemeCenterTab = "colors" | "icons" | "wallpaper";

export type SettingsSection =
  | "accounts"
  | "about"
  | "general"
  | "models"
  | "reasoning"
  | "agents"
  | "memory"
  | "mcp"
  | "skills"
  | "plugins"
  | "permissions"
  | "browser"
  | "computer-use"
  | "terminal"
  | "voice"
  | "sounds"
  | "archived"
  | "appearance";

export type ConversationReviewViewRequest = { requestId: string; conversationId: string; runId: string | null; path: string | null };

export type ConfigurationWorkspaceTarget = {
  configurationId: string;
  kind: ConfigurationWorkspaceKind;
  title: string;
};

export type AgentPromptWorkspaceTarget = {
  agentId: string;
  title: string;
};

export type ActiveSettingsWorkspaceTarget =
  | { kind: "agent-prompt"; target: AgentPromptWorkspaceTarget }
  | { kind: "configuration"; target: ConfigurationWorkspaceTarget };

export function resolveActiveSettingsWorkspaceTarget(
  activeActivity: ActivityView,
  settingsSection: SettingsSection,
  agentPromptWorkspaceTarget: AgentPromptWorkspaceTarget | null,
  configurationWorkspaceTarget: ConfigurationWorkspaceTarget | null,
): ActiveSettingsWorkspaceTarget | null {
  if (activeActivity !== "settings") return null;
  if (settingsSection === "agents" && agentPromptWorkspaceTarget !== null) {
    return { kind: "agent-prompt", target: agentPromptWorkspaceTarget };
  }
  if (
    configurationWorkspaceTarget !== null
    && (
      (settingsSection === "mcp" && configurationWorkspaceTarget.kind === "mcp")
      || (settingsSection === "skills" && configurationWorkspaceTarget.kind === "skill")
    )
  ) {
    return { kind: "configuration", target: configurationWorkspaceTarget };
  }
  return null;
}

export const PROJECT_NAVIGATOR_WIDTH_RANGE = {
  min: 220,
  max: 420,
} as const;

export const FILE_PANEL_WIDTH_RANGE = {
  min: 320,
  max: 960,
} as const;

export const SETTINGS_NAVIGATION_WIDTH_RANGE = { min: 200, max: 360 } as const;

export function clampWorkbenchPanelWidth(
  width: number,
  range: { min: number; max: number },
): number {
  return Math.min(range.max, Math.max(range.min, Math.round(width)));
}

export type TaskListViewRequest = { workspaceId: string; scope: TaskContextScope; taskId?: string; requestId: string };

export type ComposerQuoteRequest = {
  requestId: string;
  conversationId?: string;
  text: string;
  sourceKind?: ComposerQuoteSourceKind;
  sourceLabel?: string;
  sourceDetail?: string;
  lineRange?: string;
};

export type ComposerAttachmentRequest = {
  requestId: string;
  conversationId?: string;
  base64: string;
  mimeType: string;
  name: string;
};

export type SideChatQuoteRequest = {
  requestId: string;
  sourceConversationId: string;
  text: string;
  sourceKind?: ComposerQuoteSourceKind;
  sourceLabel?: string;
  sourceDetail?: string;
  lineRange?: string;
};

export type PluginDetailViewRequest = {
  pluginId: string;
  requestId: string;
  section: "overview" | "config";
};

export type SideBrowserUrlRequest = {
  requestId: string;
  url: string;
  title?: string;
};

type WorkbenchUiState = {
  isGlobalSearchOpen: boolean;
  setGlobalSearchOpen: (open: boolean) => void;
  taskListViewRequest: TaskListViewRequest | null;
  openTaskList: (input: Omit<TaskListViewRequest, "requestId">) => void;
  teamChatDetailsTarget: { instanceId: string; section: "info" | "history" | "settings"; requestId: string } | null;
  openTeamChatDetails: (input: { instanceId: string; section: "info" | "history" | "settings" }) => void;
  teamChatCoordinationTarget: { instanceId: string; agentId?: string; timelineItemId?: string; messageId?: string; sequence?: number; requestId: string } | null;
  openTeamChatCoordination: (input: { instanceId: string; agentId?: string; timelineItemId?: string; messageId?: string; sequence?: number }) => void;
  conversationReviewViewRequest: ConversationReviewViewRequest | null;
  openConversationReview: (input: Omit<ConversationReviewViewRequest, "requestId">) => void;
  backgroundCommandViewRequest: { requestId: string; conversationId: string; commandId: string; name: string } | null;
  openBackgroundCommandView: (input: { conversationId: string; commandId: string; name: string }) => void;
  conversationTerminalViewRequest: { requestId: string; conversationId: string; terminalId: string; name: string } | null;
  openConversationTerminalView: (input: { conversationId: string; terminalId: string; name: string }) => void;
  composerQuoteRequest: ComposerQuoteRequest | null;
  quoteTextToComposer: (input: Omit<ComposerQuoteRequest, "requestId">) => void;
  clearComposerQuoteRequest: (requestId: string) => void;
  composerAttachmentRequest: ComposerAttachmentRequest | null;
  attachImageToComposer: (input: Omit<ComposerAttachmentRequest, "requestId">) => void;
  clearComposerAttachmentRequest: (requestId: string) => void;
  sideChatQuoteRequest: SideChatQuoteRequest | null;
  openSideChatWithQuote: (input: Omit<SideChatQuoteRequest, "requestId">) => void;
  clearSideChatQuoteRequest: (requestId: string) => void;
  sideBrowserUrlRequest: SideBrowserUrlRequest | null;
  openUrlInSideBrowser: (input: { url: string; title?: string }) => void;
  clearSideBrowserUrlRequest: (requestId: string) => void;
  mermaidThemes: MermaidThemeSettings;
  setMermaidThemes: (settings: MermaidThemeSettings) => void;
  uiFontSize: number;
  chatFontSize: number;
  codeFontSize: number;
  setAppearanceFontSize: (field: "uiFontSize" | "chatFontSize" | "codeFontSize", size: number) => void;
  activeActivity: ActivityView;
  teamWorkspaceTarget: { teamId: string; instanceId: string } | null;
  openTeamWorkspace: (target: { teamId: string; instanceId: string }) => void;
  teamChatTarget: { instanceId: string; messageId?: string } | null;
  openTeamChat: (target: { instanceId: string; messageId?: string }) => void;
  closeTeamChat: () => void;
  agentPromptWorkspaceTarget: AgentPromptWorkspaceTarget | null;
  configurationWorkspaceRevision: number;
  configurationWorkspaceTarget: ConfigurationWorkspaceTarget | null;
  filePanelOpenByConversationId: Record<string, boolean>;
  filePanelWidth: number;
  filePanelWidthsByConversationId: Record<string, number>;
  isFilePanelOpen: boolean;
  isProjectNavigatorOpen: boolean;
  isRightSidebarMaximized: boolean;
  isSettingsFilePanelOpen: boolean;
  closeAgentPromptWorkspace: (agentId?: string) => void;
  closeConfigurationWorkspace: (target?: Pick<ConfigurationWorkspaceTarget, "configurationId" | "kind">) => void;
  notifyConfigurationWorkspaceChanged: () => void;
  openAgentPromptWorkspace: (target: AgentPromptWorkspaceTarget) => void;
  openConfigurationWorkspace: (target: ConfigurationWorkspaceTarget) => void;
  projectNavigatorWidth: number;
  appearanceThemeCenterTab: AppearanceThemeCenterTab | null;
  setAppearanceThemeCenterTab: (tab: AppearanceThemeCenterTab | null) => void;
  settingsSection: SettingsSection;
  settingsNavigationWidth: number;
  setSettingsNavigationWidth: (width: number) => void;
  setFilePanelOpen: (isOpen: boolean) => void;
  setFilePanelOpenForConversation: (conversationId: string, isOpen: boolean) => void;
  setFilePanelWidth: (width: number) => void;
  setFilePanelWidthForConversation: (conversationId: string, width: number) => void;
  setRightSidebarMaximized: (maximized: boolean) => void;
  setActiveActivity: (activity: ActivityView) => void;
  hydrateAppearance: (appearance: ApplicationAppearanceConfiguration) => void;
  setProjectNavigatorOpen: (isOpen: boolean) => void;
  setProjectNavigatorWidth: (width: number) => void;
  setSettingsFilePanelOpen: (isOpen: boolean) => void;
  setSettings: () => void;
  setSettingsSection: (settingsSection: SettingsSection) => void;
  setTerminalConfiguration: (terminalConfiguration: TerminalConfiguration) => void;
  iconThemeId: IconThemeId;
  setIconThemeId: (iconThemeId: IconThemeId) => void;
  setThemeId: (themeId: string | null, baseAppearance?: "light" | "dark") => void;
  setThemeMode: (themeMode: ThemeMode, options?: { clearTheme?: boolean }) => void;
  terminalConfiguration: TerminalConfiguration;
  themeId: string | null;
  themeMode: ThemeMode;
  wallpaper: AppearanceWallpaperConfiguration;
  setWallpaper: (wallpaper: AppearanceWallpaperConfiguration) => void;
  updateWallpaper: (patch: Partial<AppearanceWallpaperConfiguration>) => void;
  customWallpapersRevision: number;
  notifyCustomWallpapersChanged: () => void;
  pluginCatalogRevision: number;
  notifyPluginCatalogChanged: () => void;
  pluginDetailViewRequest: PluginDetailViewRequest | null;
  openPluginDetail: (input: { pluginId: string; section?: "overview" | "config" }) => void;
  clearPluginDetailViewRequest: (requestId: string) => void;
  toggleFilePanel: () => void;
  toggleProjectNavigator: () => void;
  toggleRightSidebarMaximized: () => void;
  toggleSettingsFilePanel: () => void;
  toggleThemeMode: (currentResolvedMode?: "light" | "dark") => void;
};

/**
 * This store is deliberately limited to disposable interface state. Sessions,
 * tasks, and agent execution will be queried from AgentClient when available.
 */
export const useWorkbenchUiStore = create<WorkbenchUiState>()((set) => ({
  isGlobalSearchOpen: false,
  setGlobalSearchOpen: (isGlobalSearchOpen) => set({ isGlobalSearchOpen }),
  taskListViewRequest: null,
  openTaskList: input => set(state => ({ taskListViewRequest: { ...input, requestId: crypto.randomUUID() },
    filePanelOpenByConversationId: { ...state.filePanelOpenByConversationId, [input.workspaceId]: true } })),
  teamChatDetailsTarget: null,
  openTeamChatDetails: input => set(state => ({ teamChatDetailsTarget: { ...input, requestId: crypto.randomUUID() },
    filePanelOpenByConversationId: { ...state.filePanelOpenByConversationId, [teamChatTabId(input.instanceId)]: true } })),
  teamChatCoordinationTarget: null,
  openTeamChatCoordination: input => set(state => ({ teamChatCoordinationTarget: { ...input, requestId: crypto.randomUUID() },
    filePanelOpenByConversationId: { ...state.filePanelOpenByConversationId, [teamChatTabId(input.instanceId)]: true } })),
  conversationReviewViewRequest: null,
  openConversationReview: input => set(state => ({ conversationReviewViewRequest: { ...input, requestId: crypto.randomUUID() },
    filePanelOpenByConversationId: { ...state.filePanelOpenByConversationId, [input.conversationId]: true } })),
  backgroundCommandViewRequest: null,
  openBackgroundCommandView: (input) => set(state => ({
    backgroundCommandViewRequest: { ...input, requestId: crypto.randomUUID() },
    filePanelOpenByConversationId: { ...state.filePanelOpenByConversationId, [input.conversationId]: true },
  })),
  conversationTerminalViewRequest: null,
  openConversationTerminalView: (input) => set(state => ({
    conversationTerminalViewRequest: { ...input, requestId: crypto.randomUUID() },
    filePanelOpenByConversationId: { ...state.filePanelOpenByConversationId, [input.conversationId]: true },
  })),
  composerQuoteRequest: null,
  quoteTextToComposer: (input) => set({
    composerQuoteRequest: { ...input, requestId: crypto.randomUUID() },
  }),
  clearComposerQuoteRequest: (requestId) => set((state) => (
    state.composerQuoteRequest?.requestId === requestId ? { composerQuoteRequest: null } : state
  )),
  composerAttachmentRequest: null,
  attachImageToComposer: (input) => set({
    composerAttachmentRequest: { ...input, requestId: crypto.randomUUID() },
  }),
  clearComposerAttachmentRequest: (requestId) => set((state) => (
    state.composerAttachmentRequest?.requestId === requestId ? { composerAttachmentRequest: null } : state
  )),
  sideChatQuoteRequest: null,
  openSideChatWithQuote: (input) => set((state) => ({
    sideChatQuoteRequest: { ...input, requestId: crypto.randomUUID() },
    filePanelOpenByConversationId: { ...state.filePanelOpenByConversationId, [input.sourceConversationId]: true },
  })),
  clearSideChatQuoteRequest: (requestId) => set((state) => (
    state.sideChatQuoteRequest?.requestId === requestId ? { sideChatQuoteRequest: null } : state
  )),
  sideBrowserUrlRequest: null,
  openUrlInSideBrowser: (input) => set({
    sideBrowserUrlRequest: { ...input, requestId: crypto.randomUUID() },
  }),
  clearSideBrowserUrlRequest: (requestId) => set((state) => (
    state.sideBrowserUrlRequest?.requestId === requestId ? { sideBrowserUrlRequest: null } : state
  )),
  mermaidThemes: DEFAULT_APPLICATION_SETTINGS.appearance.mermaidThemes,
  setMermaidThemes: (settings) => {
    const normalized = normalizeMermaidThemes(settings);
    configureMermaidThemes(normalized);
    set({ mermaidThemes: normalized });
  },
  uiFontSize: DEFAULT_APPLICATION_SETTINGS.appearance.uiFontSize,
  chatFontSize: DEFAULT_APPLICATION_SETTINGS.appearance.chatFontSize,
  codeFontSize: DEFAULT_APPLICATION_SETTINGS.appearance.codeFontSize,
  setAppearanceFontSize: (field, size) => set({ [field]: size }),
  activeActivity: startupSession?.activity ?? "conversations",
  teamWorkspaceTarget: null,
  openTeamWorkspace: (target) => set({
    activeActivity: "team",
    isRightSidebarMaximized: false,
    teamWorkspaceTarget: target,
  }),
  teamChatTarget: startupSession?.teamChatId ? { instanceId: startupSession.teamChatId } : null,
  openTeamChat: (target) => set({
    activeActivity: "conversations",
    isRightSidebarMaximized: false,
    teamChatTarget: target,
    isProjectNavigatorOpen: true,
  }),
  closeTeamChat: () => set({ teamChatTarget: null }),
  agentPromptWorkspaceTarget: null,
  configurationWorkspaceRevision: 0,
  configurationWorkspaceTarget: null,
  filePanelOpenByConversationId: startupSession?.file ? { [startupSession.file.conversationId]: true } : {},
  filePanelWidth: DEFAULT_APPLICATION_SETTINGS.appearance.filePanelWidth,
  filePanelWidthsByConversationId: {},
  isFilePanelOpen: true,
  isProjectNavigatorOpen: true,
  isRightSidebarMaximized: false,
  isSettingsFilePanelOpen: false,
  closeAgentPromptWorkspace: (agentId) => set((state) => (
    state.agentPromptWorkspaceTarget !== null
    && (agentId === undefined || state.agentPromptWorkspaceTarget.agentId === agentId)
      ? { agentPromptWorkspaceTarget: null }
      : state
  )),
  closeConfigurationWorkspace: (target) => set((state) => (
    state.configurationWorkspaceTarget !== null
    && (
      target === undefined
      || (
        state.configurationWorkspaceTarget.configurationId === target.configurationId
        && state.configurationWorkspaceTarget.kind === target.kind
      )
    )
      ? { configurationWorkspaceTarget: null }
      : state
  )),
  notifyConfigurationWorkspaceChanged: () => set((state) => ({
    configurationWorkspaceRevision: state.configurationWorkspaceRevision + 1,
  })),
  openAgentPromptWorkspace: (agentPromptWorkspaceTarget) => set({
    agentPromptWorkspaceTarget,
    configurationWorkspaceTarget: null,
    isSettingsFilePanelOpen: true,
  }),
  openConfigurationWorkspace: (configurationWorkspaceTarget) => set({
    agentPromptWorkspaceTarget: null,
    configurationWorkspaceTarget,
    isSettingsFilePanelOpen: true,
  }),
  projectNavigatorWidth: DEFAULT_APPLICATION_SETTINGS.appearance.projectNavigatorWidth,
  settingsSection: startupSession?.settingsSection ?? "general",
  settingsNavigationWidth: 240,
  setSettingsNavigationWidth: (width) => set({
    settingsNavigationWidth: clampWorkbenchPanelWidth(width, SETTINGS_NAVIGATION_WIDTH_RANGE),
  }),
  setFilePanelOpen: (isFilePanelOpen) => set((state) => ({
    isFilePanelOpen,
    isRightSidebarMaximized: isFilePanelOpen ? state.isRightSidebarMaximized : false,
  })),
  setFilePanelOpenForConversation: (conversationId, isOpen) => set((state) => ({
    filePanelOpenByConversationId: {
      ...state.filePanelOpenByConversationId,
      [conversationId]: isOpen,
    },
    isRightSidebarMaximized: isOpen ? state.isRightSidebarMaximized : false,
  })),
  setFilePanelWidth: (filePanelWidth) =>
    set({
      filePanelWidth: clampWorkbenchPanelWidth(
        filePanelWidth,
        FILE_PANEL_WIDTH_RANGE,
      ),
    }),
  setFilePanelWidthForConversation: (conversationId, width) =>
    set((state) => ({
      filePanelWidthsByConversationId: {
        ...state.filePanelWidthsByConversationId,
        [conversationId]: clampWorkbenchPanelWidth(
          width,
          FILE_PANEL_WIDTH_RANGE,
        ),
      },
    })),
  setRightSidebarMaximized: (isRightSidebarMaximized) => set({ isRightSidebarMaximized }),
  setActiveActivity: (activeActivity) => set({ activeActivity, isRightSidebarMaximized: false }),
  hydrateAppearance: (appearance) => {
    configureMermaidThemes(appearance.mermaidThemes);
    set({
      mermaidThemes: appearance.mermaidThemes,
      uiFontSize: appearance.uiFontSize,
      chatFontSize: appearance.chatFontSize,
      codeFontSize: appearance.codeFontSize,
      filePanelWidth: clampWorkbenchPanelWidth(
        appearance.filePanelWidth,
        FILE_PANEL_WIDTH_RANGE,
      ),
      isFilePanelOpen: appearance.filePanelOpen,
      isProjectNavigatorOpen: appearance.projectNavigatorOpen,
      projectNavigatorWidth: clampWorkbenchPanelWidth(
        appearance.projectNavigatorWidth,
        PROJECT_NAVIGATOR_WIDTH_RANGE,
      ),
      iconThemeId: appearance.iconThemeId,
      themeId: appearance.themeId ?? null,
      themeMode: appearance.themeMode,
      wallpaper: structuredClone(appearance.wallpaper),
      settingsNavigationWidth: appearance.settingsNavigationWidth,
    });
  },
  customWallpapersRevision: 0,
  notifyCustomWallpapersChanged: () => set((state) => ({
    customWallpapersRevision: state.customWallpapersRevision + 1,
  })),
  pluginCatalogRevision: 0,
  notifyPluginCatalogChanged: () => set((state) => ({
    pluginCatalogRevision: state.pluginCatalogRevision + 1,
  })),
  pluginDetailViewRequest: null,
  openPluginDetail: (input) => set({
    activeActivity: "settings",
    isRightSidebarMaximized: false,
    pluginDetailViewRequest: {
      pluginId: input.pluginId,
      requestId: crypto.randomUUID(),
      section: input.section ?? "overview",
    },
    settingsSection: "plugins",
  }),
  clearPluginDetailViewRequest: (requestId) => set((state) => (
    state.pluginDetailViewRequest?.requestId === requestId ? { pluginDetailViewRequest: null } : state
  )),
  setProjectNavigatorOpen: (isProjectNavigatorOpen) =>
    set({ isProjectNavigatorOpen }),
  setProjectNavigatorWidth: (projectNavigatorWidth) =>
    set({
      projectNavigatorWidth: clampWorkbenchPanelWidth(
        projectNavigatorWidth,
        PROJECT_NAVIGATOR_WIDTH_RANGE,
      ),
    }),
  setSettingsFilePanelOpen: (isSettingsFilePanelOpen) => set((state) => ({
    isSettingsFilePanelOpen,
    isRightSidebarMaximized: isSettingsFilePanelOpen ? state.isRightSidebarMaximized : false,
  })),
  setSettings: () => set({ activeActivity: "settings", isRightSidebarMaximized: false }),
  appearanceThemeCenterTab: null,
  setAppearanceThemeCenterTab: (appearanceThemeCenterTab) => set({ appearanceThemeCenterTab }),
  setSettingsSection: (settingsSection) => set({ settingsSection }),
  setTerminalConfiguration: (terminalConfiguration) => set({ terminalConfiguration }),
  iconThemeId: DEFAULT_ICON_THEME_ID,
  setIconThemeId: (iconThemeId) => set({ iconThemeId }),
  setThemeId: (themeId, baseAppearance) => set((state) => ({
    themeId,
    ...(baseAppearance === undefined ? {} : { themeMode: baseAppearance }),
    ...(themeId === null && baseAppearance === undefined ? { themeMode: state.themeMode } : {}),
  })),
  setThemeMode: (themeMode, options) => set((state) => ({
    themeId: options?.clearTheme === true ? null : state.themeId,
    themeMode,
  })),
  terminalConfiguration: structuredClone(DEFAULT_TERMINAL_CONFIGURATION),
  themeId: null,
  themeMode: "system",
  wallpaper: structuredClone(DEFAULT_APPEARANCE_WALLPAPER),
  setWallpaper: (wallpaper) => set({ wallpaper: structuredClone(wallpaper) }),
  updateWallpaper: (patch) => set((state) => ({
    wallpaper: { ...state.wallpaper, ...patch },
  })),
  toggleFilePanel: () =>
    set((state) => ({
      isFilePanelOpen: !state.isFilePanelOpen,
      isRightSidebarMaximized: state.isFilePanelOpen ? false : state.isRightSidebarMaximized,
    })),
  toggleProjectNavigator: () =>
    set((state) => ({ isProjectNavigatorOpen: !state.isProjectNavigatorOpen })),
  toggleRightSidebarMaximized: () =>
    set((state) => ({ isRightSidebarMaximized: !state.isRightSidebarMaximized })),
  toggleSettingsFilePanel: () =>
    set((state) => ({
      isSettingsFilePanelOpen: !state.isSettingsFilePanelOpen,
      isRightSidebarMaximized: state.isSettingsFilePanelOpen ? false : state.isRightSidebarMaximized,
    })),
  toggleThemeMode: (currentResolvedMode) =>
    set((state) => {
      const resolved = currentResolvedMode ?? (state.themeMode === "dark" ? "dark" : "light");
      return { themeMode: resolved === "light" ? "dark" : "light" };
    }),
}));
