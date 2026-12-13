import { EventEmitter } from "node:events";
import type { BrowserWindow } from "electron";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { BANNER_DATA, BANNER_EVENT } from "../../shared/notification-banner.js";
import { bannerBounds, ConversationBannerWindow, type BannerJob } from "./conversation-banner-window.js";

const area = { x: -1440, y: 24, width: 1440, height: 960 };
const windows: FakeWindow[] = [];
class FakeWindow extends EventEmitter {
  public webContents = Object.assign(new EventEmitter(), { mainFrame: {}, send: vi.fn(), setWindowOpenHandler: vi.fn() });
  public loadURL = vi.fn(() => Promise.resolve());
  public destroy = vi.fn();
  public isDestroyed = () => false;
  public hide = vi.fn();
  public showInactive = vi.fn();
  public setBounds = vi.fn();
  public constructor() { super(); windows.push(this); }
  public send(message: object, senderFrame = this.webContents.mainFrame): void {
    this.webContents.emit("ipc-message", { senderFrame }, BANNER_EVENT, message);
  }
}

vi.mock("node:fs", async load => ({ ...await load<typeof import("node:fs")>(), existsSync: () => true }));
vi.mock("./app-icon.js", () => ({ resolveExistingAppIconPath: () => null }));
vi.mock("electron", () => ({
  get BrowserWindow() { return FakeWindow; },
  screen: { getDisplayMatching: () => ({ workArea: area }) },
}));

const history = {
  store: vi.fn<() => Promise<"banner" | "quiet" | "disabled" | "fallback">>(),
  remove: vi.fn(), dispose: vi.fn(),
};
let host: ConversationBannerWindow;
function job(id: string) {
  return {
    data: { id, title: "周末配送", summary: "配送完成", tone: "result", badge: "已完成", options: [], reply: "回复此对话" },
    xml: "<toast/>", open: vi.fn(), act: vi.fn(), reply: vi.fn(), dismiss: vi.fn(), fallback: vi.fn(),
  } satisfies BannerJob;
}

beforeEach(() => {
  windows.length = 0;
  vi.useFakeTimers();
  vi.clearAllMocks();
  history.store.mockResolvedValue("banner");
  const owner = { getNormalBounds: () => area, isDestroyed: () => false } as unknown as BrowserWindow;
  host = new ConversationBannerWindow(owner, () => "dark", history);
});
afterEach(() => { host.dispose(); vi.useRealTimers(); });

it("keeps the current reply visible, shows the next card without stealing focus and ignores stale clicks", async () => {
  const first = job("a");
  const next = job("b");
  host.show(first);
  await Promise.resolve();
  const win = windows[0]!;
  win.webContents.emit("did-finish-load");
  win.send({ id: "a", type: "ready", height: 154 });
  host.show(next);
  await Promise.resolve();
  expect(windows).toHaveLength(1);
  expect(win.webContents.send).toHaveBeenCalledExactlyOnceWith(BANNER_DATA, expect.objectContaining({ id: "a", theme: "dark" }));
  expect(win.showInactive).toHaveBeenCalledOnce();
  expect(win.hide).not.toHaveBeenCalled();
  win.send({ id: "a", type: "open" }, {});
  win.send({ id: "a", type: "choice", index: 0 });
  win.send({ id: "a", type: "reply", text: "  " });
  expect(first.open).not.toHaveBeenCalled();
  expect(first.act).not.toHaveBeenCalled();
  expect(first.reply).not.toHaveBeenCalled();
  win.send({ id: "a", type: "reply", text: "收到" });
  expect(first.reply).toHaveBeenCalledExactlyOnceWith("收到");
  host.remove("a");
  expect(history.remove).toHaveBeenCalledExactlyOnceWith("a");
  expect(win.webContents.send).toHaveBeenLastCalledWith(BANNER_DATA, expect.objectContaining({ id: "b" }));
  win.send({ id: "b", type: "ready", height: 180 });
  win.send({ id: "a", type: "open" });
  expect(next.open).not.toHaveBeenCalled();
  win.send({ id: "b", type: "open" });
  expect(next.open).toHaveBeenCalledOnce();
  host.remove("b");
  vi.advanceTimersByTime(20_000);
  expect(win.destroy).toHaveBeenCalledOnce();
});

it("retains timed-out notifications in the system history and skips cancelled jobs", async () => {
  host.show(job("active"));
  host.show(job("cancelled"));
  host.remove("cancelled");
  await Promise.resolve();
  const win = windows[0]!;
  win.webContents.emit("did-finish-load");
  win.send({ id: "active", type: "ready", height: 160 });
  win.send({ id: "active", type: "timeout" });
  expect(history.remove).toHaveBeenCalledExactlyOnceWith("cancelled");
  expect(win.webContents.send).toHaveBeenLastCalledWith(BANNER_DATA, null);
  expect(win.hide).toHaveBeenCalledOnce();
});

it.each(["quiet", "disabled", "fallback"] as const)("respects %s without showing a custom popup", async mode => {
  history.store.mockResolvedValueOnce(mode);
  const card = job("a");
  host.show(card);
  await Promise.resolve();
  expect(windows).toHaveLength(0);
  expect(card.dismiss).toHaveBeenCalledTimes(mode === "disabled" ? 1 : 0);
  expect(card.fallback).toHaveBeenCalledTimes(mode === "fallback" ? 1 : 0);
});

it("falls back once when the preload cannot render and removes the silent copy", async () => {
  const card = job("a");
  host.show(card);
  await Promise.resolve();
  vi.advanceTimersByTime(4500);
  expect(history.remove).toHaveBeenCalledExactlyOnceWith("a");
  expect(card.fallback).toHaveBeenCalledOnce();
  expect(windows[0]!.destroy).toHaveBeenCalledOnce();
});

it("stays inside the work area on a monitor left of the main display", () => {
  expect(bannerBounds(area, 153.5)).toEqual({ x: -384, y: 824, width: 378, height: 154 });
  expect(bannerBounds({ ...area, width: 310, height: 310 }, 400)).toEqual({ x: -1434, y: 30, width: 298, height: 298 });
});
