// @vitest-environment jsdom
import { OverlayPortalProvider, TooltipProvider, type OverlayHostConfig } from "@agent/ui";
import { act } from "react";
import { createRoot } from "react-dom/client";
import { afterEach, expect, it, vi } from "vitest";
import {
  WORKBENCH_MODAL_BACKDROP_CLASS,
  useWorkbenchModalBackdrop,
} from "@/shared/ui/use-workbench-modal-backdrop.js";
import { useWorkbenchUiStore } from "../../stores/workbench-ui-store.js";
import { clearSavedImageAnnotations } from "./image-preview-viewer.js";
import { MediaPreviewDialog, MediaPreviewDialogHost, requestMediaPreview } from "./image-viewer.js";

function hostConfig(container?: HTMLElement): OverlayHostConfig {
  return {
    container,
    pointerEventName: undefined,
    useModalBackdrop: useWorkbenchModalBackdrop,
    modalBackdropClassName: WORKBENCH_MODAL_BACKDROP_CLASS,
  };
}

afterEach(() => {
  clearSavedImageAnnotations();
  useWorkbenchUiStore.setState({ composerAttachmentRequest: null, isRightSidebarMaximized: false });
  vi.restoreAllMocks();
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
  const toolbar = document.querySelector('[data-annotation-toolbar="true"]');
  expect(toolbar?.className).toContain("pointer-events-auto");
  act(() => (document.querySelector('[aria-label="图形标注"]') as HTMLButtonElement).click());
  expect(changed).not.toHaveBeenCalled();
  const popover = document.querySelector('[data-annotation-style-popover="true"]');
  expect(popover?.getAttribute("data-annotation-tool")).toBe("shape");
  expect(popover?.className).toContain("pointer-events-auto");
  expect(popover?.className).toContain("w-max");
  act(() => (document.querySelector('[aria-label="选择图形"]') as HTMLButtonElement).click());
  const shapeMenu = document.querySelector('[data-style-subpopover="shape-kind"]');
  expect(shapeMenu?.textContent).toContain("矩形");
  expect(shapeMenu?.textContent).toContain("圆形");
  expect(shapeMenu?.textContent).toContain("三角形");
  expect(shapeMenu?.textContent).not.toContain("直线");
  act(() => (document.querySelector('[aria-label="选择标注颜色"]') as HTMLButtonElement).click());
  act(() => (document.querySelector('[aria-label="颜色 钴蓝"]') as HTMLButtonElement).click());
  expect(changed).not.toHaveBeenCalled();
  // Pointer drag starting inside the image/stage and releasing outside must not close the dialog.
  const img = document.querySelector("img")!;
  const content = document.querySelector('[data-slot="dialog-content"]') as HTMLDivElement;
  act(() => {
    img.dispatchEvent(new MouseEvent("pointerdown", { bubbles: true, button: 0 }));
    content.click();
  });
  expect(changed).not.toHaveBeenCalled();
  // Plain click on blank backdrop outside image/annotation UI still closes the dialog.
  act(() => content.click());
  expect(changed).toHaveBeenCalledWith(false);
  act(() => root.unmount());
});

it("keeps checkmark gray when clean, turns green when dirty, saves without closing, and sends via blue button", async () => {
  Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });
  vi.stubGlobal("ResizeObserver", class { observe() {} unobserve() {} disconnect() {} });
  useWorkbenchUiStore.setState({ composerAttachmentRequest: null });
  const node = document.createElement("div");
  document.body.append(node);
  const root = createRoot(node);
  const changed = vi.fn();
  act(() => root.render(
    <OverlayPortalProvider value={hostConfig()}>
      <TooltipProvider>
        <MediaPreviewDialog open onOpenChange={changed} src="data:image/png;base64,AQID" imageKey="save-check" title="Preview" />
      </TooltipProvider>
    </OverlayPortalProvider>,
  ));

  const saveBtn = () => document.querySelector<HTMLButtonElement>('button[data-annotation-save="true"]')!;
  const sendBtn = () => document.querySelector<HTMLButtonElement>('button[data-annotation-send="true"]')!;
  expect(saveBtn()).not.toBeNull();
  expect(saveBtn().disabled).toBe(true);
  expect(saveBtn().dataset.annotationDirty).toBe("false");
  expect(saveBtn().className).not.toContain("bg-emerald-500");
  expect(sendBtn()).not.toBeNull();
  expect(sendBtn().disabled).toBe(false);
  expect(sendBtn().className).toContain("bg-blue-500");

  act(() => (document.querySelector('[aria-label="图形标注"]') as HTMLButtonElement).click());
  const image = document.querySelector("img") as HTMLImageElement;
  Object.defineProperties(image, {
    naturalHeight: { configurable: true, value: 400 },
    naturalWidth: { configurable: true, value: 600 },
  });
  act(() => { image.dispatchEvent(new Event("load", { bubbles: true })); });
  const canvas = document.querySelector<HTMLCanvasElement>('canvas[aria-label="图片标注画布"]')!;
  canvas.getBoundingClientRect = vi.fn(() => ({
    left: 0, top: 0, right: 600, bottom: 400, width: 600, height: 400, x: 0, y: 0, toJSON: () => ({}),
  }));
  const pointer = (type: string, clientX: number, clientY: number) => {
    const ev = new MouseEvent(type, { bubbles: true, cancelable: true, button: 0, clientX, clientY });
    Object.defineProperty(ev, "pointerId", { value: 4 });
    return ev;
  };
  act(() => {
    canvas.dispatchEvent(pointer("pointerdown", 20, 20));
    canvas.dispatchEvent(pointer("pointermove", 140, 120));
    canvas.dispatchEvent(pointer("pointerup", 140, 120));
  });

  expect(saveBtn().disabled).toBe(false);
  expect(saveBtn().dataset.annotationDirty).toBe("true");
  expect(saveBtn().className).toContain("bg-emerald-500");

  // Clicking checkmark saves annotations in place without closing or sending to composer.
  act(() => { saveBtn().click(); });
  expect(changed).not.toHaveBeenCalled();
  expect(useWorkbenchUiStore.getState().composerAttachmentRequest).toBeNull();
  expect(saveBtn().disabled).toBe(true);
  expect(saveBtn().dataset.annotationDirty).toBe("false");
  expect(saveBtn().className).not.toContain("bg-emerald-500");

  // After saving with no further edits, clicking blank space closes directly without a prompt.
  const content = document.querySelector('[data-slot="dialog-content"]') as HTMLDivElement;
  act(() => content.click());
  expect(changed).toHaveBeenCalledWith(false);
  act(() => root.unmount());

  // Reopening the same imageKey restores the saved annotations and exports them when clicking blue Send.
  const reopenChanged = vi.fn();
  const root2 = createRoot(node);
  act(() => root2.render(
    <OverlayPortalProvider value={hostConfig()}>
      <TooltipProvider>
        <MediaPreviewDialog open onOpenChange={reopenChanged} src="data:image/png;base64,AQID" imageKey="save-check" title="Preview" />
      </TooltipProvider>
    </OverlayPortalProvider>,
  ));
  expect(saveBtn().disabled).toBe(true);
  expect(saveBtn().dataset.annotationDirty).toBe("false");

  const reopenedImage = document.querySelector("img") as HTMLImageElement;
  Object.defineProperties(reopenedImage, {
    naturalHeight: { configurable: true, value: 400 },
    naturalWidth: { configurable: true, value: 600 },
  });
  act(() => { reopenedImage.dispatchEvent(new Event("load", { bubbles: true })); });
  const ctxStub = new Proxy({}, { get: () => () => {} }) as unknown as CanvasRenderingContext2D;
  vi.spyOn(HTMLCanvasElement.prototype, "getContext").mockReturnValue(ctxStub);
  vi.spyOn(HTMLCanvasElement.prototype, "toBlob").mockImplementation((cb) => {
    cb(new Blob([new Uint8Array([137, 80, 78, 71])], { type: "image/png" }));
  });

  await act(async () => {
    sendBtn().click();
    for (let i = 0; i < 30 && useWorkbenchUiStore.getState().composerAttachmentRequest === null; i += 1) {
      await new Promise((resolve) => window.setTimeout(resolve, 15));
    }
  });
  expect(useWorkbenchUiStore.getState().composerAttachmentRequest).toMatchObject({
    mimeType: "image/png",
    name: "Preview-annotated.png",
  });
  expect(reopenChanged).toHaveBeenCalledWith(false);
  act(() => root2.unmount());
});

it("prompts to confirm when closing unsaved annotations and handles continue, discard, save-and-close, and blue Send", async () => {
  Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });
  vi.stubGlobal("ResizeObserver", class { observe() {} unobserve() {} disconnect() {} });
  useWorkbenchUiStore.setState({ composerAttachmentRequest: null });
  const node = document.createElement("div");
  document.body.append(node);
  const root = createRoot(node);
  act(() => root.render(
    <OverlayPortalProvider value={hostConfig()}>
      <TooltipProvider>
        <MediaPreviewDialogHost />
      </TooltipProvider>
    </OverlayPortalProvider>,
  ));

  const openAndDraw = () => {
    act(() => {
      requestMediaPreview({
        imageKey: `host-img-${Math.random().toString(36).slice(2)}`,
        src: "data:image/png;base64,AQID",
        title: "host-shot.png",
      });
    });
    act(() => (document.querySelector('[aria-label="图形标注"]') as HTMLButtonElement).click());
    const image = document.querySelector("img") as HTMLImageElement;
    Object.defineProperties(image, {
      naturalHeight: { configurable: true, value: 400 },
      naturalWidth: { configurable: true, value: 600 },
    });
    act(() => { image.dispatchEvent(new Event("load", { bubbles: true })); });
    const canvas = document.querySelector<HTMLCanvasElement>('canvas[aria-label="图片标注画布"]')!;
    canvas.getBoundingClientRect = vi.fn(() => ({
      left: 0, top: 0, right: 600, bottom: 400, width: 600, height: 400, x: 0, y: 0, toJSON: () => ({}),
    }));
    const pointer = (type: string, clientX: number, clientY: number) => {
      const ev = new MouseEvent(type, { bubbles: true, cancelable: true, button: 0, clientX, clientY });
      Object.defineProperty(ev, "pointerId", { value: 9 });
      return ev;
    };
    act(() => {
      canvas.dispatchEvent(pointer("pointerdown", 24, 24));
      canvas.dispatchEvent(pointer("pointermove", 160, 120));
      canvas.dispatchEvent(pointer("pointerup", 160, 120));
    });
  };

  const ctxStub = new Proxy({}, { get: () => () => {} }) as unknown as CanvasRenderingContext2D;
  vi.spyOn(HTMLCanvasElement.prototype, "getContext").mockReturnValue(ctxStub);
  vi.spyOn(HTMLCanvasElement.prototype, "toBlob").mockImplementation((cb) => {
    cb(new Blob([new Uint8Array([137, 80, 78, 71])], { type: "image/png" }));
  });

  openAndDraw();
  expect(document.querySelector('[data-slot="dialog-content"]')).not.toBeNull();

  const clickBlankBackdrop = () => {
    const content = document.querySelector('[data-slot="dialog-content"]') as HTMLDivElement;
    content.dispatchEvent(new MouseEvent("pointerdown", { bubbles: true, button: 0 }));
    content.click();
  };

  // Clicking blank space with unsaved annotations opens confirmation dialog without closing preview.
  act(() => { clickBlankBackdrop(); });
  expect(document.body.textContent).toContain("是否保存当前标注？");
  expect(document.querySelector('canvas[aria-label="图片标注画布"]')).not.toBeNull();

  // Clicking "继续编辑" dismisses only the confirmation dialog.
  const continueBtn = [...document.querySelectorAll("button")].find((b) => b.textContent?.trim() === "继续编辑")!;
  act(() => { continueBtn.click(); });
  expect(document.body.textContent).not.toContain("是否保存当前标注？");
  expect(document.querySelector('canvas[aria-label="图片标注画布"]')).not.toBeNull();

  // Clicking the close (×) button also prompts -> clicking "保存并关闭" saves edits & closes without sending to composer.
  const closeBtn = document.querySelector<HTMLButtonElement>('[data-slot="dialog-close"]')!;
  act(() => {
    closeBtn.dispatchEvent(new MouseEvent("pointerdown", { bubbles: true, button: 0 }));
    closeBtn.click();
  });
  expect(document.body.textContent).toContain("是否保存当前标注？");
  const saveAndCloseBtn = [...document.querySelectorAll("button")].find((b) => b.textContent?.trim() === "保存并关闭")!;
  act(() => { saveAndCloseBtn.click(); });
  expect(document.querySelector('[data-slot="dialog-content"]')).toBeNull();
  expect(useWorkbenchUiStore.getState().composerAttachmentRequest).toBeNull();

  // Clicking "不保存关闭" closes and discards unsaved edits.
  openAndDraw();
  act(() => { clickBlankBackdrop(); });
  const discardBtn = [...document.querySelectorAll("button")].find((b) => b.textContent?.trim() === "不保存关闭")!;
  act(() => { discardBtn.click(); });
  expect(document.querySelector('[data-slot="dialog-content"]')).toBeNull();

  // Clicking the blue Send button without any annotations sends clean image & closes preview.
  act(() => {
    requestMediaPreview({
      imageKey: "clean-shot-key",
      src: "data:image/png;base64,AQID",
      title: "clean-shot.png",
    });
  });
  const cleanImage = document.querySelector("img") as HTMLImageElement;
  Object.defineProperties(cleanImage, {
    naturalHeight: { configurable: true, value: 400 },
    naturalWidth: { configurable: true, value: 600 },
  });
  act(() => { cleanImage.dispatchEvent(new Event("load", { bubbles: true })); });
  const sendBtn = document.querySelector<HTMLButtonElement>('button[data-annotation-send="true"]')!;
  await act(async () => {
    sendBtn.click();
    for (let i = 0; i < 30 && useWorkbenchUiStore.getState().composerAttachmentRequest === null; i += 1) {
      await new Promise((resolve) => window.setTimeout(resolve, 15));
    }
    await Promise.resolve();
  });
  expect(useWorkbenchUiStore.getState().composerAttachmentRequest).toMatchObject({
    mimeType: "image/png",
    name: "clean-shot.png",
  });
  expect(document.querySelector('[data-slot="dialog-content"]')).toBeNull();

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

it("navigates the whole supplied conversation gallery lazily, retains image on failure, reveals arrows only on edge hover, and switches without remounting", async () => {
  Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });
  vi.stubGlobal("ResizeObserver", class { observe() {} unobserve() {} disconnect() {} });
  const node = document.createElement("div");
  document.body.append(node);
  const root = createRoot(node);
  const changed = vi.fn();
  const first = vi.fn().mockResolvedValue("data:image/png;base64,FIRST");
  const second = vi.fn().mockResolvedValue("data:image/png;base64,SECOND");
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
              { key: "second", label: "second.png", load: second },
              { key: "third", label: "third.png", load: third },
            ]}
          />
        </TooltipProvider>
      </OverlayPortalProvider>,
    );
    await Promise.resolve();
  });
  expect(first).not.toHaveBeenCalled();
  expect(second).not.toHaveBeenCalled();
  expect(third).not.toHaveBeenCalled();
  expect(document.body.textContent).toContain("2 / 3");
  expect(document.body.textContent).not.toContain("正在读取图片");
  expect(document.body.textContent).not.toContain("正在查找对话图片");

  const viewerSection = document.querySelector<HTMLElement>('section[aria-label$="图片查看器"]')!;
  const navZone = document.querySelector<HTMLDivElement>('[data-image-navigation-zone="true"]')!;
  navZone.getBoundingClientRect = vi.fn(() => ({
    bottom: 600, height: 600, left: 0, right: 1000, top: 0, width: 1000, x: 0, y: 0, toJSON: () => ({}),
  }));
  const prevBtn = () => document.querySelector<HTMLButtonElement>('[data-image-navigation="previous"]')!;
  const nextBtn = () => document.querySelector<HTMLButtonElement>('[data-image-navigation="next"]')!;

  // Navigation buttons stay hidden by default in fullscreen overlay until hovering near edges.
  expect(prevBtn().className).toContain("opacity-0");
  expect(prevBtn().className).toContain("pointer-events-none");
  expect(nextBtn().className).toContain("opacity-0");
  expect(nextBtn().className).toContain("pointer-events-none");

  act(() => { navZone.dispatchEvent(new MouseEvent("pointermove", { bubbles: true, clientX: 500 })); });
  expect(prevBtn().className).toContain("opacity-0");
  expect(nextBtn().className).toContain("opacity-0");

  act(() => { navZone.dispatchEvent(new MouseEvent("pointermove", { bubbles: true, clientX: 950 })); });
  expect(prevBtn().className).toContain("opacity-0");
  expect(nextBtn().className).toContain("opacity-100");
  expect(nextBtn().className).toContain("pointer-events-auto");

  await act(async () => { nextBtn().click(); await Promise.resolve(); });
  expect(document.querySelector("img")?.src).toContain("SECOND");
  expect(document.querySelector('[role="alert"]')?.textContent).toContain("无法读取");

  await act(async () => { nextBtn().click(); await Promise.resolve(); });
  expect(document.querySelector("img")?.src).toContain("THIRD");
  expect(document.body.textContent).toContain("3 / 3");
  expect(document.body.textContent).not.toContain("正在读取图片");
  expect(document.querySelector<HTMLElement>('section[aria-label$="图片查看器"]')).toBe(viewerSection);
  expect(nextBtn().disabled).toBe(true);
  expect(nextBtn().className).toContain("opacity-0");

  act(() => { navZone.dispatchEvent(new MouseEvent("pointermove", { bubbles: true, clientX: 50 })); });
  expect(prevBtn().className).toContain("opacity-100");

  await act(async () => { prevBtn().click(); await Promise.resolve(); });
  expect(document.body.textContent).toContain("2 / 3");
  expect(second).not.toHaveBeenCalled();
  expect(document.querySelector<HTMLElement>('section[aria-label$="图片查看器"]')).toBe(viewerSection);

  await act(async () => { prevBtn().click(); await Promise.resolve(); });
  expect(document.body.textContent).toContain("D:/pictures/first.png");
  expect(document.querySelector<HTMLElement>('section[aria-label$="图片查看器"]')).toBe(viewerSection);
  expect(prevBtn().disabled).toBe(true);
  expect(prevBtn().className).toContain("opacity-0");
  expect(changed).not.toHaveBeenCalled();
  act(() => root.unmount());
});
