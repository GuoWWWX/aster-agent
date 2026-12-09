// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from "vitest";
import { createStreamingAudioPlayer } from "./streaming-audio-player.js";

describe("StreamingAudioPlayer", () => {
  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it("drops an in-flight enqueuePcm16 when stopAll() runs while resuming AudioContext", async () => {
    let resolveResume!: () => void;
    const startSpy = vi.fn();

    class FakeAudioContext {
      public state: AudioContextState = "suspended";
      public currentTime = 0;
      public destination = {} as AudioDestinationNode;
      public resume = vi.fn(() => new Promise<void>((resolve) => {
        resolveResume = () => {
          this.state = "running";
          resolve();
        };
      }));
      public close = vi.fn(() => Promise.resolve());
      public createBuffer(_channels: number, length: number): AudioBuffer {
        const channel = new Float32Array(length);
        return {
          duration: length / 16_000,
          getChannelData: () => channel,
        } as unknown as AudioBuffer;
      }
      public createBufferSource(): AudioBufferSourceNode {
        return {
          buffer: null,
          connect: vi.fn(),
          disconnect: vi.fn(),
          onended: null,
          start: startSpy,
          stop: vi.fn(),
        } as unknown as AudioBufferSourceNode;
      }
    }

    vi.stubGlobal("AudioContext", FakeAudioContext);

    const player = createStreamingAudioPlayer();
    const pendingPlay = player.enqueuePcm16("AAAA", 16_000);
    player.stopAll();
    resolveResume();
    await pendingPlay;

    expect(startSpy).not.toHaveBeenCalled();

    // Subsequent enqueue in the new generation still plays cleanly.
    await player.enqueuePcm16("AAAA", 16_000);
    expect(startSpy).toHaveBeenCalledTimes(1);
    player.dispose();
  });

  it("meters playback RMS through AnalyserNode and resets output level to 0 on stopAll", async () => {
    const outputLevels: number[] = [];
    const playbackChanges: boolean[] = [];
    const rafCallbacks: FrameRequestCallback[] = [];

    vi.stubGlobal("requestAnimationFrame", (cb: FrameRequestCallback) => {
      rafCallbacks.push(cb);
      return rafCallbacks.length;
    });
    vi.stubGlobal("cancelAnimationFrame", vi.fn());

    class MeteredAudioContext {
      public state: AudioContextState = "running";
      public currentTime = 0;
      public destination = {} as AudioDestinationNode;
      public close = vi.fn(() => Promise.resolve());
      public createAnalyser(): AnalyserNode {
        return {
          connect: vi.fn(),
          disconnect: vi.fn(),
          fftSize: 256,
          getFloatTimeDomainData: (arr: Float32Array) => {
            for (let i = 0; i < arr.length; i += 1) {
              arr[i] = i % 2 === 0 ? 0.5 : -0.5;
            }
          },
          smoothingTimeConstant: 0,
        } as unknown as AnalyserNode;
      }
      public createBuffer(_channels: number, length: number): AudioBuffer {
        const channel = new Float32Array(length);
        return {
          duration: length / 16_000,
          getChannelData: () => channel,
        } as unknown as AudioBuffer;
      }
      public createBufferSource(): AudioBufferSourceNode {
        return {
          buffer: null,
          connect: vi.fn(),
          disconnect: vi.fn(),
          onended: null,
          start: vi.fn(),
          stop: vi.fn(),
        } as unknown as AudioBufferSourceNode;
      }
    }

    vi.stubGlobal("AudioContext", MeteredAudioContext);

    const player = createStreamingAudioPlayer({
      onOutputLevel: (rms) => outputLevels.push(rms),
      onPlaybackChange: (playing) => playbackChanges.push(playing),
    });

    await player.enqueuePcm16("AAAA", 16_000);
    expect(playbackChanges).toEqual([true]);
    expect(rafCallbacks.length).toBeGreaterThanOrEqual(1);

    rafCallbacks[0]!(16);
    expect(outputLevels.some((level) => level > 0.4)).toBe(true);

    player.stopAll();
    expect(outputLevels.at(-1)).toBe(0);
    player.dispose();
  });

  it("retains an onset guard after priming, preserves the first sample and skips extra lead-in on a brief refill", async () => {
    const channels: Float32Array[] = [];
    const sources: Array<{ onended: (() => void) | null }> = [];
    const ctx = {
      state: "running", sampleRate: 16_000, currentTime: 1, destination: {}, close: vi.fn(async () => {}),
      createBuffer: (_channels: number, n: number) => {
        const channel = new Float32Array(n);
        channels.push(channel);
        return { duration: n / 16_000, getChannelData: () => channel };
      },
      createBufferSource: () => {
        const source = { onended: null, connect: vi.fn(), disconnect: vi.fn(), start: vi.fn(), stop: vi.fn() };
        sources.push(source);
        return source;
      },
    };
    vi.stubGlobal("AudioContext", class { constructor() { return ctx; } });
    const player = createStreamingAudioPlayer();
    await player.warmUp?.();
    ctx.currentTime += 0.4;
    const oneSample = btoa(String.fromCharCode(0, 64));
    await player.enqueuePcm16(oneSample, 16_000);
    expect(channels.map(channel => channel.length)).toEqual([1, 641]);
    expect(channels[1]!.slice(0, -1).every(sample => sample === 0)).toBe(true);
    expect(channels[1]!.at(-1)).toBe(0.5);
    ctx.currentTime += 0.1;
    sources[1]!.onended?.();
    await player.enqueuePcm16(oneSample, 16_000);
    expect(channels[2]!.length).toBe(1);
    sources[2]!.onended?.();
    sources[0]!.onended?.();
    ctx.currentTime += 2;
    await player.enqueuePcm16(oneSample, 16_000);
    expect(channels[3]!.length).toBe(1_281);
    player.dispose();
  });

  it("follows the audio clock past the silent lead-in, not elapsed wall time, and stops on interruption", async () => {
    vi.useFakeTimers();
    const ctx = {
      state: "running", currentTime: 4, destination: {}, close: vi.fn(() => Promise.resolve()),
      suspend: vi.fn(() => { ctx.state = "suspended"; return Promise.resolve(); }),
      resume: vi.fn(() => { ctx.state = "running"; return Promise.resolve(); }),
      createBuffer: (_channels: number, n: number) => ({ duration: n / 16_000, getChannelData: () => new Float32Array(n) }),
      createBufferSource: () => ({ onended: null, connect: vi.fn(), disconnect: vi.fn(), start: vi.fn(), stop: vi.fn() }),
    };
    vi.stubGlobal("AudioContext", class { constructor() { return ctx; } });
    const player = createStreamingAudioPlayer();
    const show = vi.fn<(fraction: number) => void>(), queued = vi.fn();
    try {
      const pcm = btoa("\0".repeat(6_400) + "\0\x40".repeat(9_600) + "\0".repeat(6_400));
      await player.enqueuePcm16(pcm, 16_000, show);
      await player.enqueuePcm16(pcm, 16_000, queued);
      vi.advanceTimersByTime(240);
      expect(show).not.toHaveBeenCalled();
      ctx.currentTime = 4.25;
      vi.advanceTimersByTime(32);
      expect(show).not.toHaveBeenCalled();
      ctx.currentTime = 4.605;
      vi.advanceTimersByTime(32);
      expect(show.mock.lastCall?.[0]).toBeCloseTo(0.5);
      player.setInputPaused?.(true);
      await player.enqueuePcm16(pcm, 16_000);
      vi.advanceTimersByTime(1_000);
      expect(ctx.suspend).toHaveBeenCalledOnce();
      expect(ctx.resume).not.toHaveBeenCalled();
      expect(show.mock.lastCall?.[0]).toBeCloseTo(0.5);
      player.setInputPaused?.(false);
      expect(ctx.resume).toHaveBeenCalledOnce();
      ctx.currentTime += 0.1;
      vi.advanceTimersByTime(32);
      expect(show.mock.lastCall?.[0]).toBeGreaterThan(0.5);
      expect(queued).not.toHaveBeenCalled();
      player.stopAll();
      ctx.currentTime += 4;
      vi.advanceTimersByTime(250);
      expect(queued).not.toHaveBeenCalled();
    } finally { player.dispose(); vi.useRealTimers(); }
  });

  it("prepends 80ms silence lead-in only for the first chunk after idle", async () => {
    const bufferLengths: number[] = [];

    class BufferCheckAudioContext {
      public state: AudioContextState = "running";
      public currentTime = 0;
      public destination = {} as AudioDestinationNode;
      public close = vi.fn(() => Promise.resolve());
      public createBuffer(_channels: number, length: number): AudioBuffer {
        bufferLengths.push(length);
        const channel = new Float32Array(length);
        return {
          duration: length / 16_000,
          getChannelData: () => channel,
        } as unknown as AudioBuffer;
      }
      public createBufferSource(): AudioBufferSourceNode {
        return {
          buffer: null,
          connect: vi.fn(),
          disconnect: vi.fn(),
          onended: null,
          start: vi.fn(),
          stop: vi.fn(),
        } as unknown as AudioBufferSourceNode;
      }
    }

    vi.stubGlobal("AudioContext", BufferCheckAudioContext);

    const player = createStreamingAudioPlayer();
    // "AAAA" (3 bytes) decodes to 1 PCM16 sample; 80ms @ 16kHz = 1280 leading samples.
    await player.enqueuePcm16("AAAA", 16_000);
    await player.enqueuePcm16("AAAA", 16_000);

    expect(bufferLengths).toEqual([1_281, 1]);
    player.dispose();
  });
});
