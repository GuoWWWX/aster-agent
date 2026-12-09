// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { DEFAULT_APPLICATION_SOUND_EFFECTS } from "@agent/protocol";
import { useApplicationSettingsStore } from "../../stores/application-settings-store.js";
import {
  playAppSoundCue,
  resetSoundEffectRuntimeForTests,
} from "./app-sound-effects.js";

function installMockAudioContext() {
  const createdOscillators: Array<{ type: OscillatorType; freq: number }> = [];
  let filterCount = 0;

  class FakeAudioContext {
    public currentTime = 1.0;
    public destination = {} as AudioDestinationNode;
    public state: AudioContextState = "running";

    public createBiquadFilter() {
      filterCount += 1;
      return {
        Q: { setValueAtTime: vi.fn() },
        connect: vi.fn(),
        frequency: { setValueAtTime: vi.fn() },
        type: "lowpass" as BiquadFilterType,
      };
    }

    public createOscillator() {
      const record = { freq: 0, type: "sine" as OscillatorType };
      return {
        connect: vi.fn(),
        frequency: {
          setValueAtTime: (val: number) => {
            record.freq = val;
            createdOscillators.push({ freq: val, type: record.type });
          },
        },
        start: vi.fn(),
        stop: vi.fn(),
        set type(next: OscillatorType) {
          record.type = next;
        },
        get type() {
          return record.type;
        },
      };
    }

    public createGain() {
      return {
        connect: vi.fn(),
        gain: {
          exponentialRampToValueAtTime: vi.fn(),
          setValueAtTime: vi.fn(),
        },
      };
    }

    public resume() {
      return Promise.resolve();
    }

    public close() {
      this.state = "closed";
      return Promise.resolve();
    }
  }

  vi.stubGlobal("AudioContext", FakeAudioContext);
  return {
    createdOscillators,
    getFilterCount: () => filterCount,
  };
}

describe("app-sound-effects", () => {
  beforeEach(() => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date("2026-12-06T17:30:00Z"));
    resetSoundEffectRuntimeForTests();
    useApplicationSettingsStore.setState({
      soundEffects: structuredClone(DEFAULT_APPLICATION_SOUND_EFFECTS),
    });
  });

  afterEach(() => {
    resetSoundEffectRuntimeForTests();
    vi.useRealTimers();
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
  });

  it("synthesizes distinct gentle chimes through a lowpass filter and supports all cue types", () => {
    const mock = installMockAudioContext();

    expect(playAppSoundCue("message_completed")).toBe(true);
    expect(mock.getFilterCount()).toBe(1);
    const completionCount = mock.createdOscillators.length;
    expect(completionCount).toBe(4);

    vi.advanceTimersByTime(500);
    expect(playAppSoundCue("user_question")).toBe(true);
    expect(mock.createdOscillators.length - completionCount).toBe(6);

    vi.advanceTimersByTime(500);
    expect(playAppSoundCue("approval_required")).toBe(true);
    expect(playAppSoundCue("voice_connect")).toBe(true);
    expect(playAppSoundCue("voice_hang_up")).toBe(true);
    expect(playAppSoundCue("voice_mute")).toBe(true);
    expect(playAppSoundCue("voice_unmute")).toBe(true);
  });

  it("respects master, per-cue toggles, and notification cooldown while always allowing previews", () => {
    const mock = installMockAudioContext();

    expect(playAppSoundCue("message_completed")).toBe(true);
    expect(playAppSoundCue("message_completed")).toBe(false);
    vi.advanceTimersByTime(460);
    expect(playAppSoundCue("message_completed")).toBe(true);

    const beforeMuted = mock.createdOscillators.length;
    useApplicationSettingsStore.getState().updateSoundEffects({ enabled: false, volume: 0 });
    expect(playAppSoundCue("user_question")).toBe(false);
    expect(mock.createdOscillators.length).toBe(beforeMuted);

    expect(playAppSoundCue("user_question", { preview: true, themeOverride: "minimal" })).toBe(true);
    expect(mock.createdOscillators.length).toBeGreaterThan(beforeMuted);

    useApplicationSettingsStore.getState().updateSoundEffects({
      enabled: true,
      messageCompleted: false,
      volume: 0.7,
    });
    expect(playAppSoundCue("message_completed")).toBe(false);
  });
});
