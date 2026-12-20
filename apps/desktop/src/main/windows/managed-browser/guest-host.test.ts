import { EventEmitter } from "node:events";
import type { WebContents } from "electron";
import { expect, it, vi } from "vitest";
import { createBrowserGuest, installBrowserGuestHost } from "./guest-host.js";
import { MANAGED_BROWSER_PARTITION } from "./contracts.js";

vi.mock("electron", () => ({ app: {} }));

function fixture() {
  const host = Object.assign(new EventEmitter(), { send: vi.fn(), isDestroyed: () => false });
  const contents = host as unknown as WebContents;
  installBrowserGuestHost(contents);
  const params = { src: "about:blank#aster-browser-first", partition: MANAGED_BROWSER_PARTITION };
  function attach(input: Record<string, string>) {
    const event = { preventDefault: vi.fn() };
    const prefs = { nodeIntegration: true, preload: "unexpected" };
    host.emit("will-attach-webview", event, prefs, input);
    return { denied: event.preventDefault.mock.calls.length > 0, prefs };
  }
  return { host, contents, params, attach };
}

it("accepts one blank guest only, with fixed preferences and no renderer supplied preload", async () => {
  const { host, contents, params, attach } = fixture();
  expect(attach(params).denied).toBe(true);
  const request = createBrowserGuest(contents, "first", false);
  for (const key of ["src", "partition", "webpreferences", "preload", "allowpopups", "disablewebsecurity", "nodeintegration"]) {
    expect(attach({ ...params, [key]: "invalid" }).denied).toBe(true);
  }
  const accepted = attach(params);
  expect(accepted.denied).toBe(false);
  expect(accepted.prefs).toMatchObject({ sandbox: true, webSecurity: true, nodeIntegration: false,
    contextIsolation: true, webviewTag: false });
  expect(accepted.prefs.preload).toMatch(/browser-passwords\.cjs$/u);
  expect(attach(params).denied).toBe(true);
  const guest = Object.assign(new EventEmitter(), { isDestroyed: () => false, getURL: () => params.src, setWindowOpenHandler: vi.fn() });
  host.emit("did-attach-webview", {}, guest);
  guest.emit("did-finish-load");
  const mounted = await request;
  expect(mounted?.contents).toBe(guest);
  mounted?.release();
  expect(host.send).toHaveBeenLastCalledWith("managed_browser.guest", { id: "first", remove: true });
});

it("keeps preview pages away from passwords and revokes cancelled or abandoned requests", async () => {
  const { host, contents, params, attach } = fixture();
  const cancel = new AbortController();
  const pending = createBrowserGuest(contents, "first", true, cancel.signal);
  expect(attach(params).denied).toBe(true);
  const isolated = { ...params, partition: "html-preview:first" };
  const attached = attach(isolated);
  expect(attached.denied).toBe(false);
  expect(attached.prefs).not.toHaveProperty("preload");
  cancel.abort();
  await expect(pending).rejects.toThrow("未能挂载");
  const next = createBrowserGuest(contents, "next", true);
  host.emit("render-process-gone");
  await expect(next).rejects.toThrow("未能挂载");
  expect(attach({ src: "about:blank#aster-browser-next", partition: "html-preview:next" }).denied).toBe(true);
});
