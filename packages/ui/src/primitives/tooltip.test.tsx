// @vitest-environment jsdom
import { act, useState, type CSSProperties, type ReactElement, type ReactNode } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, expect, it, vi } from "vitest";

import { OverlayPortalProvider, TooltipAnchor, TooltipProvider } from "../index.js";

const DEFAULT_MODAL_BACKDROP: CSSProperties = { inset: 0 };

function useDefaultModalBackdrop(): CSSProperties {
  return DEFAULT_MODAL_BACKDROP;
}

let root: Root;
let mount: HTMLElement;
let portalContainer: HTMLElement | undefined;

beforeEach(() => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  vi.stubGlobal("ResizeObserver", class { observe(): void {} unobserve(): void {} disconnect(): void {} });
  mount = document.createElement("div");
  document.body.append(mount);
  root = createRoot(mount);
});

afterEach(() => {
  act(() => root.unmount());
  portalContainer = undefined;
  document.body.replaceChildren();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

function TooltipHost({
  children,
  container = portalContainer,
  pointerEventName = "aster:native-tooltip-pointer",
}: {
  children: ReactNode;
  container?: HTMLElement | undefined;
  pointerEventName?: string | undefined;
}): ReactElement {
  return (
    <OverlayPortalProvider
      value={{
        container,
        pointerEventName,
        useModalBackdrop: useDefaultModalBackdrop,
        modalBackdropClassName: "bg-black/15 backdrop-blur-[2px]",
      }}
    >
      {children}
    </OverlayPortalProvider>
  );
}

function pointer(
  target: Element,
  type: string,
  relatedTarget: Element | null = null,
  clientX = 5,
  clientY = 5,
  init: { button?: number; buttons?: number } = {},
): void {
  const event = new MouseEvent(type, {
    bubbles: true,
    relatedTarget,
    clientX,
    clientY,
    button: init.button ?? 0,
    buttons: init.buttons ?? 0,
  });
  Object.defineProperty(event, "pointerType", { value: "mouse" });
  act(() => {
    target.dispatchEvent(event);
  });
}

function render(interactive = false): HTMLButtonElement[] {
  act(() => {
    root.render(
      <TooltipHost>
        <TooltipProvider delayDuration={0}>
          <TooltipAnchor content="复制提示" interactive={interactive}><button>复制</button></TooltipAnchor>
          <TooltipAnchor content="分支提示" interactive={interactive}><button>分支</button></TooltipAnchor>
        </TooltipProvider>
      </TooltipHost>,
    );
  });
  return [...mount.querySelectorAll("button")];
}

async function hover(target: Element): Promise<void> {
  pointer(target, "pointermove");
  await act(async () => {
    await new Promise((resolve) => setTimeout(resolve, 10));
  });
}

it("closes on leaving a trigger without needing a subsequent pointer move or click", async () => {
  const [first, second] = render();
  await hover(first!);
  expect(document.querySelector("[role=tooltip]")?.textContent).toBe("复制提示");
  pointer(first!, "pointerout", second ?? null);
  expect(document.querySelector("[role=tooltip]")).toBeNull();
  await hover(second!);
  expect(document.querySelectorAll("[role=tooltip]")).toHaveLength(1);
  expect(document.querySelector("[role=tooltip]")?.textContent).toBe("分支提示");
  pointer(second!, "pointerout");
  expect(document.querySelector("[role=tooltip]")).toBeNull();
});

it("retains keyboard focus hints and dismisses on blur and Escape", () => {
  const [first, second] = render();
  act(() => first!.focus());
  expect(document.querySelector("[role=tooltip]")?.textContent).toBe("复制提示");
  act(() => second!.focus());
  expect(document.querySelectorAll("[role=tooltip]")).toHaveLength(1);
  expect(document.querySelector("[role=tooltip]")?.textContent).toBe("分支提示");
  act(() => {
    second!.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true }));
  });
  expect(document.querySelector("[role=tooltip]")).toBeNull();
  act(() => {
    second!.blur();
    first!.focus();
    first!.blur();
  });
  expect(document.querySelector("[role=tooltip]")).toBeNull();
});

it("dismisses when pointer movement leaves the trigger even if pointerleave was lost", async () => {
  const [first] = render();
  await hover(first!);
  expect(document.querySelector("[role=tooltip]")).not.toBeNull();
  pointer(document.body, "pointermove");
  expect(document.querySelector("[role=tooltip]")).toBeNull();
});

it("dismisses when the application window loses focus", async () => {
  const [first] = render();
  await hover(first!);
  act(() => {
    window.dispatchEvent(new FocusEvent("blur"));
  });
  expect(document.querySelector("[role=tooltip]")).toBeNull();
});

it("executes a trigger click once and stays dismissed until the pointer leaves and returns", async () => {
  const click = vi.fn();
  act(() => {
    root.render(
      <TooltipHost>
        <TooltipProvider>
          <TooltipAnchor content="复制提示"><button onClick={click}>复制</button></TooltipAnchor>
        </TooltipProvider>
      </TooltipHost>,
    );
  });
  const button = mount.querySelector("button")!;
  await hover(button);
  pointer(button, "pointerdown");
  act(() => {
    button.focus();
    button.click();
  });
  expect(click).toHaveBeenCalledOnce();
  expect(document.querySelector("[role=tooltip]")).toBeNull();
  await hover(button);
  expect(document.querySelector("[role=tooltip]")).toBeNull();
  pointer(button, "pointerout", document.body);
  pointer(document.body, "pointermove");
  await hover(button);
  expect(document.querySelector("[role=tooltip]")?.textContent).toBe("复制提示");
});

it("also keeps keyboard and accessibility activation dismissed until the next hover", async () => {
  const [first] = render();
  act(() => {
    first!.focus();
    first!.click();
  });
  await hover(first!);
  expect(document.querySelector("[role=tooltip]")).toBeNull();
  pointer(first!, "pointerout", document.body);
  await hover(first!);
  expect(document.querySelector("[role=tooltip]")?.textContent).toBe("复制提示");
  act(() => {
    first!.click();
  });
  act(() => {
    first!.dispatchEvent(new KeyboardEvent("keydown", { key: "Tab", bubbles: true }));
  });
  act(() => {
    mount.querySelectorAll("button")[1]!.focus();
  });
  act(() => {
    first!.focus();
  });
  expect(document.querySelector("[role=tooltip]")?.textContent).toBe("复制提示");
  act(() => {
    first!.click();
  });
  act(() => {
    mount.querySelectorAll("button")[1]!.focus();
  });
  act(() => {
    first!.focus();
  });
  await hover(first!);
  expect(document.querySelector("[role=tooltip]")).toBeNull();
});

it("closes from native cursor updates when mouse events are consumed by another native view", async () => {
  const [first] = render(true);
  await hover(first!);
  vi.spyOn(first!, "getBoundingClientRect").mockReturnValue(new DOMRect(100, 100, 40, 30));
  const popup = document.querySelector<HTMLElement>("[data-native-view-overlay]")!;
  vi.spyOn(popup, "getBoundingClientRect").mockReturnValue(new DOMRect(60, 60, 120, 30));
  const cursor = (x: number, y: number): void => {
    act(() => {
      window.dispatchEvent(new CustomEvent("aster:native-tooltip-pointer", { detail: { x, y } }));
    });
  };
  cursor(120, 110);
  cursor(120, 95);
  cursor(120, 75);
  expect(document.querySelector("[role=tooltip]")).not.toBeNull();
  cursor(400, 300);
  expect(document.querySelector("[role=tooltip]")).toBeNull();
});

it.each([false, true])("stays over its popup and closes when leaving both surfaces (native portal: %s)", async (native) => {
  const iframe = document.createElement("iframe");
  if (native) {
    document.body.append(iframe);
    portalContainer = iframe.contentDocument!.body;
  }
  const [first] = render(true);
  await hover(first!);
  const owner = native ? iframe.contentDocument! : document;
  const content = owner.querySelector("[data-native-view-overlay]")!;
  pointer(first!, "pointerout", content);
  pointer(content, "pointermove");
  expect(owner.querySelectorAll("[role=tooltip]")).toHaveLength(1);
  pointer(content, "pointerout", owner.body);
  expect(owner.querySelector("[role=tooltip]")).toBeNull();
});

function ControlledTooltip(): ReactElement {
  const [open, setOpen] = useState(true);
  return (
    <TooltipHost>
      <TooltipProvider>
        <TooltipAnchor content="受控提示" open={open} onOpenChange={setOpen}>
          <button>导航</button>
        </TooltipAnchor>
      </TooltipProvider>
    </TooltipHost>
  );
}

it.each([false, true])("allows crossing the gap, selecting popup text and leaving immediately (native portal: %s)", async (native) => {
  const iframe = document.createElement("iframe");
  if (native) {
    document.body.append(iframe);
    portalContainer = iframe.contentDocument!.body;
  }
  const [first] = render(true);
  act(() => {
    first!.focus();
  });
  await hover(first!);
  const owner = native ? iframe.contentDocument! : document;
  const content = owner.querySelector<HTMLElement>("[data-native-view-overlay]")!;
  vi.spyOn(first!, "getBoundingClientRect").mockReturnValue(new DOMRect(100, 100, 40, 30));
  vi.spyOn(content, "getBoundingClientRect").mockReturnValue(new DOMRect(60, 60, 120, 30));
  pointer(first!, "pointerout", document.body, 120, 100);
  pointer(document.body, "pointermove", null, 120, 95);
  expect(owner.querySelector("[role=tooltip]")).not.toBeNull();
  pointer(content, "pointermove", null, 120, 75);
  expect(content.className).toContain("select-text");
  pointer(content, "pointerdown", null, 120, 75);
  expect(content.dataset.nativeOverlayInteractive).toBe("true");
  content.tabIndex = -1;
  act(() => {
    content.focus();
  });
  expect(owner.querySelector("[role=tooltip]")).not.toBeNull();
  const selection = owner.getSelection()!;
  const range = owner.createRange();
  range.selectNodeContents(owner.querySelector("[role=tooltip]")!);
  selection.removeAllRanges();
  selection.addRange(range);
  expect(selection.toString()).toContain("复制提示");
  pointer(content, "pointerout", owner.body, 200, 75);
  expect(owner.querySelector("[role=tooltip]")).toBeNull();
});

it("also dismisses controlled navigation hints on window blur", () => {
  act(() => root.render(<ControlledTooltip />));
  expect(document.querySelector("[role=tooltip]")).not.toBeNull();
  act(() => {
    window.dispatchEvent(new FocusEvent("blur"));
  });
  expect(document.querySelector("[role=tooltip]")).toBeNull();
});

it("defaults to non-interactive hints with pointer-events-none and closes immediately on trigger leave", async () => {
  act(() => {
    root.render(
      <TooltipHost>
        <TooltipProvider delayDuration={0}>
          <TooltipAnchor content="工具提示" hideArrow>
            <button>操作</button>
          </TooltipAnchor>
        </TooltipProvider>
      </TooltipHost>,
    );
  });
  const button = mount.querySelector("button")!;
  vi.spyOn(button, "getBoundingClientRect").mockReturnValue(new DOMRect(100, 100, 40, 30));
  await hover(button);
  const popup = document.querySelector<HTMLElement>("[role=tooltip]")!;
  expect(popup.className).toContain("pointer-events-none");
  expect(popup.className).toContain("select-none");
  expect(popup.dataset.nativeOverlayInteractive).toBe("false");
  expect(popup.parentElement?.className).toContain("pointer-events-none");
  expect(popup.querySelector("span")).toBeNull();
  vi.spyOn(popup, "getBoundingClientRect").mockReturnValue(new DOMRect(60, 60, 120, 30));
  pointer(popup, "pointerdown", null, 120, 75);
  expect(popup.dataset.nativeOverlayInteractive).toBe("false");
  pointer(button, "pointerout", document.body, 120, 100);
  expect(document.querySelector("[role=tooltip]")).toBeNull();
});

it("keeps interactive long-path tooltips open while drag-selecting and blocks parent click/contextmenu propagation", async () => {
  const parentClick = vi.fn();
  const parentContextMenu = vi.fn();
  const longPath = "D:\\very\\long\\unbroken\\file-path\\with\\nested\\segments\\component.tsx";
  act(() => {
    root.render(
      <TooltipHost>
        <TooltipProvider delayDuration={0}>
          <div onContextMenu={parentContextMenu}>
            <TooltipAnchor content={longPath} interactive>
              <button onClick={parentClick}>路径</button>
            </TooltipAnchor>
          </div>
        </TooltipProvider>
      </TooltipHost>,
    );
  });
  const button = mount.querySelector("button")!;
  vi.spyOn(button, "getBoundingClientRect").mockReturnValue(new DOMRect(100, 100, 40, 30));
  await hover(button);
  const popup = document.querySelector<HTMLElement>("[role=tooltip]")!;
  expect(popup.className).toContain("select-text");
  expect(popup.className).toContain("cursor-text");
  expect(popup.className).toContain("[overflow-wrap:anywhere]");
  vi.spyOn(popup, "getBoundingClientRect").mockReturnValue(new DOMRect(60, 60, 180, 30));

  pointer(popup, "pointerdown", null, 120, 75, { button: 0, buttons: 1 });
  pointer(popup, "pointerout", document.body, 300, 200, { buttons: 1 });
  pointer(document.body, "pointermove", null, 300, 200, { buttons: 1 });
  expect(document.querySelector("[role=tooltip]")).not.toBeNull();

  pointer(document.body, "pointerup", null, 300, 200, { button: 0, buttons: 0 });
  expect(document.querySelector("[role=tooltip]")).not.toBeNull();

  pointer(popup, "click", null, 120, 75);
  pointer(popup, "dblclick", null, 120, 75);
  pointer(popup, "contextmenu", null, 120, 75);
  expect(parentClick).not.toHaveBeenCalled();
  expect(parentContextMenu).not.toHaveBeenCalled();

  pointer(document.body, "pointermove", null, 300, 200, { buttons: 0 });
  expect(document.querySelector("[role=tooltip]")).toBeNull();
});

it("does not open a tooltip when content is empty, while still supporting lazy onOpenChange content", async () => {
  act(() => {
    root.render(
      <TooltipHost>
        <TooltipProvider delayDuration={0}>
          <TooltipAnchor content="   " interactive>
            <button>空提示</button>
          </TooltipAnchor>
        </TooltipProvider>
      </TooltipHost>,
    );
  });
  const button = mount.querySelector("button")!;
  await hover(button);
  expect(document.querySelector("[role=tooltip]")).toBeNull();
  act(() => button.focus());
  expect(document.querySelector("[role=tooltip]")).toBeNull();

  function LazyTooltip(): ReactElement {
    const [opened, setOpened] = useState(false);
    return (
      <TooltipHost>
        <TooltipProvider delayDuration={0}>
          <TooltipAnchor content={opened ? "延迟加载的提示" : null} onOpenChange={setOpened}>
            <button>懒加载</button>
          </TooltipAnchor>
        </TooltipProvider>
      </TooltipHost>
    );
  }
  act(() => root.render(<LazyTooltip />));
  const lazyButton = mount.querySelector("button")!;
  await hover(lazyButton);
  expect(document.querySelector("[role=tooltip]")?.textContent).toBe("延迟加载的提示");
});

it("delays hover opening and cancels pending timers on leave or pointerdown", async () => {
  vi.useFakeTimers();
  try {
    act(() => {
      root.render(
        <TooltipHost>
          <TooltipProvider delayDuration={0}>
            <TooltipAnchor content="延迟提示" delay={200} interactive={false}>
              <button>按钮</button>
            </TooltipAnchor>
          </TooltipProvider>
        </TooltipHost>,
      );
    });
    const button = mount.querySelector("button")!;
    pointer(button, "pointermove");
    expect(document.querySelector("[role=tooltip]")).toBeNull();
    await act(async () => {
      await vi.advanceTimersByTimeAsync(150);
    });
    expect(document.querySelector("[role=tooltip]")).toBeNull();
    pointer(button, "pointerout", document.body);
    await act(async () => {
      await vi.advanceTimersByTimeAsync(100);
    });
    expect(document.querySelector("[role=tooltip]")).toBeNull();

    pointer(button, "pointermove");
    await act(async () => {
      await vi.advanceTimersByTimeAsync(100);
    });
    pointer(button, "pointerdown");
    await act(async () => {
      await vi.advanceTimersByTimeAsync(200);
    });
    expect(document.querySelector("[role=tooltip]")).toBeNull();

    pointer(button, "pointerout", document.body);
    pointer(button, "pointermove");
    await act(async () => {
      await vi.advanceTimersByTimeAsync(200);
    });
    expect(document.querySelector("[role=tooltip]")?.textContent).toBe("延迟提示");
  } finally {
    vi.useRealTimers();
  }
});
