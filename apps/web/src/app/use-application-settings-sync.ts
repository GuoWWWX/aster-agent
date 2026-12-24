import { shallow } from "zustand/vanilla/shallow";
import { useEffect, useRef } from "react";
import type { ApplicationSettings } from "@agent/protocol";
import type { AgentClient } from "@agent/client";
import { useAgentDirectoryStore } from "../stores/agent-directory-store.js";
import { useApplicationSettingsStore } from "../stores/application-settings-store.js";
import { useWorkbenchUiStore } from "../stores/workbench-ui-store.js";

const SELF_SAVE_ECHO_GRACE_MS = 1000;

function appearanceSyncKey(
  appearance: Pick<ApplicationSettings["appearance"], "themeMode" | "themeId" | "wallpaper">,
): string {
  return `${appearance.themeMode}|${appearance.themeId ?? ""}|${appearance.wallpaper.kind}`;
}

type PersistedInputs = {
  agents: ReturnType<typeof useAgentDirectoryStore.getState>["agents"];
  teams: ReturnType<typeof useAgentDirectoryStore.getState>["teams"];
  iconThemeId: ReturnType<typeof useWorkbenchUiStore.getState>["iconThemeId"];
  mermaidThemes: ReturnType<typeof useWorkbenchUiStore.getState>["mermaidThemes"];
  uiFontSize: number;
  chatFontSize: number;
  codeFontSize: number;
  filePanelOpen: boolean;
  filePanelWidth: number;
  projectNavigatorOpen: boolean;
  projectNavigatorWidth: number;
  settingsNavigationWidth: number;
  themeId: string | null;
  themeMode: ReturnType<typeof useWorkbenchUiStore.getState>["themeMode"];
  wallpaper: ReturnType<typeof useWorkbenchUiStore.getState>["wallpaper"];
  approvalReviewer: ApplicationSettings["general"]["approvalReviewer"];
  closeBehavior: ApplicationSettings["general"]["closeBehavior"];
  defaultPermissionMode: ApplicationSettings["general"]["defaultPermissionMode"];
  defaultMessageDeliveryMode: ApplicationSettings["general"]["defaultMessageDeliveryMode"];
  language: ApplicationSettings["general"]["language"];
  localControlEnabled: boolean;
  sendShortcut: ApplicationSettings["general"]["sendShortcut"];
  fileViewerDefaults: Record<string, string>;
  showRawToolCalls: boolean;
  autoPreviewInChat: boolean;
  showContextUsage: boolean;
  soundEffects: ApplicationSettings["general"]["soundEffects"];
  permissionPolicies: ReturnType<typeof useApplicationSettingsStore.getState>["permissionPolicies"];
};

function readPersistedInputs(): PersistedInputs {
  const workbench = useWorkbenchUiStore.getState();
  const directory = useAgentDirectoryStore.getState();
  const applicationSettings = useApplicationSettingsStore.getState();
  return {
    agents: directory.agents,
    teams: directory.teams,
    iconThemeId: workbench.iconThemeId,
    mermaidThemes: workbench.mermaidThemes,
    uiFontSize: workbench.uiFontSize,
    chatFontSize: workbench.chatFontSize,
    codeFontSize: workbench.codeFontSize,
    filePanelOpen: workbench.isFilePanelOpen,
    filePanelWidth: workbench.filePanelWidth,
    projectNavigatorOpen: workbench.isProjectNavigatorOpen,
    projectNavigatorWidth: workbench.projectNavigatorWidth,
    settingsNavigationWidth: workbench.settingsNavigationWidth,
    themeId: workbench.themeId,
    themeMode: workbench.themeMode,
    wallpaper: workbench.wallpaper,
    approvalReviewer: applicationSettings.approvalReviewer,
    closeBehavior: applicationSettings.closeBehavior,
    defaultPermissionMode: applicationSettings.defaultPermissionMode,
    defaultMessageDeliveryMode: applicationSettings.defaultMessageDeliveryMode,
    language: applicationSettings.language,
    localControlEnabled: applicationSettings.localControlEnabled,
    sendShortcut: applicationSettings.sendShortcut,
    fileViewerDefaults: applicationSettings.fileViewerDefaults,
    showRawToolCalls: applicationSettings.showRawToolCalls,
    autoPreviewInChat: applicationSettings.autoPreviewInChat,
    showContextUsage: applicationSettings.showContextUsage,
    soundEffects: applicationSettings.soundEffects,
    permissionPolicies: applicationSettings.permissionPolicies,
  };
}

function samePersistedInputs(left: PersistedInputs, right: PersistedInputs): boolean {
  return (
    left.agents === right.agents
    && left.teams === right.teams
    && left.iconThemeId === right.iconThemeId
    && left.mermaidThemes === right.mermaidThemes
    && left.uiFontSize === right.uiFontSize
    && left.chatFontSize === right.chatFontSize
    && left.codeFontSize === right.codeFontSize
    && left.filePanelOpen === right.filePanelOpen
    && left.filePanelWidth === right.filePanelWidth
    && left.projectNavigatorOpen === right.projectNavigatorOpen
    && left.projectNavigatorWidth === right.projectNavigatorWidth
    && left.settingsNavigationWidth === right.settingsNavigationWidth
    && left.themeId === right.themeId
    && left.themeMode === right.themeMode
    && left.wallpaper.blur === right.wallpaper.blur
    && left.wallpaper.customWallpaperId === right.wallpaper.customWallpaperId
    && left.wallpaper.kind === right.wallpaper.kind
    && left.wallpaper.opacity === right.wallpaper.opacity
    && left.wallpaper.presetId === right.wallpaper.presetId
    && left.wallpaper.reduceMotion === right.wallpaper.reduceMotion
    && left.wallpaper.surfaceOpacity === right.wallpaper.surfaceOpacity
    && left.approvalReviewer === right.approvalReviewer
    && left.closeBehavior === right.closeBehavior
    && left.defaultPermissionMode === right.defaultPermissionMode
    && left.defaultMessageDeliveryMode === right.defaultMessageDeliveryMode
    && left.language === right.language
    && left.localControlEnabled === right.localControlEnabled
    && left.sendShortcut === right.sendShortcut
    && shallow(left.fileViewerDefaults, right.fileViewerDefaults)
    && left.showRawToolCalls === right.showRawToolCalls
    && left.autoPreviewInChat === right.autoPreviewInChat
    && left.showContextUsage === right.showContextUsage
    && left.soundEffects.approvalRequired === right.soundEffects.approvalRequired
    && left.soundEffects.enabled === right.soundEffects.enabled
    && left.soundEffects.messageCompleted === right.soundEffects.messageCompleted
    && left.soundEffects.onlyWhenUnfocused === right.soundEffects.onlyWhenUnfocused
    && left.soundEffects.theme === right.soundEffects.theme
    && left.soundEffects.userQuestion === right.soundEffects.userQuestion
    && left.soundEffects.voiceCallLifecycle === right.soundEffects.voiceCallLifecycle
    && left.soundEffects.voiceMuteToggle === right.soundEffects.voiceMuteToggle
    && left.soundEffects.volume === right.soundEffects.volume
    && left.permissionPolicies === right.permissionPolicies
  );
}

function canonicalJson(value: unknown): string {
  if (Array.isArray(value)) {
    return `[${value.map((item) => (item === undefined ? "null" : canonicalJson(item))).join(",")}]`;
  }
  if (typeof value === "object" && value !== null) {
    const record = value as Record<string, unknown>;
    const entries = Object.keys(record)
      .sort()
      .flatMap((key) => {
        const entry = record[key];
        return entry === undefined ? [] : [`${JSON.stringify(key)}:${canonicalJson(entry)}`];
      });
    return `{${entries.join(",")}}`;
  }
  return JSON.stringify(value) ?? "null";
}

function applicationSettingsSnapshot(): ApplicationSettings {
  const workbench = useWorkbenchUiStore.getState();
  const directory = useAgentDirectoryStore.getState();
  const applicationSettings = useApplicationSettingsStore.getState();

  return {
    agentDirectory: {
      agents: structuredClone(directory.agents),
      teams: structuredClone(directory.teams),
    },
    appearance: {
      iconThemeId: workbench.iconThemeId,
      mermaidThemes: structuredClone(workbench.mermaidThemes),
      uiFontSize: workbench.uiFontSize,
      chatFontSize: workbench.chatFontSize,
      codeFontSize: workbench.codeFontSize,
      filePanelOpen: workbench.isFilePanelOpen,
      filePanelWidth: workbench.filePanelWidth,
      projectNavigatorOpen: workbench.isProjectNavigatorOpen,
      projectNavigatorWidth: workbench.projectNavigatorWidth,
      settingsNavigationWidth: workbench.settingsNavigationWidth,
      themeId: workbench.themeId,
      themeMode: workbench.themeMode,
      wallpaper: structuredClone(workbench.wallpaper),
    },
    general: {
      approvalReviewer: applicationSettings.approvalReviewer,
      closeBehavior: applicationSettings.closeBehavior,
      defaultPermissionMode: applicationSettings.defaultPermissionMode,
      defaultMessageDeliveryMode: applicationSettings.defaultMessageDeliveryMode,
      language: applicationSettings.language,
      localControlEnabled: applicationSettings.localControlEnabled,
      sendShortcut: applicationSettings.sendShortcut,
      fileViewerDefaults: applicationSettings.fileViewerDefaults,
      showRawToolCalls: applicationSettings.showRawToolCalls,
      autoPreviewInChat: applicationSettings.autoPreviewInChat,
      showContextUsage: applicationSettings.showContextUsage,
      soundEffects: structuredClone(applicationSettings.soundEffects),
    },
    permissionPolicies: structuredClone(applicationSettings.permissionPolicies),
    version: 1,
  };
}

/** Keeps desktop terminal defaults and debounced application settings in sync with the three stores. */
export function useApplicationSettingsSync(agentClient: AgentClient): void {
  const language = useApplicationSettingsStore((state) => state.language);
  const setTerminalConfiguration = useWorkbenchUiStore(
    (state) => state.setTerminalConfiguration,
  );
  const applicationSettingsSaveQueueRef = useRef<Promise<void>>(Promise.resolve());

  useEffect(() => {
    if (typeof document !== "undefined") {
      document.documentElement.lang = language;
    }
  }, [language]);

  useEffect(() => {
    let disposed = false;

    void agentClient
      .getTerminalConfiguration()
      .then((configuration) => {
        if (!disposed) setTerminalConfiguration(configuration);
      })
      .catch(() => undefined);

    return () => {
      disposed = true;
    };
  }, [agentClient, setTerminalConfiguration]);

  useEffect(() => {
    let disposed = false;
    let initialized = false;
    let saveTimer: number | undefined;
    let lastSavedSnapshot = "";
    let lastSavedCloseBehavior: ApplicationSettings["general"]["closeBehavior"] | undefined;
    let lastSavedAppearanceKey: string | undefined;
    let lastObservedInputs: PersistedInputs | null = null;
    let applyingRemoteSettings = false;
    const unsubscribe: (() => void)[] = [];
    const inFlightSelfSaves = new Map<string, number>();
    const cleanupTimers = new Set<number>();

    function trackInFlightSave(canonical: string): () => void {
      inFlightSelfSaves.set(canonical, (inFlightSelfSaves.get(canonical) ?? 0) + 1);
      let consumed = false;
      return () => {
        if (consumed) return;
        consumed = true;
        const remaining = (inFlightSelfSaves.get(canonical) ?? 0) - 1;
        if (remaining <= 0) inFlightSelfSaves.delete(canonical);
        else inFlightSelfSaves.set(canonical, remaining);
      };
    }

    function consumeSelfSaveEcho(canonical: string): boolean {
      const count = inFlightSelfSaves.get(canonical) ?? 0;
      if (count <= 0) return false;
      if (count === 1) inFlightSelfSaves.delete(canonical);
      else inFlightSelfSaves.set(canonical, count - 1);
      return true;
    }

    function hydrateApplicationSettings(settings: ApplicationSettings): void {
      applyingRemoteSettings = true;
      try {
        useWorkbenchUiStore.getState().hydrateAppearance(settings.appearance);
        useAgentDirectoryStore.getState().hydrate(settings.agentDirectory);
        useApplicationSettingsStore.getState().hydrateGeneralConfiguration(settings.general);
        useApplicationSettingsStore.getState().hydratePermissionPolicies(settings.permissionPolicies);
        lastSavedSnapshot = canonicalJson(settings);
        lastSavedCloseBehavior = settings.general.closeBehavior;
        lastSavedAppearanceKey = appearanceSyncKey(settings.appearance);
        lastObservedInputs = readPersistedInputs();
      } finally {
        applyingRemoteSettings = false;
      }
    }

    function enqueueSaveTimer(delay: number): void {
      if (saveTimer !== undefined) window.clearTimeout(saveTimer);
      saveTimer = window.setTimeout(() => {
        saveTimer = undefined;
        const pendingSnapshot = applicationSettingsSnapshot();
        const pendingSerialized = canonicalJson(pendingSnapshot);
        if (pendingSerialized === lastSavedSnapshot) return;

        applicationSettingsSaveQueueRef.current = applicationSettingsSaveQueueRef.current
          .catch(() => undefined)
          .then(async () => {
            const releaseSelfSave = trackInFlightSave(pendingSerialized);
            try {
              const saved = await agentClient.saveApplicationSettings(pendingSnapshot);
              lastSavedSnapshot = canonicalJson(saved);
              lastSavedCloseBehavior = saved.general.closeBehavior;
              lastSavedAppearanceKey = appearanceSyncKey(saved.appearance);
            } finally {
              if (disposed) {
                releaseSelfSave();
              } else {
                const expireTimer = window.setTimeout(() => {
                  cleanupTimers.delete(expireTimer);
                  releaseSelfSave();
                }, SELF_SAVE_ECHO_GRACE_MS);
                cleanupTimers.add(expireTimer);
              }
            }
            if (
              !disposed
              && saveTimer === undefined
              && canonicalJson(applicationSettingsSnapshot()) !== lastSavedSnapshot
            ) {
              const nextInputs = readPersistedInputs();
              const flushImmediately =
                nextInputs.closeBehavior !== lastSavedCloseBehavior
                || appearanceSyncKey(nextInputs) !== lastSavedAppearanceKey;
              enqueueSaveTimer(flushImmediately ? 0 : 450);
            }
          });
      }, delay);
    }

    function scheduleSave(): void {
      if (disposed || !initialized || applyingRemoteSettings) return;
      const currentInputs = readPersistedInputs();
      if (lastObservedInputs !== null && samePersistedInputs(currentInputs, lastObservedInputs)) {
        return;
      }
      lastObservedInputs = currentInputs;
      const delay =
        currentInputs.closeBehavior !== lastSavedCloseBehavior
        || appearanceSyncKey(currentInputs) !== lastSavedAppearanceKey
          ? 0
          : 450;
      enqueueSaveTimer(delay);
    }

    function subscribeToApplicationSettings(): void {
      unsubscribe.push(useWorkbenchUiStore.subscribe(scheduleSave));
      unsubscribe.push(useAgentDirectoryStore.subscribe(scheduleSave));
      unsubscribe.push(useApplicationSettingsStore.subscribe(scheduleSave));
    }

    unsubscribe.push(
      agentClient.onApplicationSettingsChanged((settings) => {
        if (disposed) return;
        const incomingCanonical = canonicalJson(settings);
        if (consumeSelfSaveEcho(incomingCanonical)) {
          lastSavedSnapshot = incomingCanonical;
          lastSavedCloseBehavior = settings.general.closeBehavior;
          lastSavedAppearanceKey = appearanceSyncKey(settings.appearance);
          return;
        }
        hydrateApplicationSettings(settings);
      }),
    );

    void agentClient.getApplicationSettings().then(
      (settings) => {
        if (disposed) return;
        hydrateApplicationSettings(settings);
        initialized = true;
        subscribeToApplicationSettings();
      },
      () => {
        if (disposed) return;
        initialized = true;
        const fallback = applicationSettingsSnapshot();
        lastSavedSnapshot = canonicalJson(fallback);
        lastSavedCloseBehavior = fallback.general.closeBehavior;
        lastSavedAppearanceKey = appearanceSyncKey(fallback.appearance);
        lastObservedInputs = readPersistedInputs();
        subscribeToApplicationSettings();
      },
    );

    return () => {
      disposed = true;
      if (saveTimer !== undefined) window.clearTimeout(saveTimer);
      for (const timer of cleanupTimers) window.clearTimeout(timer);
      cleanupTimers.clear();
      inFlightSelfSaves.clear();
      unsubscribe.forEach((stop) => stop());
    };
  }, [agentClient]);
}
