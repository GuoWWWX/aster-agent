import { playAppSoundCue } from "../../shared/audio/app-sound-effects.js";

/** Soft rising two-tone earcon when local voice call connects. */
export function playVoiceConnectTone(): void {
  playAppSoundCue("voice_connect");
}

/** Soft descending two-tone earcon when local voice call hangs up. */
export function playVoiceHangUpTone(): void {
  playAppSoundCue("voice_hang_up");
}

/** Subtle pip when toggling microphone mute state. */
export function playVoiceMuteTone(muted: boolean): void {
  playAppSoundCue(muted ? "voice_mute" : "voice_unmute");
}
