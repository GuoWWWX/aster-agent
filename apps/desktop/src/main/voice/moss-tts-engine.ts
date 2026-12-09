import { spawn, type ChildProcessWithoutNullStreams } from "node:child_process";
import path from "node:path";
import { createInterface } from "node:readline";
import { MOSS_VOICES } from "./moss-voice-model.js";
import { mossPythonBridge } from "./moss-python-bridge.js";
import type { GeneratedSpeech, TtsRequest, VoiceTtsEngine } from "./voice-tts-engine.js";

type Pending = {
  audio: (samples: Float32Array) => void;
  done: () => void;
  fail: (error: Error) => void;
};

export class MossTtsEngine implements VoiceTtsEngine {
  public readonly numSpeakers = MOSS_VOICES.length;
  public sampleRate = 48_000;
  private nativeRate = 48_000;
  private child: ChildProcessWithoutNullStreams | null = null;
  private ready: Promise<void> | null = null;
  private pending: Pending | null = null;
  private rejectStartup: ((error: Error) => void) | null = null;
  private generation = 0;

  public constructor(private readonly config: { rootDir: string; python: string }) {}

  public warmUp(): Promise<void> {
    if (this.ready) return this.ready;
    const child = spawn(this.config.python, ["-I", "-X", "utf8", "-u", "-c", mossPythonBridge, this.config.rootDir], {
      cwd: path.dirname(this.config.python), stdio: ["pipe", "pipe", "pipe"], windowsHide: true,
    });
    this.child = child;
    let stderr = "";
    child.stderr.setEncoding("utf8").on("data", (part: string) => { stderr = (stderr + part).slice(-1600); });
    const lines = createInterface({ input: child.stdout });
    this.ready = new Promise<void>((resolve, reject) => {
      this.rejectStartup = reject;
      lines.on("line", (line) => {
        if (this.child !== child) return;
        try {
          const msg = JSON.parse(line) as { type: string; id?: number; rate?: number; pcm?: string };
          if (msg.type === "ready" && msg.rate && Number.isInteger(msg.rate) && msg.rate >= 8000 && msg.rate <= 64000) {
            this.nativeRate = msg.rate;
            this.rejectStartup = null;
            resolve();
          } else if (msg.id !== this.generation) {
            return;
          } else if (msg.type === "audio" && this.pending && typeof msg.pcm === "string") {
            const bytes = Buffer.from(msg.pcm, "base64");
            const samples = new Float32Array(bytes.length / 2);
            for (let i = 0; i < samples.length; i++) samples[i] = bytes.readInt16LE(i * 2) / 32768;
            this.pending.audio(samples);
          } else if (msg.type === "done") {
            this.pending?.done();
          }
        } catch (error) {
          this.stop(error instanceof Error ? error : new Error(String(error)));
        }
      });
    });
    const fail = (error: Error) => { if (this.child === child) this.stop(error); };
    child.stdin.on("error", fail);
    child.once("error", fail);
    child.once("close", code => fail(new Error("StreamVox 已退出（" + code + "）：" + stderr.trim().split(/\r?\n/u).at(-1))));
    const timer = setTimeout(() => fail(new Error("StreamVox 加载超时。")), 120_000);
    void this.ready.then(() => clearTimeout(timer), () => clearTimeout(timer));
    return this.ready;
  }

  public async generateAsync(request: TtsRequest): Promise<GeneratedSpeech> {
    if (this.pending) throw new Error("StreamVox 正在合成上一句。");
    const generation = ++this.generation;
    await this.warmUp();
    if (generation !== this.generation || !this.child) throw new Error("语音合成已取消。");
    this.sampleRate = Math.round(this.nativeRate * request.speed);
    const chunks: Float32Array[] = [];
    let length = 0;
    const timer = setTimeout(() => this.stop(new Error("StreamVox 合成超时。")), 120_000);
    try {
      await new Promise<void>((done, fail) => {
        this.pending = {
          done, fail,
          audio: (samples) => {
            length += samples.length;
            if (!request.onProgress) chunks.push(samples);
            else if (request.onProgress({ samples, progress: 0 }) === false) this.cancel();
          },
        };
        const role = MOSS_VOICES[request.sid]?.[0] ?? MOSS_VOICES[0][0];
        this.child!.stdin.write(JSON.stringify({ id: generation, text: request.text, voice: role }) + "\n");
      });
      if (!length) throw new Error("StreamVox 没有生成音频。");
      const samples = new Float32Array(request.onProgress ? 0 : length);
      let offset = 0;
      for (const chunk of chunks) { samples.set(chunk, offset); offset += chunk.length; }
      return { samples, sampleRate: this.sampleRate };
    } finally {
      clearTimeout(timer);
      if (generation === this.generation) this.pending = null;
    }
  }

  private stop(error: Error): void {
    this.generation++;
    const child = this.child;
    this.child = null;
    this.ready = null;
    this.rejectStartup?.(error);
    this.rejectStartup = null;
    this.pending?.fail(error);
    this.pending = null;
    child?.stdin.end();
    child?.kill();
  }

  public cancel(): void {
    const interrupted = this.generation++;
    if (!this.pending) return;
    this.pending.fail(new Error("语音合成已取消。"));
    this.pending = null;
    this.child?.stdin.write(JSON.stringify({ cancel: interrupted }) + "\n");
  }

  public dispose(): Promise<void> {
    const child = this.child;
    if (!child) return Promise.resolve();
    return new Promise<void>((resolve) => {
      const timer = setTimeout(resolve, 1000);
      child.once("close", () => { clearTimeout(timer); resolve(); });
      this.stop(new Error("语音引擎已关闭。"));
    });
  }
}
