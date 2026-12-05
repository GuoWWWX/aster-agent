// @vitest-environment jsdom
import { LazyMotion, MotionConfig, domAnimation } from "motion/react";
import { act, useState, type ReactElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { ConfirmDialog, EmptyState, SearchField, SectionCard, Segmented } from "../index.js";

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
