import { beforeEach, describe, expect, it } from "vitest";

import { DEFAULT_APPLICATION_SETTINGS, DEFAULT_APPLICATION_SOUND_EFFECTS } from "@agent/protocol";

import { useApplicationSettingsStore } from "./application-settings-store.js";

describe("useApplicationSettingsStore", () => {
  beforeEach(() => {
    useApplicationSettingsStore.setState({
      approvalReviewer: DEFAULT_APPLICATION_SETTINGS.general.approvalReviewer,
      defaultMessageDeliveryMode:
        DEFAULT_APPLICATION_SETTINGS.general.defaultMessageDeliveryMode,
      defaultPermissionMode: DEFAULT_APPLICATION_SETTINGS.general.defaultPermissionMode,
      isHydrated: false,
      language: DEFAULT_APPLICATION_SETTINGS.general.language,
      localControlEnabled: DEFAULT_APPLICATION_SETTINGS.general.localControlEnabled,
      permissionPolicies: structuredClone(DEFAULT_APPLICATION_SETTINGS.permissionPolicies),
      sendShortcut: DEFAULT_APPLICATION_SETTINGS.general.sendShortcut,
      showRawToolCalls: false,
      autoPreviewInChat: DEFAULT_APPLICATION_SETTINGS.general.autoPreviewInChat,
      showContextUsage: DEFAULT_APPLICATION_SETTINGS.general.showContextUsage,
      soundEffects: structuredClone(DEFAULT_APPLICATION_SOUND_EFFECTS),
    });
  });

  it("uses queue initially and updates the configured delivery default", () => {
    expect(useApplicationSettingsStore.getState().defaultMessageDeliveryMode).toBe("queue");

    useApplicationSettingsStore.getState().setDefaultMessageDeliveryMode("steer");
    expect(useApplicationSettingsStore.getState().defaultMessageDeliveryMode).toBe("steer");

    useApplicationSettingsStore.getState().setLanguage("en-US");
    expect(useApplicationSettingsStore.getState().language).toBe("en-US");

    useApplicationSettingsStore.getState().hydrateGeneralConfiguration({
      approvalReviewer: "auto_review",
      closeBehavior: "hide",
      defaultPermissionMode: "full_access",
      defaultMessageDeliveryMode: "queue",
      language: "en-US",
      localControlEnabled: true,
      sendShortcut: "ctrl_enter",
      showRawToolCalls: true,
      autoPreviewInChat: false,
      showContextUsage: false,
      soundEffects: {
        ...DEFAULT_APPLICATION_SOUND_EFFECTS,
        theme: "marimba",
        volume: 0.4,
      },
    });
    expect(useApplicationSettingsStore.getState()).toMatchObject({
      approvalReviewer: "auto_review",
      defaultMessageDeliveryMode: "queue",
      defaultPermissionMode: "full_access",
      isHydrated: true,
      language: "en-US",
      localControlEnabled: true,
      sendShortcut: "ctrl_enter",
      showRawToolCalls: true,
      autoPreviewInChat: false,
      showContextUsage: false,
      soundEffects: {
        theme: "marimba",
        volume: 0.4,
      },
    });

    useApplicationSettingsStore.getState().updateSoundEffects({ userQuestion: false, volume: 1.5 });
    expect(useApplicationSettingsStore.getState().soundEffects).toMatchObject({
      theme: "marimba",
      userQuestion: false,
      volume: 1,
    });

    useApplicationSettingsStore.getState().resetSoundEffects();
    expect(useApplicationSettingsStore.getState().soundEffects).toEqual(DEFAULT_APPLICATION_SOUND_EFFECTS);
  });
});
