import { describe, expect, it, vi } from "vitest";
import path from "node:path";

const electronState = vi.hoisted(() => ({ appPath: "", isPackaged: false }));

vi.mock("electron", () => ({
  app: {
    getAppPath: () => electronState.appPath,
    get isPackaged() { return electronState.isPackaged; },
  },
  BrowserWindow: class MockBrowserWindow {
    public webContents = { on: vi.fn() };
    public setAppDetails = vi.fn();
    public isDestroyed = vi.fn(() => false);
    public setBackgroundColor = vi.fn();
    public setTitleBarOverlay = vi.fn();
    public constructor(public readonly options: Record<string, unknown>) {}
  },
}));

import {
  applyMainWindowThemeAppearance,
  createMainWindow,
  resolveMainWindowAppearance,
  resolveMainWindowTitleBarOverlay,
} from "./main-window.js";

describe("createMainWindow", () => {
  it.each([false, true])("loads the application icon in packaged mode=%s", (isPackaged) => {
    electronState.appPath = path.resolve("fixture", "desktop-app");
    electronState.isPackaged = isPackaged;
    try {
      const window = createMainWindow() as unknown as { options: Record<string, unknown>; setAppDetails: ReturnType<typeof vi.fn> };
      const iconDirectory = isPackaged ? "renderer" : "../web/public";
      const iconPath = path.resolve(electronState.appPath, iconDirectory, process.platform === "win32" ? "aster-logo.ico" : "aster-logo.png");
      expect(window.options.icon).toBe(iconPath);
      if (process.platform === "win32") expect(window.setAppDetails).toHaveBeenCalledWith({
        appId: isPackaged ? "com.agent.workbench" : "com.agent.workbench.development",
        appIconPath: isPackaged ? process.execPath : iconPath,
      });
    } finally {
      electronState.isPackaged = false;
    }
  });

  it("keeps frames and timers active when native notifications or overlays cover the window", () => {
    const window = createMainWindow() as unknown as { options: Record<string, unknown> };
    expect(window.options.webPreferences).toMatchObject({ backgroundThrottling: false });
  });
  it("allows width and height to resize independently", () => {
    const window = createMainWindow() as unknown as {
      options: Record<string, unknown>;
      setAspectRatio?: unknown;
    };

    expect(window.options).toMatchObject({
      height: 1080,
      minHeight: 720,
      minWidth: 960,
      width: 1440,
    });
    expect(window.setAspectRatio).toBeUndefined();
  });

  it("matches native window background color to the active theme", () => {
    const lightWindow = createMainWindow({ isDark: false }) as unknown as { options: Record<string, unknown> };
    const darkWindow = createMainWindow({ isDark: true }) as unknown as { options: Record<string, unknown> };
    expect(lightWindow.options.backgroundColor).toBe("#ffffff");
    expect(darkWindow.options.backgroundColor).toBe("#191a1c");
  });

  it("uses native titleBarOverlay on Windows and syncs overlay colors with theme", () => {
    const lightWindow = createMainWindow({ isDark: false }) as unknown as {
      options: Record<string, unknown>;
      setBackgroundColor: ReturnType<typeof vi.fn>;
      setTitleBarOverlay: ReturnType<typeof vi.fn>;
    };
    if (process.platform === "win32") {
      expect(lightWindow.options.frame).toBeUndefined();
      expect(lightWindow.options.titleBarStyle).toBe("hidden");
      expect(lightWindow.options.titleBarOverlay).toEqual(resolveMainWindowTitleBarOverlay(false));
    } else {
      expect(lightWindow.options.frame).toBe(false);
    }

    applyMainWindowThemeAppearance(lightWindow as unknown as Parameters<typeof applyMainWindowThemeAppearance>[0], true);
    expect(lightWindow.setBackgroundColor).toHaveBeenCalledWith("#191a1c");
    if (process.platform === "win32") {
      expect(lightWindow.setTitleBarOverlay).toHaveBeenCalledWith(resolveMainWindowTitleBarOverlay(true));
    } else {
      expect(lightWindow.setTitleBarOverlay).not.toHaveBeenCalled();
    }
  });

  it("syncs valid hex plugin theme tokens and falls back safely for CSS expressions", () => {
    const customAppearance = resolveMainWindowAppearance({
      isDark: false,
      theme: {
        baseAppearance: "dark",
        id: "nord-night",
        name: "Nord Night",
        tokens: {
          "--app-foreground": "#eceff4",
          "--app-muted-foreground": "#88c0d0",
          "--app-panel": "#2e3440",
        },
      },
    });
    expect(customAppearance).toEqual({
      backgroundColor: "#2e3440",
      isDark: true,
      symbolColor: "#88c0d0",
    });

    const fallbackAppearance = resolveMainWindowAppearance({
      isDark: true,
      theme: {
        baseAppearance: "light",
        id: "expr-light",
        name: "Expression Light",
        tokens: {
          "--app-foreground": "#123",
          "--app-muted-foreground": "color-mix(in srgb, #000 60%, transparent)",
          "--app-panel": "var(--surface)",
        },
      },
    });
    expect(fallbackAppearance).toEqual({
      backgroundColor: "#ffffff",
      isDark: false,
      symbolColor: "#112233",
    });
  });
});
