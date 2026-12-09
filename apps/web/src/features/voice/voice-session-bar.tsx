import { useLayoutEffect, useRef, type ReactElement } from "react";
import {
  Mic,
  MicOff,
  PhoneCall,
  PhoneOff,
  Settings2,
  SlidersHorizontal,
  VolumeX,
  X,
} from "lucide-react";
import { IconButton, Spinner } from "@agent/ui";
import type { VoiceConversationState } from "./use-voice-conversation.js";
import { useVoiceCallDuration } from "./voice-call-store.js";
import { VoiceLevelBars } from "./voice-level-bars.js";

function phaseLabel(state: VoiceConversationState): string {
  if (state.isStarting) return "正在启动语音通话…";
  if (state.isMuted) return "已静音";
  switch (state.phase) {
    case "speaking":
      return "正在播报";
    case "thinking":
      return "思考中…";
    case "listening":
      if (state.isTranscribing) return "识别中…";
      if (state.isUserSpeaking) return "正在说话…";
      return "正在聆听";
    default:
      return "语音未开启";
  }
}

export function VoiceSessionBar({
  voice,
  onOpenSettings,
}: {
  voice: VoiceConversationState;
  onOpenSettings: () => void;
}): ReactElement | null {
  const durationLabel = useVoiceCallDuration(voice.active ? voice.callStartedAt : null);
  const subtitleViewportRef = useRef<HTMLDivElement>(null);
  const subtitleTextRef = useRef<HTMLSpanElement>(null);

  const subtitleText = (voice.liveSubtitle || voice.partialTranscript).replace(/\s+/g, " ").trim();
  const inlineSubtitle =
    subtitleText.length > 0
      ? voice.liveSubtitleRole === "user"
        ? `我：${subtitleText}`
        : subtitleText
      : "";

  useLayoutEffect(() => {
    const syncOverflow = (): void => {
      const viewport = subtitleViewportRef.current;
      const textEl = subtitleTextRef.current;
      if (viewport === null || textEl === null) return;
      viewport.dataset.overflowing = textEl.scrollWidth > viewport.clientWidth + 1 ? "true" : "false";
    };
    syncOverflow();
    const viewport = subtitleViewportRef.current;
    const textEl = subtitleTextRef.current;
    if (typeof ResizeObserver === "undefined" || viewport === null || textEl === null) {
      return;
    }
    const observer = new ResizeObserver(syncOverflow);
    observer.observe(viewport);
    observer.observe(textEl);
    return () => observer.disconnect();
  }, [inlineSubtitle]);

  if (!voice.isStarting && !voice.active && !voice.needsSetup && voice.error === null) return null;

  if (voice.needsSetup && !voice.active && !voice.isStarting) {
    return (
      <div
        className="voice-session-bar voice-session-bar__row border border-[var(--app-border)] bg-[var(--app-panel)] px-3 py-2 text-[length:var(--app-font-size-control)]"
        role="status"
      >
        <div className="voice-session-bar__lead text-[var(--app-foreground)]">
          <PhoneCall aria-hidden="true" size={16} className="shrink-0 text-[var(--app-accent)]" />
          <span className="truncate">尚未配置语音模型，请先到「设置 → 语音通话」下载本地模型或选择供应商在线模型。</span>
        </div>
        <div className="voice-session-bar__actions gap-1.5">
          <button
            type="button"
            className="settings-primary-button inline-flex items-center gap-1 px-2.5 py-1 text-[length:var(--app-font-size-control)]"
            onClick={() => { voice.closeSetupPrompt(); onOpenSettings(); }}
          >
            <Settings2 aria-hidden="true" size={14} />
            前往配置
          </button>
          <IconButton label="关闭提示" size="compact" variant="quiet" onClick={voice.closeSetupPrompt}>
            <X aria-hidden="true" size={14} />
          </IconButton>
        </div>
      </div>
    );
  }

  if (voice.isStarting && !voice.active) {
    return (
      <div
        className="voice-session-bar voice-session-bar__row border border-[var(--app-accent)]/35 bg-[var(--app-panel)] px-3 py-2 text-[length:var(--app-font-size-control)]"
        data-phase="starting"
        role="status"
        aria-label="正在启动本地语音通话"
      >
        <span aria-hidden="true" className="voice-session-bar__border-glow" />
        <div className="voice-session-bar__lead gap-2.5">
          <span className="voice-session-bar__badge voice-session-bar__badge--starting">
            <Spinner aria-hidden="true" size={14} className="text-[var(--app-accent)]" />
          </span>
          <VoiceLevelBars level={0} active={false} pulse tone="accent" variant="wide" />
          <span className="min-w-0 truncate font-medium text-[var(--app-foreground)]">正在拨打语音通话…</span>
          <span className="voice-session-bar__caption min-w-0 truncate text-[length:var(--app-font-size-auxiliary)] text-[var(--app-muted-foreground)]">
            正在准备本地语音引擎
          </span>
        </div>
        <div className="voice-session-bar__actions">
          <IconButton
            label="取消启动"
            size="compact"
            tooltipSide="top"
            variant="quiet"
            onClick={() => void voice.toggleVoiceMode()}
          >
            <X aria-hidden="true" size={16} />
          </IconButton>
        </div>
      </div>
    );
  }

  const activeLevel = voice.isSpeaking ? voice.outputLevel : voice.audioLevel;
  const barsActive = !voice.isMuted && (voice.isSpeaking || voice.isUserSpeaking || voice.audioLevel > 0.015);
  const barsPulse = !voice.isMuted && !barsActive && (voice.isTranscribing || voice.phase === "thinking");
  const showBusyBorderGlow = !voice.isMuted && (voice.phase === "thinking" || voice.isTranscribing);

  return (
    <div
      className="voice-session-bar flex flex-col gap-1.5 border border-[var(--app-border)] bg-[var(--app-panel)] px-3 py-2 text-[length:var(--app-font-size-control)]"
      data-muted={voice.isMuted ? "true" : undefined}
      data-phase={voice.phase}
      data-transcribing={voice.isTranscribing ? "true" : undefined}
      data-user-speaking={voice.isUserSpeaking ? "true" : undefined}
      role="status"
      aria-label="本地语音通话状态"
    >
      {showBusyBorderGlow ? <span aria-hidden="true" className="voice-session-bar__border-glow" /> : null}
      <div className="voice-session-bar__row">
        <div className="voice-session-bar__lead gap-2.5">
          <span
            className={`voice-session-bar__badge ${
              voice.isMuted
                ? "voice-session-bar__badge--muted"
                : voice.isSpeaking
                  ? "voice-session-bar__badge--speaking"
                  : ""
            }`.trim()}
          >
            <PhoneCall aria-hidden="true" size={14} />
          </span>
          <VoiceLevelBars
            level={activeLevel}
            active={barsActive}
            pulse={barsPulse}
            tone={voice.isMuted ? "muted" : voice.isSpeaking ? "speaking" : "accent"}
            variant="wide"
            history={voice.levelHistory}
          />
          <span className="shrink-0 whitespace-nowrap font-medium text-[var(--app-foreground)]">{phaseLabel(voice)}</span>
          {durationLabel.length > 0 ? (
            <span className="shrink-0 text-[length:var(--app-font-size-caption)] tabular-nums text-[var(--app-muted-foreground)]">
              {durationLabel}
            </span>
          ) : null}
          {inlineSubtitle.length > 0 ? (
            <div
              ref={subtitleViewportRef}
              className="voice-session-bar__subtitle"
              data-role={voice.liveSubtitleRole}
              title={inlineSubtitle}
            >
              <span ref={subtitleTextRef} className="voice-session-bar__subtitle-text">
                {inlineSubtitle}
              </span>
            </div>
          ) : null}
        </div>
        <div className="voice-session-bar__actions">
          <IconButton
            label={voice.isMuted ? "取消静音" : "静音麦克风"}
            size="compact"
            tooltipSide="top"
            variant={voice.isMuted ? "active" : "quiet"}
            onClick={voice.toggleMute}
          >
            {voice.isMuted ? (
              <MicOff aria-hidden="true" size={16} />
            ) : (
              <Mic aria-hidden="true" size={16} />
            )}
          </IconButton>
          {voice.isSpeaking ? (
            <IconButton
              label="打断播报"
              size="compact"
              tooltipSide="top"
              variant="quiet"
              onClick={voice.interruptSpeech}
            >
              <VolumeX aria-hidden="true" size={16} />
            </IconButton>
          ) : null}
          <IconButton
            label="语音与音色设置"
            size="compact"
            tooltipSide="top"
            variant="quiet"
            onClick={onOpenSettings}
          >
            <SlidersHorizontal aria-hidden="true" size={16} />
          </IconButton>
          <IconButton
            className="text-[var(--app-destructive)] hover:bg-[var(--app-status-danger-bg)]"
            label="挂断语音通话"
            size="compact"
            tooltipSide="top"
            variant="quiet"
            onClick={() => void voice.toggleVoiceMode()}
          >
            <PhoneOff aria-hidden="true" size={16} />
          </IconButton>
        </div>
      </div>
      {voice.error !== null ? (
        <p role="alert" className="m-0 [overflow-wrap:anywhere] text-[length:var(--app-font-size-auxiliary)] text-[var(--app-destructive)]">
          {voice.error}
        </p>
      ) : null}
    </div>
  );
}
