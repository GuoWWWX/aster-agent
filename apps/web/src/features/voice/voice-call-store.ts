import { useEffect, useState } from "react";
import { create } from "zustand";

export type VoicePhase = "idle" | "starting" | "listening" | "speaking" | "thinking";

export type VoiceSubtitleRole = "assistant" | "user" | "status";

export type ActiveVoiceCallSnapshot = {
  conversationId: string;
  conversationTitle: string;
  active: boolean;
  isStarting: boolean;
  phase: VoicePhase;
  isMuted: boolean;
  isSpeaking: boolean;
  isUserSpeaking: boolean;
  isTranscribing: boolean;
  audioLevel: number;
  outputLevel: number;
  levelHistory: readonly number[];
  liveSubtitle: string;
  liveSubtitleRole: VoiceSubtitleRole;
  hasTtsInstalled: boolean;
  startedAtMs: number | null;
  toggleMute: () => void;
  interruptSpeech: () => void;
  hangUp: () => Promise<void>;
  focusConversation: () => void;
  openSettings: () => void;
};

type VoiceCallStoreState = {
  activeCall: ActiveVoiceCallSnapshot | null;
  desktopFloatingPinned: boolean;
  inAppOverlayCollapsed: boolean;
  registerCall: (snapshot: ActiveVoiceCallSnapshot) => void;
  clearCall: (conversationId: string) => void;
  forceClearCall: () => void;
  requestStopOtherCalls: (exceptConversationId: string) => void;
  setDesktopFloatingPinned: (pinned: boolean) => void;
  setInAppOverlayCollapsed: (collapsed: boolean) => void;
};

/** Formats elapsed call duration as `mm:ss` when `startedAtMs` is available. */
export function formatVoiceCallDuration(startedAtMs: number | null, nowMs: number): string {
  if (startedAtMs === null || !Number.isFinite(startedAtMs)) return "";
  const totalSeconds = Math.max(0, Math.floor((nowMs - startedAtMs) / 1_000));
  const minutes = String(Math.floor(totalSeconds / 60)).padStart(2, "0");
  const seconds = String(totalSeconds % 60).padStart(2, "0");
  return `${minutes}:${seconds}`;
}

/** Ticks every second while a call is connected and formats elapsed `mm:ss` duration. */
export function useVoiceCallDuration(startedAtMs: number | null): string {
  const [nowMs, setNowMs] = useState(() => Date.now());
  useEffect(() => {
    if (startedAtMs === null) return;
    const timer = setInterval(() => {
      setNowMs(Date.now());
    }, 1_000);
    return () => clearInterval(timer);
  }, [startedAtMs]);
  if (startedAtMs === null) return "";
  return formatVoiceCallDuration(startedAtMs, Math.max(nowMs, startedAtMs));
}

export const useVoiceCallStore = create<VoiceCallStoreState>((set, get) => ({
  activeCall: null,
  desktopFloatingPinned: false,
  inAppOverlayCollapsed: false,
  registerCall: (snapshot) => {
    set({ activeCall: snapshot });
  },
  clearCall: (conversationId) => {
    const current = get().activeCall;
    if (current !== null && current.conversationId === conversationId) {
      set({
        activeCall: null,
        desktopFloatingPinned: false,
        inAppOverlayCollapsed: false,
      });
    }
  },
  forceClearCall: () => {
    set({
      activeCall: null,
      desktopFloatingPinned: false,
      inAppOverlayCollapsed: false,
    });
  },
  requestStopOtherCalls: (exceptConversationId) => {
    const current = get().activeCall;
    if (current !== null && current.conversationId !== exceptConversationId) {
      void current.hangUp();
    }
  },
  setDesktopFloatingPinned: (pinned) => set({ desktopFloatingPinned: pinned }),
  setInAppOverlayCollapsed: (collapsed) => set({ inAppOverlayCollapsed: collapsed }),
}));
