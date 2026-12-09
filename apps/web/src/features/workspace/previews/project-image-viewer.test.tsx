// @vitest-environment jsdom

import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { TooltipProvider } from "@agent/ui";
import { clearSavedImageAnnotations } from "../../../components/media/image-preview-viewer.js";
import { useWorkbenchUiStore } from "../../../stores/workbench-ui-store.js";
import { FilePreview } from "../sidebar/sidebar-project-file-preview.js";
import type { FilePreviewState, ProjectFileTab } from "../sidebar/sidebar-workspace-types.js";
import { ProjectImageViewer } from "./project-image-viewer.js";

describe("ProjectImageViewer", () => {
  let container: HTMLDivElement;
  let root: Root;

  beforeEach(() => {
    Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });
    vi.stubGlobal("ResizeObserver", class { observe() {} unobserve() {} disconnect() {} });
    container = document.createElement("div");
    document.body.append(container);
    root = createRoot(container);
  });

  afterEach(() => {
    clearSavedImageAnnotations();
    act(() => root.unmount());
    container.remove();
    useWorkbenchUiStore.setState({ composerAttachmentRequest: null, isRightSidebarMaximized: false });
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
  });

  it("renders the image and exposes sibling navigation", () => {
    const onNext = vi.fn();
    const onPrevious = vi.fn();

    act(() => {
      root.render(
        <TooltipProvider>
          <ProjectImageViewer
            currentIndex={1}
            dataUrl="data:image/png;base64,AQID"
            fileName="second.png"
            hasNext
            hasPrevious
            total={3}
            onNext={onNext}
            onPrevious={onPrevious}
          />
        </TooltipProvider>,
      );
    });

    expect(container.querySelector("img")?.getAttribute("src")).toBe(
      "data:image/png;base64,AQID",
    );
    expect(container.querySelector("img")?.getAttribute("alt")).toBe("second.png");
    expect(container.textContent).toContain("2 / 3");

    const previousOverlay = container.querySelector(
      'button[data-image-navigation="previous"]',
    ) as HTMLButtonElement;
    const nextOverlay = container.querySelector(
      'button[data-image-navigation="next"]',
    ) as HTMLButtonElement;
    expect(previousOverlay).not.toBeNull();
    expect(nextOverlay).not.toBeNull();
    expect(previousOverlay.className).toContain("rounded-full");
    expect(previousOverlay.className).toContain("opacity-0");
    expect(previousOverlay.querySelector("svg")?.getAttribute("width")).toBe("20");

    const navigationZone = container.querySelector('[data-image-navigation-zone="true"]') as HTMLDivElement;
    navigationZone.getBoundingClientRect = vi.fn(() => ({
      bottom: 400,
      height: 400,
      left: 0,
      right: 600,
      top: 0,
      width: 600,
      x: 0,
      y: 0,
      toJSON: () => ({}),
    }));
    act(() => {
      navigationZone.dispatchEvent(new MouseEvent("pointermove", { bubbles: true, clientX: 20 }));
    });
    expect(previousOverlay.className).toContain("opacity-100");
    expect(nextOverlay.className).toContain("opacity-0");

    act(() => {
      previousOverlay.click();
      navigationZone.dispatchEvent(new MouseEvent("pointermove", { bubbles: true, clientX: 580 }));
    });
    expect(previousOverlay.className).toContain("opacity-0");
    expect(nextOverlay.className).toContain("opacity-100");
    act(() => {
      nextOverlay.click();
    });

    expect(onPrevious).toHaveBeenCalledOnce();
    expect(onNext).toHaveBeenCalledOnce();
  });

  it("hides side navigation where there is no sibling image", () => {
    act(() => {
      root.render(
        <TooltipProvider>
          <ProjectImageViewer
            currentIndex={0}
            dataUrl="data:image/png;base64,AQID"
            fileName="only.png"
            hasNext={false}
            hasPrevious={false}
            total={1}
            onNext={vi.fn()}
            onPrevious={vi.fn()}
          />
        </TooltipProvider>,
      );
    });

    expect(container.querySelector('[data-image-navigation="previous"]')).toBeNull();
    expect(container.querySelector('[data-image-navigation="next"]')).toBeNull();
  });

  it("zooms from fit mode and can return to actual size or fit", () => {
    act(() => {
      root.render(
        <TooltipProvider>
          <ProjectImageViewer
            currentIndex={0}
            dataUrl="data:image/webp;base64,AQID"
            fileName="asset.webp"
            hasNext={false}
            hasPrevious={false}
            total={1}
            onNext={vi.fn()}
            onPrevious={vi.fn()}
          />
        </TooltipProvider>,
      );
    });

    const image = container.querySelector("img") as HTMLImageElement;
    Object.defineProperties(image, {
      naturalHeight: { configurable: true, value: 600 },
      naturalWidth: { configurable: true, value: 800 },
    });
    image.getBoundingClientRect = vi.fn(() => ({
      bottom: 350,
      height: 300,
      left: 50,
      right: 450,
      top: 50,
      width: 400,
      x: 50,
      y: 50,
      toJSON: () => ({}),
    }));
    act(() => {
      image.dispatchEvent(new Event("load", { bubbles: true }));
    });

    expect(container.textContent).toContain("适应");
    act(() => {
      (container.querySelector('button[aria-label="放大图片"]') as HTMLButtonElement).click();
    });
    expect(container.textContent).toContain("60%");

    act(() => {
      (container.querySelector('button[aria-label="显示图片实际大小"]') as HTMLButtonElement).click();
    });
    expect(container.textContent).toContain("100%");

    act(() => {
      (container.querySelector('button[aria-label="使图片适应窗口"]') as HTMLButtonElement).click();
    });
    expect(container.textContent).toContain("适应");
  });

  it("only zooms around the pointer when Ctrl is held", () => {
    const animationFrames: FrameRequestCallback[] = [];
    vi.stubGlobal("requestAnimationFrame", (callback: FrameRequestCallback) => {
      animationFrames.push(callback);
      return animationFrames.length;
    });

    act(() => {
      root.render(
        <TooltipProvider>
          <ProjectImageViewer
            currentIndex={0}
            dataUrl="data:image/png;base64,AQID"
            fileName="large.png"
            hasNext={false}
            hasPrevious={false}
            total={1}
            onNext={vi.fn()}
            onPrevious={vi.fn()}
          />
        </TooltipProvider>,
      );
    });

    const image = container.querySelector("img") as HTMLImageElement;
    const viewport = container.querySelector('[role="group"]') as HTMLDivElement;
    Object.defineProperties(image, {
      naturalHeight: { configurable: true, value: 600 },
      naturalWidth: { configurable: true, value: 800 },
    });
    image.getBoundingClientRect = vi.fn(() => {
      const width = Number.parseFloat(image.style.width) || 400;
      const height = Number.parseFloat(image.style.height) || 300;
      return {
        bottom: 50 + height,
        height,
        left: 50,
        right: 50 + width,
        top: 50,
        width,
        x: 50,
        y: 50,
        toJSON: () => ({}),
      };
    });
    viewport.getBoundingClientRect = vi.fn(() => ({
      bottom: 500,
      height: 500,
      left: 0,
      right: 600,
      top: 0,
      width: 600,
      x: 0,
      y: 0,
      toJSON: () => ({}),
    }));
    act(() => {
      image.dispatchEvent(new Event("load", { bubbles: true }));
    });

    const plainWheelEvent = new WheelEvent("wheel", {
      bubbles: true,
      cancelable: true,
      clientX: 250,
      clientY: 200,
      deltaY: -100,
    });
    act(() => {
      image.dispatchEvent(plainWheelEvent);
    });
    expect(plainWheelEvent.defaultPrevented).toBe(false);
    expect(container.textContent).toContain("适应");

    const wheelEvent = new WheelEvent("wheel", {
      bubbles: true,
      cancelable: true,
      clientX: 250,
      clientY: 200,
      ctrlKey: true,
      deltaY: -100,
    });
    act(() => {
      image.dispatchEvent(wheelEvent);
    });
    act(() => animationFrames.splice(0).forEach((callback) => callback(0)));

    expect(wheelEvent.defaultPrevented).toBe(true);
    expect(container.textContent).toContain("55%");
    expect(viewport.scrollLeft).toBeGreaterThan(0);
  });

  it("pans an enlarged image by dragging it with the primary pointer", () => {
    act(() => {
      root.render(
        <TooltipProvider>
          <ProjectImageViewer
            currentIndex={0}
            dataUrl="data:image/png;base64,AQID"
            fileName="large.png"
            hasNext={false}
            hasPrevious={false}
            total={1}
            onNext={vi.fn()}
            onPrevious={vi.fn()}
          />
        </TooltipProvider>,
      );
    });

    const image = container.querySelector("img") as HTMLImageElement;
    const viewport = container.querySelector('[role="group"]') as HTMLDivElement;
    Object.defineProperties(viewport, {
      clientHeight: { configurable: true, value: 300 },
      clientWidth: { configurable: true, value: 400 },
      scrollHeight: { configurable: true, value: 900 },
      scrollLeft: { configurable: true, value: 240, writable: true },
      scrollTop: { configurable: true, value: 180, writable: true },
      scrollWidth: { configurable: true, value: 1200 },
    });
    const setPointerCapture = vi.fn();
    const releasePointerCapture = vi.fn();
    Object.assign(image, {
      hasPointerCapture: vi.fn(() => true),
      releasePointerCapture,
      setPointerCapture,
    });
    const pointerEvent = (
      type: "pointerdown" | "pointermove" | "pointerup",
      clientX: number,
      clientY: number,
    ): MouseEvent => {
      const event = new MouseEvent(type, {
        bubbles: true,
        button: 0,
        cancelable: true,
        clientX,
        clientY,
      });
      Object.defineProperty(event, "pointerId", { value: 7 });
      return event;
    };

    act(() => {
      image.dispatchEvent(pointerEvent("pointerdown", 220, 180));
      image.dispatchEvent(pointerEvent("pointermove", 160, 120));
    });

    expect(setPointerCapture).toHaveBeenCalledWith(7);
    expect(viewport.scrollLeft).toBe(300);
    expect(viewport.scrollTop).toBe(240);
    expect(image.className).toContain("cursor-grabbing");

    act(() => {
      image.dispatchEvent(pointerEvent("pointerup", 160, 120));
    });
    expect(releasePointerCapture).toHaveBeenCalledWith(7);
    expect(image.className).not.toContain("cursor-grabbing");
  });

  it("pans an overflowed overlay with both wheel axes and Shift-wheel without zooming", () => {
    act(() => root.render(<TooltipProvider><ProjectImageViewer appearance="overlay" currentIndex={0} dataUrl="data:image/png;base64,AQID"
      fileName="large.png" hasNext={false} hasPrevious={false} total={1} onNext={vi.fn()} onPrevious={vi.fn()} /></TooltipProvider>));
    const viewport = container.querySelector<HTMLDivElement>('[role="group"]')!;
    Object.defineProperties(viewport, { clientWidth: { configurable: true, value: 400 }, clientHeight: { configurable: true, value: 300 },
      scrollWidth: { configurable: true, value: 1200 }, scrollHeight: { configurable: true, value: 900 },
      scrollLeft: { configurable: true, writable: true, value: 200 }, scrollTop: { configurable: true, writable: true, value: 100 } });
    const wheel = new WheelEvent("wheel", { bubbles: true, cancelable: true, deltaX: 30, deltaY: 70 });
    act(() => { viewport.dispatchEvent(wheel); });
    expect(wheel.defaultPrevented).toBe(true);
    expect(viewport.scrollLeft).toBe(230); expect(viewport.scrollTop).toBe(170);
    act(() => { viewport.dispatchEvent(new WheelEvent("wheel", { bubbles: true, cancelable: true, shiftKey: true, deltaY: 50 })); });
    expect(viewport.scrollLeft).toBe(280); expect(viewport.scrollTop).toBe(170);
    expect(container.textContent).toContain("适应");
    expect(viewport.className).toContain("overflow-hidden");
  });

  it("renders unified collapsible style sub-popovers, triangle shape, sliders, undo/redo, and confirm-to-composer checkmark", async () => {
    localStorage.clear();
    useWorkbenchUiStore.setState({ composerAttachmentRequest: null });
    act(() => {
      root.render(
        <TooltipProvider>
          <ProjectImageViewer
            currentIndex={0}
            dataUrl="data:image/png;base64,AQID"
            fileName="annotated.png"
            hasNext={false}
            hasPrevious={false}
            total={1}
            onNext={vi.fn()}
            onPrevious={vi.fn()}
          />
        </TooltipProvider>,
      );
    });

    const toolbar = container.querySelector('[data-annotation-toolbar="true"]');
    expect(toolbar).not.toBeNull();
    expect(toolbar?.className).toContain("pointer-events-auto");
    expect(container.querySelector('[data-annotation-ui="true"]')?.className).toContain("pointer-events-none");
    const initSaveBtn = container.querySelector<HTMLButtonElement>('button[aria-label="保存标注"]')!;
    const initSendBtn = container.querySelector<HTMLButtonElement>('button[aria-label="发送到对话框"]')!;
    expect(initSaveBtn).not.toBeNull();
    expect(initSaveBtn.disabled).toBe(true);
    expect(initSaveBtn.dataset.annotationDirty).toBe("false");
    expect(initSendBtn).not.toBeNull();
    expect(initSendBtn.disabled).toBe(false);
    expect(initSendBtn.className).toContain("bg-blue-500");
    const shapeBtn = container.querySelector<HTMLButtonElement>('button[aria-label="图形标注"]')!;
    expect(shapeBtn).not.toBeNull();
    expect(shapeBtn.dataset.shapeKind).toBe("rect");
    expect(container.querySelector('[data-annotation-style-popover="true"]')).toBeNull();

    // Click shape tool -> shows compact collapsed triggers, NOT all options expanded inline.
    act(() => { shapeBtn.click(); });
    const shapePopover = container.querySelector('[data-annotation-style-popover="true"]');
    expect(shapePopover?.getAttribute("data-annotation-tool")).toBe("shape");
    expect(shapePopover?.className).toContain("pointer-events-auto");
    expect(shapePopover?.className).toContain("w-max");
    expect(container.querySelector('[data-annotation-ui="true"]')?.className).toContain("pointer-events-auto");
    expect(container.querySelector('[data-style-subpopover="shape-kind"]')).toBeNull();

    // Hovering or clicking "选择图形" expands upward sub-popover with ONLY 矩形/圆形/三角形.
    const shapeControlBtn = container.querySelector<HTMLButtonElement>('button[aria-label="选择图形"]')!;
    act(() => { shapeControlBtn.dispatchEvent(new MouseEvent("mouseover", { bubbles: true })); });
    const shapeSubPopover = container.querySelector('[data-style-subpopover="shape-kind"]');
    expect(shapeSubPopover?.textContent).toContain("矩形");
    expect(shapeSubPopover?.textContent).toContain("圆形");
    expect(shapeSubPopover?.textContent).toContain("三角形");
    expect(shapeSubPopover?.textContent).not.toContain("直线");

    act(() => { container.querySelector<HTMLButtonElement>('button[aria-label="三角形"]')?.click(); });
    expect(shapeBtn.dataset.shapeKind).toBe("triangle");
    expect(localStorage.getItem("aster:image-annotation:last-shape")).toBe("triangle");
    expect(container.querySelector('[data-style-subpopover="shape-kind"]')).toBeNull();

    // Clicking "选择线条样式" opens 5-option vertical dash selector; "图形填充" toggles fill.
    act(() => { container.querySelector<HTMLButtonElement>('button[aria-label="选择线条样式"]')?.click(); });
    const dashPopover = container.querySelector('[data-style-subpopover="line-dash"]');
    expect(dashPopover?.querySelectorAll('[data-line-dash-option]').length).toBe(5);
    act(() => { container.querySelector<HTMLButtonElement>('button[data-line-dash-option="dashed"]')?.click(); });
    expect(container.querySelector('[data-line-dash="dashed"]')).not.toBeNull();

    const fillBtn = container.querySelector<HTMLButtonElement>('button[aria-label="图形填充"]')!;
    expect(fillBtn.getAttribute("aria-pressed")).toBe("false");
    act(() => { fillBtn.click(); });
    expect(fillBtn.getAttribute("aria-pressed")).toBe("true");

    const strokeControl = container.querySelector<HTMLButtonElement>('button[aria-label="调整线条粗细"]')!;
    expect(strokeControl.querySelector(".w-\\[52px\\]")).not.toBeNull();
    expect(strokeControl.querySelector(".size-3")).not.toBeNull();
    act(() => { strokeControl.click(); });
    const strokeSlider = container.querySelector<HTMLInputElement>('input[type="range"][aria-label="线条粗细"]')!;
    expect(strokeSlider).not.toBeNull();
    act(() => {
      Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")?.set?.call(strokeSlider, "6");
      strokeSlider.dispatchEvent(new Event("change", { bubbles: true }));
    });
    expect(container.querySelector<HTMLButtonElement>('button[aria-label="调整线条粗细"]')?.textContent).toContain("6px");

    // Open color picker sub-popover -> expand custom HSV/HEX/RGB palette -> test HEX & RGB sync.
    act(() => { container.querySelector<HTMLButtonElement>('button[aria-label="选择标注颜色"]')?.click(); });
    act(() => { container.querySelector<HTMLButtonElement>('button[aria-label="自定义颜色色盘"]')?.click(); });
    const customPalette = container.querySelector('[data-annotation-color-palette="true"]')!;
    expect(customPalette).not.toBeNull();
    expect(customPalette.querySelector('[role="slider"][aria-label="饱和度与明度"]')).not.toBeNull();
    expect(customPalette.querySelector('[role="slider"][aria-label="色相"]')).not.toBeNull();
    const hexInput = customPalette.querySelector<HTMLInputElement>('input[aria-label="十六进制色值"]')!;
    const rInput = customPalette.querySelector<HTMLInputElement>('input[aria-label="红色通道 R"]')!;
    const gInput = customPalette.querySelector<HTMLInputElement>('input[aria-label="绿色通道 G"]')!;
    const bInput = customPalette.querySelector<HTMLInputElement>('input[aria-label="蓝色通道 B"]')!;
    expect(hexInput).not.toBeNull();
    act(() => {
      Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")?.set?.call(hexInput, "12AB34");
      hexInput.dispatchEvent(new Event("input", { bubbles: true }));
    });
    expect(rInput.value).toBe("18");
    expect(gInput.value).toBe("171");
    expect(bInput.value).toBe("52");

    act(() => {
      Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")?.set?.call(rInput, "255");
      rInput.dispatchEvent(new Event("input", { bubbles: true }));
      Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")?.set?.call(gInput, "128");
      gInput.dispatchEvent(new Event("input", { bubbles: true }));
      Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")?.set?.call(bInput, "0");
      bInput.dispatchEvent(new Event("input", { bubbles: true }));
    });
    expect(hexInput.value).toBe("FF8000");

    // Verify cached / already-loaded image mounts canvas and commits drawn triangle -> enables undo/redo & checkmark.
    const image = container.querySelector("img") as HTMLImageElement;
    Object.defineProperties(image, {
      naturalHeight: { configurable: true, value: 600 },
      naturalWidth: { configurable: true, value: 800 },
    });
    act(() => { image.dispatchEvent(new Event("load", { bubbles: true })); });
    const canvas = container.querySelector<HTMLCanvasElement>('canvas[aria-label="图片标注画布"]')!;
    expect(canvas).not.toBeNull();
    expect(canvas.className).not.toContain("pointer-events-none");
    expect(canvas.className).toContain("cursor-crosshair");
    canvas.getBoundingClientRect = vi.fn(() => ({
      left: 0, top: 0, right: 800, bottom: 600, width: 800, height: 600, x: 0, y: 0, toJSON: () => ({}),
    }));
    const dragEvent = (type: "pointerdown" | "pointermove" | "pointerup", clientX: number, clientY: number) => {
      const ev = new MouseEvent(type, { bubbles: true, cancelable: true, button: 0, clientX, clientY });
      Object.defineProperty(ev, "pointerId", { value: 9 });
      return ev;
    };
    act(() => {
      canvas.dispatchEvent(dragEvent("pointerdown", 40, 40));
      canvas.dispatchEvent(dragEvent("pointermove", 200, 180));
      canvas.dispatchEvent(dragEvent("pointerup", 200, 180));
    });

    const getUndoBtn = () => container.querySelector<HTMLButtonElement>('button[aria-label="撤销标注"]')!;
    const getRedoBtn = () => container.querySelector<HTMLButtonElement>('button[aria-label="恢复标注"]')!;
    const getSaveBtn = () => container.querySelector<HTMLButtonElement>('button[aria-label="保存标注"]')!;
    expect(getUndoBtn().disabled).toBe(false);
    expect(getRedoBtn().disabled).toBe(true);
    expect(getSaveBtn().disabled).toBe(false);
    expect(getSaveBtn().dataset.annotationDirty).toBe("true");
    expect(getSaveBtn().className).toContain("bg-emerald-500");
    act(() => { getUndoBtn().click(); });
    expect(getUndoBtn().disabled).toBe(true);
    expect(getRedoBtn().disabled).toBe(false);
    expect(getSaveBtn().disabled).toBe(true);
    expect(getSaveBtn().dataset.annotationDirty).toBe("false");
    act(() => { getRedoBtn().click(); });
    expect(getUndoBtn().disabled).toBe(false);
    expect(getSaveBtn().disabled).toBe(false);
    expect(getSaveBtn().dataset.annotationDirty).toBe("true");

    // Switch across arrow / pen / text / mosaic / eraser and verify 10-style arrow & 5-style dash pickers, text box, and eraser cursor.
    act(() => { container.querySelector<HTMLButtonElement>('button[aria-label="箭头标注"]')?.click(); });
    act(() => { container.querySelector<HTMLButtonElement>('button[aria-label="选择箭头样式"]')?.click(); });
    const arrowPopover = container.querySelector('[data-style-subpopover="arrow-style"]');
    expect(arrowPopover?.querySelectorAll('[data-arrow-style-option]').length).toBe(10);
    act(() => { container.querySelector<HTMLButtonElement>('button[data-arrow-style-option="bar-double"]')?.click(); });
    expect(container.querySelector('[data-arrow-style="bar-double"]')).not.toBeNull();
    act(() => { container.querySelector<HTMLButtonElement>('button[aria-label="选择线条样式"]')?.click(); });
    expect(container.querySelectorAll('[data-line-dash-option]').length).toBe(5);
    act(() => { container.querySelector<HTMLButtonElement>('button[data-line-dash-option="dash-dot"]')?.click(); });
    expect(container.querySelector('[data-line-dash="dash-dot"]')).not.toBeNull();

    act(() => { container.querySelector<HTMLButtonElement>('button[aria-label="文字标注"]')?.click(); });
    act(() => { container.querySelector<HTMLButtonElement>('button[aria-label="选择文字样式"]')?.click(); });
    expect(container.querySelector('[data-style-subpopover="text-style"]')?.textContent).toContain("加粗");
    act(() => {
      canvas.dispatchEvent(dragEvent("pointerdown", 100, 120));
    });
    const textBox = container.querySelector<HTMLTextAreaElement>('textarea[aria-label="输入标注文字"]')!;
    expect(textBox).not.toBeNull();
    expect(textBox.style.backgroundColor).toBe("transparent");
    expect(textBox.style.borderColor).toBe("rgb(255, 128, 0)");
    expect(textBox.style.fontSize).toBe("16px");

    act(() => { container.querySelector<HTMLButtonElement>('button[aria-label="马赛克"]')?.click(); });
    act(() => { container.querySelector<HTMLButtonElement>('button[aria-label="选择马赛克样式"]')?.click(); });
    expect(container.querySelector('[data-style-subpopover="mosaic-style"]')?.textContent).toContain("像素");
    act(() => { container.querySelector<HTMLButtonElement>('button[aria-label="调整马赛克力度"]')?.click(); });
    expect(container.querySelector<HTMLInputElement>('input[type="range"][aria-label="马赛克力度"]')).not.toBeNull();
    act(() => { container.querySelector<HTMLButtonElement>('button[aria-label="橡皮擦"]')?.click(); });
    expect(canvas.style.cursor).toContain("data:image/svg+xml");

    // Clicking green Save marks annotations saved cleanly without sending; clicking blue Send composites & attaches.
    const saveBtn = container.querySelector<HTMLButtonElement>('button[aria-label="保存标注"]')!;
    act(() => { saveBtn.click(); });
    expect(saveBtn.disabled).toBe(true);
    expect(saveBtn.dataset.annotationDirty).toBe("false");
    expect(useWorkbenchUiStore.getState().composerAttachmentRequest).toBeNull();

    const ctxStub = new Proxy({}, { get: () => () => {} }) as unknown as CanvasRenderingContext2D;
    vi.spyOn(HTMLCanvasElement.prototype, "getContext").mockReturnValue(ctxStub);
    vi.spyOn(HTMLCanvasElement.prototype, "toBlob").mockImplementation((cb) => {
      cb(new Blob([new Uint8Array([137, 80, 78, 71])], { type: "image/png" }));
    });
    const sendBtn = container.querySelector<HTMLButtonElement>('button[aria-label="发送到对话框"]')!;
    await act(async () => {
      sendBtn.click();
      for (let i = 0; i < 30 && useWorkbenchUiStore.getState().composerAttachmentRequest === null; i += 1) {
        await new Promise((resolve) => window.setTimeout(resolve, 15));
      }
    });
    const attachmentReq = useWorkbenchUiStore.getState().composerAttachmentRequest;
    expect(attachmentReq).not.toBeNull();
    expect(attachmentReq).toMatchObject({ mimeType: "image/png", name: "annotated-annotated.png" });
    expect(attachmentReq?.base64.length).toBeGreaterThan(0);

    // Newly mounted viewer defaults unified shape tool to last-used "triangle".
    act(() => { root.unmount(); });
    root = createRoot(container);
    act(() => {
      root.render(
        <TooltipProvider>
          <ProjectImageViewer
            currentIndex={0}
            dataUrl="data:image/png;base64,BQYH"
            fileName="next.png"
            hasNext={false}
            hasPrevious={false}
            total={1}
            onNext={vi.fn()}
            onPrevious={vi.fn()}
          />
        </TooltipProvider>,
      );
    });
    expect(container.querySelector<HTMLButtonElement>('button[aria-label="图形标注"]')?.dataset.shapeKind).toBe("triangle");
    localStorage.clear();
  });

  it("saves FilePreview annotations to composer while keeping preview and annotations open for continued editing", async () => {
    useWorkbenchUiStore.setState({ composerAttachmentRequest: null, isRightSidebarMaximized: true });
    const tab: ProjectFileTab = {
      id: "file:p1:shot.png",
      javaDeclarationKind: undefined,
      kind: "file",
      name: "shot.png",
      path: "shot.png",
      projectId: "p1",
    };
    const state: FilePreviewState = {
      conflict: null,
      contentRevision: 1,
      draft: "",
      error: null,
      file: null,
      imageDataUrl: "data:image/png;base64,AQID",
      isDirty: false,
      isLoading: false,
      isSaving: false,
      savedContent: "",
    };

    act(() => {
      root.render(
        <TooltipProvider>
          <FilePreview
            imageNavigation={null}
            isDark={false}
            isTreeCollapsed={false}
            state={state}
            tab={tab}
            onChange={vi.fn()}
            onDirty={vi.fn()}
            onLocateDirectory={vi.fn()}
            onLocateFile={vi.fn()}
            onNavigateImage={vi.fn()}
            onOverwrite={vi.fn()}
            onReload={vi.fn()}
            onRequestSave={vi.fn()}
            onToggleTree={vi.fn()}
          />
        </TooltipProvider>,
      );
    });

    const image = container.querySelector("img")!;
    Object.defineProperties(image, {
      naturalHeight: { configurable: true, value: 400 },
      naturalWidth: { configurable: true, value: 600 },
    });
    act(() => {
      image.dispatchEvent(new Event("load", { bubbles: true }));
    });
    act(() => {
      container.querySelector<HTMLButtonElement>('button[aria-label="图形标注"]')?.click();
    });
    const canvas = container.querySelector<HTMLCanvasElement>('canvas[aria-label="图片标注画布"]')!;
    canvas.getBoundingClientRect = vi.fn(() => ({
      left: 0, top: 0, right: 600, bottom: 400, width: 600, height: 400, x: 0, y: 0, toJSON: () => ({}),
    }));
    const dragEvent = (type: string, clientX: number, clientY: number) => {
      const ev = new MouseEvent(type, { bubbles: true, cancelable: true, button: 0, clientX, clientY });
      Object.defineProperty(ev, "pointerId", { value: 11 });
      return ev;
    };
    act(() => {
      canvas.dispatchEvent(dragEvent("pointerdown", 20, 20));
      canvas.dispatchEvent(dragEvent("pointermove", 180, 140));
      canvas.dispatchEvent(dragEvent("pointerup", 180, 140));
    });

    const ctxStub = new Proxy({}, { get: () => () => {} }) as unknown as CanvasRenderingContext2D;
    vi.spyOn(HTMLCanvasElement.prototype, "getContext").mockReturnValue(ctxStub);
    vi.spyOn(HTMLCanvasElement.prototype, "toBlob").mockImplementation((cb) => {
      cb(new Blob([new Uint8Array([137, 80, 78, 71])], { type: "image/png" }));
    });

    const sendBtn = container.querySelector<HTMLButtonElement>('button[aria-label="发送到对话框"]')!;
    await act(async () => {
      sendBtn.click();
      for (let i = 0; i < 30 && useWorkbenchUiStore.getState().composerAttachmentRequest === null; i += 1) {
        await new Promise((resolve) => window.setTimeout(resolve, 15));
      }
    });

    expect(useWorkbenchUiStore.getState().composerAttachmentRequest).toMatchObject({
      mimeType: "image/png",
      name: "shot-annotated.png",
    });
    expect(useWorkbenchUiStore.getState().isRightSidebarMaximized).toBe(true);
    expect(container.querySelector<HTMLButtonElement>('button[aria-label="保存标注"]')?.disabled).toBe(true);
    expect(container.querySelector<HTMLButtonElement>('button[aria-label="保存标注"]')?.dataset.annotationDirty).toBe("false");
    expect(container.querySelector('button[aria-label="发送到对话框"]')).not.toBeNull();
  });

  it("adjusts active tool size via mouse wheel with HUD feedback while keeping Ctrl+wheel zoom", () => {
    const animationFrames: FrameRequestCallback[] = [];
    vi.stubGlobal("requestAnimationFrame", (callback: FrameRequestCallback) => {
      animationFrames.push(callback);
      return animationFrames.length;
    });

    act(() => {
      root.render(
        <TooltipProvider>
          <ProjectImageViewer
            currentIndex={0}
            dataUrl="data:image/png;base64,AQID"
            fileName="wheel.png"
            hasNext={false}
            hasPrevious={false}
            total={1}
            onNext={vi.fn()}
            onPrevious={vi.fn()}
          />
        </TooltipProvider>,
      );
    });

    const image = container.querySelector("img") as HTMLImageElement;
    const viewport = container.querySelector('[role="group"]') as HTMLDivElement;
    Object.defineProperties(image, {
      naturalHeight: { configurable: true, value: 600 },
      naturalWidth: { configurable: true, value: 800 },
    });
    image.getBoundingClientRect = vi.fn(() => ({
      bottom: 350, height: 300, left: 50, right: 450, top: 50, width: 400, x: 50, y: 50, toJSON: () => ({}),
    }));
    act(() => {
      image.dispatchEvent(new Event("load", { bubbles: true }));
    });

    // Activate arrow tool and scroll wheel to grow / shrink thickness.
    act(() => { container.querySelector<HTMLButtonElement>('button[aria-label="箭头标注"]')?.click(); });
    const upWheel = new WheelEvent("wheel", { bubbles: true, cancelable: true, deltaY: -120 });
    act(() => { viewport.dispatchEvent(upWheel); });
    expect(upWheel.defaultPrevented).toBe(true);
    expect(container.querySelector('[data-annotation-wheel-hud="true"]')?.textContent).toBe("粗细 5px");
    act(() => { viewport.dispatchEvent(new WheelEvent("wheel", { bubbles: true, cancelable: true, deltaY: 120, shiftKey: true })); });
    expect(container.querySelector('[data-annotation-wheel-hud="true"]')?.textContent).toBe("粗细 4.5px");

    // Activate text tool, open input box, and adjust live textarea fontSize via wheel.
    act(() => { container.querySelector<HTMLButtonElement>('button[aria-label="文字标注"]')?.click(); });
    const canvas = container.querySelector<HTMLCanvasElement>('canvas[aria-label="图片标注画布"]')!;
    canvas.getBoundingClientRect = vi.fn(() => ({
      left: 0, top: 0, right: 400, bottom: 300, width: 400, height: 300, x: 0, y: 0, toJSON: () => ({}),
    }));
    const down = new MouseEvent("pointerdown", { bubbles: true, cancelable: true, button: 0, clientX: 80, clientY: 80 });
    Object.defineProperty(down, "pointerId", { value: 21 });
    act(() => { canvas.dispatchEvent(down); });
    const textArea = container.querySelector<HTMLTextAreaElement>('textarea[aria-label="输入标注文字"]')!;
    expect(textArea.style.fontSize).toBe("16px");
    act(() => { textArea.dispatchEvent(new WheelEvent("wheel", { bubbles: true, cancelable: true, deltaY: -120 })); });
    expect(container.querySelector('[data-annotation-wheel-hud="true"]')?.textContent).toBe("字号 18px");
    expect(textArea.style.fontSize).toBe("18px");

    // Eraser tool responds to wheel and Ctrl+wheel still zooms image without changing eraser size.
    act(() => { container.querySelector<HTMLButtonElement>('button[aria-label="橡皮擦"]')?.click(); });
    act(() => { viewport.dispatchEvent(new WheelEvent("wheel", { bubbles: true, cancelable: true, deltaY: -120 })); });
    expect(container.querySelector('[data-annotation-wheel-hud="true"]')?.textContent).toBe("橡皮 32px");

    act(() => { viewport.dispatchEvent(new WheelEvent("wheel", { bubbles: true, cancelable: true, ctrlKey: true, deltaY: -100, clientX: 250, clientY: 200 })); });
    act(() => animationFrames.splice(0).forEach((cb) => cb(0)));
    expect(container.textContent).toContain("55%");
    expect(container.querySelector('[data-annotation-wheel-hud="true"]')?.textContent).toBe("橡皮 32px");
  });

  it("shows a colored scaled dot cursor for arrow/pen and auto-selects newly drawn items for wheel resizing", () => {
    const strokeWidthsDrawn: number[] = [];
    const fontSizesDrawn: string[] = [];
    const ctxState: Record<string, unknown> = { font: "", lineWidth: 0 };
    const ctxStub = new Proxy(ctxState, {
      get(target, prop) {
        if (prop === "fillText") {
          return () => {
            if (typeof target.font === "string" && target.font) fontSizesDrawn.push(target.font);
          };
        }
        if (prop === "strokeRect") {
          return () => {
            if (typeof target.lineWidth === "number") strokeWidthsDrawn.push(target.lineWidth);
          };
        }
        if (prop in target) return target[prop as string];
        return () => {};
      },
      set(target, prop, value) {
        target[prop as string] = value;
        return true;
      },
    }) as unknown as CanvasRenderingContext2D;
    vi.spyOn(HTMLCanvasElement.prototype, "getContext").mockReturnValue(ctxStub);

    act(() => {
      root.render(
        <TooltipProvider>
          <ProjectImageViewer
            currentIndex={0}
            dataUrl="data:image/png;base64,AQID"
            fileName="cursor-select.png"
            hasNext={false}
            hasPrevious={false}
            total={1}
            onNext={vi.fn()}
            onPrevious={vi.fn()}
          />
        </TooltipProvider>,
      );
    });

    const image = container.querySelector("img") as HTMLImageElement;
    const viewport = container.querySelector('[role="group"]') as HTMLDivElement;
    Object.defineProperties(image, {
      naturalHeight: { configurable: true, value: 600 },
      naturalWidth: { configurable: true, value: 800 },
    });
    image.getBoundingClientRect = vi.fn(() => ({
      bottom: 600, height: 600, left: 0, right: 800, top: 0, width: 800, x: 0, y: 0, toJSON: () => ({}),
    }));
    act(() => {
      image.dispatchEvent(new Event("load", { bubbles: true }));
    });

    const stage = container.querySelector('[data-selected-entry-id]') as HTMLDivElement;
    const canvas = container.querySelector<HTMLCanvasElement>('canvas[aria-label="图片标注画布"]')!;
    canvas.getBoundingClientRect = vi.fn(() => ({
      left: 0, top: 0, right: 800, bottom: 600, width: 800, height: 600, x: 0, y: 0, toJSON: () => ({}),
    }));

    // Activate arrow tool -> fallback SVG dot cursor before hover; DOM colored dot after pointermove.
    act(() => { container.querySelector<HTMLButtonElement>('button[aria-label="箭头标注"]')?.click(); });
    expect(canvas.style.cursor).toContain("data:image/svg+xml");

    const ptr = (type: string, clientX: number, clientY: number) => {
      const ev = new MouseEvent(type, { bubbles: true, cancelable: true, button: 0, clientX, clientY });
      Object.defineProperty(ev, "pointerId", { value: 31 });
      return ev;
    };

    act(() => { canvas.dispatchEvent(ptr("pointermove", 120, 140)); });
    const getDot = () => container.querySelector<HTMLSpanElement>('[data-annotation-dot-cursor="true"]')!;
    expect(getDot()).not.toBeNull();
    expect(canvas.style.cursor).toBe("none");
    expect(getDot().dataset.cursorColor).toBe("#E04E39");
    expect(getDot().style.backgroundColor).toBe("rgb(224, 78, 57)");
    expect(getDot().style.width).toBe("4px");

    // Scrolling wheel enlarges dot cursor immediately; changing color updates dot color immediately.
    act(() => { viewport.dispatchEvent(new WheelEvent("wheel", { bubbles: true, cancelable: true, deltaY: -120 })); });
    act(() => { viewport.dispatchEvent(new WheelEvent("wheel", { bubbles: true, cancelable: true, deltaY: -120 })); });
    expect(getDot().style.width).toBe("6px");
    act(() => { container.querySelector<HTMLButtonElement>('button[aria-label="选择标注颜色"]')?.click(); });
    act(() => { container.querySelector<HTMLButtonElement>('button[aria-label="颜色 钴蓝"]')?.click(); });
    expect(getDot().dataset.cursorColor).toBe("#2563EB");

    // Draw an arrow -> auto-selected by default; wheel scrolling updates both HUD/dot AND selected arrow's saved state.
    act(() => {
      canvas.dispatchEvent(ptr("pointerdown", 60, 80));
      canvas.dispatchEvent(ptr("pointermove", 260, 180));
      canvas.dispatchEvent(ptr("pointerup", 260, 180));
    });
    const arrowId = stage.dataset.selectedEntryId;
    expect(arrowId).toBeTruthy();

    const saveBtn = container.querySelector<HTMLButtonElement>('button[aria-label="保存标注"]')!;
    act(() => { saveBtn.click(); });
    expect(saveBtn.disabled).toBe(true);

    // Wheel burst on the newly selected arrow marks dirty again and coalesces into one undo step.
    act(() => { viewport.dispatchEvent(new WheelEvent("wheel", { bubbles: true, cancelable: true, deltaY: -120 })); });
    act(() => { viewport.dispatchEvent(new WheelEvent("wheel", { bubbles: true, cancelable: true, deltaY: -120 })); });
    expect(container.querySelector('[data-annotation-wheel-hud="true"]')?.textContent).toBe("粗细 8px");
    expect(getDot().style.width).toBe("8px");
    expect(saveBtn.disabled).toBe(false);

    // Clicking empty canvas deselects; subsequent wheel must NOT dirty the saved arrow.
    act(() => {
      canvas.dispatchEvent(ptr("pointerdown", 500, 500));
      canvas.dispatchEvent(ptr("pointerup", 500, 500));
    });
    expect(stage.dataset.selectedEntryId).toBe("");
    act(() => { saveBtn.click(); });
    act(() => { viewport.dispatchEvent(new WheelEvent("wheel", { bubbles: true, cancelable: true, deltaY: -120 })); });
    expect(saveBtn.disabled).toBe(true);

    // Draw a rectangle -> auto-selected by default; wheel scrolling increases rectangle strokeWidth live.
    act(() => { container.querySelector<HTMLButtonElement>('button[aria-label="图形标注"]')?.click(); });
    act(() => {
      canvas.dispatchEvent(ptr("pointerdown", 80, 220));
      canvas.dispatchEvent(ptr("pointermove", 240, 340));
      canvas.dispatchEvent(ptr("pointerup", 240, 340));
    });
    expect(stage.dataset.selectedEntryId).toBeTruthy();
    strokeWidthsDrawn.length = 0;
    act(() => { viewport.dispatchEvent(new WheelEvent("wheel", { bubbles: true, cancelable: true, deltaY: -120 })); });
    expect(strokeWidthsDrawn.some((w) => w >= 9)).toBe(true);

    // Commit text -> auto-selected by default; wheel scrolling enlarges committed text fontSize live.
    act(() => { container.querySelector<HTMLButtonElement>('button[aria-label="文字标注"]')?.click(); });
    act(() => { canvas.dispatchEvent(ptr("pointerdown", 300, 300)); });
    const textArea = container.querySelector<HTMLTextAreaElement>('textarea[aria-label="输入标注文字"]')!;
    act(() => {
      Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, "value")?.set?.call(textArea, "TestLabel");
      textArea.dispatchEvent(new Event("input", { bubbles: true }));
    });
    act(() => {
      textArea.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true, cancelable: true }));
    });
    expect(stage.dataset.selectedEntryId).toBeTruthy();
    fontSizesDrawn.length = 0;
    act(() => { viewport.dispatchEvent(new WheelEvent("wheel", { bubbles: true, cancelable: true, deltaY: -120 })); });
    expect(fontSizesDrawn.some((font) => font.includes("18px"))).toBe(true);
  });

  it("retains the previous image without flashing a spinner or remounting when FilePreview switches project images", () => {
    const tab1: ProjectFileTab = {
      id: "file:p1:shot-1.png",
      javaDeclarationKind: undefined,
      kind: "file",
      name: "shot-1.png",
      path: "shot-1.png",
      projectId: "p1",
    };
    const state1: FilePreviewState = {
      conflict: null,
      contentRevision: 1,
      draft: "",
      error: null,
      file: null,
      imageDataUrl: "data:image/png;base64,SHOT1",
      isDirty: false,
      isLoading: false,
      isSaving: false,
      savedContent: "",
    };
    const tab2: ProjectFileTab = {
      id: "file:p1:shot-2.png",
      javaDeclarationKind: undefined,
      kind: "file",
      name: "shot-2.png",
      path: "shot-2.png",
      projectId: "p1",
    };
    const loadingState2: FilePreviewState = {
      conflict: null,
      contentRevision: 0,
      draft: "",
      error: null,
      file: null,
      imageDataUrl: null,
      isDirty: false,
      isLoading: true,
      isSaving: false,
      savedContent: "",
    };
    const loadedState2: FilePreviewState = {
      ...loadingState2,
      contentRevision: 1,
      imageDataUrl: "data:image/png;base64,SHOT2",
      isLoading: false,
    };

    const renderFilePreview = (tab: ProjectFileTab, state: FilePreviewState | undefined) => (
      <TooltipProvider>
        <FilePreview
          imageNavigation={null}
          isDark={false}
          isTreeCollapsed={false}
          state={state}
          tab={tab}
          onChange={vi.fn()}
          onDirty={vi.fn()}
          onLocateDirectory={vi.fn()}
          onLocateFile={vi.fn()}
          onNavigateImage={vi.fn()}
          onOverwrite={vi.fn()}
          onReload={vi.fn()}
          onRequestSave={vi.fn()}
          onToggleTree={vi.fn()}
        />
      </TooltipProvider>
    );

    act(() => { root.render(renderFilePreview(tab1, state1)); });
    const initialSection = container.querySelector<HTMLElement>('section[aria-label$="图片查看器"]')!;
    expect(container.querySelector("img")?.getAttribute("src")).toBe("data:image/png;base64,SHOT1");

    // Switching to an image tab still loading keeps previous viewer & bitmap mounted without LoadingState flicker.
    act(() => { root.render(renderFilePreview(tab2, loadingState2)); });
    expect(container.textContent).not.toContain("正在读取文件");
    expect(container.querySelector<HTMLElement>('section[aria-label$="图片查看器"]')).toBe(initialSection);
    expect(container.querySelector("img")?.getAttribute("src")).toBe("data:image/png;base64,SHOT1");

    // Once new image finishes loading, viewer updates cleanly in place without remounting.
    act(() => { root.render(renderFilePreview(tab2, loadedState2)); });
    expect(container.querySelector<HTMLElement>('section[aria-label$="图片查看器"]')).toBe(initialSection);
    expect(container.querySelector("img")?.getAttribute("src")).toBe("data:image/png;base64,SHOT2");
  });
});
