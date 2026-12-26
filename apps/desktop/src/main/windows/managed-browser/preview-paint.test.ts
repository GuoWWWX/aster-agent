import { afterEach, expect, it, vi } from "vitest";
import { EventEmitter } from "node:events";
import type { WebContents } from "electron";
import { loadPreviewForCapture, previewPaintReady, waitForFirstVisiblePaint } from "./preview-paint.js";

afterEach(() => { vi.useRealTimers(); vi.unstubAllGlobals(); });
it("diagnoses blocked blob imports without reflecting console contents or leaking a listener", async () => {
  const contents = Object.assign(new EventEmitter(), { executeJavaScriptInIsolatedWorld: vi.fn().mockResolvedValue(false) });
  const load = () => {
    contents.emit("console-message", { level: "error", message: "Loading blob:private-token violates Content Security Policy script-src" });
    return Promise.resolve();
  };
  const inspect = () => loadPreviewForCapture(contents as unknown as WebContents, load);
  const blocked = inspect();
  await expect(blocked).rejects.toMatchObject({ issues: [{ code: "preview_not_ready" }] });
  await expect(blocked).rejects.toThrow("blob:");
  await expect(blocked).rejects.not.toThrow("private-token");
  expect(contents.listenerCount("console-message")).toBe(0);
  contents.executeJavaScriptInIsolatedWorld.mockResolvedValue(true);
  await expect(inspect()).resolves.toBeUndefined();
  expect(contents.listenerCount("console-message")).toBe(0);
});

it("does not accept an empty app mount, pending resources or a single unstable frame", async () => {
  vi.useFakeTimers();
  vi.stubGlobal("window", globalThis);
  vi.stubGlobal("requestAnimationFrame", (callback: () => void) => setTimeout(callback, 16));
  vi.stubGlobal("cancelAnimationFrame", clearTimeout);
  const root = { getAttribute: () => null, innerText: "", querySelector: () => null, scrollHeight: 0, scrollWidth: 400 };
  const page = { readyState: "complete", getElementById: () => root, fonts: { status: "loading" }, images: [{ complete: false }] };
  vi.stubGlobal("document", page);
  const result = vi.fn();
  const ready = previewPaintReady(1000).then(result);
  await vi.advanceTimersByTimeAsync(250);
  expect(result).not.toHaveBeenCalled();
  root.innerText = "ready";
  page.fonts.status = "loaded";
  await vi.advanceTimersByTimeAsync(100);
  expect(result).not.toHaveBeenCalled();
  page.images[0]!.complete = true;
  root.scrollHeight = 100;
  await vi.advanceTimersByTimeAsync(20);
  expect(result).not.toHaveBeenCalled();
  await vi.advanceTimersByTimeAsync(60);
  await ready;
  expect(result).toHaveBeenCalledWith(true);
  root.innerText = "";
  const timeout = previewPaintReady(100);
  await vi.advanceTimersByTimeAsync(110);
  expect(await timeout).toBe(false);
});

it("waits for the first visible layout and a bounded paint before a foreground capture", async () => {
  vi.useFakeTimers();
  const execute = vi.fn().mockResolvedValue(true);
  const contents = { executeJavaScriptInIsolatedWorld: execute, isDestroyed: () => false } as unknown as WebContents;
  const layout = Promise.withResolvers<void>();
  const ready = waitForFirstVisiblePaint(contents, layout.promise);
  await vi.advanceTimersByTimeAsync(120);
  expect(execute).not.toHaveBeenCalled();
  layout.resolve();
  await ready;
  expect(execute).toHaveBeenCalledOnce();
  expect(vi.getTimerCount()).toBe(0);
  const hidden = waitForFirstVisiblePaint(contents, new Promise(() => undefined));
  const rejected = expect(hidden).rejects.toThrow("not visible");
  await vi.advanceTimersByTimeAsync(1500);
  await rejected;
  expect(execute).toHaveBeenCalledOnce();
  expect(vi.getTimerCount()).toBe(0);
});
