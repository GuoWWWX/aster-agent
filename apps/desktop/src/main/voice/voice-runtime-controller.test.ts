import { mkdtemp, mkdir, rm, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { DEFAULT_VOICE_CONFIGURATION, type VoiceEvent } from "@agent/protocol";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { ModelConfiguration } from "@agent/core";
import { SettingsJsoncFile } from "../settings/settings-jsonc-file.js";
import { VoiceConfigurationStore } from "../settings/voice-configuration-store.js";
import { encodePcm16ToWav, OnlineVoiceAdapter } from "./online-voice-adapter.js";
import { VoiceRuntimeController, type VoiceWorkerHandle } from "./voice-runtime-controller.js";
import type { VoiceWorkerRequest, VoiceWorkerResponse } from "./voice-worker-protocol.js";

function createFakeWorkerHarness(): {
  worker: VoiceWorkerHandle;
  sent: VoiceWorkerRequest[];
  emitFromWorker: (msg: VoiceWorkerResponse) => void;
  killed: () => boolean;
  exit: (code: number) => void;
} {
  const msgListeners = new Set<(msg: VoiceWorkerResponse) => void>();
  const exitListeners = new Set<(code: number | null) => void>();
  const sent: VoiceWorkerRequest[] = [];
  let isKilled = false;

  const worker: VoiceWorkerHandle = {
    kill: () => {
      isKilled = true;
    },
    onExit: (listener) => {
      exitListeners.add(listener);
      return () => exitListeners.delete(listener);
    },
    onMessage: (listener) => {
      msgListeners.add(listener);
      return () => msgListeners.delete(listener);
    },
    send: (msg) => {
      sent.push(msg);
      if (msg.type === "init") {
        queueMicrotask(() => {
          for (const listener of [...msgListeners]) {
            listener({
              requestId: msg.requestId,
              sttLoadedModelId: msg.payload.stt?.modelId ?? null,
              ttsLoadedModelId: msg.payload.tts?.modelId ?? null,
              type: "initialized",
              vadLoaded: msg.payload.vadModelPath !== null,
            });
          }
        });
      }
      return true;
    },
  };

  return {
    emitFromWorker: (msg) => {
      for (const listener of [...msgListeners]) listener(msg);
    },
    killed: () => isKilled,
    exit: code => { for (const listener of [...exitListeners]) listener(code); },
    sent,
    worker,
  };
}

describe("VoiceRuntimeController", () => {
  const tempDirs: string[] = [];

  afterEach(async () => {
    await Promise.all(tempDirs.map((dir) => rm(dir, { force: true, recursive: true })));
    tempDirs.length = 0;
  });

  async function seedInstalledModels(modelsRoot: string): Promise<void> {
    await mkdir(path.join(modelsRoot, "silero-vad"), { recursive: true });
    await writeFile(path.join(modelsRoot, "silero-vad", "silero_vad.onnx"), "vad");

    await mkdir(path.join(modelsRoot, "sense-voice-small-int8"), { recursive: true });
    await writeFile(path.join(modelsRoot, "sense-voice-small-int8", "model.int8.onnx"), "stt");
    await writeFile(path.join(modelsRoot, "sense-voice-small-int8", "tokens.txt"), "tok");

    await mkdir(path.join(modelsRoot, "vits-melo-tts-zh-en"), { recursive: true });
    await writeFile(path.join(modelsRoot, "vits-melo-tts-zh-en", "model.onnx"), "tts");
    await writeFile(path.join(modelsRoot, "vits-melo-tts-zh-en", "tokens.txt"), "tok");
    await writeFile(path.join(modelsRoot, "vits-melo-tts-zh-en", "lexicon.txt"), "lex");
    await writeFile(path.join(modelsRoot, "vits-melo-tts-zh-en", "date.fst"), "fst");
    await writeFile(path.join(modelsRoot, "vits-melo-tts-zh-en", "number.fst"), "fst");

    await mkdir(path.join(modelsRoot, "vits-zh-ll"), { recursive: true });
    await writeFile(path.join(modelsRoot, "vits-zh-ll", "model.onnx"), "tts");
    await writeFile(path.join(modelsRoot, "vits-zh-ll", "tokens.txt"), "tok");
    await writeFile(path.join(modelsRoot, "vits-zh-ll", "lexicon.txt"), "lex");
    await writeFile(path.join(modelsRoot, "vits-zh-ll", "date.fst"), "fst");
  }

  it.each([true, false])("uses an installed SenseVoice final pass with live Paraformer (available=%s)", async (installed) => {
    const dir = await mkdtemp(path.join(os.tmpdir(), "aster-voice-ctrl-"));
    tempDirs.push(dir);
    await seedInstalledModels(dir);
    const sense = path.join(dir, "sense-voice-small-int8");
    if (!installed) await rm(sense, { recursive: true });
    const id = "streaming-paraformer-zh-en";
    await mkdir(path.join(dir, id));
    for (const name of ["encoder.int8.onnx", "decoder.int8.onnx", "tokens.txt"]) await writeFile(path.join(dir, id, name), "model");
    const harness = createFakeWorkerHarness();
    const voiceConfiguration = new VoiceConfigurationStore(new SettingsJsoncFile(path.join(dir, "settings.jsonc")));
    voiceConfiguration.saveConfiguration({ ...DEFAULT_VOICE_CONFIGURATION, activeSttModelId: id });
    const controller = new VoiceRuntimeController({
      createWorker: () => harness.worker, modelsRootPath: dir, supported: true, voiceConfiguration,
    });
    try {
      await controller.startSession();
      const stt = harness.sent.find(message => message.type === "init")?.payload.stt;
      expect(stt?.kind).toBe("streaming-paraformer");
      expect(stt?.kind === "streaming-paraformer" ? stt.finalSenseVoice : null).toEqual(installed
        ? { modelPath: path.join(sense, "model.int8.onnx"), tokensPath: path.join(sense, "tokens.txt") } : undefined);
    } finally { await controller.dispose(); }
  });

  it.each([true, false])("routes an English VCTK preset through matching speakers when Chinese is installed (%s)", async (paired) => {
    const dir = await makeRoot();
    if (paired) await seedInstalledModels(dir);
    const english = path.join(dir, "vits-vctk-en");
    await mkdir(english);
    for (const name of ["vits-vctk.onnx", "lexicon.txt", "tokens.txt"]) await writeFile(path.join(english, name), "fixture");
    const harness = createFakeWorkerHarness();
    const controller = new VoiceRuntimeController({
      createWorker: () => harness.worker, modelsRootPath: dir, supported: true,
      voiceConfiguration: new VoiceConfigurationStore(new SettingsJsoncFile(path.join(dir, "config.jsonc"))),
    });
    const speak = (text: string) => controller.speak({ epoch: 42, sequence: 0, voiceId: "vctk-en-1", text });
    try {
      await speak("Hello.");
      const tts = harness.sent.find(message => message.type === "init")?.payload.tts;
      expect(tts?.kind).toBe("vits");
      if (tts?.kind !== "vits") throw Error("Missing VITS engine");
      expect(tts.modelPath).toBe(paired ? path.join(dir, "vits-zh-ll/model.onnx") : path.join(english, "vits-vctk.onnx"));
      expect(tts.englishCompanion?.kind).toBe(paired ? "vctk" : undefined);
      expect(harness.sent.find(message => message.type === "tts.speak")).toMatchObject({ speakerId: paired ? 1 : 36 });
      if (paired) await expect(speak("你好，hello。")).resolves.toBeUndefined();
      else await expect(speak("你好。")).rejects.toThrow("安装中文模型");
    } finally { await controller.dispose(); }
  });

  it("opens an existing configuration with a retired TTS preset using an installed replacement", async () => {
    const dir = await makeRoot();
    await seedInstalledModels(dir);
    const settings = new VoiceConfigurationStore(new SettingsJsoncFile(path.join(dir, "config.jsonc")));
    settings.saveConfiguration({ ...DEFAULT_VOICE_CONFIGURATION, activeTtsModelId: "zipvoice-distill-zh-en", activeVoiceId: "zipvoice-news-2", speechSpeed: 1.2 });
    const controller = new VoiceRuntimeController({ modelsRootPath: dir, supported: true, voiceConfiguration: settings });
    try {
      const config = controller.getConfiguration();
      const selected = controller.getStatus().models.find(model => model.id === config.activeTtsModelId);
      expect(selected?.state).toBe("installed");
      expect(selected?.voices.map(voice => voice.id)).toContain(config.activeVoiceId);
      expect(config.speechSpeed).toBe(1.2);
    } finally { await controller.dispose(); }
  });

  it("reports a post-start worker exit and can speak again with a new worker", async () => {
    const dir = await makeRoot();
    await seedInstalledModels(dir);
    const workers: ReturnType<typeof createFakeWorkerHarness>[] = [];
    const controller = new VoiceRuntimeController({
      createWorker: () => { const h = createFakeWorkerHarness(); workers.push(h); return h.worker; },
      modelsRootPath: dir, supported: true,
      voiceConfiguration: new VoiceConfigurationStore(new SettingsJsoncFile(path.join(dir, "config.jsonc"))),
    });
    const events: VoiceEvent[] = [];
    controller.onEvent(e => events.push(e));
    try {
      const input = { epoch: 1, sequence: 0, voiceId: "melo-zh-en", text: "你好" };
      await controller.speak(input);
      workers[0]!.exit(3221225477);
      expect(events.some((event) => event.type === "error" && event.message.includes("3221225477"))).toBe(true);
      expect(controller.getStatus().ttsLoadedModelId).toBeNull();
      await controller.speak({ ...input, epoch: 2 });
      expect(workers).toHaveLength(2);
      expect(controller.getStatus().engineError).toBeNull();
    } finally { await controller.dispose(); }
  });

  async function makeRoot(): Promise<string> {
    const root = await mkdtemp(path.join(os.tmpdir(), "aster-voice-ctrl-"));
    tempDirs.push(root);
    return root;
  }

  it("refuses to start a voice session when no local models are installed", async () => {
    const dir = await mkdtemp(path.join(os.tmpdir(), "aster-voice-ctrl-"));
    tempDirs.push(dir);
    const controller = new VoiceRuntimeController({
      createWorker: () => createFakeWorkerHarness().worker,
      modelsRootPath: path.join(dir, "voice-models"),
      supported: true,
      voiceConfiguration: new VoiceConfigurationStore(new SettingsJsoncFile(path.join(dir, "config.jsonc"))),
    });

    await expect(controller.startSession()).rejects.toThrow("尚未安装本地语音模型");
    await controller.dispose();
  });

  it("boots worker, forwards ruleFsts without deprecated dataDir, emits configuration.updated, and reloads on switch", async () => {
    const dir = await mkdtemp(path.join(os.tmpdir(), "aster-voice-ctrl-"));
    tempDirs.push(dir);
    const modelsRoot = path.join(dir, "voice-models");
    await seedInstalledModels(modelsRoot);

    const harnesses: ReturnType<typeof createFakeWorkerHarness>[] = [];
    const controller = new VoiceRuntimeController({
      createWorker: () => {
        const harness = createFakeWorkerHarness();
        harnesses.push(harness);
        return harness.worker;
      },
      modelsRootPath: modelsRoot,
      supported: true,
      voiceConfiguration: new VoiceConfigurationStore(new SettingsJsoncFile(path.join(dir, "config.jsonc"))),
    });

    const events: VoiceEvent[] = [];
    controller.onEvent((event) => events.push(event));

    const status = await controller.startSession();
    expect(status.sessionActive).toBe(true);
    expect(status.sttLoadedModelId).toBe("sense-voice-small-int8");
    expect(status.ttsLoadedModelId).toBe("vits-melo-tts-zh-en");
    expect(status.vadLoaded).toBe(true);

    const firstSent = harnesses[0]!.sent;
    const initMsg = firstSent.find((msg) => msg.type === "init");
    expect(initMsg?.type === "init" && initMsg.payload.tts?.kind === "vits" ? initMsg.payload.tts.ruleFsts : undefined).toContain("date.fst");
    expect(initMsg?.type === "init" && initMsg.payload.tts?.kind === "vits" ? initMsg.payload.tts.dataDir : "present").toBeUndefined();

    controller.pushAudio({ pcm16Base64: "AAAA", sampleRate: 16_000 });
    controller.flushUtterance();
    await controller.speak({
      epoch: 4,
      sequence: 1,
      speed: 1.1,
      text: "你好世界",
      voiceId: "melo-zh-en",
    });
    controller.cancelTts({ epoch: 5 });

    expect(firstSent.some((msg) => msg.type === "audio" && msg.sampleRate === 16_000)).toBe(true);
    expect(firstSent.some((msg) => msg.type === "flush")).toBe(true);
    expect(firstSent.some((msg) => msg.type === "tts.speak" && msg.speakerId === 0 && msg.epoch === 4)).toBe(true);
    expect(firstSent.some((msg) => msg.type === "tts.cancel" && msg.epoch === 5)).toBe(true);

    harnesses[0]!.emitFromWorker({ text: "帮我看一下代码", type: "stt.final" });
    expect(events).toContainEqual({ text: "帮我看一下代码", type: "stt.final" });

    const nextConfig = {
      ...DEFAULT_VOICE_CONFIGURATION,
      activeTtsModelId: "vits-zh-ll" as const,
      activeVoiceId: "vits-ll-1",
    };
    await controller.saveConfiguration(nextConfig);
    expect(events).toContainEqual({ configuration: nextConfig, type: "configuration.updated" });
    expect(harnesses[0]!.killed()).toBe(true);
    expect(harnesses).toHaveLength(2);

    await controller.speak({ epoch: 6, sequence: 0, text: "五音色测试" });
    expect(
      harnesses[1]!.sent.some((msg) => msg.type === "tts.speak" && msg.speakerId === 1 && msg.epoch === 6),
    ).toBe(true);

    await controller.dispose();
    expect(harnesses[1]!.killed()).toBe(true);
  });

  it("falls back to installed vits-zh-ll when default TTS model is absent", async () => {
    const dir = await mkdtemp(path.join(os.tmpdir(), "aster-voice-ctrl-"));
    tempDirs.push(dir);
    const modelsRoot = path.join(dir, "voice-models");
    await mkdir(path.join(modelsRoot, "silero-vad"), { recursive: true });
    await writeFile(path.join(modelsRoot, "silero-vad", "silero_vad.onnx"), "vad");
    await mkdir(path.join(modelsRoot, "sense-voice-small-int8"), { recursive: true });
    await writeFile(path.join(modelsRoot, "sense-voice-small-int8", "model.int8.onnx"), "stt");
    await writeFile(path.join(modelsRoot, "sense-voice-small-int8", "tokens.txt"), "tok");
    await mkdir(path.join(modelsRoot, "vits-zh-ll"), { recursive: true });
    await writeFile(path.join(modelsRoot, "vits-zh-ll", "model.onnx"), "tts");
    await writeFile(path.join(modelsRoot, "vits-zh-ll", "tokens.txt"), "tok");
    await writeFile(path.join(modelsRoot, "vits-zh-ll", "lexicon.txt"), "lex");

    const harnesses: ReturnType<typeof createFakeWorkerHarness>[] = [];
    const controller = new VoiceRuntimeController({
      createWorker: () => {
        const harness = createFakeWorkerHarness();
        harnesses.push(harness);
        return harness.worker;
      },
      modelsRootPath: modelsRoot,
      supported: true,
      voiceConfiguration: new VoiceConfigurationStore(new SettingsJsoncFile(path.join(dir, "config.jsonc"))),
    });

    const config = controller.getConfiguration();
    expect(config.activeTtsModelId).toBe("vits-zh-ll");
    expect(config.activeVoiceId).toBe("vits-ll-1");

    const status = await controller.startSession();
    expect(status.sttLoadedModelId).toBe("sense-voice-small-int8");
    expect(status.ttsLoadedModelId).toBe("vits-zh-ll");

    await controller.speak({ epoch: 10, sequence: 0, text: "现在可以正常说话了" });
    expect(
      harnesses[0]!.sent.some((msg) => msg.type === "tts.speak" && msg.speakerId === 1 && msg.epoch === 10),
    ).toBe(true);

    await controller.dispose();
  });

  it("auto-activates newly imported TTS model when default is absent and falls back on deletion", async () => {
    const dir = await mkdtemp(path.join(os.tmpdir(), "aster-voice-ctrl-"));
    tempDirs.push(dir);
    const modelsRoot = path.join(dir, "voice-models");
    await mkdir(path.join(modelsRoot, "silero-vad"), { recursive: true });
    await writeFile(path.join(modelsRoot, "silero-vad", "silero_vad.onnx"), "vad");
    await mkdir(path.join(modelsRoot, "sense-voice-small-int8"), { recursive: true });
    await writeFile(path.join(modelsRoot, "sense-voice-small-int8", "model.int8.onnx"), "stt");
    await writeFile(path.join(modelsRoot, "sense-voice-small-int8", "tokens.txt"), "tok");

    const localLl = path.join(dir, "local-vits-ll");
    await mkdir(localLl, { recursive: true });
    await writeFile(path.join(localLl, "model.onnx"), "tts");
    await writeFile(path.join(localLl, "tokens.txt"), "tok");
    await writeFile(path.join(localLl, "lexicon.txt"), "lex");

    const localMelo = path.join(dir, "local-melo");
    await mkdir(localMelo, { recursive: true });
    await writeFile(path.join(localMelo, "model.onnx"), "tts");
    await writeFile(path.join(localMelo, "tokens.txt"), "tok");
    await writeFile(path.join(localMelo, "lexicon.txt"), "lex");

    const controller = new VoiceRuntimeController({
      createWorker: () => createFakeWorkerHarness().worker,
      modelsRootPath: modelsRoot,
      supported: true,
      voiceConfiguration: new VoiceConfigurationStore(new SettingsJsoncFile(path.join(dir, "config.jsonc"))),
    });

    const events: VoiceEvent[] = [];
    controller.onEvent((event) => events.push(event));

    const initialStatus = await controller.startSession();
    expect(initialStatus.ttsLoadedModelId).toBeNull();

    const afterLlImport = await controller.importLocalModel("vits-zh-ll", localLl);
    expect(afterLlImport.ttsLoadedModelId).toBe("vits-zh-ll");
    expect(controller.getConfiguration().activeTtsModelId).toBe("vits-zh-ll");
    expect(controller.getConfiguration().activeVoiceId).toBe("vits-ll-1");
    expect(
      events.some(
        (event) =>
          event.type === "configuration.updated" &&
          event.configuration.activeTtsModelId === "vits-zh-ll" &&
          event.configuration.activeVoiceId === "vits-ll-1",
      ),
    ).toBe(true);

    await controller.importLocalModel("vits-melo-tts-zh-en", localMelo);
    await controller.deleteModel("vits-zh-ll");
    expect(controller.getConfiguration().activeTtsModelId).toBe("vits-melo-tts-zh-en");
    expect(controller.getConfiguration().activeVoiceId).toBe("melo-zh-en");

    await controller.dispose();
  });

  it("auditions the newly selected bilingual model even while an older model is warm", async () => {
    const dir = await mkdtemp(path.join(os.tmpdir(), "aster-voice-preview-"));
    tempDirs.push(dir);
    const modelsRoot = path.join(dir, "voice-models");
    await seedInstalledModels(modelsRoot);
    const controller = new VoiceRuntimeController({
      createWorker: () => createFakeWorkerHarness().worker, modelsRootPath: modelsRoot, supported: true,
      voiceConfiguration: new VoiceConfigurationStore(new SettingsJsoncFile(path.join(dir, "config.jsonc"))),
    });
    try {
      await controller.saveConfiguration({ ...DEFAULT_VOICE_CONFIGURATION, activeTtsModelId: "vits-zh-ll", activeVoiceId: "vits-ll-1" });
      await controller.warmUp();
      expect(controller.getStatus().ttsLoadedModelId).toBe("vits-zh-ll");
      await controller.saveConfiguration({ ...DEFAULT_VOICE_CONFIGURATION, activeTtsModelId: "vits-melo-tts-zh-en", activeVoiceId: "melo-zh-en" });
      await controller.speak({ epoch: 1, sequence: 0, text: "Hello", speed: 1, voiceId: "melo-zh-en" });
      expect(controller.getStatus()).toMatchObject({ sessionActive: false, ttsLoadedModelId: "vits-melo-tts-zh-en" });
    } finally {
      await controller.dispose();
    }
  });

  it("keeps worker warm across stopSession() + startSession() reuse and terminates cleanly on dispose()", async () => {
    const dir = await mkdtemp(path.join(os.tmpdir(), "aster-voice-ctrl-"));
    tempDirs.push(dir);
    const modelsRoot = path.join(dir, "voice-models");
    await seedInstalledModels(modelsRoot);

    const harnesses: ReturnType<typeof createFakeWorkerHarness>[] = [];
    const controller = new VoiceRuntimeController({
      createWorker: () => {
        const harness = createFakeWorkerHarness();
        harnesses.push(harness);
        return harness.worker;
      },
      modelsRootPath: modelsRoot,
      supported: true,
      voiceConfiguration: new VoiceConfigurationStore(new SettingsJsoncFile(path.join(dir, "config.jsonc"))),
    });

    await controller.startSession();
    expect(harnesses).toHaveLength(1);

    await controller.stopSession();
    expect(harnesses[0]!.killed()).toBe(false);
    expect(harnesses[0]!.sent.filter((msg) => msg.type === "reset")).toHaveLength(1);
    expect(controller.getStatus().sessionActive).toBe(false);

    const restarted = await controller.startSession();
    expect(restarted.sessionActive).toBe(true);
    expect(harnesses).toHaveLength(1);
    expect(harnesses[0]!.sent.filter((msg) => msg.type === "reset")).toHaveLength(2);

    await controller.dispose();
    expect(harnesses[0]!.killed()).toBe(true);
  });

  it("pre-warms worker cleanly, coalesces concurrent warmUp and startSession, and emits AI call.requested events", async () => {
    const dir = await mkdtemp(path.join(os.tmpdir(), "aster-voice-ctrl-"));
    tempDirs.push(dir);
    const modelsRoot = path.join(dir, "voice-models");
    await seedInstalledModels(modelsRoot);

    const harnesses: ReturnType<typeof createFakeWorkerHarness>[] = [];
    const controller = new VoiceRuntimeController({
      createWorker: () => {
        const harness = createFakeWorkerHarness();
        harnesses.push(harness);
        return harness.worker;
      },
      modelsRootPath: modelsRoot,
      supported: true,
      voiceConfiguration: new VoiceConfigurationStore(new SettingsJsoncFile(path.join(dir, "config.jsonc"))),
    });

    const events: VoiceEvent[] = [];
    controller.onEvent((event) => events.push(event));

    // Coalesce concurrent warmUp + startSession onto one worker boot.
    const [, status] = await Promise.all([controller.warmUp(), controller.startSession()]);
    expect(status.sessionActive).toBe(true);
    expect(harnesses).toHaveLength(1);
    expect(harnesses[0]!.sent.filter((msg) => msg.type === "init")).toHaveLength(1);

    await controller.stopSession();
    await controller.warmUp();
    expect(harnesses).toHaveLength(1);
    expect(controller.getStatus().sessionActive).toBe(false);

    controller.requestCall("start", "conv-alpha");
    controller.requestCall("hang_up", "conv-alpha");
    expect(events).toContainEqual({ action: "start", conversationId: "conv-alpha", type: "call.requested" });
    expect(events).toContainEqual({ action: "hang_up", conversationId: "conv-alpha", type: "call.requested" });

    await controller.dispose();
  });

  it("reloads an idle pre-warmed worker when switching TTS model and dispatches distinct speakerIds", async () => {
    const dir = await mkdtemp(path.join(os.tmpdir(), "aster-voice-ctrl-"));
    tempDirs.push(dir);
    const modelsRoot = path.join(dir, "voice-models");
    await seedInstalledModels(modelsRoot);

    const harnesses: ReturnType<typeof createFakeWorkerHarness>[] = [];
    const controller = new VoiceRuntimeController({
      createWorker: () => {
        const harness = createFakeWorkerHarness();
        harnesses.push(harness);
        return harness.worker;
      },
      modelsRootPath: modelsRoot,
      supported: true,
      voiceConfiguration: new VoiceConfigurationStore(new SettingsJsoncFile(path.join(dir, "config.jsonc"))),
    });

    await controller.warmUp();
    expect(harnesses).toHaveLength(1);
    expect(controller.getStatus().sessionActive).toBe(false);
    expect(controller.getStatus().ttsLoadedModelId).toBe("vits-melo-tts-zh-en");

    await controller.saveConfiguration({
      ...DEFAULT_VOICE_CONFIGURATION,
      activeTtsModelId: "vits-zh-ll",
      activeVoiceId: "vits-ll-1",
    });

    expect(harnesses[0]!.killed()).toBe(true);
    expect(harnesses).toHaveLength(2);
    expect(controller.getStatus().sessionActive).toBe(false);
    expect(controller.getStatus().ttsLoadedModelId).toBe("vits-zh-ll");

    await controller.speak({ epoch: 20, sequence: 0, text: "二号音色", voiceId: "vits-ll-2" });
    await controller.speak({ epoch: 21, sequence: 0, text: "四号音色", voiceId: "vits-ll-4" });
    expect(harnesses).toHaveLength(2);
    expect(harnesses[1]!.sent).toContainEqual(
      expect.objectContaining({ epoch: 20, speakerId: 2, type: "tts.speak" }),
    );
    expect(harnesses[1]!.sent).toContainEqual(
      expect.objectContaining({ epoch: 21, speakerId: 4, type: "tts.speak" }),
    );

    await controller.dispose();
  });

  it("reloads worker for cross-model audition without activating a call and skips cancelled delayed speak", async () => {
    const dir = await mkdtemp(path.join(os.tmpdir(), "aster-voice-ctrl-"));
    tempDirs.push(dir);
    const modelsRoot = path.join(dir, "voice-models");
    await seedInstalledModels(modelsRoot);

    const harnesses: ReturnType<typeof createFakeWorkerHarness>[] = [];
    const controller = new VoiceRuntimeController({
      createWorker: () => {
        const harness = createFakeWorkerHarness();
        harnesses.push(harness);
        return harness.worker;
      },
      modelsRootPath: modelsRoot,
      supported: true,
      voiceConfiguration: new VoiceConfigurationStore(new SettingsJsoncFile(path.join(dir, "config.jsonc"))),
    });

    await controller.warmUp();
    expect(controller.getStatus().ttsLoadedModelId).toBe("vits-melo-tts-zh-en");

    // Cross-model audition loads vits-zh-ll temporarily while keeping sessionActive = false.
    await controller.speak({ epoch: 30, sequence: 0, text: "跨模型试听", voiceId: "vits-ll-3" });
    expect(harnesses).toHaveLength(2);
    expect(controller.getStatus().sessionActive).toBe(false);
    expect(controller.getStatus().ttsLoadedModelId).toBe("vits-zh-ll");
    expect(harnesses[1]!.sent).toContainEqual(
      expect.objectContaining({ epoch: 30, speakerId: 3, type: "tts.speak" }),
    );

    // Starting a real call switches back to configured activeTtsModelId ("vits-melo-tts-zh-en").
    const callStatus = await controller.startSession();
    expect(harnesses).toHaveLength(3);
    expect(callStatus.sessionActive).toBe(true);
    expect(callStatus.ttsLoadedModelId).toBe("vits-melo-tts-zh-en");

    // If cancelTts arrives while speak() awaits a model reload, stale tts.speak is not sent.
    const pendingSpeak = controller.speak({ epoch: 40, sequence: 0, text: "将被取消", voiceId: "vits-ll-2" });
    controller.cancelTts({ epoch: 41 });
    await pendingSpeak;
    expect(harnesses).toHaveLength(4);
    expect(harnesses[3]!.sent.some((msg) => msg.type === "tts.speak" && msg.epoch === 40)).toBe(false);

    await controller.dispose();
  });

  it("activates custom imported TTS models, resolves discovered speakerIds, and dispatches speak payloads", async () => {
    const dir = await mkdtemp(path.join(os.tmpdir(), "aster-voice-ctrl-"));
    tempDirs.push(dir);
    const modelsRoot = path.join(dir, "voice-models");
    const customDir = path.join(dir, "custom-vits-bundle");
    await mkdir(customDir, { recursive: true });
    await writeFile(path.join(customDir, "model.onnx"), "custom-weights");
    await writeFile(path.join(customDir, "tokens.txt"), "tok");
    await writeFile(path.join(customDir, "lexicon.txt"), "lex");
    await writeFile(path.join(customDir, "speakers.json"), JSON.stringify({ speakers: { hero: 0, narrator: 1 } }));

    const harnesses: ReturnType<typeof createFakeWorkerHarness>[] = [];
    const controller = new VoiceRuntimeController({
      createWorker: () => {
        const harness = createFakeWorkerHarness();
        harnesses.push(harness);
        return harness.worker;
      },
      modelsRootPath: modelsRoot,
      supported: true,
      voiceConfiguration: new VoiceConfigurationStore(new SettingsJsoncFile(path.join(dir, "config.jsonc"))),
    });

    const nextStatus = await controller.importCustomLocalModel(
      { engine: "auto", kind: "tts", name: "Custom Bilingual", sourceMode: "directory" },
      customDir,
    );
    const customModel = nextStatus.models.find((entry) => entry.source === "custom");
    expect(customModel).toBeDefined();
    expect(controller.getConfiguration().activeTtsModelId).toBe(customModel!.id);

    const secondVoice = customModel!.voices[1]!;
    await controller.speak({ epoch: 50, sequence: 0, text: "自定义音色测试", voiceId: secondVoice.id });
    expect(harnesses[0]!.sent).toContainEqual(
      expect.objectContaining({ epoch: 50, speakerId: 1, type: "tts.speak" }),
    );

    await controller.dispose();
  });

  it("supports custom imported kokoro bundles with espeak-ng-data and US/ZH lexicon merging", async () => {
    const dir = await mkdtemp(path.join(os.tmpdir(), "aster-voice-kokoro-"));
    tempDirs.push(dir);
    const modelsRoot = path.join(dir, "voice-models");
    const kokoroSourceDir = path.join(dir, "custom-kokoro-source");
    await mkdir(path.join(kokoroSourceDir, "espeak-ng-data"), { recursive: true });
    await writeFile(path.join(kokoroSourceDir, "model.int8.onnx"), "kokoro");
    await writeFile(path.join(kokoroSourceDir, "voices.bin"), "voices");
    await writeFile(path.join(kokoroSourceDir, "tokens.txt"), "tok");
    await writeFile(path.join(kokoroSourceDir, "lexicon-us-en.txt"), "us");
    await writeFile(path.join(kokoroSourceDir, "lexicon-gb-en.txt"), "gb");
    await writeFile(path.join(kokoroSourceDir, "lexicon-zh.txt"), "zh");

    const harnesses: ReturnType<typeof createFakeWorkerHarness>[] = [];
    const controller = new VoiceRuntimeController({
      createWorker: () => {
        const harness = createFakeWorkerHarness();
        harnesses.push(harness);
        return harness.worker;
      },
      modelsRootPath: modelsRoot,
      supported: true,
      voiceConfiguration: new VoiceConfigurationStore(new SettingsJsoncFile(path.join(dir, "config.jsonc"))),
    });

    await controller.importCustomLocalModel(
      { engine: "auto", kind: "tts", name: "Custom Kokoro", sourceMode: "directory" },
      kokoroSourceDir,
    );
    await controller.warmUp();
    const initMsg = harnesses[0]!.sent.find((msg) => msg.type === "init");
    expect(initMsg?.type === "init" ? initMsg.payload.tts?.kind : undefined).toBe("kokoro");
    if (initMsg?.type === "init" && initMsg.payload.tts?.kind === "kokoro") {
      expect(initMsg.payload.tts.dataDir).toContain("espeak-ng-data");
      expect(initMsg.payload.tts.lexicon).toContain("lexicon-us-en.txt");
      expect(initMsg.payload.tts.lexicon).toContain("lexicon-zh.txt");
      expect(initMsg.payload.tts.lexicon).not.toContain("lexicon-gb-en.txt");
    }

    await controller.dispose();
  });

  it("safely falls back when stored settings reference a removed built-in model ID", async () => {
    const dir = await mkdtemp(path.join(os.tmpdir(), "aster-voice-stale-"));
    tempDirs.push(dir);
    const modelsRoot = path.join(dir, "voice-models");
    const configPath = path.join(dir, "config.jsonc");
    await writeFile(
      configPath,
      JSON.stringify({
        version: 1,
        voice: {
          activeSttModelId: "sense-voice-small-int8",
          activeTtsModelId: "kokoro-int8-multi-lang-v1_1",
          activeVoiceId: "kokoro-zf-warm",
          version: 1,
        },
      }),
    );

    const controller = new VoiceRuntimeController({
      createWorker: () => createFakeWorkerHarness().worker,
      modelsRootPath: modelsRoot,
      supported: true,
      voiceConfiguration: new VoiceConfigurationStore(new SettingsJsoncFile(configPath)),
    });

    expect(controller.getConfiguration()).toMatchObject({
      activeTtsModelId: "matcha-icefall-zh-en",
      activeVoiceId: "matcha-zh-en",
    });

    await controller.dispose();
  });

  it("defaults to matcha-icefall-zh-en when installed and forwards acousticModel, vocoder, ruleFsts, and merged lexicons", async () => {
    const dir = await mkdtemp(path.join(os.tmpdir(), "aster-voice-matcha-"));
    tempDirs.push(dir);
    const modelsRoot = path.join(dir, "voice-models");
    await mkdir(path.join(modelsRoot, "silero-vad"), { recursive: true });
    await writeFile(path.join(modelsRoot, "silero-vad", "silero_vad.onnx"), "vad");
    await mkdir(path.join(modelsRoot, "sense-voice-small-int8"), { recursive: true });
    await writeFile(path.join(modelsRoot, "sense-voice-small-int8", "model.int8.onnx"), "stt");
    await writeFile(path.join(modelsRoot, "sense-voice-small-int8", "tokens.txt"), "tok");

    const matchaDir = path.join(modelsRoot, "matcha-icefall-zh-en", "matcha-icefall-zh-en");
    await mkdir(matchaDir, { recursive: true });
    await writeFile(path.join(matchaDir, "model-steps-3.onnx"), "acoustic");
    await writeFile(path.join(matchaDir, "vocos-16khz-univ.onnx"), "vocoder");
    await writeFile(path.join(matchaDir, "tokens.txt"), "tok");
    await writeFile(path.join(matchaDir, "lexicon.txt"), "zh");
    await writeFile(path.join(matchaDir, "lexicon-us-en.txt"), "us");
    await writeFile(path.join(matchaDir, "date-zh.fst"), "fst");

    const harnesses: ReturnType<typeof createFakeWorkerHarness>[] = [];
    const controller = new VoiceRuntimeController({
      createWorker: () => {
        const harness = createFakeWorkerHarness();
        harnesses.push(harness);
        return harness.worker;
      },
      modelsRootPath: modelsRoot,
      supported: true,
      voiceConfiguration: new VoiceConfigurationStore(new SettingsJsoncFile(path.join(dir, "config.jsonc"))),
    });

    expect(controller.getConfiguration()).toMatchObject({
      activeSttModelId: "sense-voice-small-int8",
      activeTtsModelId: "matcha-icefall-zh-en",
      activeVoiceId: "matcha-zh-en",
    });

    await controller.warmUp();
    const initMsg = harnesses[0]!.sent.find((msg) => msg.type === "init");
    expect(initMsg?.type === "init" ? initMsg.payload.tts?.kind : undefined).toBe("matcha");
    if (initMsg?.type === "init" && initMsg.payload.tts?.kind === "matcha") {
      expect(initMsg.payload.tts.acousticModelPath).toBe(path.join(matchaDir, "model-steps-3.onnx"));
      expect(initMsg.payload.tts.vocoderPath).toBe(path.join(matchaDir, "vocos-16khz-univ.onnx"));
      expect(initMsg.payload.tts.ruleFsts).toContain("date-zh.fst");
      expect(initMsg.payload.tts.lexicon).toContain("lexicon-us-en.txt");
      expect(initMsg.payload.tts.lexicon).toContain("lexicon.txt");
    }

    await controller.dispose();
  });

  it("runs online STT + online TTS with zero local models via internal RMS VAD", async () => {
    const dir = await makeRoot();
    const providerId = "11111111-1111-4111-8111-111111111111";
    const sttCfg: ModelConfiguration = {
      apiFormat: "openai-chat-completions",
      apiKey: "online-key",
      authentication: { type: "api-key" },
      baseUrl: "https://voice.example.test/v1",
      modelId: "FunAudioLLM/SenseVoiceSmall",
      modelType: "stt",
      reasoningOptions: [],
    };
    const ttsCfg: ModelConfiguration = {
      ...sttCfg,
      modelId: "FunAudioLLM/CosyVoice2-0.5B",
      modelType: "tts",
    };

    const pcmReply = Buffer.alloc(4_800, 1);
    const fetcher = vi.fn<typeof fetch>()
      .mockResolvedValueOnce(new Response(JSON.stringify({ text: "在线语音识别成功" }), {
        headers: { "Content-Type": "application/json" },
        status: 200,
      }))
      .mockResolvedValueOnce(new Response(new Uint8Array(encodePcm16ToWav(pcmReply, 16_000)), {
        headers: { "Content-Type": "audio/wav" },
        status: 200,
      }));

    let workerSpawnCount = 0;
    const controller = new VoiceRuntimeController({
      createWorker: () => {
        workerSpawnCount += 1;
        return createFakeWorkerHarness().worker;
      },
      modelCredentials: {
        getConfiguration: (_pid, mid) => (mid === sttCfg.modelId ? sttCfg : ttsCfg),
        getStatus: () => ({
          baseUrl: sttCfg.baseUrl,
          configured: true,
          modelId: null,
          models: [],
          providerId,
          recentSelection: null,
          supportsStreaming: true,
          supportsTools: true,
        }),
      },
      modelsRootPath: path.join(dir, "voice-models"),
      onlineAdapter: new OnlineVoiceAdapter(fetcher),
      supported: true,
      voiceConfiguration: new VoiceConfigurationStore(new SettingsJsoncFile(path.join(dir, "config.jsonc"))),
    });

    await controller.saveConfiguration({
      ...DEFAULT_VOICE_CONFIGURATION,
      onlineSttModel: { modelId: sttCfg.modelId, providerId },
      onlineTtsModel: { modelId: ttsCfg.modelId, providerId },
      onlineTtsVoice: "coral",
      sttMode: "online",
      turnPauseMs: 500,
      ttsMode: "online",
    });

    const events: VoiceEvent[] = [];
    controller.onEvent((event) => events.push(event));

    const status = await controller.startSession();
    expect(status.sessionActive).toBe(true);
    expect(status.sttReady).toBe(true);
    expect(status.ttsReady).toBe(true);
    expect(workerSpawnCount).toBe(0);
    expect(controller.describeSelectedVoice()).toContain("coral");

    // Push voiced audio frames + trailing silence to trigger internal RMS VAD -> online STT.
    const speech = Buffer.alloc(16_000);
    for (let i = 0; i < speech.length / 2; i += 1) {
      speech.writeInt16LE(Math.round(0.25 * Math.sin(i / 4) * 32_767), i * 2);
    }
    const silence = Buffer.alloc(16_000);
    controller.pushAudio({ pcm16Base64: speech.toString("base64"), sampleRate: 16_000 });
    controller.pushAudio({ pcm16Base64: silence.toString("base64"), sampleRate: 16_000 });
    controller.flushUtterance();

    await vi.waitFor(() => {
      expect(events.some((event) => event.type === "stt.final" && event.text === "在线语音识别成功")).toBe(true);
    });

    await controller.speak({ epoch: 1, sequence: 0, text: "在线播报测试", voiceId: "coral" });
    expect(events.some((event) => event.type === "tts.audio" && event.sampleRate === 16_000)).toBe(true);
    expect(events.some((event) => event.type === "tts.done")).toBe(true);

    await controller.dispose();
  });

  it("relays local Silero VAD segments to online STT when local VAD is installed", async () => {
    const dir = await makeRoot();
    const modelsRoot = path.join(dir, "voice-models");
    await seedInstalledModels(modelsRoot);
    const providerId = "11111111-1111-4111-8111-111111111111";
    const sttCfg: ModelConfiguration = {
      apiFormat: "openai-chat-completions",
      apiKey: "online-key",
      authentication: { type: "api-key" },
      baseUrl: "https://voice.example.test/v1",
      modelId: "whisper-1",
      modelType: "stt",
      reasoningOptions: [],
    };
    const fetcher = vi.fn<typeof fetch>().mockResolvedValueOnce(
      new Response(JSON.stringify({ text: "Silero VAD 接力识别" }), {
        headers: { "Content-Type": "application/json" },
        status: 200,
      }),
    );

    const harnesses: ReturnType<typeof createFakeWorkerHarness>[] = [];
    const controller = new VoiceRuntimeController({
      createWorker: () => {
        const harness = createFakeWorkerHarness();
        harnesses.push(harness);
        return harness.worker;
      },
      modelCredentials: {
        getConfiguration: () => sttCfg,
        getStatus: () => ({
          baseUrl: sttCfg.baseUrl,
          configured: true,
          modelId: null,
          models: [],
          providerId,
          recentSelection: null,
          supportsStreaming: true,
          supportsTools: true,
        }),
      },
      modelsRootPath: modelsRoot,
      onlineAdapter: new OnlineVoiceAdapter(fetcher),
      supported: true,
      voiceConfiguration: new VoiceConfigurationStore(new SettingsJsoncFile(path.join(dir, "config.jsonc"))),
    });

    await controller.saveConfiguration({
      ...DEFAULT_VOICE_CONFIGURATION,
      onlineSttModel: { modelId: "whisper-1", providerId },
      sttMode: "online",
      turnPauseMs: 500,
      ttsMode: "local",
    });

    const events: VoiceEvent[] = [];
    controller.onEvent((event) => events.push(event));

    await controller.startSession();
    const initMsg = harnesses[0]!.sent.find((msg) => msg.type === "init");
    expect(initMsg?.type === "init" ? initMsg.payload.stt?.kind : undefined).toBe("vad-relay");
    expect(initMsg?.type === "init" ? initMsg.payload.tts?.kind : undefined).toBe("vits");

    harnesses[0]!.emitFromWorker({ timestampMs: 100, type: "vad.speech_started" });
    harnesses[0]!.emitFromWorker({ timestampMs: 400, type: "vad.speech_ended" });
    harnesses[0]!.emitFromWorker({
      pcm16Base64: Buffer.alloc(6_400, 1).toString("base64"),
      sampleRate: 16_000,
      type: "vad.segment",
    } as never);
    controller.flushUtterance();

    await vi.waitFor(() => {
      expect(events.some((event) => event.type === "stt.final" && event.text === "Silero VAD 接力识别")).toBe(true);
    });
    expect(events.some((event) => (event as { type: string }).type === "vad.segment")).toBe(false);

    await controller.dispose();
  });
});
