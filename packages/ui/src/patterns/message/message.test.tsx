// @vitest-environment jsdom
import { LazyMotion, MotionConfig, domMax } from "motion/react";
import { act, type ReactElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { clearMessages, MessageViewport, showMessage } from "./index.js";
import { getMessagesSnapshot } from "./message-store.js";

let root: Root;
let mount: HTMLElement;

function ViewportHarness({ reducedMotion = "always" }: { reducedMotion?: "always" | "user" }): ReactElement {
  return (
    <LazyMotion features={domMax} strict>
      <MotionConfig reducedMotion={reducedMotion}>
        <MessageViewport />
      </MotionConfig>
    </LazyMotion>
  );
}

function dispatchPointer(
  target: Element,
  type: string,
  coords: { clientX: number; clientY: number; pointerId?: number; pointerType?: string },
): void {
  const EventCtor = typeof PointerEvent === "function" ? PointerEvent : MouseEvent;
  const event = new EventCtor(type, {
    bubbles: true,
    button: 0,
    cancelable: true,
    clientX: coords.clientX,
    clientY: coords.clientY,
  });
  Object.defineProperty(event, "pointerId", { value: coords.pointerId ?? 1 });
  Object.defineProperty(event, "pointerType", { value: coords.pointerType ?? "mouse" });
  target.dispatchEvent(event);
}

beforeEach(() => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  vi.stubGlobal("ResizeObserver", class {
    observe(): void {}
    unobserve(): void {}
    disconnect(): void {}
  });
  clearMessages();
  mount = document.createElement("div");
  document.body.append(mount);
  root = createRoot(mount);
});

afterEach(() => {
  clearMessages();
  act(() => root.unmount());
  document.body.replaceChildren();
  vi.useRealTimers();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

async function flush(ms = 20): Promise<void> {
  await act(async () => {
    await Promise.resolve();
    await new Promise((resolve) => setTimeout(resolve, ms));
    await Promise.resolve();
  });
}

async function waitForMessageRemoved(timeoutMs = 1_000): Promise<void> {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    if (document.querySelector('[data-slot="app-message"]') === null) {
      return;
    }
    await flush(25);
  }
}

describe("MessageViewport", () => {
  it("stacks messages with a max limit of 5, deduplicates IDs, and expands on hover", async () => {
    act(() => {
      root.render(<ViewportHarness />);
      for (let i = 1; i <= 6; i += 1) {
        showMessage({ duration: 60_000, id: `m-${i}`, title: `提示 ${i}`, type: "info" });
      }
      showMessage({ duration: 60_000, id: "m-2", title: "提示 2 更新", type: "warning" });
    });
    await flush();

    const stack = document.querySelector<HTMLElement>('[data-slot="app-message-stack"]')!;
    const cards = [...stack.querySelectorAll<HTMLElement>('[data-slot="app-message"]')];
    expect(cards).toHaveLength(5);
    expect(cards[0]?.textContent).toContain("提示 2 更新");
    expect(cards[0]?.getAttribute("data-type")).toBe("warning");

    const slots = [...stack.querySelectorAll<HTMLElement>(".ui-message-slot")];
    expect(slots[0]?.getAttribute("data-stacked")).toBeNull();
    expect(slots[1]?.getAttribute("data-stacked")).toBe("true");
    expect(slots[2]?.getAttribute("data-stacked")).toBe("true");

    act(() => {
      dispatchPointer(stack, "pointerover", { clientX: 0, clientY: 0, pointerType: "mouse" });
    });
    await flush();
    expect(stack.getAttribute("data-expanded")).toBe("true");
  });

  it("toggles widened detail view on click and closes via Escape or close button", async () => {
    act(() => {
      root.render(<ViewportHarness />);
      showMessage({
        description: "详细技术原因：providers.0.apiKey 校验失败",
        duration: 60_000,
        id: "detail-1",
        title: "无法创建会话",
        type: "error",
      });
    });
    await flush();

    const card = document.querySelector<HTMLElement>('[data-slot="app-message"]')!;
    expect(card.getAttribute("data-expandable")).toBe("true");
    expect(card.getAttribute("data-widened")).toBeNull();

    act(() => {
      card.click();
    });
    await flush();
    expect(card.getAttribute("data-widened")).toBe("true");

    act(() => {
      card.dispatchEvent(new KeyboardEvent("keydown", { bubbles: true, cancelable: true, key: "Escape" }));
    });
    expect(getMessagesSnapshot()).toHaveLength(0);
    await waitForMessageRemoved();
    expect(document.querySelector('[data-slot="app-message"]')).toBeNull();
  });

  it("dismisses when swiped left or swiped up via pointer gestures", async () => {
    act(() => {
      root.render(<ViewportHarness />);
      showMessage({ duration: 60_000, id: "swipe-left", title: "左滑关闭我", type: "error" });
    });
    await flush();

    const firstCard = document.querySelector<HTMLElement>('[data-slot="app-message"]')!;
    act(() => {
      dispatchPointer(firstCard, "pointerdown", { clientX: 400, clientY: 80 });
      dispatchPointer(firstCard, "pointermove", { clientX: 250, clientY: 82 });
      dispatchPointer(firstCard, "pointerup", { clientX: 250, clientY: 82 });
    });
    expect(getMessagesSnapshot()).toHaveLength(0);
    await waitForMessageRemoved();
    expect(document.querySelector('[data-slot="app-message"]')).toBeNull();

    act(() => {
      showMessage({ duration: 60_000, id: "swipe-up", title: "上滑关闭我", type: "success" });
    });
    await flush();

    const secondCard = document.querySelector<HTMLElement>('[data-slot="app-message"]')!;
    act(() => {
      dispatchPointer(secondCard, "pointerdown", { clientX: 400, clientY: 120 });
      dispatchPointer(secondCard, "pointermove", { clientX: 402, clientY: 40 });
      dispatchPointer(secondCard, "pointerup", { clientX: 402, clientY: 40 });
    });
    expect(getMessagesSnapshot()).toHaveLength(0);
    await waitForMessageRemoved();
    expect(document.querySelector('[data-slot="app-message"]')).toBeNull();
  });

  it("auto-dismisses after duration and pauses while hovered", async () => {
    vi.useFakeTimers();
    act(() => {
      root.render(<ViewportHarness />);
      showMessage({ duration: 1_500, id: "timer-1", title: "自动消失测试", type: "info" });
    });
    await act(async () => {
      await Promise.resolve();
    });

    const stack = document.querySelector<HTMLElement>('[data-slot="app-message-stack"]')!;
    act(() => {
      dispatchPointer(stack, "pointerover", { clientX: 0, clientY: 0, pointerType: "mouse" });
    });
    await act(async () => {
      await Promise.resolve();
    });
    act(() => {
      vi.advanceTimersByTime(3_000);
    });
    expect(getMessagesSnapshot()).toHaveLength(1);

    act(() => {
      dispatchPointer(stack, "pointerout", { clientX: 0, clientY: 0, pointerType: "mouse" });
    });
    await act(async () => {
      await Promise.resolve();
    });
    act(() => {
      vi.advanceTimersByTime(2_000);
    });
    expect(getMessagesSnapshot()).toHaveLength(0);
  });

  it("allows text selection inside widened message body without initiating swipe dismiss", async () => {
    act(() => {
      root.render(<ViewportHarness />);
      showMessage({
        description: "External buffers are not allowed",
        duration: 60_000,
        id: "selectable-1",
        title: "软件内部发生错误，请重试",
        type: "error",
      });
    });
    await flush();

    const card = document.querySelector<HTMLElement>('[data-slot="app-message"]')!;
    act(() => {
      card.click();
    });
    await flush();
    expect(card.getAttribute("data-widened")).toBe("true");

    const text = card.querySelector<HTMLElement>(".ui-message-text")!;
    act(() => {
      dispatchPointer(text, "pointerdown", { clientX: 200, clientY: 60 });
      dispatchPointer(card, "pointermove", { clientX: 20, clientY: 60 });
      dispatchPointer(card, "pointerup", { clientX: 20, clientY: 60 });
    });
    expect(getMessagesSnapshot()).toHaveLength(1);
  });

  it("resumes auto-dismiss after clicking outside a widened message even when remaining time reached zero", async () => {
    vi.useFakeTimers();
    act(() => {
      root.render(<ViewportHarness />);
      showMessage({
        description: "详细技术原因：模拟超长报错",
        duration: 1_000,
        id: "timer-collapse-1",
        title: "软件内部发生错误，请重试",
        type: "error",
      });
    });
    await act(async () => {
      await Promise.resolve();
    });

    const stack = document.querySelector<HTMLElement>('[data-slot="app-message-stack"]')!;
    const card = document.querySelector<HTMLElement>('[data-slot="app-message"]')!;
    // Advance close to expiry so remaining time reaches 0 during pause cleanup.
    act(() => {
      vi.advanceTimersByTime(950);
      dispatchPointer(stack, "pointerover", { clientX: 0, clientY: 0, pointerType: "mouse" });
      card.click();
    });
    await act(async () => {
      await Promise.resolve();
    });
    expect(card.getAttribute("data-widened")).toBe("true");

    act(() => {
      vi.advanceTimersByTime(10_000);
    });
    expect(getMessagesSnapshot()).toHaveLength(1);

    // Click blank area outside without firing pointerleave on the stack.
    act(() => {
      dispatchPointer(document.body, "pointerdown", { clientX: 10, clientY: 500, pointerType: "mouse" });
    });
    await act(async () => {
      await Promise.resolve();
    });
    expect(card.getAttribute("data-widened")).toBeNull();
    expect(stack.getAttribute("data-expanded")).toBeNull();

    act(() => {
      vi.advanceTimersByTime(500);
    });
    expect(getMessagesSnapshot()).toHaveLength(0);
  });

  it("resets stuck hover state when queue empties so the next message auto-dismisses", async () => {
    vi.useFakeTimers();
    act(() => {
      root.render(<ViewportHarness />);
      showMessage({ duration: 1_200, id: "first-hover", title: "第一条消息", type: "info" });
    });
    await act(async () => {
      await Promise.resolve();
    });

    const stack = document.querySelector<HTMLElement>('[data-slot="app-message-stack"]')!;
    act(() => {
      dispatchPointer(stack, "pointerover", { clientX: 0, clientY: 0, pointerType: "mouse" });
    });
    await act(async () => {
      await Promise.resolve();
    });
    expect(stack.getAttribute("data-expanded")).toBe("true");

    // Close directly while hovered (simulating missing pointerleave on unmount).
    act(() => {
      document.querySelector<HTMLButtonElement>(".ui-message-close")?.click();
    });
    await act(async () => {
      await Promise.resolve();
    });
    expect(getMessagesSnapshot()).toHaveLength(0);

    // Next toast must start unpaused and auto-dismiss on schedule.
    act(() => {
      showMessage({ duration: 1_200, id: "second-auto", title: "第二条消息", type: "info" });
    });
    await act(async () => {
      await Promise.resolve();
    });
    expect(stack.getAttribute("data-expanded")).toBeNull();

    act(() => {
      vi.advanceTimersByTime(1_500);
    });
    expect(getMessagesSnapshot()).toHaveLength(0);
  });
});
