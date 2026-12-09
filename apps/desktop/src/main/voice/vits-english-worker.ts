import { Worker, parentPort } from "node:worker_threads";
import { VCTK_PAIR_IDS } from "./vits-voice-pairs.js";
import type { EnglishVitsFiles } from "./voice-worker-protocol.js";
import type { GeneratedSpeech, TtsRequest, VoiceTtsEngine } from "./voice-tts-engine.js";

type Request = { id: number; text: string; speed: number; sid: number };
type Response = { ready: true } | { id: number; audio: GeneratedSpeech } | { id: number; error: string };

/** Keep the English model's synchronous native load off the microphone / Chinese synthesis event loop. */
export class EnglishVitsWorker implements VoiceTtsEngine {
  get numSpeakers(): number { return this.files.kind === "vctk" ? VCTK_PAIR_IDS.length : 1; }
  get sampleRate(): number { return this.files.kind === "melo" ? 44_100 : 22_050; }
  get kind(): EnglishVitsFiles["kind"] { return this.files.kind; }
  get isMelo(): boolean { return this.files.kind === "melo"; }
  private worker: Worker | undefined;
  private ready: Promise<void> | undefined;
  private nextId = 0;
  private closed = false;
  private readonly pending = new Map<number, { resolve: (audio: GeneratedSpeech) => void; reject: (err: Error) => void }>();

  constructor(private readonly entry: string, private readonly files: EnglishVitsFiles) {}

  warmUp(): Promise<void> {
    if (this.closed) return Promise.reject(Error("VITS 英文朗读已关闭。"));
    if (this.ready) return this.ready;
    const worker = new Worker(this.entry, { workerData: { kind: "aster-vits-english", files: this.files } });
    this.worker = worker;
    this.ready = new Promise((resolve, reject) => {
      const fail = (reason: Error) => {
        if (this.worker !== worker) return;
        this.ready = undefined;
        this.worker = undefined;
        reject(reason);
        for (const request of this.pending.values()) request.reject(reason);
        this.pending.clear();
      };
      worker.on("message", (message: Response) => {
        if ("ready" in message) { resolve(); return; }
        const request = this.pending.get(message.id);
        this.pending.delete(message.id);
        if ("audio" in message) request?.resolve(message.audio);
        else request?.reject(Error(message.error));
      });
      worker.on("error", fail);
      worker.once("exit", code => fail(Error("VITS 英文朗读线程已退出（" + String(code) + "）。")));
    });
    return this.ready;
  }

  async generateAsync(input: TtsRequest): Promise<GeneratedSpeech> {
    await this.warmUp();
    const worker = this.worker;
    if (!worker || this.closed) throw Error("VITS 英文朗读已关闭。");
    const id = ++this.nextId;
    return new Promise((resolve, reject) => {
      this.pending.set(id, { resolve, reject });
      const sid = this.files.kind === "vctk" ? (VCTK_PAIR_IDS[input.sid] ?? VCTK_PAIR_IDS[0]) : 0;
      worker.postMessage({ id, text: input.text, speed: input.speed, sid } satisfies Request);
    });
  }

  async dispose(): Promise<void> {
    this.closed = true;
    await this.worker?.terminate();
  }
}

export function runEnglishVitsWorker(engine: VoiceTtsEngine): void {
  const port = parentPort!;
  let pending = Promise.resolve();
  port.on("message", (message: Request) => {
    pending = pending.then(async () => {
      try {
        const audio = await engine.generateAsync({ text: message.text, sid: message.sid, speed: message.speed, enableExternalBuffer: false });
        port.postMessage({ id: message.id, audio } satisfies Response, [audio.samples.buffer as ArrayBuffer]);
      } catch (error) {
        port.postMessage({ id: message.id, error: error instanceof Error ? error.message : String(error) } satisfies Response);
      }
    });
  });
  port.postMessage({ ready: true } satisfies Response);
}
