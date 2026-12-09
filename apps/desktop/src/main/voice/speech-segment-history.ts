/** Keeps microphone samples preceding Silero's segment boundaries, including across long utterances. */
export class SpeechSegmentHistory {
  private readonly buffer: Float32Array;
  private written = 0;
  private previousEnd = 0;

  public constructor(capacity: number) {
    this.buffer = new Float32Array(capacity);
  }

  public get endSample(): number {
    return this.written;
  }

  public reset(): void {
    this.written = 0;
    this.previousEnd = 0;
  }

  public append(samples: Float32Array): void {
    const end = this.written + samples.length;
    const retained = samples.subarray(Math.max(0, samples.length - this.buffer.length));
    const index = (end - retained.length) % this.buffer.length;
    const first = Math.min(retained.length, this.buffer.length - index);
    this.buffer.set(retained.subarray(0, first), index);
    this.buffer.set(retained.subarray(first), 0);
    this.written = end;
  }

  public read(start: number, end: number): Float32Array | null {
    if (start < Math.max(0, this.written - this.buffer.length) || end > this.written || start >= end) return null;
    const length = end - start;
    const index = start % this.buffer.length;
    const first = Math.min(length, this.buffer.length - index);
    const result = new Float32Array(length);
    result.set(this.buffer.subarray(index, index + first));
    result.set(this.buffer.subarray(0, length - first), first);
    return result;
  }

  public contextStart(start: number, preRoll: number): number {
    return Math.max(0, this.previousEnd, start - preRoll);
  }

  public confirm(end: number): void {
    this.previousEnd = end;
  }
}
