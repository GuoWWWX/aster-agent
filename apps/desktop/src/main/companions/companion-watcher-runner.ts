import { createHash } from "node:crypto";
import { readFileSync, statSync, watch, type FSWatcher } from "node:fs";
import path from "node:path";
import type { CompanionProfile, CompanionWatcher } from "@agent/protocol";

const HTTP_POLL_TIMEOUT_MS = 15_000;
const MAX_HTTP_POLL_BYTES = 512 * 1024;

async function readBoundedResponseText(response: Response, maxBytes: number): Promise<string> {
  const reader = response.body?.getReader?.();
  if (reader === undefined) {
    return (await response.text()).slice(0, maxBytes);
  }
  const chunks: Uint8Array[] = [];
  let totalBytes = 0;
  try {
    while (totalBytes < maxBytes) {
      const { done, value } = await reader.read();
      if (done) break;
      if (value === undefined || value.byteLength === 0) continue;
      const remaining = maxBytes - totalBytes;
      const slice = value.byteLength > remaining ? value.subarray(0, remaining) : value;
      chunks.push(slice);
      totalBytes += slice.byteLength;
      if (totalBytes >= maxBytes) {
        await reader.cancel().catch(() => undefined);
        break;
      }
    }
  } finally {
    reader.releaseLock();
  }
  return Buffer.concat(chunks, totalBytes).toString("utf8");
}

export type WatcherRunnerDeps = {
  fetchFn?: typeof fetch;
  watchFn?: typeof watch;
  reportError: (error: unknown) => void;
};

/**
 * Owns OS file watches, debounced read-ahead slices, and hash-diffed HTTP polls
 * so idle listeners cost zero LLM tokens until a genuine change arrives.
 */
export class CompanionWatcherRunner {
  private readonly activeFsWatchers = new Map<string, FSWatcher>();
  private readonly activePollControllers = new Map<string, AbortController>();
  private readonly activePollTimers = new Map<string, ReturnType<typeof setInterval>>();
  private readonly debounceTimers = new Map<string, ReturnType<typeof setTimeout>>();
  private readonly httpBaselineHashes = new Map<string, string>();
  private readonly inFlightPolls = new Set<string>();
  private syncGeneration = 0;

  public constructor(private readonly deps: WatcherRunnerDeps) {}

  public clearBaseline(watcherId: string): void {
    this.httpBaselineHashes.delete(watcherId);
  }

  public dispose(): void {
    this.syncGeneration += 1;
    for (const watcher of this.activeFsWatchers.values()) {
      try {
        watcher.close();
      } catch {
        // Ignore close errors while shutting down watchers.
      }
    }
    this.activeFsWatchers.clear();
    for (const controller of this.activePollControllers.values()) {
      controller.abort();
    }
    this.activePollControllers.clear();
    this.inFlightPolls.clear();
    for (const timer of this.activePollTimers.values()) clearInterval(timer);
    this.activePollTimers.clear();
    for (const timer of this.debounceTimers.values()) clearTimeout(timer);
    this.debounceTimers.clear();
  }

  public sync(
    companions: readonly CompanionProfile[],
    watchers: readonly CompanionWatcher[],
    disposed: boolean,
    onDispatch: (watcherId: string, payload: string, sender?: string) => void,
    onHealth: (watcherId: string, error: string | null) => void = () => {},
  ): { dirty: boolean; watchers: CompanionWatcher[] } {
    this.dispose();
    if (disposed) return { dirty: false, watchers: [...watchers] };
    const generation = this.syncGeneration;

    const companionById = new Map(companions.map((c) => [c.id, c]));
    let dirty = false;
    const nextWatchers = watchers.map((watcher) => {
      const companion = companionById.get(watcher.companionId);
      if (companion === undefined || !companion.enabled || !watcher.enabled) {
        if (watcher.status !== "disabled") {
          dirty = true;
          return { ...watcher, status: "disabled" as const };
        }
        return watcher;
      }
      if (companion.quotaCircuitOpen) {
        if (watcher.status !== "paused_quota") {
          dirty = true;
          return { ...watcher, status: "paused_quota" as const };
        }
        return watcher;
      }

      if (watcher.trigger.kind === "file_watch") {
        return this.startFileWatcher(watcher, watcher.trigger.path, watcher.trigger.debounceMs, generation, onDispatch, () => {
          dirty = true;
        });
      }
      if (watcher.trigger.kind === "http_poll") {
        this.startHttpPollWatcher(watcher, watcher.trigger.url, watcher.trigger.intervalSeconds, generation, onDispatch, onHealth);
      }
      if (watcher.status !== "listening") {
        dirty = true;
        return { ...watcher, status: "listening" as const, lastError: null };
      }
      return watcher;
    });

    return { dirty, watchers: nextWatchers };
  }

  private startFileWatcher(
    watcher: CompanionWatcher,
    watchPath: string,
    debounceMs: number,
    generation: number,
    onDispatch: (watcherId: string, payload: string) => void,
    markDirty: () => void,
  ): CompanionWatcher {
    try {
      let watchingDirectory = true;
      try {
        watchingDirectory = statSync(watchPath).isDirectory();
      } catch {
        // Defer missing/unreadable path error handling to watchImpl.
      }
      const watchImpl = this.deps.watchFn ?? watch;
      const fsWatcher = watchImpl(watchPath, { persistent: false }, (_eventType, filename) => {
        const existingTimer = this.debounceTimers.get(watcher.id);
        if (existingTimer !== undefined) clearTimeout(existingTimer);
        const timer = setTimeout(() => {
          this.debounceTimers.delete(watcher.id);
          if (generation !== this.syncGeneration) return;
          const changedFile =
            watchingDirectory && typeof filename === "string" && filename.length > 0
              ? path.join(watchPath, filename)
              : watchPath;
          let detail = `路径 ${changedFile} 发生变更。`;
          try {
            const stats = statSync(changedFile);
            if (stats.isFile() && stats.size <= 4096) {
              detail += `\n最新内容节选：\n${readFileSync(changedFile, "utf8")}`;
            }
          } catch {
            /* ignore transient lock on changed file */
          }
          onDispatch(watcher.id, detail);
        }, debounceMs);
        timer.unref?.();
        this.debounceTimers.set(watcher.id, timer);
      });
      if (typeof fsWatcher.on === "function") {
        fsWatcher.on("error", (error) => {
          this.deps.reportError(error);
        });
      }
      this.activeFsWatchers.set(watcher.id, fsWatcher);
      if (watcher.status !== "listening") {
        markDirty();
        return { ...watcher, status: "listening", lastError: null };
      }
      return watcher;
    } catch (error) {
      markDirty();
      return {
        ...watcher,
        status: "error",
        lastError: error instanceof Error ? error.message : "监听路径失败。",
      };
    }
  }

  private startHttpPollWatcher(
    watcher: CompanionWatcher,
    pollUrl: string,
    intervalSeconds: number,
    generation: number,
    onDispatch: (watcherId: string, payload: string) => void,
    onHealth: (watcherId: string, error: string | null) => void,
  ): void {
    const fetchImpl = this.deps.fetchFn ?? fetch;
    const pollController = new AbortController();
    this.activePollControllers.set(watcher.id, pollController);

    const pollOnce = async () => {
      if (
        generation !== this.syncGeneration
        || pollController.signal.aborted
        || this.inFlightPolls.has(watcher.id)
      ) {
        return;
      }
      this.inFlightPolls.add(watcher.id);
      const timeoutSignal = AbortSignal.timeout(HTTP_POLL_TIMEOUT_MS);
      const requestSignal = AbortSignal.any([pollController.signal, timeoutSignal]);
      try {
        const response = await fetchImpl(pollUrl, { signal: requestSignal });
        if (generation !== this.syncGeneration || pollController.signal.aborted) return;
        if (!response.ok) {
          onHealth(watcher.id, `HTTP ${response.status}，将在下一轮重试`);
          return;
        }
        const body = await readBoundedResponseText(response, MAX_HTTP_POLL_BYTES);
        if (generation !== this.syncGeneration || pollController.signal.aborted) return;
        onHealth(watcher.id, null);
        const digest = createHash("sha256").update(body).digest("hex");
        const prev = this.httpBaselineHashes.get(watcher.id);
        this.httpBaselineHashes.set(watcher.id, digest);
        if (prev !== undefined && prev !== digest) {
          onDispatch(watcher.id, `HTTP 响应内容发生更新（${pollUrl}）：\n${body.slice(0, 6_000)}`);
        }
      } catch (error) {
        if (!pollController.signal.aborted && generation === this.syncGeneration) {
          onHealth(watcher.id, timeoutSignal.aborted ? "请求超时，将在下一轮重试" : "读取失败，将在下一轮重试");
          this.deps.reportError(error);
        }
      } finally {
        this.inFlightPolls.delete(watcher.id);
      }
    };
    void pollOnce();
    const timer = setInterval(() => void pollOnce(), intervalSeconds * 1000);
    timer.unref();
    this.activePollTimers.set(watcher.id, timer);
  }
}
