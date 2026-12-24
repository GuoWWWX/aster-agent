import {
  app,
  BrowserWindow,
  type BrowserWindowConstructorOptions,
  type WebPreferences
} from "electron";
import { existsSync } from "node:fs";
import path from "node:path";

import {
  AIR_DEFAULT_LIGHT_TOKENS,
  APPLICATION_DISPLAY_NAME,
  resolveThemeTokensForAppearance,
  type PluginThemeContribution,
  type WindowThemeAppearanceInput,
} from "@agent/protocol";
import { resolveAppIconPath } from "./app-icon.js";
import { installBrowserGuestHost } from "./managed-browser/guest-host.js";
import { installTextContextMenu } from "./text-context-menu.js";

const WINDOW_DARK_BACKGROUND_COLOR = "#161618";
const WINDOW_LIGHT_BACKGROUND_COLOR = AIR_DEFAULT_LIGHT_TOKENS["--app-panel"]!;
const TITLEBAR_OVERLAY_HEIGHT = 35;
const TITLEBAR_DARK_SYMBOL_COLOR = "#a1a1aa";
const TITLEBAR_LIGHT_SYMBOL_COLOR = AIR_DEFAULT_LIGHT_TOKENS["--app-muted-foreground"]!;
const HEX_COLOR_PATTERN = /^#(?:[0-9a-fA-F]{3}|[0-9a-fA-F]{6}|[0-9a-fA-F]{8})$/u;
const WINDOW_MIN_HEIGHT = 720;
const WINDOW_MIN_WIDTH = 960;
const WINDOW_START_HEIGHT = 1080;
const WINDOW_START_WIDTH = 1440;

export type MainWindowThemeAppearance = {
  backgroundColor: string;
  hasWallpaper?: boolean;
  isDark: boolean;
  symbolColor: string;
};

function normalizeHexColor(value: string | undefined): string | null {
  if (value === undefined) return null;
  const trimmed = value.trim();
  if (!HEX_COLOR_PATTERN.test(trimmed)) return null;
  if (trimmed.length === 4) {
    return `#${trimmed[1]}${trimmed[1]}${trimmed[2]}${trimmed[2]}${trimmed[3]}${trimmed[3]}`.toLowerCase();
  }
  return trimmed.toLowerCase();
}

export function resolveMainWindowBackgroundColor(isDark: boolean): string {
  return isDark ? WINDOW_DARK_BACKGROUND_COLOR : WINDOW_LIGHT_BACKGROUND_COLOR;
}

export function resolveMainWindowAppearance(options: {
  hasWallpaper?: boolean;
  isDark: boolean;
  theme?: PluginThemeContribution | null | undefined;
}): MainWindowThemeAppearance {
  const preferredAppearance = options.isDark ? "dark" : "light";
  const resolvedTheme =
    options.theme !== undefined && options.theme !== null
      ? resolveThemeTokensForAppearance(options.theme, preferredAppearance)
      : null;
  const effectiveIsDark = resolvedTheme !== null
    ? resolvedTheme.appearance === "dark"
    : options.isDark;
  const fallbackBackground = resolveMainWindowBackgroundColor(effectiveIsDark);
  const tokens = resolvedTheme?.tokens;
  const backgroundColor = normalizeHexColor(tokens?.["--app-panel"]) ?? fallbackBackground;
  const symbolColor = options.hasWallpaper
    ? normalizeHexColor(tokens?.["--app-foreground"]) ?? (effectiveIsDark ? "#e4e4e7" : "#1e293b")
    : normalizeHexColor(tokens?.["--app-muted-foreground"]) ?? (effectiveIsDark ? TITLEBAR_DARK_SYMBOL_COLOR : TITLEBAR_LIGHT_SYMBOL_COLOR);
  return {
    backgroundColor,
    ...(options.hasWallpaper ? { hasWallpaper: true } : {}),
    isDark: effectiveIsDark,
    symbolColor,
  };
}

function toAppearance(value: boolean | MainWindowThemeAppearance): MainWindowThemeAppearance {
  return typeof value === "boolean" ? resolveMainWindowAppearance({ isDark: value }) : value;
}

export function resolveMainWindowTitleBarOverlay(
  appearance: boolean | MainWindowThemeAppearance,
): {
  color: string;
  height: number;
  symbolColor: string;
} {
  const resolved = toAppearance(appearance);
  // CSS paints the entire titlebar, including the reserved native hit area.
  return {
    color: "#00000000",
    height: TITLEBAR_OVERLAY_HEIGHT,
    symbolColor: resolved.symbolColor,
  };
}

export function applyMainWindowThemeAppearance(
  window: BrowserWindow,
  appearance: boolean | MainWindowThemeAppearance,
): void {
  if (window.isDestroyed()) return;
  const resolved = toAppearance(appearance);
  window.setBackgroundColor(resolved.backgroundColor);
  if (process.platform === "win32" && typeof window.setTitleBarOverlay === "function") {
    window.setTitleBarOverlay(resolveMainWindowTitleBarOverlay(resolved));
  }
}

export function normalizeMainWindowThemeAppearance(
  input: WindowThemeAppearanceInput,
): MainWindowThemeAppearance {
  const fallback = resolveMainWindowAppearance({
    hasWallpaper: input.hasWallpaper,
    isDark: input.isDark,
  });
  return {
    backgroundColor: normalizeHexColor(input.backgroundColor) ?? fallback.backgroundColor,
    ...(input.hasWallpaper ? { hasWallpaper: true } : {}),
    isDark: input.isDark,
    symbolColor: normalizeHexColor(input.symbolColor) ?? fallback.symbolColor,
  };
}

/**
 * Electron's legacy remote module is intentionally disabled. Renderer code can
 * only reach the named API exposed by the preload script.
 */
type SecuredWebPreferences = WebPreferences & {
  enableRemoteModule: false;
};

function getPreloadPath(): string {
  return path.resolve(__dirname, "../preload/index.cjs");
}

export function getAppUserModelId(): string {
  return app.isPackaged ? "com.agent.workbench" : "com.agent.workbench.development";
}

export function createMainWindow(options: {
  hasWallpaper?: boolean;
  isDark?: boolean;
  theme?: PluginThemeContribution | null;
} = {}): BrowserWindow {
  const appearance = resolveMainWindowAppearance({
    ...(options.hasWallpaper === undefined ? {} : { hasWallpaper: options.hasWallpaper }),
    isDark: options.isDark ?? true,
    theme: options.theme,
  });
  const webPreferences: SecuredWebPreferences = {
    backgroundThrottling: false,
    contextIsolation: true,
    enableRemoteModule: false,
    nodeIntegration: false,
    preload: getPreloadPath(),
    sandbox: true,
    webviewTag: true,
    webSecurity: true
  };

  const iconPath = resolveAppIconPath()
    ?? path.resolve(app.getAppPath(), app.isPackaged ? "renderer" : "../web/public",
      process.platform === "win32" ? "aster-logo.ico" : "aster-logo.png");
  if (
    process.platform === "darwin"
    && !app.isPackaged
    && typeof app.dock?.setIcon === "function"
    && existsSync(iconPath)
  ) {
    app.dock.setIcon(iconPath);
  }
  const browserWindowOptions: BrowserWindowConstructorOptions = {
    backgroundColor: appearance.backgroundColor,
    height: WINDOW_START_HEIGHT,
    icon: iconPath,
    minHeight: WINDOW_MIN_HEIGHT,
    minWidth: WINDOW_MIN_WIDTH,
    show: false,
    title: APPLICATION_DISPLAY_NAME,
    width: WINDOW_START_WIDTH,
    webPreferences
  };

  if (process.platform === "win32") {
    browserWindowOptions.titleBarStyle = "hidden";
    browserWindowOptions.titleBarOverlay = resolveMainWindowTitleBarOverlay(appearance);
  } else {
    browserWindowOptions.frame = false;
    if (process.platform === "darwin") {
      browserWindowOptions.titleBarStyle = "hiddenInset";
    }
  }

  const window = new BrowserWindow(browserWindowOptions);
  installBrowserGuestHost(window.webContents);
  if (typeof window.on === "function") {
    const setBackgroundThrottling = (allowed: boolean): void => {
      if (!window.isDestroyed()) window.webContents.setBackgroundThrottling?.(allowed);
    };
    window.on("minimize", () => setBackgroundThrottling(true));
    window.on("hide", () => setBackgroundThrottling(true));
    window.on("restore", () => setBackgroundThrottling(false));
    window.on("show", () => setBackgroundThrottling(false));
  }
  if (process.platform === "win32") {
    window.setAppDetails({ appId: getAppUserModelId(), appIconPath: app.isPackaged ? process.execPath : iconPath });
  }
  installTextContextMenu(window);

  return window;
}
