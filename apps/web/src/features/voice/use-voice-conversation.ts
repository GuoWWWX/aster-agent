import { useCallback, useEffect, useRef, useState } from "react";
import {
  DEFAULT_VOICE_CONFIGURATION,
  type ConversationToolItem,
  type UserQuestion,
  type VoiceConfiguration,
  type VoiceRuntimeStatus,
} from "@agent/protocol";
import { getUserErrorMessage, type AgentClient } from "@agent/client";
import { startVoiceAudioCapture, type VoiceAudioCaptureHandle, type VoiceAudioCaptureOptions } from "./audio-capture.js";
import { createStreamingAudioPlayer, type StreamingAudioPlayerHandle } from "./streaming-audio-player.js";
import { VoiceInputOverlap, normalizeVoiceText } from "./voice-input-overlap.js";
import { VoicePlaybackCaptions } from "./voice-playback-captions.js";
import { StreamingSentenceSegmenter } from "./streaming-sentence-segmenter.js";
import { matchSpokenApproval, matchSpokenQuestionAnswer } from "./voice-intent.js";
import { useVoiceFloatingSync } from "./use-voice-floating-sync.js";
import {
  useVoiceCallStore,
  type VoicePhase,
  type VoiceSubtitleRole,
} from "./voice-call-store.js";
import {
  playVoiceConnectTone,
  playVoiceHangUpTone,
  playVoiceMuteTone,
} from "./voice-sound-effects.js";

export type { VoicePhase, VoiceSubtitleRole };

const LEVEL_HISTORY_LENGTH = 14;
const EMPTY_LEVEL_HISTORY: readonly number[] = Array<number>(LEVEL_HISTORY_LENGTH).fill(0);

export type UseVoiceConversationOptions = {
  agentClient: AgentClient;
  active: boolean;
  conversationId: string;
  conversationTitle?: string;
  isRunning: boolean;
  pendingApproval: ConversationToolItem | null;
  pendingQuestions: readonly UserQuestion[];
  onApproveToolChange: (tool: ConversationToolItem, approved: boolean) => Promise<void>;
  onFocusConversation?: () => void;
  onInterruptRun: () => Promise<void>;
  onOpenVoiceSettings: () => void;
  onSubmitSpokenMessage: (text: string) => Promise<void>;
  createAudioCapture?: (options: VoiceAudioCaptureOptions) => Promise<VoiceAudioCaptureHandle>;
  createAudioPlayer?: (options: {
    onOutputLevel?: (rms: number) => void;
    onPlaybackChange?: (playing: boolean) => void;
  }) => StreamingAudioPlayerHandle;
};

export type VoiceConversationState = {
  active: boolean;
  audioLevel: number;
  callStartedAt: number | null;
  error: string | null;
  hasTtsInstalled: boolean;
  isMuted: boolean;
  isSpeaking: boolean;
  isStarting: boolean;
  isTranscribing: boolean;
  isUserSpeaking: boolean;
  levelHistory: readonly number[];
  liveSubtitle: string;
  liveSubtitleRole: VoiceSubtitleRole;
  needsSetup: boolean;
  outputLevel: number;
  partialTranscript: string;
  phase: VoicePhase;
  status: VoiceRuntimeStatus | null;
  closeSetupPrompt: () => void;
  interruptSpeech: () => void;
  toggleMute: () => void;
  toggleVoiceMode: () => Promise<void>;
};

export function useVoiceConversation(options: UseVoiceConversationOptions): VoiceConversationState {
  const {
    agentClient,
    active,
    conversationId,
    conversationTitle = "",
    isRunning,
    pendingApproval,
    pendingQuestions,
    onApproveToolChange,
    onFocusConversation = () => undefined,
    onInterruptRun,
    onOpenVoiceSettings,
    onSubmitSpokenMessage,
    createAudioCapture = startVoiceAudioCapture,
    createAudioPlayer = createStreamingAudioPlayer,
  } = options;

  const [voiceModeActive, setVoiceModeActive] = useState(false);
  const [isStarting, setIsStarting] = useState(false);
  const [callStartedAt, setCallStartedAt] = useState<number | null>(null);
  const [needsSetup, setNeedsSetup] = useState(false);
  const [status, setStatus] = useState<VoiceRuntimeStatus | null>(null);
  const [config, setConfig] = useState<VoiceConfiguration>(DEFAULT_VOICE_CONFIGURATION);
  const [partialTranscript, setPartialTranscript] = useState("");
  const [audioLevel, setAudioLevel] = useState(0);
  const [outputLevel, setOutputLevel] = useState(0);
  const [levelHistory, setLevelHistory] = useState<readonly number[]>(EMPTY_LEVEL_HISTORY);
  const [liveSubtitle, setLiveSubtitle] = useState("");
  const [liveSubtitleRole, setLiveSubtitleRole] = useState<VoiceSubtitleRole>("status");
  const [isSpeaking, setIsSpeaking] = useState(false);
  const [isMuted, setIsMuted] = useState(false);
  const [isUserSpeaking, setIsUserSpeaking] = useState(false);
  const [isTranscribing, setIsTranscribing] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const playerRef = useRef<StreamingAudioPlayerHandle | null>(null);
  const captureRef = useRef<VoiceAudioCaptureHandle | null>(null);
  const segmenterRef = useRef(new StreamingSentenceSegmenter());
  const [captions] = useState(() => new VoicePlaybackCaptions());
  const vadSpeakingRef = useRef<boolean | null>(null);
  const interruptedRunRef = useRef<string | null>(null);
  const ttsEpochRef = useRef(0);
  const ttsSeqRef = useRef(0);
  const ttsPendingRef = useRef(0);
  const activeRunSpeechIdRef = useRef<string | null>(null);
  const activeMessageIdRef = useRef<string | null>(null);
  const receivedMessageTextRef = useRef("");
  const [overlap] = useState(() => new VoiceInputOverlap());
  const startupTokenRef = useRef(0);
  const spokenSubmissionRef = useRef<Promise<void> | null>(null);
  const lastLevelPushAtRef = useRef(0);
  const transcribingTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const liveSubtitleRoleRef = useRef<VoiceSubtitleRole>("status");

  const updateLiveSubtitle = useCallback((text: string, role: VoiceSubtitleRole): void => {
    liveSubtitleRoleRef.current = role;
    setLiveSubtitle(text);
    setLiveSubtitleRole(role);
  }, []);

  const pushWaveLevel = useCallback((nextLevel: number): void => {
    const now = Date.now();
    if (now - lastLevelPushAtRef.current < 50) return;
    lastLevelPushAtRef.current = now;
    const clamped = Number.isFinite(nextLevel) ? Math.min(1, Math.max(0, nextLevel)) : 0;
    setLevelHistory((prev) => [...prev.slice(-(LEVEL_HISTORY_LENGTH - 1)), clamped]);
  }, []);

  const clearVoiceTimers = useCallback((): void => {
    if (transcribingTimerRef.current !== null) {
      clearTimeout(transcribingTimerRef.current);
      transcribingTimerRef.current = null;
    }
  }, []);

  const bumpTtsEpoch = useCallback((): number => {
    playerRef.current?.stopAll();
    overlap.reset();
    ttsPendingRef.current = 0;
    captions.clear();
    const next = Math.max(ttsEpochRef.current + 1, Date.now());
    ttsEpochRef.current = next;
    return next;
  }, [captions, overlap]);

  const latestRef = useRef({
    active,
    callStartedAt,
    config,
    conversationId,
    isMuted,
    isRunning,
    isStarting,
    pendingApproval,
    pendingQuestions,
    status,
    voiceModeActive,
    onApproveToolChange,
    onInterruptRun,
    onSubmitSpokenMessage,
  });
  useEffect(() => {
    latestRef.current = {
      active,
      callStartedAt,
      config,
      conversationId,
      isMuted,
      isRunning,
      isStarting,
      pendingApproval,
      pendingQuestions,
      status,
      voiceModeActive,
      onApproveToolChange,
      onInterruptRun,
      onSubmitSpokenMessage,
    };
  });

  const isTtsInstalledFor = (
    currentStatus: VoiceRuntimeStatus | null,
    currentConfig: VoiceConfiguration = latestRef.current.config,
  ): boolean =>
    currentStatus !== null && (
      currentStatus.ttsReady === true ||
      (currentConfig.ttsMode === "online" && currentConfig.onlineTtsModel !== null) ||
      currentStatus.ttsLoadedModelId !== null ||
      (currentConfig.ttsMode === "local" && currentStatus.models.some((model) => model.kind === "tts" && model.state === "installed"))
    );

  const speakClause = useCallback((text: string, messageId: string | null = activeMessageIdRef.current): void => {
    const { config: curConfig, status: curStatus } = latestRef.current;
    if (!curConfig.autoSpeakReplies || !isTtsInstalledFor(curStatus, curConfig)) return;
    const cleaned = text.trim();
    if (cleaned.length === 0) return;
    const epoch = ttsEpochRef.current;
    const sequence = ++ttsSeqRef.current;
    captions.begin(sequence, messageId);
    ttsPendingRef.current += 1;
    void playerRef.current?.warmUp?.().catch(() => undefined);
    void agentClient.speakVoice({
      epoch,
      sequence,
      speed: curConfig.speechSpeed,
      text: cleaned,
      voiceId: curConfig.ttsMode === "online" ? curConfig.onlineTtsVoice : curConfig.activeVoiceId,
    }).catch((reason: unknown) => {
      if (epoch !== ttsEpochRef.current || !latestRef.current.voiceModeActive) return;
      ttsPendingRef.current = Math.max(0, ttsPendingRef.current - 1);
      captions.done(sequence);
      setError(getUserErrorMessage(reason, "本地语音播报失败"));
    });
  }, [agentClient, captions]);

  const interruptPlayback = useCallback((ignoreRemainingRun = true): void => {
    if (ignoreRemainingRun) {
      if (activeRunSpeechIdRef.current !== null) interruptedRunRef.current = activeRunSpeechIdRef.current;
      activeRunSpeechIdRef.current = null;
      activeMessageIdRef.current = null;
      receivedMessageTextRef.current = "";
    }
    const nextEpoch = bumpTtsEpoch();
    segmenterRef.current.reset();
    setIsSpeaking(false);
    setOutputLevel(0);
    setLevelHistory(EMPTY_LEVEL_HISTORY);
    updateLiveSubtitle("", "status");
    void agentClient.cancelVoiceTts({ epoch: nextEpoch }).catch(() => undefined);
  }, [agentClient, bumpTtsEpoch, updateLiveSubtitle]);

  const stopVoiceMode = useCallback(async (): Promise<void> => {
    const wasActiveOrStarting = latestRef.current.voiceModeActive || latestRef.current.isStarting;
    const curConvId = latestRef.current.conversationId;
    startupTokenRef.current += 1;
    latestRef.current.voiceModeActive = false;
    latestRef.current.isStarting = false;
    clearVoiceTimers();
    setIsStarting(false);
    setVoiceModeActive(false);
    setCallStartedAt(null);
    setIsMuted(false);
    setIsUserSpeaking(false);
    setIsTranscribing(false);
    setPartialTranscript("");
    setAudioLevel(0);
    setOutputLevel(0);
    setLevelHistory(EMPTY_LEVEL_HISTORY);
    updateLiveSubtitle("", "status");
    useVoiceCallStore.getState().clearCall(curConvId);
    interruptPlayback();
    if (wasActiveOrStarting) {
      playVoiceHangUpTone();
    }
    void agentClient.syncVoiceFloatingState?.({
      active: false,
      conversationTitle: "",
      isMuted: false,
      isSpeaking: false,
      isStarting: false,
      isTranscribing: false,
      isUserSpeaking: false,
      level: 0,
      levelHistory: [],
      phase: "idle",
      pinned: false,
      startedAtMs: null,
      subtitle: "",
      subtitleRole: "status",
    }).catch(() => undefined);

    const captureHandle = captureRef.current;
    captureRef.current = null;
    const stopCapturePromise = captureHandle
      ? Promise.race([
          captureHandle.stop().catch(() => undefined),
          new Promise<void>((resolve) => setTimeout(resolve, 500)),
        ])
      : Promise.resolve();
    await Promise.allSettled([
      stopCapturePromise,
      agentClient.stopVoiceSession().catch(() => undefined),
    ]);
  }, [agentClient, clearVoiceTimers, interruptPlayback, updateLiveSubtitle]);

  useEffect(
    () => () => {
      if (!latestRef.current.voiceModeActive && !latestRef.current.isStarting) return;
      latestRef.current.voiceModeActive = false;
      latestRef.current.isStarting = false;
      startupTokenRef.current += 1;
      clearVoiceTimers();
      captions.clear();
      useVoiceCallStore.getState().clearCall(latestRef.current.conversationId);
      const captureHandle = captureRef.current;
      captureRef.current = null;
      void captureHandle?.stop().catch(() => undefined);
      void agentClient.stopVoiceSession().catch(() => undefined);
    },
    [agentClient, captions, clearVoiceTimers],
  );

  const toggleMute = useCallback((): void => {
    const next = !latestRef.current.isMuted;
    latestRef.current.isMuted = next;
    setIsMuted(next);
    playVoiceMuteTone(next);
    if (next) {
      overlap.reset();
      clearVoiceTimers();
      setIsUserSpeaking(false);
      setIsTranscribing(false);
      setPartialTranscript("");
      setAudioLevel(0);
      if (!playerRef.current?.isPlaying()) {
        setLevelHistory(EMPTY_LEVEL_HISTORY);
      }
    }
  }, [clearVoiceTimers, overlap]);

  const startVoiceMode = useCallback(async (opts?: { skipSessionStart?: boolean }): Promise<void> => {
    if (latestRef.current.voiceModeActive || latestRef.current.isStarting) return;
    setError(null);
    const token = ++startupTokenRef.current;
    spokenSubmissionRef.current = null;
    latestRef.current.isStarting = true;
    setIsStarting(true);
    updateLiveSubtitle("", "status");
    setLevelHistory(EMPTY_LEVEL_HISTORY);
    useVoiceCallStore.getState().requestStopOtherCalls(latestRef.current.conversationId);
    try {
      const [nextConfig, nextStatus] = await Promise.all([
        agentClient.getVoiceConfiguration(),
        agentClient.getVoiceStatus(),
      ]);
      if (startupTokenRef.current !== token) return;
      setConfig(nextConfig);
      setStatus(nextStatus);
      const sttReady =
        nextStatus.sttReady ??
        ((nextConfig.sttMode === "online" && nextConfig.onlineSttModel !== null) ||
          nextStatus.models.some((model) => model.kind === "stt" && model.state === "installed"));
      if (!sttReady) {
        latestRef.current.isStarting = false;
        setIsStarting(false);
        setNeedsSetup(true);
        return;
      }
      setNeedsSetup(false);
      bumpTtsEpoch();
      const started = opts?.skipSessionStart
        ? { ...nextStatus, sessionActive: true }
        : await agentClient.startVoiceSession();
      if (startupTokenRef.current !== token) {
        await agentClient.stopVoiceSession().catch(() => undefined);
        return;
      }
      latestRef.current.isStarting = false;
      latestRef.current.voiceModeActive = true;
      setStatus(started);
      setIsStarting(false);
      setCallStartedAt(Date.now());
      setVoiceModeActive(true);
      playVoiceConnectTone();
    } catch (reason) {
      if (startupTokenRef.current === token) {
        latestRef.current.isStarting = false;
        setIsStarting(false);
        setError(getUserErrorMessage(reason, "无法启动本地语音对话"));
      }
    }
  }, [agentClient, bumpTtsEpoch, updateLiveSubtitle]);

  const toggleVoiceMode = useCallback(async (): Promise<void> => {
    setError(null);
    if (
      voiceModeActive ||
      isStarting ||
      useVoiceCallStore.getState().activeCall?.conversationId === latestRef.current.conversationId
    ) {
      await stopVoiceMode();
      return;
    }
    await startVoiceMode();
  }, [isStarting, startVoiceMode, stopVoiceMode, voiceModeActive]);

  useEffect(() => {
    return agentClient.onVoiceEvent((event) => {
      if (event.type === "configuration.updated") {
        setConfig(event.configuration);
      } else if (event.type === "models.updated") {
        setStatus((current) => (current === null ? current : { ...current, models: event.models }));
      } else if (event.type === "call.requested" && event.conversationId === latestRef.current.conversationId) {
        if (event.action === "start") {
          void startVoiceMode({ skipSessionStart: true });
        } else {
          void stopVoiceMode();
        }
      }
    });
  }, [agentClient, startVoiceMode, stopVoiceMode]);

  useEffect(() => {
    if (!voiceModeActive) return;

    vadSpeakingRef.current = null;
    const player = createAudioPlayer({
      onOutputLevel: (rms) => {
        setOutputLevel(rms);
        if (playerRef.current?.isPlaying()) {
          pushWaveLevel(rms);
        }
      },
      onPlaybackChange: setIsSpeaking,
    });
    playerRef.current = player;
    void player.warmUp?.().catch(() => undefined);

    const pauseForSpeech = (timeoutMs: number): void => {
      if (latestRef.current.config.bargeInEnabled && (player.isPlaying() || ttsPendingRef.current > 0)) {
        overlap.listen(player, timeoutMs);
      }
    };

    const handleFinalUtterance = async (trimmed: string, session: number, heard: typeof latestRef.current): Promise<void> => {
      const current = latestRef.current;
      if (session !== startupTokenRef.current || !current.voiceModeActive || current.conversationId !== conversationId) return;
      setError(null);
      const hasOutput = player.isPlaying() || ttsPendingRef.current > 0 || captions.hasActive();
      const approval = heard.pendingApproval;
      const decision = approval && matchSpokenApproval(trimmed);
      const openQuestion = heard.pendingQuestions[0];
      const prompt = openQuestion?.questions.length === 1 ? openQuestion.questions[0] : undefined;
      const answer = prompt ? matchSpokenQuestionAnswer(trimmed, prompt) : "";
      const cancelRun = decision === null && !answer && current.isRunning
        && current.config.bargeInEnabled && current.config.autoInterruptRunOnBargeIn;
      if (hasOutput || cancelRun) interruptPlayback(cancelRun);
      updateLiveSubtitle(trimmed, "user");
      if (approval && decision !== null) {
        await current.onApproveToolChange(approval, decision);
        return;
      }
      if (openQuestion && prompt && answer) {
        await agentClient.answerUserQuestion({ answers: { [prompt.id]: answer }, questionId: openQuestion.id });
        return;
      }
      if (cancelRun) {
        await current.onInterruptRun();
        if (session !== startupTokenRef.current || !latestRef.current.voiceModeActive || latestRef.current.conversationId !== conversationId) return;
      }
      await latestRef.current.onSubmitSpokenMessage(trimmed);
    };

    const disposeVoiceEvents = agentClient.onVoiceEvent((event) => {
      switch (event.type) {
        case "vad.speech_started": {
          if (latestRef.current.isMuted) return;
          vadSpeakingRef.current = true;
          if (transcribingTimerRef.current !== null) {
            clearTimeout(transcribingTimerRef.current);
            transcribingTimerRef.current = null;
          }
          setIsUserSpeaking(true);
          setIsTranscribing(false);
          pauseForSpeech(4_000);
          return;
        }
        case "vad.speech_ended":
          vadSpeakingRef.current = false;
          if (overlap.listening) overlap.listen(player, latestRef.current.config.turnPauseMs + 250);
          setIsUserSpeaking(false);
          if (!latestRef.current.isMuted) {
            setIsTranscribing(true);
            if (transcribingTimerRef.current !== null) {
              clearTimeout(transcribingTimerRef.current);
            }
            transcribingTimerRef.current = setTimeout(() => {
              transcribingTimerRef.current = null;
              setIsTranscribing(false);
            }, 4_000);
          }
          return;
        case "stt.partial":
          if (latestRef.current.isMuted) return;
          if (event.text.trim()) pauseForSpeech(4_000);
          setIsUserSpeaking(vadSpeakingRef.current !== false);
          setIsTranscribing(false);
          setPartialTranscript(event.text);
          updateLiveSubtitle(event.text, "user");
          return;
        case "stt.final": {
          if (latestRef.current.isMuted) return;
          clearVoiceTimers();
          setIsUserSpeaking(false);
          setIsTranscribing(false);
          setPartialTranscript("");
          if (!normalizeVoiceText(event.text) || overlap.isEcho(event.text)) {
            overlap.resume();
            if (overlap.spokenText && liveSubtitleRoleRef.current === "user") updateLiveSubtitle(overlap.spokenText, "assistant");
            return;
          }
          const session = startupTokenRef.current;
          const heard = latestRef.current;
          const submit = () => handleFinalUtterance(event.text.trim(), session, heard);
          const previous = spokenSubmissionRef.current;
          const delivery = (previous ? previous.then(submit) : submit()).catch((reason: unknown) => {
            if (session === startupTokenRef.current && latestRef.current.conversationId === conversationId) {
              setError(getUserErrorMessage(reason, "语音发送失败"));
            }
          });
          spokenSubmissionRef.current = delivery;
          void delivery.then(() => {
            if (spokenSubmissionRef.current === delivery) spokenSubmissionRef.current = null;
          });
          return;
        }
        case "tts.audio": {
          if (event.epoch < ttsEpochRef.current) return;
          const seconds = Math.floor(event.pcm16Base64.replace(/=+$/u, "").length * 3 / 4 / 2) / event.sampleRate;
          if (!seconds) return;
          const progress = captions.chunk(event.sequence, event.text, event.clauseProgress, seconds,
            text => {
              overlap.played(event.sequence, text);
              updateLiveSubtitle(text, "assistant");
            });
          void player.enqueuePcm16(event.pcm16Base64, event.sampleRate, progress).catch((reason: unknown) => {
            if (event.epoch < ttsEpochRef.current || playerRef.current !== player) return;
            captions.clear();
            setError(getUserErrorMessage(reason, "语音音频播放失败"));
          });
          return;
        }
        case "tts.done":
          if (event.epoch >= ttsEpochRef.current) captions.done(event.sequence);
          if (event.epoch === ttsEpochRef.current) {
            ttsPendingRef.current = Math.max(0, ttsPendingRef.current - 1);
          }
          return;
        case "error":
          if (event.epoch !== undefined && event.epoch !== ttsEpochRef.current) return;
          setError(event.message);
          return;
      }
    });

    const disposeRunEvents = agentClient.onConversationRunEvent((runEvent) => {
      if (!("conversationId" in runEvent) || runEvent.conversationId !== latestRef.current.conversationId) return;

      if (runEvent.type === "run.started") {
        activeRunSpeechIdRef.current = runEvent.runId;
        activeMessageIdRef.current = null;
        receivedMessageTextRef.current = "";
        if (liveSubtitleRoleRef.current !== "user") {
          updateLiveSubtitle("", "status");
        }
        bumpTtsEpoch();
        segmenterRef.current.reset();
        return;
      }
      if (runEvent.type === "assistant.delta") {
        if (interruptedRunRef.current === runEvent.runId) return;
        if (activeRunSpeechIdRef.current !== runEvent.runId) {
          activeRunSpeechIdRef.current = runEvent.runId;
          activeMessageIdRef.current = runEvent.messageId;
          receivedMessageTextRef.current = "";
          bumpTtsEpoch();
          segmenterRef.current.reset();
        } else if (activeMessageIdRef.current !== null && activeMessageIdRef.current !== runEvent.messageId) {
          for (const tail of segmenterRef.current.flush()) {
            speakClause(tail);
          }
          captions.seal(activeMessageIdRef.current);
          activeMessageIdRef.current = runEvent.messageId;
          receivedMessageTextRef.current = "";
          segmenterRef.current.reset();
        } else if (activeMessageIdRef.current === null) {
          activeMessageIdRef.current = runEvent.messageId;
        }

        if (latestRef.current.config.autoSpeakReplies && isTtsInstalledFor(latestRef.current.status)) captions.watch(runEvent.messageId);
        let chunkToPush = runEvent.delta;
        if (runEvent.reset) {
          if (
            receivedMessageTextRef.current.length > 0 &&
            runEvent.delta.startsWith(receivedMessageTextRef.current)
          ) {
            chunkToPush = runEvent.delta.slice(receivedMessageTextRef.current.length);
            receivedMessageTextRef.current = runEvent.delta;
          } else {
            receivedMessageTextRef.current = runEvent.delta;
            segmenterRef.current.reset();
          }
        } else {
          receivedMessageTextRef.current += runEvent.delta;
        }

        if (chunkToPush.length > 0) {
          for (const clause of segmenterRef.current.push(chunkToPush, latestRef.current.config.activeTtsModelId === "qwen3-tts-0.6b-customvoice")) {
            speakClause(clause);
          }
          if (!isTtsInstalledFor(latestRef.current.status) || !latestRef.current.config.autoSpeakReplies) {
            const preview = receivedMessageTextRef.current.replace(/\s+/gu, " ").trim().slice(-140);
            if (preview.length > 0) {
              updateLiveSubtitle(preview, "assistant");
            }
          }
        }
        return;
      }
      if (runEvent.type === "tool.started" && activeRunSpeechIdRef.current === runEvent.runId) {
        for (const tail of segmenterRef.current.flush()) {
          speakClause(tail);
        }
        return;
      }
      if (runEvent.type === "run.finished") {
        if (runEvent.status !== "completed") {
          if (activeRunSpeechIdRef.current === runEvent.runId) {
            interruptPlayback();
            if (runEvent.status === "failed") speakClause("这次操作没有完成，可以查看对话里的错误信息。", null);
          }
          return;
        }
        if (activeRunSpeechIdRef.current === runEvent.runId) {
          for (const tail of segmenterRef.current.flush()) {
            speakClause(tail);
          }
          captions.seal(activeMessageIdRef.current);
          activeMessageIdRef.current = null;
          receivedMessageTextRef.current = "";
        }
        return;
      }
      if (runEvent.type === "user_question.updated" && runEvent.reason === "created") {
        const firstPrompt = runEvent.question.questions[0];
        if (firstPrompt !== undefined) {
          const opts = firstPrompt.options.map((opt, idx) => `第${idx + 1}项${opt.label}`).join("，");
          speakClause(opts ? `${firstPrompt.question}。可说：${opts}` : firstPrompt.question, null);
        }
        return;
      }
      if (runEvent.type === "tool.approval_requested") {
        speakClause("有一步操作需要你确认，可以直接说同意或拒绝。", null);
      }
    }, [conversationId]);

    let cancelled = false;
    void createAudioCapture({
      bargeInEnabled: () => latestRef.current.config.bargeInEnabled,
      isMuted: () => latestRef.current.isMuted,
      isPlaying: () => player.isPlaying() && !overlap.listening,
      onAudioChunk: (pcm16Base64) => {
        if (!cancelled) void agentClient.pushVoiceAudio({ pcm16Base64, sampleRate: 16_000 });
      },
      onLevel: (rms) => {
        if (!cancelled) {
          setAudioLevel(rms);
          if (!playerRef.current?.isPlaying() && !latestRef.current.isMuted) {
            pushWaveLevel(rms);
          }
        }
      },
      onLocalBargeIn: () => {
        if (!cancelled && !latestRef.current.isMuted) pauseForSpeech(900);
      },
      vadThreshold: () => latestRef.current.config.vadThreshold,
    }).then(
      (handle) => {
        if (cancelled) void handle.stop();
        else captureRef.current = handle;
      },
      (reason: unknown) => {
        if (!cancelled) {
          setError(getUserErrorMessage(reason, "无法打开麦克风"));
          void stopVoiceMode();
        }
      },
    );

    return () => {
      cancelled = true;
      clearVoiceTimers();
      disposeVoiceEvents();
      disposeRunEvents();
      overlap.reset();
      player.dispose();
      playerRef.current = null;
      void captureRef.current?.stop().catch(() => undefined);
      captureRef.current = null;
    };
  }, [agentClient, bumpTtsEpoch, captions, clearVoiceTimers, conversationId, createAudioCapture, createAudioPlayer, interruptPlayback, overlap, pushWaveLevel, speakClause, stopVoiceMode, updateLiveSubtitle, voiceModeActive]);

  const phase: VoicePhase = isStarting
    ? "starting"
    : !voiceModeActive
      ? "idle"
      : isSpeaking
        ? "speaking"
        : isRunning
          ? "thinking"
          : "listening";

  const hasTtsInstalled = isTtsInstalledFor(status);
  const interruptSpeech = useCallback(() => interruptPlayback(), [interruptPlayback]);

  useVoiceFloatingSync({
    active: voiceModeActive,
    agentClient,
    audioLevel,
    conversationId,
    conversationTitle,
    focusConversation: onFocusConversation,
    hangUp: stopVoiceMode,
    hasTtsInstalled,
    interruptSpeech,
    isMuted,
    isSpeaking,
    isStarting,
    isTranscribing,
    isUserSpeaking,
    levelHistory,
    liveSubtitle,
    liveSubtitleRole,
    openSettings: onOpenVoiceSettings,
    outputLevel,
    phase,
    startedAtMs: callStartedAt,
    toggleMute,
  });

  return {
    active: voiceModeActive,
    audioLevel,
    callStartedAt,
    closeSetupPrompt: () => setNeedsSetup(false),
    error,
    hasTtsInstalled,
    interruptSpeech,
    isMuted,
    isSpeaking,
    isStarting,
    isTranscribing,
    isUserSpeaking,
    levelHistory,
    liveSubtitle,
    liveSubtitleRole,
    needsSetup,
    outputLevel,
    partialTranscript,
    phase,
    status,
    toggleMute,
    toggleVoiceMode,
  };
}
