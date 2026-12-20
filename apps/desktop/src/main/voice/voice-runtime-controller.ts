import { fork } from "node:child_process";
import { existsSync } from "node:fs";
import path from "node:path";
import { pairedPiperEnglish, PIPER_PAIR_ID } from "./piper-voice-pair.js";
import { streamVoxPython } from "./streamvox-runtime.js";
import { fileURLToPath } from "node:url";
import {
  DEFAULT_VOICE_CONFIGURATION,
  isSpeechToTextModel,
  isTextToSpeechModel,
  type VoiceAudioChunkInput,
  type VoiceCancelTtsInput,
  type VoiceConfiguration,
  type VoiceCustomModelImportInput,
  type VoiceEvent,
  type VoiceModelId,
  type VoiceOnlineModelRef,
  type VoiceRuntimeStatus,
  type VoiceSpeakInput,
} from "@agent/protocol";
import type { ModelConfiguration } from "@agent/core";
import type { ModelCredentialStore } from "../model/model-credential-store.js";
import { VoiceConfigurationStore } from "../settings/voice-configuration-store.js";
import { terminateProcessTree } from "../tools/terminate-process-tree.js";
import { unpackedExecutablePath } from "../tools/bundled-executable-path.js";
import { OnlineVoiceAdapter, OnlineVoiceSession } from "./online-voice-adapter.js";
import { VCTK_PAIR_IDS } from "./vits-voice-pairs.js";
import { inferSpecEngine } from "./voice-model-catalog.js";
import { VoiceModelManager, type VoiceModelManagerOptions } from "./voice-model-manager.js";
import type {
  VoiceWorkerInitPayload,
  VoiceWorkerRequest,
  VoiceWorkerResponse,
} from "./voice-worker-protocol.js";

export type VoiceWorkerHandle = {
  send(message: VoiceWorkerRequest): boolean;
  onMessage(listener: (message: VoiceWorkerResponse) => void): () => void;
  onExit(listener: (code: number | null) => void): () => void;
  kill(): void | Promise<void>;
};

type VoiceRuntimeControllerOptions = {
  modelsRootPath: string;
  voiceConfiguration: VoiceConfigurationStore;
  modelCredentials?: Pick<ModelCredentialStore, "getConfiguration" | "getStatus">;
  onlineAdapter?: OnlineVoiceAdapter;
  modelManagerOptions?: VoiceModelManagerOptions;
  createWorker?: () => VoiceWorkerHandle;
  supported?: boolean;
};

const IDLE_WORKER_KEEP_ALIVE_MS = 15 * 60 * 1_000;

function defaultWorkerScriptPath(): string {
  const currentDir = typeof __dirname === "string"
    ? __dirname
    : path.dirname(fileURLToPath(import.meta.url));
  const candidates = [
    path.join(currentDir, "voice-worker.cjs"),
    path.resolve(currentDir, "../../../dist/main/voice-worker.cjs"),
  ];
  const matched = candidates.find((candidate) => existsSync(candidate)) ?? candidates[0]!;
  return unpackedExecutablePath(matched);
}

function createNodeWorkerHandle(): VoiceWorkerHandle {
  const child = fork(defaultWorkerScriptPath(), [], {
    env: { ...process.env, ELECTRON_RUN_AS_NODE: "1" },
    stdio: ["ignore", "pipe", "pipe", "ipc"],
  });
  child.stdout?.resume();
  child.on("error", (error) => console.warn("[voice-worker]", error.message));
  child.stderr?.on("data", (chunk: Buffer) => {
    const text = chunk.toString("utf8").trim();
    if (text.length > 0) console.warn(`[voice-worker] ${text}`);
  });
  return {
    kill: () => new Promise<void>(resolve => {
      if (!child.pid || child.exitCode !== null || child.signalCode !== null) { resolve(); return; }
      // Give the worker time to close its local TTS server and free mapped model files.
      const timer = setTimeout(() => {
        if (child.exitCode !== null || child.signalCode !== null || !child.pid) return;
        if (process.platform === "win32") void terminateProcessTree(child.pid).catch(() => child.kill());
        else child.kill();
      }, 1_500);
      timer.unref();
      child.once("close", () => { clearTimeout(timer); resolve(); });
    }),
    onExit: (listener) => {
      const handle = (code: number | null): void => listener(code);
      child.on("close", handle);
      return () => child.removeListener("close", handle);
    },
    onMessage: (listener) => {
      const handle = (message: unknown): void => {
        if (message && typeof message === "object") listener(message as VoiceWorkerResponse);
      };
      child.on("message", handle);
      return () => child.removeListener("message", handle);
    },
    send: (message) => {
      if (!child.connected) return false;
      child.send(message, (error) => {
        if (error && child.connected) child.disconnect();
      });
      return true;
    },
  };
}

export class VoiceRuntimeController {
  private readonly modelManager: VoiceModelManager;
  private readonly onlineSession: OnlineVoiceSession;
  private readonly listeners = new Set<(event: VoiceEvent) => void>();
  private readonly createWorker: () => VoiceWorkerHandle;
  private readonly supported: boolean;
  private worker: VoiceWorkerHandle | null = null;
  private sessionActive = false;
  private sttLoadedModelId: VoiceModelId | null = null;
  private ttsLoadedModelId: VoiceModelId | null = null;
  private vadLoaded = false;
  private engineError: string | null = null;
  private initRequestId = 0;
  private lastInitSignature: string | null = null;
  private initPromise: Promise<void> | null = null;
  private initPromiseSignature: string | null = null;
  private idleTerminateTimer: ReturnType<typeof setTimeout> | null = null;
  private cancelRequestSeq = 0;

  public constructor(private readonly options: VoiceRuntimeControllerOptions) {
    this.modelManager = new VoiceModelManager(options.modelsRootPath, options.modelManagerOptions);
    this.onlineSession = new OnlineVoiceSession(
      options.onlineAdapter ?? new OnlineVoiceAdapter(),
      (event) => this.emit(event),
    );
    this.createWorker = options.createWorker ?? createNodeWorkerHandle;
    this.supported = options.supported ?? process.platform === "win32";
  }

  public onEvent(listener: (event: VoiceEvent) => void): () => void {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  }

  public getConfiguration(): VoiceConfiguration {
    return this.resolveEffectiveConfiguration(this.options.voiceConfiguration.getConfiguration());
  }

  public describeSelectedVoice(): string {
    const config = this.getConfiguration();
    if (config.ttsMode === "online") {
      const onlineCfg = this.resolveOnlineModelConfig(config.onlineTtsModel, "tts");
      const modelLabel = onlineCfg?.modelId ?? config.onlineTtsModel?.modelId ?? "未选择在线模型";
      return `当前播报音色：在线音色 ${config.onlineTtsVoice}（${modelLabel}），语速 ${config.speechSpeed} 倍。`;
    }
    const preset = this.modelManager.findVoicePreset(config.activeVoiceId, config.activeTtsModelId);
    return `当前播报音色：${preset.name}（${config.activeTtsModelId}），语速 ${config.speechSpeed} 倍。`;
  }

  public async saveConfiguration(input: VoiceConfiguration): Promise<VoiceConfiguration> {
    const previous = this.getConfiguration();
    const saved = this.options.voiceConfiguration.saveConfiguration(input);
    const effective = this.resolveEffectiveConfiguration(saved);
    this.emit({ configuration: effective, type: "configuration.updated" });
    const sttInstalled = this.modelManager.resolveModelFiles(effective.activeSttModelId) !== null;
    const ttsInstalled = this.modelManager.resolveModelFiles(effective.activeTtsModelId) !== null;
    const payload = this.buildInitPayload();
    const onlineChanged =
      previous.sttMode !== effective.sttMode ||
      previous.ttsMode !== effective.ttsMode ||
      previous.onlineSttModel?.providerId !== effective.onlineSttModel?.providerId ||
      previous.onlineSttModel?.modelId !== effective.onlineSttModel?.modelId ||
      previous.onlineTtsModel?.providerId !== effective.onlineTtsModel?.providerId ||
      previous.onlineTtsModel?.modelId !== effective.onlineTtsModel?.modelId ||
      previous.onlineTtsVoice !== effective.onlineTtsVoice ||
      previous.recognitionLanguage !== effective.recognitionLanguage ||
      previous.turnPauseMs !== effective.turnPauseMs;
    const modelChanged =
      onlineChanged ||
      previous.activeSttModelId !== effective.activeSttModelId ||
      previous.activeTtsModelId !== effective.activeTtsModelId ||
      previous.vadThreshold !== effective.vadThreshold ||
      previous.minSilenceDurationMs !== effective.minSilenceDurationMs ||
      (this.sessionActive && (
        (effective.sttMode === "local" && sttInstalled && this.sttLoadedModelId !== effective.activeSttModelId) ||
        (effective.ttsMode === "local" && ttsInstalled && this.ttsLoadedModelId !== effective.activeTtsModelId)
      ));
    if (this.sessionActive && (modelChanged || this.isWorkerConfigStale(payload))) {
      await this.startSession();
    } else if ((this.worker !== null || this.initPromise !== null) && (modelChanged || this.isWorkerConfigStale(payload))) {
      if (payload.stt === null && payload.tts === null) {
        await this.terminateWorker();
      } else {
        this.clearIdleTerminateTimer();
        await this.ensureWorkerInitialized(payload).catch(() => undefined);
        if (!this.sessionActive && this.worker !== null) {
          this.scheduleIdleTerminate();
        }
      }
    }
    return effective;
  }

  /** Tool discovery never needs a local model inventory. Online-only hosts
   * still check the current selection and credentials on each lookup. */
  public isCallToolAvailable(): boolean {
    if (this.supported) return true;
    const config = this.options.voiceConfiguration.getConfiguration();
    return (config.sttMode === "online" && this.resolveOnlineModelConfig(config.onlineSttModel, "stt") !== null)
      || (config.ttsMode === "online" && this.resolveOnlineModelConfig(config.onlineTtsModel, "tts") !== null);
  }

  public getStatus(): VoiceRuntimeStatus {
    const config = this.getConfiguration();
    const localSttInstalled = this.modelManager.resolveModelFiles(config.activeSttModelId) !== null;
    const localTtsInstalled = this.modelManager.resolveModelFiles(config.activeTtsModelId) !== null;
    const sttReady = config.sttMode === "online"
      ? this.resolveOnlineModelConfig(config.onlineSttModel, "stt") !== null
      : this.supported && localSttInstalled;
    const ttsReady = config.ttsMode === "online"
      ? this.resolveOnlineModelConfig(config.onlineTtsModel, "tts") !== null
      : this.supported && localTtsInstalled;
    return {
      engineAvailable: this.supported,
      engineError: this.engineError,
      models: this.modelManager.listModels(),
      sessionActive: this.sessionActive,
      sttLoadedModelId: this.sttLoadedModelId,
      sttReady,
      supported: this.supported,
      ttsLoadedModelId: this.ttsLoadedModelId,
      ttsReady,
      vadLoaded: this.vadLoaded,
    };
  }

  public async downloadModel(modelId: VoiceModelId): Promise<VoiceRuntimeStatus> {
    await this.modelManager.downloadModel(modelId, (event) => this.emit(event));
    await this.syncActiveModelAfterInstall(modelId);
    return this.getStatus();
  }

  public async cancelDownload(modelId: VoiceModelId): Promise<VoiceRuntimeStatus> {
    await this.modelManager.cancelDownload(modelId);
    this.emit({ models: this.modelManager.listModels(), type: "models.updated" });
    return this.getStatus();
  }

  public async deleteModel(modelId: VoiceModelId): Promise<VoiceRuntimeStatus> {
    const isEnglishCompanion = this.ttsLoadedModelId === "vits-zh-ll" && ["vits-vctk-en", "vits-melo-tts-zh-en"].includes(modelId);
    if (isEnglishCompanion || this.sttLoadedModelId === modelId || this.ttsLoadedModelId === modelId || (modelId === "silero-vad" && this.vadLoaded)) {
      await this.terminateWorker();
    }
    await this.modelManager.deleteModel(modelId);
    this.emit({ models: this.modelManager.listModels(), type: "models.updated" });
    await this.syncActiveModelAfterDelete(modelId);
    return this.getStatus();
  }

  public async importLocalModel(modelId: VoiceModelId, sourcePath: string): Promise<VoiceRuntimeStatus> {
    await this.modelManager.importLocalModel(modelId, sourcePath);
    this.emit({ models: this.modelManager.listModels(), type: "models.updated" });
    await this.syncActiveModelAfterInstall(modelId);
    return this.getStatus();
  }

  public async importCustomLocalModel(
    input: VoiceCustomModelImportInput,
    sourcePath: string,
  ): Promise<VoiceRuntimeStatus> {
    const modelId = await this.modelManager.importCustomModel(input, sourcePath);
    this.emit({ models: this.modelManager.listModels(), type: "models.updated" });
    await this.syncActiveModelAfterInstall(modelId);
    return this.getStatus();
  }

  private isWorkerConfigStale(payload: VoiceWorkerInitPayload): boolean {
    const signature = JSON.stringify(payload);
    return this.lastInitSignature !== signature && this.initPromiseSignature !== signature;
  }

  private clearIdleTerminateTimer(): void {
    if (this.idleTerminateTimer !== null) {
      clearTimeout(this.idleTerminateTimer);
      this.idleTerminateTimer = null;
    }
  }

  private scheduleIdleTerminate(): void {
    this.clearIdleTerminateTimer();
    this.idleTerminateTimer = setTimeout(() => {
      this.idleTerminateTimer = null;
      if (!this.sessionActive) {
        void this.terminateWorker();
      }
    }, IDLE_WORKER_KEEP_ALIVE_MS);
    this.idleTerminateTimer.unref?.();
  }

  private terminateWorker(): Promise<void> {
    this.clearIdleTerminateTimer();
    const active = this.worker;
    this.worker = null;
    this.lastInitSignature = null;
    this.initPromise = null;
    this.initPromiseSignature = null;
    this.sessionActive = false;
    this.sttLoadedModelId = null;
    this.ttsLoadedModelId = null;
    this.vadLoaded = false;
    if (active !== null) {
      try {
        active.send({ type: "shutdown" });
      } catch {
        // Ignore broken IPC pipes while tearing down.
      }
      return Promise.resolve(active.kill());
    }
    return Promise.resolve();
  }

  private async ensureWorkerInitialized(payload: VoiceWorkerInitPayload): Promise<void> {
    const signature = JSON.stringify(payload);
    if (this.worker !== null && this.lastInitSignature === signature) {
      try {
        if (this.worker.send({ type: "reset" })) {
          return;
        }
      } catch {
        // Fall through to respawn a clean worker when IPC pipe breaks.
      }
    }
    if (this.initPromise !== null && this.initPromiseSignature === signature) {
      return this.initPromise;
    }

    void this.terminateWorker();
    const worker = this.createWorker();
    const requestId = ++this.initRequestId;
    this.worker = worker;
    this.engineError = null;

    const promise = new Promise<void>((resolve, reject) => {
      const disposeMsg = worker.onMessage((message) => {
        if (message.type === "initialized" && message.requestId === requestId) {
          if (this.worker !== worker) {
            disposeMsg();
            disposeExit();
            reject(new Error("语音引擎已切换。"));
            return;
          }
          this.sttLoadedModelId = message.sttLoadedModelId;
          this.ttsLoadedModelId = message.ttsLoadedModelId;
          this.vadLoaded = message.vadLoaded;
          this.lastInitSignature = signature;
          disposeExit();
          attachRuntimeListeners(worker);
          resolve();
        } else if (message.type === "init.error" && message.requestId === requestId) {
          if (this.worker === worker) {
            this.engineError = message.message;
            this.lastInitSignature = null;
            this.worker = null;
          }
          disposeMsg();
          disposeExit();
          void worker.kill();
          reject(new Error(message.message));
        }
      });
      const disposeExit = worker.onExit((code) => {
        disposeMsg();
        disposeExit();
        if (this.worker === worker) {
          this.worker = null;
          this.lastInitSignature = null;
          this.sessionActive = false;
        }
        reject(new Error(`本地语音引擎启动失败（退出码 ${code ?? "unknown"}）。`));
      });

      const attachRuntimeListeners = (activeWorker: VoiceWorkerHandle): void => {
        disposeMsg();
        activeWorker.onMessage((message) => {
          if (this.worker !== activeWorker) return;
          if (message.type === "initialized" || message.type === "init.error") return;
          if (message.type === "vad.segment") {
            this.onlineSession.handleExternalVadSegment(
              Buffer.from(message.pcm16Base64, "base64"),
              message.sampleRate,
            );
            return;
          }
          if (message.type === "vad.speech_started") {
            this.onlineSession.handleExternalVadStart();
          } else if (message.type === "vad.speech_ended") {
            this.onlineSession.handleExternalVadEnd();
          }
          this.emit(message);
        });
        activeWorker.onExit((code) => {
          if (this.worker === activeWorker) {
            this.worker = null;
            this.lastInitSignature = null;
            this.sessionActive = false;
            this.sttLoadedModelId = null;
            this.ttsLoadedModelId = null;
            this.vadLoaded = false;
            this.engineError = `本地语音引擎意外退出（退出码 ${code ?? "unknown"}），请重新试听或开启通话。`;
            this.emit({ type: "error", message: this.engineError });
          }
        });
      };

      worker.send({ payload, requestId, type: "init" });
    }).finally(() => {
      if (this.initPromise === promise) {
        this.initPromise = null;
        this.initPromiseSignature = null;
      }
    });

    this.initPromise = promise;
    this.initPromiseSignature = signature;
    return promise;
  }

  public async warmUp(): Promise<void> {
    if (!this.supported || this.sessionActive) return;
    const payload = this.buildInitPayload();
    if (payload.stt === null && payload.tts === null) return;
    this.clearIdleTerminateTimer();
    await this.ensureWorkerInitialized(payload);
    if (!this.sessionActive) {
      this.scheduleIdleTerminate();
    }
  }

  public async startSession(): Promise<VoiceRuntimeStatus> {
    const config = this.getConfiguration();
    const onlineSttConfig = config.sttMode === "online"
      ? this.resolveOnlineModelConfig(config.onlineSttModel, "stt")
      : null;
    if (config.sttMode === "online" && onlineSttConfig === null) {
      throw new Error("未选择可用的在线语音识别（STT）模型，请先在「设置 → 模型配置」添加并到「语音通话」选用。");
    }

    const payload = this.buildInitPayload();
    const hasOnlineTts = config.ttsMode === "online" && this.resolveOnlineModelConfig(config.onlineTtsModel, "tts") !== null;
    const hasLocalEngine = payload.stt !== null || payload.tts !== null;
    if (config.sttMode === "local" && !hasLocalEngine && !hasOnlineTts) {
      throw new Error(
        this.supported
          ? "尚未安装本地语音模型，请先在「设置 → 语音」下载语音识别或语音合成模型。"
          : "当前平台暂不支持本地语音引擎。",
      );
    }
    if (!this.supported) {
      if (config.sttMode === "local" || (config.ttsMode === "local" && payload.tts !== null)) {
        throw new Error("当前平台暂不支持本地语音引擎。");
      }
      payload.stt = null;
      payload.vadModelPath = null;
    }

    const willUseWorker = this.supported && (payload.stt !== null || payload.tts !== null);
    this.onlineSession.configure({
      minSilenceDurationMs: config.minSilenceDurationMs,
      recognitionLanguage: config.recognitionLanguage,
      sttConfig: onlineSttConfig,
      turnPauseMs: config.turnPauseMs,
      useInternalVad: onlineSttConfig !== null && !(willUseWorker && payload.stt?.kind === "vad-relay"),
      vadThreshold: config.vadThreshold,
    });

    this.clearIdleTerminateTimer();
    if (willUseWorker) {
      await this.ensureWorkerInitialized(payload);
    } else if (this.worker !== null) {
      await this.terminateWorker();
    }
    this.sessionActive = true;
    this.engineError = null;
    return this.getStatus();
  }

  public stopSession(): Promise<void> {
    this.cancelRequestSeq += 1;
    this.sessionActive = false;
    this.clearIdleTerminateTimer();
    this.onlineSession.reset();
    const active = this.worker;
    if (active !== null) {
      try {
        active.send({ type: "reset" });
      } catch {
        return this.terminateWorker();
      }
      this.scheduleIdleTerminate();
    }
    return Promise.resolve();
  }

  public requestCall(action: "start" | "hang_up", conversationId: string): void {
    this.emit({ action, conversationId, type: "call.requested" });
  }

  public pushAudio(input: VoiceAudioChunkInput): void {
    this.worker?.send({
      pcm16Base64: input.pcm16Base64,
      sampleRate: input.sampleRate,
      type: "audio",
    });
    if (this.getConfiguration().sttMode === "online") {
      this.onlineSession.pushPcm16(Buffer.from(input.pcm16Base64, "base64"));
    }
  }

  public flushUtterance(): void {
    this.worker?.send({ type: "flush" });
    this.onlineSession.flush();
  }

  public async speak(input: VoiceSpeakInput): Promise<void> {
    const config = this.getConfiguration();
    const requestedVoiceId = input.voiceId;
    const requestedPreset = requestedVoiceId === undefined
      ? null
      : this.modelManager.findVoicePreset(requestedVoiceId);
    const isInstalledLocalPreset =
      requestedPreset !== null &&
      requestedPreset.id === requestedVoiceId &&
      this.modelManager.resolveModelFiles(requestedPreset.modelId) !== null;

    if (config.ttsMode === "online" && !isInstalledLocalPreset) {
      const onlineTtsConfig = this.resolveOnlineModelConfig(config.onlineTtsModel, "tts");
      if (onlineTtsConfig === null) {
        throw new Error("未选择可用的在线语音合成（TTS）模型，请先在「设置 → 模型配置」添加并到「语音通话」选用。");
      }
      await this.onlineSession.speak(
        { epoch: input.epoch, sequence: input.sequence, text: input.text },
        onlineTtsConfig,
        requestedVoiceId ?? config.onlineTtsVoice,
        input.speed ?? config.speechSpeed,
      );
      return;
    }

    let targetTtsModelId: VoiceModelId = config.activeTtsModelId;
    if (isInstalledLocalPreset) {
      targetTtsModelId = requestedPreset.modelId;
    }

    const payload = this.buildInitPayload(targetTtsModelId);
    if (!this.sessionActive && this.isWorkerConfigStale(payload)) {
      // Standalone voice previews need only synthesis. An already warm full call engine is reusable.
      payload.stt = null;
      payload.vadModelPath = null;
    }
    const expectedSignature = JSON.stringify(payload);
    if (payload.tts === null) {
      throw new Error("当前未安装语音合成模型，请先在「设置 → 语音」下载音色模型。");
    }

    const pairedEnglish = payload.tts.kind === "vits" && payload.tts.modelId === "vits-vctk-en" && payload.tts.englishCompanion?.kind === "vctk";
    if (payload.tts.modelId === "vits-vctk-en" && !pairedEnglish && /\p{Script=Han}/u.test(input.text)) {
      throw new Error("VITS 英语需要搭配「VITS 中文多音色」朗读中文，请安装中文模型或选择中英音色。");
    }

    if (
      this.worker === null ||
      this.ttsLoadedModelId !== payload.tts.modelId ||
      this.lastInitSignature !== expectedSignature
    ) {
      const cancelSeqAtStart = this.cancelRequestSeq;
      this.clearIdleTerminateTimer();
      await this.ensureWorkerInitialized(payload);
      if (!this.sessionActive && this.worker !== null) {
        this.scheduleIdleTerminate();
      }
      if (this.cancelRequestSeq !== cancelSeqAtStart || this.ttsLoadedModelId !== payload.tts.modelId) {
        return;
      }
    }

    if (this.ttsLoadedModelId === null) {
      throw new Error("当前未安装语音合成模型，请先在「设置 → 语音」下载音色模型。");
    }
    const preset = this.modelManager.findVoicePreset(input.voiceId ?? config.activeVoiceId, this.ttsLoadedModelId);
    const sent = this.worker?.send({
      epoch: input.epoch,
      sequence: input.sequence,
      speakerId: pairedEnglish ? Math.max(0, VCTK_PAIR_IDS.findIndex(id => id === preset.speakerId)) : preset.speakerId,
      speed: input.speed ?? config.speechSpeed,
      text: input.text,
      type: "tts.speak",
    });
    if (!sent) throw new Error("本地语音引擎连接已断开，请重新试听或开启通话。");
  }

  public cancelTts(input: VoiceCancelTtsInput): void {
    this.cancelRequestSeq += 1;
    this.onlineSession.cancelTts(input.epoch);
    this.worker?.send({ epoch: input.epoch, type: "tts.cancel" });
  }

  public async dispose(): Promise<void> {
    this.onlineSession.reset();
    await Promise.all([...this.modelManager.listModels().map((m) => this.modelManager.cancelDownload(m.id))]);
    await this.terminateWorker();
  }

  private resolveOnlineModelConfig(
    ref: VoiceOnlineModelRef | null,
    expectedType: "stt" | "tts",
  ): ModelConfiguration | null {
    if (ref === null || this.options.modelCredentials === undefined) return null;
    try {
      const cfg = this.options.modelCredentials.getConfiguration(ref.providerId, ref.modelId);
      const matches = expectedType === "stt" ? isSpeechToTextModel(cfg) : isTextToSpeechModel(cfg);
      return matches ? cfg : null;
    } catch {
      return null;
    }
  }

  private emit(event: VoiceEvent): void {
    for (const listener of [...this.listeners]) {
      listener(event);
    }
  }

  private resolveInstalledModelId(kind: "stt" | "tts", preferredId: VoiceModelId): VoiceModelId | null {
    if (
      this.modelManager.findSpec(preferredId)?.kind === kind &&
      this.modelManager.resolveModelFiles(preferredId) !== null
    ) {
      return preferredId;
    }
    const installed = this.modelManager
      .listModels()
      .filter((entry) => entry.kind === kind && entry.state === "installed");
    if (installed.length === 0) return null;
    return (installed.find((entry) => entry.recommended) ?? installed[0]!).id;
  }

  private resolveEffectiveConfiguration(raw: VoiceConfiguration): VoiceConfiguration {
    const effectiveSttId =
      this.resolveInstalledModelId("stt", raw.activeSttModelId) ??
      (this.modelManager.findSpec(raw.activeSttModelId)?.kind === "stt"
        ? raw.activeSttModelId
        : DEFAULT_VOICE_CONFIGURATION.activeSttModelId);
    const effectiveTtsId =
      this.resolveInstalledModelId("tts", raw.activeTtsModelId) ??
      (this.modelManager.findSpec(raw.activeTtsModelId)?.kind === "tts"
        ? raw.activeTtsModelId
        : DEFAULT_VOICE_CONFIGURATION.activeTtsModelId);
    const resolvedVoice = this.modelManager.findVoicePreset(raw.activeVoiceId, effectiveTtsId);
    if (
      effectiveSttId === raw.activeSttModelId &&
      effectiveTtsId === raw.activeTtsModelId &&
      resolvedVoice.id === raw.activeVoiceId
    ) {
      return raw;
    }
    return {
      ...raw,
      activeSttModelId: effectiveSttId,
      activeTtsModelId: effectiveTtsId,
      activeVoiceId: resolvedVoice.id,
    };
  }

  private async refreshWorkerIfLoaded(): Promise<void> {
    if (this.sessionActive) {
      await this.startSession();
    } else if (this.worker !== null) {
      await this.warmUp().catch(() => undefined);
    }
  }

  private async syncActiveModelAfterInstall(modelId: VoiceModelId): Promise<void> {
    const spec = this.modelManager.getSpec(modelId);
    if (spec.kind === "vad") {
      if (!this.vadLoaded) {
        await this.refreshWorkerIfLoaded();
      }
      return;
    }

    const stored = this.options.voiceConfiguration.getConfiguration();
    if (spec.kind === "tts") {
      if (this.modelManager.resolveModelFiles(stored.activeTtsModelId) === null) {
        await this.saveConfiguration({
          ...stored,
          activeTtsModelId: modelId,
          activeVoiceId: this.modelManager.findVoicePreset(stored.activeVoiceId, modelId).id,
        });
        return;
      }
      const effective = this.resolveEffectiveConfiguration(stored);
      this.emit({ configuration: effective, type: "configuration.updated" });
      if (this.ttsLoadedModelId !== effective.activeTtsModelId || (effective.activeTtsModelId === "vits-zh-ll" && ["vits-vctk-en", "vits-melo-tts-zh-en"].includes(modelId)) || (effective.activeTtsModelId === "vits-vctk-en" && modelId === "vits-zh-ll")) {
        await this.refreshWorkerIfLoaded();
      }
      return;
    }

    if (this.modelManager.resolveModelFiles(stored.activeSttModelId) === null) {
      await this.saveConfiguration({
        ...stored,
        activeSttModelId: modelId,
      });
      return;
    }
    const effective = this.resolveEffectiveConfiguration(stored);
    this.emit({ configuration: effective, type: "configuration.updated" });
    if (this.sttLoadedModelId !== effective.activeSttModelId) {
      await this.refreshWorkerIfLoaded();
    }
  }

  private async syncActiveModelAfterDelete(deletedModelId: VoiceModelId): Promise<void> {
    const stored = this.options.voiceConfiguration.getConfiguration();
    const spec = this.modelManager.getSpec(deletedModelId);
    if (spec.kind === "tts" && stored.activeTtsModelId === deletedModelId) {
      const fallback = this.resolveInstalledModelId("tts", deletedModelId);
      if (fallback !== null) {
        await this.saveConfiguration({
          ...stored,
          activeTtsModelId: fallback,
          activeVoiceId: this.modelManager.findVoicePreset(stored.activeVoiceId, fallback).id,
        });
      }
      return;
    }
    if (spec.kind === "stt" && stored.activeSttModelId === deletedModelId) {
      const fallback = this.resolveInstalledModelId("stt", deletedModelId);
      if (fallback !== null) {
        await this.saveConfiguration({
          ...stored,
          activeSttModelId: fallback,
        });
      }
    }
  }

  private buildInitPayload(overrideTtsModelId?: VoiceModelId): VoiceWorkerInitPayload {
    const config = this.getConfiguration();
    const targetTtsModelId = overrideTtsModelId ?? config.activeTtsModelId;
    const vadFiles = this.modelManager.resolveModelFiles("silero-vad");
    const sttFiles = this.modelManager.resolveModelFiles(config.activeSttModelId);
    const ttsFiles = this.modelManager.resolveModelFiles(targetTtsModelId);

    let stt: VoiceWorkerInitPayload["stt"] = null;
    if (config.sttMode === "online") {
      stt = vadFiles !== null ? { kind: "vad-relay" } : null;
    } else if (sttFiles !== null) {
      const sttSpec = this.modelManager.getSpec(config.activeSttModelId);
      const sttEngine = inferSpecEngine(sttSpec);
      const tokensPath = sttFiles.files.tokens ?? sttFiles.files["tokens.txt"]!;
      if (sttEngine === "sense-voice" || sttEngine === "offline-paraformer") {
        stt = {
          kind: sttEngine,
          modelId: config.activeSttModelId,
          modelPath: sttFiles.files.model ?? sttFiles.files["model.int8.onnx"]!,
          tokensPath,
        };
      } else if (
        sttEngine === "whisper" ||
        sttEngine === "fire-red-asr" ||
        sttEngine === "streaming-paraformer"
      ) {
        const finalModel = config.activeSttModelId === "streaming-paraformer-zh-en" && vadFiles
          ? this.modelManager.resolveModelFiles("sense-voice-small-int8") : null;
        stt = {
          ...(finalModel ? { finalSenseVoice: { modelPath: finalModel.files.model!, tokensPath: finalModel.files.tokens! } } : {}),
          decoderPath: sttFiles.files.decoder ?? sttFiles.files["decoder.int8.onnx"]!,
          encoderPath: sttFiles.files.encoder ?? sttFiles.files["encoder.int8.onnx"]!,
          kind: sttEngine,
          modelId: config.activeSttModelId,
          tokensPath,
        };
      } else if (sttEngine === "streaming-transducer") {
        stt = {
          decoderPath: sttFiles.files.decoder!,
          encoderPath: sttFiles.files.encoder!,
          joinerPath: sttFiles.files.joiner!,
          kind: "streaming-transducer",
          modelId: config.activeSttModelId,
          tokensPath,
        };
      }
    }

    let tts: VoiceWorkerInitPayload["tts"] = null;
    if ((overrideTtsModelId !== undefined || config.ttsMode === "local") && ttsFiles !== null) {
      const ttsSpec = this.modelManager.getSpec(targetTtsModelId);
      const ttsEngine = inferSpecEngine(ttsSpec);
      const tokensPath = ttsFiles.files.tokens ?? ttsFiles.files["tokens.txt"]!;
      const zhOnly = !ttsSpec.languages.includes("English") && ttsSpec.languages.includes("中文");
      const optionalDataDir =
        ttsFiles.files.dataDir === undefined ? {} : { dataDir: ttsFiles.files.dataDir };
      const optionalRuleFsts =
        ttsFiles.files.ruleFsts === undefined ? {} : { ruleFsts: ttsFiles.files.ruleFsts };
      if (ttsEngine === "moss-tts-nano") {
        tts = { kind: ttsEngine, modelId: targetTtsModelId, rootDir: ttsFiles.rootDir, python: streamVoxPython(this.options.modelsRootPath) };
      } else if (ttsEngine === "qwen3-tts") {
        tts = { kind: ttsEngine, modelId: targetTtsModelId, modelPath: ttsFiles.files.model!, codecPath: ttsFiles.files.codec!, runtimeArchive: ttsFiles.files.runtime! };
      } else if (ttsEngine === "kokoro") {
        tts = {
          kind: "kokoro",
          lexicon: ttsFiles.files.lexiconList ?? ttsFiles.files.lexicon ?? "",
          modelId: targetTtsModelId,
          modelPath: ttsFiles.files.model ?? ttsFiles.files["model.int8.onnx"]!,
          ...optionalDataDir,
          ...optionalRuleFsts,
          tokensPath,
          voicesPath: ttsFiles.files.voices ?? ttsFiles.files["voices.bin"]!,
          zhOnly,
        };
      } else if (ttsEngine === "matcha") {
        tts = {
          acousticModelPath: ttsFiles.files.acousticModel!,
          kind: "matcha",
          lexicon: ttsFiles.files.lexiconList ?? ttsFiles.files.lexicon ?? "",
          modelId: targetTtsModelId,
          ...optionalDataDir,
          ...optionalRuleFsts,
          tokensPath,
          vocoderPath: ttsFiles.files.vocoder!,
          zhOnly,
        };
      } else if (ttsEngine === "vits") {
        const chinesePair = targetTtsModelId === "vits-vctk-en" ? this.modelManager.resolveModelFiles("vits-zh-ll") : null;
        const primary = chinesePair ?? ttsFiles;
        const vctk = chinesePair ? ttsFiles : targetTtsModelId === "vits-zh-ll" ? this.modelManager.resolveModelFiles("vits-vctk-en") : null;
        const english = vctk ?? (targetTtsModelId === "vits-zh-ll" ? this.modelManager.resolveModelFiles("vits-melo-tts-zh-en") : null);
        tts = {
          ...(english ? { englishCompanion: {
            kind: vctk ? "vctk" as const : "melo" as const,
            modelPath: english.files.model!, tokensPath: english.files.tokens!, lexicon: english.files.lexicon!,
            ...(english.files.ruleFsts ? { ruleFsts: english.files.ruleFsts } : {}),
          } } : {}),
          ...(targetTtsModelId === PIPER_PAIR_ID ? { phonemeVoice: "cmn" as const, englishCompanion: pairedPiperEnglish(ttsFiles.rootDir) } : {}),
          kind: "vits",
          lexicon: primary.files.lexicon ?? primary.files["lexicon.txt"] ?? "",
          modelId: targetTtsModelId,
          modelPath: primary.files.model ?? primary.files["model.onnx"]!,
          ...(primary.files.ruleFsts ? { ruleFsts: primary.files.ruleFsts } : {}),
          tokensPath: primary.files.tokens ?? primary.files["tokens.txt"]!,
          zhOnly: chinesePair !== null || zhOnly,
        };
      }
    }

    return {
      minSilenceDurationMs: config.minSilenceDurationMs,
      turnPauseMs: config.turnPauseMs,
      recognitionLanguage: config.recognitionLanguage,
      stt,
      tts,
      vadModelPath: vadFiles?.files.model ?? vadFiles?.files["silero_vad.onnx"] ?? null,
      vadThreshold: config.vadThreshold,
    };
  }
}
