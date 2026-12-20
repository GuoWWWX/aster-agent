import { describe, expect, it, vi } from "vitest";
import { EventEmitter } from "node:events";
import { readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const electronState = vi.hoisted(() => ({ appPath: "", isPackaged: false }));

vi.mock("electron", () => ({
  app: {
    getAppPath: () => electronState.appPath,
    get isPackaged() { return electronState.isPackaged; },
  },
  BrowserWindow: class MockBrowserWindow extends EventEmitter {
    public webContents = Object.assign(new EventEmitter(), { setBackgroundThrottling: vi.fn() });
    public setAppDetails = vi.fn();
    public isDestroyed = vi.fn(() => false);
    public setBackgroundColor = vi.fn();
    public setTitleBarOverlay = vi.fn();
    public constructor(public readonly options: Record<string, unknown>) {
      super();
    }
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

  it("keeps frames and timers active when native notifications or overlays cover the window, and throttles when minimized or hidden", () => {
    const window = createMainWindow() as unknown as EventEmitter & {
      options: Record<string, unknown>;
      webContents: { setBackgroundThrottling: ReturnType<typeof vi.fn> };
    };
    expect(window.options.webPreferences).toMatchObject({ backgroundThrottling: false });

    window.emit("minimize");
    expect(window.webContents.setBackgroundThrottling).toHaveBeenLastCalledWith(true);

    window.emit("restore");
    expect(window.webContents.setBackgroundThrottling).toHaveBeenLastCalledWith(false);

    window.emit("hide");
    expect(window.webContents.setBackgroundThrottling).toHaveBeenLastCalledWith(true);

    window.emit("show");
    expect(window.webContents.setBackgroundThrottling).toHaveBeenLastCalledWith(false);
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

  it("matches native window background color to the Air light and dark theme", () => {
    const lightWindow = createMainWindow({ isDark: false }) as unknown as { options: Record<string, unknown> };
    const darkWindow = createMainWindow({ isDark: true }) as unknown as { options: Record<string, unknown> };
    expect(lightWindow.options.backgroundColor).toBe("#f3f5f9");
    expect(darkWindow.options.backgroundColor).toBe("#161618");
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
    expect(lightWindow.setBackgroundColor).toHaveBeenCalledWith("#161618");
    if (process.platform === "win32") {
      expect(lightWindow.setTitleBarOverlay).toHaveBeenCalledWith(resolveMainWindowTitleBarOverlay(true));
    } else {
      expect(lightWindow.setTitleBarOverlay).not.toHaveBeenCalled();
    }
  });

  it("syncs adaptive and single-mode plugin theme tokens and falls back safely for CSS expressions", () => {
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
          "--app-titlebar": "#242933",
        },
      },
    });
    expect(customAppearance).toEqual({
      backgroundColor: "#2e3440",
      isDark: true,
      symbolColor: "#88c0d0",
    });

    const adaptiveDark = resolveMainWindowAppearance({
      isDark: true,
      theme: {
        baseAppearance: "light",
        darkTokens: {
          "--app-muted-foreground": "#a1a1aa",
          "--app-panel": "#1f1a15",
          "--app-titlebar": "#13100d",
        },
        id: "adaptive",
        lightTokens: {
          "--app-muted-foreground": "#6d5d4e",
          "--app-panel": "#faf6ee",
          "--app-titlebar": "#f4ecdc",
        },
        name: "Adaptive",
        tokens: {
          "--app-panel": "#faf6ee",
        },
      },
    });
    expect(adaptiveDark).toEqual({
      backgroundColor: "#1f1a15",
      isDark: true,
      symbolColor: "#a1a1aa",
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
      backgroundColor: "#f3f5f9",
      isDark: false,
      symbolColor: "#5a6b85",
    });
  });

  it("scopes dark --app-* root tokens and wires surface CSS variables without hardcoded main backgrounds", () => {
    const repoRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../../../../..");
    const webTokensCss = readFileSync(path.join(repoRoot, "apps/web/src/styles/tokens.css"), "utf8");
    const uiTokensCss = readFileSync(path.join(repoRoot, "packages/ui/src/styles/tokens.css"), "utf8");
    const shellCss = readFileSync(path.join(repoRoot, "apps/web/src/styles/shell.css"), "utf8");
    const workspaceCss = readFileSync(path.join(repoRoot, "apps/web/src/features/chat/workspace-content.css"), "utf8");

    expect(webTokensCss).toContain(':root[data-theme="dark"]');
    expect(webTokensCss).not.toMatch(/^\s*\[data-theme="dark"\]/mu);
    expect(uiTokensCss).toContain(':root[data-theme="dark"]');
    expect(uiTokensCss).not.toMatch(/^\s*(?:\[data-theme="dark"\]|\.dark)\b/mu);
    expect(shellCss).toMatch(/\.app-titlebar\s*\{[^}]*background:\s*var\(--app-titlebar\)/u);
    expect(shellCss).toMatch(/\.workbench-sidebar--right\s*>\s*\.workbench-panel\s*\{[^}]*background:\s*var\(--app-right-panel/u);
    expect(workspaceCss).toMatch(/\.conversation-workspace__surface\s*\{[^}]*background:\s*var\(--app-panel\)/u);
  });

  it("makes Windows titleBarOverlay transparent when wallpaper is active", () => {
    const darkWallpaperAppearance = resolveMainWindowAppearance({ hasWallpaper: true, isDark: true });
    expect(resolveMainWindowTitleBarOverlay(darkWallpaperAppearance)).toEqual({
      color: "#00000000",
      height: 35,
      symbolColor: "#e4e4e7",
    });

    const lightWallpaperAppearance = resolveMainWindowAppearance({ hasWallpaper: true, isDark: false });
    expect(resolveMainWindowTitleBarOverlay(lightWallpaperAppearance)).toEqual({
      color: "#00000000",
      height: 35,
      symbolColor: "#1e293b",
    });

    const mockWindow = createMainWindow({ hasWallpaper: true, isDark: true }) as unknown as {
      options: Record<string, unknown>;
      setBackgroundColor: ReturnType<typeof vi.fn>;
      setTitleBarOverlay: ReturnType<typeof vi.fn>;
    };
    if (process.platform === "win32") {
      expect(mockWindow.options.titleBarOverlay).toEqual({
        color: "#00000000",
        height: 35,
        symbolColor: "#e4e4e7",
      });
    }

    applyMainWindowThemeAppearance(
      mockWindow as unknown as Parameters<typeof applyMainWindowThemeAppearance>[0],
      lightWallpaperAppearance,
    );
    if (process.platform === "win32") {
      expect(mockWindow.setTitleBarOverlay).toHaveBeenCalledWith({
        color: "#00000000",
        height: 35,
        symbolColor: "#1e293b",
      });
    }
  });
});
