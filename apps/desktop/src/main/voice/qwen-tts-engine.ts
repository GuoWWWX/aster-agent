import { execFile, spawn, type ChildProcess } from "node:child_process";
import { createHash, randomUUID } from "node:crypto";
import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { createServer } from "node:net";
import os from "node:os";
import path from "node:path";
import { setTimeout as delay } from "node:timers/promises";
import { promisify } from "node:util";
import { estimatePhraseMs, qwenSpeechPhrases, speechUnitCount } from "./qwen-speech-phrases.js";
import { QWEN_RUNTIME_SHA256, QWEN_SPEAKERS } from "./bilingual-voice-presets.js";
import type { VoiceWorkerInitPayload } from "./voice-worker-protocol.js";
import type { GeneratedSpeech, TtsRequest, VoiceTtsEngine } from "./voice-tts-engine.js";

type QwenConfig = Extract<VoiceWorkerInitPayload["tts"], { kind: "qwen3-tts" }>;
const extract = promisify(execFile);

export function decodeSpeechWave(buffer: Buffer): GeneratedSpeech {
  if (buffer.toString("ascii", 0, 4) !== "RIFF" || buffer.toString("ascii", 8, 12) !== "WAVE") throw Error("千问返回了无效的音频。");
  let sampleRate = 0;
  for (let pos = 12; pos + 8 <= buffer.length;) {
    const tag = buffer.toString("ascii", pos, pos + 4), size = buffer.readUInt32LE(pos + 4);
    const start = pos + 8;
    if (start + size > buffer.length) break;
    if (tag === "fmt " && size >= 16 && buffer.readUInt16LE(start) === 1 && buffer.readUInt16LE(start + 2) === 1 && buffer.readUInt16LE(start + 14) === 16) {
      sampleRate = buffer.readUInt32LE(start + 4);
    }
    if (tag === "data" && sampleRate === 24_000 && size >= 2) {
      const samples = new Float32Array(Math.floor(size / 2));
      for (let i = 0; i < samples.length; i++) samples[i] = buffer.readInt16LE(start + 2 * i) / 32768;
      return { samples, sampleRate };
    }
    pos = start + size + (size % 2);
  }
  throw Error("千问返回的音频缺少有效的单声道 PCM 数据。");
}

async function loopbackPort(): Promise<number> {
  const socket = createServer();
  await new Promise<void>((resolve, reject) => { socket.once("error", reject); socket.listen(0, "127.0.0.1", resolve); });
  const addr = socket.address();
  await new Promise<void>(resolve => socket.close(() => resolve()));
  if (!addr || typeof addr === "string") throw Error("无法分配本地千问端口。");
  return addr.port;
}

export class QwenTtsEngine implements VoiceTtsEngine {
  readonly numSpeakers = QWEN_SPEAKERS.length;
  readonly sampleRate = 24_000;
  private readonly key = randomUUID();
  private workDir: string | undefined;
  private executable: Promise<string> | undefined;
  private child: ChildProcess | undefined;
  private closed: Promise<void> | undefined;
  private address: string | undefined;
  private request: AbortController | undefined;
  private starting: Promise<string> | undefined;
  private boot: AbortController | undefined;
  private readonly clips = new Map<string, GeneratedSpeech>();
  private clipBytes = 0;
  private renderRatio = 1;
  private disposed = false;

  constructor(private readonly config: QwenConfig) {}

  private async unpackRuntime(): Promise<string> {
    const data = await readFile(this.config.runtimeArchive);
    if (createHash("sha256").update(data).digest("hex") !== QWEN_RUNTIME_SHA256) throw Error("千问运行程序校验失败，请重新下载模型。");
    // Model folders may be imported from elsewhere. Execute only the pinned release, in its own directory.
    const dir = await mkdtemp(path.join(os.tmpdir(), "aster-qwen-tts-"));
    this.workDir = dir;
    const archive = path.join(dir, "runtime.zip");
    await writeFile(archive, data);
    await extract("tar", ["-xf", archive, "-C", dir], { windowsHide: true });
    await rm(archive);
    return path.join(dir, "crispasr-windows-x86_64-vulkan", "crispasr.exe");
  }

  private async connect(signal: AbortSignal): Promise<string> {
    if (this.address && this.child && this.child.exitCode === null && !this.child.killed) return this.address;
    this.executable ??= this.unpackRuntime();
    const exe = await this.executable;
    const port = await loopbackPort();
    signal.throwIfAborted();
    const address = "http://127.0.0.1:" + port;
    const child = spawn(exe, ["--server", "--host", "127.0.0.1", "--port", String(port), "--api-keys", this.key,
      "--backend", "qwen3-tts-customvoice", "-m", this.config.modelPath, "--codec-model", this.config.codecPath,
      "--gpu-backend", "cpu", "--threads", String(Math.min(6, os.availableParallelism())), "--no-warmup"],
      { cwd: path.dirname(exe), windowsHide: true, stdio: "ignore" });
    this.child = child;
    let failure: string | undefined;
    child.once("error", err => { failure = err.message; });
    this.closed = new Promise(resolve => child.once("close", code => {
      failure ??= "进程退出，代码 " + String(code);
      if (this.child === child) { this.child = undefined; this.address = undefined; }
      resolve();
    }));
    const boot = AbortSignal.any([signal, AbortSignal.timeout(60_000)]);
    for (;;) {
      boot.throwIfAborted();
      if (failure) throw Error("千问启动失败：" + failure);
      try {
        const res = await fetch(address + "/health", { headers: { Authorization: "Bearer " + this.key }, signal: boot, redirect: "error" });
        await res.body?.cancel();
        if (res.ok && this.child === child) { this.address = address; return address; }
      } catch { boot.throwIfAborted(); }
      await delay(100, undefined, { signal: boot });
    }
  }

  private ready(): Promise<string> {
    if (this.disposed) return Promise.reject(Error("千问引擎已关闭。"));
    if (this.starting) return this.starting;
    const boot = new AbortController();
    this.boot = boot;
    this.starting = this.connect(boot.signal).finally(() => { this.starting = undefined; this.boot = undefined; });
    return this.starting;
  }

  async warmUp(): Promise<void> { await this.ready(); }

  private async phrase(text: string, voice: string, speed: number, signal: AbortSignal): Promise<GeneratedSpeech> {
    const key = JSON.stringify([voice, speed, text]);
    const hit = this.clips.get(key);
    if (hit) {
      this.clips.delete(key);
      this.clips.set(key, hit);
      return hit;
    }
    const address = await this.ready();
    signal.throwIfAborted();
    const began = performance.now();
    const response = await fetch(address + "/v1/audio/speech", { method: "POST", signal, redirect: "error",
      headers: { Authorization: "Bearer " + this.key, "Content-Type": "application/json" },
      body: JSON.stringify({ model: "qwen3-tts-customvoice", input: text, voice, response_format: "wav", speed }),
    });
    if (!response.ok) { await response.body?.cancel(); throw Error("千问语音合成失败（HTTP " + response.status + "）。"); }
    const audio = decodeSpeechWave(Buffer.from(await response.arrayBuffer()));
    const wallMs = performance.now() - began;
    this.renderRatio = Math.min(5, wallMs * audio.sampleRate / (1000 * audio.samples.length));
    const maxBytes = 4 * 1024 * 1024;
    if (audio.samples.byteLength <= maxBytes) {
      this.clips.set(key, audio);
      this.clipBytes += audio.samples.byteLength;
      while (this.clipBytes > maxBytes || this.clips.size > 32) {
        const oldest = this.clips.entries().next().value!;
        this.clips.delete(oldest[0]);
        this.clipBytes -= oldest[1].samples.byteLength;
      }
    }
    return audio;
  }

  async generateAsync(input: TtsRequest): Promise<GeneratedSpeech> {
    if (this.disposed) throw Error("千问引擎已关闭。");
    const controller = new AbortController();
    this.request = controller;
    const signal = AbortSignal.any([controller.signal, AbortSignal.timeout(180_000)]);
    try {
      const voice = QWEN_SPEAKERS[input.sid]?.[0] ?? QWEN_SPEAKERS[0][0];
      const phrases = qwenSpeechPhrases(input.text);
      const weights = phrases.map(speechUnitCount);
      const total = weights.reduce((sum, weight) => sum + weight, 0);
      let spoken = 0;
      const clips: Float32Array[] = [];
      let pending = phrases.length ? this.phrase(phrases[0]!, voice, input.speed, signal) : undefined;
      for (let index = 0; pending; index++) {
        const audio = await pending;
        signal.throwIfAborted();
        const next = phrases[index + 1];
        pending = next ? this.phrase(next, voice, input.speed, signal) : undefined;
        if (pending && next) {
          // Give a slow continuation a short head start. All this time is spent synthesizing the next phrase.
          const durationMs = 1000 * audio.samples.length / audio.sampleRate;
          const nextRenderMs = this.renderRatio * estimatePhraseMs(next) / input.speed;
          const lead = Math.min(durationMs / 3, nextRenderMs - durationMs + 120);
          if (lead > 0) await Promise.race([pending, delay(lead, undefined, { signal })]);
          else void pending.catch(() => undefined);
          signal.throwIfAborted();
        }
        spoken += weights[index]!;
        clips.push(audio.samples);
        const keepGoing = input.onProgress?.({ samples: audio.samples, progress: spoken / total });
        if (keepGoing === false || keepGoing === 0) {
          if (pending) { this.cancel(); await pending.catch(() => undefined); }
          break;
        }
      }
      if (clips.length === 1) return { samples: clips[0]!, sampleRate: this.sampleRate };
      const samples = new Float32Array(clips.reduce((sum, clip) => sum + clip.length, 0));
      let offset = 0;
      for (const clip of clips) { samples.set(clip, offset); offset += clip.length; }
      return { samples, sampleRate: this.sampleRate };
    } catch (err) {
      this.stopServer();
      throw err;
    } finally {
      this.request = undefined;
    }
  }

  private stopServer(): void {
    this.address = undefined;
    this.child?.kill();
  }

  cancel(): void {
    if (!this.request) return;
    this.request.abort();
    this.boot?.abort();
    this.stopServer();
  }

  async dispose(): Promise<void> {
    this.disposed = true;
    this.clips.clear();
    this.clipBytes = 0;
    this.boot?.abort();
    this.cancel();
    this.stopServer();
    await this.starting?.catch(() => undefined);
    await this.executable?.catch(() => undefined);
    await this.closed;
    if (this.workDir) await rm(this.workDir, { recursive: true, force: true, maxRetries: 3, retryDelay: 100 });
  }
}
