// @vitest-environment jsdom

import { act, createElement, useState } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { LIVE_PANEL_RESIZE_EVENT, type LivePanelResizeDetail } from "./live-panel-resize.js";

import {
  clampResizablePanelWidth,
  getResizeCollapseTransition,
  getResizedPanelWidth,
  ResizableDivider,
} from "./resizable-divider.js";

let root: Root | null = null;
const listeners: Array<(event: Event) => void> = [];

beforeEach(() => {
  Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });
});

afterEach(() => {
  act(() => root?.unmount());
  root = null;
  for (const listener of listeners) window.removeEventListener(LIVE_PANEL_RESIZE_EVENT, listener);
  listeners.length = 0;
  document.body.replaceChildren();
  delete document.body.dataset.resizingPanel;
  delete document.body.dataset.resizingAxis;
  vi.restoreAllMocks();
});

function pointer(type: string, clientX: number, clientY = 0): MouseEvent {
  const event = new MouseEvent(type, { bubbles: true, button: 0, clientX, clientY });
  Object.defineProperty(event, "pointerId", { value: 1 });
  return event;
}

function renderDivider(max = 600): { divider: HTMLDivElement; releasePointerCapture: ReturnType<typeof vi.fn>; snapshots: Array<{ phase: string; size: number; width: string; collapsed: string }> } {
  const container = document.createElement("div");
  document.body.append(container);
  const snapshots: Array<{ phase: string; size: number; width: string; collapsed: string }> = [];
  function Layout(): ReturnType<typeof createElement> {
    const [width, setWidth] = useState(300);
    const [collapsed, setCollapsed] = useState(false);
    return createElement("section", { style: { width }, "data-collapsed": String(collapsed) },
      createElement(ResizableDivider, {
        ariaLabel: "调整侧栏宽度", direction: "from-end", liveResizeId: "right-workspace",
        size: width, collapsed, min: 220, max: 600, getMax: () => max, onResize: setWidth, onCollapsedChange: setCollapsed,
      }));
  }
  root = createRoot(container);
  act(() => root?.render(createElement(Layout)));
  const divider = container.querySelector<HTMLDivElement>('[role="separator"]')!;
  const section = container.querySelector("section")!;
  const releasePointerCapture = vi.fn();
  Object.assign(divider, { setPointerCapture: vi.fn(), hasPointerCapture: vi.fn(() => true), releasePointerCapture });
  const listener = (event: Event): void => {
    const detail = (event as CustomEvent<LivePanelResizeDetail>).detail;
    snapshots.push({ phase: detail.phase, size: detail.size, width: section.style.width, collapsed: section.dataset.collapsed ?? "" });
  };
  window.addEventListener(LIVE_PANEL_RESIZE_EVENT, listener);
  listeners.push(listener);
  return { divider, releasePointerCapture, snapshots };
}

describe("ResizableDivider pointer updates", () => {
  it("tracks raw right-divider mouse positions and ends on lost capture", () => {
    vi.stubGlobal("onpointerrawupdate", null);
    try {
      const { divider, snapshots } = renderDivider();
      const down = pointer("pointerdown", 500);
      Object.defineProperty(down, "pointerType", { value: "mouse" });
      act(() => { divider.dispatchEvent(down); });
      act(() => { window.dispatchEvent(pointer("pointerrawupdate", 460)); });
      act(() => { window.dispatchEvent(pointer("pointermove", 465)); });
      expect(snapshots.at(-1)?.size).toBe(340);
      act(() => { divider.dispatchEvent(pointer("lostpointercapture", 460)); });
      act(() => { window.dispatchEvent(pointer("pointerrawupdate", 410)); });
      expect(snapshots.map(item => item.phase)).toEqual(["start", "move", "end"]);
      expect(document.body.dataset.resizingPanel).toBeUndefined();
    } finally { vi.unstubAllGlobals(); }
  });

  it("starts from the visible limit when a saved panel is wider than the resized window", () => {
    const { divider, snapshots } = renderDivider(260);
    act(() => { divider.dispatchEvent(pointer("pointerdown", 500)); });
    expect(snapshots.at(-1)?.size).toBe(260);
    act(() => { window.dispatchEvent(pointer("pointermove", 501)); });
    expect(snapshots.at(-1)?.size).toBe(259);
    act(() => { window.dispatchEvent(pointer("pointerup", 501)); });
  });

  it("commits width and collapse state before emitting each live resize event", () => {
    const { divider, snapshots } = renderDivider();
    act(() => { divider.dispatchEvent(pointer("pointerdown", 500)); });
    act(() => {
      window.dispatchEvent(pointer("pointermove", 460));
      expect(snapshots.at(-1)).toEqual({ phase: "move", size: 340, width: "340px", collapsed: "false" });
      window.dispatchEvent(pointer("pointermove", 610));
      expect(snapshots.at(-1)).toEqual({ phase: "move", size: 220, width: "220px", collapsed: "true" });
      window.dispatchEvent(pointer("pointermove", 550));
      expect(snapshots.at(-1)).toEqual({ phase: "move", size: 220, width: "220px", collapsed: "false" });
      window.dispatchEvent(pointer("pointerup", 550));
    });
    expect(divider.hasAttribute("data-resizing")).toBe(false);
    expect(document.body.hasAttribute("data-resizing-panel")).toBe(false);
  });

  it("supports horizontal orientation, getMax snapshot, and preview-then-single-commit contract", () => {
    const container = document.createElement("div");
    document.body.append(container);
    const preview = vi.fn();
    const commit = vi.fn();
    const events: LivePanelResizeDetail[] = [];
    const listener = (event: Event): void => {
      events.push((event as CustomEvent<LivePanelResizeDetail>).detail);
    };
    window.addEventListener(LIVE_PANEL_RESIZE_EVENT, listener);
    listeners.push(listener);

    root = createRoot(container);
    act(() => root?.render(createElement(ResizableDivider, {
      ariaLabel: "调整底部高度",
      collapsible: false,
      defaultSize: 208,
      direction: "from-end",
      getMax: () => 360,
      liveResizeId: "bottom-panel",
      max: 480,
      min: 155,
      orientation: "horizontal",
      size: 208,
      onCommitResize: commit,
      onPreviewResize: preview,
    })));
    const divider = container.querySelector<HTMLDivElement>('[role="separator"]')!;
    expect(divider.getAttribute("aria-orientation")).toBe("horizontal");
    expect(divider.dataset.orientation).toBe("horizontal");
    Object.assign(divider, {
      setPointerCapture: vi.fn(),
      hasPointerCapture: vi.fn(() => true),
      releasePointerCapture: vi.fn(),
    });

    act(() => { divider.dispatchEvent(pointer("pointerdown", 0, 500)); });
    expect(document.body.dataset.resizingPanel).toBe("true");
    expect(document.body.dataset.resizingAxis).toBe("y");
    expect(commit).not.toHaveBeenCalled();

    act(() => {
      window.dispatchEvent(pointer("pointermove", 0, 440));
      window.dispatchEvent(pointer("pointermove", 0, 100));
    });
    expect(preview).toHaveBeenNthCalledWith(1, 268);
    expect(preview).toHaveBeenNthCalledWith(2, 360);
    expect(commit).not.toHaveBeenCalled();

    act(() => { window.dispatchEvent(pointer("pointerup", 0, 100)); });
    expect(commit).toHaveBeenCalledTimes(1);
    expect(commit).toHaveBeenCalledWith(360);
    expect(document.body.hasAttribute("data-resizing-panel")).toBe(false);
    expect(document.body.hasAttribute("data-resizing-axis")).toBe(false);
    expect(events.at(0)).toEqual({ id: "bottom-panel", phase: "start", size: 208 });
    expect(events.at(-1)).toEqual({ id: "bottom-panel", phase: "end", size: 360 });

    act(() => {
      divider.dispatchEvent(new KeyboardEvent("keydown", { key: "ArrowUp", bubbles: true }));
      divider.dispatchEvent(new KeyboardEvent("keydown", { key: "ArrowDown", bubbles: true }));
    });
    expect(commit).toHaveBeenNthCalledWith(2, 224);
    expect(commit).toHaveBeenNthCalledWith(3, 192);
  });

  it.each(["pointerup", "pointercancel", "unmount"])("removes capture and global listeners after %s", (ending) => {
    const { divider, releasePointerCapture, snapshots } = renderDivider();
    act(() => { divider.dispatchEvent(pointer("pointerdown", 500)); });
    act(() => {
      if (ending === "unmount") { root?.unmount(); root = null; }
      else window.dispatchEvent(pointer(ending, 500));
    });
    expect(releasePointerCapture).toHaveBeenCalledWith(1);
    expect(document.body.hasAttribute("data-resizing-panel")).toBe(false);
    expect(divider.hasAttribute("data-resizing")).toBe(false);
    const count = snapshots.length;
    act(() => { window.dispatchEvent(pointer("pointermove", 400)); });
    expect(snapshots).toHaveLength(count);
    expect(snapshots.at(-1)?.phase).toBe("end");
  });
});

describe("ResizableDivider helpers", () => {
  it("clamps a requested width to the configured range", () => {
    expect(clampResizablePanelWidth(189.4, 220, 420)).toBe(220);
    expect(clampResizablePanelWidth(320.6, 220, 420)).toBe(321);
    expect(clampResizablePanelWidth(480, 220, 420)).toBe(420);
  });

  it("uses the correct drag direction for each sidebar", () => {
    expect(getResizedPanelWidth(288, 40, "from-start")).toBe(328);
    expect(getResizedPanelWidth(280, 40, "from-end")).toBe(240);
  });

  it("collapses and restores after crossing the resize threshold", () => {
    expect(getResizeCollapseTransition(196, 220, 24, false)).toBe("collapse");
    expect(getResizeCollapseTransition(244, 220, 24, true)).toBe("expand");
    expect(getResizeCollapseTransition(220, 220, 24, false)).toBeNull();
    expect(getResizeCollapseTransition(220, 220, 24, true)).toBeNull();
  });
});
