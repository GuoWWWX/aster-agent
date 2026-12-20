import { useEffect, useRef, useState, type PointerEvent as ReactPointerEvent, type ReactElement } from "react";
import {
  ArrowUpRight,
  Mic,
  MicOff,
  Minus,
  PhoneCall,
  PhoneOff,
  PictureInPicture2,
  VolumeX,
} from "lucide-react";
import { Spinner, TooltipAnchor } from "@agent/ui";
import {
  useVoiceCallDuration,
  useVoiceCallStore,
  type ActiveVoiceCallSnapshot,
} from "./voice-call-store.js";
import { VoiceLevelBars } from "./voice-level-bars.js";

const CARD_WIDTH = 340;
const CARD_MIN_MARGIN = 12;

function overlayPhaseLabel(call: ActiveVoiceCallSnapshot): string {
  if (call.isStarting) return "正在启动语音…";
  if (call.isMuted) return "已静音";
  if (call.phase === "speaking" || call.isSpeaking) return "正在播报";
  if (call.phase === "thinking") return "思考中…";
  if (call.isTranscribing) return "识别中…";
  if (call.isUserSpeaking) return "正在说话…";
  return "正在聆听";
}

export function VoiceInAppFloatingCard({
  visibleConversationIds,
}: {
  visibleConversationIds: ReadonlySet<string>;
}): ReactElement | null {
  const activeCall = useVoiceCallStore((state) => state.activeCall);
  const desktopFloatingPinned = useVoiceCallStore((state) => state.desktopFloatingPinned);
  const inAppOverlayCollapsed = useVoiceCallStore((state) => state.inAppOverlayCollapsed);
  const setDesktopFloatingPinned = useVoiceCallStore((state) => state.setDesktopFloatingPinned);
  const setInAppOverlayCollapsed = useVoiceCallStore((state) => state.setInAppOverlayCollapsed);
  const forceClearCall = useVoiceCallStore((state) => state.forceClearCall);
  const durationLabel = useVoiceCallDuration(activeCall?.active ? activeCall.startedAtMs : null);

  const cardRef = useRef<HTMLDivElement>(null);
  const [position, setPosition] = useState<{ x: number; y: number } | null>(null);
  const dragOriginRef = useRef<{
    pointerX: number;
    pointerY: number;
    left: number;
    top: number;
    width: number;
    height: number;
  } | null>(null);

  useEffect(() => {
    const clampCurrentPosition = (): void => {
      setPosition((current) => {
        if (current === null) return current;
        const width = cardRef.current?.offsetWidth ?? CARD_WIDTH;
        const height = cardRef.current?.offsetHeight ?? 110;
        const maxX = Math.max(CARD_MIN_MARGIN, window.innerWidth - width - CARD_MIN_MARGIN);
        const maxY = Math.max(CARD_MIN_MARGIN, window.innerHeight - height - CARD_MIN_MARGIN);
        const nextX = Math.min(maxX, Math.max(CARD_MIN_MARGIN, current.x));
        const nextY = Math.min(maxY, Math.max(44, current.y));
        return nextX === current.x && nextY === current.y ? current : { x: nextX, y: nextY };
      });
    };
    window.addEventListener("resize", clampCurrentPosition);
    return () => window.removeEventListener("resize", clampCurrentPosition);
  }, []);

  useEffect(() => {
    const handlePointerMove = (event: PointerEvent): void => {
      const origin = dragOriginRef.current;
      if (origin === null) return;
      const dx = event.clientX - origin.pointerX;
      const dy = event.clientY - origin.pointerY;
      const maxX = Math.max(CARD_MIN_MARGIN, window.innerWidth - origin.width - CARD_MIN_MARGIN);
      const maxY = Math.max(CARD_MIN_MARGIN, window.innerHeight - origin.height - CARD_MIN_MARGIN);
      setPosition({
        x: Math.min(maxX, Math.max(CARD_MIN_MARGIN, origin.left + dx)),
        y: Math.min(maxY, Math.max(44, origin.top + dy)),
      });
    };
    const handlePointerUp = (): void => {
      dragOriginRef.current = null;
    };
    window.addEventListener("pointermove", handlePointerMove);
    window.addEventListener("pointerup", handlePointerUp);
    window.addEventListener("pointercancel", handlePointerUp);
    return () => {
      window.removeEventListener("pointermove", handlePointerMove);
      window.removeEventListener("pointerup", handlePointerUp);
      window.removeEventListener("pointercancel", handlePointerUp);
    };
  }, []);

  if (
    activeCall === null ||
    visibleConversationIds.has(activeCall.conversationId) ||
    inAppOverlayCollapsed ||
    desktopFloatingPinned
  ) {
    return null;
  }

  const startDrag = (event: ReactPointerEvent<HTMLDivElement>): void => {
    if (event.button !== 0) return;
    if (event.target instanceof Element && event.target.closest("button") !== null) return;
    const rect = cardRef.current?.getBoundingClientRect();
    if (rect === undefined) return;
    dragOriginRef.current = {
      height: rect.height,
      left: rect.left,
      pointerX: event.clientX,
      pointerY: event.clientY,
      top: rect.top,
      width: rect.width,
    };
  };

  const activeLevel = activeCall.isSpeaking ? activeCall.outputLevel : activeCall.audioLevel;
  const waveActive =
    !activeCall.isMuted &&
    !activeCall.isStarting &&
    (activeCall.isSpeaking || activeCall.isUserSpeaking || activeCall.audioLevel > 0.015);
  const wavePulse =
    !activeCall.isMuted &&
    !waveActive &&
    (activeCall.isStarting || activeCall.isTranscribing || activeCall.phase === "thinking");

  const subtitle = activeCall.liveSubtitle.trim();

  return (
    <div
      ref={cardRef}
      role="status"
      aria-label="语音通话悬浮控制窗"
      data-voice-floating-card="true"
      onPointerDown={startDrag}
      style={position === null ? { bottom: 24, right: 20 } : { left: position.x, top: position.y }}
      className="fixed z-[110] flex w-[340px] cursor-grab flex-col gap-2 rounded-[14px] border border-[var(--app-border)] bg-[var(--app-panel)]/95 p-3 shadow-xl backdrop-blur-md active:cursor-grabbing"
    >
      <div className="flex items-center justify-between gap-2">
        <div className="flex min-w-0 items-center gap-2">
          {activeCall.isStarting ? (
            <Spinner aria-hidden="true" size={15} className="shrink-0 text-[var(--app-accent)]" />
          ) : (
            <PhoneCall
              aria-hidden="true"
              size={15}
              className={activeCall.isMuted ? "shrink-0 text-[var(--app-muted-foreground)]" : "shrink-0 text-[var(--app-accent)]"}
            />
          )}
          <VoiceLevelBars
            level={activeLevel}
            active={waveActive}
            pulse={wavePulse}
            tone={activeCall.isMuted ? "muted" : activeCall.isSpeaking ? "speaking" : "accent"}
            variant="wide"
            history={activeCall.levelHistory}
          />
          <span className="truncate text-[length:var(--app-font-size-control)] font-medium text-[var(--app-foreground)]">
            {overlayPhaseLabel(activeCall)}
          </span>
          {durationLabel.length > 0 ? (
            <span className="shrink-0 text-[length:var(--app-font-size-caption)] tabular-nums text-[var(--app-muted-foreground)]">
              {durationLabel}
            </span>
          ) : null}
        </div>

        <div className="flex shrink-0 items-center gap-1">
          <TooltipAnchor content={activeCall.isMuted ? "取消静音" : "静音"} delay={260}>
            <button
              type="button"
              aria-label={activeCall.isMuted ? "取消静音" : "静音麦克风"}
              className={`inline-flex size-6 items-center justify-center rounded-full transition-colors ${
                activeCall.isMuted
                  ? "bg-[var(--app-accent)]/18 text-[var(--app-accent)]"
                  : "text-[var(--app-muted-foreground)] hover:bg-[var(--app-hover)] hover:text-[var(--app-foreground)]"
              }`}
              onClick={activeCall.toggleMute}
            >
              {activeCall.isMuted ? <MicOff aria-hidden="true" size={13} /> : <Mic aria-hidden="true" size={13} />}
            </button>
          </TooltipAnchor>

          {activeCall.isSpeaking ? (
            <TooltipAnchor content="打断播报" delay={260}>
              <button
                type="button"
                aria-label="打断播报"
                className="inline-flex size-6 items-center justify-center rounded-full text-[var(--app-muted-foreground)] transition-colors hover:bg-[var(--app-hover)] hover:text-[var(--app-foreground)]"
                onClick={activeCall.interruptSpeech}
              >
                <VolumeX aria-hidden="true" size={13} />
              </button>
            </TooltipAnchor>
          ) : null}

          <TooltipAnchor content="桌面悬浮窗" delay={260}>
            <button
              type="button"
              aria-label="弹出桌面悬浮窗"
              className="inline-flex size-6 items-center justify-center rounded-full text-[var(--app-muted-foreground)] transition-colors hover:bg-[var(--app-hover)] hover:text-[var(--app-foreground)]"
              onClick={() => setDesktopFloatingPinned(true)}
            >
              <PictureInPicture2 aria-hidden="true" size={13} />
            </button>
          </TooltipAnchor>

          <TooltipAnchor content="回到对话" delay={260}>
            <button
              type="button"
              aria-label="回到对话"
              className="inline-flex size-6 items-center justify-center rounded-full text-[var(--app-muted-foreground)] transition-colors hover:bg-[var(--app-hover)] hover:text-[var(--app-foreground)]"
              onClick={activeCall.focusConversation}
            >
              <ArrowUpRight aria-hidden="true" size={13} />
            </button>
          </TooltipAnchor>

          <TooltipAnchor content="收起到顶栏" delay={260}>
            <button
              type="button"
              aria-label="收起到顶栏"
              className="inline-flex size-6 items-center justify-center rounded-full text-[var(--app-muted-foreground)] transition-colors hover:bg-[var(--app-hover)] hover:text-[var(--app-foreground)]"
              onClick={() => setInAppOverlayCollapsed(true)}
            >
              <Minus aria-hidden="true" size={13} />
            </button>
          </TooltipAnchor>

          <TooltipAnchor content="挂断" delay={260}>
            <button
              type="button"
              aria-label="挂断语音通话"
              className="inline-flex size-6 items-center justify-center rounded-full bg-[var(--app-status-danger-bg)] text-[var(--app-destructive)] transition-colors hover:bg-[var(--app-destructive)] hover:text-[var(--app-destructive-foreground)]"
              onClick={() => {
                void activeCall.hangUp().catch(() => undefined).finally(() => forceClearCall());
              }}
            >
              <PhoneOff aria-hidden="true" size={13} />
            </button>
          </TooltipAnchor>
        </div>
      </div>

      <p className="m-0 border-t border-[var(--app-border)]/70 pt-1.5 text-[length:var(--app-font-size-auxiliary)] leading-relaxed text-[var(--app-foreground)]/90">
        <span className="flex max-h-[2lh] flex-col justify-end overflow-hidden"><span className="shrink-0">
        {subtitle.length > 0
          ? activeCall.liveSubtitleRole === "user"
            ? `我：${subtitle}`
            : subtitle
          : `正在通话：${activeCall.conversationTitle.trim() || "当前对话"} · 可拖动位置`}
        </span></span>
      </p>
    </div>
  );
}
