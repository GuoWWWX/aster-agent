// @vitest-environment jsdom
import { afterEach, expect, it, vi } from "vitest";
import { waitForBrowserSurface } from "./browser-surface-ready.js";

afterEach(() => { vi.useRealTimers(); document.body.replaceChildren(); });

it("does not acknowledge a zero-size guest or an inactive surface", async () => {
  vi.useFakeTimers();
  const guest = document.body.appendChild(document.createElement("webview"));
  guest.id = "aster-browser-test";
  const done = vi.fn();
  const ready = waitForBrowserSurface("test").then(done);
  guest.setAttribute("data-surface-active", "");
  await vi.advanceTimersByTimeAsync(100);
  expect(done).not.toHaveBeenCalled();
  guest.removeAttribute("data-surface-active");
  Object.defineProperties(guest, { clientWidth: { value: 600 }, clientHeight: { value: 400 } });
  await vi.advanceTimersByTimeAsync(100);
  expect(done).not.toHaveBeenCalled();
  guest.setAttribute("data-surface-active", "");
  await vi.advanceTimersByTimeAsync(40);
  await ready;
  expect(done).toHaveBeenCalledOnce();
  expect(vi.getTimerCount()).toBe(0);
});

it("releases the waiter if the user switches away before the surface mounts", async () => {
  vi.useFakeTimers();
  const ready = waitForBrowserSurface("gone");
  await vi.advanceTimersByTimeAsync(1500);
  await ready;
  expect(vi.getTimerCount()).toBe(0);
});
