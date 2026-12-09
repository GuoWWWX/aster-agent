// @vitest-environment jsdom

import { DEFAULT_APPEARANCE_WALLPAPER, DEFAULT_ICON_THEME_ID } from "@agent/protocol";
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { TooltipProvider } from "@agent/ui";
import { AppShell } from "../../../components/layout/app-shell.js";
import { MockAgentClient } from "@agent/client";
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

function installMatchMediaMock(initialDark: boolean) {
  let matches = initialDark;
  const listeners = new Set<(event: MediaQueryListEvent) => void>();
  Object.defineProperty(window, "matchMedia", {
    configurable: true,
    value: vi.fn((query: string) => ({
      addEventListener: (_type: string, listener: (event: MediaQueryListEvent) => void) => {
        listeners.add(listener);
      },
      addListener: (listener: (event: MediaQueryListEvent) => void) => {
        listeners.add(listener);
      },
      dispatchEvent: () => true,
      matches: query.includes("prefers-color-scheme: dark") ? matches : false,
      media: query,
      onchange: null,
      removeEventListener: (_type: string, listener: (event: MediaQueryListEvent) => void) => {
        listeners.delete(listener);
      },
      removeListener: (listener: (event: MediaQueryListEvent) => void) => {
        listeners.delete(listener);
      },
    })),
  });
  return {
    setDark: (nextDark: boolean) => {
      matches = nextDark;
      const event = { matches: nextDark } as MediaQueryListEvent;
      for (const listener of [...listeners]) {
        listener(event);
      }
    },
  };
}

beforeEach(() => {
  Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });
  useWorkbenchUiStore.setState({
    activeActivity: "settings",
    appearanceThemeCenterTab: null,
    customWallpapersRevision: 0,
    iconThemeId: DEFAULT_ICON_THEME_ID,
    pluginCatalogRevision: 0,
    settingsSection: "appearance",
    themeId: null,
    themeMode: "system",
    wallpaper: structuredClone(DEFAULT_APPEARANCE_WALLPAPER),
  });
});

afterEach(() => {
  act(() => root?.unmount());
  root = null;
  document.body.replaceChildren();
  document.documentElement.removeAttribute("data-theme");
  delete document.documentElement.dataset.pluginTheme;
  delete document.documentElement.dataset.iconTheme;
  delete document.documentElement.dataset.hasWallpaper;
  document.documentElement.removeAttribute("style");
  Reflect.deleteProperty(window, "matchMedia");
  vi.restoreAllMocks();
});

describe("AppearanceSettings & dedicated Theme Center", () => {
  it("enters the dedicated Theme Center subpage, switches system/light/dark modes, and adapts themes", () => {
    const media = installMatchMediaMock(false);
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
              mainContent={<AppearanceSettings agentClient={client} />}
              projectNavigator={<div />}
            />
          </TooltipProvider>
        </ExtensionRegistryProvider>,
      );
    });

    expect(document.documentElement.dataset.theme).toBe("light");

    act(() => {
      clickButton(container, "进入主题与个性化中心").click();
    });
    expect(container.querySelector("#theme-center-heading")?.textContent).toBe("主题与个性化");

    act(() => {
      clickButton(container, "蔚蓝深海").click();
    });
    expect(useWorkbenchUiStore.getState()).toMatchObject({
      themeId: "builtin.themes:midnight-ocean",
      themeMode: "system",
    });
    expect(document.documentElement.dataset.theme).toBe("light");
    expect(document.documentElement.style.getPropertyValue("--app-panel")).toBe("#f3f7fe");

    act(() => {
      media.setDark(true);
    });
    expect(document.documentElement.dataset.theme).toBe("dark");
    expect(document.documentElement.style.getPropertyValue("--app-panel")).toBe("#0f192d");

    act(() => {
      clickButton(container, "浅色").click();
    });
    expect(useWorkbenchUiStore.getState()).toMatchObject({
      themeId: "builtin.themes:midnight-ocean",
      themeMode: "light",
    });
    expect(document.documentElement.dataset.theme).toBe("light");
    expect(document.documentElement.style.getPropertyValue("--app-panel")).toBe("#f3f7fe");

    act(() => {
      clickButton(container, "Air 默认质感").click();
    });
    expect(useWorkbenchUiStore.getState().themeId).toBeNull();
    expect(document.documentElement.style.getPropertyValue("--app-panel")).toBe("");
  });

  it("switches icon themes and applies built-in dynamic & custom wallpapers", async () => {
    installMatchMediaMock(true);
    const client = new MockAgentClient();
    const container = document.createElement("div");
    document.body.append(container);
    root = createRoot(container);

    await act(async () => {
      root?.render(
        <ExtensionRegistryProvider agentClient={client}>
          <TooltipProvider>
            <AppShell
              agentClient={client}
              filePanel={<div />}
              mainContent={<AppearanceSettings agentClient={client} />}
              projectNavigator={<div />}
            />
          </TooltipProvider>
        </ExtensionRegistryProvider>,
      );
      await flushPromises();
    });

    act(() => {
      clickButton(container, "图标主题").click();
    });
    expect(container.querySelector("#theme-center-heading")).not.toBeNull();

    act(() => {
      clickButton(container, "鲜明炫彩").click();
    });
    expect(useWorkbenchUiStore.getState().iconThemeId).toBe("vivid");
    expect(document.documentElement.dataset.iconTheme).toBe("vivid");

    act(() => {
      clickButton(container, "壁纸与动态背景").click();
    });

    act(() => {
      clickButton(container, "极光流影").click();
    });
    expect(useWorkbenchUiStore.getState().wallpaper).toMatchObject({
      kind: "preset",
      presetId: "dynamic:aurora",
      surfaceOpacity: 0.42,
    });
    expect(document.documentElement.dataset.hasWallpaper).toBe("true");
    expect(document.documentElement.style.getPropertyValue("--app-wallpaper-surface-mix")).toBe("42%");
    expect(document.documentElement.style.getPropertyValue("--app-wallpaper-chrome-mix")).toBe("39%");
    expect(document.documentElement.style.getPropertyValue("--app-wallpaper-card-mix")).toBe("50%");
    expect(document.documentElement.style.getPropertyValue("--app-wallpaper-glass-blur")).toBe("10px");
    expect(container.querySelector('[data-slot="workbench-wallpaper"]')).not.toBeNull();

    const surfaceSlider = container.querySelector<HTMLInputElement>('input[aria-label="界面遮罩不透明度"]');
    expect(surfaceSlider).not.toBeNull();
    act(() => {
      Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")?.set?.call(surfaceSlider, "0");
      surfaceSlider?.dispatchEvent(new Event("input", { bubbles: true }));
      surfaceSlider?.dispatchEvent(new Event("change", { bubbles: true }));
    });
    expect(useWorkbenchUiStore.getState().wallpaper.surfaceOpacity).toBe(0);
    expect(document.documentElement.style.getPropertyValue("--app-wallpaper-surface-mix")).toBe("0%");
    expect(document.documentElement.style.getPropertyValue("--app-wallpaper-glass-blur")).toBe("0px");

    act(() => {
      clickButton(container, "恢复推荐参数").click();
    });
    expect(useWorkbenchUiStore.getState().wallpaper).toMatchObject({
      blur: DEFAULT_APPEARANCE_WALLPAPER.blur,
      kind: "preset",
      opacity: DEFAULT_APPEARANCE_WALLPAPER.opacity,
      presetId: "dynamic:aurora",
      surfaceOpacity: DEFAULT_APPEARANCE_WALLPAPER.surfaceOpacity,
    });

    await act(async () => {
      clickButton(container, "导入自定义壁纸").click();
      await flushPromises();
    });
    expect(useWorkbenchUiStore.getState().wallpaper.kind).toBe("custom");
    expect(container.textContent).toContain("自定义壁纸 1");

    act(() => {
      clickButton(container, "关闭壁纸").click();
    });
    expect(useWorkbenchUiStore.getState().wallpaper.kind).toBe("none");
    expect(document.documentElement.dataset.hasWallpaper).toBeUndefined();
    expect(document.documentElement.style.getPropertyValue("--app-wallpaper-surface-mix")).toBe("");
    expect(document.documentElement.style.getPropertyValue("--app-wallpaper-chrome-mix")).toBe("");
    expect(document.documentElement.style.getPropertyValue("--app-wallpaper-card-mix")).toBe("");
    expect(document.documentElement.style.getPropertyValue("--app-wallpaper-glass-blur")).toBe("");

    act(() => {
      clickButton(container, "返回外观设置").click();
    });
    expect(container.querySelector("#theme-center-heading")).toBeNull();
    expect(container.textContent).toContain("图标：鲜明炫彩");
  });

  it("opens workbench visual preview modal for a theme and links to Plugin Marketplace", async () => {
    installMatchMediaMock(false);
    const client = new MockAgentClient();
    const container = document.createElement("div");
    document.body.append(container);
    root = createRoot(container);

    await act(async () => {
      root?.render(
        <ExtensionRegistryProvider agentClient={client}>
          <TooltipProvider>
            <AppearanceSettings agentClient={client} />
          </TooltipProvider>
        </ExtensionRegistryProvider>,
      );
      await flushPromises();
    });

    act(() => {
      clickButton(container, "进入主题与个性化中心").click();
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

  it("restores the Theme Center subpage and selected tab after remounting AppearanceSettings", async () => {
    installMatchMediaMock(false);
    const client = new MockAgentClient();
    const container = document.createElement("div");
    document.body.append(container);
    root = createRoot(container);

    await act(async () => {
      root?.render(
        <ExtensionRegistryProvider agentClient={client}>
          <TooltipProvider>
            <AppearanceSettings agentClient={client} />
          </TooltipProvider>
        </ExtensionRegistryProvider>,
      );
      await flushPromises();
    });

    act(() => {
      clickButton(container, "图标主题").click();
    });
    expect(container.querySelector("#theme-center-heading")?.textContent).toBe("主题与个性化");
    expect(useWorkbenchUiStore.getState().appearanceThemeCenterTab).toBe("icons");

    act(() => {
      root?.unmount();
    });
    root = createRoot(container);

    await act(async () => {
      root?.render(
        <ExtensionRegistryProvider agentClient={client}>
          <TooltipProvider>
            <AppearanceSettings agentClient={client} />
          </TooltipProvider>
        </ExtensionRegistryProvider>,
      );
      await flushPromises();
    });

    expect(container.querySelector("#theme-center-heading")?.textContent).toBe("主题与个性化");
    expect(clickButton(container, "图标主题").getAttribute("aria-pressed")).toBe("true");
    expect(container.textContent).toContain("IDEA 2026");

    act(() => {
      clickButton(container, "返回外观设置").click();
    });
    expect(useWorkbenchUiStore.getState().appearanceThemeCenterTab).toBeNull();
    expect(container.querySelector("#theme-center-heading")).toBeNull();
  });
});
