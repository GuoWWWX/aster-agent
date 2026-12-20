// @vitest-environment jsdom
import { act } from "react";
import { createRoot } from "react-dom/client";
import { expect, it, vi } from "vitest";
import { AgentMarkdown } from "./agent-markdown.js";
import * as queue from "./markdown-render-queue.js";
import { renderAgentMarkdownParts } from "./markdown-renderer.js";

it("pauses a static tail until approached, anchors prepends and releases every row for search", async () => {
  vi.useFakeTimers();
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  const mount = document.createElement("div");
  mount.dataset.deferredScrollRoot = "";
  mount.dataset.viewportPriority = "high";
  document.body.append(mount);
  const root = createRoot(mount);
  let intersect = () => {};
  let resize: (height: number) => void = () => {};
  vi.stubGlobal("IntersectionObserver", class {
    constructor(private callback: IntersectionObserverCallback) {}
    observe(target: Element) {
      intersect = () => this.callback([{ target, isIntersecting: true } as IntersectionObserverEntry], {} as IntersectionObserver);
    }
    disconnect() {}
  });
  vi.stubGlobal("ResizeObserver", class {
    constructor(private callback: ResizeObserverCallback) {}
    observe(target: Element) {
      if (!target.classList.contains("agent-markdown")) return;
      resize = height => this.callback([mount, target].map(element => ({
        target: element, contentRect: new DOMRect(0, 0, 400, element === mount ? 300 : height),
        borderBoxSize: [], contentBoxSize: [], devicePixelContentBoxSize: [],
      })), {} as ResizeObserver);
    }
    disconnect() {}
  });
  vi.spyOn(queue, "requestMarkdown").mockImplementation((input, receive) => {
    // A real workspace adds an empty file-preview mount to the final paragraph.
    const preview: typeof input = [...input];
    preview[1] = true;
    receive(Array.from(renderAgentMarkdownParts(...preview)));
    return () => {};
  });
  const frame = () => act(() => { vi.advanceTimersToNextFrame(); });
  const rows = () => mount.querySelectorAll("tbody tr");
  try {
    const content = "| ID | Description |\n|---|---|\n" + Array.from({ length: 200 }, (_, i) => `| ${i} | warehouse inventory |`).join("\n") + "\n\nTail";
    act(() => root.render(<AgentMarkdown content={content} />));
    act(intersect);
    frame();
    frame();
    const initial = rows().length;
    expect(initial).toBeGreaterThan(0);
    const stable = mount.querySelector("tbody tr:last-child");
    mount.dataset.viewportInactive = "";
    for (let i = 0; i < 30; i++) frame();
    expect(rows()).toHaveLength(initial);
    expect(mount.textContent).toContain("Tail");
    expect(mount.querySelector("[data-html-file-preview-slot]")).not.toBeNull();
    await act(async () => { delete mount.dataset.viewportInactive; await Promise.resolve(); });
    resize(1000);
    frame();
    const count = rows().length;
    const last = mount.querySelector("tbody tr:last-child");
    expect(count).toBeGreaterThan(initial);
    expect(last).toBe(stable);
    expect(last?.textContent).toContain("199");
    expect(count).toBeLessThan(200);
    delete mount.dataset.viewportPriority;
    frame();
    expect(rows()).toHaveLength(count);
    expect(mount.querySelector("[data-markdown-pending]")).toBeNull();
    mount.scrollTop = 400;
    act(intersect);
    frame();
    resize(1600);
    expect(mount.scrollTop).toBe(1000);
    expect(rows().length).toBeGreaterThan(count);
    frame();
    await act(async () => { mount.dataset.revealHistory = ""; await Promise.resolve(); });
    for (let i = 0; i < 30; i++) frame();
    expect(rows()).toHaveLength(200);
    expect(mount.querySelector("tbody tr:last-child")).toBe(last);
    expect(mount.querySelector<HTMLButtonElement>('[data-action="copy-table"]')?.disabled).toBe(false);
  } finally {
    act(() => root.unmount());
    mount.remove();
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
    vi.useRealTimers();
  }
});
