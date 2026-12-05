import {
  app,
  BrowserWindow,
  type BrowserWindowConstructorOptions,
  type WebPreferences
} from "electron";
import path from "node:path";

import { APPLICATION_DISPLAY_NAME, type PluginThemeContribution } from "@agent/protocol";
import { installTextContextMenu } from "./text-context-menu.js";

const WINDOW_DARK_BACKGROUND_COLOR = "#191a1c";
const WINDOW_LIGHT_BACKGROUND_COLOR = "#ffffff";
const TITLEBAR_OVERLAY_HEIGHT = 35;
const TITLEBAR_DARK_SYMBOL_COLOR = "#b4b8c0";
const TITLEBAR_LIGHT_SYMBOL_COLOR = "#626773";
const HEX_COLOR_PATTERN = /^#(?:[0-9a-fA-F]{3}|[0-9a-fA-F]{6})$/u;
const WINDOW_MIN_HEIGHT = 720;
const WINDOW_MIN_WIDTH = 960;
const WINDOW_START_HEIGHT = 1080;
const WINDOW_START_WIDTH = 1440;

export type MainWindowThemeAppearance = {
  backgroundColor: string;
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
  isDark: boolean;
  theme?: PluginThemeContribution | null | undefined;
}): MainWindowThemeAppearance {
  const effectiveIsDark = options.theme?.baseAppearance !== undefined
    ? options.theme.baseAppearance === "dark"
    : options.isDark;
  const fallbackBackground = resolveMainWindowBackgroundColor(effectiveIsDark);
  const fallbackSymbol = effectiveIsDark ? TITLEBAR_DARK_SYMBOL_COLOR : TITLEBAR_LIGHT_SYMBOL_COLOR;
  const tokens = options.theme?.tokens;
  return {
    backgroundColor: normalizeHexColor(tokens?.["--app-panel"]) ?? fallbackBackground,
    isDark: effectiveIsDark,
    symbolColor: normalizeHexColor(tokens?.["--app-muted-foreground"])
      ?? normalizeHexColor(tokens?.["--app-foreground"])
      ?? fallbackSymbol,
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
  return {
    color: resolved.backgroundColor,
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
  isDark?: boolean;
  theme?: PluginThemeContribution | null;
} = {}): BrowserWindow {
  const appearance = resolveMainWindowAppearance({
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
    webviewTag: false,
    webSecurity: true
  };

  const iconPath = path.resolve(app.getAppPath(), app.isPackaged ? "renderer" : "../web/public",
    process.platform === "win32" ? "aster-logo.ico" : "aster-logo.png");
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
  if (process.platform === "win32") {
    window.setAppDetails({ appId: getAppUserModelId(), appIconPath: app.isPackaged ? process.execPath : iconPath });
  }
  installTextContextMenu(window);

  return window;
}
