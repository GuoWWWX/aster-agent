const SAMPLE_RATE = 16_000;
const FRAME_SAMPLES = 512;
const FRAME_BYTES = FRAME_SAMPLES * 2;
const FRAME_DURATION_MS = (FRAME_SAMPLES / SAMPLE_RATE) * 1_000;
const PRE_ROLL_FRAMES = 10;
const ONSET_MIN_FRAMES = 4;
const MAX_SEGMENT_SAMPLES = 20 * SAMPLE_RATE;

export type PcmVadSegmenterOptions = {
  minSilenceDurationMs: number;
  vadThreshold: number;
  onSegment: (pcm16: Buffer) => void;
  onSpeechEnd: () => void;
  onSpeechStart: () => void;
};

function frameRms(frame: Buffer): number {
  let sumSquares = 0;
  for (let offset = 0; offset < FRAME_BYTES; offset += 2) {
    const sample = frame.readInt16LE(offset) / 32_768;
    sumSquares += sample * sample;
  }
  return Math.sqrt(sumSquares / FRAME_SAMPLES);
}

export function vadThresholdToRms(vadThreshold: number): number {
  const clamped = Math.max(0.2, Math.min(0.9, vadThreshold));
  return 0.006 + (clamped - 0.2) * 0.032;
}

/** Lightweight RMS-based 16 kHz PCM16 speech segmenter used when Silero VAD is absent. */
export class PcmVadSegmenter {
  private pending: Buffer = Buffer.alloc(0);
  private preRoll: Buffer[] = [];
  private onsetFrames: Buffer[] = [];
  private speechFrames: Buffer[] = [];
  private speechSamples = 0;
  private silenceMs = 0;
  private speaking = false;
  private minSilenceDurationMs: number;
  private rmsThreshold: number;

  public constructor(private readonly options: PcmVadSegmenterOptions) {
    this.minSilenceDurationMs = Math.max(180, options.minSilenceDurationMs);
    this.rmsThreshold = vadThresholdToRms(options.vadThreshold);
  }

  public updateConfig(config: { minSilenceDurationMs: number; vadThreshold: number }): void {
    this.minSilenceDurationMs = Math.max(180, config.minSilenceDurationMs);
    this.rmsThreshold = vadThresholdToRms(config.vadThreshold);
  }

  public pushPcm16(chunk: Buffer): void {
    if (chunk.length === 0) return;
    this.pending = this.pending.length === 0 ? chunk : Buffer.concat([this.pending, chunk]);
    while (this.pending.length >= FRAME_BYTES) {
      const frame = Buffer.from(this.pending.subarray(0, FRAME_BYTES));
      this.pending = this.pending.subarray(FRAME_BYTES);
      this.processFrame(frame);
    }
  }

  public flush(): void {
    const aligned = this.pending.length - (this.pending.length % 2);
    if (aligned > 0 && this.speaking) {
      this.speechFrames.push(Buffer.from(this.pending.subarray(0, aligned)));
      this.speechSamples += aligned / 2;
    }
    this.pending = Buffer.alloc(0);
    if (this.speaking) {
      this.finishSegment();
      return;
    }
    this.onsetFrames = [];
    this.preRoll = [];
  }

  public reset(): void {
    this.pending = Buffer.alloc(0);
    this.preRoll = [];
    this.onsetFrames = [];
    this.speechFrames = [];
    this.speechSamples = 0;
    this.silenceMs = 0;
    this.speaking = false;
  }

  private processFrame(frame: Buffer): void {
    const isActive = frameRms(frame) >= this.rmsThreshold;
    if (!this.speaking) {
      if (isActive) {
        this.onsetFrames.push(frame);
        if (this.onsetFrames.length >= ONSET_MIN_FRAMES) {
          this.speaking = true;
          this.silenceMs = 0;
          this.speechFrames = [...this.preRoll, ...this.onsetFrames];
          this.speechSamples = this.speechFrames.reduce((sum, part) => sum + part.length / 2, 0);
          this.preRoll = [];
          this.onsetFrames = [];
          this.options.onSpeechStart();
        }
        return;
      }
      if (this.onsetFrames.length > 0) {
        for (const candidate of this.onsetFrames) this.pushPreRoll(candidate);
        this.onsetFrames = [];
      }
      this.pushPreRoll(frame);
      return;
    }

    this.speechFrames.push(frame);
    this.speechSamples += FRAME_SAMPLES;
    if (isActive) {
      this.silenceMs = 0;
    } else {
      this.silenceMs += FRAME_DURATION_MS;
    }
    if (this.silenceMs >= this.minSilenceDurationMs || this.speechSamples >= MAX_SEGMENT_SAMPLES) {
      this.finishSegment();
    }
  }

  private pushPreRoll(frame: Buffer): void {
    this.preRoll.push(frame);
    if (this.preRoll.length > PRE_ROLL_FRAMES) {
      this.preRoll.shift();
    }
  }

  private finishSegment(): void {
    const segment = Buffer.concat(this.speechFrames);
    this.speechFrames = [];
    this.speechSamples = 0;
    this.silenceMs = 0;
    this.speaking = false;
    this.options.onSpeechEnd();
    if (segment.length > 0) {
      this.options.onSegment(segment);
    }
  }
}
