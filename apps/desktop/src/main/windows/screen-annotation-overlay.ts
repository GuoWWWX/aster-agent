import { BrowserWindow, desktopCapturer, screen, type Display } from "electron";
import type { AnnotationCoordinateMode, AnnotationItem, AnnotationPoint, ScreenAnnotationSummary } from "@agent/protocol";
import { assignStepNumbers, resolveAnnotationColor } from "../annotations/annotation-svg-renderer.js";
import { buildAnnotationDrawingPlan, type AnnotationCursorKeyframe } from "../annotations/annotation-drawing-plan.js";
import { buildAnnotationOverlayHtml } from "../annotations/annotation-overlay-html.js";

export type ScreenDisplayInfo = {
  displayIndex: number;
  displayId: string;
  primary: boolean;
  bounds: { x: number; y: number; width: number; height: number };
  workArea: { x: number; y: number; width: number; height: number };
  scaleFactor: number;
};

export type ScreenCaptureResult = {
  data: string;
  width: number;
  height: number;
  displayIndex: number;
  displayId: string;
  scaleFactor: number;
};

export type ScreenAnnotationState = {
  visible: boolean;
  count: number;
  displayIndex: number | null;
  items?: ScreenAnnotationSummary[];
};

export type ScreenAnnotationCursorTrace = {
  leadInMs: number;
  totalDurationMs: number;
  keyframes: AnnotationCursorKeyframe[];
};

export type ScreenAnnotateResult = {
  visible: boolean;
  count: number;
  displayIndex: number;
  width: number;
  height: number;
  nextStepNumber: number;
  assignedStepNumbers: number[];
  items?: ScreenAnnotationSummary[];
  addedIds?: string[];
  updatedIds?: string[];
  removedIds?: string[];
  cursorTrace?: ScreenAnnotationCursorTrace;
};

export type ScreenPresentationPort = {
  listDisplays(): ScreenDisplayInfo[];
  captureScreen(
    input: { displayIndex?: number; includeAnnotations?: boolean },
    signal?: AbortSignal,
  ): Promise<ScreenCaptureResult>;
  annotateScreen(input: {
    displayIndex?: number;
    mode?: "replace" | "append" | "update";
    coordinateMode?: AnnotationCoordinateMode;
    annotations?: readonly AnnotationItem[];
    removeIds?: readonly string[];
    showHint?: boolean;
    animate?: boolean;
  }): Promise<ScreenAnnotateResult>;
  startAnnotationAnimation?(): void;
  clearAnnotations(): { cleared: number; visible: boolean };
  getAnnotationState(): ScreenAnnotationState;
};

const MAX_ACTIVE_ANNOTATIONS = 100;
type StoredAnnotationItem = AnnotationItem & { id: string };

function summarizeAnnotationItem(item: StoredAnnotationItem): ScreenAnnotationSummary {
  const rawLabel = item.type === "text" ? item.text : item.label;
  const label = rawLabel === undefined
    ? undefined
    : (rawLabel.length > 48 ? `${rawLabel.slice(0, 48)}…` : rawLabel);
  const color = resolveAnnotationColor(item.type === "text" ? (item.textColor ?? item.color) : item.color);
  return {
    id: item.id,
    type: item.type,
    ...(item.type === "step" && item.number !== undefined ? { stepNumber: item.number } : {}),
    ...(label === undefined ? {} : { label }),
    color,
  };
}

function scalePoint(pt: AnnotationPoint, sx: number, sy: number): AnnotationPoint {
  return { x: pt.x * sx, y: pt.y * sy };
}

function normalizeAnnotationToPixels(
  item: AnnotationItem,
  coordinateMode: AnnotationCoordinateMode,
  width: number,
  height: number,
): AnnotationItem {
  if (coordinateMode !== "normalized") return item;
  const sx = width;
  const sy = height;
  const sMin = Math.min(width, height);
  switch (item.type) {
    case "step":
      return {
        ...item,
        x: item.x * sx,
        y: item.y * sy,
        ...(item.targetX !== undefined && item.targetY !== undefined
          ? { targetX: item.targetX * sx, targetY: item.targetY * sy }
          : {}),
      };
    case "arrow":
      return {
        ...item,
        fromX: item.fromX * sx,
        fromY: item.fromY * sy,
        toX: item.toX * sx,
        toY: item.toY * sy,
      };
    case "circle":
      return { ...item, cx: item.cx * sx, cy: item.cy * sy, r: item.r * sMin };
    case "ellipse":
      if (item.cx !== undefined && item.cy !== undefined && item.rx !== undefined && item.ry !== undefined) {
        return { ...item, cx: item.cx * sx, cy: item.cy * sy, rx: item.rx * sx, ry: item.ry * sy };
      }
      return {
        ...item,
        x: (item.x ?? 0) * sx,
        y: (item.y ?? 0) * sy,
        width: (item.width ?? 0) * sx,
        height: (item.height ?? 0) * sy,
      };
    case "rect":
    case "highlight":
      return { ...item, x: item.x * sx, y: item.y * sy, width: item.width * sx, height: item.height * sy };
    case "line":
      return { ...item, x1: item.x1 * sx, y1: item.y1 * sy, x2: item.x2 * sx, y2: item.y2 * sy };
    case "polyline":
      return { ...item, points: item.points.map((pt) => scalePoint(pt, sx, sy)) };
    case "text":
      return { ...item, x: item.x * sx, y: item.y * sy };
  }
}

export class ScreenAnnotationOverlayController implements ScreenPresentationPort {
  private overlayWindow: BrowserWindow | undefined;
  private activeItems: StoredAnnotationItem[] = [];
  private activeDisplayIndex: number | null = null;
  private nextAnnotationSeq = 1;
  private renderGeneration = 0;
  private animationEndsAt = 0;
  private disposed = false;

  private allocateUniqueId(reservedIds: Set<string>): string {
    while (true) {
      const candidate = `m${this.nextAnnotationSeq++}`;
      if (!reservedIds.has(candidate)) {
        reservedIds.add(candidate);
        return candidate;
      }
    }
  }

  public listDisplays(): ScreenDisplayInfo[] {
    const primaryId = screen.getPrimaryDisplay().id;
    const sorted = [...screen.getAllDisplays()].sort((left, right) => {
      if (left.id === primaryId && right.id !== primaryId) return -1;
      if (right.id === primaryId && left.id !== primaryId) return 1;
      return left.bounds.x - right.bounds.x || left.bounds.y - right.bounds.y;
    });
    return sorted.map((display, displayIndex) => ({
      displayIndex,
      displayId: String(display.id),
      primary: display.id === primaryId,
      bounds: { ...display.bounds },
      workArea: { ...display.workArea },
      scaleFactor: display.scaleFactor,
    }));
  }

  public async captureScreen(
    input: { displayIndex?: number; includeAnnotations?: boolean },
    signal?: AbortSignal,
  ): Promise<ScreenCaptureResult> {
    signal?.throwIfAborted();
    const displays = this.sortedDisplays();
    const displayIndex = input.displayIndex ?? 0;
    const display = displays[displayIndex];
    if (display === undefined) {
      throw new Error(`找不到编号为 ${displayIndex} 的显示器，请先调用 displays 查询可用屏幕。`);
    }

    const wasVisible = !input.includeAnnotations
      && this.overlayWindow !== undefined
      && !this.overlayWindow.isDestroyed()
      && this.overlayWindow.isVisible();

    if (wasVisible) {
      this.overlayWindow?.hide();
      await new Promise((resolve) => setTimeout(resolve, 45));
    } else if (
      input.includeAnnotations
      && this.animationEndsAt > Date.now()
      && this.overlayWindow !== undefined
      && !this.overlayWindow.isDestroyed()
      && this.overlayWindow.isVisible()
    ) {
      this.runOverlayScript("window.__asterFinishAnnotationDrawing && window.__asterFinishAnnotationDrawing();");
      this.animationEndsAt = 0;
      await new Promise((resolve) => setTimeout(resolve, 35));
    }

    try {
      signal?.throwIfAborted();
      const { width, height } = display.bounds;
      const thumbSize = {
        width: Math.max(1, Math.round(width * display.scaleFactor)),
        height: Math.max(1, Math.round(height * display.scaleFactor)),
      };
      const sources = await desktopCapturer.getSources({
        types: ["screen"],
        thumbnailSize: thumbSize,
      });
      signal?.throwIfAborted();
      const matched = sources.find((src) => src.display_id === String(display.id))
        ?? sources[displayIndex]
        ?? sources[0];
      if (matched === undefined || matched.thumbnail.isEmpty()) {
        throw new Error("无法捕获屏幕画面，请检查桌面权限后重试。");
      }
      const thumbSizeActual = matched.thumbnail.getSize();
      const normalized = thumbSizeActual.width === width && thumbSizeActual.height === height
        ? matched.thumbnail
        : matched.thumbnail.resize({ width, height, quality: "best" });

      return {
        data: normalized.toPNG().toString("base64"),
        width,
        height,
        displayIndex,
        displayId: String(display.id),
        scaleFactor: display.scaleFactor,
      };
    } finally {
      if (
        wasVisible
        && !this.disposed
        && this.activeItems.length > 0
        && this.overlayWindow !== undefined
        && !this.overlayWindow.isDestroyed()
      ) {
        this.overlayWindow.showInactive();
      }
    }
  }

  public async annotateScreen(input: {
    displayIndex?: number;
    mode?: "replace" | "append" | "update";
    coordinateMode?: AnnotationCoordinateMode;
    annotations?: readonly AnnotationItem[];
    removeIds?: readonly string[];
    showHint?: boolean;
    animate?: boolean;
  }): Promise<ScreenAnnotateResult> {
    if (this.disposed) {
      throw new Error("屏幕演示标注控制器已释放。");
    }
    const mode = input.mode ?? "replace";
    const displays = this.sortedDisplays();
    const displayIndex = input.displayIndex ?? (mode === "replace" ? 0 : (this.activeDisplayIndex ?? 0));
    const display = displays[displayIndex];
    if (display === undefined) {
      throw new Error(`找不到编号为 ${displayIndex} 的显示器，请先调用 displays 查询可用屏幕。`);
    }

    const { width, height } = display.bounds;
    const coordMode = input.coordinateMode ?? "pixel";
    const incoming = (input.annotations ?? []).map((item) =>
      normalizeAnnotationToPixels(item, coordMode, width, height),
    );

    let animatedIndices: number[];
    const addedIds: string[] = [];
    const updatedIds: string[] = [];
    const removedIds: string[] = [];
    const assignedStepNumbers: number[] = [];
    let nextStepNumber: number;

    if (mode === "update") {
      const sameDisplay = this.activeDisplayIndex === displayIndex && this.activeItems.length > 0;
      if (!sameDisplay) this.nextAnnotationSeq = 1;
      const removeSet = new Set(input.removeIds ?? []);
      const working: StoredAnnotationItem[] = [];
      for (const existing of sameDisplay ? this.activeItems : []) {
        if (removeSet.has(existing.id)) {
          removedIds.push(existing.id);
        } else {
          working.push(existing);
        }
      }

      const reservedIds = new Set<string>([
        ...working.map((item) => item.id),
        ...incoming.map((item) => item.id).filter((id): id is string => id !== undefined),
      ]);
      let nextAutoStep = working.reduce(
        (max, item) => (item.type === "step" && item.number !== undefined ? Math.max(max, item.number) : max),
        0,
      ) + 1;
      const animatedSet = new Set<number>();

      for (const rawItem of incoming) {
        const existingIdx = rawItem.id !== undefined ? working.findIndex((item) => item.id === rawItem.id) : -1;
        const existingItem = existingIdx >= 0 ? working[existingIdx] : undefined;
        let resolvedItem: AnnotationItem = rawItem;
        if (resolvedItem.type === "step") {
          const stepNum = resolvedItem.number
            ?? (existingItem?.type === "step" ? existingItem.number : undefined)
            ?? nextAutoStep++;
          assignedStepNumbers.push(stepNum);
          nextAutoStep = Math.max(nextAutoStep, stepNum + 1);
          resolvedItem = { ...resolvedItem, number: stepNum };
        }

        if (existingIdx >= 0) {
          const id = rawItem.id!;
          working[existingIdx] = { ...resolvedItem, id };
          animatedSet.add(existingIdx);
          updatedIds.push(id);
        } else if (working.length < MAX_ACTIVE_ANNOTATIONS) {
          const id = rawItem.id ?? this.allocateUniqueId(reservedIds);
          working.push({ ...resolvedItem, id });
          animatedSet.add(working.length - 1);
          addedIds.push(id);
        }
      }

      this.activeItems = working;
      this.activeDisplayIndex = working.length > 0 ? displayIndex : null;
      if (working.length === 0) {
        this.nextAnnotationSeq = 1;
        this.renderGeneration += 1;
        this.animationEndsAt = 0;
        if (this.overlayWindow !== undefined && !this.overlayWindow.isDestroyed() && this.overlayWindow.isVisible()) {
          this.overlayWindow.hide();
        }
        return {
          visible: false,
          count: 0,
          displayIndex,
          width,
          height,
          nextStepNumber: 1,
          assignedStepNumbers: [],
          items: [],
          addedIds,
          updatedIds,
          removedIds,
        };
      }

      animatedIndices = [...animatedSet].sort((a, b) => a - b);
      nextStepNumber = working.reduce(
        (max, item) => (item.type === "step" && item.number !== undefined ? Math.max(max, item.number) : max),
        0,
      ) + 1;
    } else {
      const appending = mode === "append" && this.activeDisplayIndex === displayIndex && this.activeItems.length > 0;
      if (!appending) this.nextAnnotationSeq = 1;
      const previousItems = appending ? [...this.activeItems] : [];
      const baseNext = appending
        ? previousItems.reduce(
            (max, item) => (item.type === "step" && item.number !== undefined ? Math.max(max, item.number) : max),
            0,
          ) + 1
        : 1;
      const numbered = assignStepNumbers(incoming, baseNext);
      assignedStepNumbers.push(...numbered.assignedStepNumbers);
      nextStepNumber = numbered.nextStepNumber;

      const reservedIds = new Set<string>([
        ...previousItems.map((item) => item.id),
        ...numbered.items.map((item) => item.id).filter((id): id is string => id !== undefined),
      ]);
      const capacity = Math.max(0, MAX_ACTIVE_ANNOTATIONS - previousItems.length);
      const newlyStored: StoredAnnotationItem[] = numbered.items.slice(0, capacity).map((item) => ({
        ...item,
        id: item.id ?? this.allocateUniqueId(reservedIds),
      }));

      this.activeItems = appending ? [...previousItems, ...newlyStored] : newlyStored;
      this.activeDisplayIndex = this.activeItems.length > 0 ? displayIndex : null;
      animatedIndices = newlyStored.map((_, idx) => previousItems.length + idx);
      addedIds.push(...newlyStored.map((item) => item.id));
    }

    const renderGeneration = ++this.renderGeneration;
    const overlayBounds = this.computeOverlayBounds(display);
    const plan = buildAnnotationDrawingPlan({
      width: overlayBounds.width,
      height: overlayBounds.height,
      items: this.activeItems,
      animatedIndices,
      animate: input.animate ?? true,
    });
    const html = buildAnnotationOverlayHtml({
      width: overlayBounds.width,
      height: overlayBounds.height,
      items: this.activeItems,
      plan,
      includeDropShadow: true,
    });
    const win = this.ensureOverlayWindow(overlayBounds);
    win.setBounds(overlayBounds);
    await win.loadURL(`data:text/html;charset=utf-8,${encodeURIComponent(html)}`);
    const itemSummaries = this.activeItems.map((item) => summarizeAnnotationItem(item));
    if (
      renderGeneration !== this.renderGeneration
      || this.disposed
      || win.isDestroyed()
      || this.activeItems.length === 0
    ) {
      this.animationEndsAt = 0;
      return {
        visible: false,
        count: this.activeItems.length,
        displayIndex,
        width,
        height,
        nextStepNumber,
        assignedStepNumbers,
        items: itemSummaries,
        addedIds,
        updatedIds,
        removedIds,
      };
    }

    win.setBounds(overlayBounds);
    win.setIgnoreMouseEvents(true, { forward: false });
    win.setAlwaysOnTop(true, "screen-saver");
    win.showInactive();
    if (plan.animated) {
      await this.waitForOverlayPaint(win);
      if (
        renderGeneration !== this.renderGeneration
        || this.disposed
        || win.isDestroyed()
        || this.activeItems.length === 0
      ) {
        this.animationEndsAt = 0;
        return {
          visible: false,
          count: this.activeItems.length,
          displayIndex,
          width,
          height,
          nextStepNumber,
          assignedStepNumbers,
          items: itemSummaries,
          addedIds,
          updatedIds,
          removedIds,
        };
      }
    }

    const physicalKeyframes = plan.animated
      ? plan.keyframes.map((kf) => {
          const mapped = this.dipPointToPhysicalScreen(display, kf.x, kf.y);
          return { ...kf, x: mapped.x, y: mapped.y };
        })
      : [];
    this.animationEndsAt = plan.animated ? Date.now() + plan.totalDurationMs + 180 : 0;

    return {
      visible: true,
      count: this.activeItems.length,
      displayIndex,
      width,
      height,
      nextStepNumber,
      assignedStepNumbers,
      items: itemSummaries,
      addedIds,
      updatedIds,
      removedIds,
      ...(plan.animated && physicalKeyframes.length > 0
        ? {
            cursorTrace: {
              leadInMs: plan.leadInMs,
              totalDurationMs: plan.totalDurationMs,
              keyframes: physicalKeyframes,
            },
          }
        : {}),
    };
  }

  public startAnnotationAnimation(): void {
    this.runOverlayScript("window.__asterStartAnnotationDrawing && window.__asterStartAnnotationDrawing();");
  }

  public clearAnnotations(): { cleared: number; visible: boolean } {
    this.renderGeneration += 1;
    this.animationEndsAt = 0;
    const cleared = this.activeItems.length;
    this.activeItems = [];
    this.activeDisplayIndex = null;
    this.nextAnnotationSeq = 1;
    if (this.overlayWindow !== undefined && !this.overlayWindow.isDestroyed() && this.overlayWindow.isVisible()) {
      this.overlayWindow.hide();
    }
    return { cleared, visible: false };
  }

  private async waitForOverlayPaint(win: BrowserWindow): Promise<void> {
    const wc = win.webContents as unknown as {
      executeJavaScript?: (code: string) => Promise<unknown>;
    };
    if (typeof wc.executeJavaScript !== "function") return;
    let timer: ReturnType<typeof setTimeout> | undefined;
    try {
      await Promise.race([
        wc.executeJavaScript("new Promise(function(r){requestAnimationFrame(function(){requestAnimationFrame(r);});})")
          .catch(() => undefined),
        new Promise<void>((resolve) => {
          timer = setTimeout(resolve, 120);
        }),
      ]);
    } finally {
      if (timer !== undefined) clearTimeout(timer);
    }
  }

  private runOverlayScript(script: string): void {
    if (this.disposed || this.overlayWindow === undefined || this.overlayWindow.isDestroyed()) return;
    const wc = this.overlayWindow.webContents as unknown as {
      executeJavaScript?: (code: string) => Promise<unknown>;
    };
    if (typeof wc.executeJavaScript === "function") {
      void wc.executeJavaScript(script).catch(() => undefined);
    }
  }

  private dipPointToPhysicalScreen(display: Display, localX: number, localY: number): { x: number; y: number } {
    const dipX = display.bounds.x + localX;
    const dipY = display.bounds.y + localY;
    const dipToScreenPoint = (screen as unknown as {
      dipToScreenPoint?: (point: { x: number; y: number }) => { x: number; y: number };
    }).dipToScreenPoint;
    if (typeof dipToScreenPoint === "function") {
      try {
        const mapped = dipToScreenPoint({ x: Math.round(dipX), y: Math.round(dipY) });
        return { x: Math.round(mapped.x), y: Math.round(mapped.y) };
      } catch {
        // Ignore Electron screen mock errors and fall back to scaleFactor scaling.
      }
    }
    return {
      x: Math.round(dipX * display.scaleFactor),
      y: Math.round(dipY * display.scaleFactor),
    };
  }

  public getAnnotationState(): ScreenAnnotationState {
    const visible = this.overlayWindow !== undefined
      && !this.overlayWindow.isDestroyed()
      && this.overlayWindow.isVisible()
      && this.activeItems.length > 0;
    const items = this.activeItems.map((item) => summarizeAnnotationItem(item));
    return {
      visible,
      count: this.activeItems.length,
      displayIndex: this.activeDisplayIndex,
      ...(items.length > 0 ? { items } : {}),
    };
  }

  public readonly dispose = (): void => {
    if (this.disposed) return;
    this.disposed = true;
    this.clearAnnotations();
    if (this.overlayWindow !== undefined && !this.overlayWindow.isDestroyed()) {
      this.overlayWindow.destroy();
    }
    this.overlayWindow = undefined;
  };

  private sortedDisplays(): Display[] {
    const primaryId = screen.getPrimaryDisplay().id;
    return [...screen.getAllDisplays()].sort((left, right) => {
      if (left.id === primaryId && right.id !== primaryId) return -1;
      if (right.id === primaryId && left.id !== primaryId) return 1;
      return left.bounds.x - right.bounds.x || left.bounds.y - right.bounds.y;
    });
  }

  /**
   * Reserves non-fullscreen Windows overlay bounds (2 DIP shy of full height) so Explorer's
   * AppBar detector never treats the click-through annotation layer as a fullscreen app (`ABN_FULLSCREENAPP`).
   */
  private computeOverlayBounds(display: Display): { x: number; y: number; width: number; height: number } {
    const insetBottom = process.platform === "win32" && display.bounds.height > 4 ? 2 : 0;
    return {
      x: display.bounds.x,
      y: display.bounds.y,
      width: display.bounds.width,
      height: Math.max(1, display.bounds.height - insetBottom),
    };
  }

  private ensureOverlayWindow(bounds: { x: number; y: number; width: number; height: number }): BrowserWindow {
    if (this.overlayWindow !== undefined && !this.overlayWindow.isDestroyed()) {
      return this.overlayWindow;
    }
    const win = new BrowserWindow({
      alwaysOnTop: true,
      backgroundColor: "#00000000",
      focusable: false,
      frame: false,
      fullscreenable: false,
      hasShadow: false,
      height: bounds.height,
      maximizable: false,
      minimizable: false,
      movable: false,
      resizable: false,
      show: false,
      skipTaskbar: true,
      thickFrame: false,
      transparent: true,
      ...(process.platform === "win32" ? { type: "toolbar" } : {}),
      width: bounds.width,
      x: bounds.x,
      y: bounds.y,
      webPreferences: {
        backgroundThrottling: false,
        contextIsolation: true,
        nodeIntegration: false,
        sandbox: true,
        webSecurity: true,
      },
    });
    win.setAlwaysOnTop(true, "screen-saver");
    win.setIgnoreMouseEvents(true, { forward: false });
    win.setVisibleOnAllWorkspaces(true, { visibleOnFullScreen: true });
    win.webContents.setWindowOpenHandler(() => ({ action: "deny" }));
    win.on("closed", () => {
      if (this.overlayWindow === win) {
        this.renderGeneration += 1;
        this.overlayWindow = undefined;
        this.activeItems = [];
        this.activeDisplayIndex = null;
      }
    });
    this.overlayWindow = win;
    return win;
  }
}
