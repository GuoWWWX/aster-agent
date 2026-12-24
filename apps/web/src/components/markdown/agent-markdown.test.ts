// @vitest-environment jsdom

import { act, createElement, Fragment } from "react";
import { createRoot } from "react-dom/client";
import { afterEach, describe, expect, it, vi } from "vitest";

import { MediaPreviewDialogHost } from "../media/image-viewer.js";
import { TooltipProvider } from "@agent/ui";
import { MockAgentClient } from "@agent/client";
import { useWorkbenchUiStore } from "../../stores/workbench-ui-store.js";
import { AgentMarkdown, AgentMarkdownWorkspaceScope, renderAgentMarkdown } from "./agent-markdown.js";
import { renderAgentMarkdownParts } from "./markdown-renderer.js";
import * as queue from "./markdown-render-queue.js";
import { clearExternalLinkFaviconCache } from "./external-link.js";
import agentMarkdownStyles from "./agent-markdown.css?inline";
import workspaceContentStyles from "../../features/chat/workspace-content.css?inline";

afterEach(() => {
  clearExternalLinkFaviconCache();
  useWorkbenchUiStore.setState({ sideBrowserUrlRequest: null });
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
  document.head.querySelectorAll("style[data-test-markdown-style]").forEach((node) => node.remove());
  document.body.replaceChildren();
});

describe("AgentMarkdown", () => {
  it("renders active references as inline controls while preserving code and existing links", () => {
    vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
    const container = document.createElement("div"); document.body.append(container); const root = createRoot(container); const open = vi.fn();
    const content = "@测试工程师 请验收 **这份代码**。`@测试工程师` [@测试工程师](https://example.test)\n\n```text\n@测试工程师\n```";
    act(() => root.render(createElement(AgentMarkdown, { content, inlineReferences: [{ label: "@测试工程师", content: createElement("button", { onClick: open }, "头像 测试工程师") }] })));
    expect(container.querySelectorAll('[data-message-reference]')).toHaveLength(1);
    expect(container.querySelector("strong")?.textContent).toBe("这份代码");
    expect(container.querySelector("code")?.textContent).toBe("@测试工程师");
    act(() => container.querySelector<HTMLButtonElement>('[data-message-reference] button')!.click()); expect(open).toHaveBeenCalledOnce();
    act(() => root.unmount()); container.remove(); vi.unstubAllGlobals();
  });
  it("opens workspace file links through the editor callback while preserving external navigation", () => {
    vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
    const onOpenFile = vi.fn();
    const container = document.createElement("div"); document.body.append(container);
    const root = createRoot(container);
    act(() => root.render(createElement(AgentMarkdownWorkspaceScope, {
      onOpenFile,
      children: createElement(AgentMarkdown, { content: "[Java](QuickSortDegenerate.java) [Python](./quicksort_degenerate.py#L12) [JS](src/../quicksort-degenerate.js) [Web](https://example.com/docs)" }),
    })));
    const links = [...container.querySelectorAll("a")];
    expect(links).toHaveLength(4);
    for (const link of links.slice(0, 3)) {
      const click = new MouseEvent("click", { bubbles: true, cancelable: true });
      act(() => { link.dispatchEvent(click); });
      expect(click.defaultPrevented).toBe(true);
    }
    expect(onOpenFile.mock.calls).toEqual([
      ["QuickSortDegenerate.java"],
      ["quicksort_degenerate.py", { endLine: 12, fragment: "#L12", startLine: 12 }],
      ["quicksort-degenerate.js"],
    ]);
    const external = links[3]!;
    expect(external.getAttribute("target")).toBe("_blank");
    expect(external.getAttribute("href")).toBe("https://example.com/docs");
    expect(external.classList.contains("agent-markdown__external-link")).toBe(true);
    expect(external.dataset.externalHref).toBe("https://example.com/docs");
    act(() => root.unmount()); container.remove(); vi.unstubAllGlobals();
  });
  it("virtualizes large non-HTML blocks and copies the complete escaped source", async () => {
    vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
    const writeText = vi.fn().mockResolvedValue(undefined);
    vi.stubGlobal("navigator", { clipboard: { writeText } });
    const container = document.createElement("div"); document.body.append(container);
    const root = createRoot(container);
    const source = 'console.log("<script>原文</script>");\n'.repeat(1000);
    await act(async () => { root.render(createElement(AgentMarkdown, { content: "```javascript\n" + source + "```" })); await Promise.resolve(); });
    expect(container.querySelector(".cm-editor")).not.toBeNull();
    await act(async () => {
      await vi.waitFor(() => expect(container.querySelector(".cm-line span[class]")).not.toBeNull());
    });
    expect(container.querySelector("script")).toBeNull();
    await act(async () => { container.querySelector<HTMLButtonElement>("[data-action='copy-code']")?.click(); await Promise.resolve(); });
    expect(writeText).toHaveBeenCalledWith(source);
    act(() => root.unmount()); container.remove(); vi.unstubAllGlobals();
  });
  it("holds a large code slot open while CodeMirror creates its wrapper", () => {
    const style = document.createElement("style");
    style.setAttribute("data-test-markdown-style", "true");
    style.textContent = agentMarkdownStyles.replaceAll("var(--app-code-block-max-height)", "520px");
    document.head.append(style);
    const host = document.createElement("div");
    host.className = "agent-markdown";
    host.innerHTML = renderAgentMarkdown("~~~ts\n" + "const a = 1;\n".repeat(500) + "~~~", false, true);
    document.body.append(host);
    const slot = host.querySelector<HTMLElement>("[data-code-source-slot]")!;
    expect(getComputedStyle(slot).minHeight).toBe("520px");
    slot.innerHTML = '<div data-virtual-code-source><div class="cm-editor"></div></div>';
    expect(getComputedStyle(slot).minHeight).toBe("520px");
    slot.querySelector(".cm-editor")!.append(Object.assign(document.createElement("div"), { className: "cm-content" }));
    expect(getComputedStyle(slot).minHeight).not.toBe("520px");
  });
  it("uses a separate header, terminal command colors and copies only original code", async () => {
    vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
    const writeText = vi.fn().mockResolvedValue(undefined);
    vi.stubGlobal("navigator", { clipboard: { writeText } });
    const container = document.createElement("div"); document.body.append(container);
    const root = createRoot(container);
    const source = "javac BubbleSort.java QuickSort.java\njava QuickSort\nping 127.0.0.1 -n 4\n";
    act(() => root.render(createElement(AgentMarkdown, { content: "```bash\n" + source + "```" })));
    expect(container.querySelector(".agent-markdown__code-header")?.textContent).toBe("BASH");
    expect(container.querySelector(".agent-markdown__code-header .agent-markdown__code-lang svg")).not.toBeNull();
    expect(container.querySelector("button .lucide-copy")).not.toBeNull();
    expect(container.querySelector("pre button")).toBeNull();
    expect(container.querySelector(".agent-markdown__shell-command")?.textContent).toBe("javac");
    expect(container.querySelector(".agent-markdown__shell-parameter")?.textContent).toBe("-n");
    expect([...container.querySelectorAll(".agent-markdown__shell-address")].map((node) => node.textContent)).toContain("127.0.0.1");
    await act(async () => { container.querySelector<HTMLButtonElement>("[data-action='copy-code']")?.click(); await Promise.resolve(); });
    expect(writeText).toHaveBeenCalledWith(source);
    expect(container.querySelector("button")?.getAttribute("aria-label")).toBe("已复制");
    expect(container.querySelector("button .lucide-check")).not.toBeNull();
    act(() => root.unmount()); container.remove(); vi.unstubAllGlobals();
  });
  it("restores md-king-compatible markers for ordered and nested unordered lists", () => {
    const style = document.createElement("style");
    style.setAttribute("data-test-markdown-style", "true");
    style.textContent = agentMarkdownStyles;
    document.head.append(style);
    const preview = document.createElement("div");
    preview.className = "agent-markdown";
    preview.innerHTML = renderAgentMarkdown([
      "- 一级",
      "  - 二级",
      "    - 三级",
      "",
      "1. 有序项",
    ].join("\n"));
    document.body.append(preview);

    const unorderedLists = preview.querySelectorAll("ul");
    const orderedList = preview.querySelector("ol");
    expect(unorderedLists).toHaveLength(3);
    expect(getComputedStyle(unorderedLists[0]!).listStyleType).toBe("disc");
    expect(getComputedStyle(unorderedLists[1]!).listStyleType).toBe("circle");
    expect(getComputedStyle(unorderedLists[2]!).listStyleType).toBe("square");
    expect(orderedList).not.toBeNull();
    expect(getComputedStyle(orderedList!).listStyleType).toBe("decimal");
  });

  it("renders md-king-compatible Markdown elements without accepting raw HTML", () => {
    const html = renderAgentMarkdown(
      "# 结果\n\n- [ ] 待处理\n- [x] 已完成\n\n~~删除~~ [文档](https://example.com)\n\n```java\ninterface Assistant {}\n```\n\n| A | B |\n| - | - |\n| 1 | 2 |\n\n<script>alert(1)</script>"
    );

    expect(html).toContain('class="agent-markdown__task-item"');
    expect(html).toContain('aria-label="未完成任务"');
    expect(html).toContain('aria-label="已完成任务"');
    expect(html).toContain(" checked");
    expect(html).toContain("<s>删除</s>");
    expect(html).toContain('target="_blank"');
    expect(html).toContain('rel="noreferrer noopener"');
    expect(html).toContain('class="agent-markdown__code-block"');
    expect(html).toContain("data-language=\"java\"");
    expect(html).toContain('class="agent-markdown__code-copy"');
    expect(html).toContain('aria-label="复制代码"');
    expect(html).toContain('class="hljs"');
    expect(html).toContain('class="hljs-keyword"');
    expect(html).toContain('class="agent-markdown__table-scroll"');
    expect(html).toContain("<table>");
    expect(html).toContain("&lt;script&gt;");
    expect(html).not.toContain("<script>");

    const fencedHtml = renderAgentMarkdown("```html\n<script>alert(1)</script>\n```");
    expect(fencedHtml).toContain("&lt;");
    expect(fencedHtml).not.toContain("<script>");
  });

  it("uses centered headers and left-aligned body cells for Markdown tables", () => {
    const html = renderAgentMarkdown(
      "| 次数 | 目标地址 | 发送/接收 |\n| ---: | :--- | ---: |\n| 1 | `198.18.0.8` | 4/4 |",
    );

    expect(html).toContain("<th>次数</th>");
    expect(html).toContain("<td>1</td>");
    expect(html).not.toContain('style="text-align:right"');
    expect(html).not.toContain('style="text-align:left"');
  });

  it("defers large settled messages, preserves cross-block links and cancels obsolete content", () => {
    vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
    vi.useFakeTimers();
    const mount = document.createElement("div");
    document.body.append(mount);
    const root = createRoot(mount);
    const blocks = Array.from({ length: 100 }, (_, i) =>
      `### 第 ${i} 节\n\n- 第一项\n- [代码](src/file${i}.ts)\n\n`).join("");
    const content = "[引用][ref]\n\n" + blocks + "\n[ref]: https://example.org";
    try {
      act(() => root.render(createElement(AgentMarkdown, { content: blocks + "旧消息" })));
      expect(mount.querySelector("[data-markdown-pending]")).not.toBeNull();
      act(() => { vi.advanceTimersToNextFrame(); });
      act(() => root.render(createElement(AgentMarkdown, { content })));
      act(() => { vi.advanceTimersToNextFrame(); });
      const first = mount.querySelector("ul");
      expect(first).not.toBeNull();
      expect(mount.querySelectorAll("ul").length).toBeLessThan(100);
      for (let i = 0; i < 60 && mount.querySelector("[data-markdown-pending]"); i++) {
        act(() => { vi.advanceTimersToNextFrame(); });
      }
      expect(mount.querySelector("[data-markdown-pending]")).toBeNull();
      expect(mount.textContent).not.toContain("旧消息");
      expect(mount.querySelector("ul")).toBe(first);
      expect(mount.querySelectorAll("ul")).toHaveLength(100);
      expect(mount.querySelectorAll("li")).toHaveLength(200);
      expect(mount.querySelectorAll("a.agent-markdown__file-link")).toHaveLength(100);
      expect(mount.querySelector("a")?.getAttribute("href")).toContain("https://example.org");
    } finally {
      act(() => root.unmount());
      vi.useRealTimers();
    }
  });

  it.each([1, 7])("shows the last group of a trailing ordered list first without renumbering (start %i)", start => {
    vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
    vi.useFakeTimers();
    const mount = document.createElement("div");
    mount.setAttribute("data-deferred-scroll-root", "");
    document.body.append(mount);
    const root = createRoot(mount);
    const content = Array.from({ length: 85 }, (_, i) =>
      `${i + start}. parent ${i} [code](src/file${i}.ts)\n    - child ${i}`).join("\n");
    vi.spyOn(queue, "requestMarkdown").mockImplementation((input, receive) => {
      receive(Array.from(renderAgentMarkdownParts(...input)));
      return () => {};
    });
    try {
      act(() => root.render(createElement(AgentMarkdown, { content })));
      act(() => { vi.advanceTimersToNextFrame(); });
      const list = mount.querySelector("ol")!;
      const last = list.lastElementChild;
      expect(last?.textContent).toContain("child 84");
      expect(list.children.length).toBeLessThan(85);
      for (let i = 0; i < 20 && mount.querySelector("[data-markdown-pending]"); i++) {
        expect(list.start + list.children.length - 1).toBe(start + 84);
        act(() => { vi.advanceTimersToNextFrame(); });
      }
      expect(list.start).toBe(start);
      expect(list.children).toHaveLength(85);
      expect(list.firstElementChild?.textContent).toContain("parent 0");
      expect(list.lastElementChild).toBe(last);
      expect(mount.querySelector("[data-markdown-pending]")).toBeNull();
    } finally {
      act(() => root.unmount());
      vi.useRealTimers();
    }
  });

  it("shows the end of a chat reply first and appends nested list items in order", () => {
    vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
    vi.useFakeTimers();
    const mount = document.createElement("div");
    mount.setAttribute("data-deferred-scroll-root", "");
    document.body.append(mount);
    const root = createRoot(mount);
    const items = Array.from({ length: 85 }, (_, i) =>
      `${i + 7}. parent ${i} [code](src/file${i}.ts)\n    - child ${i}`);
    const content = ["Before", "", ...items, "", "After"].join("\n");
    vi.spyOn(queue, "requestMarkdown").mockImplementation((input, receive) => {
      receive(Array.from(renderAgentMarkdownParts(...input)));
      return () => {};
    });
    try {
      act(() => root.render(createElement(AgentMarkdown, { content })));
      act(() => { vi.advanceTimersToNextFrame(); });
      expect(mount.textContent).toContain("After");
      expect(mount.textContent).not.toContain("Before");
      const first = mount.querySelector("ol > li:first-child");
      expect(first?.textContent).toContain("parent 0");
      expect(mount.querySelectorAll("ol > li").length).toBeLessThan(85);
      for (let i = 0; i < 20 && mount.querySelector("[data-markdown-pending]"); i++) {
        act(() => { vi.advanceTimersToNextFrame(); });
      }
      expect(mount.querySelector("[data-markdown-pending]")).toBeNull();
      expect(mount.querySelector("ol")?.start).toBe(7);
      expect(mount.querySelectorAll("ol")).toHaveLength(1);
      expect(mount.querySelectorAll("ol > li")).toHaveLength(85);
      expect(mount.querySelector("ol > li:first-child")).toBe(first);
      expect(mount.querySelector("ol > li:last-child ul > li")?.textContent).toBe("child 84");
      expect(mount.textContent?.trim()).toMatch(/^Before[\s\S]*After$/u);
      expect(mount.querySelector("ol > li:first-child ul > li")?.textContent).toBe("child 0");
    } finally {
      act(() => root.unmount());
      vi.useRealTimers();
    }
  });

  it("appends long tables one group of rows at a time and only enables copying once complete", () => {
    vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
    vi.useFakeTimers();
    const mount = document.createElement("div");
    document.body.append(mount);
    const root = createRoot(mount);
    const rows = Array.from({ length: 160 }, (_, i) => `| row ${i} | [file](src/item${i}.js) |`);
    const content = ["Before", "", "| Name | Source |", "| --- | --- |", ...rows, "", "After"].join("\n");
    try {
      act(() => root.render(createElement(AgentMarkdown, { content })));
      act(() => { vi.advanceTimersToNextFrame(); });
      const first = mount.querySelector("tbody tr");
      expect(first?.textContent).toContain("row 0");
      expect(mount.querySelectorAll("tbody tr").length).toBeLessThan(160);
      const copy = mount.querySelector<HTMLButtonElement>('[data-action="copy-table"]');
      expect(copy?.disabled).toBe(true);
      for (let i = 0; i < 30 && mount.querySelector("[data-markdown-pending]"); i++) {
        act(() => { vi.advanceTimersToNextFrame(); });
      }
      expect(mount.querySelector("[data-markdown-pending]")).toBeNull();
      expect(mount.querySelector("tbody tr")).toBe(first);
      expect(mount.querySelectorAll("tbody tr")).toHaveLength(160);
      expect(mount.querySelector("tbody tr:last-child")?.textContent).toContain("row 159");
      expect(mount.querySelectorAll("tbody a")).toHaveLength(160);
      expect(copy?.disabled).toBe(false);
      expect(mount.textContent?.trim()).toMatch(/^Before[\s\S]*After$/u);
    } finally {
      act(() => root.unmount());
      vi.useRealTimers();
    }
  });

  it("renders local basenames and absolute path hints without sharing roots or reading folders on render", () => {
    vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
    const client = new MockAgentClient();
    const read = vi.spyOn(client, "readProjectFile");
    const list = vi.spyOn(client, "listProjectEntries");
    const mount = document.createElement("div");
    document.body.append(mount);
    const root = createRoot(mount);
    const open = vi.fn();
    const content = "[源码](src/app.ts#L9) [报告](docs/%E6%8A%A5%E5%91%8A/) [项目文件](file:///D:/demo/src/) [外部](file:///D:/outside/private/)";
    const render = (projectRootPath: string) => act(() => {
      root.render(createElement(AgentMarkdownWorkspaceScope, {
        projectRootPath, agentClient: client, onOpenFile: open,
        children: createElement(AgentMarkdown, { content }),
      }));
    });
    try {
      render("D:\\demo");
      const links = mount.querySelectorAll<HTMLAnchorElement>("[data-file-ref-href]");
      expect(links[0]?.title).toBe("D:\\demo\\src\\app.ts");
      expect(links[0]?.textContent).toBe("app.ts#L9");
      expect(links[1]?.title).toBe("D:\\demo\\docs\\报告");
      expect(links[1]?.textContent).toBe("报告");
      expect(links[1]?.dataset.directoryRef).toBe("true");
      expect(links[2]?.title).toBe("D:\\demo\\src");
      expect(read).not.toHaveBeenCalled();
      expect(list).not.toHaveBeenCalled();
      act(() => { links[0]!.click(); links[1]!.click(); links[2]!.click(); links[3]!.click(); });
      expect(open).toHaveBeenCalledTimes(3);
      expect(open).toHaveBeenCalledWith("src/app.ts", expect.objectContaining({ startLine: 9 }));
      expect(open).toHaveBeenCalledWith("docs/报告", { directoryHint: true });
      expect(open).toHaveBeenCalledWith("src", { directoryHint: true });
      render("/tmp/other");
      expect(mount.querySelector("a")?.title).toBe("/tmp/other/src/app.ts");
    } finally {
      act(() => root.unmount());
    }
  });

  it("decorates file links with type icons and external web links with favicon slots", () => {
    const html = renderAgentMarkdown([
      "[Word 文档](docs/report.docx)",
      "[TSX 文件](src/app.tsx)",
      "[Java 文件](src/BubbleSort.java)",
      "[普通网站](https://example.com)",
      "[外部文档](https://example.com/report.pdf)",
    ].join(" "));

    const container = document.createElement("div");
    container.innerHTML = html;

    const fileLinks = container.querySelectorAll("a.agent-markdown__file-link");
    expect(fileLinks).toHaveLength(3);
    expect(container.querySelectorAll(".agent-markdown__file-icon")).toHaveLength(3);
    expect(container.querySelectorAll(".agent-markdown__file-label")).toHaveLength(3);

    const externalLinks = container.querySelectorAll("a.agent-markdown__external-link");
    expect(externalLinks).toHaveLength(2);
    expect(externalLinks[0]?.getAttribute("data-external-href")).toBe("https://example.com/");
    expect(externalLinks[1]?.getAttribute("data-external-href")).toBe("https://example.com/report.pdf");
    expect(externalLinks[1]?.classList.contains("agent-markdown__file-link")).toBe(false);

    const favicons = container.querySelectorAll("img.agent-markdown__external-link-favicon");
    expect(favicons).toHaveLength(2);
    expect(favicons[0]?.getAttribute("src")).toBe("https://example.com/favicon.ico");
    expect(favicons[0]?.getAttribute("data-favicon-fallback")).toBe("https://icons.duckduckgo.com/ip3/example.com.ico");
    expect(favicons[0]?.getAttribute("onerror")).toBeNull();
    expect(container.querySelectorAll(".agent-markdown__external-link-fallback")).toHaveLength(2);
    expect(container.querySelectorAll(".agent-markdown__external-link-label")).toHaveLength(2);
  });

  it("renders labeled dividers without changing ordinary horizontal rules", () => {
    const html = renderAgentMarkdown([
      "---",
      "",
      "--- 上下文已压缩",
      "",
      "```text",
      "--- 代码里的文字",
      "```",
    ].join("\n"));

    expect(html).toContain("<hr>");
    expect(html).toContain('class="agent-markdown__labeled-divider"');
    expect(html).toContain('aria-label="上下文已压缩"');
    expect(html).toContain("<span>上下文已压缩</span>");
    expect(html.match(/agent-markdown__labeled-divider/gu)).toHaveLength(1);
    expect(html).toContain("--- 代码里的文字");
  });

  it("escapes labeled divider text", () => {
    const html = renderAgentMarkdown("--- <img src=x onerror=alert(1)>");

    expect(html).toContain("&lt;img src=x onerror=alert(1)&gt;");
    expect(html).not.toContain("<img");
  });

  it("marks rendered images as keyboard-accessible previews", () => {
    const html = renderAgentMarkdown("![运行结果](assets/result.png)");

    expect(html).toContain('data-action="preview-image"');
    expect(html).toContain('role="button"');
    expect(html).toContain('tabindex="0"');
    expect(html).toContain('aria-label="预览图片：运行结果"');
  });

  it("opens the shared overlay viewer when a Markdown image is clicked", () => {
    Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });
    vi.stubGlobal("ResizeObserver", class {
      disconnect(): void {}
      observe(): void {}
      unobserve(): void {}
    });
    const container = document.createElement("div");
    document.body.append(container);
    const root = createRoot(container);

    act(() => {
      root.render(createElement(
        TooltipProvider,
        null,
        createElement(
          Fragment,
          null,
          createElement(AgentMarkdown, { content: "![运行结果](data:image/png;base64,AQID)" }),
          createElement(MediaPreviewDialogHost),
        ),
      ));
    });
    act(() => {
      (container.querySelector("img[data-action='preview-image']") as HTMLImageElement).click();
    });

    expect(document.body.querySelector('[role="dialog"]')).not.toBeNull();
    expect(document.body.querySelector('button[aria-label="放大图片"]')).not.toBeNull();
    expect(document.body.querySelector('button[aria-label="使图片适应窗口"]')).not.toBeNull();

    act(() => root.unmount());
    container.remove();
    vi.unstubAllGlobals();
  });

  it("splits inline-glued code fence openings so live HTML preview and truncated blocks render", () => {
    const previewHtml = renderAgentMarkdown("下面直接给完整 HTML，并检查实际渲染。```html\n<!doctype html>\n<div>ok</div>\n```", true);
    expect(previewHtml).toContain("<template data-html-code-source>");
    expect(previewHtml).toContain("<div data-html-code-preview-slot>");

    const truncatedHtml = renderAgentMarkdown("下面直接给完整 HTML，并检查实际渲染。```html\n<!doctype html>\n<div>truncated");
    expect(truncatedHtml).toContain('<div class="agent-markdown__code-block" data-language="html">');
    expect(truncatedHtml).toContain("&lt;!doctype");
    expect(truncatedHtml).toContain("truncated");
  });

  it("preserves inline triple-backtick code spans and backtick lines inside open fences", () => {
    const inlineExample = renderAgentMarkdown("请看 `html` 和 ```inline``` 示例\n第二行正文");
    expect(inlineExample).not.toContain('class="agent-markdown__code-block"');
    expect(inlineExample).toContain("<code>html</code>");

    const insideFence = renderAgentMarkdown("```markdown\n渲染。```html\n<div>inside</div>\n```");
    expect(insideFence.match(/class="agent-markdown__code-block"/gu)).toHaveLength(1);
    expect(insideFence).toContain('data-language="markdown"');
  });

  it("trims user bubble margins around visible text when the file preview slot is empty", () => {
    const style = document.createElement("style");
    style.textContent = `${agentMarkdownStyles}\n${workspaceContentStyles}`;
    const message = document.createElement("article");
    message.className = "chat-message";
    message.dataset.role = "user";
    const preview = document.createElement("div");
    preview.className = "agent-markdown";
    message.append(preview);
    document.head.append(style);
    document.body.append(message);
    try {
      preview.innerHTML = renderAgentMarkdown("单行消息", true);
      expect(getComputedStyle(preview.firstElementChild!).marginTop).toBe("0px");
      expect(getComputedStyle(preview.firstElementChild!).marginBottom).toBe("0px");

      preview.innerHTML = renderAgentMarkdown("第一段\n\n最后一段", true);
      const [first, last] = preview.querySelectorAll("p");
      const paragraphGap = getComputedStyle(first!).marginBottom;
      expect(Number.parseFloat(paragraphGap)).toBeGreaterThan(0);
      expect(getComputedStyle(last!).marginBottom).toBe("0px");
      preview.querySelector("[data-html-file-preview-slot]")!.append(document.createElement("div"));
      expect(getComputedStyle(last!).marginBottom).toBe(paragraphGap);
    } finally {
      message.remove();
      style.remove();
    }
  });

  it("keeps symmetric margins for headings and block containers inside chat messages", () => {
    const style = document.createElement("style");
    style.setAttribute("data-test-markdown-style", "true");
    style.textContent = `${agentMarkdownStyles}\n${workspaceContentStyles}`;
    document.head.append(style);

    const message = document.createElement("article");
    message.className = "chat-message";
    const plainParagraph = document.createElement("p");
    plainParagraph.textContent = "用户消息段落";
    const preview = document.createElement("div");
    preview.className = "agent-markdown";
    preview.innerHTML = renderAgentMarkdown([
      "引言段落",
      "",
      "### 4. 对称标题",
      "",
      "说明：",
      "[源码](PelicanBike.jsx)",
      "",
      "```python",
      "print(1)",
      "```",
      "",
      "> 引用块内容",
      "",
      "结束段落",
    ].join("\n"));
    message.append(plainParagraph, preview);
    document.body.append(message);

    const paragraphs = preview.querySelectorAll("p");
    const heading = preview.querySelector("h3")!;
    const codeBlock = preview.querySelector(".agent-markdown__code-block")!;
    const blockquote = preview.querySelector("blockquote")!;

    expect(getComputedStyle(plainParagraph).marginBottom).toBe("0px");
    expect(getComputedStyle(plainParagraph).whiteSpace).toBe("pre-wrap");
    expect(getComputedStyle(paragraphs[1]!).marginBottom).toBe("8px");
    const fileLine = paragraphs[1]!.querySelector("a")!;
    expect(getComputedStyle(fileLine).marginTop).toBe("8px");
    expect(getComputedStyle(fileLine).marginLeft).toBe("0px");
    expect(getComputedStyle(paragraphs[1]!).whiteSpace).toBe("normal");
    expect(getComputedStyle(heading).marginTop).toBe("8px");
    expect(getComputedStyle(heading).marginBottom).toBe("8px");
    expect(getComputedStyle(codeBlock).marginTop).toBe("12px");
    expect(getComputedStyle(codeBlock).marginBottom).toBe("12px");
    expect(getComputedStyle(blockquote).marginTop).toBe("12px");
    expect(getComputedStyle(blockquote).marginBottom).toBe("12px");
    expect(getComputedStyle(preview.firstElementChild!).marginTop).toBe("0px");
    expect(getComputedStyle(preview.lastElementChild!).marginBottom).toBe("0px");
  });

  it("opens external links in the side browser on plain left-click and shows a 3-item context menu on right-click", async () => {
    vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
    const writeText = vi.fn().mockResolvedValue(undefined);
    vi.stubGlobal("navigator", { clipboard: { writeText } });
    const openSpy = vi.spyOn(window, "open").mockImplementation(() => null);

    const container = document.createElement("div");
    document.body.append(container);
    const root = createRoot(container);

    try {
      act(() => {
        root.render(createElement(AgentMarkdown, { content: "[Google One 官网](https://one.google.com/about)" }));
      });

      const link = container.querySelector<HTMLAnchorElement>("a.agent-markdown__external-link")!;
      expect(link).not.toBeNull();

      const ctrlClick = new MouseEvent("click", { bubbles: true, cancelable: true, button: 0, ctrlKey: true });
      act(() => { link.dispatchEvent(ctrlClick); });
      expect(ctrlClick.defaultPrevented).toBe(false);
      expect(useWorkbenchUiStore.getState().sideBrowserUrlRequest).toBeNull();

      const plainClick = new MouseEvent("click", { bubbles: true, cancelable: true, button: 0 });
      act(() => { link.dispatchEvent(plainClick); });
      expect(plainClick.defaultPrevented).toBe(true);
      expect(useWorkbenchUiStore.getState().sideBrowserUrlRequest).toMatchObject({
        title: "Google One 官网",
        url: "https://one.google.com/about",
      });

      useWorkbenchUiStore.setState({ sideBrowserUrlRequest: null });
      act(() => {
        link.dispatchEvent(new MouseEvent("contextmenu", { bubbles: true, cancelable: true, clientX: 64, clientY: 96 }));
      });

      const items = [...document.querySelectorAll<HTMLButtonElement>("[role='menuitem']")];
      expect(items.map((item) => item.textContent)).toEqual([
        "复制链接",
        "在侧边浏览器中打开",
        "在默认浏览器中打开",
      ]);

      await act(async () => {
        items[0]?.click();
        await Promise.resolve();
      });
      expect(writeText).toHaveBeenCalledWith("https://one.google.com/about");

      act(() => {
        link.dispatchEvent(new MouseEvent("contextmenu", { bubbles: true, cancelable: true, clientX: 64, clientY: 96 }));
      });
      act(() => {
        document.querySelectorAll<HTMLButtonElement>("[role='menuitem']")[1]?.click();
      });
      expect(useWorkbenchUiStore.getState().sideBrowserUrlRequest?.url).toBe("https://one.google.com/about");

      act(() => {
        link.dispatchEvent(new MouseEvent("contextmenu", { bubbles: true, cancelable: true, clientX: 64, clientY: 96 }));
      });
      act(() => {
        document.querySelectorAll<HTMLButtonElement>("[role='menuitem']")[2]?.click();
      });
      expect(openSpy).toHaveBeenCalledWith("https://one.google.com/about", "_blank", "noopener,noreferrer");
    } finally {
      act(() => root.unmount());
      container.remove();
    }
  });

  it("handles external link favicon load and dual-stage fallback on error", () => {
    vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
    const container = document.createElement("div");
    document.body.append(container);
    const root = createRoot(container);

    try {
      act(() => {
        root.render(createElement(AgentMarkdown, { content: "[站点](https://docs.python.org) [本地](http://localhost:3000)" }));
      });

      const icons = [...container.querySelectorAll<HTMLElement>(".agent-markdown__external-link-icon")];
      const images = [...container.querySelectorAll<HTMLImageElement>("img.agent-markdown__external-link-favicon")];
      expect(icons).toHaveLength(2);
      expect(images).toHaveLength(2);

      Object.defineProperty(images[0]!, "naturalWidth", { configurable: true, value: 16 });
      Object.defineProperty(images[0]!, "naturalHeight", { configurable: true, value: 16 });
      act(() => { images[0]!.dispatchEvent(new Event("load", { bubbles: false })); });
      expect(icons[0]?.dataset.faviconState).toBe("loaded");

      act(() => { images[1]!.dispatchEvent(new Event("error", { bubbles: false })); });
      expect(icons[1]?.dataset.faviconState).toBe("error");

      act(() => {
        root.render(createElement(AgentMarkdown, { content: "[另一个](https://unknown.example.invalid/page)" }));
      });
      const fallbackIconHost = container.querySelector<HTMLElement>(".agent-markdown__external-link-icon")!;
      const fallbackImg = container.querySelector<HTMLImageElement>("img.agent-markdown__external-link-favicon")!;
      act(() => { fallbackImg.dispatchEvent(new Event("error", { bubbles: false })); });
      expect(fallbackImg.getAttribute("src")).toBe("https://icons.duckduckgo.com/ip3/unknown.example.invalid.ico");
      expect(fallbackIconHost.dataset.faviconState).toBe("pending");

      act(() => { fallbackImg.dispatchEvent(new Event("error", { bubbles: false })); });
      expect(fallbackIconHost.dataset.faviconState).toBe("error");
    } finally {
      act(() => root.unmount());
      container.remove();
      vi.unstubAllGlobals();
    }
  });

  it.each(["\n", "  \n"])("spaces standalone file links after a Markdown break %j", (lineBreak) => {
    const description = "[查看修正后的效果](artifact:00000000-0000-4000-8000-000000000001)";
    const file = "[React + SVG 源码](PelicanBike.jsx)";
    const container = document.createElement("div");
    for (const streaming of [true, false]) {
      container.innerHTML = renderAgentMarkdown(description + lineBreak + file + "\n\n说明", false, false, "[]", "[]", streaming);
      const link = container.querySelector("br + a[data-file-line]");
      expect(link?.textContent).toBe("PelicanBike.jsx");
      expect(link?.getAttribute("data-file-ref-href")).toBe("PelicanBike.jsx");
    }
    for (const content of [description + " " + file, description + "\n\n" + file,
      "说明\n请看 " + file, "说明\n" + file + " 是源文件", "说明\n[外链](https://example.com)"]) {
      container.innerHTML = renderAgentMarkdown(content);
      expect(container.querySelector("[data-file-line]")).toBeNull();
    }
  });

  it("renders file reference capsules with non-duplicated line-range badges and image sizes", () => {
    const html = renderAgentMarkdown(
      [
        "[app.ts](src/app.ts#L10-25)",
        "[src/app.ts#L10-25](src/app.ts#L10-25)",
        "[run_step.py:175](run_step.py#L175)",
        "![Diagram](diagram.png){width=240px height=120px}",
      ].join(" "),
    );
    const container = document.createElement("div");
    container.innerHTML = html;

    const links = [...container.querySelectorAll<HTMLAnchorElement>("a.agent-markdown__file-link")];
    expect(links).toHaveLength(3);
    expect(links[0]?.dataset.fileRefHref).toBe("src/app.ts#L10-25");
    expect(links[0]?.querySelector(".agent-markdown__file-range")?.textContent).toBe("#L10-25");
    expect(links[1]?.querySelector(".agent-markdown__file-range")).toBeNull();
    expect(links[2]?.querySelector(".agent-markdown__file-range")).toBeNull();

    const img = container.querySelector<HTMLImageElement>("img[src='diagram.png']");
    expect(img).not.toBeNull();
    expect(img?.style.width).toBe("240px");
    expect(img?.style.height).toBe("120px");
  });

  it("shows a file context menu to open or copy the formatted file reference", async () => {
    vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
    const writeText = vi.fn().mockResolvedValue(undefined);
    vi.stubGlobal("navigator", { clipboard: { writeText } });
    const onOpenFile = vi.fn();
    const container = document.createElement("div");
    document.body.append(container);
    const root = createRoot(container);

    try {
      act(() => {
        root.render(
          createElement(AgentMarkdownWorkspaceScope, {
            onOpenFile,
            children: createElement(AgentMarkdown, {
              content: "[app.ts](src/app.ts#L10-25)",
            }),
          }),
        );
      });

      const fileLink = container.querySelector<HTMLAnchorElement>("a.agent-markdown__file-link")!;
      act(() => {
        fileLink.dispatchEvent(new MouseEvent("contextmenu", { bubbles: true, cancelable: true, clientX: 48, clientY: 72 }));
      });
      const items = [...document.querySelectorAll<HTMLButtonElement>("[role='menuitem']")];
      expect(items.map((item) => item.textContent)).toEqual([
        "在右侧打开",
        "复制引用路径",
        "复制相对路径",
        "复制绝对路径",
        "复制文件名",
      ]);

      act(() => {
        items[0]?.click();
      });
      expect(onOpenFile).toHaveBeenCalledWith("src/app.ts", {
        fragment: "#L10-25",
        startLine: 10,
        endLine: 25,
      });

      act(() => {
        fileLink.dispatchEvent(new MouseEvent("contextmenu", { bubbles: true, cancelable: true, clientX: 48, clientY: 72 }));
      });
      await act(async () => {
        document.querySelectorAll<HTMLButtonElement>("[role='menuitem']")[1]?.click();
        await Promise.resolve();
      });
      expect(writeText).toHaveBeenCalledWith("src/app.ts#L10-25");
    } finally {
      act(() => root.unmount());
      container.remove();
      vi.unstubAllGlobals();
    }
  });

  it("never sets target=_blank on local file links and prevents navigation even without a workspace", () => {
    const html = renderAgentMarkdown("参见 [todos_cleaned.json](todos_cleaned.json) 与 [app.ts](file:///D:/repo/src/app.ts#L12)");
    const container = document.createElement("div");
    container.innerHTML = html;
    const links = Array.from(container.querySelectorAll("a"));
    expect(links).toHaveLength(2);
    expect(links.every((link) => link.getAttribute("target") === null)).toBe(true);
    expect(links.every((link) => link.classList.contains("agent-markdown__file-link"))).toBe(true);

    Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });
    vi.stubGlobal("ResizeObserver", class { observe() {} unobserve() {} disconnect() {} });
    const mount = document.createElement("div");
    document.body.append(mount);
    const root = createRoot(mount);

    try {
      act(() => {
        root.render(
          createElement(AgentMarkdown, {
            content: "打开 [todos_cleaned.json](todos_cleaned.json)",
          }),
        );
      });
      const renderedLink = mount.querySelector<HTMLAnchorElement>("a[href='todos_cleaned.json']")!;
      const clickEvent = new MouseEvent("click", { bubbles: true, cancelable: true });
      act(() => {
        renderedLink.dispatchEvent(clickEvent);
      });
      expect(clickEvent.defaultPrevented).toBe(true);
    } finally {
      act(() => root.unmount());
      mount.remove();
      vi.unstubAllGlobals();
    }
  });

  it("exposes unified copy, reveal, default-app and detected system editor items on file context menu", async () => {
    Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });
    vi.stubGlobal("ResizeObserver", class { observe() {} unobserve() {} disconnect() {} });
    const client = new MockAgentClient();
    const listEditors = vi.spyOn(client, "listSystemEditors").mockResolvedValue([{ id: "vscode", name: "VS Code" }]);
    const openWithEditor = vi.spyOn(client, "openProjectFileWithEditor").mockResolvedValue();
    const revealInFolder = vi.spyOn(client, "revealProjectFileInFolder").mockResolvedValue();
    const openExternal = vi.spyOn(client, "openProjectFileExternal").mockResolvedValue();
    const writeClipboard = vi.spyOn(client, "writeClipboardText").mockResolvedValue();
    const container = document.createElement("div");
    document.body.append(container);
    const root = createRoot(container);

    try {
      act(() => {
        root.render(
          createElement(
            AgentMarkdownWorkspaceScope,
            {
              agentClient: client,
              children: createElement(AgentMarkdown, { content: "查看 [src/index.ts#L15](src/index.ts#L15)" }),
              onOpenFile: vi.fn(),
              projectId: "00000000-0000-4000-8000-000000000001",
              projectRootPath: "D:\\repo\\app",
            },
          ),
        );
      });

      const fileLink = container.querySelector<HTMLAnchorElement>("a.agent-markdown__file-link")!;
      await act(async () => {
        fileLink.dispatchEvent(new MouseEvent("contextmenu", { bubbles: true, cancelable: true, clientX: 40, clientY: 60 }));
        await Promise.resolve();
      });

      expect(listEditors).toHaveBeenCalledOnce();
      const labels = Array.from(document.querySelectorAll<HTMLButtonElement>("[role='menuitem']")).map((el) => el.textContent?.trim());
      expect(labels).toEqual([
        "在右侧打开",
        "复制引用路径",
        "复制相对路径",
        "复制绝对路径",
        "复制文件名",
        "在资源管理器中打开",
        "用默认应用打开",
        "用 VS Code 打开",
      ]);

      await act(async () => {
        document.querySelectorAll<HTMLButtonElement>("[role='menuitem']")[3]?.click();
        await Promise.resolve();
      });
      expect(writeClipboard).toHaveBeenLastCalledWith("D:\\repo\\app\\src\\index.ts");

      await act(async () => {
        fileLink.dispatchEvent(new MouseEvent("contextmenu", { bubbles: true, cancelable: true, clientX: 40, clientY: 60 }));
        await Promise.resolve();
      });
      await act(async () => {
        document.querySelectorAll<HTMLButtonElement>("[role='menuitem']")[4]?.click();
        await Promise.resolve();
      });
      expect(writeClipboard).toHaveBeenLastCalledWith("index.ts");

      await act(async () => {
        fileLink.dispatchEvent(new MouseEvent("contextmenu", { bubbles: true, cancelable: true, clientX: 40, clientY: 60 }));
        await Promise.resolve();
      });
      await act(async () => {
        document.querySelectorAll<HTMLButtonElement>("[role='menuitem']")[5]?.click();
        await Promise.resolve();
      });
      expect(revealInFolder).toHaveBeenCalledWith({ projectId: "00000000-0000-4000-8000-000000000001", path: "src/index.ts" });

      await act(async () => {
        fileLink.dispatchEvent(new MouseEvent("contextmenu", { bubbles: true, cancelable: true, clientX: 40, clientY: 60 }));
        await Promise.resolve();
      });
      await act(async () => {
        document.querySelectorAll<HTMLButtonElement>("[role='menuitem']")[6]?.click();
        await Promise.resolve();
      });
      expect(openExternal).toHaveBeenCalledWith({ projectId: "00000000-0000-4000-8000-000000000001", path: "src/index.ts" });

      await act(async () => {
        fileLink.dispatchEvent(new MouseEvent("contextmenu", { bubbles: true, cancelable: true, clientX: 40, clientY: 60 }));
        await Promise.resolve();
      });
      await act(async () => {
        document.querySelectorAll<HTMLButtonElement>("[role='menuitem']")[7]?.click();
        await Promise.resolve();
      });
      expect(openWithEditor).toHaveBeenCalledWith({
        editorId: "vscode",
        line: 15,
        path: "src/index.ts",
        projectId: "00000000-0000-4000-8000-000000000001",
      });
    } finally {
      act(() => root.unmount());
      container.remove();
      vi.unstubAllGlobals();
    }
  });

  it("uses the card surface for light tables and preserves the dark panel surface", () => {
    const style = document.createElement("style");
    style.textContent = agentMarkdownStyles;
    const scope = document.createElement("div");
    scope.innerHTML = `<div class="agent-markdown">${renderAgentMarkdown("| A | B |\n| --- | --- |\n| 1 | 2 |")}</div>`;
    document.head.append(style);
    document.body.append(scope);
    try {
      const markdown = scope.querySelector(".agent-markdown")!;
      const surface = () => getComputedStyle(markdown).getPropertyValue("--agent-md-table-bg").trim();
      scope.dataset.theme = "light";
      expect(surface()).toBe("var(--app-card)");
      scope.dataset.theme = "dark";
      expect(surface()).toBe("var(--app-panel)");
    } finally {
      scope.remove();
      style.remove();
    }
  });

  it("renders centered table headers, Excel-ready table copy toolbar, and updated callouts", async () => {
    vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
    const writeText = vi.fn().mockResolvedValue(undefined);
    vi.stubGlobal("navigator", { clipboard: { writeText } });
    const style = document.createElement("style");
    style.setAttribute("data-test-markdown-style", "true");
    style.textContent = agentMarkdownStyles;
    document.head.append(style);

    const container = document.createElement("div");
    document.body.append(container);
    const root = createRoot(container);

    try {
      act(() => {
        root.render(createElement(AgentMarkdown, {
          content: [
            "| 语言 | 类型 | 说明 |",
            "| --- | --- | --- |",
            "| TS | 强类型 | 支持 \"接口\"<br>换行 |",
            "| Py | 动态 | 脚本\t制表 |",
            "",
            "> [!IMPORTANT] 重要事项",
            "> 紫色高亮内容",
            "",
            "> [!CAUTION] 注意风险",
            "> 红色警示内容",
            "",
            "> [!tip]- 折叠提示",
            "> 默认收起正文",
          ].join("\n"),
        }));
      });

      const th = container.querySelector("th")!;
      expect(getComputedStyle(th).textAlign).toBe("center");
      expect(getComputedStyle(container.querySelector("td")!).verticalAlign).toBe("middle");
      expect(container.querySelector(".agent-markdown__table-header")?.textContent).toContain("TABLE");
      const copyTableBtn = container.querySelector<HTMLButtonElement>("[data-action='copy-table']")!;
      expect(copyTableBtn).not.toBeNull();

      await act(async () => {
        copyTableBtn.click();
        await Promise.resolve();
      });
      expect(writeText).toHaveBeenCalledWith(
        "语言\t类型\t说明\r\nTS\t强类型\t\"支持 \"\"接口\"\"\n换行\"\r\nPy\t动态\t\"脚本\t制表\"",
      );
      expect(copyTableBtn.getAttribute("aria-label")).toBe("已复制表格");

      const important = container.querySelector<HTMLElement>('.agent-markdown__callout[data-tone="purple"]');
      expect(important?.textContent).toContain("重要事项");
      const caution = container.querySelector<HTMLElement>('.agent-markdown__callout[data-tone="red"]');
      expect(caution?.textContent).toContain("注意风险");
      const folded = container.querySelector<HTMLDetailsElement>("details.agent-markdown__callout");
      expect(folded?.hasAttribute("open")).toBe(false);
      expect(folded?.querySelector("summary .agent-markdown__callout-fold svg")).not.toBeNull();
    } finally {
      act(() => root.unmount());
      container.remove();
      vi.unstubAllGlobals();
    }
  });

  it("aligns inline file and external links vertically, renders Java chip icons as SVG, and keeps header/callout icons uniform", () => {
    vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
    const style = document.createElement("style");
    style.setAttribute("data-test-markdown-style", "true");
    style.textContent = agentMarkdownStyles;
    document.head.append(style);

    const container = document.createElement("div");
    document.body.append(container);
    const root = createRoot(container);

    try {
      act(() => {
        root.render(createElement(AgentMarkdown, {
          content: [
            "[NOTES.md](NOTES.md#L1-10) [HelloWorld.java](HelloWorld.java#L1-15) [Docs](https://example.com/docs)",
            "",
            "以 background:true 打开 http://127.0.0.1:61441/workbench?bench=d8a27c6802727e12&surface=sidebar。",
            "",
            "> [!WARNING]- 默认收起的可折叠警告",
            "> 注意检查对齐。",
            "",
            "```ts",
            "const value = 1;",
            "```",
            "",
            "| A | B |",
            "| --- | --- |",
            "| 1 | 2 |",
          ].join("\n"),
        }));
      });

      const fileLinks = [...container.querySelectorAll<HTMLAnchorElement>("a.agent-markdown__file-link")];
      const externalLinks = [...container.querySelectorAll<HTMLAnchorElement>("a.agent-markdown__external-link")];
      expect(fileLinks).toHaveLength(2);
      expect(getComputedStyle(fileLinks[0]!).verticalAlign).toBe("middle");
      expect(getComputedStyle(fileLinks[1]!).verticalAlign).toBe("middle");

      expect(externalLinks).toHaveLength(2);
      const shortLink = externalLinks[0]!;
      const longUrlLink = externalLinks[1]!;
      expect(getComputedStyle(shortLink).display).toBe("inline");
      expect(getComputedStyle(longUrlLink).display).toBe("inline");
      expect(getComputedStyle(shortLink.querySelector<HTMLElement>(".agent-markdown__external-link-icon")!).verticalAlign).toBe("middle");
      expect(shortLink.hasAttribute("data-break-all")).toBe(false);
      expect(shortLink.querySelector(".agent-markdown__external-link-label")?.textContent).toBe("Docs");
      expect(longUrlLink.getAttribute("data-break-all")).toBe("true");
      expect(getComputedStyle(longUrlLink.querySelector<HTMLElement>(".agent-markdown__external-link-label")!).wordBreak).toBe("break-all");

      const javaIcon = fileLinks[1]!.querySelector("svg.agent-markdown__file-icon.agent-markdown__file-icon--java");
      expect(javaIcon).not.toBeNull();
      expect(javaIcon?.getAttribute("width")).toBe("15");
      expect(javaIcon?.getAttribute("height")).toBe("15");

      const callout = container.querySelector<HTMLElement>("details.agent-markdown__callout")!;
      const foldSvg = callout.querySelector<SVGElement>(".agent-markdown__callout-fold svg");
      const typeSvg = callout.querySelector<SVGElement>(".agent-markdown__callout-title > svg");
      expect(foldSvg?.getAttribute("width")).toBe("16");
      expect(foldSvg?.getAttribute("height")).toBe("16");
      expect(typeSvg?.getAttribute("width")).toBe("16");
      expect(typeSvg?.getAttribute("height")).toBe("16");
      expect(getComputedStyle(callout).borderLeftWidth).toBe("3px");
      expect(["", "none"]).toContain(getComputedStyle(callout).boxShadow);

      const codeLangSvg = container.querySelector<SVGElement>(".agent-markdown__code-header .agent-markdown__code-lang > svg");
      const codeCopySvg = container.querySelector<SVGElement>(".agent-markdown__code-header .agent-markdown__code-copy svg");
      const tableIconSvg = container.querySelector<SVGElement>(".agent-markdown__table-header .agent-markdown__code-lang > svg");
      const tableCopySvg = container.querySelector<SVGElement>(".agent-markdown__table-header .agent-markdown__code-copy svg");
      expect(codeLangSvg?.getAttribute("width")).toBe("16");
      expect(codeCopySvg?.getAttribute("width")).toBe("16");
      expect(tableIconSvg?.getAttribute("width")).toBe("16");
      expect(tableCopySvg?.getAttribute("width")).toBe("16");
    } finally {
      act(() => root.unmount());
      container.remove();
      vi.unstubAllGlobals();
    }
  });
});
