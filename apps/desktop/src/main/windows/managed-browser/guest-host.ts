import path from "node:path";
import type { WebContents, WebPreferences } from "electron";
import { IPC_CHANNELS } from "@agent/protocol";
import { MANAGED_BROWSER_PARTITION } from "./contracts.js";

type Ticket = {
  partition: string;
  attached: boolean;
  accept: (contents: WebContents) => void;
  cancel: () => void;
};
const hosts = new WeakMap<WebContents, Map<string, Ticket>>();
const prefix = "about:blank#aster-browser-";

// The renderer cannot nominate a guest id, URL, arbitrary partition or preload.
// Authorize exactly one blank page per main-process request, before any navigation.
export function installBrowserGuestHost(host: WebContents): void {
  const tickets = new Map<string, Ticket>();
  hosts.set(host, tickets);
  host.on("will-attach-webview", (event, preferences: WebPreferences, params: Record<string, string>) => {
    const ticket = tickets.get(params.src ?? "");
    if (!ticket || ticket.attached || ticket.partition !== params.partition
      || params.preload || params.webpreferences || params.nodeintegration || params.nodeintegrationinsubframes
      || params.allowpopups || params.plugins || params.disablewebsecurity || params.blinkfeatures || params.disableblinkfeatures
      || params.httpreferrer || params.useragent) {
      event.preventDefault();
      return;
    }
    ticket.attached = true;
    delete preferences.preload;
    if (ticket.partition === MANAGED_BROWSER_PARTITION) {
      preferences.preload = path.resolve(__dirname, "../preload/browser-passwords.cjs");
    }
    Object.assign(preferences, {
      nodeIntegration: false, nodeIntegrationInSubFrames: false, nodeIntegrationInWorker: false,
      contextIsolation: true, sandbox: true, webSecurity: true, webviewTag: false,
      allowRunningInsecureContent: false, plugins: false,
    });
  });
  host.on("did-attach-webview", (_event, guest) => {
    guest.setWindowOpenHandler(() => ({ action: "deny" }));
    guest.once("did-finish-load", () => {
      if (guest.isDestroyed()) return;
      const ticket = tickets.get(guest.getURL());
      if (ticket?.attached) ticket.accept(guest);
      else guest.close();
    });
  });
  const cancelAll = (): void => {
    for (const ticket of tickets.values()) ticket.cancel();
  };
  host.on("render-process-gone", cancelAll);
  host.once("destroyed", cancelAll);
  host.on("did-start-navigation", event => {
    if (event.isMainFrame && !event.isSameDocument) cancelAll();
  });
}

export type BrowserGuest = { contents: WebContents; release: () => void };

export function createBrowserGuest(
  host: WebContents,
  id: string,
  isolated: boolean,
  signal?: AbortSignal,
): Promise<BrowserGuest> | undefined {
  signal?.throwIfAborted();
  const tickets = hosts.get(host);
  if (!tickets) return;
  const key = prefix + id;
  const partition = isolated ? "html-preview:" + id : MANAGED_BROWSER_PARTITION;
  const release = (): void => {
    if (!host.isDestroyed()) host.send(IPC_CHANNELS.managedBrowserGuest, { id, remove: true });
  };
  return new Promise<BrowserGuest>((resolve, reject) => {
    const finish = (): void => {
      clearTimeout(timer);
      signal?.removeEventListener("abort", cancel);
      tickets.delete(key);
    };
    const cancel = (): void => {
      finish();
      reject(new Error("侧边浏览器未能挂载，请重新打开。"));
      release();
    };
    const timer = setTimeout(cancel, 8_000);
    tickets.set(key, {
      partition, attached: false, cancel,
      accept(contents) { finish(); resolve({ contents, release }); },
    });
    signal?.addEventListener("abort", cancel, { once: true });
    try { host.send(IPC_CHANNELS.managedBrowserGuest, { id, partition }); }
    catch (error) { finish(); reject(error instanceof Error ? error : new Error("无法挂载侧边浏览器。")); }
  });
}
