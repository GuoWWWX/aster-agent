import { execFile } from "node:child_process";
import { mkdtemp, mkdir, rm, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { promisify } from "node:util";
import type { VoiceEvent } from "@agent/protocol";
import { afterEach, describe, expect, it, vi } from "vitest";
import { VoiceModelManager } from "./voice-model-manager.js";

const execFileAsync = promisify(execFile);

function toBodyStream(bytes: Uint8Array): ReadableStream<Uint8Array<ArrayBuffer>> {
  const copy = new Uint8Array(bytes.byteLength);
  copy.set(bytes);
  return new ReadableStream<Uint8Array<ArrayBuffer>>({
    start(controller) {
      controller.enqueue(copy);
      controller.close();
    },
  });
}

describe("VoiceModelManager", () => {
  const tempDirs: string[] = [];

  afterEach(async () => {
    await Promise.all(tempDirs.map((dir) => rm(dir, { force: true, recursive: true })));
    tempDirs.length = 0;
  });

  async function makeTempDir(): Promise<string> {
    const dir = await mkdtemp(path.join(os.tmpdir(), "aster-voice-mm-"));
    tempDirs.push(dir);
    return dir;
  }

  it("reports all curated models as not_installed initially with zero auto-downloads", async () => {
    const root = await makeTempDir();
    const fetchMock = vi.fn();
    const manager = new VoiceModelManager(root, { fetchImpl: fetchMock });

    const list = manager.listModels();
    expect(list.every((entry) => entry.state === "not_installed")).toBe(true);
    expect(list.find(entry => entry.id === "fire-red-asr2-zh-en")).toMatchObject({
      engine: "fire-red-asr", kind: "stt", featured: true, sizeBytes: 838_589_068,
    });
    const qwen = list.find(model => model.id === "qwen3-tts-0.6b-customvoice");
    expect(qwen?.voices.map(voice => voice.speakerId)).toEqual([0, 1, 2, 3, 4, 5, 6, 7, 8]);
    expect(manager.findVoicePreset("qwen3-tts-uncle_fu").modelId).toBe(qwen?.id);
    expect(list.some(model => model.id === "zipvoice-distill-zh-en")).toBe(false);
    expect(list.find(model => model.id === "vits-vctk-en")?.voices.map(voice => voice.speakerId)).toEqual([36, 93, 99, 63, 81]);
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("downloads STT model, auto-provisions Silero VAD with mirror fallback, and deletes cleanly", async () => {
    const root = await makeTempDir();
    const staging = await makeTempDir();
    const bundleSource = path.join(staging, "sherpa-onnx-sense-voice");
    await mkdir(bundleSource, { recursive: true });
    await writeFile(path.join(bundleSource, "model.int8.onnx"), "fake-stt-weights");
    await writeFile(path.join(bundleSource, "tokens.txt"), "hello 0\n");

    const tarPath = path.join(staging, "sensevoice.tar.bz2");
    await execFileAsync("tar", ["-cjf", tarPath, "-C", staging, "sherpa-onnx-sense-voice"], {
      windowsHide: true,
    });
    const tarBytes = await import("node:fs/promises").then((fs) => fs.readFile(tarPath));
    const vadBytes = Buffer.from("fake-silero-vad-onnx");

    const fetchImpl = vi.fn((url: string): Promise<Pick<Response, "ok" | "status" | "headers" | "body">> => {
      if (url.includes("vad-fail")) {
        return Promise.resolve({ body: null, headers: new Headers(), ok: false, status: 503 });
      }
      if (url.includes("vad-ok")) {
        return Promise.resolve({
          body: toBodyStream(vadBytes),
          headers: new Headers({ "content-length": String(vadBytes.byteLength), "content-type": "application/octet-stream" }),
          ok: true,
          status: 200,
        });
      }
      return Promise.resolve({
        body: toBodyStream(tarBytes),
        headers: new Headers({ "content-length": String(tarBytes.byteLength), "content-type": "application/octet-stream" }),
        ok: true,
        status: 200,
      });
    });

    const manager = new VoiceModelManager(root, {
      fetchImpl,
      specOverrides: [
        {
          archiveType: "onnx",
          description: "VAD",
          id: "silero-vad",
          kind: "vad",
          languages: ["通用"],
          name: "Silero VAD",
          recommended: true,
          requiredAlternatives: [["silero_vad.onnx"]],
          sizeBytes: vadBytes.byteLength,
          streaming: true,
          urls: ["https://mirror.invalid/vad-fail", "https://mirror.valid/vad-ok"],
          voices: [],
        },
        {
          archiveType: "tar.bz2",
          description: "STT",
          id: "sense-voice-small-int8",
          kind: "stt",
          languages: ["中文"],
          name: "SenseVoice",
          recommended: true,
          requiredAlternatives: [["model.int8.onnx", "model.onnx"], ["tokens.txt"]],
          sizeBytes: tarBytes.byteLength,
          streaming: false,
          urls: ["https://mirror.valid/sensevoice.tar.bz2"],
          voices: [],
        },
      ],
    });

    const events: VoiceEvent[] = [];
    await manager.downloadModel("sense-voice-small-int8", (event) => events.push(event));

    expect(manager.resolveModelFiles("silero-vad")?.files["silero_vad.onnx"]).toBeDefined();
    expect(manager.resolveModelFiles("sense-voice-small-int8")?.files["model.int8.onnx"]).toBeDefined();
    expect(events.some((event) => event.type === "download.progress" && event.modelId === "sense-voice-small-int8" && event.state === "installed")).toBe(true);

    await manager.deleteModel("sense-voice-small-int8");
    expect(manager.resolveModelFiles("sense-voice-small-int8")).toBeNull();
  });

  it("supports importing a local folder and rejects incomplete local packages", async () => {
    const root = await makeTempDir();
    const validLocalDir = await makeTempDir();
    await writeFile(path.join(validLocalDir, "model.int8.onnx"), "local-onnx");
    await writeFile(path.join(validLocalDir, "tokens.txt"), "a 0\n");

    const badLocalDir = await makeTempDir();
    await writeFile(path.join(badLocalDir, "model.int8.onnx"), "missing-tokens");

    const manager = new VoiceModelManager(root);
    await expect(manager.importLocalModel("sense-voice-small-int8", badLocalDir)).rejects.toThrow();

    await manager.importLocalModel("sense-voice-small-int8", validLocalDir);
    expect(manager.resolveModelFiles("sense-voice-small-int8")?.files["tokens.txt"]).toBeDefined();
  });

  it("imports custom TTS and STT local directories and tar.bz2 archives, discovers speakers, persists, and deletes cleanly", async () => {
    const root = await makeTempDir();
    const customTtsDir = await makeTempDir();
    await writeFile(path.join(customTtsDir, "model.onnx"), "custom-vits-weights");
    await writeFile(path.join(customTtsDir, "tokens.txt"), "a 0\n");
    await writeFile(path.join(customTtsDir, "lexicon.txt"), "a a\n");
    await writeFile(
      path.join(customTtsDir, "speakers.json"),
      JSON.stringify({ speakers: { alice: 0, bob: 1 } }),
    );

    const manager = new VoiceModelManager(root);
    const customTtsId = await manager.importCustomModel(
      { engine: "auto", kind: "tts", name: "My VITS Pack", sourceMode: "directory" },
      customTtsDir,
    );
    expect(customTtsId).toBe("custom-tts-my-vits-pack");

    // Persistence across fresh VoiceModelManager instances
    const reloadedManager = new VoiceModelManager(root);
    const ttsEntry = reloadedManager.listModels().find((entry) => entry.id === customTtsId);
    expect(ttsEntry).toBeDefined();
    expect(ttsEntry?.source).toBe("custom");
    expect(ttsEntry?.engine).toBe("vits");
    expect(ttsEntry?.state).toBe("installed");
    expect(ttsEntry?.voices).toHaveLength(2);
    expect(ttsEntry?.voices[1]).toMatchObject({
      modelId: customTtsId,
      name: "My VITS Pack · bob",
      speakerId: 1,
    });
    expect(reloadedManager.resolveModelFiles(customTtsId)?.files["model.onnx"]).toBeDefined();

    // Custom Whisper tar.bz2 archive import
    const staging = await makeTempDir();
    const whisperBundle = path.join(staging, "sherpa-onnx-whisper-tiny");
    await mkdir(whisperBundle, { recursive: true });
    await writeFile(path.join(whisperBundle, "encoder.int8.onnx"), "whisper-enc");
    await writeFile(path.join(whisperBundle, "decoder.int8.onnx"), "whisper-dec");
    await writeFile(path.join(whisperBundle, "tokens.txt"), "hi 0\n");
    const whisperTar = path.join(staging, "whisper-tiny.tar.bz2");
    await execFileAsync("tar", ["-cjf", whisperTar, "-C", staging, "sherpa-onnx-whisper-tiny"], {
      windowsHide: true,
    });

    const customSttId = await reloadedManager.importCustomModel(
      { engine: "auto", kind: "stt", sourceMode: "file" },
      whisperTar,
    );
    const sttEntry = reloadedManager.listModels().find((entry) => entry.id === customSttId);
    expect(sttEntry).toMatchObject({
      engine: "whisper",
      kind: "stt",
      name: "whisper-tiny",
      source: "custom",
      state: "installed",
    });
    expect(reloadedManager.resolveModelFiles(customSttId)?.files.encoder).toBeDefined();

    await reloadedManager.deleteModel(customTtsId);
    expect(reloadedManager.listModels().some((entry) => entry.id === customTtsId)).toBe(false);
  });

  it("resumes partial downloads via HTTP Range and retries transient mid-stream errors", async () => {
    const root = await makeTempDir();
    const staging = await makeTempDir();
    const bundleSource = path.join(staging, "vits-melo-tts-zh_en");
    await mkdir(bundleSource, { recursive: true });
    await writeFile(path.join(bundleSource, "model.onnx"), "melo-weights-data");
    await writeFile(path.join(bundleSource, "lexicon.txt"), "ni ni3\n");
    await writeFile(path.join(bundleSource, "tokens.txt"), "a 0\n");

    const tarPath = path.join(staging, "melo.tar.bz2");
    await execFileAsync("tar", ["-cjf", tarPath, "-C", staging, "vits-melo-tts-zh_en"], {
      windowsHide: true,
    });
    const fullBytes = await import("node:fs/promises").then((fs) => fs.readFile(tarPath));
    const splitPoint = Math.floor(fullBytes.byteLength / 3);
    const secondSplit = Math.floor((fullBytes.byteLength * 2) / 3);

    // Pre-seed a partial .part file representing an interrupted earlier download.
    await mkdir(root, { recursive: true });
    await writeFile(path.join(root, "vits-melo-tts-zh-en.part"), fullBytes.subarray(0, splitPoint));

    const rangeHeaders: Array<string | null> = [];
    let attempt = 0;
    const fetchImpl = vi.fn(
      (_url: string, init?: RequestInit): Promise<Pick<Response, "ok" | "status" | "headers" | "body">> => {
        attempt += 1;
        const headers = new Headers(init?.headers);
        rangeHeaders.push(headers.get("Range"));
        if (attempt === 1) {
          let emittedFirst = false;
          const brokenStream = new ReadableStream<Uint8Array<ArrayBuffer>>({
            pull(controller) {
              if (!emittedFirst) {
                emittedFirst = true;
                const part = new Uint8Array(secondSplit - splitPoint);
                part.set(fullBytes.subarray(splitPoint, secondSplit));
                controller.enqueue(part);
                return;
              }
              controller.error(new Error("connection reset"));
            },
          });
          return Promise.resolve({
            body: brokenStream,
            headers: new Headers({
              "content-length": String(fullBytes.byteLength - splitPoint),
              "content-range": `bytes ${splitPoint}-${fullBytes.byteLength - 1}/${fullBytes.byteLength}`,
              "content-type": "application/octet-stream",
            }),
            ok: true,
            status: 206,
          });
        }
        const match = /^bytes=(\d+)-$/u.exec(headers.get("Range") ?? "");
        const offset = match !== null ? Number(match[1]) : 0;
        return Promise.resolve({
          body: toBodyStream(fullBytes.subarray(offset)),
          headers: new Headers({
            "content-length": String(fullBytes.byteLength - offset),
            "content-range": `bytes ${offset}-${fullBytes.byteLength - 1}/${fullBytes.byteLength}`,
            "content-type": "application/octet-stream",
          }),
          ok: true,
          status: offset > 0 ? 206 : 200,
        });
      },
    );

    const manager = new VoiceModelManager(root, { fetchImpl });
    await manager.downloadModel("vits-melo-tts-zh-en", () => undefined);

    expect(rangeHeaders).toEqual([`bytes=${splitPoint}-`, `bytes=${secondSplit}-`]);
    expect(manager.resolveModelFiles("vits-melo-tts-zh-en")?.files["model.onnx"]).toBeDefined();
  });

  it("downloads companion vocoder and US lexicon files into the extracted Matcha bundle directory with mirror fallback", async () => {
    const root = await makeTempDir();
    const staging = await makeTempDir();
    const bundleSource = path.join(staging, "matcha-icefall-zh-en");
    await mkdir(bundleSource, { recursive: true });
    await writeFile(path.join(bundleSource, "model-steps-3.onnx"), "matcha-acoustic");
    await writeFile(path.join(bundleSource, "tokens.txt"), "a 0\n");
    await writeFile(path.join(bundleSource, "lexicon.txt"), "ni ni3\n");

    const tarPath = path.join(staging, "matcha.tar.bz2");
    await execFileAsync("tar", ["-cjf", tarPath, "-C", staging, "matcha-icefall-zh-en"], {
      windowsHide: true,
    });
    const tarBytes = await import("node:fs/promises").then((fs) => fs.readFile(tarPath));
    const vocoderBytes = Buffer.from("vocos-16khz-univ-onnx");
    const usLexiconBytes = Buffer.from("spring s p ɹ ˈ ɪ ŋ\n");

    const fetchImpl = vi.fn((url: string): Promise<Pick<Response, "ok" | "status" | "headers" | "body">> => {
      if (url.includes("vocos-fail")) {
        return Promise.resolve({ body: null, headers: new Headers(), ok: false, status: 503 });
      }
      const bytes = url.includes("vocos")
        ? vocoderBytes
        : url.includes("lexicon-us-en")
          ? usLexiconBytes
          : tarBytes;
      return Promise.resolve({
        body: toBodyStream(bytes),
        headers: new Headers({ "content-length": String(bytes.byteLength), "content-type": "application/octet-stream" }),
        ok: true,
        status: 200,
      });
    });

    const totalSize = tarBytes.byteLength + vocoderBytes.byteLength + usLexiconBytes.byteLength;
    const manager = new VoiceModelManager(root, {
      fetchImpl,
      specOverrides: [
        {
          archiveType: "tar.bz2",
          companionFiles: [
            {
              filename: "vocos-16khz-univ.onnx",
              sizeBytes: vocoderBytes.byteLength,
              urls: ["https://mirror.invalid/vocos-fail", "https://mirror.valid/vocos-16khz-univ.onnx"],
            },
            {
              filename: "lexicon-us-en.txt",
              sizeBytes: usLexiconBytes.byteLength,
              urls: ["https://mirror.valid/lexicon-us-en.txt"],
            },
          ],
          description: "Matcha",
          engine: "matcha",
          id: "matcha-icefall-zh-en",
          kind: "tts",
          languages: ["中文", "English"],
          name: "Matcha v2",
          recommended: true,
          requiredAlternatives: [
            ["model-steps-3.onnx", "model.onnx"],
            ["vocos-16khz-univ.onnx"],
            ["tokens.txt"],
            ["lexicon.txt"],
            ["lexicon-us-en.txt"],
          ],
          sizeBytes: totalSize,
          streaming: true,
          urls: ["https://mirror.valid/matcha-icefall-zh-en.tar.bz2"],
          voices: [],
        },
      ],
    });

    const events: VoiceEvent[] = [];
    await manager.downloadModel("matcha-icefall-zh-en", (event) => events.push(event));

    const resolved = manager.resolveModelFiles("matcha-icefall-zh-en");
    expect(resolved?.files.acousticModel).toContain("model-steps-3.onnx");
    expect(resolved?.files.vocoder).toContain("vocos-16khz-univ.onnx");
    expect(resolved?.files.lexiconList).toContain("lexicon-us-en.txt");
    expect(resolved?.files.lexiconList).toContain("lexicon.txt");
    expect(events).toContainEqual(
      expect.objectContaining({
        downloadedBytes: totalSize,
        modelId: "matcha-icefall-zh-en",
        state: "installed",
        totalBytes: totalSize,
        type: "download.progress",
      }),
    );
  });
});
