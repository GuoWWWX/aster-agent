import { runInNewContext } from "node:vm";
import { renderVirtualDisplayPreviewHtml } from "./virtual-display-preview-html.js";
import { EventEmitter } from "node:events";
import { afterEach, expect, it, vi } from "vitest";
import { VirtualDisplayPreviewController } from "./virtual-display-preview.js";

const electron = vi.hoisted(() => ({
  app: { getPath: () => "." },
  session: { fromPartition: () => ({ setPermissionRequestHandler: vi.fn() }) },
  BrowserWindow: vi.fn(),
  ipcMain: { on: vi.fn<(channel: string, receive: (event: unknown, id: number, data: Uint8Array) => void) => void>(), removeListener: vi.fn() },
  desktopCapturer: { getSources: vi.fn() },
  screen: { getAllDisplays: vi.fn(() => [{ id: 1 }, { id: 2 }]), getPrimaryDisplay: vi.fn((): { id: number; workArea?: object } => ({ id: 1 })),
    on: vi.fn<(channel: string, listener: () => void) => void>(), removeListener: vi.fn() },
}));
vi.mock("electron", () => electron);
vi.mock("node:fs", () => ({ existsSync: () => true, mkdirSync: vi.fn(), writeFileSync: vi.fn() }));
afterEach(() => { vi.useRealTimers(); vi.clearAllMocks(); });

it("never substitutes a primary or unrelated monitor and rejects a primary switch while capturing", async () => {
  const preview = new VirtualDisplayPreviewController(vi.fn());
  const thumbnail = { isEmpty: () => false, toJPEG: vi.fn(() => Buffer.from("frame")) };
  const get = electron.desktopCapturer.getSources;
  try {
    expect(await preview.captureFrame("1", false)).toBeNull();
    expect(get).not.toHaveBeenCalled();
    get.mockResolvedValue([{ display_id: "1", thumbnail }, { display_id: "3", thumbnail }]);
    expect(await preview.captureFrame("2", true)).toBeNull();
    get.mockResolvedValue([{ display_id: "2", thumbnail }]);
    const pending = preview.captureFrame("2", true);
    electron.screen.getPrimaryDisplay.mockReturnValue({ id: 2 });
    expect(await pending).toBeNull();
    expect(thumbnail.toJPEG).not.toHaveBeenCalled();
    electron.screen.getPrimaryDisplay.mockReturnValue({ id: 1 });
    expect(await preview.captureFrame("2", true)).toBe("data:image/jpeg;base64,ZnJhbWU=");
    const late = preview.captureFrame("2", false);
    preview.releaseFeed();
    expect(await late).toBeNull();
    expect(preview.frameStats()).toBeUndefined();
  } finally {
    preview.dispose();
  }
});

async function startHidden() {
  vi.useFakeTimers();
  electron.screen.getPrimaryDisplay.mockReturnValue({ id: 1, workArea: { x: 0, y: 0, width: 1200, height: 900 } });
  electron.desktopCapturer.getSources.mockResolvedValue([{ display_id: "2", id: "screen:2" }]);
  const preview = new VirtualDisplayPreviewController(vi.fn());
  const receiver = electron.ipcMain.on.mock.calls.find(([channel]) => channel.endsWith(".frame_ready"))![1];
  const webContents = Object.assign(new EventEmitter(), {
    setWindowOpenHandler: vi.fn(),
    send: vi.fn((channel: string, data: { id: number }) => {
      if (channel.endsWith(".read_frame")) receiver({ sender: webContents }, data.id, new Uint8Array([255, 216, 255]));
    }),
  });
  const win = Object.assign(new EventEmitter(), {
    webContents, setAlwaysOnTop: vi.fn(), loadFile: vi.fn(), isVisible: () => false,
    isDestroyed: () => win.destroy.mock.calls.length > 0, destroy: vi.fn(() => { win.emit("closed"); }),
  });
  electron.BrowserWindow.mockImplementation(function () { return win; });
  const first = preview.captureFrame("2", true);
  await vi.advanceTimersByTimeAsync(0);
  webContents.emit("did-finish-load");
  return { preview, win, first: await first };
}

it("serves a queued read on load, reuses the idle source and expires 20s after last release", async () => {
  const { preview, win, first } = await startHidden();
  try {
    expect(first).toMatchObject({ frameKey: 1 });
    expect(electron.BrowserWindow).toHaveBeenCalledWith(expect.objectContaining({ show: false, alwaysOnTop: false, skipTaskbar: true }));
    expect(win.setAlwaysOnTop).not.toHaveBeenCalled();
    preview.releaseFeed();
    expect(preview.frameStats()).toBeUndefined();
    const sends = win.webContents.send.mock.calls.length;
    await vi.advanceTimersByTimeAsync(19_999);
    expect(win.destroy).not.toHaveBeenCalled();
    expect(win.webContents.send).toHaveBeenCalledTimes(sends);
    expect(await preview.captureFrame("2", true)).toMatchObject({ frameKey: 2 });
    expect(electron.BrowserWindow).toHaveBeenCalledTimes(1);
    expect(electron.desktopCapturer.getSources).toHaveBeenCalledTimes(1);
    preview.releaseFeed();
    await vi.advanceTimersByTimeAsync(20_000);
    expect(win.destroy).toHaveBeenCalledOnce();
    expect(vi.getTimerCount()).toBe(0);
  } finally { preview.dispose(); }
});

it.each(["hide", "dispose", "removed", "invalid"] as const)("destroys a warm feed immediately on %s", async reason => {
  const { preview, win } = await startHidden();
  try {
    preview.releaseFeed();
    if (reason === "hide" || reason === "dispose") preview[reason]();
    else {
      electron.screen.getAllDisplays.mockReturnValueOnce([{ id: 1 }]);
      if (reason === "removed") electron.screen.on.mock.calls.find(([key]) => key === "display-removed")![1]();
      else expect(await preview.captureFrame("2", true)).toBeNull();
    }
    expect(win.destroy).toHaveBeenCalledOnce();
    expect(vi.getTimerCount()).toBe(0);
  } finally { preview.dispose(); }
});

it("encodes just the first full frame immediately and drops canvas pixels without reacquiring media", async () => {
  type Read = (input: { id: number; sourceId: string; full: boolean }) => Promise<void>;
  let read!: Read;
  let release!: (value: null) => void;
  const video = { style: {}, videoWidth: 1920, videoHeight: 1080, readyState: 4, srcObject: null,
    getVideoPlaybackQuality: () => ({ totalVideoFrames: 1 }) };
  const getUserMedia = vi.fn(() => Promise.resolve({ getVideoTracks: () => [{ addEventListener: vi.fn() }] }));
  const canvas = { width: 0, height: 0, getContext: () => ({ drawImage: vi.fn() }),
    toDataURL: vi.fn(() => "data:image/jpeg;base64,/9j/"),
    toBlob: vi.fn((cb: (blob: Blob) => void) => cb(new Blob([new Uint8Array([255, 216, 255])]))),
  };
  const frameReady = vi.fn();
  const bridge = { frameReady, reportStreamStatus: vi.fn(), onCursor: vi.fn(), onFallbackFrame: vi.fn(),
    onReadFrame: (callback: Read) => { read = callback; },
    onState: (callback: typeof release) => { release = callback; } };
  const script = renderVirtualDisplayPreviewHtml().split("<script>")[1]!.split("</script>")[0]!;
  class Bytes extends Uint8Array {
    static fromBase64(value: string) { return new Uint8Array(Buffer.from(value, "base64")); }
  }
  runInNewContext(script, {
    window: { virtualDisplayPreviewBridge: bridge, addEventListener: vi.fn() },
    navigator: { mediaDevices: { getUserMedia } }, performance, Uint8Array: Bytes,
    document: { createElement: () => canvas,
      getElementById: (id: string) => id === "stream" ? video : { style: {}, addEventListener: vi.fn() } },
  });
  await read({ id: 1, sourceId: "two", full: true });
  expect(frameReady).toHaveBeenCalledWith(1, new Uint8Array([255, 216, 255]));
  expect(canvas.toDataURL).toHaveBeenCalledOnce();
  await read({ id: 2, sourceId: "two", full: true });
  expect(canvas.toBlob).toHaveBeenCalledOnce();
  release(null);
  expect(canvas.width).toBe(0);
  expect(video.srcObject).toBeNull();
  await read({ id: 3, sourceId: "two", full: true });
  expect(canvas.toDataURL).toHaveBeenCalledTimes(2);
  expect(getUserMedia).toHaveBeenCalledOnce();
  release(null);
  await read({ id: 4, sourceId: "two", full: false });
  expect(canvas.toBlob).toHaveBeenCalledTimes(2);
});

it("labels the global disconnect separately from closing the preview", () => {
  const html = renderVirtualDisplayPreviewHtml();
  expect(html).toContain(">断开副屏</button>");
  expect(html).not.toContain("停止 (ESC)");
  expect(html).toContain('bridge.sendAction("close")');
  expect(html).toContain('bridge.sendAction("stop")');
});
