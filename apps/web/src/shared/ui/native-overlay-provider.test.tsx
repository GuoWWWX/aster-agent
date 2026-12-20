// @vitest-environment jsdom

import type { NativeOverlayResizePointer, NativeOverlayTooltipPointer } from "@agent/protocol";
import {
  Dialog,
  DialogContent,
  DialogTitle,
  Popover,
  PopoverContent,
  PopoverTrigger,
  TooltipAnchor,
  TooltipProvider,
} from "@agent/ui";
import { act, type ReactElement } from "react";
import { createPortal } from "react-dom";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, expect, it, vi } from "vitest";

import { emitLivePanelResize } from "../../components/layout/live-panel-resize.js";
import {
  resetNativeBrowserSurfacesForTest,
  setNativeBrowserSurfaceVisible,
} from "./native-browser-surface.js";
import {
  NativeOverlayProvider,
  useNativeOverlayContainer,
  type NativeOverlayActivation,
} from "./native-overlay-provider.js";

let root: Root;
let host: Window;
let mount: HTMLElement;
let openSpy: ReturnType<typeof vi.spyOn>;
let closeSpy: ReturnType<typeof vi.spyOn>;
const update = vi.fn();
let parentFocus: () => void;
let resizePointer: (pointer: NativeOverlayResizePointer) => void;
let tooltipPointer: (pointer: NativeOverlayTooltipPointer) => void;

beforeEach(() => {
  Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });
  vi.stubGlobal("PointerEvent", MouseEvent);
  vi.stubGlobal("ResizeObserver", class { observe(): void {} unobserve(): void {} disconnect(): void {} });
  vi.spyOn(window, "requestAnimationFrame").mockReturnValue(1);
  vi.spyOn(window, "cancelAnimationFrame").mockImplementation(() => undefined);
  const iframe = document.createElement("iframe");
  document.body.append(iframe);
  host = iframe.contentWindow!;
  host.document.body.innerHTML = '<div id="overlay-root"></div>';
  Object.assign(host, {
    nativeOverlay: {
      update,
      onParentFocus: (listener: () => void) => { parentFocus = listener; return vi.fn(); },
      onResizePointer: (listener: typeof resizePointer) => { resizePointer = listener; return vi.fn(); },
      onTooltipPointer: (listener: typeof tooltipPointer) => { tooltipPointer = listener; return vi.fn(); },
    },
  });
  closeSpy = vi.spyOn(host, "close").mockImplementation(() => undefined);
  openSpy = vi.spyOn(window, "open").mockReturnValue(host);
  vi.stubGlobal("agentDesktop", {});
  mount = document.createElement("div");
  document.body.append(mount);
  root = createRoot(mount);
  update.mockReset();
});

afterEach(() => {
  act(() => root.unmount());
  resetNativeBrowserSurfacesForTest();
  document.body.replaceChildren();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

function Popup({ open = true }: { open?: boolean }): ReactElement {
  const container = useNativeOverlayContainer();
  if (!open || container === undefined) return <></>;
  return <>{createPortal(<div data-native-view-overlay="" role="dialog">Actual popup</div>, container)}</>;
}

function ContainerProbe({
  onContainer,
}: {
  onContainer: (container: HTMLElement | undefined) => void;
}): ReactElement {
  const container = useNativeOverlayContainer();
  onContainer(container);
  return <></>;
}

async function flush(): Promise<void> {
  await act(async () => {
    await new Promise((resolve) => window.setTimeout(resolve, 0));
  });
}

function dispatchReady(): void {
  act(() => {
    window.dispatchEvent(new MessageEvent("message", {
      data: "aster:native-overlay-ready",
      origin: location.origin,
      source: host,
    }));
  });
}

async function ready(activation: NativeOverlayActivation = "always"): Promise<HTMLElement> {
  act(() => root.render(<NativeOverlayProvider activation={activation}><Popup /></NativeOverlayProvider>));
  await flush();
  dispatchReady();
  const popup = host.document.querySelector<HTMLElement>("[data-native-view-overlay]")!;
  vi.spyOn(popup, "getBoundingClientRect").mockReturnValue(new DOMRect(600, 80, 300, 200));
  await flush();
  return popup;
}

it("keeps the popup in the native host, mirrors theme, and removes its input region when closed", async () => {
  document.documentElement.dataset.theme = "dark";
  const popup = await ready();
  expect(mount.textContent).not.toContain("Actual popup");
  expect(host.document.documentElement.dataset.theme).toBe("dark");
  expect(update).toHaveBeenLastCalledWith({ regions: [{ x: 588, y: 68, width: 324, height: 224 }], interactive: true, resizing: false });
  popup.setAttribute("data-closed", "");
  popup.setAttribute("data-ending-style", "");
  await vi.waitFor(() => {
    expect(update).toHaveBeenLastCalledWith({ regions: [{ x: 588, y: 68, width: 324, height: 224 }], interactive: false, pointerPassthrough: true, resizing: false });
  });
  popup.removeAttribute("data-ending-style");
  await vi.waitFor(() => {
    expect(update).toHaveBeenLastCalledWith({ regions: [], interactive: false, resizing: false });
  });
});

it("relays Escape from the opener exactly once when a native popup is visible", async () => {
  await ready();
  const receive = vi.fn();
  host.document.addEventListener("keydown", receive);
  act(() => { window.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true })); });
  expect(receive).toHaveBeenCalledOnce();
});

it("uses the same focus input method in the parent and native popup", async () => {
  await ready();
  expect(host.document.documentElement.dataset.inputModality).toBe("pointer");
  act(() => { document.dispatchEvent(new KeyboardEvent("keydown", { key: "Tab", bubbles: true })); });
  expect(host.document.documentElement.dataset.inputModality).toBe("keyboard");
  act(() => { host.document.dispatchEvent(new MouseEvent("pointerdown", { bubbles: true })); });
  expect(document.documentElement.dataset.inputModality).toBe("pointer");
  act(() => parentFocus());
  expect(host.document.documentElement.dataset.inputModality).toBe("pointer");
});

it("marks tooltip-only regions and forwards native cursor positions without requiring DOM input", async () => {
  const popup = await ready();
  popup.dataset.nativeOverlayTooltip = "";
  popup.dataset.nativeOverlayInteractive = "false";
  await vi.waitFor(() => {
    expect(update).toHaveBeenLastCalledWith({ regions: [{ x: 595, y: 75, width: 310, height: 210 }], interactive: false, resizing: false, tooltipOnly: true });
  });
  const move = vi.fn();
  window.addEventListener("aster:native-tooltip-pointer", move);
  tooltipPointer({ x: -10, y: 600 });
  expect(move).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({ detail: { x: -10, y: 600 } }));
  window.removeEventListener("aster:native-tooltip-pointer", move);
});

it("preserves outside gesture targets and dismisses when focus returns from the native page", async () => {
  await ready();
  const listener = vi.fn();
  host.document.addEventListener("click", listener);
  mount.dispatchEvent(new MouseEvent("click", { bubbles: true }));
  expect(listener).toHaveBeenCalledWith(expect.objectContaining({ target: mount }));
  const escape = vi.fn();
  host.document.addEventListener("keydown", escape);
  parentFocus();
  expect(escape).toHaveBeenCalledWith(expect.objectContaining({ key: "Escape" }));
  const parentKeys = vi.fn();
  window.addEventListener("keydown", parentKeys);
  host.document.dispatchEvent(new KeyboardEvent("keydown", { key: "z", ctrlKey: true, bubbles: true }));
  expect(parentKeys).not.toHaveBeenCalled();
  host.document.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true }));
  expect(parentKeys).toHaveBeenCalledOnce();
  window.removeEventListener("keydown", parentKeys);
});

it("toggles a tooltip-wrapped popover with each first click and lets an outside button execute once", async () => {
  const outside = vi.fn();
  act(() => root.render(
    <NativeOverlayProvider activation="always">
      <TooltipProvider>
        <Popover>
          <TooltipAnchor content="查看子代理"><PopoverTrigger>Agent 0</PopoverTrigger></TooltipAnchor>
          <PopoverContent>暂无子代理</PopoverContent>
        </Popover>
        <button onClick={outside}>其他操作</button>
      </TooltipProvider>
    </NativeOverlayProvider>,
  ));
  await flush();
  dispatchReady();
  const trigger = mount.querySelector("button")!;
  const click = (button: HTMLButtonElement): void => {
    act(() => {
      button.dispatchEvent(new MouseEvent("pointerdown", { bubbles: true }));
      button.focus();
      button.dispatchEvent(new MouseEvent("pointerup", { bubbles: true }));
      button.click();
    });
  };
  for (let cycle = 0; cycle < 5; cycle++) {
    act(() => { trigger.dispatchEvent(new MouseEvent("pointermove", { bubbles: true })); });
    click(trigger);
    await flush();
    expect(host.document.querySelector('[role="dialog"]')?.textContent).toBe("暂无子代理");
    click(trigger);
    await flush();
    expect(host.document.querySelector('[role="dialog"]')).toBeNull();
  }
  click(trigger);
  await flush();
  click(mount.querySelectorAll("button")[1]!);
  await flush();
  expect(outside).toHaveBeenCalledOnce();
  expect(host.document.querySelector('[role="dialog"]')).toBeNull();
  expect(host.document.querySelector('[role="tooltip"]')).toBeNull();
});

it("relays every native drag movement without placing a full-window input layer above the page", async () => {
  await ready();
  const surface = document.createElement("div");
  surface.dataset.managedBrowserSurface = "";
  vi.spyOn(surface, "getBoundingClientRect").mockReturnValue(new DOMRect(500, 100, 300, 400));
  document.body.append(surface);
  document.body.dataset.resizingPanel = "true";
  act(() => emitLivePanelResize({ id: "right-workspace", phase: "start", size: 300 }));
  expect(update).toHaveBeenLastCalledWith({ regions: [{ x: 588, y: 68, width: 324, height: 224 }], interactive: true, resizing: true });
  const move = vi.fn();
  window.addEventListener("pointermove", move);
  for (const x of [450, 400, 350]) resizePointer({ phase: "move", x, y: 200 });
  expect(move).not.toHaveBeenCalled();
  await act(async () => { await new Promise((resolve) => window.setTimeout(resolve, 20)); });
  expect(move).toHaveBeenCalledTimes(1);
  expect(move).toHaveBeenLastCalledWith(expect.objectContaining({ clientX: 350 }));
  window.removeEventListener("pointermove", move);
  const up = vi.fn();
  window.addEventListener("pointerup", up);
  resizePointer({ phase: "end", x: 350, y: 200 });
  expect(up).toHaveBeenCalledTimes(1);
  window.removeEventListener("pointerup", up);
  delete document.body.dataset.resizingPanel;
  act(() => emitLivePanelResize({ id: "right-workspace", phase: "end", size: 350 }));
  expect(update).toHaveBeenLastCalledWith({ regions: [{ x: 588, y: 68, width: 324, height: 224 }], interactive: true, resizing: false });
});

it("ignores readiness messages from any other window", async () => {
  act(() => root.render(<NativeOverlayProvider activation="always"><Popup /></NativeOverlayProvider>));
  await flush();
  act(() => {
    window.dispatchEvent(new MessageEvent("message", {
      data: "aster:native-overlay-ready",
      origin: location.origin,
      source: window,
    }));
  });
  expect(host.document.querySelector("[data-native-view-overlay]")).toBeNull();
  expect(update).not.toHaveBeenCalled();
});

it("keeps existing stylesheets mounted when a dropdown adds a scroll-lock style", async () => {
  const theme = document.createElement("style");
  theme.dataset.testTheme = "";
  theme.textContent = ".themed { color: red }";
  document.head.append(theme);
  try {
    await ready();
    const original = host.document.head.querySelector("[data-test-theme]");
    const lock = document.createElement("style");
    lock.dataset.testLock = "";
    lock.textContent = "body { overflow: hidden }";
    document.head.append(lock);
    await flush();
    expect(host.document.head.querySelector("[data-test-theme]")).toBe(original);
    expect(host.document.head.querySelector("[data-test-lock]")).not.toBeNull();
    lock.remove();
    await flush();
    expect(host.document.head.querySelector("[data-test-theme]")).toBe(original);
    expect(host.document.head.querySelector("[data-test-lock]")).toBeNull();
  } finally {
    theme.remove();
  }
});

it("updates changed theme CSS and preserves stylesheet cascade order", async () => {
  const first = document.createElement("style");
  first.dataset.testOrder = "first";
  first.textContent = ".value { color: red }";
  const second = document.createElement("style");
  second.dataset.testOrder = "second";
  second.textContent = ".value { color: blue }";
  document.head.append(first, second);
  try {
    await ready();
    const secondCopy = host.document.head.querySelector('[data-test-order="second"]');
    first.textContent = ".value { color: green }";
    await flush();
    expect(host.document.head.querySelector('[data-test-order="first"]')?.textContent).toContain("green");
    expect(host.document.head.querySelector('[data-test-order="second"]')).toBe(secondCopy);
    document.head.insertBefore(second, first);
    await flush();
    expect([...host.document.head.querySelectorAll<HTMLElement>("[data-test-order]")].map((style) => style.dataset.testOrder)).toEqual(["second", "first"]);
    expect(host.document.head.querySelector('[data-test-order="second"]')).toBe(secondCopy);
    act(() => root.unmount());
    expect(host.document.head.querySelector("[data-test-order]")).toBeNull();
    root = createRoot(mount);
  } finally {
    first.remove();
    second.remove();
  }
});

it("clones only the new scroll-lock sheet with sixty existing theme sheets", async () => {
  const sheets = Array.from({ length: 60 }, (_, index) => {
    const sheet = document.createElement("style");
    sheet.textContent = `.theme-${index} { color: red }`;
    return sheet;
  });
  document.head.append(...sheets);
  const lock = document.createElement("style");
  lock.textContent = "body { overflow: hidden }";
  try {
    await ready();
    const clone = vi.spyOn(Node.prototype, "cloneNode");
    document.head.append(lock);
    await flush();
    expect(clone).toHaveBeenCalledTimes(1);
    lock.remove();
    await flush();
    expect(clone).toHaveBeenCalledTimes(1);
  } finally {
    lock.remove();
    for (const sheet of sheets) sheet.remove();
  }
});

it("wraps Tab in both directions inside a native dialog", async () => {
  act(() => root.render(
    <NativeOverlayProvider activation="always">
      <Dialog open>
        <DialogContent showCloseButton={false}>
          <DialogTitle>Native dialog</DialogTitle>
          <button id="first-native-control" type="button">First</button>
          <button id="last-native-control" type="button">Last</button>
        </DialogContent>
      </Dialog>
    </NativeOverlayProvider>,
  ));
  await flush();
  dispatchReady();
  const first = host.document.getElementById("first-native-control")!;
  const last = host.document.getElementById("last-native-control")!;
  for (const button of [first, last]) {
    vi.spyOn(button, "getClientRects").mockReturnValue([new DOMRect(10, 10, 30, 10)] as unknown as DOMRectList);
  }
  act(() => { last.focus(); });
  const forward = new KeyboardEvent("keydown", { key: "Tab", bubbles: true, cancelable: true });
  act(() => { last.dispatchEvent(forward); });
  expect(forward.defaultPrevented).toBe(true);
  expect(host.document.activeElement).toBe(first);
  const backward = new KeyboardEvent("keydown", { key: "Tab", shiftKey: true, bubbles: true, cancelable: true });
  act(() => { first.dispatchEvent(backward); });
  expect(backward.defaultPrevented).toBe(true);
  expect(host.document.activeElement).toBe(last);
});

it("defaults to on-demand activation without calling window.open while still tracking input modality", async () => {
  let latestContainer: HTMLElement | undefined;
  act(() => root.render(
    <NativeOverlayProvider>
      <Popup />
      <ContainerProbe onContainer={(container) => { latestContainer = container; }} />
    </NativeOverlayProvider>,
  ));
  await flush();

  expect(openSpy).not.toHaveBeenCalled();
  expect(latestContainer).toBeUndefined();
  expect(document.documentElement.dataset.inputModality).toBe("pointer");
  act(() => { document.dispatchEvent(new KeyboardEvent("keydown", { key: "Tab", bubbles: true })); });
  expect(document.documentElement.dataset.inputModality).toBe("keyboard");
  act(() => { document.dispatchEvent(new MouseEvent("pointerdown", { bubbles: true })); });
  expect(document.documentElement.dataset.inputModality).toBe("pointer");
});

it("activates on-demand when a browser surface becomes visible, keeps open overlays mounted on hide, and reuses the warm window", async () => {
  const overlayRoot = host.document.getElementById("overlay-root")!;
  const initialStyle = document.createElement("style");
  initialStyle.dataset.testInitial = "";
  initialStyle.textContent = ".initial { color: red }";
  document.head.append(initialStyle);
  const dormantStyle = document.createElement("style");
  dormantStyle.dataset.testDormant = "";
  dormantStyle.textContent = ".dormant { color: blue }";

  let latestContainer: HTMLElement | undefined;
  const renderApp = (open: boolean): void => {
    act(() => root.render(
      <NativeOverlayProvider>
        <Popup open={open} />
        <ContainerProbe onContainer={(container) => { latestContainer = container; }} />
      </NativeOverlayProvider>,
    ));
  };

  try {
    renderApp(true);
    await flush();
    expect(openSpy).not.toHaveBeenCalled();
    expect(latestContainer).toBeUndefined();

    act(() => { setNativeBrowserSurfaceVisible("b1", true); });
    await flush();
    expect(openSpy).toHaveBeenCalledTimes(1);
    expect(latestContainer).toBeUndefined();

    dispatchReady();
    expect(latestContainer).toBe(overlayRoot);
    const popup = host.document.querySelector<HTMLElement>("[data-native-view-overlay]")!;
    expect(popup).not.toBeNull();
    vi.spyOn(popup, "getBoundingClientRect").mockReturnValue(new DOMRect(600, 80, 300, 200));
    await flush();
    expect(host.document.head.querySelector("[data-test-initial]")).not.toBeNull();

    // Hiding the browser surface while an overlay is open keeps container on #overlay-root.
    act(() => { setNativeBrowserSurfaceVisible("b1", false); });
    await flush();
    expect(latestContainer).toBe(overlayRoot);
    expect(host.document.querySelector("[data-native-view-overlay]")).toBe(popup);
    expect(closeSpy).not.toHaveBeenCalled();

    // Closing the last overlay allows returning to same-document portals and entering dormant mode.
    renderApp(false);
    await flush();
    expect(latestContainer).toBeUndefined();
    expect(closeSpy).not.toHaveBeenCalled();
    expect(host.document.head.querySelector("[data-test-initial]")).toBeNull();

    document.head.append(dormantStyle);
    await flush();
    expect(host.document.head.querySelector("[data-test-dormant]")).toBeNull();

    // Re-showing a browser surface reuses the warm window without calling window.open again.
    act(() => { setNativeBrowserSurfaceVisible("b1", true); });
    await flush();
    expect(openSpy).toHaveBeenCalledTimes(1);
    expect(latestContainer).toBe(overlayRoot);
    expect(host.document.head.querySelector("[data-test-dormant]")).not.toBeNull();

    act(() => root.unmount());
    expect(closeSpy).toHaveBeenCalledTimes(1);
    root = createRoot(mount);
  } finally {
    initialStyle.remove();
    dormantStyle.remove();
  }
});

it("mirrors data-has-wallpaper onto the native overlay child document root when toggled", async () => {
  try {
    await ready();
    expect(host.document.documentElement.hasAttribute("data-has-wallpaper")).toBe(false);

    document.documentElement.dataset.hasWallpaper = "true";
    await flush();
    expect(host.document.documentElement.dataset.hasWallpaper).toBe("true");

    delete document.documentElement.dataset.hasWallpaper;
    await flush();
    expect(host.document.documentElement.hasAttribute("data-has-wallpaper")).toBe(false);
  } finally {
    delete document.documentElement.dataset.hasWallpaper;
  }
});
