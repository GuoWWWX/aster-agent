// @vitest-environment jsdom
import { OverlayPortalProvider, type OverlayHostConfig } from "@agent/ui";
import { act, type ReactNode } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import {
  WORKBENCH_MODAL_BACKDROP_CLASS,
  useWorkbenchModalBackdrop,
} from "./use-workbench-modal-backdrop.js";

let root: Root;
let workbench: HTMLElement;
let rail: HTMLElement;
let top = 36;
let left = 44;

function Backdrop() {
  return <div data-backdrop="" style={useWorkbenchModalBackdrop()} />;
}

function renderWithPortal(container: HTMLElement | undefined, children: ReactNode): void {
  const host: OverlayHostConfig = {
    container,
    pointerEventName: undefined,
    useModalBackdrop: useWorkbenchModalBackdrop,
    modalBackdropClassName: WORKBENCH_MODAL_BACKDROP_CLASS,
  };
  act(() => root.render(<OverlayPortalProvider value={host}>{children}</OverlayPortalProvider>));
}

beforeEach(() => {
  Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });
  vi.stubGlobal("ResizeObserver", class { observe() {} disconnect() {} });
  document.body.innerHTML = '<header class="app-titlebar"></header><div class="workbench-grid"><aside data-slot="activity-bar"></aside><aside class="workbench-sidebar"></aside><main class="workbench-main"></main></div><div id="mount"></div>';
  workbench = document.querySelector<HTMLElement>(".workbench-grid")!;
  rail = workbench.querySelector<HTMLElement>("[data-slot=activity-bar]")!;
  top = 36;
  left = 44;
  vi.spyOn(workbench, "getBoundingClientRect").mockImplementation(() => new DOMRect(0, top, window.innerWidth - 8, window.innerHeight - top - 10));
  vi.spyOn(rail, "getBoundingClientRect").mockImplementation(() => new DOMRect(0, top, left, window.innerHeight - top));
  root = createRoot(document.getElementById("mount")!);
});

afterEach(() => {
  act(() => root.unmount());
  document.body.replaceChildren();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

it("clips the modal backdrop to the workbench outside both chrome bars, follows resize, and skips host filter on same-document fast path", () => {
  renderWithPortal(undefined, <Backdrop />);
  const backdrop = document.querySelector<HTMLElement>("[data-backdrop]")!;
  expect([backdrop.style.top, backdrop.style.left, backdrop.style.right, backdrop.style.bottom]).toEqual(["36px", "44px", "8px", "10px"]);
  top = 48;
  left = 60;
  act(() => { window.dispatchEvent(new Event("resize")); });
  expect([backdrop.style.top, backdrop.style.left]).toEqual(["48px", "60px"]);
  expect(workbench.querySelector<HTMLElement>("main")?.style.filter).toBe("");
  expect(workbench.querySelector<HTMLElement>(".workbench-sidebar")?.style.filter).toBe("");
});

it("blurs only host work surfaces for native dialogs and restores them after the last modal closes", () => {
  const frame = document.createElement("iframe");
  document.body.append(frame);
  const portalContainer = frame.contentDocument!.body;
  const main = workbench.querySelector<HTMLElement>("main")!;
  const sidebar = workbench.querySelector<HTMLElement>(".workbench-sidebar")!;
  main.style.filter = "contrast(1.1)";
  renderWithPortal(portalContainer, <><Backdrop key="one" /><Backdrop key="two" /></>);
  expect(main.style.filter).toBe("contrast(1.1) blur(3px)");
  expect(sidebar.style.filter).toBe("blur(3px)");
  expect(rail.style.filter).toBe("");
  expect(document.querySelector<HTMLElement>(".app-titlebar")?.style.filter).toBe("");
  renderWithPortal(portalContainer, <><Backdrop key="two" /></>);
  expect(main.style.filter).toBe("contrast(1.1) blur(3px)");
  renderWithPortal(portalContainer, null);
  expect(main.style.filter).toBe("contrast(1.1)");
  expect(sidebar.style.filter).toBe("");
});
