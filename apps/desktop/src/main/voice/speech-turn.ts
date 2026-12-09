import { reconcileSpeechBoundary } from "./speech-boundary.js";

type Review = (samples: Float32Array, availableMs: () => number) => Promise<string | null>;
type Transcript = { type: "stt.partial" | "stt.final"; text: string };

function joinSpeech(left: string, right: string): string {
  const separator = /[\p{Script=Latin}\d.!?]$/u.test(left) && /^[\p{Script=Latin}\d]/u.test(right) ? " " : "";
  return left + separator + right;
}

/** ASR endpoints finish segments. Only silence after the last segment finishes a chat turn. */
export class SpeechTurn {
  private confirmed = "";
  private lastSegment: { text: string; prefix: string; samples: Float32Array } | null = null;
  private revision = 0;
  private deadline = 0;
  private decoding = 0;
  private speaking = false;
  private quiet = false;
  private timer: ReturnType<typeof setTimeout> | undefined;

  constructor(private readonly waitMs: number, private readonly emit: (event: Transcript) => void) {}

  start(): void {
    this.revision++;
    clearTimeout(this.timer);
    this.timer = undefined;
    this.speaking = true;
    this.quiet = false;
  }

  end(): void {
    clearTimeout(this.timer);
    this.speaking = false;
    this.quiet = false;
    this.deadline = Date.now() + this.waitMs;
    this.timer = setTimeout(() => this.flush(), this.waitMs);
  }

  ensureEndpoint(): void {
    if (!this.speaking && !this.quiet && this.timer === undefined) this.end();
  }

  beginDecode(): void { this.decoding += 1; }
  endDecode(): void {
    this.decoding -= 1;
    this.submitIfReady();
  }

  preview(text: string): void {
    this.emit({ text: joinSpeech(this.confirmed, text), type: "stt.partial" });
  }

  appendSegment(text: string, samples?: Float32Array, review?: Review): void {
    const previous = this.lastSegment;
    const revision = ++this.revision;
    this.lastSegment = null;
    if (!text) return;
    const prefix = this.confirmed;
    this.confirmed = joinSpeech(prefix, text);
    if (this.submitIfReady()) return;
    this.preview("");
    // Bound the extra pass and release microphone samples as soon as the turn is sent.
    const limit = 10 * 16_000;
    if (!samples || !review || samples.length >= limit || this.quiet) return;
    this.lastSegment = { prefix, samples, text };
    if (!previous || previous.samples.length + samples.length > limit || this.speaking) return;
    const availableMs = () => this.revision === revision && !this.speaking && !this.quiet ? this.deadline - Date.now() : 0;
    if (availableMs() < 250) return;
    const pair = new Float32Array(previous.samples.length + samples.length);
    pair.set(previous.samples);
    pair.set(samples, previous.samples.length);
    void review(pair, availableMs).then(result => {
      if (!result || availableMs() <= 0) return;
      const amended = reconcileSpeechBoundary(previous.text, text, result);
      if (!amended) return;
      const next = joinSpeech(previous.prefix, amended);
      if (next === this.confirmed) return;
      this.confirmed = next;
      this.lastSegment = null;
      this.preview("");
    }).catch(() => { /* The original transcription is already available. */ });
  }

  flush(): void {
    this.revision++;
    this.lastSegment = null;
    clearTimeout(this.timer);
    this.timer = undefined;
    this.speaking = false;
    this.quiet = true;
    this.submitIfReady();
  }

  reset(): void {
    this.revision++;
    this.lastSegment = null;
    clearTimeout(this.timer);
    this.timer = undefined;
    this.confirmed = "";
    this.decoding = 0;
    this.speaking = false;
    this.quiet = false;
  }

  private submitIfReady(): boolean {
    if (this.speaking || !this.quiet || this.decoding !== 0 || !this.confirmed) return false;
    const text = this.confirmed;
    this.confirmed = "";
    this.emit({ text, type: "stt.final" });
    return true;
  }
}
