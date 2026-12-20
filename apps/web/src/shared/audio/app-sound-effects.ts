import type { ApplicationSoundEffectsConfiguration, SoundEffectTheme } from "@agent/protocol";
import { useApplicationSettingsStore } from "../../stores/application-settings-store.js";

export type AppSoundCue =
  | "message_completed"
  | "user_question"
  | "approval_required"
  | "voice_connect"
  | "voice_hang_up"
  | "voice_mute"
  | "voice_unmute";

type CueNote = {
  delaySec: number;
  durationSec: number;
  freq: number;
  overtoneGainRatio?: number;
  peakGain: number;
  waveform?: OscillatorType;
};

type ThemeRecipe = {
  cutoffHz: number;
  notes: Record<AppSoundCue, readonly CueNote[]>;
};

const NOTIFICATION_CUES = new Set<AppSoundCue>([
  "message_completed",
  "user_question",
  "approval_required",
]);

const CUE_COOLDOWN_MS = 450;
const lastPlayedAt = new Map<AppSoundCue, number>();
const renderedCues = new Map<AppSoundCue, { theme: SoundEffectTheme; volume: number; audio: Blob }>();

const THEME_RECIPES: Record<SoundEffectTheme, ThemeRecipe> = {
  gentle: {
    cutoffHz: 3_200,
    notes: {
      message_completed: [
        { delaySec: 0, durationSec: 0.11, freq: 659.25, overtoneGainRatio: 0.16, peakGain: 0.055 },
        { delaySec: 0.085, durationSec: 0.17, freq: 987.77, overtoneGainRatio: 0.18, peakGain: 0.062 },
      ],
      user_question: [
        { delaySec: 0, durationSec: 0.085, freq: 587.33, overtoneGainRatio: 0.14, peakGain: 0.05 },
        { delaySec: 0.075, durationSec: 0.09, freq: 739.99, overtoneGainRatio: 0.16, peakGain: 0.055 },
        { delaySec: 0.15, durationSec: 0.145, freq: 880.0, overtoneGainRatio: 0.18, peakGain: 0.06 },
      ],
      approval_required: [
        { delaySec: 0, durationSec: 0.085, freq: 698.46, overtoneGainRatio: 0.14, peakGain: 0.056, waveform: "triangle" },
        { delaySec: 0.11, durationSec: 0.115, freq: 783.99, overtoneGainRatio: 0.15, peakGain: 0.058, waveform: "triangle" },
      ],
      voice_connect: [
        { delaySec: 0, durationSec: 0.09, freq: 523.25, overtoneGainRatio: 0.15, peakGain: 0.055 },
        { delaySec: 0.075, durationSec: 0.135, freq: 659.25, overtoneGainRatio: 0.16, peakGain: 0.06 },
      ],
      voice_hang_up: [
        { delaySec: 0, durationSec: 0.085, freq: 523.25, overtoneGainRatio: 0.12, peakGain: 0.052 },
        { delaySec: 0.07, durationSec: 0.135, freq: 392.0, overtoneGainRatio: 0.1, peakGain: 0.048 },
      ],
      voice_mute: [
        { delaySec: 0, durationSec: 0.065, freq: 440.0, overtoneGainRatio: 0.08, peakGain: 0.038 },
      ],
      voice_unmute: [
        { delaySec: 0, durationSec: 0.065, freq: 587.33, overtoneGainRatio: 0.1, peakGain: 0.04 },
      ],
    },
  },
  marimba: {
    cutoffHz: 3_600,
    notes: {
      message_completed: [
        { delaySec: 0, durationSec: 0.1, freq: 523.25, overtoneGainRatio: 0.22, peakGain: 0.052, waveform: "triangle" },
        { delaySec: 0.08, durationSec: 0.16, freq: 783.99, overtoneGainRatio: 0.22, peakGain: 0.058, waveform: "triangle" },
      ],
      user_question: [
        { delaySec: 0, durationSec: 0.075, freq: 587.33, overtoneGainRatio: 0.2, peakGain: 0.048, waveform: "triangle" },
        { delaySec: 0.07, durationSec: 0.08, freq: 880.0, overtoneGainRatio: 0.2, peakGain: 0.052, waveform: "triangle" },
        { delaySec: 0.14, durationSec: 0.14, freq: 1174.66, overtoneGainRatio: 0.22, peakGain: 0.054, waveform: "triangle" },
      ],
      approval_required: [
        { delaySec: 0, durationSec: 0.08, freq: 440.0, overtoneGainRatio: 0.18, peakGain: 0.052, waveform: "triangle" },
        { delaySec: 0.105, durationSec: 0.12, freq: 659.25, overtoneGainRatio: 0.2, peakGain: 0.056, waveform: "triangle" },
      ],
      voice_connect: [
        { delaySec: 0, durationSec: 0.065, freq: 392.0, overtoneGainRatio: 0.18, peakGain: 0.044, waveform: "triangle" },
        { delaySec: 0.055, durationSec: 0.07, freq: 523.25, overtoneGainRatio: 0.2, peakGain: 0.05, waveform: "triangle" },
        { delaySec: 0.11, durationSec: 0.115, freq: 659.25, overtoneGainRatio: 0.22, peakGain: 0.054, waveform: "triangle" },
      ],
      voice_hang_up: [
        { delaySec: 0, durationSec: 0.075, freq: 659.25, overtoneGainRatio: 0.18, peakGain: 0.048, waveform: "triangle" },
        { delaySec: 0.07, durationSec: 0.125, freq: 523.25, overtoneGainRatio: 0.16, peakGain: 0.044, waveform: "triangle" },
      ],
      voice_mute: [
        { delaySec: 0, durationSec: 0.055, freq: 392.0, overtoneGainRatio: 0.14, peakGain: 0.036, waveform: "triangle" },
      ],
      voice_unmute: [
        { delaySec: 0, durationSec: 0.055, freq: 523.25, overtoneGainRatio: 0.16, peakGain: 0.038, waveform: "triangle" },
      ],
    },
  },
  minimal: {
    cutoffHz: 2_800,
    notes: {
      message_completed: [
        { delaySec: 0, durationSec: 0.095, freq: 783.99, peakGain: 0.048 },
      ],
      user_question: [
        { delaySec: 0, durationSec: 0.065, freq: 659.25, peakGain: 0.044 },
        { delaySec: 0.07, durationSec: 0.08, freq: 880.0, peakGain: 0.048 },
      ],
      approval_required: [
        { delaySec: 0, durationSec: 0.055, freq: 698.46, peakGain: 0.048 },
        { delaySec: 0.09, durationSec: 0.065, freq: 698.46, peakGain: 0.052 },
      ],
      voice_connect: [
        { delaySec: 0, durationSec: 0.06, freq: 523.25, peakGain: 0.044 },
        { delaySec: 0.055, durationSec: 0.085, freq: 659.25, peakGain: 0.048 },
      ],
      voice_hang_up: [
        { delaySec: 0, durationSec: 0.06, freq: 523.25, peakGain: 0.044 },
        { delaySec: 0.055, durationSec: 0.085, freq: 392.0, peakGain: 0.04 },
      ],
      voice_mute: [
        { delaySec: 0, durationSec: 0.045, freq: 440.0, peakGain: 0.032 },
      ],
      voice_unmute: [
        { delaySec: 0, durationSec: 0.045, freq: 587.33, peakGain: 0.034 },
      ],
    },
  },
};

function isCueEnabled(cue: AppSoundCue, settings: ApplicationSoundEffectsConfiguration): boolean {
  switch (cue) {
    case "message_completed":
      return settings.messageCompleted;
    case "user_question":
      return settings.userQuestion;
    case "approval_required":
      return settings.approvalRequired;
    case "voice_connect":
    case "voice_hang_up":
      return settings.voiceCallLifecycle;
    case "voice_mute":
    case "voice_unmute":
      return settings.voiceMuteToggle;
  }
}

// Use asynchronous media playback. Creating a live AudioContext here can
// synchronously wait hundreds of milliseconds for the default output device.
function playClip(clip: Blob): void {
  const audio = new Audio();
  const url = URL.createObjectURL(clip);
  const release = () => {
    audio.onended = audio.onerror = null;
    URL.revokeObjectURL(url);
  };
  audio.onended = audio.onerror = release;
  audio.src = url;
  void audio.play().catch(release);
}

function monoWav(buffer: AudioBuffer): Blob {
  const samples = buffer.getChannelData(0);
  const bytes = new ArrayBuffer(44 + samples.length * 2);
  const view = new DataView(bytes);
  view.setUint32(0, 0x52494646); // RIFF
  view.setUint32(4, bytes.byteLength - 8, true);
  view.setUint32(8, 0x57415645); // WAVE
  view.setUint32(12, 0x666d7420); // fmt
  view.setUint32(16, 16, true);
  view.setUint16(20, 1, true); // PCM
  view.setUint16(22, 1, true);
  view.setUint32(24, buffer.sampleRate, true);
  view.setUint32(28, buffer.sampleRate * 2, true);
  view.setUint16(32, 2, true);
  view.setUint16(34, 16, true);
  view.setUint32(36, 0x64617461); // data
  view.setUint32(40, samples.length * 2, true);
  for (let i = 0; i < samples.length; i++) {
    view.setInt16(44 + i * 2, Math.round(Math.max(-1, Math.min(1, samples[i]!)) * 32767), true);
  }
  return new Blob([bytes], { type: "audio/wav" });
}

function scheduleSingleTone(
  ctx: BaseAudioContext,
  destination: AudioNode,
  start: number,
  durationSec: number,
  freq: number,
  peakGain: number,
  waveform: OscillatorType,
): void {
  const osc = ctx.createOscillator();
  const gain = ctx.createGain();
  osc.type = waveform;
  osc.frequency.setValueAtTime(freq, start);

  const end = start + durationSec;
  const attackEnd = Math.min(end - 0.006, start + 0.012);
  gain.gain.setValueAtTime(0.0001, start);
  gain.gain.exponentialRampToValueAtTime(peakGain, Math.max(start + 0.002, attackEnd));
  gain.gain.exponentialRampToValueAtTime(0.0001, end);

  osc.connect(gain);
  gain.connect(destination);
  osc.start(start);
  osc.stop(end + 0.01);
}

/** Synthesizes and plays a subtle Web Audio UI cue according to sound-effect preferences. */
export function playAppSoundCue(
  cue: AppSoundCue,
  options?: {
    preview?: boolean;
    themeOverride?: SoundEffectTheme;
    volumeOverride?: number;
  },
): boolean {
  const settings = useApplicationSettingsStore.getState().soundEffects;
  const preview = options?.preview === true;
  const theme = options?.themeOverride ?? settings.theme;
  const rawVolume = options?.volumeOverride ?? settings.volume;

  if (!preview) {
    if (!settings.enabled || rawVolume <= 0 || !isCueEnabled(cue, settings)) {
      return false;
    }
    if (NOTIFICATION_CUES.has(cue)) {
      const nowMs = Date.now();
      const prevMs = lastPlayedAt.get(cue) ?? Number.NEGATIVE_INFINITY;
      if (nowMs - prevMs < CUE_COOLDOWN_MS) {
        return false;
      }
      lastPlayedAt.set(cue, nowMs);
    }
  }

  if (typeof OfflineAudioContext !== "function" || typeof Audio !== "function") return false;

  const effectiveVolume = preview ? (rawVolume > 0 ? rawVolume : 0.45) : rawVolume;
  const volumeScale = effectiveVolume * 1.25;
  const recipe = THEME_RECIPES[theme];

  try {
    const cached = renderedCues.get(cue);
    if (cached?.theme === theme && cached.volume === effectiveVolume) {
      playClip(cached.audio);
      return true;
    }
    const sampleRate = 44_100;
    const duration = Math.max(...recipe.notes[cue].map(note => note.delaySec + note.durationSec)) + 0.03;
    const ctx = new OfflineAudioContext(1, Math.ceil(duration * sampleRate), sampleRate);
    let destination: AudioNode = ctx.destination;
    if (typeof ctx.createBiquadFilter === "function") {
      const filter = ctx.createBiquadFilter();
      filter.type = "lowpass";
      filter.frequency.setValueAtTime(recipe.cutoffHz, ctx.currentTime);
      filter.Q.setValueAtTime(0.6, ctx.currentTime);
      filter.connect(ctx.destination);
      destination = filter;
    }

    const baseTime = ctx.currentTime + 0.01;
    for (const note of recipe.notes[cue]) {
      const scaledPeak = Math.min(0.25, Math.max(0.0002, note.peakGain * volumeScale));
      const start = baseTime + note.delaySec;
      scheduleSingleTone(
        ctx,
        destination,
        start,
        note.durationSec,
        note.freq,
        scaledPeak,
        note.waveform ?? "sine",
      );
      if (note.overtoneGainRatio !== undefined && note.overtoneGainRatio > 0) {
        const overtonePeak = Math.min(0.12, Math.max(0.0002, scaledPeak * note.overtoneGainRatio));
        scheduleSingleTone(
          ctx,
          destination,
          start,
          note.durationSec * 0.72,
          note.freq * 2,
          overtonePeak,
          "sine",
        );
      }
    }
    void ctx.startRendering().then(buffer => {
      const audio = monoWav(buffer);
      renderedCues.set(cue, { theme, volume: effectiveVolume, audio });
      playClip(audio);
    }).catch(() => undefined);
    return true;
  } catch {
    return false;
  }
}

export function resetSoundEffectRuntimeForTests(): void {
  lastPlayedAt.clear();
  renderedCues.clear();
}
