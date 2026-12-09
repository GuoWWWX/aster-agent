import { isRecord } from "@agent/protocol";
import { create } from "zustand";
import { normalizeProjectAccentColor } from "./project-accent.js";

const PROJECT_ACCENT_STORAGE_KEY = "agent-workbench.project-accent-overrides.v1";

export function loadProjectAccentOverrides(): Record<string, string> {
  if (typeof window === "undefined") {
    return {};
  }
  try {
    const raw = window.localStorage.getItem(PROJECT_ACCENT_STORAGE_KEY);
    if (raw === null) return {};
    const parsed: unknown = JSON.parse(raw);
    if (!isRecord(parsed)) return {};
    const overrides: Record<string, string> = {};
    for (const [projectId, value] of Object.entries(parsed)) {
      if (typeof value !== "string") continue;
      const normalized = normalizeProjectAccentColor(value);
      if (normalized !== null) {
        overrides[projectId] = normalized;
      }
    }
    return overrides;
  } catch {
    return {};
  }
}

function saveProjectAccentOverrides(overrides: Record<string, string>): void {
  if (typeof window === "undefined") {
    return;
  }
  try {
    if (Object.keys(overrides).length === 0) {
      window.localStorage.removeItem(PROJECT_ACCENT_STORAGE_KEY);
      return;
    }
    window.localStorage.setItem(PROJECT_ACCENT_STORAGE_KEY, JSON.stringify(overrides));
  } catch {
    // Keep accent overrides usable when renderer storage is unavailable.
  }
}

type ProjectAccentStore = {
  overrides: Record<string, string>;
  setProjectAccentColor: (projectId: string, color: string | null) => void;
  resetProjectAccentOverrides: () => void;
};

/** Stores user-selected per-project accent color overrides backed by localStorage. */
export const useProjectAccentStore = create<ProjectAccentStore>((set) => ({
  overrides: loadProjectAccentOverrides(),
  setProjectAccentColor: (projectId, color) =>
    set((state) => {
      if (color === null) {
        if (!(projectId in state.overrides)) {
          return state;
        }
        const next = { ...state.overrides };
        delete next[projectId];
        saveProjectAccentOverrides(next);
        return { overrides: next };
      }
      const normalized = normalizeProjectAccentColor(color);
      if (normalized === null || state.overrides[projectId] === normalized) {
        return state;
      }
      const next = { ...state.overrides, [projectId]: normalized };
      saveProjectAccentOverrides(next);
      return { overrides: next };
    }),
  resetProjectAccentOverrides: () => {
    saveProjectAccentOverrides({});
    set({ overrides: {} });
  },
}));
