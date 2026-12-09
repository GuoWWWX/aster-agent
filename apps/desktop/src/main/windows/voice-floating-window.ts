import { app, BrowserWindow, ipcMain, screen, type IpcMainEvent } from "electron";
import { existsSync, mkdirSync, writeFileSync } from "node:fs";
import path from "node:path";
import {
  voiceFloatingActionSchema,
  type VoiceFloatingAction,
  type VoiceFloatingState,
} from "@agent/protocol";
import { renderVoiceFloatingHtml } from "./voice-floating-html.js";

const FLOATING_WIDTH = 156;
const FLOATING_HEIGHT = 100;
const VOICE_FLOATING_STATE_CHANNEL = "voice.floating.state";
const VOICE_FLOATING_ACTION_CHANNEL = "voice.floating.action";

const FALLBACK_PRELOAD_SCRIPT = `"use strict";
const { contextBridge, ipcRenderer } = require("electron");
contextBridge.exposeInMainWorld("voiceFloatingBridge", {
  onState(listener) {
    const handle = (_event, value) => listener(value);
    ipcRenderer.on("${VOICE_FLOATING_STATE_CHANNEL}", handle);
    return () => ipcRenderer.removeListener("${VOICE_FLOATING_STATE_CHANNEL}", handle);
  },
  sendAction(action) {
    ipcRenderer.send("${VOICE_FLOATING_ACTION_CHANNEL}", action);
  },
});
`;

function resolveVoiceFloatingPreloadPath(): string {
  const bundledPath = path.resolve(__dirname, "../preload/voice-floating.cjs");
  if (existsSync(bundledPath)) return bundledPath;
  const userDataDir = app.getPath("userData");
  mkdirSync(userDataDir, { recursive: true });
  const fallbackPath = path.join(userDataDir, "voice-floating-preload.cjs");
  writeFileSync(fallbackPath, FALLBACK_PRELOAD_SCRIPT, "utf8");
  return fallbackPath;
}

export class VoiceFloatingWindowController {
  private floatingWindow: BrowserWindow | undefined;
  private latestState: VoiceFloatingState | null = null;
  private lastPosition: { x: number; y: number } | null = null;
  private ready = false;
  private disposed = false;

  public constructor(
    private readonly mainWindow: BrowserWindow,
    private readonly onAction: (action: VoiceFloatingAction) => void,
  ) {
    mainWindow.on("focus", this.handleMainVisibilityChange);
    mainWindow.on("minimize", this.handleMainVisibilityChange);
    mainWindow.on("restore", this.handleMainVisibilityChange);
    mainWindow.on("hide", this.handleMainVisibilityChange);
    mainWindow.on("show", this.handleMainVisibilityChange);
    mainWindow.on("closed", this.dispose);
    ipcMain.on(VOICE_FLOATING_ACTION_CHANNEL, this.handleFloatingAction);
  }

  public syncState(state: VoiceFloatingState): void {
    if (this.disposed) return;
    this.latestState = state;
    this.refreshVisibility();
    this.pushStateToWindow();
  }

  public forceHide(): void {
    if (this.disposed) return;
    this.latestState = null;
    if (this.floatingWindow !== undefined && !this.floatingWindow.isDestroyed() && this.floatingWindow.isVisible()) {
      this.floatingWindow.hide();
    }
  }

  public readonly dispose = (): void => {
    if (this.disposed) return;
    this.disposed = true;
    ipcMain.removeListener(VOICE_FLOATING_ACTION_CHANNEL, this.handleFloatingAction);
    if (!this.mainWindow.isDestroyed()) {
      this.mainWindow.removeListener("focus", this.handleMainVisibilityChange);
      this.mainWindow.removeListener("minimize", this.handleMainVisibilityChange);
      this.mainWindow.removeListener("restore", this.handleMainVisibilityChange);
      this.mainWindow.removeListener("hide", this.handleMainVisibilityChange);
      this.mainWindow.removeListener("show", this.handleMainVisibilityChange);
      this.mainWindow.removeListener("closed", this.dispose);
    }
    if (this.floatingWindow !== undefined && !this.floatingWindow.isDestroyed()) {
      this.floatingWindow.destroy();
    }
    this.floatingWindow = undefined;
  };

  private readonly handleMainVisibilityChange = (): void => {
    this.refreshVisibility();
  };

  private readonly handleFloatingAction = (event: IpcMainEvent, rawAction: unknown): void => {
    if (
      this.disposed ||
      this.floatingWindow === undefined ||
      this.floatingWindow.isDestroyed() ||
      event.sender !== this.floatingWindow.webContents
    ) {
      return;
    }
    const parsed = voiceFloatingActionSchema.safeParse(rawAction);
    if (!parsed.success) return;
    const action = parsed.data;
    if (action === "hang_up") {
      this.forceHide();
      this.onAction(action);
      return;
    }
    if (action === "focus_main") {
      if (!this.mainWindow.isDestroyed()) {
        if (this.mainWindow.isMinimized()) this.mainWindow.restore();
        this.mainWindow.show();
        this.mainWindow.focus();
      }
      this.refreshVisibility();
    }
    this.onAction(action);
  };

  private isCallActive(): boolean {
    return this.latestState !== null && (this.latestState.active || this.latestState.isStarting);
  }

  private shouldShowFloating(): boolean {
    if (this.disposed || !this.isCallActive()) return false;
    if (this.mainWindow.isDestroyed()) return false;
    return this.mainWindow.isMinimized() || !this.mainWindow.isVisible();
  }

  private refreshVisibility(): void {
    if (this.shouldShowFloating()) {
      const win = this.ensureWindow();
      if (!win.isVisible()) {
        const position = this.resolveWindowPosition();
        win.setPosition(position.x, position.y);
        win.showInactive();
      }
      this.pushStateToWindow();
      return;
    }
    if (this.floatingWindow !== undefined && !this.floatingWindow.isDestroyed() && this.floatingWindow.isVisible()) {
      this.floatingWindow.hide();
    }
  }

  private resolveWindowPosition(): { x: number; y: number } {
    const referenceBounds = this.mainWindow.isDestroyed()
      ? { height: FLOATING_HEIGHT, width: FLOATING_WIDTH, x: 0, y: 0 }
      : this.mainWindow.isMinimized() && typeof this.mainWindow.getNormalBounds === "function"
        ? this.mainWindow.getNormalBounds()
        : this.mainWindow.getBounds();
    const display = screen.getDisplayMatching(referenceBounds);
    const work = display.workArea;
    const maxX = work.x + Math.max(0, work.width - FLOATING_WIDTH);
    const maxY = work.y + Math.max(0, work.height - FLOATING_HEIGHT);

    if (this.lastPosition !== null) {
      return {
        x: Math.max(work.x, Math.min(maxX, this.lastPosition.x)),
        y: Math.max(work.y, Math.min(maxY, this.lastPosition.y)),
      };
    }
    return {
      x: Math.max(work.x, work.x + work.width - FLOATING_WIDTH - 20),
      y: Math.max(work.y, work.y + 44),
    };
  }

  private ensureWindow(): BrowserWindow {
    if (this.floatingWindow !== undefined && !this.floatingWindow.isDestroyed()) {
      return this.floatingWindow;
    }
    this.ready = false;
    const position = this.resolveWindowPosition();
    const win = new BrowserWindow({
      alwaysOnTop: true,
      backgroundColor: "#00000000",
      focusable: true,
      frame: false,
      fullscreenable: false,
      hasShadow: false,
      height: FLOATING_HEIGHT,
      maximizable: false,
      minimizable: false,
      resizable: false,
      show: false,
      skipTaskbar: true,
      transparent: true,
      width: FLOATING_WIDTH,
      x: position.x,
      y: position.y,
      webPreferences: {
        backgroundThrottling: false,
        contextIsolation: true,
        nodeIntegration: false,
        preload: resolveVoiceFloatingPreloadPath(),
        sandbox: true,
        webviewTag: false,
        webSecurity: true,
      },
    });
    win.setAlwaysOnTop(true, "screen-saver");
    win.webContents.setWindowOpenHandler(() => ({ action: "deny" }));
    win.webContents.on("will-navigate", (event) => {
      event.preventDefault();
    });
    win.on("moved", () => {
      if (win.isDestroyed()) return;
      const [x, y] = win.getPosition();
      if (x !== undefined && y !== undefined) {
        this.lastPosition = { x, y };
      }
    });
    win.on("closed", () => {
      if (this.floatingWindow === win) {
        this.floatingWindow = undefined;
        this.ready = false;
      }
    });
    win.webContents.once("did-finish-load", () => {
      this.ready = true;
      this.pushStateToWindow();
    });
    this.floatingWindow = win;
    void win.loadURL(`data:text/html;charset=utf-8,${encodeURIComponent(renderVoiceFloatingHtml())}`);
    return win;
  }

  private pushStateToWindow(): void {
    if (
      !this.ready ||
      this.latestState === null ||
      this.floatingWindow === undefined ||
      this.floatingWindow.isDestroyed()
    ) {
      return;
    }
    this.floatingWindow.webContents.send(VOICE_FLOATING_STATE_CHANNEL, this.latestState);
  }
}
