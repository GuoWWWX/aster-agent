import type { StreamingAudioPlayerHandle } from "./streaming-audio-player.js";

export const normalizeVoiceText = (text: string): string =>
  text.normalize("NFKC").toLowerCase().replace(/[^\p{L}\p{N}]/gu, "");

// Microphone activity briefly pauses the output clock while recognition decides what was said.
export class VoiceInputOverlap {
  private player: StreamingAudioPlayerHandle | null = null;
  private timer: ReturnType<typeof setTimeout> | undefined;
  private sequence = -1;
  private previous = "";
  private latest = "";
  private lastPlayedAt = 0;
  private echo = "";
  private echoUntil = 0;

  get listening(): boolean { return this.player !== null; }
  get spokenText(): string { return this.latest; }

  played(sequence: number, text: string): void {
    if (sequence !== this.sequence) {
      this.previous = Date.now() - this.lastPlayedAt < 800 ? this.latest : "";
      this.sequence = sequence;
    }
    this.latest = text;
    this.lastPlayedAt = Date.now();
  }

  listen(player: StreamingAudioPlayerHandle, timeoutMs: number): void {
    if (!this.listening) {
      this.echo = Date.now() - this.lastPlayedAt < 800 ? normalizeVoiceText((this.previous + this.latest).slice(-180)) : "";
      this.player = player;
      player.setInputPaused?.(true);
    }
    clearTimeout(this.timer);
    this.timer = setTimeout(() => this.resume(), timeoutMs);
  }

  isEcho(text: string): boolean {
    const words = normalizeVoiceText(text);
    const substantial = /\p{Script=Han}/u.test(words) ? words.length >= 4 : text.trim().split(/\s+/u).length >= 2;
    return substantial && words.length >= 4 && (this.listening || Date.now() < this.echoUntil) && this.echo.endsWith(words);
  }

  resume(): void {
    clearTimeout(this.timer);
    this.timer = undefined;
    if (!this.player) return;
    this.player.setInputPaused?.(false);
    this.player = null;
    this.echoUntil = Date.now() + 2_000;
  }

  reset(): void {
    this.resume();
    this.sequence = -1;
    this.previous = "";
    this.latest = "";
    this.lastPlayedAt = 0;
    this.echo = "";
    this.echoUntil = 0;
  }
}
