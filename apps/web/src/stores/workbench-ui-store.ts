import { setMermaidThemes as configureMermaidThemes } from "../lib/mermaid.js";
import { normalizeMermaidThemes } from "../lib/mermaid-theme-settings.js";
import type { MermaidThemeSettings } from "@agent/protocol";
import type { TaskContextScope } from "@agent/protocol";
import { create } from "zustand";
import { teamChatTabId } from "../features/chat/workbench-tabs.js";
import {
  DEFAULT_APPLICATION_SETTINGS,
  DEFAULT_TERMINAL_CONFIGURATION,
  type ApplicationAppearanceConfiguration,
  type ConfigurationWorkspaceKind,
  type TerminalConfiguration,
} from "@agent/protocol";

export type ActivityView = "conversations" | "team" | "tasks" | "settings" | "schedules";

export type SettingsSection =
  | "accounts"
  | "about"
  | "general"
  | "models"
  | "reasoning"
  | "agents"
  | "mcp"
  | "skills"
  | "plugins"
  | "permissions"
  | "browser"
  | "computer-use"
  | "terminal"
  | "archived"
  | "appearance";

export type ThemeMode = "light" | "dark";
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
  isSettingsFilePanelOpen: boolean;
  closeAgentPromptWorkspace: (agentId?: string) => void;
  closeConfigurationWorkspace: (target?: Pick<ConfigurationWorkspaceTarget, "configurationId" | "kind">) => void;
  notifyConfigurationWorkspaceChanged: () => void;
  openAgentPromptWorkspace: (target: AgentPromptWorkspaceTarget) => void;
  openConfigurationWorkspace: (target: ConfigurationWorkspaceTarget) => void;
  projectNavigatorWidth: number;
  settingsSection: SettingsSection;
  settingsNavigationWidth: number;
  setSettingsNavigationWidth: (width: number) => void;
  setFilePanelOpen: (isOpen: boolean) => void;
  setFilePanelOpenForConversation: (conversationId: string, isOpen: boolean) => void;
  setFilePanelWidth: (width: number) => void;
  setFilePanelWidthForConversation: (conversationId: string, width: number) => void;
  setActiveActivity: (activity: ActivityView) => void;
  hydrateAppearance: (appearance: ApplicationAppearanceConfiguration) => void;
  setProjectNavigatorOpen: (isOpen: boolean) => void;
  setProjectNavigatorWidth: (width: number) => void;
  setSettingsFilePanelOpen: (isOpen: boolean) => void;
  setSettings: () => void;
  setSettingsSection: (settingsSection: SettingsSection) => void;
  setTerminalConfiguration: (terminalConfiguration: TerminalConfiguration) => void;
  setThemeId: (themeId: string | null, baseAppearance?: ThemeMode) => void;
  setThemeMode: (themeMode: ThemeMode) => void;
  terminalConfiguration: TerminalConfiguration;
  themeId: string | null;
  themeMode: ThemeMode;
  pluginCatalogRevision: number;
  notifyPluginCatalogChanged: () => void;
  toggleFilePanel: () => void;
  toggleProjectNavigator: () => void;
  toggleSettingsFilePanel: () => void;
  toggleThemeMode: () => void;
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
  activeActivity: "conversations",
  teamWorkspaceTarget: null,
  openTeamWorkspace: (target) => set({ activeActivity: "team", teamWorkspaceTarget: target }),
  teamChatTarget: null,
  openTeamChat: (target) => set({ activeActivity: "conversations", teamChatTarget: target, isProjectNavigatorOpen: true }),
  closeTeamChat: () => set({ teamChatTarget: null }),
  agentPromptWorkspaceTarget: null,
  configurationWorkspaceRevision: 0,
  configurationWorkspaceTarget: null,
  filePanelOpenByConversationId: {},
  filePanelWidth: DEFAULT_APPLICATION_SETTINGS.appearance.filePanelWidth,
  filePanelWidthsByConversationId: {},
  isFilePanelOpen: true,
  isProjectNavigatorOpen: true,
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
  settingsSection: "general",
  settingsNavigationWidth: 240,
  setSettingsNavigationWidth: (width) => set({
    settingsNavigationWidth: clampWorkbenchPanelWidth(width, SETTINGS_NAVIGATION_WIDTH_RANGE),
  }),
  setFilePanelOpen: (isFilePanelOpen) => set({ isFilePanelOpen }),
  setFilePanelOpenForConversation: (conversationId, isOpen) => set((state) => ({
    filePanelOpenByConversationId: {
      ...state.filePanelOpenByConversationId,
      [conversationId]: isOpen,
    },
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
  setActiveActivity: (activeActivity) => set({ activeActivity }),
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
      themeId: appearance.themeId ?? null,
      themeMode: appearance.themeMode,
      settingsNavigationWidth: appearance.settingsNavigationWidth,
    });
  },
  pluginCatalogRevision: 0,
  notifyPluginCatalogChanged: () => set((state) => ({
    pluginCatalogRevision: state.pluginCatalogRevision + 1,
  })),
  setProjectNavigatorOpen: (isProjectNavigatorOpen) =>
    set({ isProjectNavigatorOpen }),
  setProjectNavigatorWidth: (projectNavigatorWidth) =>
    set({
      projectNavigatorWidth: clampWorkbenchPanelWidth(
        projectNavigatorWidth,
        PROJECT_NAVIGATOR_WIDTH_RANGE,
      ),
    }),
  setSettingsFilePanelOpen: (isSettingsFilePanelOpen) => set({ isSettingsFilePanelOpen }),
  setSettings: () => set({ activeActivity: "settings" }),
  setSettingsSection: (settingsSection) => set({ settingsSection }),
  setTerminalConfiguration: (terminalConfiguration) => set({ terminalConfiguration }),
  setThemeId: (themeId, baseAppearance) => set((state) => ({
    themeId,
    ...(baseAppearance === undefined ? {} : { themeMode: baseAppearance }),
    ...(themeId === null && baseAppearance === undefined ? { themeMode: state.themeMode } : {}),
  })),
  setThemeMode: (themeMode) => set({ themeId: null, themeMode }),
  terminalConfiguration: structuredClone(DEFAULT_TERMINAL_CONFIGURATION),
  themeId: null,
  themeMode: "light",
  toggleFilePanel: () =>
    set((state) => ({ isFilePanelOpen: !state.isFilePanelOpen })),
  toggleProjectNavigator: () =>
    set((state) => ({ isProjectNavigatorOpen: !state.isProjectNavigatorOpen })),
  toggleSettingsFilePanel: () =>
    set((state) => ({ isSettingsFilePanelOpen: !state.isSettingsFilePanelOpen })),
  toggleThemeMode: () =>
    set((state) => ({ themeId: null, themeMode: state.themeMode === "light" ? "dark" : "light" })),
}));
