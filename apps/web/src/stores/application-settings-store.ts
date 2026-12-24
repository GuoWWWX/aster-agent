import {
  DEFAULT_APPLICATION_SETTINGS,
  DEFAULT_APPLICATION_SOUND_EFFECTS,
  type ApprovalReviewer,
  type ApplicationGeneralConfiguration,
  type ApplicationPermissionPolicies,
  type ApplicationSoundEffectsConfiguration,
  type ConversationMessageDeliveryMode,
  type ConversationPermissionMode,
  type ConversationSendShortcut,
  type PermissionPolicy,
  type UiLanguage,
} from "@agent/protocol";
import { create } from "zustand";

type ApplicationSettingsState = {
  approvalReviewer: ApprovalReviewer;
  closeBehavior: ApplicationGeneralConfiguration["closeBehavior"];
  defaultMessageDeliveryMode: ConversationMessageDeliveryMode;
  defaultPermissionMode: ConversationPermissionMode;
  isHydrated: boolean;
  language: UiLanguage;
  localControlEnabled: boolean;
  permissionPolicies: ApplicationPermissionPolicies;
  sendShortcut: ConversationSendShortcut;
  fileViewerDefaults: Record<string, string>;
  setFileViewerDefault: (suffix: string, viewerId: string) => void;
  showRawToolCalls: boolean;
  autoPreviewInChat: boolean;
  showContextUsage: boolean;
  soundEffects: ApplicationSoundEffectsConfiguration;
  hydrateGeneralConfiguration: (configuration: ApplicationGeneralConfiguration) => void;
  hydratePermissionPolicies: (permissionPolicies: ApplicationPermissionPolicies) => void;
  setDefaultMessageDeliveryMode: (mode: ConversationMessageDeliveryMode) => void;
  setApprovalReviewer: (reviewer: ApprovalReviewer) => void;
  setCloseBehavior: (behavior: ApplicationGeneralConfiguration["closeBehavior"]) => void;
  setDefaultPermissionMode: (mode: ConversationPermissionMode) => void;
  setLanguage: (language: UiLanguage) => void;
  setLocalControlEnabled: (enabled: boolean) => void;
  setSendShortcut: (shortcut: ConversationSendShortcut) => void;
  setShowRawToolCalls: (showRawToolCalls: boolean) => void;
  setAutoPreviewInChat: (autoPreviewInChat: boolean) => void;
  setShowContextUsage: (showContextUsage: boolean) => void;
  updateSoundEffects: (patch: Partial<ApplicationSoundEffectsConfiguration>) => void;
  resetSoundEffects: () => void;
  setPermissionPolicy: (
    permissionId: keyof ApplicationPermissionPolicies,
    policy: PermissionPolicy,
  ) => void;
};

export const useApplicationSettingsStore = create<ApplicationSettingsState>()((set) => ({
  approvalReviewer: DEFAULT_APPLICATION_SETTINGS.general.approvalReviewer,
  closeBehavior: DEFAULT_APPLICATION_SETTINGS.general.closeBehavior,
  defaultMessageDeliveryMode:
    DEFAULT_APPLICATION_SETTINGS.general.defaultMessageDeliveryMode,
  defaultPermissionMode: DEFAULT_APPLICATION_SETTINGS.general.defaultPermissionMode,
  isHydrated: false,
  language: DEFAULT_APPLICATION_SETTINGS.general.language,
  localControlEnabled: DEFAULT_APPLICATION_SETTINGS.general.localControlEnabled,
  permissionPolicies: structuredClone(DEFAULT_APPLICATION_SETTINGS.permissionPolicies),
  sendShortcut: DEFAULT_APPLICATION_SETTINGS.general.sendShortcut,
  fileViewerDefaults: {},
  showRawToolCalls: DEFAULT_APPLICATION_SETTINGS.general.showRawToolCalls,
  autoPreviewInChat: DEFAULT_APPLICATION_SETTINGS.general.autoPreviewInChat,
  showContextUsage: DEFAULT_APPLICATION_SETTINGS.general.showContextUsage,
  soundEffects: structuredClone(DEFAULT_APPLICATION_SETTINGS.general.soundEffects),
  hydrateGeneralConfiguration: (configuration) => set({
    approvalReviewer: configuration.approvalReviewer,
    closeBehavior: configuration.closeBehavior,
    defaultMessageDeliveryMode: configuration.defaultMessageDeliveryMode,
    defaultPermissionMode: configuration.defaultPermissionMode,
    isHydrated: true,
    language: configuration.language,
    localControlEnabled: configuration.localControlEnabled,
    sendShortcut: configuration.sendShortcut,
    fileViewerDefaults: configuration.fileViewerDefaults ?? {},
    showRawToolCalls: configuration.showRawToolCalls,
    autoPreviewInChat: configuration.autoPreviewInChat,
    showContextUsage: configuration.showContextUsage,
    soundEffects: structuredClone(configuration.soundEffects),
  }),
  hydratePermissionPolicies: (permissionPolicies) => set({
    isHydrated: true,
    permissionPolicies: structuredClone(permissionPolicies),
  }),
  setDefaultMessageDeliveryMode: (defaultMessageDeliveryMode) => set({
    defaultMessageDeliveryMode,
  }),
  setApprovalReviewer: (approvalReviewer) => set({ approvalReviewer }),
  setCloseBehavior: (closeBehavior) => set({ closeBehavior }),
  setDefaultPermissionMode: (defaultPermissionMode) => set({ defaultPermissionMode }),
  setLanguage: (language) => set({ language }),
  setLocalControlEnabled: (localControlEnabled) => set({ localControlEnabled }),
  setSendShortcut: (sendShortcut) => set({ sendShortcut }),
  setFileViewerDefault: (suffix, viewerId) => set(state => {
    const fileViewerDefaults = { ...state.fileViewerDefaults };
    if (viewerId) fileViewerDefaults[suffix] = viewerId;
    else delete fileViewerDefaults[suffix];
    return { fileViewerDefaults };
  }),
  setShowRawToolCalls: (showRawToolCalls) => set({ showRawToolCalls }),
  setAutoPreviewInChat: (autoPreviewInChat) => set({ autoPreviewInChat }),
  setShowContextUsage: (showContextUsage) => set({ showContextUsage }),
  updateSoundEffects: (patch) => set((state) => {
    const nextVolume = patch.volume === undefined
      ? state.soundEffects.volume
      : Math.min(1, Math.max(0, patch.volume));
    return {
      soundEffects: {
        ...state.soundEffects,
        ...patch,
        volume: nextVolume,
      },
    };
  }),
  resetSoundEffects: () => set({
    soundEffects: structuredClone(DEFAULT_APPLICATION_SOUND_EFFECTS),
  }),
  setPermissionPolicy: (permissionId, policy) => set((state) => ({
    permissionPolicies: {
      ...state.permissionPolicies,
      [permissionId]: policy,
    },
  })),
}));
