import { useCallback, useSyncExternalStore } from "react";
import type { AgentAvatarPreset } from "@agent/protocol";
import { FLUFFY_PRESET_VISUALS } from "./agent-character-presets.js";
import type { AvatarJob, AvatarResult } from "./plush-fur.worker.js";
import PlushWorker from "./plush-fur.worker.ts?worker&inline";

// The palette is fixed per preset. Only the toolbar and full-size variants
// exist, so the cache is bounded by twice the number of built-in presets.
const textures = new Map<string, string>();
const requests = new Map<string, Set<() => void>>();
let worker: Worker | null = null;

function releaseIfIdle(): void {
  if (requests.size > 0) return;
  worker?.terminate();
  worker = null;
}

function requestTexture(job: AvatarJob): void {
  try {
    if (!worker) {
      const current = new PlushWorker();
      worker = current;
      current.onmessage = ({ data }: MessageEvent<AvatarResult>) => {
        if (worker !== current) return;
        const { key, url } = data;
        const listeners = requests.get(key);
        requests.delete(key);
        if (url) textures.set(key, url);
        releaseIfIdle();
        listeners?.forEach(notify => notify());
      };
      current.onerror = () => {
        if (worker !== current) return;
        requests.clear();
        releaseIfIdle();
      };
    }
    worker.postMessage(job);
  } catch {
    // Vector artwork is already visible, including when workers are blocked.
    requests.delete(job.key);
    releaseIfIdle();
  }
}

export function usePlushAvatar(preset: AgentAvatarPreset, toolbar: boolean): string | null {
  const key = preset + (toolbar ? ":toolbar" : ":full");
  const subscribe = useCallback((notify: () => void) => {
    if (textures.has(key) || typeof Worker === "undefined" || typeof OffscreenCanvas === "undefined") {
      return () => {};
    }
    let listeners = requests.get(key);
    if (!listeners) {
      listeners = new Set();
      requests.set(key, listeners);
      const pending = listeners;
      // A StrictMode probe or an interrupted mount should not start a worker.
      queueMicrotask(() => {
        if (requests.get(key) !== pending) return;
        requestTexture({ key, preset, toolbar, palette: FLUFFY_PRESET_VISUALS[preset] });
      });
    }
    listeners.add(notify);
    return () => {
      listeners.delete(notify);
      if (listeners.size === 0 && requests.get(key) === listeners) {
        requests.delete(key);
        releaseIfIdle();
      }
    };
  }, [key, preset, toolbar]);
  return useSyncExternalStore(subscribe, () => textures.get(key) ?? null, () => null);
}
