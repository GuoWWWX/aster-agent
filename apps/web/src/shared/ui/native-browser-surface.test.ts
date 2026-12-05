import { afterEach, describe, expect, it, vi } from "vitest";

import {
  hasVisibleNativeBrowserSurface,
  resetNativeBrowserSurfacesForTest,
  setNativeBrowserSurfaceVisible,
  subscribeNativeBrowserSurface,
} from "./native-browser-surface.js";

afterEach(() => {
  resetNativeBrowserSurfacesForTest();
});

describe("native-browser-surface", () => {
  it("tracks visible surfaces by sessionId and ignores idempotent updates", () => {
    const listener = vi.fn();
    const unsubscribe = subscribeNativeBrowserSurface(listener);

    expect(hasVisibleNativeBrowserSurface()).toBe(false);

    setNativeBrowserSurfaceVisible("b1", false);
    expect(listener).not.toHaveBeenCalled();

    setNativeBrowserSurfaceVisible("b1", true);
    expect(hasVisibleNativeBrowserSurface()).toBe(true);
    expect(listener).toHaveBeenCalledTimes(1);

    setNativeBrowserSurfaceVisible("b1", true);
    expect(listener).toHaveBeenCalledTimes(1);

    setNativeBrowserSurfaceVisible("b2", true);
    expect(hasVisibleNativeBrowserSurface()).toBe(true);
    expect(listener).toHaveBeenCalledTimes(2);

    setNativeBrowserSurfaceVisible("b1", false);
    expect(hasVisibleNativeBrowserSurface()).toBe(true);
    expect(listener).toHaveBeenCalledTimes(3);

    setNativeBrowserSurfaceVisible("b2", false);
    expect(hasVisibleNativeBrowserSurface()).toBe(false);
    expect(listener).toHaveBeenCalledTimes(4);

    unsubscribe();
    setNativeBrowserSurfaceVisible("b3", true);
    expect(listener).toHaveBeenCalledTimes(4);
  });

  it("resets tracked surfaces for tests", () => {
    setNativeBrowserSurfaceVisible("b1", true);
    expect(hasVisibleNativeBrowserSurface()).toBe(true);

    resetNativeBrowserSurfacesForTest();
    expect(hasVisibleNativeBrowserSurface()).toBe(false);
  });
});
