export type VoiceAudioCaptureHandle = {
  stop(): Promise<void>;
};

export type VoiceAudioCaptureOptions = {
  bargeInEnabled: () => boolean;
  isMuted?: () => boolean;
  isPlaying: () => boolean;
  onAudioChunk: (pcm16Base64: string) => void;
  onLevel?: (rms: number) => void;
  onLocalBargeIn?: () => void;
  vadThreshold: () => number;
};

const TARGET_SAMPLE_RATE = 16_000;
const CHUNK_SAMPLES = 512;

const WORKLET_CODE = `
class AsterPcmCaptureProcessor extends AudioWorkletProcessor {
  process(inputs) {
    const channel = inputs[0]?.[0];
    if (channel && channel.length > 0) {
      this.port.postMessage(new Float32Array(channel));
    }
    return true;
  }
}
registerProcessor("aster-pcm-capture", AsterPcmCaptureProcessor);
`;

export function encodeFloat32ToPcm16Base64(samples: Float32Array): string {
  const bytes = new Uint8Array(samples.length * 2);
  for (let i = 0; i < samples.length; i += 1) {
    const clamped = Math.max(-1, Math.min(1, samples[i] ?? 0));
    const int16 = clamped < 0 ? Math.round(clamped * 32_768) : Math.round(clamped * 32_767);
    const unsigned = int16 & 0xffff;
    bytes[i * 2] = unsigned & 0xff;
    bytes[i * 2 + 1] = (unsigned >> 8) & 0xff;
  }
  let binary = "";
  for (let i = 0; i < bytes.length; i += 1) {
    binary += String.fromCharCode(bytes[i]!);
  }
  return btoa(binary);
}

/** Single-pole DC-blocking / ~80Hz high-pass filter at 16kHz to reduce hum and DC offset. */
export function applySpeechHighPassFilter(
  samples: Float32Array,
  state: { prevIn: number; prevOut: number },
): Float32Array {
  const alpha = 0.968;
  const filtered = new Float32Array(samples.length);
  let prevIn = state.prevIn;
  let prevOut = state.prevOut;
  for (let i = 0; i < samples.length; i += 1) {
    const x = samples[i] ?? 0;
    const y = x - prevIn + alpha * prevOut;
    filtered[i] = y;
    prevIn = x;
    prevOut = y;
  }
  state.prevIn = prevIn;
  state.prevOut = prevOut;
  return filtered;
}

export function resampleLinearTo16k(
  input: Float32Array,
  sourceRate: number,
  phase: { index: number },
): Float32Array {
  if (sourceRate === TARGET_SAMPLE_RATE) return input;
  if (input.length === 0) return new Float32Array(0);
  const ratio = sourceRate / TARGET_SAMPLE_RATE;
  const maxOut = Math.max(0, Math.ceil((input.length - phase.index) / ratio));
  const out = new Float32Array(maxOut);
  let pos = phase.index;
  let written = 0;

  if (ratio > 1.25) {
    // Weighted box-average decimation avoids aliasing high-frequency noise into speech bands.
    while (pos < input.length && written < maxOut) {
      const start = pos;
      const end = Math.min(input.length, pos + ratio);
      const startFloor = Math.floor(start);
      const endCeil = Math.min(input.length, Math.ceil(end));
      let acc = 0;
      let weightSum = 0;
      for (let i = startFloor; i < endCeil; i += 1) {
        const wStart = Math.max(start, i);
        const wEnd = Math.min(end, i + 1);
        const w = wEnd - wStart;
        if (w > 0) {
          acc += (input[i] ?? 0) * w;
          weightSum += w;
        }
      }
      out[written++] = weightSum > 0 ? acc / weightSum : (input[startFloor] ?? 0);
      pos += ratio;
    }
  } else {
    while (pos < input.length && written < maxOut) {
      const i0 = Math.floor(pos);
      const i1 = Math.min(input.length - 1, i0 + 1);
      const frac = pos - i0;
      out[written++] = (input[i0] ?? 0) * (1 - frac) + (input[i1] ?? 0) * frac;
      pos += ratio;
    }
  }

  phase.index = Math.max(0, pos - input.length);
  return written === out.length ? out : out.subarray(0, written);
}

export async function startVoiceAudioCapture(
  options: VoiceAudioCaptureOptions,
): Promise<VoiceAudioCaptureHandle> {
  if (!navigator.mediaDevices?.getUserMedia) {
    throw new Error("当前环境不支持麦克风录音接口。");
  }

  const stream = await navigator.mediaDevices.getUserMedia({
    audio: {
      autoGainControl: true,
      channelCount: 1,
      echoCancellation: true,
      noiseSuppression: true,
    },
    video: false,
  });

  let audioContext: AudioContext;
  try {
    audioContext = new AudioContext({ sampleRate: TARGET_SAMPLE_RATE });
  } catch {
    audioContext = new AudioContext();
  }
  if (audioContext.state === "suspended") {
    await audioContext.resume();
  }

  const source = audioContext.createMediaStreamSource(stream);
  const muteGain = audioContext.createGain();
  muteGain.gain.value = 0;

  let workletNode: AudioWorkletNode | null = null;
  let scriptNode: ScriptProcessorNode | null = null;
  let workletBlobUrl: string | null = null;

  const phase = { index: 0 };
  const highPassState = { prevIn: 0, prevOut: 0 };
  let pending = new Float32Array(0);
  let consecutiveSpeechFrames = 0;
  let lastLocalBargeInAt = 0;
  let lastPlayingAt = 0;
  let bargeInBypassTail = false;
  const PRE_ROLL_MAX_FRAMES = 8;
  let preRollFrames: Float32Array[] = [];

  const processSamples = (rawSamples: Float32Array): void => {
    const resampled = resampleLinearTo16k(rawSamples, audioContext.sampleRate, phase);
    if (resampled.length === 0) return;

    const merged = new Float32Array(pending.length + resampled.length);
    merged.set(pending);
    merged.set(resampled, pending.length);
    pending = merged;

    while (pending.length >= CHUNK_SAMPLES) {
      const rawFrame = pending.subarray(0, CHUNK_SAMPLES);
      pending = pending.slice(CHUNK_SAMPLES);
      const frame = applySpeechHighPassFilter(rawFrame, highPassState);

      if (options.isMuted?.()) {
        consecutiveSpeechFrames = 0;
        preRollFrames = [];
        options.onLevel?.(0);
        continue;
      }

      let energy = 0;
      for (let i = 0; i < frame.length; i += 1) {
        const s = frame[i] ?? 0;
        energy += s * s;
      }
      const rms = Math.sqrt(energy / frame.length);
      const isPlayingNow = options.isPlaying();
      if (isPlayingNow) {
        lastPlayingAt = Date.now();
        bargeInBypassTail = false;
        if (!options.bargeInEnabled()) {
          consecutiveSpeechFrames = 0;
          preRollFrames = [];
          options.onLevel?.(0);
          continue;
        }

        options.onLevel?.(rms);
        preRollFrames.push(new Float32Array(frame));
        if (preRollFrames.length > PRE_ROLL_MAX_FRAMES) {
          preRollFrames.shift();
        }

        const fastThreshold = Math.max(0.035, options.vadThreshold() * 0.09);
        if (rms >= fastThreshold) {
          consecutiveSpeechFrames += 1;
          const now = Date.now();
          if (consecutiveSpeechFrames >= 4 && now - lastLocalBargeInAt >= 400) {
            lastLocalBargeInAt = now;
            consecutiveSpeechFrames = 0;
            bargeInBypassTail = true;
            options.onLocalBargeIn?.();
            for (const buffered of preRollFrames) {
              options.onAudioChunk(encodeFloat32ToPcm16Base64(buffered));
            }
            preRollFrames = [];
          }
        } else {
          consecutiveSpeechFrames = 0;
        }
        // Hold echo-prone playback frames unless loud user speech triggers barge-in.
        continue;
      }

      if (!bargeInBypassTail && lastPlayingAt > 0 && Date.now() - lastPlayingAt < 160) {
        consecutiveSpeechFrames = 0;
        preRollFrames = [];
        options.onLevel?.(0);
        continue;
      }

      consecutiveSpeechFrames = 0;
      preRollFrames = [];
      options.onLevel?.(rms);
      options.onAudioChunk(encodeFloat32ToPcm16Base64(frame));
    }
  };

  try {
    if (audioContext.audioWorklet) {
      workletBlobUrl = URL.createObjectURL(
        new Blob([WORKLET_CODE], { type: "application/javascript" }),
      );
      await audioContext.audioWorklet.addModule(workletBlobUrl);
      workletNode = new AudioWorkletNode(audioContext, "aster-pcm-capture", {
        channelCount: 1,
        numberOfInputs: 1,
        numberOfOutputs: 1,
      });
      workletNode.port.onmessage = (event: MessageEvent<Float32Array>) => {
        if (event.data instanceof Float32Array) processSamples(event.data);
      };
      source.connect(workletNode);
      workletNode.connect(muteGain);
      muteGain.connect(audioContext.destination);
    } else {
      throw new Error("AudioWorklet unavailable");
    }
  } catch {
    if (workletBlobUrl !== null) {
      URL.revokeObjectURL(workletBlobUrl);
      workletBlobUrl = null;
    }
    scriptNode = audioContext.createScriptProcessor(1_024, 1, 1);
    scriptNode.onaudioprocess = (event: AudioProcessingEvent) => {
      processSamples(event.inputBuffer.getChannelData(0));
    };
    source.connect(scriptNode);
    scriptNode.connect(muteGain);
    muteGain.connect(audioContext.destination);
  }

  return {
    async stop() {
      if (workletNode !== null) {
        workletNode.port.onmessage = null;
        workletNode.disconnect();
        workletNode = null;
      }
      if (scriptNode !== null) {
        scriptNode.onaudioprocess = null;
        scriptNode.disconnect();
        scriptNode = null;
      }
      source.disconnect();
      muteGain.disconnect();
      if (workletBlobUrl !== null) {
        URL.revokeObjectURL(workletBlobUrl);
        workletBlobUrl = null;
      }
      for (const track of stream.getTracks()) track.stop();
      await audioContext.close().catch(() => undefined);
    },
  };
}
