import { ensureStreamVoxRuntime, removeStreamVoxRuntime } from "./streamvox-runtime.js";
import { execFile } from "node:child_process";
import { createWriteStream, existsSync, readdirSync } from "node:fs";
import { cp, mkdir, rename, rm, stat } from "node:fs/promises";
import path from "node:path";
import { promisify } from "node:util";
import type {
  VoiceCustomModelImportInput,
  VoiceEvent,
  VoiceModelCatalogEntry,
  VoiceModelId,
  VoicePreset,
} from "@agent/protocol";
import {
  defaultLanguagesForCustomModel,
  engineLabelForDisplay,
  VoiceCustomModelStore,
} from "./voice-custom-model-store.js";
import {
  findVoicePreset,
  getVoiceModelSpec,
  resolveInstalledModelLayout,
  toCatalogEntry,
  VOICE_MODEL_SPECS,
  type ResolvedVoiceModelFiles,
  type VoiceModelSpec,
} from "./voice-model-catalog.js";
import {
  collectCandidateDirs,
  computeDirectorySizeBytes,
  detectCustomModelEngine,
  discoverCustomTtsVoices,
  resolveEngineModelFiles,
} from "./voice-model-resolver.js";

const execFileAsync = promisify(execFile);

type ActiveDownloadState = {
  controller: AbortController;
  downloadedBytes: number;
  error: string | null;
  promise: Promise<void>;
  state: VoiceModelCatalogEntry["state"];
  totalBytes: number;
};

type DownloadResponse = Pick<Response, "ok" | "status" | "headers" | "body">;

type DownloadByteWindow = {
  baseBytes: number;
  reservedAfterBytes: number;
  fallbackFileBytes: number;
};

function findExtractedModelDir(extractTempDir: string): string {
  const candidates = collectCandidateDirs(extractTempDir);
  for (const dir of candidates) {
    if (existsSync(path.join(dir, "tokens.txt"))) return dir;
  }
  for (const dir of candidates) {
    try {
      if (readdirSync(dir).some((name) => /\.onnx$/iu.test(name))) return dir;
    } catch {
      // Ignore unreadable directories while locating extracted bundle root.
    }
  }
  return extractTempDir;
}

export type VoiceModelManagerOptions = {
  fetchImpl?: (url: string, init?: RequestInit) => Promise<DownloadResponse>;
  specOverrides?: readonly VoiceModelSpec[];
};

function isUnsafeArchiveEntry(entry: string): boolean {
  const normalized = entry.replace(/\\/g, "/");
  return (
    normalized.startsWith("/") ||
    /^[A-Za-z]:/u.test(normalized) ||
    normalized.split("/").some((segment) => segment === "..")
  );
}

function tarFlagsForArchive(archivePath: string): { list: string[]; extract: string[] } {
  const lower = archivePath.toLowerCase();
  if (lower.endsWith(".tar.gz") || lower.endsWith(".tgz")) {
    return { extract: ["-xzf"], list: ["-tzf"] };
  }
  if (lower.endsWith(".tar")) {
    return { extract: ["-xf"], list: ["-tf"] };
  }
  return { extract: ["-xjf"], list: ["-tjf"] };
}

async function extractArchiveSafely(archivePath: string, destinationDir: string): Promise<void> {
  const flags = tarFlagsForArchive(archivePath);
  const listing = await execFileAsync("tar", [...flags.list, archivePath], {
    encoding: "utf8",
    windowsHide: true,
  });
  const entries = listing.stdout
    .split(/\r?\n/u)
    .map((line) => line.trim())
    .filter((line) => line.length > 0);
  if (entries.length === 0 || entries.some(isUnsafeArchiveEntry)) {
    throw new Error("语音模型压缩包包含非法路径或为空。");
  }
  await mkdir(destinationDir, { recursive: true });
  await execFileAsync("tar", [...flags.extract, archivePath, "-C", destinationDir], {
    windowsHide: true,
  });
}

function cleanDisplayNameFromPath(sourcePath: string): string {
  return path
    .basename(sourcePath)
    .replace(/\.(?:tar\.bz2|tar\.gz|tgz|tar|onnx)$/iu, "")
    .replace(/^sherpa-onnx-/iu, "")
    .trim() || "本地自定义模型";
}

export class VoiceModelManager {
  private readonly activeDownloads = new Map<VoiceModelId, ActiveDownloadState>();
  private readonly builtinSpecs: readonly VoiceModelSpec[];
  private readonly customStore: VoiceCustomModelStore;
  private readonly fetchImpl: (url: string, init?: RequestInit) => Promise<DownloadResponse>;

  public constructor(
    private readonly modelsRootPath: string,
    options: VoiceModelManagerOptions = {},
  ) {
    this.builtinSpecs = options.specOverrides ?? VOICE_MODEL_SPECS;
    this.customStore = new VoiceCustomModelStore(modelsRootPath);
    this.fetchImpl = options.fetchImpl ?? ((url, init) => fetch(url, init));
  }

  public getAllSpecs(): VoiceModelSpec[] {
    return [...this.builtinSpecs, ...this.customStore.listSpecs()];
  }

  public findSpec(modelId: VoiceModelId): VoiceModelSpec | undefined {
    return (
      this.builtinSpecs.find((item) => item.id === modelId) ??
      this.customStore.listSpecs().find((item) => item.id === modelId)
    );
  }

  public getSpec(modelId: VoiceModelId): VoiceModelSpec {
    return this.findSpec(modelId) ?? getVoiceModelSpec(modelId);
  }

  public findVoicePreset(voiceId: string, preferredModelId?: VoiceModelId): VoicePreset {
    return findVoicePreset(voiceId, preferredModelId, this.getAllSpecs());
  }

  public listModels(): VoiceModelCatalogEntry[] {
    return this.getAllSpecs().map((spec) => {
      const active = this.activeDownloads.get(spec.id);
      return toCatalogEntry(
        spec,
        this.modelsRootPath,
        active === undefined
          ? undefined
          : {
              downloadedBytes: active.downloadedBytes,
              error: active.error,
              state: active.state,
              totalBytes: active.totalBytes,
            },
      );
    });
  }

  public resolveModelFiles(modelId: VoiceModelId): ResolvedVoiceModelFiles | null {
    const spec = this.findSpec(modelId);
    if (spec === undefined) return null;
    return resolveInstalledModelLayout(path.join(this.modelsRootPath, spec.id), spec);
  }

  public async downloadModel(
    modelId: VoiceModelId,
    emit: (event: VoiceEvent) => void,
  ): Promise<void> {
    const spec = this.getSpec(modelId);
    if (spec.source === "custom" || spec.urls.length === 0) {
      throw new Error("自定义模型不支持在线重新下载，请使用本地导入。");
    }
    const existing = this.activeDownloads.get(spec.id);
    if (existing !== undefined) return existing.promise;

    if (spec.kind === "stt" && this.resolveModelFiles("silero-vad") === null) {
      await this.downloadModel("silero-vad", emit);
    }

    const controller = new AbortController();
    const state: ActiveDownloadState = {
      controller,
      downloadedBytes: 0,
      error: null,
      promise: Promise.resolve(),
      state: "downloading",
      totalBytes: spec.sizeBytes,
    };

    const run = async (): Promise<void> => {
      await mkdir(this.modelsRootPath, { recursive: true });
      const targetDir = path.join(this.modelsRootPath, spec.id);
      const partPath = path.join(this.modelsRootPath, `${spec.id}.part`);
      const companionFiles = spec.companionFiles ?? [];
      const companionParts = companionFiles.map((file, index) => ({
        file,
        partPath: path.join(this.modelsRootPath, `${spec.id}.companion.${file.filename.includes("/") ? index : file.filename}.part`),
      }));
      const companionTotalBytes = companionFiles.reduce((sum, file) => sum + file.sizeBytes, 0);
      const mainFallbackBytes = Math.max(1, spec.sizeBytes - companionTotalBytes);
      const extractTempDir = path.join(this.modelsRootPath, `${spec.id}.extracting`);

      let phase: "downloading" | "extracting" = "downloading";
      try {
        await this.downloadFromMirrors(spec.id, spec.urls, partPath, state, emit, {
          baseBytes: 0,
          fallbackFileBytes: mainFallbackBytes,
          reservedAfterBytes: companionTotalBytes,
        });
        if (controller.signal.aborted) throw new Error("下载已取消。");

        let completedBytes = (await stat(partPath)).size;
        let remainingCompanionBytes = companionTotalBytes;
        for (const item of companionParts) {
          remainingCompanionBytes -= item.file.sizeBytes;
          await this.downloadFromMirrors(spec.id, item.file.urls, item.partPath, state, emit, {
            baseBytes: completedBytes,
            fallbackFileBytes: item.file.sizeBytes,
            reservedAfterBytes: remainingCompanionBytes,
          });
          if (controller.signal.aborted) throw new Error("下载已取消。");
          completedBytes += (await stat(item.partPath)).size;
        }

        phase = "extracting";
        state.state = "extracting";
        emit({
          downloadedBytes: state.downloadedBytes,
          modelId: spec.id,
          state: "extracting",
          totalBytes: state.totalBytes,
          type: "download.progress",
        });

        await rm(extractTempDir, { force: true, recursive: true });
        await mkdir(extractTempDir, { recursive: true });

        if (spec.archiveType !== "tar.bz2") {
          const filename = spec.requiredAlternatives[0]?.[0] ?? "model.onnx";
          await rename(partPath, path.join(extractTempDir, filename));
        } else {
          await extractArchiveSafely(partPath, extractTempDir);
          await rm(partPath, { force: true });
        }
        if (companionParts.length > 0) {
          const targetBundleDir = findExtractedModelDir(extractTempDir);
          for (const item of companionParts) {
            const destination = path.join(targetBundleDir, item.file.filename);
            await mkdir(path.dirname(destination), { recursive: true });
            await rename(item.partPath, destination);
          }
        }

        if (resolveInstalledModelLayout(extractTempDir, spec) === null) {
          throw new Error("下载完成的模型文件不完整。");
        }
        if (spec.engine === "moss-tts-nano") await ensureStreamVoxRuntime(extractTempDir, this.modelsRootPath, controller.signal);
        controller.signal.throwIfAborted();
        await rm(targetDir, { force: true, recursive: true });
        await rename(extractTempDir, targetDir);

        state.state = "installed";
        emit({
          downloadedBytes: state.totalBytes,
          modelId: spec.id,
          state: "installed",
          totalBytes: state.totalBytes,
          type: "download.progress",
        });
        emit({ models: this.listModels(), type: "models.updated" });
      } catch (error) {
        const message = controller.signal.aborted
          ? "下载已取消。"
          : error instanceof Error ? error.message : String(error);
        state.state = controller.signal.aborted ? "not_installed" : "error";
        state.error = controller.signal.aborted ? null : message;
        if (controller.signal.aborted || phase === "extracting") {
          await rm(partPath, { force: true });
          await Promise.all(companionParts.map((item) => rm(item.partPath, { force: true })));
        }
        await rm(extractTempDir, { force: true, recursive: true });
        emit({
          downloadedBytes: state.downloadedBytes,
          error: state.error,
          modelId: spec.id,
          state: state.state,
          totalBytes: state.totalBytes,
          type: "download.progress",
        });
        if (!controller.signal.aborted) throw error;
      } finally {
        this.activeDownloads.delete(spec.id);
        emit({ models: this.listModels(), type: "models.updated" });
      }
    };

    state.promise = run();
    this.activeDownloads.set(spec.id, state);
    return state.promise;
  }

  public async cancelDownload(modelId: VoiceModelId): Promise<void> {
    const active = this.activeDownloads.get(modelId);
    if (active === undefined) return;
    active.controller.abort();
    await active.promise.catch(() => undefined);
  }

  public async deleteModel(modelId: VoiceModelId): Promise<void> {
    await this.cancelDownload(modelId);
    await rm(path.join(this.modelsRootPath, modelId), { force: true, recursive: true });
    if (modelId === "moss-tts-nano") await removeStreamVoxRuntime(this.modelsRootPath);
    this.customStore.removeRecord(modelId);
  }

  public async importLocalModel(modelId: VoiceModelId, sourcePath: string): Promise<void> {
    const spec = this.getSpec(modelId);
    const sourceStat = await stat(sourcePath);
    const stagingDir = path.join(this.modelsRootPath, `${spec.id}.importing`);
    const targetDir = path.join(this.modelsRootPath, spec.id);
    await mkdir(this.modelsRootPath, { recursive: true });
    await rm(stagingDir, { force: true, recursive: true });
    await mkdir(stagingDir, { recursive: true });

    try {
      if (sourceStat.isDirectory()) {
        await cp(sourcePath, stagingDir, { recursive: true });
      } else if (spec.archiveType === "onnx" || spec.archiveType === "gguf") {
        const filename = spec.requiredAlternatives[0]?.[0] ?? path.basename(sourcePath);
        await cp(sourcePath, path.join(stagingDir, filename));
      } else {
        await extractArchiveSafely(sourcePath, stagingDir);
      }
      const layout = resolveInstalledModelLayout(stagingDir, spec);
      if (layout === null) {
        throw new Error("所选文件或目录缺少该语音模型必需的权重文件（如 .onnx / tokens.txt）。");
      }
      if (spec.engine === "moss-tts-nano") await ensureStreamVoxRuntime(layout.rootDir, this.modelsRootPath);
      await rm(targetDir, { force: true, recursive: true });
      await rename(stagingDir, targetDir);
    } catch (error) {
      await rm(stagingDir, { force: true, recursive: true });
      throw error;
    }
  }

  /** Imports an arbitrary user-supplied sherpa-onnx TTS or STT model folder/archive. */
  public async importCustomModel(
    input: VoiceCustomModelImportInput,
    sourcePath: string,
  ): Promise<VoiceModelId> {
    const sourceStat = await stat(sourcePath);
    const stagingDir = path.join(this.modelsRootPath, `.custom-importing-${Date.now()}`);
    await mkdir(this.modelsRootPath, { recursive: true });
    await rm(stagingDir, { force: true, recursive: true });
    await mkdir(stagingDir, { recursive: true });

    try {
      if (sourceStat.isDirectory()) {
        await cp(sourcePath, stagingDir, { recursive: true });
      } else if (sourcePath.toLowerCase().endsWith(".onnx")) {
        throw new Error("自定义 TTS/STT 模型需要包含 tokens.txt 等配套文件，请选择模型文件夹或 .tar.bz2 压缩包。");
      } else {
        await extractArchiveSafely(sourcePath, stagingDir);
      }

      const displayName =
        input.name !== undefined && input.name.trim().length > 0
          ? input.name.trim()
          : cleanDisplayNameFromPath(sourcePath);
      const hint = `${displayName} ${path.basename(sourcePath)}`;
      const engine =
        input.engine === "auto"
          ? detectCustomModelEngine(stagingDir, input.kind, hint)
          : input.engine;

      if (engine === null) {
        throw new Error("未能从所选目录/压缩包识别出兼容的 sherpa-onnx 模型（请确认包含 .onnx 与 tokens.txt）。");
      }

      const resolved = resolveEngineModelFiles(stagingDir, engine);
      if (resolved === null) {
        throw new Error(
          `所选目录缺少 ${engineLabelForDisplay(engine)} 引擎所需的权重或词表文件（请核对引擎架构是否正确）。`,
        );
      }

      const existingIds = new Set(this.getAllSpecs().map((spec) => spec.id));
      const modelId = this.customStore.createUniqueId(input.kind, displayName, existingIds);
      const targetDir = path.join(this.modelsRootPath, modelId);
      await rm(targetDir, { force: true, recursive: true });
      await rename(stagingDir, targetDir);

      const finalResolved = resolveEngineModelFiles(targetDir, engine) ?? resolved;
      const sizeBytes = await computeDirectorySizeBytes(targetDir);
      const discovered =
        input.kind === "tts"
          ? discoverCustomTtsVoices(finalResolved.rootDir, modelId, displayName, engine)
          : { speakerCount: undefined, voices: [] };
      const languages = defaultLanguagesForCustomModel(input.kind, hint, discovered.voices);
      const streaming =
        input.kind === "tts" ||
        engine === "streaming-paraformer" ||
        engine === "streaming-transducer";

      this.customStore.upsertRecord({
        description: `用户本地导入 · ${engineLabelForDisplay(engine)} 架构`,
        engine,
        id: modelId,
        kind: input.kind,
        languages,
        name: displayName,
        sizeBytes,
        ...(discovered.speakerCount === undefined ? {} : { speakerCount: discovered.speakerCount }),
        streaming,
        voices: discovered.voices,
      });

      return modelId;
    } catch (error) {
      await rm(stagingDir, { force: true, recursive: true });
      throw error;
    }
  }

  private async downloadFromMirrors(
    modelId: VoiceModelId,
    urls: readonly string[],
    partPath: string,
    state: ActiveDownloadState,
    emit: (event: VoiceEvent) => void,
    byteWindow: DownloadByteWindow,
  ): Promise<void> {
    const MAX_ATTEMPTS_PER_URL = 3;
    let lastError: unknown;
    for (let urlIndex = 0; urlIndex < urls.length; urlIndex += 1) {
      const url = urls[urlIndex]!;
      if (state.controller.signal.aborted) break;
      for (let attempt = 1; attempt <= MAX_ATTEMPTS_PER_URL; attempt += 1) {
        if (state.controller.signal.aborted) break;
        try {
          await this.streamUrlToFile(modelId, url, partPath, state, emit, byteWindow);
          return;
        } catch (error) {
          lastError = error;
          const nonRetryable =
            error instanceof Error && (error as Error & { nonRetryable?: boolean }).nonRetryable === true;
          if (state.controller.signal.aborted || nonRetryable) break;
          if (attempt < MAX_ATTEMPTS_PER_URL && !process.env.VITEST) {
            await new Promise<void>((resolve) => setTimeout(resolve, attempt * 350));
          }
        }
      }
      if (urlIndex + 1 < urls.length) {
        await rm(partPath, { force: true });
      }
    }
    throw lastError instanceof Error ? lastError : new Error("语音模型下载失败，请检查网络或使用本地导入。");
  }

  private async streamUrlToFile(
    modelId: VoiceModelId,
    url: string,
    partPath: string,
    state: ActiveDownloadState,
    emit: (event: VoiceEvent) => void,
    byteWindow: DownloadByteWindow,
  ): Promise<void> {
    let existingSize = await stat(partPath).then((entry) => entry.size, () => 0);

    const requestDownload = (offset: number): Promise<DownloadResponse> =>
      this.fetchImpl(url, {
        ...(offset > 0 ? { headers: { Range: `bytes=${offset}-` } } : {}),
        redirect: "follow",
        signal: state.controller.signal,
      });

    let response = await requestDownload(existingSize);
    if (existingSize > 0 && response.status === 416) {
      const contentRange416 = response.headers.get("content-range") ?? "";
      const totalMatch416 = /\/(\d+)$/u.exec(contentRange416.trim());
      const parsedTotal416 = totalMatch416 !== null ? Number(totalMatch416[1]) : Number.NaN;
      if (Number.isFinite(parsedTotal416) && parsedTotal416 === existingSize) {
        state.totalBytes = byteWindow.baseBytes + existingSize + byteWindow.reservedAfterBytes;
        state.downloadedBytes = byteWindow.baseBytes + existingSize;
        emit({
          downloadedBytes: state.downloadedBytes,
          modelId,
          state: "downloading",
          totalBytes: state.totalBytes,
          type: "download.progress",
        });
        return;
      }
      await rm(partPath, { force: true });
      existingSize = 0;
      response = await requestDownload(0);
    }
    if (!response.ok || response.body === null) {
      const permanentHttp =
        response.status >= 400 && response.status < 500 && response.status !== 408 && response.status !== 429;
      const err = new Error(`下载失败（HTTP ${response.status}）。`) as Error & { nonRetryable?: boolean };
      if (permanentHttp) err.nonRetryable = true;
      throw err;
    }
    const contentType = response.headers.get("content-type")?.toLowerCase() ?? "";
    if (contentType.includes("text/html")) {
      const err = new Error("下载地址返回了网页而非模型文件。") as Error & { nonRetryable?: boolean };
      err.nonRetryable = true;
      throw err;
    }

    const resumed = existingSize > 0 && response.status === 206;
    const headerLength = Number(response.headers.get("content-length") ?? "0");
    let fileTotal = byteWindow.fallbackFileBytes;
    if (resumed) {
      const contentRange = response.headers.get("content-range") ?? "";
      const totalMatch = /\/(\d+)$/u.exec(contentRange.trim());
      const parsedTotal = totalMatch !== null ? Number(totalMatch[1]) : Number.NaN;
      if (Number.isFinite(parsedTotal) && parsedTotal > 0) {
        fileTotal = Math.round(parsedTotal);
      } else if (Number.isFinite(headerLength) && headerLength > 0) {
        fileTotal = existingSize + Math.round(headerLength);
      }
    } else if (Number.isFinite(headerLength) && headerLength > 0) {
      fileTotal = Math.round(headerLength);
    }
    state.totalBytes = byteWindow.baseBytes + fileTotal + byteWindow.reservedAfterBytes;
    state.downloadedBytes = byteWindow.baseBytes + (resumed ? existingSize : 0);
    if (resumed) {
      emit({
        downloadedBytes: state.downloadedBytes,
        modelId,
        state: "downloading",
        totalBytes: state.totalBytes,
        type: "download.progress",
      });
    }

    const writer = createWriteStream(partPath, { flags: resumed ? "a" : "w" });
    const reader = response.body.getReader();
    let lastReportAt = 0;

    try {
      while (true) {
        const { done, value } = await reader.read();
        if (done) break;
        if (value === undefined) continue;
        state.downloadedBytes += value.byteLength;
        await new Promise<void>((resolve, reject) => {
          writer.write(value, (err) => (err ? reject(err) : resolve()));
        });
        const now = Date.now();
        if (now - lastReportAt >= 150) {
          lastReportAt = now;
          emit({
            downloadedBytes: state.downloadedBytes,
            modelId,
            state: "downloading",
            totalBytes: state.totalBytes,
            type: "download.progress",
          });
        }
      }
      await new Promise<void>((resolve, reject) => {
        writer.end((err?: Error | null) => (err ? reject(err) : resolve()));
      });
    } catch (error) {
      await new Promise<void>((resolve) => {
        if (writer.closed || writer.destroyed) {
          resolve();
          return;
        }
        writer.once("close", () => resolve());
        writer.end(() => resolve());
      });
      await reader.cancel().catch(() => undefined);
      throw error;
    } finally {
      reader.releaseLock();
    }
  }
}
