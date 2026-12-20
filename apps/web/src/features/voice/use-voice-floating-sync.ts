import { useEffect, useRef } from "react";
import type { VoiceFloatingState } from "@agent/protocol";
import type { AgentClient } from "@agent/client";
import { useWorkbenchUiStore } from "../../stores/workbench-ui-store.js";
import {
  useVoiceCallStore,
  type VoicePhase,
  type VoiceSubtitleRole,
} from "./voice-call-store.js";

function clampUnit(value: number): number {
  return Number.isFinite(value) ? Math.min(1, Math.max(0, value)) : 0;
}

function resolveFloatingThemeMode(setting: "system" | "dark" | "light"): "dark" | "light" {
  if (setting === "dark" || setting === "light") return setting;
  if (typeof window !== "undefined" && typeof window.matchMedia === "function") {
    return window.matchMedia("(prefers-color-scheme: light)").matches ? "light" : "dark";
  }
  return "dark";
}

export function useVoiceFloatingSync(params: {
  agentClient: AgentClient;
  active: boolean;
  isStarting: boolean;
  conversationId: string;
  conversationTitle: string;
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
}): void {
  const themeSetting = useWorkbenchUiStore((state) => state.themeMode);
  const wasSyncActiveRef = useRef(false);
  const lastDiscreteKeyRef = useRef("");
  const lastLevelSyncAtRef = useRef(0);
  const levelTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  const latestRef = useRef(params);
  useEffect(() => {
    latestRef.current = params;
  });

  useEffect(() => {
    if (!params.active && !params.isStarting) {
      useVoiceCallStore.getState().clearCall(params.conversationId);
      return;
    }
    useVoiceCallStore.getState().registerCall({
      active: params.active,
      audioLevel: params.audioLevel,
      conversationId: params.conversationId,
      conversationTitle: params.conversationTitle,
      focusConversation: () => latestRef.current.focusConversation(),
      hangUp: () => latestRef.current.hangUp(),
      hasTtsInstalled: params.hasTtsInstalled,
      interruptSpeech: () => latestRef.current.interruptSpeech(),
      isMuted: params.isMuted,
      isSpeaking: params.isSpeaking,
      isStarting: params.isStarting,
      isTranscribing: params.isTranscribing,
      isUserSpeaking: params.isUserSpeaking,
      levelHistory: params.levelHistory,
      liveSubtitle: params.liveSubtitle,
      liveSubtitleRole: params.liveSubtitleRole,
      openSettings: () => latestRef.current.openSettings(),
      outputLevel: params.outputLevel,
      phase: params.phase,
      startedAtMs: params.startedAtMs,
      toggleMute: () => latestRef.current.toggleMute(),
    });
  }, [
    params.active,
    params.audioLevel,
    params.conversationId,
    params.conversationTitle,
    params.hasTtsInstalled,
    params.isMuted,
    params.isSpeaking,
    params.isStarting,
    params.isTranscribing,
    params.isUserSpeaking,
    params.levelHistory,
    params.liveSubtitle,
    params.liveSubtitleRole,
    params.outputLevel,
    params.phase,
    params.startedAtMs,
  ]);

  useEffect(
    () => () => {
      useVoiceCallStore.getState().clearCall(params.conversationId);
    },
    [params.conversationId],
  );

  useEffect(() => {
    const syncFn = params.agentClient.syncVoiceFloatingState;
    if (syncFn === undefined) return;

    const isCallVisible = params.active || params.isStarting;
    const clearTimer = (): void => {
      if (levelTimerRef.current !== null) {
        clearTimeout(levelTimerRef.current);
        levelTimerRef.current = null;
      }
    };

    const buildPayload = (): VoiceFloatingState => ({
      active: params.active,
      conversationTitle: params.conversationTitle.slice(0, 200),
      isMuted: params.isMuted,
      isSpeaking: params.isSpeaking,
      isStarting: params.isStarting,
      isTranscribing: params.isTranscribing,
      isUserSpeaking: params.isUserSpeaking,
      level: clampUnit(params.isSpeaking ? params.outputLevel : params.audioLevel),
      levelHistory: params.levelHistory.slice(-24).map(clampUnit),
      phase: params.phase,
      pinned: false,
      startedAtMs: params.startedAtMs,
      subtitle: params.liveSubtitle.slice(-400),
      subtitleRole: params.liveSubtitleRole,
      themeMode: resolveFloatingThemeMode(themeSetting),
    });

    if (!isCallVisible) {
      clearTimer();
      lastDiscreteKeyRef.current = "";
      if (wasSyncActiveRef.current) {
        wasSyncActiveRef.current = false;
        void syncFn.call(params.agentClient, buildPayload()).catch(() => undefined);
      }
      return;
    }

    wasSyncActiveRef.current = true;
    const discreteKey = [
      params.active,
      params.isStarting,
      params.phase,
      params.isMuted,
      params.isSpeaking,
      params.isUserSpeaking,
      params.isTranscribing,
      params.liveSubtitle,
      params.liveSubtitleRole,
      params.conversationTitle,
      themeSetting,
    ].join("|");

    if (discreteKey !== lastDiscreteKeyRef.current) {
      clearTimer();
      lastDiscreteKeyRef.current = discreteKey;
      lastLevelSyncAtRef.current = Date.now();
      void syncFn.call(params.agentClient, buildPayload()).catch(() => undefined);
      return;
    }

    const elapsed = Date.now() - lastLevelSyncAtRef.current;
    if (elapsed >= 65) {
      clearTimer();
      lastLevelSyncAtRef.current = Date.now();
      void syncFn.call(params.agentClient, buildPayload()).catch(() => undefined);
    } else if (levelTimerRef.current === null) {
      levelTimerRef.current = setTimeout(() => {
        levelTimerRef.current = null;
        lastLevelSyncAtRef.current = Date.now();
        const cur = latestRef.current;
        if (!cur.active && !cur.isStarting) return;
        const payload: VoiceFloatingState = {
          active: cur.active,
          conversationTitle: cur.conversationTitle.slice(0, 200),
          isMuted: cur.isMuted,
          isSpeaking: cur.isSpeaking,
          isStarting: cur.isStarting,
          isTranscribing: cur.isTranscribing,
          isUserSpeaking: cur.isUserSpeaking,
          level: clampUnit(cur.isSpeaking ? cur.outputLevel : cur.audioLevel),
          levelHistory: cur.levelHistory.slice(-24).map(clampUnit),
          phase: cur.phase,
          pinned: false,
          startedAtMs: cur.startedAtMs,
          subtitle: cur.liveSubtitle.slice(-400),
          subtitleRole: cur.liveSubtitleRole,
          themeMode: resolveFloatingThemeMode(themeSetting),
        };
        void cur.agentClient.syncVoiceFloatingState?.(payload).catch(() => undefined);
      }, 65 - elapsed);
    }
  }, [
    params.active,
    params.agentClient,
    params.audioLevel,
    params.conversationTitle,
    params.isMuted,
    params.isSpeaking,
    params.isStarting,
    params.isTranscribing,
    params.isUserSpeaking,
    params.levelHistory,
    params.liveSubtitle,
    params.liveSubtitleRole,
    params.outputLevel,
    params.phase,
    params.startedAtMs,
    themeSetting,
  ]);

  useEffect(() => {
    return params.agentClient.onVoiceEvent((event) => {
      if (event.type !== "floating.action") return;
      const cur = latestRef.current;
      const storeCallMatches =
        useVoiceCallStore.getState().activeCall?.conversationId === cur.conversationId;
      if (!cur.active && !cur.isStarting && !(event.action === "hang_up" && storeCallMatches)) {
        return;
      }
      switch (event.action) {
        case "hang_up":
          void cur.hangUp();
          return;
        case "toggle_mute":
          cur.toggleMute();
          return;
        case "interrupt":
          cur.interruptSpeech();
          return;
        case "focus_main":
          useVoiceCallStore.getState().setInAppOverlayCollapsed(false);
          cur.focusConversation();
          return;
        case "unpin":
          useVoiceCallStore.getState().setDesktopFloatingPinned(false);
          return;
      }
    });
  }, [params.agentClient]);

  useEffect(
    () => () => {
      if (levelTimerRef.current !== null) {
        clearTimeout(levelTimerRef.current);
        levelTimerRef.current = null;
      }
      if (wasSyncActiveRef.current) {
        wasSyncActiveRef.current = false;
        const cur = latestRef.current;
        void cur.agentClient.syncVoiceFloatingState?.({
          active: false,
          conversationTitle: cur.conversationTitle.slice(0, 200),
          isMuted: false,
          isSpeaking: false,
          isStarting: false,
          isTranscribing: false,
          isUserSpeaking: false,
          level: 0,
          levelHistory: [],
          phase: "idle",
          pinned: false,
          subtitle: "",
          subtitleRole: "status",
        }).catch(() => undefined);
      }
    },
    [],
  );
}
