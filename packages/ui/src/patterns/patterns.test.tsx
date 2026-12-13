// @vitest-environment jsdom
import { LazyMotion, MotionConfig, domAnimation } from "motion/react";
import { act, useRef, useState, type ReactElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import {
  CollapsibleSection,
  ConfirmDialog,
  EmptyState,
  SearchField,
  SectionCard,
  Segmented,
  SlidingActiveIndicator,
} from "../index.js";

let root: Root;
let mount: HTMLElement;

beforeEach(() => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  vi.stubGlobal("ResizeObserver", class { observe(): void {} unobserve(): void {} disconnect(): void {} });
  mount = document.createElement("div");
  document.body.append(mount);
  root = createRoot(mount);
});

afterEach(() => {
  act(() => root.unmount());
  document.body.replaceChildren();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

async function flush(): Promise<void> {
  await act(async () => {
    await new Promise((resolve) => setTimeout(resolve, 0));
  });
}

describe("patterns", () => {
  it("renders and switches Segmented inside LazyMotion strict mode without runtime error", () => {
    vi.spyOn(HTMLElement.prototype, "offsetWidth", "get").mockReturnValue(64);
    vi.spyOn(HTMLElement.prototype, "offsetLeft", "get").mockImplementation(function (this: HTMLElement) {
      return this.textContent === "本周" ? 68 : 2;
    });

    const onChange = vi.fn();
    function SegmentedHarness(): ReactElement {
      const [value, setValue] = useState<"day" | "week" | "locked">("day");
      return (
        <LazyMotion features={domAnimation} strict>
          <MotionConfig reducedMotion="user">
            <Segmented
              ariaLabel="时间范围"
              value={value}
              fullWidth
              size="md"
              options={[
                { value: "day", label: "今日" },
                { value: "week", label: "本周" },
                { value: "locked", label: "锁定", disabled: true },
              ]}
              onChange={(next) => {
                setValue(next);
                onChange(next);
              }}
            />
          </MotionConfig>
        </LazyMotion>
      );
    }

    act(() => {
      root.render(<SegmentedHarness />);
    });

    const group = mount.querySelector<HTMLElement>('[role="group"][aria-label="时间范围"]')!;
    expect(group.style.gridTemplateColumns).toBe("repeat(3, minmax(0, 1fr))");
    expect(group.querySelector('span[aria-hidden="true"]')).not.toBeNull();

    const buttons = [...group.querySelectorAll("button")];
    expect(buttons[0]?.getAttribute("aria-pressed")).toBe("true");
    expect(buttons[1]?.getAttribute("aria-pressed")).toBe("false");
    expect(buttons[2]?.disabled).toBe(true);

    act(() => {
      buttons[0]?.click();
      buttons[2]?.click();
    });
    expect(onChange).not.toHaveBeenCalled();

    act(() => {
      buttons[1]?.click();
    });
    expect(onChange).toHaveBeenCalledExactlyOnceWith("week");
    expect(buttons[0]?.getAttribute("aria-pressed")).toBe("false");
    expect(buttons[1]?.getAttribute("aria-pressed")).toBe("true");
  });

  it("renders and updates SlidingActiveIndicator inside LazyMotion strict mode", () => {
    const deliveries: Array<() => void> = [];
    vi.stubGlobal("ResizeObserver", class {
      constructor(notify: () => void) { deliveries.push(notify); }
      observe(): void {}
      disconnect(): void {}
    });
    const width = vi.spyOn(HTMLElement.prototype, "offsetWidth", "get").mockReturnValue(120);
    vi.spyOn(HTMLElement.prototype, "offsetHeight", "get").mockReturnValue(32);
    vi.spyOn(HTMLElement.prototype, "getBoundingClientRect").mockImplementation(function (this: HTMLElement) {
      if (this.dataset.navId === "b") {
        return { bottom: 72, height: 32, left: 4, right: 124, top: 40, width: 120, x: 4, y: 40 } as DOMRect;
      }
      if (this.dataset.navId === "a") {
        return { bottom: 36, height: 32, left: 4, right: 124, top: 4, width: 120, x: 4, y: 4 } as DOMRect;
      }
      return { bottom: 100, height: 100, left: 0, right: 200, top: 0, width: 200, x: 0, y: 0 } as DOMRect;
    });

    function SlidingHarness(): ReactElement {
      const containerRef = useRef<HTMLDivElement>(null);
      const [activeId, setActiveId] = useState<string | null>("a");
      return (
        <LazyMotion features={domAnimation} strict>
          <MotionConfig reducedMotion="user">
            <div ref={containerRef} style={{ position: "relative" }}>
              <SlidingActiveIndicator
                activeKey={activeId}
                containerRef={containerRef}
                targetSelector='button[data-active="true"]'
              />
              <button
                data-active={activeId === "a"}
                data-nav-id="a"
                type="button"
                onClick={() => setActiveId("a")}
              >
                Item A
              </button>
              <button
                data-active={activeId === "b"}
                data-nav-id="b"
                type="button"
                onClick={() => setActiveId("b")}
              >
                Item B
              </button>
              <button
                data-nav-id="clear"
                type="button"
                onClick={() => setActiveId(null)}
              >
                Clear
              </button>
            </div>
          </MotionConfig>
        </LazyMotion>
      );
    }

    act(() => {
      root.render(<SlidingHarness />);
    });

    const indicator = mount.querySelector<HTMLElement>('[data-slot="sliding-active-indicator"]');
    expect(indicator).not.toBeNull();
    const container = indicator?.parentElement;
    expect(container?.getAttribute("data-sliding-indicator")).toBe("active");

    width.mockClear();
    const triggerTransition = (propertyName: string) => {
      const event = new Event("transitionend", { bubbles: true });
      Object.defineProperty(event, "propertyName", { value: propertyName });
      mount.querySelector('[data-nav-id="a"]')!.dispatchEvent(event);
    };
    act(() => {
      triggerTransition("opacity");
      triggerTransition("background-color");
      triggerTransition("transform");
    });
    expect(width).not.toHaveBeenCalled();
    act(() => triggerTransition("grid-template-rows"));
    expect(width).toHaveBeenCalled();
    width.mockClear();
    const previous = deliveries.at(-1)!;
    act(() => {
      mount.querySelector<HTMLButtonElement>('button[data-nav-id="b"]')?.click();
    });
    act(previous);
    expect(width).not.toHaveBeenCalled();
    act(deliveries.at(-1)!);
    expect(width).toHaveBeenCalled();
    expect(mount.querySelector('[data-slot="sliding-active-indicator"]')).not.toBeNull();
    expect(container?.getAttribute("data-sliding-indicator")).toBe("active");

    act(() => {
      mount.querySelector<HTMLButtonElement>('button[data-nav-id="clear"]')?.click();
    });
    expect(mount.querySelector('[data-slot="sliding-active-indicator"]')).toBeNull();
    expect(container?.getAttribute("data-sliding-indicator")).toBeNull();
  });

  it("hides SlidingActiveIndicator immediately inside a closed CollapsibleSection and picks a visible fallback candidate", async () => {
    const originalGetAnimationsDescriptor = Object.getOwnPropertyDescriptor(
      Element.prototype,
      "getAnimations",
    );
    Object.defineProperty(Element.prototype, "getAnimations", {
      configurable: true,
      value: () => [],
    });
    vi.spyOn(HTMLElement.prototype, "offsetWidth", "get").mockReturnValue(120);
    vi.spyOn(HTMLElement.prototype, "offsetHeight", "get").mockReturnValue(32);
    vi.spyOn(HTMLElement.prototype, "getBoundingClientRect").mockImplementation(function (this: HTMLElement) {
      if (this.dataset.navId === "fallback") {
        return { bottom: 112, height: 32, left: 4, right: 124, top: 80, width: 120, x: 4, y: 80 } as DOMRect;
      }
      if (this.dataset.navId === "nested") {
        return { bottom: 36, height: 32, left: 4, right: 124, top: 4, width: 120, x: 4, y: 4 } as DOMRect;
      }
      return { bottom: 160, height: 160, left: 0, right: 200, top: 0, width: 200, x: 0, y: 0 } as DOMRect;
    });

    function CollapsibleHarness(): ReactElement {
      const containerRef = useRef<HTMLDivElement>(null);
      const [open, setOpen] = useState(true);
      const [showFallback, setShowFallback] = useState(false);
      return (
        <LazyMotion features={domAnimation} strict>
          <MotionConfig reducedMotion="user">
            <div ref={containerRef} style={{ position: "relative" }}>
              <SlidingActiveIndicator
                activeKey="item-1"
                containerRef={containerRef}
                layoutKey={`${open}:${showFallback}`}
                targetSelector='button[data-active="true"]'
              />
              <CollapsibleSection open={open} keepMounted>
                <button data-active="true" data-nav-id="nested" type="button">
                  Nested Item
                </button>
              </CollapsibleSection>
              {showFallback ? (
                <button data-active="true" data-nav-id="fallback" type="button">
                  Fallback Item
                </button>
              ) : null}
              <button data-nav-id="toggle-open" type="button" onClick={() => setOpen((current) => !current)}>
                Toggle
              </button>
              <button data-nav-id="toggle-fallback" type="button" onClick={() => setShowFallback(true)}>
                Show Fallback
              </button>
            </div>
          </MotionConfig>
        </LazyMotion>
      );
    }

    try {
      act(() => {
        root.render(<CollapsibleHarness />);
      });

      const container = mount.querySelector<HTMLElement>('button[data-nav-id="toggle-open"]')?.parentElement;
      expect(mount.querySelector('[data-slot="sliding-active-indicator"]')).not.toBeNull();
      expect(container?.getAttribute("data-sliding-indicator")).toBe("active");

      act(() => {
        mount.querySelector<HTMLButtonElement>('button[data-nav-id="toggle-open"]')?.click();
      });
      expect(mount.querySelector('[data-slot="sliding-active-indicator"]')).toBeNull();
      expect(container?.getAttribute("data-sliding-indicator")).toBeNull();

      act(() => {
        mount.querySelector<HTMLButtonElement>('button[data-nav-id="toggle-open"]')?.click();
      });
      expect(mount.querySelector('[data-slot="sliding-active-indicator"]')).not.toBeNull();
      expect(container?.getAttribute("data-sliding-indicator")).toBe("active");

      act(() => {
        mount.querySelector<HTMLButtonElement>('button[data-nav-id="toggle-fallback"]')?.click();
        mount.querySelector<HTMLButtonElement>('button[data-nav-id="toggle-open"]')?.click();
      });
      await flush();
      await act(async () => {
        await new Promise((resolve) => setTimeout(resolve, 30));
      });
      const fallbackIndicator = mount.querySelector<HTMLElement>('[data-slot="sliding-active-indicator"]');
      expect(fallbackIndicator).not.toBeNull();
      expect(container?.getAttribute("data-sliding-indicator")).toBe("active");
      expect(fallbackIndicator?.style.transform).toContain("80px");
    } finally {
      if (originalGetAnimationsDescriptor === undefined) {
        Reflect.deleteProperty(Element.prototype, "getAnimations");
      } else {
        Object.defineProperty(Element.prototype, "getAnimations", originalGetAnimationsDescriptor);
      }
    }
  });

  it("renders SearchField value and clears it via the clear button", () => {
    const onValueChange = vi.fn();
    function SearchHarness(): ReactElement {
      const [value, setValue] = useState("");
      return (
        <SearchField
          value={value}
          clearLabel="清除"
          placeholder="搜索会话"
          onValueChange={(next) => {
            setValue(next);
            onValueChange(next);
          }}
        />
      );
    }

    act(() => {
      root.render(<SearchHarness />);
    });

    const input = mount.querySelector<HTMLInputElement>('input[type="search"]')!;
    expect(input.placeholder).toBe("搜索会话");
    expect(mount.querySelector('button[aria-label="清除"]')).toBeNull();

    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")?.set?.call(input, "agent");
    act(() => {
      input.dispatchEvent(new Event("input", { bubbles: true }));
    });
    expect(onValueChange).toHaveBeenLastCalledWith("agent");

    const clearButton = mount.querySelector<HTMLButtonElement>('button[aria-label="清除"]')!;
    expect(clearButton).not.toBeNull();

    act(() => {
      clearButton.click();
    });
    expect(onValueChange).toHaveBeenLastCalledWith("");
    expect(input.value).toBe("");
    expect(mount.querySelector('button[aria-label="清除"]')).toBeNull();
  });

  it("renders EmptyState and SectionCard slots", () => {
    act(() => {
      root.render(
        <div>
          <EmptyState
            compact
            icon={<span data-testid="empty-icon">!</span>}
            title="暂无数据"
            description="请先创建一个项目"
            action={<button type="button">新建</button>}
          />
          <SectionCard
            title="常规设置"
            description="调整基础偏好"
            icon={<span data-testid="section-icon">*</span>}
            action={<button type="button">重置</button>}
          >
            <div>设置正文</div>
          </SectionCard>
        </div>,
      );
    });

    const empty = mount.querySelector<HTMLElement>('[data-slot="empty-state"]')!;
    expect(empty.className).toContain("px-4 py-5");
    expect(empty.textContent).toContain("暂无数据");
    expect(empty.textContent).toContain("请先创建一个项目");
    expect(empty.querySelector('[data-testid="empty-icon"]')).not.toBeNull();

    const section = mount.querySelector<HTMLElement>('[data-slot="section-card"]')!;
    expect(section.textContent).toContain("常规设置");
    expect(section.textContent).toContain("调整基础偏好");
    expect(section.textContent).toContain("设置正文");
    expect(section.querySelector('[data-testid="section-icon"]')).not.toBeNull();
    expect(section.querySelector("button")?.textContent).toBe("重置");
  });

  it("enforces ConfirmDialog async busy lock and destructive tone", async () => {
    let resolveConfirm: (() => void) | undefined;
    const onOpenChange = vi.fn();

    function ConfirmHarness(): ReactElement {
      const [open, setOpen] = useState(true);
      const [busy, setBusy] = useState(false);

      return (
        <ConfirmDialog
          open={open}
          onOpenChange={(next) => {
            setOpen(next);
            onOpenChange(next);
          }}
          title="删除会话"
          description="删除后无法恢复"
          confirmLabel="确认删除"
          cancelLabel="返回"
          tone="destructive"
          busy={busy}
          onConfirm={async () => {
            setBusy(true);
            await new Promise<void>((resolve) => {
              resolveConfirm = resolve;
            });
            setBusy(false);
            setOpen(false);
          }}
        >
          <div>附加确认信息</div>
        </ConfirmDialog>
      );
    }

    act(() => {
      root.render(<ConfirmHarness />);
    });
    await flush();

    const dialog = document.querySelector<HTMLElement>('[data-slot="dialog-content"]')!;
    expect(dialog.textContent).toContain("删除会话");
    expect(dialog.textContent).toContain("删除后无法恢复");
    expect(dialog.textContent).toContain("附加确认信息");

    const buttons = [...dialog.querySelectorAll("button")];
    const cancelButton = buttons[0]!;
    const confirmButton = buttons[1]!;
    expect(cancelButton.textContent).toBe("返回");
    expect(confirmButton.textContent).toBe("确认删除");
    expect(confirmButton.className).toContain("bg-[var(--app-destructive)]");

    act(() => {
      confirmButton.click();
    });
    await flush();

    expect(cancelButton.disabled).toBe(true);
    expect(confirmButton.disabled).toBe(true);
    expect(confirmButton.querySelector(".app-spinner")).not.toBeNull();

    act(() => {
      cancelButton.click();
      dialog.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true, cancelable: true }));
    });
    await flush();
    expect(onOpenChange).not.toHaveBeenCalledWith(false);
    expect(document.querySelector('[data-slot="dialog-content"]')).not.toBeNull();

    act(() => {
      resolveConfirm?.();
    });
    await flush();
    expect(document.querySelector('[data-slot="dialog-content"]')).toBeNull();
  });
});
