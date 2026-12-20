import type { ReactElement } from "react";
import { Mic, MicOff, PhoneOff } from "lucide-react";
import { Spinner, TooltipAnchor } from "@agent/ui";
import {
  useVoiceCallDuration,
  useVoiceCallStore,
  type ActiveVoiceCallSnapshot,
} from "./voice-call-store.js";
import { VoiceLevelBars } from "./voice-level-bars.js";

function titlebarLabel(call: ActiveVoiceCallSnapshot): string {
  if (call.isStarting) return "语音启动中…";
  if (call.isMuted) return "通话已静音";
  if (call.phase === "speaking" || call.isSpeaking) return "播报中";
  if (call.phase === "thinking") return "思考中…";
  if (call.isTranscribing) return "识别中…";
  if (call.isUserSpeaking) return "说话中…";
  return call.conversationTitle.trim() || "语音通话中";
}

export function VoiceTitlebarPill(): ReactElement | null {
  const activeCall = useVoiceCallStore((state) => state.activeCall);
  const forceClearCall = useVoiceCallStore((state) => state.forceClearCall);
  const durationLabel = useVoiceCallDuration(activeCall?.active ? activeCall.startedAtMs : null);

  if (activeCall === null) return null;

  const activeLevel = activeCall.isSpeaking ? activeCall.outputLevel : activeCall.audioLevel;
  const waveActive =
    !activeCall.isMuted &&
    !activeCall.isStarting &&
    (activeCall.isSpeaking || activeCall.isUserSpeaking || activeCall.audioLevel > 0.015);
  const wavePulse =
    !activeCall.isMuted &&
    !waveActive &&
    (activeCall.isStarting || activeCall.isTranscribing || activeCall.phase === "thinking");

  return (
    <div
      className="inline-flex h-[24px] max-w-[260px] items-center gap-1.5 rounded-full border border-[var(--app-border)] bg-[var(--app-panel-subtle)] px-2 text-[length:var(--app-font-size-caption)] text-[var(--app-foreground)]"
      data-voice-titlebar-pill="true"
      role="status"
      aria-label="当前语音通话状态"
    >
      <TooltipAnchor content="查看语音对话" delay={260}>
        <button
          type="button"
          className="inline-flex min-w-0 items-center gap-1.5 truncate text-left hover:text-[var(--app-accent)]"
          onClick={() => {
            activeCall.focusConversation();
          }}
        >
          {activeCall.isStarting ? (
            <Spinner aria-hidden="true" size={12} className="shrink-0 text-[var(--app-accent)]" />
          ) : (
            <VoiceLevelBars
              level={activeLevel}
              active={waveActive}
              pulse={wavePulse}
              tone={activeCall.isMuted ? "muted" : activeCall.isSpeaking ? "speaking" : "accent"}
              variant="compact"
              className="h-3!"
            />
          )}
          <span className="truncate font-medium">{titlebarLabel(activeCall)}</span>
          {durationLabel.length > 0 ? (
            <span className="shrink-0 text-[length:var(--app-font-size-caption)] tabular-nums text-[var(--app-muted-foreground)]">
              {durationLabel}
            </span>
          ) : null}
        </button>
      </TooltipAnchor>

      <div className="flex shrink-0 items-center gap-0.5">
        <TooltipAnchor content={activeCall.isMuted ? "取消静音" : "静音"} delay={260}>
          <button
            type="button"
            aria-label={activeCall.isMuted ? "取消静音" : "静音麦克风"}
            className={`inline-flex size-[18px] items-center justify-center rounded-full transition-colors ${
              activeCall.isMuted
                ? "bg-[var(--app-accent)]/18 text-[var(--app-accent)]"
                : "text-[var(--app-muted-foreground)] hover:bg-[var(--app-hover)] hover:text-[var(--app-foreground)]"
            }`}
            onClick={activeCall.toggleMute}
          >
            {activeCall.isMuted ? <MicOff aria-hidden="true" size={11} /> : <Mic aria-hidden="true" size={11} />}
          </button>
        </TooltipAnchor>

        <TooltipAnchor content="挂断" delay={260}>
          <button
            type="button"
            aria-label="挂断语音通话"
            className="inline-flex size-[18px] items-center justify-center rounded-full bg-[var(--app-status-danger-bg)] text-[var(--app-destructive)] transition-colors hover:bg-[var(--app-destructive)] hover:text-[var(--app-destructive-foreground)]"
            onClick={() => {
              void activeCall.hangUp().catch(() => undefined).finally(() => forceClearCall());
            }}
          >
            <PhoneOff aria-hidden="true" size={11} />
          </button>
        </TooltipAnchor>
      </div>
    </div>
  );
}
