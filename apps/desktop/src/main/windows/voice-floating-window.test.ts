import { EventEmitter } from "node:events";
import { mkdtempSync, rmSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import type { VoiceFloatingState } from "@agent/protocol";
import type { BrowserWindow } from "electron";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

type BoundsRect = { x: number; y: number; width: number; height: number };

const electronState = vi.hoisted(() => ({
  createdWindows: [] as MockBrowserWindow[],
  getDisplayMatching: vi.fn<(bounds: BoundsRect) => { workArea: BoundsRect }>(() => ({
    workArea: { x: 0, y: 0, width: 1920, height: 1040 },
  })),
  ipcListeners: new Map<string, (...args: unknown[]) => void>(),
  userDataDir: "",
}));

class MockWebContents extends EventEmitter {
  public setWindowOpenHandler = vi.fn();
  public send = vi.fn();
}

class MockBrowserWindow extends EventEmitter {
  public readonly webContents = new MockWebContents();
  public destroyed = false;
  public focused = true;
  public visible = true;
  public minimized = false;
  public bounds = { x: 100, y: 80, width: 1200, height: 800 };
  public normalBounds = { x: 100, y: 80, width: 1200, height: 800 };
  public position = { x: 0, y: 0 };

  public isDestroyed = vi.fn(() => this.destroyed);
  public isFocused = vi.fn(() => this.focused);
  public isVisible = vi.fn(() => this.visible);
  public isMinimized = vi.fn(() => this.minimized);
  public getBounds = vi.fn(() => this.bounds);
  public getNormalBounds = vi.fn(() => this.normalBounds);
  public getPosition = vi.fn(() => [this.position.x, this.position.y]);
  public setPosition = vi.fn((x: number, y: number) => {
    this.position = { x, y };
  });
  public showInactive = vi.fn(() => {
    this.visible = true;
  });
  public show = vi.fn(() => {
    this.visible = true;
  });
  public hide = vi.fn(() => {
    this.visible = false;
  });
  public focus = vi.fn(() => {
    this.focused = true;
  });
  public restore = vi.fn(() => {
    this.minimized = false;
    this.visible = true;
  });
  public destroy = vi.fn(() => {
    this.destroyed = true;
    this.emit("closed");
  });
  public setAlwaysOnTop = vi.fn();
  public loadURL = vi.fn(() => Promise.resolve());

  public constructor(public readonly options?: Record<string, unknown>) {
    super();
    if (options && typeof options.show === "boolean") {
      this.visible = options.show;
    }
    if (options && typeof options.x === "number" && typeof options.y === "number") {
      this.position = { x: options.x, y: options.y };
    }
  }
}

vi.mock("electron", () => {
  const BrowserWindowMock = vi.fn(function (options?: Record<string, unknown>) {
    const win = new MockBrowserWindow(options);
    electronState.createdWindows.push(win);
    return win;
  });
  return {
    app: {
      getPath: vi.fn(() => electronState.userDataDir),
    },
    BrowserWindow: BrowserWindowMock,
    ipcMain: {
      on: vi.fn((channel: string, listener: (...args: unknown[]) => void) => {
        electronState.ipcListeners.set(channel, listener);
      }),
      removeListener: vi.fn((channel: string, listener: (...args: unknown[]) => void) => {
        if (electronState.ipcListeners.get(channel) === listener) {
          electronState.ipcListeners.delete(channel);
        }
      }),
    },
    screen: {
      getDisplayMatching: (bounds: { x: number; y: number; width: number; height: number }) =>
        electronState.getDisplayMatching(bounds),
    },
  };
});

import { renderVoiceFloatingHtml } from "./voice-floating-html.js";
import { VoiceFloatingWindowController } from "./voice-floating-window.js";

function makeCallState(overrides: Partial<VoiceFloatingState> = {}): VoiceFloatingState {
  return {
    active: true,
    conversationTitle: "语音测试",
    isMuted: false,
    isSpeaking: false,
    isStarting: false,
    isTranscribing: false,
    isUserSpeaking: false,
    level: 0.1,
    levelHistory: [0.1, 0.2, 0.1],
    phase: "listening",
    pinned: false,
    startedAtMs: 1_000,
    subtitle: "",
    subtitleRole: "status",
    themeMode: "dark",
    ...overrides,
  };
}

const controllers: VoiceFloatingWindowController[] = [];

beforeEach(() => {
  electronState.userDataDir = mkdtempSync(path.join(os.tmpdir(), "voice-floating-test-"));
  electronState.createdWindows.length = 0;
  electronState.ipcListeners.clear();
  electronState.getDisplayMatching.mockClear();
});

afterEach(() => {
  for (const controller of controllers.splice(0)) {
    controller.dispose();
  }
  if (electronState.userDataDir.length > 0) {
    rmSync(electronState.userDataDir, { force: true, recursive: true });
    electronState.userDataDir = "";
  }
});

describe("VoiceFloatingWindowController", () => {
  it("stays hidden when main window is visible, blurred, or sent pinned=true", () => {
    const main = new MockBrowserWindow();
    const onAction = vi.fn();
    const controller = new VoiceFloatingWindowController(main as unknown as BrowserWindow, onAction);
    controllers.push(controller);

    controller.syncState(makeCallState());
    expect(electronState.createdWindows).toHaveLength(0);

    main.focused = false;
    main.emit("blur");
    expect(electronState.createdWindows).toHaveLength(0);

    controller.syncState(makeCallState({ pinned: true }));
    expect(electronState.createdWindows).toHaveLength(0);
  });

  it("shows only when main window is minimized or hidden, positioning from normal bounds", () => {
    const main = new MockBrowserWindow();
    main.normalBounds = { x: 120, y: 90, width: 1200, height: 800 };
    const onAction = vi.fn();
    const controller = new VoiceFloatingWindowController(main as unknown as BrowserWindow, onAction);
    controllers.push(controller);

    controller.syncState(makeCallState());
    main.minimized = true;
    main.bounds = { x: -32000, y: -32000, width: 160, height: 28 };
    main.emit("minimize");

    expect(electronState.createdWindows).toHaveLength(1);
    const floating = electronState.createdWindows[0]!;
    expect(floating.options?.width).toBe(156);
    expect(floating.options?.height).toBe(100);
    expect(floating.showInactive).toHaveBeenCalledTimes(1);
    expect(floating.isVisible()).toBe(true);
    expect(electronState.getDisplayMatching).toHaveBeenCalledWith(main.normalBounds);
    expect(floating.position.x).toBeGreaterThanOrEqual(0);
    expect(floating.position.y).toBeGreaterThanOrEqual(0);

    main.minimized = false;
    main.emit("restore");
    expect(floating.hide).toHaveBeenCalledTimes(1);
    expect(floating.isVisible()).toBe(false);

    main.visible = false;
    main.emit("hide");
    expect(floating.showInactive).toHaveBeenCalledTimes(2);
    expect(floating.isVisible()).toBe(true);

    main.visible = true;
    main.emit("show");
    expect(floating.hide).toHaveBeenCalledTimes(2);
    expect(floating.isVisible()).toBe(false);

    main.visible = false;
    main.emit("hide");
    expect(floating.isVisible()).toBe(true);
    controller.syncState(makeCallState({ active: false, isStarting: false, phase: "idle" }));
    expect(floating.isVisible()).toBe(false);
  });

  it("hides immediately when focus restores visibility and handles focus_main and hang_up IPC actions", () => {
    const main = new MockBrowserWindow();
    const onAction = vi.fn();
    const controller = new VoiceFloatingWindowController(main as unknown as BrowserWindow, onAction);
    controllers.push(controller);

    controller.syncState(makeCallState());
    main.minimized = true;
    main.emit("minimize");
    const floating = electronState.createdWindows[0]!;
    expect(floating.isVisible()).toBe(true);

    // Defensive hide if OS restores & focuses without emitting restore first.
    main.minimized = false;
    main.visible = true;
    main.focused = true;
    main.emit("focus");
    expect(floating.isVisible()).toBe(false);

    main.minimized = true;
    main.focused = false;
    main.emit("minimize");
    expect(floating.isVisible()).toBe(true);

    const actionListener = electronState.ipcListeners.get("voice.floating.action");
    expect(actionListener).toBeTypeOf("function");

    actionListener?.({ sender: floating.webContents }, "focus_main");
    expect(main.restore).toHaveBeenCalledTimes(1);
    expect(main.show).toHaveBeenCalledTimes(1);
    expect(main.focus).toHaveBeenCalledTimes(1);
    expect(floating.isVisible()).toBe(false);
    expect(onAction).toHaveBeenCalledWith("focus_main");

    main.minimized = true;
    main.emit("minimize");
    expect(floating.isVisible()).toBe(true);

    actionListener?.({ sender: floating.webContents }, "hang_up");
    expect(floating.isVisible()).toBe(false);
    expect(onAction).toHaveBeenCalledWith("hang_up");
  });
});

describe("renderVoiceFloatingHtml", () => {
  it("renders a vertical 3-row unboxed stack with uniform control icons", () => {
    const html = renderVoiceFloatingHtml();

    expect(html).toContain('<div class="floating-stack">');
    expect(html).not.toContain('class="card"');
    expect(html).not.toContain(".card {");
    expect(html).not.toContain(".card.");

    const waveIdx = html.indexOf('class="wave-row"');
    const controlsIdx = html.indexOf('class="controls-row"');
    const subtitleIdx = html.indexOf('class="subtitle-row"');
    expect(waveIdx).toBeGreaterThan(-1);
    expect(controlsIdx).toBeGreaterThan(waveIdx);
    expect(subtitleIdx).toBeGreaterThan(controlsIdx);

    expect(html).toContain('id="waveform"');
    expect(html).toContain('id="muteBtn"');
    expect(html).toContain('id="interruptBtn"');
    expect(html).toContain('id="focusBtn"');
    expect(html).toContain('id="hangUpBtn"');
    expect(html).toContain('id="subtitle"');
    expect(html).toContain('data-theme="dark"');
    expect(html).toContain('html[data-theme="light"]');
    expect(html).toContain("prefers-reduced-motion: reduce");

    const svgMatches = html.match(/<svg width="11" height="11"/g) ?? [];
    expect(svgMatches).toHaveLength(5);

    expect(html).toContain("--vf-btn-hangup-bg");
    expect(html).toContain("background-clip: padding-box");
    expect(html).toContain(".subtitle-viewport");
    expect(html).toContain("white-space: nowrap");
    expect(html).toContain(".subtitle-viewport.is-overflowing");
    expect(html).toContain("justify-content: flex-end");
    expect(html).toContain("mask-image:");
    expect(html).toContain("syncSubtitleOverflow");
    expect(html).toContain('replace(/\\s+/g, " ")');
    expect(html).not.toContain("max-height: 2lh");
    expect(html).not.toContain("direction: rtl");
  });
});
