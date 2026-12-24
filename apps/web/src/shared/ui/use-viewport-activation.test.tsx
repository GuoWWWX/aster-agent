// @vitest-environment jsdom
import { act, useRef } from "react";
import { createRoot } from "react-dom/client";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { scheduleViewportWork, useViewportActivation } from "./use-viewport-activation.js";

function Message({ stream = false, history = false }: { stream?: boolean; history?: boolean }) {
  const ref = useRef<HTMLDivElement>(null);
  const ready = useViewportActivation(ref, stream, history);
  return <div ref={ref}>{ready ? "ready" : "pending"}</div>;
}

const callbacks: Array<(visible: boolean) => void> = [];
let root: ReturnType<typeof createRoot>;
beforeEach(() => {
  vi.useFakeTimers();
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  vi.stubGlobal("IntersectionObserver", class {
    constructor(callback: (entries: { isIntersecting: boolean }[]) => void) {
      callbacks.push((visible) => callback([{ isIntersecting: visible }]));
    }
    observe() {}
    disconnect() {}
  });
  root = createRoot(document.body.appendChild(document.createElement("div")));
});

afterEach(() => {
  act(() => root.unmount());
  callbacks.length = 0;
  document.body.replaceChildren();
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

it("only prewarms a nearby history preview for upward scrolling", () => {
  act(() => root.render(<section data-deferred-scroll-root=""><Message history /></section>));
  const stage = document.querySelector("section")!;
  act(() => {
    callbacks[1]!(true);
    stage.dispatchEvent(new WheelEvent("wheel", { deltaY: 60 }));
    vi.advanceTimersByTime(200);
  });
  expect(stage.textContent).toBe("pending");
  act(() => {
    stage.dispatchEvent(new WheelEvent("wheel", { deltaY: -60 }));
    vi.advanceTimersByTime(210);
  });
  expect(stage.textContent).toBe("ready");
});

it("mounts one intersecting message per frame and cancels hidden or stale work", () => {
  act(() => root.render(<section data-deferred-scroll-root=""><Message /><Message /><Message /><Message stream /></section>));
  expect(document.body.textContent).toBe("pendingpendingpendingready");
  act(() => callbacks.forEach((notify) => notify(true)));
  act(() => { vi.advanceTimersToNextFrame(); });
  expect(document.body.textContent).toBe("readypendingpendingready");
  act(() => callbacks[1]!(false));
  act(() => { vi.advanceTimersToNextFrame(); });
  expect(document.body.textContent).toBe("readypendingreadyready");
  act(() => callbacks[1]!(true));
  act(() => root.render(null));
  act(() => callbacks[1]!(true));
  expect(vi.getTimerCount()).toBe(0);
});

it("uses the next frame for the visible tail and cancels a tail that leaves the viewport", () => {
  act(() => root.render(
    <section data-deferred-scroll-root="">
      <Message /><Message /><div data-viewport-priority="high"><Message /></div>
    </section>,
  ));
  act(() => callbacks.forEach(notify => notify(true)));
  act(() => { vi.advanceTimersToNextFrame(); });
  expect(document.body.textContent).toBe("pendingpendingready");
  act(() => { vi.advanceTimersToNextFrame(); });
  expect(document.body.textContent).toBe("readypendingready");

  act(() => root.render(<section data-deferred-scroll-root="" key="other">
    <Message /><div data-viewport-priority="high"><Message /></div>
  </section>));
  act(() => {
    callbacks.at(-2)!(true);
    callbacks.at(-1)!(true);
    callbacks.at(-1)!(false);
    vi.advanceTimersToNextFrame();
  });
  expect(document.body.textContent).toBe("readypending");
});

it("yields to wheel gestures but does not leave messages pending indefinitely", () => {
  act(() => root.render(<section data-deferred-scroll-root=""><Message /></section>));
  act(() => callbacks[0]!(true));
  const scroll = () => {
    window.dispatchEvent(new WheelEvent("wheel", { deltaY: 56 }));
    vi.advanceTimersToNextFrame();
  };
  act(scroll);
  expect(document.body.textContent).toBe("pending");
  for (let index = 0; index < 12; index++) act(scroll);
  expect(document.body.textContent).toBe("ready");
});

it("defers offscreen batches during sidebar scrolling without blocking visible messages", () => {
  const chat = document.body.appendChild(document.createElement("section"));
  const sidebar = document.body.appendChild(document.createElement("aside"));
  const nextPage = vi.fn(), visible = vi.fn();
  scheduleViewportWork(nextPage, chat);
  scheduleViewportWork(visible);
  for (let i = 0; i < 18; i++) {
    sidebar.dispatchEvent(new WheelEvent("wheel", { bubbles: true }));
    vi.advanceTimersToNextFrame();
  }
  expect(visible).toHaveBeenCalledOnce();
  expect(nextPage).not.toHaveBeenCalled();
  chat.dispatchEvent(new WheelEvent("wheel", { bubbles: true }));
  vi.advanceTimersToNextFrame();
  expect(nextPage).toHaveBeenCalledOnce();

  scheduleViewportWork(nextPage, chat);
  sidebar.dispatchEvent(new WheelEvent("wheel", { bubbles: true }));
  vi.advanceTimersByTime(160);
  expect(nextPage).toHaveBeenCalledTimes(2);
  expect(vi.getTimerCount()).toBe(0);
});

it("ignores a queued intersection for a hidden tab and prioritizes the tail on return", () => {
  act(() => root.render(<section data-deferred-scroll-root="" data-viewport-priority="high"><Message /></section>));
  const section = document.querySelector("section")!;
  act(() => {
    callbacks[0]!(true);
    section.dataset.viewportInactive = "";
    vi.advanceTimersToNextFrame();
  });
  expect(section.textContent).toBe("pending");
  delete section.dataset.viewportInactive;
  act(() => {
    callbacks[0]!(true);
    for (let i = 0; i < 4; i++) {
      window.dispatchEvent(new WheelEvent("wheel"));
      vi.advanceTimersToNextFrame();
    }
  });
  expect(section.textContent).toBe("ready");
});
