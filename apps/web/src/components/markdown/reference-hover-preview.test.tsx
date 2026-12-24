// @vitest-environment jsdom
import { act, createElement, createRef } from "react";
import { createRoot } from "react-dom/client";
import { afterEach, describe, expect, it, vi } from "vitest";
import {
  buildCodePreviewSlice,
  ReferenceHoverPreview,
  splitHighlightedHtmlLines,
  type LoadedReferenceHoverPreview,
} from "./reference-hover-preview.js";

afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
  document.body.replaceChildren();
});

describe("ReferenceHoverPreview helpers and interactions", () => {
  it.each([
    { fragment: "#L5-17", isDark: false },
    { startLine: 5, endLine: 17, isDark: true },
  ])("renders the Markdown excerpt and copies only the referenced lines ($isDark)", async (range) => {
    vi.useFakeTimers();
    vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
    const writeText = vi.fn().mockResolvedValue(undefined);
    vi.stubGlobal("navigator", { clipboard: { writeText } });
    const snippet = [
      "## 交换机升级", "", "> 当前状态：已恢复", "", "### 问题情况", "", "检查 `HTTPS` 配置。", "",
      "- **处置措施**：验证[升级包](./upgrade)", "", "| 设备 | 状态 |", "| --- | --- |", "| 01 | 已恢复 |",
    ].join("\n");
    const loaded = {
      path: "记录.md", title: "记录", isMarkdown: true,
      content: ["上文", "", "其他章节", "", snippet, "下文"].join("\n").replaceAll("\n", "\r\n"),
      ...range,
    };
    const onOpen = vi.fn();
    const host = document.createElement("div");
    const anchor = document.createElement("a");
    anchor.dataset.fileRefHref = "记录.md#L5-17";
    host.append(anchor);
    document.body.append(host);
    const root = createRoot(document.createElement("div"));
    try {
      act(() => root.render(createElement(ReferenceHoverPreview, {
        containerRef: { current: host }, enabled: true, isDark: range.isDark, load: () => Promise.resolve(loaded), onOpen,
      })));
      await act(async () => {
        anchor.dispatchEvent(new Event("pointerover", { bubbles: true }));
        vi.advanceTimersByTime(420);
        await Promise.resolve();
      });
      const popover = document.querySelector<HTMLElement>("[data-reference-preview]")!;
      expect(popover.querySelector(".agent-reference-preview__badge")?.textContent).toBe("#L5-17");
      expect(popover.querySelector("h2")?.textContent).toBe("交换机升级");
      expect(popover.querySelector("blockquote")?.textContent).toContain("当前状态");
      expect(popover.querySelector("li strong")?.textContent).toBe("处置措施");
      expect(popover.querySelector("code")?.textContent).toBe("HTTPS");
      expect(popover.querySelector("tbody td")?.textContent).toBe("01");
      expect(popover.querySelector(".agent-reference-preview__code-line, .cm-editor")).toBeNull();
      expect(popover.textContent).not.toMatch(/上文|其他章节|下文|## |\*\*|\.\/upgrade/u);
      await act(async () => {
        popover.querySelector<HTMLButtonElement>("[aria-label='复制引用片段']")?.click();
        await Promise.resolve();
      });
      expect(writeText).toHaveBeenCalledWith(snippet);
      act(() => popover.querySelector<HTMLButtonElement>("[aria-label='在右侧栏打开并定位']")?.click());
      expect(onOpen).toHaveBeenCalledWith({ href: anchor.dataset.fileRefHref }, loaded);
    } finally {
      act(() => root.unmount());
    }
  });

  it("balances multiline highlight spans across individual line fragments", () => {
    const html = `<span class="hljs-comment">/* header\n * middle\n */</span>\n<span class="hljs-keyword">const</span> x = <span class="hljs-number">1</span>;`;
    expect(splitHighlightedHtmlLines(html)).toEqual([
      `<span class="hljs-comment">/* header</span>`,
      `<span class="hljs-comment"> * middle</span>`,
      `<span class="hljs-comment"> */</span>`,
      `<span class="hljs-keyword">const</span> x = <span class="hljs-number">1</span>;`,
    ]);
  });

  it("builds a +-2 line context window with highlighted lines and caps long whole-file views", () => {
    const content = Array.from({ length: 60 }, (_, idx) => `const line${idx + 1} = ${idx + 1};`).join("\n");
    const targeted = buildCodePreviewSlice({
      path: "src/demo.ts",
      title: "demo.ts",
      content,
      isMarkdown: false,
      startLine: 10,
      endLine: 12,
    });
    expect(targeted.lines.map((line) => line.lineNumber)).toEqual([8, 9, 10, 11, 12, 13, 14]);
    expect(targeted.lines.filter((line) => line.highlighted).map((line) => line.lineNumber)).toEqual([10, 11, 12]);
    expect(targeted.rawSnippet).toBe("const line10 = 10;\nconst line11 = 11;\nconst line12 = 12;");

    const wholeFile = buildCodePreviewSlice({
      path: "src/demo.ts",
      title: "demo.ts",
      content,
      isMarkdown: false,
    });
    expect(wholeFile.lines).toHaveLength(40);
    expect(wholeFile.hiddenTailLines).toBe(20);
  });

  it("opens after hover delay, keeps alive when moving onto popover, copies, jumps, and dismisses on Escape", async () => {
    vi.useFakeTimers();
    vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
    const writeText = vi.fn().mockResolvedValue(undefined);
    vi.stubGlobal("navigator", { clipboard: { writeText } });

    const containerRef = createRef<HTMLDivElement>();
    const onOpen = vi.fn();
    const loaded: LoadedReferenceHoverPreview = {
      path: "src/run_step.py",
      title: "run_step.py",
      content: ["def a():", "    return 1", "def b():", "    return 2"].join("\n"),
      isMarkdown: false,
      startLine: 2,
      endLine: 3,
    };
    const load = vi.fn().mockResolvedValue(loaded);

    const host = document.createElement("div");
    const anchor = document.createElement("a");
    anchor.href = "src/run_step.py#L2-3";
    anchor.dataset.fileRefHref = "src/run_step.py#L2-3";
    anchor.textContent = "run_step.py";
    host.append(anchor);
    document.body.append(host);

    const mount = document.createElement("div");
    document.body.append(mount);
    const root = createRoot(mount);

    try {
      containerRef.current = host;
      act(() => {
        root.render(
          createElement(ReferenceHoverPreview, {
            containerRef,
            enabled: true,
            isDark: false,
            load,
            onOpen,
          }),
        );
      });

      act(() => {
        anchor.dispatchEvent(new Event("pointerover", { bubbles: true }));
      });
      expect(document.querySelector("[data-reference-preview]")).toBeNull();

      await act(async () => {
        vi.advanceTimersByTime(420);
        await Promise.resolve();
      });

      const popover = document.querySelector<HTMLElement>("[data-reference-preview]")!;
      expect(popover).not.toBeNull();
      expect(popover.querySelectorAll(".agent-reference-preview__code-line[data-highlighted='true']")).toHaveLength(2);

      // Move pointer off anchor onto popover before close timeout elapses.
      act(() => {
        const outEvent = new Event("pointerout", { bubbles: true }) as PointerEvent;
        Object.defineProperty(outEvent, "relatedTarget", { value: document.body });
        anchor.dispatchEvent(outEvent);
        vi.advanceTimersByTime(200);
        popover.dispatchEvent(new MouseEvent("pointerover", { bubbles: true }));
        vi.advanceTimersByTime(400);
      });
      expect(document.querySelector("[data-reference-preview]")).not.toBeNull();

      await act(async () => {
        popover.querySelector<HTMLButtonElement>("button[aria-label='复制引用片段']")?.click();
        await Promise.resolve();
      });
      expect(writeText).toHaveBeenCalledWith("    return 1\ndef b():");

      act(() => {
        popover.querySelector<HTMLButtonElement>("button[aria-label='在右侧栏打开并定位']")?.click();
      });
      expect(onOpen).toHaveBeenCalledWith({ href: "src/run_step.py#L2-3", label: "run_step.py" }, loaded);
      expect(document.querySelector("[data-reference-preview]")).toBeNull();

      // Re-open and test Escape dismissal.
      await act(async () => {
        anchor.dispatchEvent(new Event("pointerover", { bubbles: true }));
        vi.advanceTimersByTime(420);
        await Promise.resolve();
      });
      expect(document.querySelector("[data-reference-preview]")).not.toBeNull();
      act(() => {
        document.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape" }));
      });
      expect(document.querySelector("[data-reference-preview]")).toBeNull();
    } finally {
      act(() => root.unmount());
      host.remove();
      mount.remove();
    }
  });

  it("glides the existing popover across sibling file links without unmounting", async () => {
    vi.useFakeTimers();
    vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);

    const containerRef = createRef<HTMLDivElement>();
    const load = vi.fn((target: { href: string }) => Promise.resolve({
      path: target.href.split("#")[0]!,
      title: target.href,
      content: target.href.includes("first") ? "const first = 1;" : "const second = 2;",
      isMarkdown: false,
      startLine: 1,
      endLine: 1,
    }));

    const host = document.createElement("div");
    const first = document.createElement("a");
    first.href = "src/first.ts#L1";
    first.dataset.fileRefHref = "src/first.ts#L1";
    first.textContent = "first.ts";
    vi.spyOn(first, "getBoundingClientRect").mockReturnValue(new DOMRect(40, 80, 70, 22));

    const second = document.createElement("a");
    second.href = "src/second.ts#L1";
    second.dataset.fileRefHref = "src/second.ts#L1";
    second.textContent = "second.ts";
    vi.spyOn(second, "getBoundingClientRect").mockReturnValue(new DOMRect(260, 140, 80, 22));

    host.append(first, second);
    document.body.append(host);

    const mount = document.createElement("div");
    document.body.append(mount);
    const root = createRoot(mount);

    try {
      containerRef.current = host;
      act(() => {
        root.render(createElement(ReferenceHoverPreview, { containerRef, enabled: true, isDark: true, load }));
      });

      await act(async () => {
        first.dispatchEvent(new Event("pointerover", { bubbles: true }));
        vi.advanceTimersByTime(420);
        await Promise.resolve();
      });

      const popover = document.querySelector<HTMLElement>("[data-reference-preview]")!;
      expect(popover).not.toBeNull();
      const firstTransform = popover.style.transform;
      expect(firstTransform).toContain("translate3d(40px");

      await act(async () => {
        const outEvent = new Event("pointerout", { bubbles: true }) as PointerEvent;
        Object.defineProperty(outEvent, "relatedTarget", { value: second });
        first.dispatchEvent(outEvent);
        second.dispatchEvent(new Event("pointerover", { bubbles: true }));
        vi.advanceTimersByTime(100);
        await Promise.resolve();
      });

      expect(document.querySelector("[data-reference-preview]")).toBe(popover);
      expect(popover.dataset.motion).toBe("ready");
      expect(popover.style.transform).not.toBe(firstTransform);
      expect(popover.style.transform).toContain("translate3d(260px");
      expect(popover.textContent).toContain("const second = 2;");
    } finally {
      act(() => root.unmount());
      host.remove();
      mount.remove();
    }
  });
});
