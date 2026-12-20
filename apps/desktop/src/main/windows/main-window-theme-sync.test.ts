import { describe, expect, it, vi } from "vitest";

vi.mock("electron", () => ({
  app: { getAppPath: () => "", isPackaged: false },
  BrowserWindow: class {},
}));

import {
  normalizeMainWindowThemeAppearance,
  resolveMainWindowTitleBarOverlay,
} from "./main-window.js";

describe("normalizeMainWindowThemeAppearance", () => {
  it("resolves default dark and light window & titlebar colors from renderer flags", () => {
    const dark = normalizeMainWindowThemeAppearance({
      hasWallpaper: false,
      isDark: true,
    });
    expect(dark).toEqual({
      backgroundColor: "#161618",
      isDark: true,
      symbolColor: "#a1a1aa",
    });
    expect(resolveMainWindowTitleBarOverlay(dark)).toEqual({
      color: "#00000000",
      height: 35,
      symbolColor: "#a1a1aa",
    });

    const light = normalizeMainWindowThemeAppearance({
      hasWallpaper: false,
      isDark: false,
    });
    expect(light).toEqual({
      backgroundColor: "#f3f5f9",
      isDark: false,
      symbolColor: "#5a6b85",
    });
  });

  it("lets the page paint behind the native controls for each theme", () => {
    for (const [isDark, symbolColor] of [[false, "#456789"], [true, "#abcdef"]] as const) {
      const appearance = normalizeMainWindowThemeAppearance({ isDark, hasWallpaper: false, symbolColor, titlebarColor: "#123456" });
      expect(resolveMainWindowTitleBarOverlay(appearance)).toEqual({ height: 35, color: "#00000000", symbolColor });
    }
  });

  it("normalizes short hex tokens and preserves wallpaper transparency", () => {
    const custom = normalizeMainWindowThemeAppearance({
      backgroundColor: "#ABC",
      hasWallpaper: true,
      isDark: true,
      symbolColor: "#def",
      titlebarColor: "#102030",
    });
    expect(custom).toEqual({
      backgroundColor: "#aabbcc",
      hasWallpaper: true,
      isDark: true,
      symbolColor: "#ddeeff",
    });
    expect(resolveMainWindowTitleBarOverlay(custom)).toEqual({
      color: "#00000000",
      height: 35,
      symbolColor: "#ddeeff",
    });
  });
});
