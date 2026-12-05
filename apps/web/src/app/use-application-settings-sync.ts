import { useEffect, useRef } from "react";
import type { ApplicationSettings } from "@agent/protocol";
import type { AgentClient } from "../runtime/index.js";
import { useAgentDirectoryStore } from "../stores/agent-directory-store.js";
import { useApplicationSettingsStore } from "../stores/application-settings-store.js";
import { useWorkbenchUiStore } from "../stores/workbench-ui-store.js";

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
    },
    general: {
      approvalReviewer: applicationSettings.approvalReviewer,
      closeBehavior: applicationSettings.closeBehavior,
      defaultPermissionMode: applicationSettings.defaultPermissionMode,
      defaultMessageDeliveryMode: applicationSettings.defaultMessageDeliveryMode,
      localControlEnabled: applicationSettings.localControlEnabled,
      sendShortcut: applicationSettings.sendShortcut,
      showContextUsage: applicationSettings.showContextUsage,
    },
    permissionPolicies: structuredClone(applicationSettings.permissionPolicies),
    version: 1,
  };
}

/** Keeps desktop terminal defaults and debounced application settings in sync with the three stores. */
export function useApplicationSettingsSync(agentClient: AgentClient): void {
  const setTerminalConfiguration = useWorkbenchUiStore(
    (state) => state.setTerminalConfiguration,
  );
  const applicationSettingsSaveQueueRef = useRef<Promise<void>>(Promise.resolve());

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
    let applyingRemoteSettings = false;
    const unsubscribe: (() => void)[] = [];

    function hydrateApplicationSettings(settings: ApplicationSettings): void {
      applyingRemoteSettings = true;
      try {
        useWorkbenchUiStore.getState().hydrateAppearance(settings.appearance);
        useAgentDirectoryStore.getState().hydrate(settings.agentDirectory);
        useApplicationSettingsStore.getState().hydrateGeneralConfiguration(settings.general);
        useApplicationSettingsStore.getState().hydratePermissionPolicies(settings.permissionPolicies);
        lastSavedSnapshot = JSON.stringify(settings);
        lastSavedCloseBehavior = settings.general.closeBehavior;
      } finally {
        applyingRemoteSettings = false;
      }
    }

    function scheduleSave(): void {
      if (disposed || !initialized || applyingRemoteSettings) return;
      const snapshot = applicationSettingsSnapshot();
      if (JSON.stringify(snapshot) === lastSavedSnapshot) return;
      if (saveTimer !== undefined) window.clearTimeout(saveTimer);
      const delay = snapshot.general.closeBehavior === lastSavedCloseBehavior ? 450 : 0;
      saveTimer = window.setTimeout(() => {
        saveTimer = undefined;
        const pendingSnapshot = applicationSettingsSnapshot();
        const pendingSerialized = JSON.stringify(pendingSnapshot);
        if (pendingSerialized === lastSavedSnapshot) return;

        applicationSettingsSaveQueueRef.current = applicationSettingsSaveQueueRef.current
          .catch(() => undefined)
          .then(async () => {
            const saved = await agentClient.saveApplicationSettings(pendingSnapshot);
            lastSavedSnapshot = JSON.stringify(saved);
            lastSavedCloseBehavior = saved.general.closeBehavior;
            if (!disposed && JSON.stringify(applicationSettingsSnapshot()) !== lastSavedSnapshot) {
              scheduleSave();
            }
          });
      }, delay);
    }

    function subscribeToApplicationSettings(): void {
      unsubscribe.push(useWorkbenchUiStore.subscribe(scheduleSave));
      unsubscribe.push(useAgentDirectoryStore.subscribe(scheduleSave));
      unsubscribe.push(useApplicationSettingsStore.subscribe(scheduleSave));
    }

    unsubscribe.push(
      agentClient.onApplicationSettingsChanged((settings) => {
        if (!disposed) hydrateApplicationSettings(settings);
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
        lastSavedSnapshot = JSON.stringify(fallback);
        lastSavedCloseBehavior = fallback.general.closeBehavior;
        subscribeToApplicationSettings();
      },
    );

    return () => {
      disposed = true;
      if (saveTimer !== undefined) window.clearTimeout(saveTimer);
      unsubscribe.forEach((stop) => stop());
    };
  }, [agentClient]);
}
