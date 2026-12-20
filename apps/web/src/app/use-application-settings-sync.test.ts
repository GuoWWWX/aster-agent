// @vitest-environment jsdom

import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  DEFAULT_APPLICATION_SETTINGS,
  DEFAULT_TERMINAL_CONFIGURATION,
  type ApplicationSettings,
} from "@agent/protocol";
import type { AgentClient } from "@agent/client";
import { useAgentDirectoryStore } from "../stores/agent-directory-store.js";
import { useApplicationSettingsStore } from "../stores/application-settings-store.js";
import { useWorkbenchUiStore } from "../stores/workbench-ui-store.js";
import { useApplicationSettingsSync } from "./use-application-settings-sync.js";

let root: Root | null = null;

function createDeferred<T>() {
  let resolve!: (value: T) => void;
  const promise = new Promise<T>((res) => {
    resolve = res;
  });
  return { promise, resolve };
}

beforeEach(() => {
  vi.useFakeTimers();
  Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });
  useWorkbenchUiStore.setState({
    isProjectNavigatorOpen: true,
    isFilePanelOpen: false,
    themeId: null,
    themeMode: "light",
  });
});

afterEach(() => {
  act(() => root?.unmount());
  root = null;
  document.body.replaceChildren();
  vi.useRealTimers();
  vi.restoreAllMocks();
});

function createSyncClient() {
  const listeners = new Set<(settings: ApplicationSettings) => void>();
  const pendingSaves: Array<{
    input: ApplicationSettings;
    deferred: ReturnType<typeof createDeferred<ApplicationSettings>>;
  }> = [];

  const client = {
    getTerminalConfiguration: vi.fn(() =>
      Promise.resolve(structuredClone(DEFAULT_TERMINAL_CONFIGURATION)),
    ),
    getApplicationSettings: vi.fn(() =>
      Promise.resolve(structuredClone(DEFAULT_APPLICATION_SETTINGS)),
    ),
    onApplicationSettingsChanged: vi.fn((listener: (settings: ApplicationSettings) => void) => {
      listeners.add(listener);
      return () => {
        listeners.delete(listener);
      };
    }),
    saveApplicationSettings: vi.fn((input: ApplicationSettings) => {
      const deferred = createDeferred<ApplicationSettings>();
      pendingSaves.push({ input: structuredClone(input), deferred });
      return deferred.promise;
    }),
  } as unknown as AgentClient;

  return {
    client,
    emitChanged: (settings: ApplicationSettings) => {
      for (const listener of listeners) listener(structuredClone(settings));
    },
    pendingSaves,
  };
}

function SyncHarness({ client }: { client: AgentClient }) {
  useApplicationSettingsSync(client);
  return null;
}

describe("useApplicationSettingsSync", () => {
  it("keeps raw calls off by default and saves an explicit developer preference", async () => {
    const { client, pendingSaves } = createSyncClient();
    root = createRoot(document.createElement("div"));
    await act(async () => {
      root?.render(createElement(SyncHarness, { client }));
      await Promise.resolve();
    });
    expect(useApplicationSettingsStore.getState().showRawToolCalls).toBe(false);
    act(() => useApplicationSettingsStore.getState().setShowRawToolCalls(true));
    await act(async () => { await vi.advanceTimersByTimeAsync(450); });
    expect(pendingSaves[0]?.input.general.showRawToolCalls).toBe(true);
  });

  it("does not revert newer navigator toggles when an earlier self-save echoes back", async () => {
    const { client, emitChanged, pendingSaves } = createSyncClient();
    const container = document.createElement("div");
    document.body.append(container);
    root = createRoot(container);

    await act(async () => {
      root?.render(createElement(SyncHarness, { client }));
      await Promise.resolve();
      await Promise.resolve();
    });

    expect(useWorkbenchUiStore.getState().isProjectNavigatorOpen).toBe(true);

    // First toggle closes the sidebar and queues debounced persistence.
    act(() => {
      useWorkbenchUiStore.getState().toggleProjectNavigator();
    });
    expect(useWorkbenchUiStore.getState().isProjectNavigatorOpen).toBe(false);

    await act(async () => {
      vi.advanceTimersByTime(450);
      await Promise.resolve();
    });
    expect(pendingSaves).toHaveLength(1);
    expect(pendingSaves[0]?.input.appearance.projectNavigatorOpen).toBe(false);

    // User rapidly toggles the sidebar back open while the first save is still in flight.
    act(() => {
      useWorkbenchUiStore.getState().toggleProjectNavigator();
    });
    expect(useWorkbenchUiStore.getState().isProjectNavigatorOpen).toBe(true);

    // The first save echoes back via onApplicationSettingsChanged before resolving;
    // it must be recognized as our own echo and NOT overwrite the newer open state.
    const firstSaved = structuredClone(pendingSaves[0]!.input);
    await act(async () => {
      emitChanged(firstSaved);
      pendingSaves[0]!.deferred.resolve(firstSaved);
      await Promise.resolve();
      await Promise.resolve();
    });
    expect(useWorkbenchUiStore.getState().isProjectNavigatorOpen).toBe(true);

    // The newer open state is saved after its debounce window completes.
    await act(async () => {
      vi.advanceTimersByTime(450);
      await Promise.resolve();
    });
    expect(pendingSaves).toHaveLength(2);
    expect(pendingSaves[1]?.input.appearance.projectNavigatorOpen).toBe(true);
  });

  it("still hydrates genuine external application settings updates", async () => {
    const { client, emitChanged } = createSyncClient();
    const container = document.createElement("div");
    document.body.append(container);
    root = createRoot(container);

    await act(async () => {
      root?.render(createElement(SyncHarness, { client }));
      await Promise.resolve();
      await Promise.resolve();
    });

    const externalUpdate: ApplicationSettings = {
      ...structuredClone(DEFAULT_APPLICATION_SETTINGS),
      appearance: {
        ...structuredClone(DEFAULT_APPLICATION_SETTINGS.appearance),
        projectNavigatorOpen: false,
        themeMode: "dark",
      },
    };
    act(() => {
      emitChanged(externalUpdate);
    });

    expect(useWorkbenchUiStore.getState().isProjectNavigatorOpen).toBe(false);
    expect(useWorkbenchUiStore.getState().themeMode).toBe("dark");
    expect(useAgentDirectoryStore.getState().agents).toHaveLength(
      DEFAULT_APPLICATION_SETTINGS.agentDirectory.agents.length,
    );
    expect(useApplicationSettingsStore.getState().closeBehavior).toBe(
      DEFAULT_APPLICATION_SETTINGS.general.closeBehavior,
    );
  });
});
