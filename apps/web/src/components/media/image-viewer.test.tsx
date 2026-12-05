// @vitest-environment jsdom
import { OverlayPortalProvider, TooltipProvider, type OverlayHostConfig } from "@agent/ui";
import { act } from "react";
import { createRoot } from "react-dom/client";
import { afterEach, expect, it, vi } from "vitest";
import {
  WORKBENCH_MODAL_BACKDROP_CLASS,
  useWorkbenchModalBackdrop,
} from "@/shared/ui/use-workbench-modal-backdrop.js";
import { MediaPreviewDialog } from "./image-viewer.js";

function hostConfig(container?: HTMLElement): OverlayHostConfig {
  return {
    container,
    pointerEventName: undefined,
    useModalBackdrop: useWorkbenchModalBackdrop,
    modalBackdropClassName: WORKBENCH_MODAL_BACKDROP_CLASS,
  };
}

afterEach(() => {
  vi.unstubAllGlobals();
  document.body.replaceChildren();
});

it("uses a lightly blurred overlay without host filter in same-document mode, keeps image controls active, and closes on uncovered space", () => {
  Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });
  vi.stubGlobal("ResizeObserver", class { observe() {} unobserve() {} disconnect() {} });
  const workbench = document.createElement("div");
  workbench.className = "workbench-grid";
  workbench.innerHTML = '<aside data-slot="activity-bar"></aside><aside class="workbench-sidebar"></aside><main class="workbench-main"></main>';
  document.body.append(workbench);
  const node = document.createElement("div");
  document.body.append(node);
  const root = createRoot(node);
  const changed = vi.fn();
  act(() => root.render(
    <OverlayPortalProvider value={hostConfig()}>
      <TooltipProvider>
        <MediaPreviewDialog open onOpenChange={changed} src="data:image/png;base64,AQID" title="Preview" />
      </TooltipProvider>
    </OverlayPortalProvider>,
  ));
  expect(document.querySelector('[data-slot="dialog-overlay"]')?.className).toContain("backdrop-blur-[3px]");
  expect(workbench.querySelector<HTMLElement>(".workbench-main")?.style.filter).toBe("");
  expect(workbench.querySelector<HTMLElement>(".workbench-sidebar")?.style.filter).toBe("");
  act(() => document.querySelector("img")!.click());
  expect(changed).not.toHaveBeenCalled();
  act(() => (document.querySelector('[aria-label="放大图片"]') as HTMLButtonElement).click());
  expect(changed).not.toHaveBeenCalled();
  act(() => (document.querySelector('[data-slot="dialog-content"]') as HTMLDivElement).click());
  expect(changed).toHaveBeenCalledWith(false);
  act(() => root.unmount());
});

it("closes on blank space in a separate overlay document and blurs only host work surfaces", () => {
  Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });
  vi.stubGlobal("ResizeObserver", class { observe() {} unobserve() {} disconnect() {} });
  const frame = document.createElement("iframe");
  document.body.append(frame);
  const workbench = document.createElement("div");
  workbench.className = "workbench-grid";
  workbench.innerHTML = '<aside data-slot="activity-bar"></aside><aside class="workbench-sidebar"></aside><main class="workbench-main"></main>';
  document.body.append(workbench);
  const container = frame.contentDocument!.body;
  const node = document.createElement("div");
  document.body.append(node);
  const root = createRoot(node);
  const changed = vi.fn();
  act(() => root.render(
    <OverlayPortalProvider value={hostConfig(container)}>
      <TooltipProvider>
        <MediaPreviewDialog open onOpenChange={changed} src="data:image/png;base64,AQID" title="Overlay" />
      </TooltipProvider>
    </OverlayPortalProvider>,
  ));
  const content = container.querySelector<HTMLDivElement>('[data-slot="dialog-content"]')!;
  expect(content instanceof HTMLElement).toBe(false);
  expect(workbench.querySelector<HTMLElement>("main")?.style.filter).toBe("blur(3px)");
  expect(workbench.querySelector<HTMLElement>(".workbench-sidebar")?.style.filter).toBe("blur(3px)");
  expect(workbench.querySelector<HTMLElement>("aside")?.style.filter).toBe("");
  act(() => container.querySelector<HTMLImageElement>("img")!.click());
  expect(changed).not.toHaveBeenCalled();
  act(() => content.click());
  expect(changed).toHaveBeenCalledWith(false);
  act(() => root.unmount());
  expect(workbench.querySelector<HTMLElement>("main")?.style.filter).toBe("");
  expect(workbench.querySelector<HTMLElement>(".workbench-sidebar")?.style.filter).toBe("");
});

it("navigates the whole supplied conversation gallery lazily and retains the current image on failure", async () => {
  Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });
  vi.stubGlobal("ResizeObserver", class { observe() {} unobserve() {} disconnect() {} });
  const node = document.createElement("div");
  document.body.append(node);
  const root = createRoot(node);
  const changed = vi.fn();
  const first = vi.fn().mockResolvedValue("data:image/png;base64,FIRST");
  const third = vi.fn().mockRejectedValueOnce(new Error("missing")).mockResolvedValue("data:image/png;base64,THIRD");
  await act(async () => {
    root.render(
      <OverlayPortalProvider value={hostConfig()}>
        <TooltipProvider>
          <MediaPreviewDialog
            open
            onOpenChange={changed}
            src="data:image/png;base64,SECOND"
            imageKey="second"
            title="second.png"
            images={[
              { key: "first", label: "D:/pictures/first.png", load: first },
              { key: "second", label: "second.png", load: () => Promise.resolve("data:image/png;base64,SECOND") },
              { key: "third", label: "third.png", load: third },
            ]}
          />
        </TooltipProvider>
      </OverlayPortalProvider>,
    );
    await Promise.resolve();
  });
  expect(first).not.toHaveBeenCalled();
  expect(third).not.toHaveBeenCalled();
  expect(document.body.textContent).toContain("2 / 3");
  await act(async () => { document.querySelector<HTMLButtonElement>('[aria-label="下一张图片"]')!.click(); await Promise.resolve(); });
  expect(document.querySelector("img")?.src).toContain("SECOND");
  expect(document.querySelector('[role="alert"]')?.textContent).toContain("无法读取");
  await act(async () => { document.querySelector<HTMLButtonElement>('[aria-label="下一张图片"]')!.click(); await Promise.resolve(); });
  expect(document.querySelector("img")?.src).toContain("THIRD");
  expect(document.body.textContent).toContain("3 / 3");
  expect(document.querySelector<HTMLButtonElement>('[aria-label="下一张图片"]')?.disabled).toBe(true);
  await act(async () => { document.querySelector<HTMLButtonElement>('[aria-label="上一张图片"]')!.click(); await Promise.resolve(); });
  expect(document.body.textContent).toContain("2 / 3");
  await act(async () => { document.querySelector<HTMLButtonElement>('[aria-label="上一张图片"]')!.click(); await Promise.resolve(); });
  expect(document.body.textContent).toContain("D:/pictures/first.png");
  expect(changed).not.toHaveBeenCalled();
  act(() => root.unmount());
});
