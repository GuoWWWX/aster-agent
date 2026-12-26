import {
  app,
  BrowserWindow,
  desktopCapturer,
  ipcMain,
  screen,
  session,
  type IpcMainEvent,
} from "electron";
import { existsSync, mkdirSync, writeFileSync } from "node:fs";
import path from "node:path";
import { z } from "zod";
import { renderVirtualDisplayPreviewHtml } from "./virtual-display-preview-html.js";

const FEED_GRACE_MS = 20_000;
const DEFAULT_WIDTH = 560;
const DEFAULT_HEIGHT = 360;
const PREVIEW_STATE_CHANNEL = "virtual_display.preview.state";
const PREVIEW_CURSOR_CHANNEL = "virtual_display.preview.cursor";
const PREVIEW_FRAME_CHANNEL = "virtual_display.preview.frame";
const PREVIEW_ACTION_CHANNEL = "virtual_display.preview.action";
const PREVIEW_STREAM_STATUS_CHANNEL = "virtual_display.preview.stream_status";
const READ_FRAME = "virtual_display.preview.read_frame";
const FRAME_READY = "virtual_display.preview.frame_ready";
const PREVIEW_PARTITION = "aster-virtual-display-preview";

const previewActionSchema = z.enum(["return_windows", "stop", "close"]);
export type VirtualDisplayPreviewAction = z.infer<typeof previewActionSchema>;

export type VirtualDisplayPreviewState = {
  displayId: string | null;
  source: "virtual_driver" | "secondary_monitor";
  backendLabel?: string | null;
  physicalBounds: { x: number; y: number; width: number; height: number };
  relocatedWindowCount: number;
};

export type VirtualDisplayCursorEvent = {
  cursorId?: string | undefined;
  style?: string | undefined;
  ownerTag?: string | null | undefined;
  screenX: number;
  screenY: number;
  label?: string | null | undefined;
  pulse: boolean;
  visible: boolean;
};

type DisplayFrameStats = { mode: "stream" | "thumbnail"; frames: number; samples: number };
type VideoFramePacket = { frameKey: number; jpeg?: Uint8Array<ArrayBuffer> };

export type VirtualDisplayPreviewPort = {
  frameStats?(): DisplayFrameStats | undefined;
  captureFrame?(displayId: string, full: boolean, lastFrameKey?: number): Promise<VideoFramePacket | string | null>;
  isOpen(): boolean;
  show(state: VirtualDisplayPreviewState): Promise<void>;
  updateState(state: VirtualDisplayPreviewState): void;
  pushCursor(cursor: VirtualDisplayCursorEvent): void;
  hide(): void;
  dispose(): void;
};

const FALLBACK_PRELOAD_SCRIPT = `"use strict";
const { contextBridge, ipcRenderer } = require("electron");
function subscribe(channel, listener) {
  const handle = (_event, value) => listener(value);
  ipcRenderer.on(channel, handle);
  return () => ipcRenderer.removeListener(channel, handle);
}
contextBridge.exposeInMainWorld("virtualDisplayPreviewBridge", {
  onState(listener) { return subscribe("${PREVIEW_STATE_CHANNEL}", listener); },
  onCursor(listener) { return subscribe("${PREVIEW_CURSOR_CHANNEL}", listener); },
  onFallbackFrame(listener) { return subscribe("${PREVIEW_FRAME_CHANNEL}", listener); },
  onReadFrame(listener) { return subscribe(READ_FRAME, listener); },
  frameReady(id, image) { ipcRenderer.send("${FRAME_READY}", id, image); },
  sendAction(action) { ipcRenderer.send("${PREVIEW_ACTION_CHANNEL}", action); },
  reportStreamStatus(ok) { ipcRenderer.send("${PREVIEW_STREAM_STATUS_CHANNEL}", ok); },
});
`;

function resolvePreviewPreloadPath(): string {
  const bundledPath = path.resolve(__dirname, "../preload/virtual-display-preview.cjs");
  if (existsSync(bundledPath)) return bundledPath;
  const userDataDir = app.getPath("userData");
  mkdirSync(userDataDir, { recursive: true });
  const fallbackPath = path.join(userDataDir, "virtual-display-preview-preload.cjs");
  writeFileSync(fallbackPath, FALLBACK_PRELOAD_SCRIPT, "utf8");
  return fallbackPath;
}

function resolvePreviewHtmlPath(): string {
  const userDataDir = app.getPath("userData");
  mkdirSync(userDataDir, { recursive: true });
  const htmlPath = path.join(userDataDir, "virtual-display-preview.html");
  writeFileSync(htmlPath, renderVirtualDisplayPreviewHtml(), "utf8");
  return htmlPath;
}

/**
 * Always-on-top Picture-in-Picture window that mirrors the AI virtual secondary display
 * and renders live AI pointer telemetry without occupying the user's primary workspace.
 */
export class VirtualDisplayPreviewController implements VirtualDisplayPreviewPort {
  private previewWindow: BrowserWindow | undefined;
  private latestState: (VirtualDisplayPreviewState & { sourceId: string | null }) | null = null;
  private lastBounds: { x: number; y: number; width: number; height: number } | null = null;
  private ready = false;
  private generation = 0;
  private opening = false;
  private idleTimer?: ReturnType<typeof setTimeout>;
  private input: { displayId: string; sourceId: string } | null = null;
  private sequence = 0;
  private stats: DisplayFrameStats | undefined;
  private pending: { send: () => void; id: number; previous: number | undefined; done: (value: VideoFramePacket | null) => void } | null = null;
  private disposed = false;
  private permissionHooked = false;
  private fallbackTimer: ReturnType<typeof setInterval> | undefined;

  public constructor(
    private readonly onAction: (action: VirtualDisplayPreviewAction) => void,
  ) {
    ipcMain.on(FRAME_READY, this.handleFrame);
    ipcMain.on(PREVIEW_ACTION_CHANNEL, this.handleAction);
    ipcMain.on(PREVIEW_STREAM_STATUS_CHANNEL, this.handleStreamStatus);
  }

  public frameStats() { return this.stats; }

  private readonly handleFrame = (event: IpcMainEvent, id: unknown, data: unknown): void => {
    if (!this.pending || this.pending.id !== id || this.previewWindow?.isDestroyed()
      || event.sender !== this.previewWindow?.webContents) return;
    if (typeof data === "number" && data === this.pending.previous) {
      this.pending.done({ frameKey: data });
      return;
    }
    const valid = data instanceof Uint8Array && data.byteLength <= 8_000_000
      && data.byteLength > 2 && data[0] === 0xff && data[1] === 0xd8;
    this.pending.done(valid && data.buffer instanceof ArrayBuffer ? {
      frameKey: this.pending.id,
      jpeg: new Uint8Array(data.buffer, data.byteOffset, data.byteLength),
    } : null);
  };

  private async readVideoFrame(displayId: string, full: boolean, lastFrameKey?: number): Promise<VideoFramePacket | null> {
    const generation = this.generation;
    if (this.input?.displayId !== displayId) {
      const sourceId = await this.resolveScreenSourceId(displayId);
      if (!sourceId || generation !== this.generation || this.disposed) return null;
      this.input = { displayId, sourceId };
    }
    const { sourceId } = this.input;
    const win = this.ensureWindow();
    this.scheduleIdleClose(3000);
    if (this.pending) return null;
    return new Promise((resolve) => {
      const id = ++this.sequence;
      const done = (data: VideoFramePacket | null) => {
        clearTimeout(timeout);
        if (this.pending?.id === id) this.pending = null;
        resolve(data);
      };
      const timeout = setTimeout(() => done(null), 1500);
      const send = () => win.webContents.send(READ_FRAME, { id, sourceId, full, lastFrameKey });
      this.pending = { id, previous: lastFrameKey, done, send };
      if (this.ready) send();
    });
  }

  public async captureFrame(displayId: string, full: boolean, lastFrameKey?: number): Promise<VideoFramePacket | string | null> {
    const generation = this.generation;
    const valid = () => {
      // A late result from an old session must never tear down its successor.
      if (this.disposed || generation !== this.generation) return false;
      if (this.hasSecondaryDisplay(displayId)) return true;
      this.hide();
      return false;
    };
    if (!valid()) return null;
    const frame = await this.readVideoFrame(displayId, full, lastFrameKey).catch(() => null);
    if (!valid()) return null;
    if (frame) {
      this.stats = {
        mode: "stream",
        frames: (this.stats?.frames ?? 0) + (frame.jpeg ? 1 : 0),
        samples: (this.stats?.samples ?? 0) + 1,
      };
      return frame;
    }
    const sources = await desktopCapturer.getSources({
      types: ["screen"],
      thumbnailSize: full ? { width: 1920, height: 1080 } : { width: 880, height: 495 },
    });
    if (!valid()) return null;
    const image = sources.find((source) => source.display_id === displayId)?.thumbnail;
    if (!image || image.isEmpty()) return null;
    this.stats = { mode: "thumbnail", frames: (this.stats?.frames ?? 0) + 1, samples: (this.stats?.samples ?? 0) + 1 };
    return "data:image/jpeg;base64," + image.toJPEG(85).toString("base64");
  }

  public isOpen(): boolean {
    return (
      !this.disposed
      && this.previewWindow !== undefined
      && !this.previewWindow.isDestroyed()
      && this.previewWindow.isVisible()
    );
  }

  public async show(state: VirtualDisplayPreviewState): Promise<void> {
    if (this.disposed) return;
    const generation = ++this.generation;
    this.opening = true;
    const sourceId = await this.resolveScreenSourceId(state.displayId).finally(() => {
      if (this.generation === generation) this.opening = false;
    });
    if (this.disposed || this.generation !== generation) return;
    this.latestState = { ...state, sourceId };
    const win = this.ensureWindow();
    if (!win.isVisible()) {
      win.setAlwaysOnTop(true, "floating");
      win.setSkipTaskbar(false);
      win.showInactive();
    }
    this.pushStateToWindow();
  }

  public updateState(state: VirtualDisplayPreviewState): void {
    if (!this.isOpen()) return;
    const prevSourceId = this.latestState?.displayId === state.displayId
      ? (this.latestState?.sourceId ?? null)
      : null;
    this.latestState = { ...state, sourceId: prevSourceId };
    if (prevSourceId === null && state.displayId !== null) {
      void this.resolveScreenSourceId(state.displayId).then((sourceId) => {
        if (this.disposed || this.latestState?.displayId !== state.displayId) return;
        this.latestState = { ...this.latestState, sourceId };
        this.pushStateToWindow();
      });
    } else {
      this.pushStateToWindow();
    }
  }

  public pushCursor(cursor: VirtualDisplayCursorEvent): void {
    if (
      !this.ready
      || this.disposed
      || this.previewWindow === undefined
      || this.previewWindow.isDestroyed()
      || !this.previewWindow.isVisible()
    ) {
      return;
    }
    this.previewWindow.webContents.send(PREVIEW_CURSOR_CHANNEL, cursor);
  }

  private hasSecondaryDisplay(displayId: string): boolean {
    return Boolean(displayId) && displayId !== String(screen.getPrimaryDisplay().id)
      && screen.getAllDisplays().some(display => String(display.id) === displayId);
  }

  private readonly checkDisplay = () => {
    const id = this.latestState?.displayId ?? this.input?.displayId;
    if (id && !this.hasSecondaryDisplay(id)) this.hide();
  };

  private scheduleIdleClose(delay: number): void {
    clearTimeout(this.idleTimer);
    if (!this.previewWindow || this.isOpen() || this.opening) return;
    this.idleTimer = setTimeout(() => {
      if (!this.opening && !this.isOpen()) this.hide();
    }, delay);
    this.idleTimer.unref?.();
  }

  public releaseFeed(): void {
    if (this.opening || this.isOpen()) return;
    this.generation++;
    this.pending?.done(null);
    this.stats = undefined;
    if (!this.previewWindow || this.previewWindow.isDestroyed()) return;
    if (this.ready) this.previewWindow.webContents.send(PREVIEW_STATE_CHANNEL, null);
    this.scheduleIdleClose(FEED_GRACE_MS);
  }

  public hide(): void {
    this.opening = false;
    this.generation++;
    this.pending?.done(null);
    clearTimeout(this.idleTimer);
    this.input = null;
    this.stats = undefined;
    this.stopFallbackCapture();
    this.latestState = null;
    const win = this.previewWindow;
    this.previewWindow = undefined;
    this.ready = false;
    if (win && !win.isDestroyed()) win.destroy();
  }

  public dispose(): void {
    if (this.disposed) return;
    this.disposed = true;
    this.hide();
    ipcMain.removeListener(FRAME_READY, this.handleFrame);
    ipcMain.removeListener(PREVIEW_ACTION_CHANNEL, this.handleAction);
    ipcMain.removeListener(PREVIEW_STREAM_STATUS_CHANNEL, this.handleStreamStatus);
  }

  private async resolveScreenSourceId(displayId: string | null): Promise<string | null> {
    try {
      const sources = await desktopCapturer.getSources({
        types: ["screen"],
        thumbnailSize: { width: 1, height: 1 },
      });
      if (!displayId || displayId === String(screen.getPrimaryDisplay().id)) return null;
      return sources.find((src) => src.display_id === displayId)?.id ?? null;
    } catch {
      return null;
    }
  }

  private readonly handleAction = (event: IpcMainEvent, rawAction: unknown): void => {
    if (
      this.disposed
      || this.previewWindow === undefined
      || this.previewWindow.isDestroyed()
      || event.sender !== this.previewWindow.webContents
    ) {
      return;
    }
    const parsed = previewActionSchema.safeParse(rawAction);
    if (!parsed.success) return;
    if (parsed.data === "close") {
      this.hide();
      return;
    }
    this.onAction(parsed.data);
  };

  private readonly handleStreamStatus = (event: IpcMainEvent, rawOk: unknown): void => {
    if (
      this.disposed
      || this.previewWindow === undefined
      || this.previewWindow.isDestroyed()
      || event.sender !== this.previewWindow.webContents
    ) {
      return;
    }
    if (rawOk === true || !this.isOpen()) {
      this.stopFallbackCapture();
    } else if (rawOk === false) {
      this.startFallbackCapture();
    }
  };

  private startFallbackCapture(): void {
    if (this.fallbackTimer !== undefined || this.disposed) return;
    this.fallbackTimer = setInterval(() => {
      if (
        this.disposed
        || !this.ready
        || this.latestState === null
        || this.previewWindow === undefined
        || this.previewWindow.isDestroyed()
        || !this.previewWindow.isVisible()
      ) {
        return;
      }
      const targetDisplayId = this.latestState.displayId;
      void desktopCapturer
        .getSources({ types: ["screen"], thumbnailSize: { width: 960, height: 540 } })
        .then((sources) => {
          if (this.disposed || this.previewWindow === undefined || this.previewWindow.isDestroyed()) {
            return;
          }
          if (!targetDisplayId || this.latestState?.displayId !== targetDisplayId
            || targetDisplayId === String(screen.getPrimaryDisplay().id) || !this.isOpen()) return;
          const matched = sources.find((s) => s.display_id === targetDisplayId);
          if (matched === undefined || matched.thumbnail.isEmpty()) return;
          this.previewWindow.webContents.send(PREVIEW_FRAME_CHANNEL, {
            dataUrl: matched.thumbnail.toDataURL(),
          });
        })
        .catch(() => undefined);
    }, 450);
    this.fallbackTimer.unref?.();
  }

  private stopFallbackCapture(): void {
    if (this.fallbackTimer !== undefined) {
      clearInterval(this.fallbackTimer);
      this.fallbackTimer = undefined;
    }
  }

  private resolveDefaultBounds(): { x: number; y: number; width: number; height: number } {
    const work = screen.getPrimaryDisplay().workArea;
    if (this.lastBounds !== null) {
      const width = Math.max(360, Math.min(work.width, this.lastBounds.width));
      const height = Math.max(240, Math.min(work.height, this.lastBounds.height));
      return {
        x: Math.max(work.x, Math.min(work.x + work.width - width, this.lastBounds.x)),
        y: Math.max(work.y, Math.min(work.y + work.height - height, this.lastBounds.y)),
        width,
        height,
      };
    }
    return {
      x: Math.max(work.x, work.x + work.width - DEFAULT_WIDTH - 24),
      y: Math.max(work.y, work.y + work.height - DEFAULT_HEIGHT - 24),
      width: DEFAULT_WIDTH,
      height: DEFAULT_HEIGHT,
    };
  }

  private ensureSessionPermissions(): void {
    if (this.permissionHooked) return;
    this.permissionHooked = true;
    session.fromPartition(PREVIEW_PARTITION).setPermissionRequestHandler(
      (webContents, permission, callback) => {
        const trusted = !this.disposed
          && this.previewWindow !== undefined
          && !this.previewWindow.isDestroyed()
          && webContents === this.previewWindow.webContents;
        callback(trusted && permission === "media");
      },
    );
  }

  private ensureWindow(): BrowserWindow {
    if (this.previewWindow !== undefined && !this.previewWindow.isDestroyed()) {
      return this.previewWindow;
    }
    this.ready = false;
    this.ensureSessionPermissions();
    const bounds = this.resolveDefaultBounds();
    const win = new BrowserWindow({
      alwaysOnTop: false,
      backgroundColor: "#0b101b",
      focusable: true,
      frame: false,
      fullscreenable: false,
      hasShadow: true,
      height: bounds.height,
      maximizable: false,
      minHeight: 240,
      minimizable: true,
      minWidth: 360,
      resizable: true,
      show: false,
      skipTaskbar: true,
      title: "AI 虚拟副屏预览",
      width: bounds.width,
      x: bounds.x,
      y: bounds.y,
      webPreferences: {
        backgroundThrottling: false,
        contextIsolation: true,
        nodeIntegration: false,
        partition: PREVIEW_PARTITION,
        preload: resolvePreviewPreloadPath(),
        sandbox: true,
        webSecurity: true,
        webviewTag: false,
      },
    });
    win.webContents.setWindowOpenHandler(() => ({ action: "deny" }));
    win.webContents.on("will-navigate", (event) => event.preventDefault());
    const recordBounds = (): void => {
      if (!win.isDestroyed()) this.lastBounds = win.getBounds();
    };
    win.on("moved", recordBounds);
    win.on("resized", recordBounds);
    screen.on("display-removed", this.checkDisplay);
    screen.on("display-metrics-changed", this.checkDisplay);
    win.on("closed", () => {
      screen.removeListener("display-removed", this.checkDisplay);
      screen.removeListener("display-metrics-changed", this.checkDisplay);
      if (this.previewWindow === win) {
        this.previewWindow = undefined;
        this.hide();
      }
    });
    win.webContents.once("did-finish-load", () => {
      if (this.previewWindow !== win || win.isDestroyed()) return;
      this.ready = true;
      this.pushStateToWindow();
      this.pending?.send();
    });
    this.previewWindow = win;
    void win.loadFile(resolvePreviewHtmlPath());
    return win;
  }

  private pushStateToWindow(): void {
    if (
      !this.ready
      || this.latestState === null
      || this.previewWindow === undefined
      || this.previewWindow.isDestroyed()
    ) {
      return;
    }
    this.previewWindow.webContents.send(PREVIEW_STATE_CHANNEL, this.latestState);
  }
}
