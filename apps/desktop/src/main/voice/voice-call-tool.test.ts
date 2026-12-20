import { mkdtemp, mkdir, rm, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { DEFAULT_VOICE_CONFIGURATION, type VoiceEvent } from "@agent/protocol";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { RuntimeToolContext } from "../agent/runtime-tool-context.js";
import type { ModelConfiguration } from "@agent/core";
import { SettingsJsoncFile } from "../settings/settings-jsonc-file.js";
import { VoiceConfigurationStore } from "../settings/voice-configuration-store.js";
import { createVoiceCallToolPlugin } from "./voice-call-tool.js";
import { VoiceRuntimeController, type VoiceWorkerHandle } from "./voice-runtime-controller.js";
import type { VoiceWorkerResponse } from "./voice-worker-protocol.js";

function createFakeWorker(): VoiceWorkerHandle {
  const msgListeners = new Set<(msg: VoiceWorkerResponse) => void>();
  const exitListeners = new Set<(code: number | null) => void>();
  return {
    kill: () => undefined,
    onExit: (listener) => {
      exitListeners.add(listener);
      return () => exitListeners.delete(listener);
    },
    onMessage: (listener) => {
      msgListeners.add(listener);
      return () => msgListeners.delete(listener);
    },
    send: (msg) => {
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
}

function createToolContext(conversationId: string): RuntimeToolContext {
  return {
    configuration: {
      apiFormat: "openai-responses",
      apiKey: "test-key",
      baseUrl: "https://api.example.com",
      contextWindow: 128_000,
      modelId: "test-model",
      reasoningOptions: [],
    },
    contextCompressionConfiguration: {
      mode: "percentage",
      percentageThreshold: 80,
      tokenThreshold: 80_000,
    },
    conversationId,
    emit: () => undefined,
    onTaskListChanged: () => undefined,
    operationOwner: {
      conversationId,
      conversationTitle: "语音测试对话",
      runId: "run-1",
    },
    permissionMode: "full_access",
    projectId: undefined,
    providerId: "test-provider",
    reasoning: undefined,
    runId: "run-1",
    signal: new AbortController().signal,
  };
}

function parseToolValue(content: string): Record<string, unknown> {
  return (JSON.parse(content) as { value: Record<string, unknown> }).value;
}

describe("voice_call built-in tool", () => {
  const tempDirs: string[] = [];

  afterEach(async () => {
    await Promise.all(tempDirs.map((dir) => rm(dir, { force: true, recursive: true })));
    tempDirs.length = 0;
  });

  it("does not inspect installed model files when listing voice tools", async () => {
    const dir = await mkdtemp(path.join(os.tmpdir(), "aster-voice-discovery-"));
    tempDirs.push(dir);
    const voiceConfiguration = new VoiceConfigurationStore(new SettingsJsoncFile(path.join(dir, "config.jsonc")));
    for (const supported of [true, false]) {
      const controller = new VoiceRuntimeController({
        createWorker: createFakeWorker, modelsRootPath: path.join(dir, "voice-models"), supported, voiceConfiguration,
      });
      const status = vi.spyOn(controller, "getStatus");
      const inventory = vi.spyOn(controller, "getConfiguration");
      const plugin = createVoiceCallToolPlugin(controller);
      for (let i = 0; i < 10; i++) expect(plugin.isAvailable?.({ projectId: undefined })).toBe(supported);
      expect(status).not.toHaveBeenCalled();
      expect(inventory).not.toHaveBeenCalled();
      await controller.dispose();
    }
  });

  it("reports missing STT gracefully and starts / hangs up calls cleanly when models exist", async () => {
    const dir = await mkdtemp(path.join(os.tmpdir(), "aster-voice-call-tool-"));
    tempDirs.push(dir);
    const modelsRoot = path.join(dir, "voice-models");
    const controller = new VoiceRuntimeController({
      createWorker: createFakeWorker,
      modelsRootPath: modelsRoot,
      supported: true,
      voiceConfiguration: new VoiceConfigurationStore(new SettingsJsoncFile(path.join(dir, "config.jsonc"))),
    });
    const events: VoiceEvent[] = [];
    controller.onEvent((event) => events.push(event));

    const plugin = createVoiceCallToolPlugin(controller);
    const ctx = createToolContext("conv-voice-1");

    const statusBefore = await plugin.execute({
      context: ctx,
      rawArguments: JSON.stringify({ action: "status" }),
      toolName: "voice_call",
    });
    expect(statusBefore.kind).toBe("completed");
    expect(statusBefore.isError).toBe(false);
    expect(parseToolValue(statusBefore.content)).toMatchObject({
      sessionActive: false,
      sttInstalled: false,
      supported: true,
    });

    const missingStart = await plugin.execute({
      context: ctx,
      rawArguments: JSON.stringify({ action: "start" }),
      toolName: "voice_call",
    });
    expect(parseToolValue(missingStart.content)).toMatchObject({
      action: "start",
      ok: false,
      reason: "stt_not_installed",
    });

    // Seed STT and TTS models on disk.
    await mkdir(path.join(modelsRoot, "sense-voice-small-int8"), { recursive: true });
    await writeFile(path.join(modelsRoot, "sense-voice-small-int8", "model.int8.onnx"), "stt");
    await writeFile(path.join(modelsRoot, "sense-voice-small-int8", "tokens.txt"), "tok");
    await mkdir(path.join(modelsRoot, "vits-melo-tts-zh-en"), { recursive: true });
    await writeFile(path.join(modelsRoot, "vits-melo-tts-zh-en", "model.onnx"), "tts");
    await writeFile(path.join(modelsRoot, "vits-melo-tts-zh-en", "tokens.txt"), "tok");
    await writeFile(path.join(modelsRoot, "vits-melo-tts-zh-en", "lexicon.txt"), "lex");

    const started = await plugin.execute({
      context: ctx,
      rawArguments: JSON.stringify({ action: "start", reason: "用户请求语音通话" }),
      toolName: "voice_call",
    });
    expect(parseToolValue(started.content)).toMatchObject({
      action: "start",
      hasTts: true,
      ok: true,
      sessionActive: true,
    });
    expect(controller.getStatus().sessionActive).toBe(true);
    expect(events).toContainEqual({
      action: "start",
      conversationId: "conv-voice-1",
      type: "call.requested",
    });

    const hungUp = await plugin.execute({
      context: ctx,
      rawArguments: JSON.stringify({ action: "hang_up", reason: "用户说挂断" }),
      toolName: "voice_call",
    });
    expect(parseToolValue(hungUp.content)).toMatchObject({
      action: "hang_up",
      ok: true,
      sessionActive: false,
    });
    expect(controller.getStatus().sessionActive).toBe(false);
    expect(events).toContainEqual({
      action: "hang_up",
      conversationId: "conv-voice-1",
      type: "call.requested",
    });

    await controller.dispose();
  });

  it("supports online STT/TTS models without requiring local models or local engine support", async () => {
    const dir = await mkdtemp(path.join(os.tmpdir(), "aster-voice-online-tool-"));
    tempDirs.push(dir);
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
    const ttsCfg: ModelConfiguration = {
      apiFormat: "openai-chat-completions",
      apiKey: "online-key",
      authentication: { type: "api-key" },
      baseUrl: "https://voice.example.test/v1",
      modelId: "gpt-4o-mini-tts",
      modelType: "tts",
      reasoningOptions: [],
    };
    const controller = new VoiceRuntimeController({
      createWorker: createFakeWorker,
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
      supported: false,
      voiceConfiguration: new VoiceConfigurationStore(new SettingsJsoncFile(path.join(dir, "config.jsonc"))),
    });
    await controller.saveConfiguration({
      ...DEFAULT_VOICE_CONFIGURATION,
      onlineSttModel: { modelId: sttCfg.modelId, providerId },
      onlineTtsModel: { modelId: ttsCfg.modelId, providerId },
      onlineTtsVoice: "coral",
      sttMode: "online",
      ttsMode: "online",
    });

    const events: VoiceEvent[] = [];
    controller.onEvent((event) => events.push(event));

    const plugin = createVoiceCallToolPlugin(controller);
    expect(plugin.isAvailable?.({ projectId: undefined })).toBe(true);
    const ctx = createToolContext("conv-voice-online");

    const statusResult = await plugin.execute({
      context: ctx,
      rawArguments: JSON.stringify({ action: "status" }),
      toolName: "voice_call",
    });
    expect(parseToolValue(statusResult.content)).toMatchObject({
      sttInstalled: true,
      sttMode: "online",
      sttReady: true,
      ttsInstalled: true,
      ttsMode: "online",
      ttsReady: true,
    });

    const started = await plugin.execute({
      context: ctx,
      rawArguments: JSON.stringify({ action: "start" }),
      toolName: "voice_call",
    });
    expect(parseToolValue(started.content)).toMatchObject({
      action: "start",
      hasTts: true,
      ok: true,
      sessionActive: true,
    });
    expect(events).toContainEqual({
      action: "start",
      conversationId: "conv-voice-online",
      type: "call.requested",
    });

    await controller.dispose();
  });
});
