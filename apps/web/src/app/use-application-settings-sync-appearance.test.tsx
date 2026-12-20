// @vitest-environment jsdom
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { DEFAULT_APPLICATION_SETTINGS, type ApplicationSettings } from "@agent/protocol";
import { TooltipProvider } from "@agent/ui";
import { AppShell } from "../components/layout/app-shell.js";
import { MockAgentClient } from "@agent/client";
import { useAgentDirectoryStore } from "../stores/agent-directory-store.js";
import { useApplicationSettingsStore } from "../stores/application-settings-store.js";
import { useWorkbenchUiStore } from "../stores/workbench-ui-store.js";
import { useApplicationSettingsSync } from "./use-application-settings-sync.js";

function SyncHarness({ agentClient }: { agentClient: MockAgentClient }) {
  useApplicationSettingsSync(agentClient);
  return null;
}

let root: Root | null = null;

beforeEach(() => {
  Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });
  vi.stubGlobal("ResizeObserver", class {
    observe(): void {}
    unobserve(): void {}
    disconnect(): void {}
  });
  vi.useFakeTimers();
  const defaults = structuredClone(DEFAULT_APPLICATION_SETTINGS);
  useWorkbenchUiStore.getState().hydrateAppearance(defaults.appearance);
  useAgentDirectoryStore.getState().hydrate(defaults.agentDirectory);
  useApplicationSettingsStore.getState().hydrateGeneralConfiguration(defaults.general);
  useApplicationSettingsStore.getState().hydratePermissionPolicies(defaults.permissionPolicies);
});

afterEach(() => {
  act(() => root?.unmount());
  root = null;
  document.body.replaceChildren();
  vi.useRealTimers();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

describe("appearance zero-delay sync & titlebar appearance IPC", () => {
  it("flushes themeMode, themeId, and wallpaper kind changes at delay=0 instead of waiting 450ms", async () => {
    const client = new MockAgentClient();
    const saveSpy = vi.spyOn(client, "saveApplicationSettings");
    const container = document.createElement("div");
    document.body.append(container);
    root = createRoot(container);

    await act(async () => {
      root?.render(<SyncHarness agentClient={client} />);
      await Promise.resolve();
    });

    act(() => {
      useWorkbenchUiStore.getState().setThemeMode("dark");
    });
    await act(async () => {
      await vi.advanceTimersByTimeAsync(1);
    });
    expect(saveSpy).toHaveBeenCalledTimes(1);
    expect((saveSpy.mock.calls[0]?.[0] as ApplicationSettings).appearance.themeMode).toBe("dark");

    act(() => {
      useWorkbenchUiStore.getState().setWallpaper({
        ...useWorkbenchUiStore.getState().wallpaper,
        kind: "preset",
        presetId: "aurora-lake",
      });
    });
    await act(async () => {
      await vi.advanceTimersByTimeAsync(1);
    });
    expect(saveSpy).toHaveBeenCalledTimes(2);
    expect((saveSpy.mock.calls[1]?.[0] as ApplicationSettings).appearance.wallpaper.kind).toBe("preset");

    act(() => {
      useWorkbenchUiStore.getState().setThemeId("custom.theme");
    });
    await act(async () => {
      await vi.advanceTimersByTimeAsync(1);
    });
    expect(saveSpy).toHaveBeenCalledTimes(3);
    expect((saveSpy.mock.calls[2]?.[0] as ApplicationSettings).appearance.themeId).toBe("custom.theme");
  });

  it("calls syncWindowThemeAppearance immediately when AppShell switches light/dark theme", () => {
    const client = new MockAgentClient();
    const syncSpy = vi.spyOn(client, "syncWindowThemeAppearance");
    const container = document.createElement("div");
    document.body.append(container);
    root = createRoot(container);

    act(() => {
      root?.render(
        <TooltipProvider>
          <AppShell
            agentClient={client}
            filePanel={<div>右侧工作区</div>}
            mainContent={<div>主工作区</div>}
            projectNavigator={<div>导航</div>}
          />
        </TooltipProvider>,
      );
    });
    expect(syncSpy).toHaveBeenLastCalledWith(expect.objectContaining({
      hasWallpaper: false,
      isDark: false,
    }));

    act(() => {
      useWorkbenchUiStore.getState().setThemeMode("dark");
    });
    expect(syncSpy).toHaveBeenLastCalledWith(expect.objectContaining({
      hasWallpaper: false,
      isDark: true,
    }));
  });
});
