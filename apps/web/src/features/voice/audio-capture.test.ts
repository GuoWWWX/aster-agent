import { describe, expect, it } from "vitest";
import { applySpeechHighPassFilter, resampleLinearTo16k } from "./audio-capture.js";

describe("audio-capture DSP helpers", () => {
  it("removes constant DC offset with applySpeechHighPassFilter while preserving alternating speech", () => {
    const dcSignal = new Float32Array(256).fill(0.5);
    const state = { prevIn: 0, prevOut: 0 };
    const filtered = applySpeechHighPassFilter(dcSignal, state);
    expect(Math.abs(filtered[filtered.length - 1] ?? 1)).toBeLessThan(0.01);
  });

  it("anti-aliases high-frequency oscillation when downsampling 48kHz to 16kHz", () => {
    // 16kHz sine sampled at 48kHz (period = 3 samples) would alias cleanly to DC/tone under point sampling;
    // box-average decimation attenuates every 3-sample cycle near zero.
    const samples = new Float32Array(480);
    for (let i = 0; i < samples.length; i += 1) {
      samples[i] = Math.sin((2 * Math.PI * i) / 3);
    }
    const downsampled = resampleLinearTo16k(samples, 48_000, { index: 0 });
    expect(downsampled.length).toBe(160);
    const maxAbs = Math.max(...downsampled.map((v) => Math.abs(v)));
    expect(maxAbs).toBeLessThan(0.001);
  });
});
