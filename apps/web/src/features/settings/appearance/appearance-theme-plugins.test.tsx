// @vitest-environment jsdom

import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { TooltipProvider } from "@agent/ui";
import { AppShell } from "../../../components/layout/app-shell.js";
import { MockAgentClient } from "../../../runtime/index.js";
import { ExtensionRegistryProvider } from "../../../shared/extensions/index.js";
import { useWorkbenchUiStore } from "../../../stores/workbench-ui-store.js";
import { AppearanceSettings } from "./appearance-settings-page.js";

let root: Root | null = null;

function flushPromises(): Promise<void> {
  return new Promise((resolve) => {
    setTimeout(resolve, 0);
  });
}

function clickButton(rootNode: ParentNode, text: string): HTMLButtonElement {
  const buttons = [...rootNode.querySelectorAll("button")];
  const target =
    buttons.find((button) => button.textContent?.trim() === text)
    ?? buttons.find((button) => button.textContent?.includes(text));
  expect(target).toBeDefined();
  return target as HTMLButtonElement;
}

beforeEach(() => {
  Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });
  useWorkbenchUiStore.setState({
    activeActivity: "settings",
    pluginCatalogRevision: 0,
    settingsSection: "appearance",
    themeId: null,
    themeMode: "light",
  });
});

afterEach(() => {
  act(() => root?.unmount());
  root = null;
  document.body.replaceChildren();
  document.documentElement.removeAttribute("data-theme");
  delete document.documentElement.dataset.pluginTheme;
  document.documentElement.removeAttribute("style");
  vi.restoreAllMocks();
});

describe("AppearanceSettings & plugin themes", () => {
  it("activates a plugin theme, applies --app-* CSS variables onto documentElement, and clears cleanly on default reset", () => {
    const client = new MockAgentClient();
    const container = document.createElement("div");
    document.body.append(container);
    root = createRoot(container);

    act(() => {
      root?.render(
        <ExtensionRegistryProvider agentClient={client}>
          <TooltipProvider>
            <AppShell
              agentClient={client}
              filePanel={<div />}
              mainContent={<AppearanceSettings />}
              projectNavigator={<div />}
            />
          </TooltipProvider>
        </ExtensionRegistryProvider>,
      );
    });

    const oceanButton = [...container.querySelectorAll("button")].find((button) =>
      button.textContent?.includes("午夜深海"),
    );
    expect(oceanButton).toBeDefined();

    act(() => {
      oceanButton?.click();
    });

    expect(useWorkbenchUiStore.getState()).toMatchObject({
      themeId: "builtin.themes:midnight-ocean",
      themeMode: "dark",
    });
    expect(document.documentElement.dataset.theme).toBe("dark");
    expect(document.documentElement.dataset.pluginTheme).toBe("builtin.themes:midnight-ocean");
    expect(document.documentElement.style.getPropertyValue("--app-accent")).toBe("#38bdf8");

    const defaultLightButton = [...container.querySelectorAll("button")].find((button) =>
      button.textContent?.includes("默认浅色"),
    );
    expect(defaultLightButton).toBeDefined();
    act(() => {
      defaultLightButton?.click();
    });

    expect(useWorkbenchUiStore.getState()).toMatchObject({
      themeId: null,
      themeMode: "light",
    });
    expect(document.documentElement.dataset.theme).toBe("light");
    expect(document.documentElement.dataset.pluginTheme).toBeUndefined();
    expect(document.documentElement.style.getPropertyValue("--app-accent")).toBe("");
  });

  it("opens workbench visual preview modal for a theme and links to Plugin Marketplace", async () => {
    const client = new MockAgentClient();
    const container = document.createElement("div");
    document.body.append(container);
    root = createRoot(container);

    await act(async () => {
      root?.render(
        <ExtensionRegistryProvider agentClient={client}>
          <TooltipProvider>
            <AppearanceSettings />
          </TooltipProvider>
        </ExtensionRegistryProvider>,
      );
      await flushPromises();
    });

    act(() => {
      clickButton(container, "效果预览").click();
    });
    await act(async () => {
      await flushPromises();
    });

    expect(document.body.textContent).toContain("工作台界面效果预览");
    expect(document.body.textContent).toContain("主题核心色板");

    act(() => {
      clickButton(document, "关闭").click();
    });
    await act(async () => {
      await flushPromises();
    });

    act(() => {
      clickButton(container, "前往插件市场获取更多主题").click();
    });
    expect(useWorkbenchUiStore.getState().settingsSection).toBe("plugins");
  });
});
