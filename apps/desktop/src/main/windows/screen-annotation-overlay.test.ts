import { afterEach, describe, expect, it, vi } from "vitest";

const electronMocks = vi.hoisted(() => {
  const createdWindows: FakeOverlayWindow[] = [];
  let screenDisplays = [
    {
      id: 1,
      bounds: { x: 0, y: 0, width: 1920, height: 1080 },
      workArea: { x: 0, y: 0, width: 1920, height: 1040 },
      scaleFactor: 1,
    },
  ];
  let getSourcesMock = vi.fn((options: unknown) => {
    void options;
    return Promise.resolve([
      {
        display_id: "1",
        thumbnail: {
          isEmpty: () => false,
          getSize: () => ({ width: 1920, height: 1080 }),
          resize: () => ({ toPNG: () => Buffer.from("png") }),
          toPNG: () => Buffer.from("png"),
        },
      },
    ]);
  });
  const globalShortcutMock = {
    register: vi.fn(() => true),
    unregister: vi.fn(),
  };

  class FakeOverlayWindow {
    private readonly listeners = new Map<string, Array<() => void>>();
    public destroyed = false;
    public visible = false;
    public bounds = { x: 0, y: 0, width: 1920, height: 1080 };
    public loadedUrls: string[] = [];
    public loadUrlImpl: ((url: string) => Promise<void>) | null = null;
    public constructor(public readonly constructorOptions: Record<string, unknown> = {}) {}
    public webContents = {
      setWindowOpenHandler: vi.fn(),
      executeJavaScript: vi.fn(() => Promise.resolve()),
    };
    public on(event: string, listener: () => void): this {
      const existing = this.listeners.get(event) ?? [];
      existing.push(listener);
      this.listeners.set(event, existing);
      return this;
    }
    public emit(event: string): void {
      for (const listener of this.listeners.get(event) ?? []) listener();
    }
    public setAlwaysOnTop = vi.fn();
    public setIgnoreMouseEvents = vi.fn();
    public setVisibleOnAllWorkspaces = vi.fn();
    public setBounds = vi.fn((next: { x: number; y: number; width: number; height: number }) => { this.bounds = next; });
    public showInactive = vi.fn(() => { this.visible = true; });
    public hide = vi.fn(() => { this.visible = false; });
    public isVisible = vi.fn(() => this.visible);
    public isDestroyed = vi.fn(() => this.destroyed);
    public destroy = vi.fn(() => {
      this.destroyed = true;
      this.visible = false;
      this.emit("closed");
    });
    public loadURL = vi.fn((url: string) => {
      this.loadedUrls.push(url);
      return this.loadUrlImpl ? this.loadUrlImpl(url) : Promise.resolve();
    });
  }

  return {
    FakeOverlayWindow,
    createdWindows,
    getDisplays: () => screenDisplays,
    setDisplays: (next: typeof screenDisplays) => { screenDisplays = next; },
    getSourcesMock: () => getSourcesMock,
    setGetSourcesMock: (fn: typeof getSourcesMock) => { getSourcesMock = fn; },
    globalShortcutMock,
  };
});

vi.mock("electron", () => ({
  BrowserWindow: vi.fn(function (options?: Record<string, unknown>) {
    const win = new electronMocks.FakeOverlayWindow(options);
    electronMocks.createdWindows.push(win);
    return win;
  }),
  desktopCapturer: {
    getSources: (options: unknown) => electronMocks.getSourcesMock()(options),
  },
  globalShortcut: electronMocks.globalShortcutMock,
  screen: {
    getPrimaryDisplay: () => electronMocks.getDisplays()[0]!,
    getAllDisplays: () => electronMocks.getDisplays(),
  },
}));

import { ScreenAnnotationOverlayController } from "./screen-annotation-overlay.js";

const controllers: ScreenAnnotationOverlayController[] = [];

afterEach(() => {
  for (const controller of controllers.splice(0)) controller.dispose();
  electronMocks.createdWindows.length = 0;
  electronMocks.setDisplays([
    {
      id: 1,
      bounds: { x: 0, y: 0, width: 1920, height: 1080 },
      workArea: { x: 0, y: 0, width: 1920, height: 1040 },
      scaleFactor: 1,
    },
  ]);
  electronMocks.globalShortcutMock.register.mockClear();
  electronMocks.globalShortcutMock.unregister.mockClear();
});

describe("ScreenAnnotationOverlayController", () => {
  it("auto-increments step numbers across replace and append and resets after clearing", async () => {
    const controller = new ScreenAnnotationOverlayController();
    controllers.push(controller);

    const first = await controller.annotateScreen({
      annotations: [
        { type: "step", x: 100, y: 100, radius: 16, arrowStyle: "tapered" },
        { type: "step", x: 200, y: 200, radius: 16, arrowStyle: "tapered" },
      ],
    });
    expect(first.assignedStepNumbers).toEqual([1, 2]);
    expect(first.nextStepNumber).toBe(3);

    const appended = await controller.annotateScreen({
      mode: "append",
      annotations: [{ type: "step", x: 300, y: 300, radius: 16, arrowStyle: "tapered" }],
    });
    expect(appended.assignedStepNumbers).toEqual([3]);
    expect(appended.nextStepNumber).toBe(4);
    expect(appended.count).toBe(3);

    controller.clearAnnotations();
    const afterClear = await controller.annotateScreen({
      mode: "replace",
      annotations: [{ type: "step", x: 400, y: 400, radius: 16, arrowStyle: "tapered" }],
    });
    expect(afterClear.assignedStepNumbers).toEqual([1]);
    expect(afterClear.nextStepNumber).toBe(2);
    expect(electronMocks.globalShortcutMock.register).not.toHaveBeenCalled();
  });

  it("prevents stale in-flight loadURL renders from re-showing after clearAnnotations", async () => {
    const controller = new ScreenAnnotationOverlayController();
    controllers.push(controller);

    let resolveLoad!: () => void;
    await controller.annotateScreen({
      annotations: [{ type: "text", x: 50, y: 50, text: "seed", fontSize: 16 }],
    });
    const win = electronMocks.createdWindows[0]!;
    win.loadUrlImpl = () => new Promise<void>((resolve) => { resolveLoad = resolve; });
    win.showInactive.mockClear();

    const pendingAnnotate = controller.annotateScreen({
      annotations: [{ type: "step", x: 80, y: 90, radius: 16, arrowStyle: "tapered" }],
    });
    expect(controller.clearAnnotations()).toEqual({ cleared: 1, visible: false });
    resolveLoad();
    const result = await pendingAnnotate;

    expect(result.visible).toBe(false);
    expect(win.showInactive).not.toHaveBeenCalled();
    expect(controller.getAnnotationState()).toEqual({ visible: false, count: 0, displayIndex: null });
  });

  it("hides active overlay while capturing clean screen and restores it afterwards", async () => {
    const controller = new ScreenAnnotationOverlayController();
    controllers.push(controller);

    await controller.annotateScreen({
      annotations: [{ type: "text", x: 50, y: 50, text: "note", fontSize: 16 }],
    });
    const win = electronMocks.createdWindows[0]!;
    expect(win.isVisible()).toBe(true);
    win.hide.mockClear();
    win.showInactive.mockClear();

    const capture = await controller.captureScreen({ displayIndex: 0, includeAnnotations: false });
    expect(capture.width).toBe(1920);
    expect(win.hide).toHaveBeenCalledOnce();
    expect(win.showInactive).toHaveBeenCalledOnce();
  });

  it("produces physical-screen cursorTrace, renders progressive overlay HTML, and supports static and append modes", async () => {
    electronMocks.setDisplays([
      {
        id: 2,
        bounds: { x: 100, y: 50, width: 1280, height: 720 },
        workArea: { x: 100, y: 50, width: 1280, height: 680 },
        scaleFactor: 1.5,
      },
    ]);
    const controller = new ScreenAnnotationOverlayController();
    controllers.push(controller);

    const animated = await controller.annotateScreen({
      annotations: [
        { type: "arrow", fromX: 20, fromY: 40, toX: 220, toY: 140, style: "tapered", color: "cobalt" },
      ],
    });
    expect(animated.cursorTrace?.keyframes.length).toBeGreaterThan(2);
    // Physical X/Y reflect display offset + scaleFactor (100 + 20) * 1.5 = 180, (50 + 40) * 1.5 = 135.
    expect(animated.cursorTrace?.keyframes[0]).toMatchObject({
      x: 180,
      y: 135,
      strokeColor: "#2563EB",
    });

    const win = electronMocks.createdWindows[0]!;
    expect(win.constructorOptions).toMatchObject({
      focusable: false,
      frame: false,
      skipTaskbar: true,
      thickFrame: false,
      transparent: true,
      ...(process.platform === "win32" ? { type: "toolbar" } : {}),
    });
    const expectedHeight = process.platform === "win32" ? 718 : 720;
    expect(win.setBounds).toHaveBeenCalledWith({ x: 100, y: 50, width: 1280, height: expectedHeight });
    expect(animated.width).toBe(1280);
    expect(animated.height).toBe(720);

    const animatedHtml = decodeURIComponent(win.loadedUrls[0]!.replace("data:text/html;charset=utf-8,", ""));
    expect(animatedHtml).toContain("__asterStartAnnotationDrawing");
    expect(animatedHtml).toContain("aster-cpr-0");

    controller.startAnnotationAnimation();
    expect(win.webContents.executeJavaScript).toHaveBeenCalledWith(
      expect.stringContaining("__asterStartAnnotationDrawing"),
    );

    await controller.captureScreen({ displayIndex: 0, includeAnnotations: true });
    expect(win.webContents.executeJavaScript).toHaveBeenCalledWith(
      expect.stringContaining("__asterFinishAnnotationDrawing"),
    );

    const appended = await controller.annotateScreen({
      mode: "append",
      annotations: [
        { type: "circle", cx: 300, cy: 300, r: 50, color: "rgb(16, 185, 129)" },
      ],
    });
    expect(appended.count).toBe(2);
    expect(appended.cursorTrace?.keyframes[0]?.label).toBe("绘制圆圈");

    const staticResult = await controller.annotateScreen({
      animate: false,
      annotations: [{ type: "rect", x: 10, y: 10, width: 100, height: 50, borderRadius: 4, color: "emerald" }],
    });
    expect(staticResult.cursorTrace).toBeUndefined();
    const staticHtml = decodeURIComponent(win.loadedUrls.at(-1)!.replace("data:text/html;charset=utf-8,", ""));
    expect(staticHtml).not.toContain("__asterStartAnnotationDrawing");
  });

  it("supports incremental update mode to edit, redraw, and remove marks by stable id without wiping untouched items", async () => {
    const controller = new ScreenAnnotationOverlayController();
    controllers.push(controller);

    const initial = await controller.annotateScreen({
      annotations: [
        { type: "step", x: 100, y: 120, radius: 14, arrowStyle: "tapered", label: "点这里" },
        { id: "target-box", type: "rect", x: 300, y: 200, width: 120, height: 60, borderRadius: 6 },
        { type: "circle", cx: 600, cy: 400, r: 40 },
      ],
    });
    expect(initial.addedIds).toEqual(["m1", "target-box", "m2"]);
    expect(initial.items?.map((item) => ({ id: item.id, type: item.type, stepNumber: item.stepNumber }))).toEqual([
      { id: "m1", type: "step", stepNumber: 1 },
      { id: "target-box", type: "rect", stepNumber: undefined },
      { id: "m2", type: "circle", stepNumber: undefined },
    ]);
    expect(controller.getAnnotationState()).toMatchObject({
      visible: true,
      count: 3,
      displayIndex: 0,
      items: [
        { id: "m1", type: "step", stepNumber: 1 },
        { id: "target-box", type: "rect" },
        { id: "m2", type: "circle" },
      ],
    });

    // Redraw `m1` in place (preserving stepNumber=1 even when omitted), remove `m2`, and append a thinner arrow.
    const edited = await controller.annotateScreen({
      mode: "update",
      removeIds: ["m2"],
      annotations: [
        { id: "m1", type: "step", x: 140, y: 160, radius: 14, arrowStyle: "tapered", label: "新位置" },
        { id: "arr-1", type: "arrow", fromX: 200, fromY: 160, toX: 310, toY: 220, style: "tapered", strokeWidth: 1.5 },
      ],
    });
    expect(edited.visible).toBe(true);
    expect(edited.count).toBe(3);
    expect(edited.removedIds).toEqual(["m2"]);
    expect(edited.updatedIds).toEqual(["m1"]);
    expect(edited.addedIds).toEqual(["arr-1"]);
    expect(edited.items?.map((item) => ({ id: item.id, stepNumber: item.stepNumber }))).toEqual([
      { id: "m1", stepNumber: 1 },
      { id: "target-box", stepNumber: undefined },
      { id: "arr-1", stepNumber: undefined },
    ]);
    expect(edited.cursorTrace?.keyframes.some((kf) => kf.label === "标注步骤 1")).toBe(true);
    expect(edited.cursorTrace?.keyframes.some((kf) => kf.label === "绘制标注框")).toBe(false);

    // Deleting only by id re-renders remaining marks immediately without cursor animation.
    const removedOne = await controller.annotateScreen({
      mode: "update",
      removeIds: ["target-box"],
    });
    expect(removedOne.visible).toBe(true);
    expect(removedOne.count).toBe(2);
    expect(removedOne.removedIds).toEqual(["target-box"]);
    expect(removedOne.cursorTrace).toBeUndefined();

    // Deleting all remaining marks hides the overlay and empties annotation state.
    const win = electronMocks.createdWindows[0]!;
    win.hide.mockClear();
    const removedAll = await controller.annotateScreen({
      mode: "update",
      removeIds: ["m1", "arr-1"],
    });
    expect(removedAll).toMatchObject({
      visible: false,
      count: 0,
      items: [],
      removedIds: ["m1", "arr-1"],
    });
    expect(win.hide).toHaveBeenCalledOnce();
    expect(controller.getAnnotationState()).toEqual({ visible: false, count: 0, displayIndex: null });
  });
});
