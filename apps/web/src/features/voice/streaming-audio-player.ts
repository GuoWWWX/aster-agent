export type StreamingAudioPlayerHandle = {
  warmUp?(): Promise<void>;
  setInputPaused?(paused: boolean): void;
  enqueuePcm16(pcm16Base64: string, sampleRate: number, onProgress?: (played: number) => void): Promise<void>;
  stopAll(): void;
  isPlaying(): boolean;
  dispose(): void;
};

export function decodePcm16Base64ToFloat32(pcm16Base64: string): Float32Array {
  const binary = atob(pcm16Base64);
  const sampleCount = Math.floor(binary.length / 2);
  const floatSamples = new Float32Array(sampleCount);
  for (let i = 0; i < sampleCount; i += 1) {
    const low = binary.charCodeAt(i * 2);
    const high = binary.charCodeAt(i * 2 + 1);
    let value = (high << 8) | low;
    if (value >= 0x8000) value -= 0x10000;
    floatSamples[i] = value / 32_768;
  }
  return floatSamples;
}

// Native synthesis can include silence of its own around each batch, in addition to our device primer.
function voicedSampleRange(samples: Float32Array): [number, number] {
  let peak = 0;
  for (const sample of samples) peak = Math.max(peak, Math.abs(sample));
  const floor = Math.max(1 / 32_768, peak * 0.01);
  let start = 0, end = samples.length;
  while (start < end && Math.abs(samples[start]!) < floor) start++;
  while (end > start && Math.abs(samples[end - 1]!) < floor) end--;
  return [start, end];
}

const IDLE_LEAD_IN_SECONDS = 0.08;
const PRIMED_LEAD_IN_SECONDS = 0.04;
const SHORT_REFILL_SECONDS = 0.25;
const PRIMER_SECONDS = 1;

const createFloatBuffer = (size: number) => new Float32Array(size);
const createUint8Buffer = (size: number) => new Uint8Array(size);

export function createStreamingAudioPlayer(options: {
  onPlaybackChange?: (playing: boolean) => void;
  onOutputLevel?: (rms: number) => void;
} = {}): StreamingAudioPlayerHandle {
  let audioContext: AudioContext | null = null;
  let analyser: AnalyserNode | null = null;
  let rafId: number | null = null;
  let timeDomainBuffer: ReturnType<typeof createFloatBuffer> | null = null;
  let byteBuffer: ReturnType<typeof createUint8Buffer> | null = null;
  const activeSources = new Set<AudioBufferSourceNode>();
  const captions = new Map<AudioBufferSourceNode, { start: number; duration: number; update: (played: number) => void }>();
  let captionTimer: ReturnType<typeof setInterval> | undefined;
  const stopCaptionTimer = (): void => {
    clearInterval(captionTimer);
    captionTimer = undefined;
  };
  let nextStartTime = 0;
  let playing = false;
  let inputPaused = false;
  let stopGeneration = 0;
  let primer: AudioBufferSourceNode | null = null;
  let primedAt = 0;

  const stopMetering = (): void => {
    if (rafId !== null && typeof cancelAnimationFrame === "function") {
      cancelAnimationFrame(rafId);
    }
    rafId = null;
    options.onOutputLevel?.(0);
  };

  const sampleOutputLevel = (): void => {
    if (!playing || analyser === null || options.onOutputLevel === undefined) {
      rafId = null;
      return;
    }
    const fftSize = analyser.fftSize || 256;
    let energy = 0;
    if (typeof analyser.getFloatTimeDomainData === "function") {
      if (timeDomainBuffer === null || timeDomainBuffer.length !== fftSize) {
        timeDomainBuffer = createFloatBuffer(fftSize);
      }
      analyser.getFloatTimeDomainData(timeDomainBuffer);
      for (let i = 0; i < timeDomainBuffer.length; i += 1) {
        const s = timeDomainBuffer[i] ?? 0;
        energy += s * s;
      }
      options.onOutputLevel(Math.sqrt(energy / timeDomainBuffer.length));
    } else if (typeof analyser.getByteTimeDomainData === "function") {
      if (byteBuffer === null || byteBuffer.length !== fftSize) {
        byteBuffer = createUint8Buffer(fftSize);
      }
      analyser.getByteTimeDomainData(byteBuffer);
      for (let i = 0; i < byteBuffer.length; i += 1) {
        const normalized = ((byteBuffer[i] ?? 128) - 128) / 128;
        energy += normalized * normalized;
      }
      options.onOutputLevel(Math.sqrt(energy / byteBuffer.length));
    }
    if (typeof requestAnimationFrame === "function") {
      rafId = requestAnimationFrame(sampleOutputLevel);
    }
  };

  const startMetering = (): void => {
    if (
      options.onOutputLevel === undefined ||
      analyser === null ||
      rafId !== null ||
      typeof requestAnimationFrame !== "function"
    ) {
      return;
    }
    rafId = requestAnimationFrame(sampleOutputLevel);
  };

  const setPlaying = (next: boolean): void => {
    if (playing === next) return;
    playing = next;
    options.onPlaybackChange?.(next);
    if (next) {
      startMetering();
    } else {
      stopMetering();
    }
  };

  const ensureContext = async (): Promise<AudioContext> => {
    if (audioContext === null) {
      audioContext = new AudioContext();
      if (inputPaused && audioContext.state === "running") await audioContext.suspend();
    }
    if (!inputPaused && audioContext.state === "suspended") {
      await audioContext.resume();
    }
    return audioContext;
  };

  const ensureOutputNode = (ctx: AudioContext): AudioNode => {
    if (options.onOutputLevel !== undefined && typeof ctx.createAnalyser === "function") {
      if (analyser === null) {
        analyser = ctx.createAnalyser();
        analyser.fftSize = 256;
        analyser.smoothingTimeConstant = 0.65;
        analyser.connect(ctx.destination);
      }
      return analyser;
    }
    return ctx.destination;
  };

  return {
    setInputPaused(paused) {
      if (inputPaused === paused) return;
      inputPaused = paused;
      if (audioContext) {
        const transition = paused ? audioContext.suspend() : audioContext.resume();
        void transition.catch(() => undefined);
      }
    },

    async warmUp() {
      const generation = stopGeneration;
      const ctx = await ensureContext();
      if (generation !== stopGeneration || playing || primer !== null) return;
      // Wake the output during synthesis. An unprimed device still gets the full lead-in.
      const source = ctx.createBufferSource();
      source.buffer = ctx.createBuffer(1, 1, ctx.sampleRate);
      source.loop = true;
      source.connect(ctx.destination);
      source.onended = () => {
        source.disconnect();
        if (primer === source) primer = null;
      };
      primedAt = ctx.currentTime;
      primer = source;
      source.start();
      source.stop(primedAt + PRIMER_SECONDS);
    },

    dispose() {
      this.stopAll();
      if (analyser !== null) {
        try {
          analyser.disconnect();
        } catch {
          // Ignore already disconnected analyser nodes.
        }
        analyser = null;
      }
      if (audioContext !== null) {
        void audioContext.close().catch(() => undefined);
        audioContext = null;
      }
    },

    async enqueuePcm16(pcm16Base64, sampleRate, onProgress) {
      const samples = decodePcm16Base64ToFloat32(pcm16Base64);
      if (samples.length === 0) return;

      const generation = stopGeneration;
      const ctx = await ensureContext();
      if (generation !== stopGeneration) return;
      const wasIdle = activeSources.size === 0;
      // A silent primer can run before the device is audible. Keep some real lead-in on a fresh start.
      const needsLeadIn = nextStartTime === 0 || ctx.currentTime - nextStartTime >= SHORT_REFILL_SECONDS;
      const primerIsActive = primer !== null && ctx.currentTime < primedAt + PRIMER_SECONDS;
      const primedFor = primerIsActive ? Math.max(0, ctx.currentTime - primedAt) : 0;
      const leadInSamples = needsLeadIn
        ? Math.round(sampleRate * Math.max(PRIMED_LEAD_IN_SECONDS, IDLE_LEAD_IN_SECONDS - primedFor))
        : 0;
      const audioBuffer = ctx.createBuffer(1, leadInSamples + samples.length, sampleRate);
      if (wasIdle) {
        const fadeSamples = Math.min(samples.length, Math.round(sampleRate * 0.004));
        for (let i = 0; i < fadeSamples; i += 1) {
          samples[i] = (samples[i] ?? 0) * ((i + 1) / fadeSamples);
        }
      }
      audioBuffer.getChannelData(0).set(samples, leadInSamples);

      const outputNode = ensureOutputNode(ctx);
      const source = ctx.createBufferSource();
      source.buffer = audioBuffer;
      source.connect(outputNode);

      const now = ctx.currentTime;
      const startAt = needsLeadIn ? now + 0.025 : Math.max(now + 0.015, nextStartTime);
      nextStartTime = startAt + audioBuffer.duration;
      activeSources.add(source);
      setPlaying(true);

      if (onProgress) {
        const [firstSample, endSample] = voicedSampleRange(samples);
        captions.set(source, {
          start: startAt + (leadInSamples + firstSample) / sampleRate,
          duration: Math.max(1, endSample - firstSample) / sampleRate,
          update: onProgress,
        });
        captionTimer ??= setInterval(() => {
          const now = ctx.currentTime;
          for (const caption of captions.values()) {
            if (now < caption.start) break;
            caption.update(Math.min(1, (now - caption.start) / caption.duration));
          }
        }, 32);
      }
      source.onended = () => {
        captions.get(source)?.update(1);
        captions.delete(source);
        if (!captions.size) stopCaptionTimer();
        activeSources.delete(source);
        source.disconnect();
        if (activeSources.size === 0) setPlaying(false);
      };

      source.start(startAt);
    },

    isPlaying: () => playing,

    stopAll() {
      stopGeneration += 1;
      captions.clear();
      stopCaptionTimer();
      if (primer !== null) {
        primer.onended = null;
        primer.stop();
        primer.disconnect();
        primer = null;
      }
      nextStartTime = 0;
      for (const source of [...activeSources]) {
        source.onended = null;
        try {
          source.stop();
        } catch {
          // Ignore sources that already finished.
        }
        try {
          source.disconnect();
        } catch {
          // Ignore already disconnected nodes.
        }
      }
      activeSources.clear();
      setPlaying(false);
      stopMetering();
    },
  };
}
