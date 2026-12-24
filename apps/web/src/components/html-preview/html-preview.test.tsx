// @vitest-environment jsdom
import { act, type ReactNode } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi, type MockInstance } from "vitest";
import type { HtmlPreview } from "@agent/protocol";
import { MockAgentClient } from "@agent/client";
import { TooltipProvider } from "@agent/ui";
import { emitWindowResize } from "../layout/live-panel-resize.js";
import { AgentMarkdown, AgentMarkdownWorkspaceScope, renderAgentMarkdown } from "../markdown/agent-markdown.js";
import * as highlighter from "../markdown/code-highlighter.js";
import markdownStyles from "../markdown/agent-markdown.css?inline";
import { HtmlPreviewCard, HtmlPreviewScope } from "./html-preview-card.js";
import { MarkdownArtifactScope } from "../markdown/artifact-references.js";
import { HtmlPreviewGallery } from "./html-preview-gallery.js";
import { useApplicationSettingsStore } from "../../stores/application-settings-store.js";
import { useWorkbenchUiStore } from "../../stores/workbench-ui-store.js";

const conversationId = "00000000-0000-4000-8000-000000000001";
const result: HtmlPreview = { id: conversationId, title: "demo.html", url: "http://127.0.0.1:1234/token/demo.html", source: "<h1>页面</h1>" };
describe("conversation HTML previews", () => {
  it("fetches the matching large snapshot only on source view or copy", async () => {
    const writeText = vi.fn().mockResolvedValue(undefined);
    vi.stubGlobal("navigator", { clipboard: { writeText } });
    const { id, url, title } = result;
    request.mockImplementation(input => Promise.resolve(
      input.kind === "source" ? result : input.kind === "file" ? { id, url, title } : null,
    ));
    await render(<HtmlPreviewCard source={{ kind: "file", path: "dist/index.html" }} />);
    expect(request.mock.calls.map(([input]) => input.kind)).toEqual(["file"]);
    await click("复制代码");
    expect(writeText).toHaveBeenCalledWith(result.source);
    expect(node.querySelector("iframe")).not.toBeNull();
    await click("显示源码");
    expect(request).toHaveBeenLastCalledWith({ kind: "source", id, conversationId });
    expect(node.querySelector(".cm-content")?.textContent).toContain("页面");
  });

  it("styles JSX tokens in a file preview outside a fenced Markdown block", async () => {
    const style = document.createElement("style");
    style.textContent = markdownStyles;
    document.head.append(style);
    try {
      const source = "const icon = <svg><path fill='red' d='M0 0'/></svg>;";
      request.mockResolvedValue({ ...result, source });
      await render(<HtmlPreviewCard source={{ kind: "file", path: "Pelican.jsx" }} />);
      await click("显示源码");
      const code = node.querySelector("code.hljs")!;
      expect(code.textContent).toBe(source);
      for (const [token, color] of [["name", "keyword"], ["attr", "function"], ["string", "string"]]) {
        const span = code.querySelector(".hljs-" + token)!;
        const rules = Array.from(style.sheet!.cssRules).filter((rule): rule is CSSStyleRule =>
          rule instanceof CSSStyleRule && span.matches(rule.selectorText));
        expect(rules.some(rule => rule.style.color === "var(--agent-md-code-" + color + ")")).toBe(true);
      }
    } finally {
      style.remove();
    }
  });
  it("loads and copies the original code fence through a reference-only IPC request", async () => {
    const sourceRef = `codeblock:${conversationId}:1`;
    await render(<HtmlPreviewCard source={{ kind: "reference", sourceRef, language: "react" }} />);
    expect(request).toHaveBeenCalledWith({ kind: "reference", conversationId, sourceRef });
    expect(node.textContent).not.toContain(sourceRef);
    expect(node.querySelectorAll("iframe")).toHaveLength(1);
    await click("显示源码");
    expect(node.textContent).toContain(result.source);
    expect(request.mock.calls.filter(([input]) => input.kind === "code")).toHaveLength(0);
  });
  let root: Root;
  let node: HTMLDivElement;
  let client: MockAgentClient;
  let request: MockInstance<MockAgentClient["htmlPreview"]>;
  beforeEach(() => {
    vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
    vi.stubGlobal("ResizeObserver", class { observe() {} unobserve() {} disconnect() {} });
    node = document.createElement("div"); document.body.append(node); root = createRoot(node);
    client = new MockAgentClient();
    request = vi.spyOn(client, "htmlPreview").mockImplementation(input => Promise.resolve(input.kind === "code" ? { ...result, source: input.html } : input.kind === "file" || input.kind === "reference" ? result : null));
  });
  afterEach(() => { act(() => root.unmount()); node.remove(); vi.restoreAllMocks(); vi.unstubAllGlobals(); });
  async function render(children: ReactNode): Promise<void> {
    await act(async () => { root.render(<TooltipProvider><HtmlPreviewScope client={client} conversationId={conversationId}>{children}</HtmlPreviewScope></TooltipProvider>); await Promise.resolve(); });
  }
  async function click(label: string): Promise<void> {
    const button = [...node.querySelectorAll<HTMLButtonElement>("button")].find(button => !button.closest("[hidden]") && (button.getAttribute("aria-label") === label || button.textContent === label));
    expect(button, label).toBeDefined();
    await act(async () => { button!.click(); await Promise.resolve(); });
  }

  it("waits for a click in manual mode and launches a browser without mounting an inline copy", async () => {
    useApplicationSettingsStore.getState().setAutoPreviewInChat(false);
    try {
      await render(<HtmlPreviewCard source={{ kind: "file", path: "demo.jsx" }} />);
      expect(node.querySelector("iframe")).toBeNull();
      expect(request).not.toHaveBeenCalled();
      await click("在侧边浏览器打开 REACT");
      expect(request.mock.calls.map(([input]) => input.kind)).toEqual(["file", "browser", "release"]);
      expect(node.querySelector("iframe")).toBeNull();
      await click("在对话中运行预览");
      expect(node.querySelector("iframe")).not.toBeNull();
      await render(<HtmlPreviewCard key="panel" panel source={{ kind: "file", path: "demo.jsx" }} />);
      expect(node.querySelector("iframe")).not.toBeNull();
      await render(<HtmlPreviewCard key="snippet" source={{ kind: "code", html: "<p>hello</p>" }} />);
      expect(node.querySelector("iframe")).toBeNull();
      await click("显示源码");
      expect(node.querySelector("iframe")).toBeNull();
      expect(request.mock.calls.some(([input]) => input.kind === "code")).toBe(false);
      await click("预览 HTML");
      expect(node.querySelector("iframe")).not.toBeNull();
    } finally {
      act(() => useApplicationSettingsStore.getState().setAutoPreviewInChat(true));
    }
  });

  it("opens file source from the filename without a redundant file preview button", async () => {
    const onOpenFile = vi.fn();
    const path = "art/demo.jsx";
    await render(<HtmlPreviewScope client={client} conversationId={conversationId} projectRootPath="/work" onOpenFile={onOpenFile}>
      <HtmlPreviewCard source={{ kind: "file", path }} />
    </HtmlPreviewScope>);
    expect(node.querySelectorAll("header")).toHaveLength(1);
    expect(node.querySelector('[aria-label="REACT 页面预览"]')).not.toBeNull();
    const name = node.querySelector<HTMLButtonElement>('[aria-label="打开源码 demo.jsx"]')!;
    const gap = name.nextElementSibling as HTMLElement;
    expect(name.classList.contains("flex-initial")).toBe(true);
    expect(gap.classList.contains("flex-1")).toBe(true);
    expect(gap.getAttribute("aria-hidden")).toBe("true");
    const hover = async (element: HTMLElement) => act(async () => {
      element.dispatchEvent(new MouseEvent("pointermove", { bubbles: true }));
      await new Promise(resolve => setTimeout(resolve, 350));
    });
    await hover(gap);
    expect(document.querySelector('[role="tooltip"]')).toBeNull();
    act(() => gap.click());
    expect(onOpenFile).not.toHaveBeenCalled();
    await hover(name);
    expect(document.querySelector('[role="tooltip"]')?.textContent).toContain("/work/art/demo.jsx");
    await click("打开源码 demo.jsx");
    expect(node.querySelector('[aria-label="在右侧预览 demo.jsx"]')).toBeNull();
    expect(onOpenFile.mock.calls).toEqual([[path]]);
    expect(request.mock.calls).toEqual([[{ kind: "file", conversationId, path }]]);
    await click("在侧边浏览器打开 REACT");
    expect(request).toHaveBeenLastCalledWith({ kind: "browser", id: result.id, conversationId });
    const globe = node.querySelector<HTMLButtonElement>('button[aria-label="在侧边浏览器打开 REACT"]')!;
    await act(async () => {
      globe.dispatchEvent(new MouseEvent("click", { bubbles: true, shiftKey: true }));
      await Promise.resolve();
    });
    expect(request).toHaveBeenLastCalledWith({ kind: "browser", external: true, id: result.id, conversationId });
  });

  it("uses a full-height panel without a second header and reloads only a new saved version", async () => {
    const panel = (savedContent: string) => <HtmlPreviewCard panel source={{ kind: "file", path: "demo.vue" }} savedContent={savedContent} />;
    await render(panel("initial"));
    expect(node.querySelector("header")).toBeNull();
    expect(node.querySelector("iframe")?.style.height).toBe("100%");
    await render(panel("initial"));
    expect(request).toHaveBeenCalledTimes(1);
    await render(panel("updated"));
    expect(request.mock.calls.map(([input]) => input.kind)).toEqual(["file", "release", "file"]);
  });

  it("embeds only standalone completed assistant preview paths, without a presentation call", async () => {
    const link = "[预览](preview:art/My%20Ride.jsx)";
    const view = (text: string, allow = true, streaming = false) => <MarkdownArtifactScope allowFilePreviews={allow} artifacts={undefined}>
      <AgentMarkdown content={text} streaming={streaming} />
    </MarkdownArtifactScope>;
    await render(view(link, false));
    await render(view(link, true, true));
    await render(view("[源码](art/Ride.jsx)\n\n[坏路径](preview:../outside.jsx)\n\n[错误](preview:https://example.org/page.html)\n\n说明 " + link));
    expect(request).not.toHaveBeenCalled();
    await render(view(link + "\n\n" + link));
    expect(request.mock.calls).toEqual([[{ kind: "file", conversationId, path: "art/My Ride.jsx" }]]);
    expect(node.querySelectorAll("iframe")).toHaveLength(1);
  });

  it("does not fetch a file embed as an image or run an untrusted or partial page", async () => {
    for (const [text, allow, streaming] of [
      ["![片段](Counter.jsx)", false, false],
      ["![未完成](Counter.jsx)", true, true],
      ["段落内 ![应用](Counter.vue)", true, false],
      ["![越界](../outside.html)", true, false],
      ["![远程](https://example.org/app.html)", true, false],
    ] as const) {
      await render(<MarkdownArtifactScope allowFilePreviews={allow} artifacts={undefined}>
        <AgentMarkdown content={text} streaming={streaming} />
      </MarkdownArtifactScope>);
      expect(node.querySelector("iframe, img")).toBeNull();
    }
    expect(request).not.toHaveBeenCalled();
  });

  it.each(["jsx", "tsx", "html", "htm", "vue"])("embeds a standalone %s with bang syntax and leaves a normal link as source", async ext => {
    const open = vi.fn();
    const path = `art/Demo.${ext}`;
    await render(<AgentMarkdownWorkspaceScope onOpenFile={open} projectRootPath="/project">
      <MarkdownArtifactScope allowFilePreviews artifacts={undefined}>
        <AgentMarkdown content={`[源码](${path})\n\n![互动预览](${path})`} />
      </MarkdownArtifactScope>
    </AgentMarkdownWorkspaceScope>);
    expect(request.mock.calls).toEqual([[{ kind: "file", conversationId, path }]]);
    const globe = node.querySelector<HTMLButtonElement>('button[aria-label^="在侧边浏览器打开"]')!;
    await act(async () => { globe.click(); await Promise.resolve(); });
    expect(request).toHaveBeenLastCalledWith({ kind: "browser", id: result.id, conversationId });
    expect(node.querySelectorAll("iframe")).toHaveLength(1);
    expect(node.querySelector("img")).toBeNull();
    act(() => node.querySelector<HTMLAnchorElement>("a[data-file-ref-href]")!.click());
    expect(open).toHaveBeenCalledWith(path);
  });

  it("keeps a running preview when its chat re-renders during a return from history", async () => {
    const page = () => <HtmlPreviewScope client={client} conversationId={conversationId} onOpenFile={vi.fn()}>
      <MarkdownArtifactScope allowFilePreviews artifacts={undefined}>
        <AgentMarkdown content="[预览](preview:Counter.jsx)" />
      </MarkdownArtifactScope>
    </HtmlPreviewScope>;
    await render(page());
    const frame = node.querySelector("iframe")!;
    expect(frame).not.toBeNull();
    await act(async () => { frame.dispatchEvent(new Event("load")); await Promise.resolve(); });
    await render(page());
    expect(node.querySelector("iframe")).toBe(frame);
    expect(request.mock.calls.map(([event]) => event.kind)).toEqual(["file"]);
    expect(node.querySelector('[aria-label="正在加载页面…"]')).toBeNull();
  });

  it("automatically previews closed HTML fences and keeps unfinished fences as source", async () => {
    expect(renderAgentMarkdown("```html\n<h1>页面</h1>\n``` ")).not.toContain("preview-html");
    await render(<AgentMarkdown content={"```html\n<h1>页面</h1>"} />);
    expect(node.querySelector('[data-action="preview-html"]')).toBeNull();
    expect(node.querySelector("iframe")).toBeNull();
    expect(request).not.toHaveBeenCalled();
    await render(<AgentMarkdown content={"```html\n<h1>页面</h1>\n```"} />);
    const block = node.querySelector(".agent-markdown__code-block");
    expect(block?.querySelectorAll("header")).toHaveLength(1);
    expect(block?.querySelector(".cm-editor")).toBeNull();
    expect(request).toHaveBeenCalledWith({ kind: "code", conversationId, html: "<h1>页面</h1>\n" });
    const frame = node.querySelector("iframe");
    act(() => { frame!.dispatchEvent(new Event("load")); });
    expect(frame?.getAttribute("sandbox")).toBe("allow-scripts");
    expect(frame?.getAttribute("src")).toBe(result.url);
    expect(block?.querySelectorAll("header")).toHaveLength(1);
    expect(block?.querySelector("section section")).toBeNull();
    expect(block?.querySelector("pre")).toBeNull();
    expect(block?.querySelector('[aria-label="显示源码"] .lucide-code-xml')).not.toBeNull();
    expect(block?.querySelector('[aria-label="刷新 HTML 预览"]')).toBeNull();
    await click("显示源码");
    expect(node.querySelector('.cm-content')?.textContent).toBe("<h1>页面</h1>");
    expect(node.querySelector('section h1')).toBeNull();
    expect(node.querySelector("iframe")).toBeNull();
    expect(block?.querySelectorAll('button[aria-label^="在侧边浏览器打开"]')).toHaveLength(1);
    await click("在侧边浏览器打开 HTML");
    expect(request).toHaveBeenCalledWith({ kind: "browser", conversationId, id: result.id });
    expect(block?.querySelector('[aria-label="预览 HTML"] .lucide-play')).not.toBeNull();
    await click("预览 HTML");
    expect(request.mock.calls.filter(([input]) => input.kind === "code")).toHaveLength(2);
    expect(node.querySelector('[aria-label="关闭 HTML 预览"]')).toBeNull();
    expect(block?.querySelector(".cm-editor")).toBeNull();
    expect(block?.querySelectorAll("header")).toHaveLength(1);
    expect(request.mock.calls.filter(([input]) => input.kind === "release")).toHaveLength(1);
  });

  it.each(["react", "jsx", "tsx", "vue"])("reuses the isolated preview for a closed %s fence and retains its original source", async tag => {
    const source = tag === "vue" ? '<template><button>Vue</button></template>' : 'export default function App(){return <button>React</button>}';
    await render(<AgentMarkdown content={`\`\`\`${tag}\n${source}`} />);
    expect(request).not.toHaveBeenCalled(); expect(node.querySelector("iframe")).toBeNull();
    await render(<AgentMarkdown content={`\`\`\`${tag}\n${source}\n\`\`\``} />);
    expect(request).toHaveBeenCalledWith({ kind: "code", conversationId, html: source + "\n", language: tag === "vue" ? "vue" : "react" });
    expect(node.querySelectorAll("iframe")).toHaveLength(1);
    expect(node.querySelector("iframe")?.getAttribute("sandbox")).toBe("allow-scripts");
    await click("显示源码");
    expect(node.textContent).toContain(source);
    expect(node.querySelector("iframe")).toBeNull();
  });

  it("does not treat a Markdown file marker as a presentation tool call", async () => {
    const content = "页面已保存。\n\n```html-preview\npages/demo.html\n```";
    await render(<AgentMarkdown content={content} />);
    expect(request).not.toHaveBeenCalled();
    expect(node.querySelector("iframe")).toBeNull();
    expect(node.querySelector("code")?.textContent).toBe("pages/demo.html\n");
  });

  it("lazily retains visited alternatives and copies only the current page", async () => {
    const writeText = vi.fn(() => Promise.resolve());
    vi.stubGlobal("navigator", { clipboard: { writeText } });
    await render(<HtmlPreviewGallery cacheTtlMs={60_000} pages={[
      { title: "清爽版", kind: "code", html: "<div>A</div>" },
      { title: "紧凑版", kind: "code", html: "<button>B</button>" },
      { title: "文件版", kind: "file", path: "pages/c.html" },
    ]} />);
    expect(node.querySelectorAll("iframe")).toHaveLength(1);
    expect(node.querySelector('[aria-label="选择预览方案"]')?.textContent).toContain("1 / 3 · 清爽版");
    expect(node.querySelector<HTMLButtonElement>('[aria-label="上一个方案"]')?.disabled).toBe(true);
    expect(request.mock.calls.filter(([input]) => input.kind === "code")).toHaveLength(1);
    await click("下一个方案");
    expect(node.querySelector('[aria-label="选择预览方案"]')?.textContent).toContain("2 / 3 · 紧凑版");
    expect(request.mock.calls.filter(([input]) => input.kind === "release")).toHaveLength(0);
    expect(node.querySelectorAll("iframe")).toHaveLength(2);
    await click("显示源码");
    expect(node.querySelector(".cm-content")?.textContent).toBe("<button>B</button>");
    await click("复制代码");
    expect(writeText).toHaveBeenCalledWith("<button>B</button>");
    await click("下一个方案");
    expect(node.querySelector<HTMLButtonElement>('[aria-label="下一个方案"]')?.disabled).toBe(true);
    expect(request).toHaveBeenCalledWith({ kind: "file", path: "pages/c.html", conversationId });
    await click("上一个方案");
    expect(node.querySelector('[aria-label="选择预览方案"]')?.textContent).toContain("2 / 3 · 紧凑版");
    expect(node.querySelectorAll("iframe")).toHaveLength(2);
    expect(request.mock.calls.filter(([input]) => input.kind === "code")).toHaveLength(2);
  });

  it("keeps loading feedback after the preview URL is created until the frame is ready", async () => {
    await render(<HtmlPreviewCard source={{ kind: "code", html: "<p>页面</p>" }} initialMode="source" />);
    await click("预览 HTML");
    const frame = node.querySelector("iframe")!;
    expect(node.querySelector('[role="status"]')?.textContent).toContain("正在加载页面");
    expect(node.querySelector('[role="status"] .app-loading-bone')).not.toBeNull();
    expect(node.querySelector('[aria-label="显示源码"]')?.getAttribute("aria-busy")).toBe("true");
    act(() => { frame.dispatchEvent(new Event("load")); });
    expect(node.querySelector('[role="status"]')).toBeNull();
    expect(node.querySelector('[aria-label="显示源码"]')?.getAttribute("aria-busy")).toBe("false");
    await click("显示源码");
    await click("预览 HTML");
    expect(node.querySelector('[role="status"]')).not.toBeNull();
    await click("显示源码");
    expect(node.querySelector("iframe")).toBeNull();
    expect(node.querySelector('[role="status"]')).toBeNull();
    expect(node.querySelector(".cm-content")?.textContent).toBe("<p>页面</p>");
  });

  it("clears loading feedback on its own usable size report without waiting for all page resources", async () => {
    await render(<HtmlPreviewCard source={{ kind: "code", html: "<p>页面</p>" }} />);
    const frame = node.querySelector("iframe")!;
    vi.spyOn(frame, "getBoundingClientRect").mockReturnValue(new DOMRect(0, 0, 720, 320));
    const message = (source: MessageEventSource | null): void => {
      act(() => { window.dispatchEvent(new MessageEvent("message", { source, origin: "null", data: { type: "html-preview.resize", id: result.id, height: 40 } })); });
    };
    message(window);
    expect(node.querySelector('[role="status"]')).not.toBeNull();
    message(frame.contentWindow);
    expect(node.querySelector('[role="status"]')).toBeNull();
    expect(frame.style.height).toBe("40px");
  });

  it("shows a one-line HTML source without a trailing blank line and copies the original", async () => {
    const writeText = vi.fn(() => Promise.resolve());
    vi.stubGlobal("navigator", { clipboard: { writeText } });
    const source = "<p>一行内容</p>\n";
    await render(<HtmlPreviewCard source={{ kind: "code", html: source }} initialMode="source" />);
    expect(node.querySelectorAll(".cm-line")).toHaveLength(1);
    expect(node.querySelector(".cm-line")?.textContent).toBe("<p>一行内容</p>");
    await click("复制代码");
    expect(writeText).toHaveBeenCalledWith(source);
  });

  it("uses a bounded read-only source viewport for a large HTML block and copies its complete source", async () => {
    const writeText = vi.fn(() => Promise.resolve());
    vi.stubGlobal("navigator", { clipboard: { writeText } });
    const source = '<g class="pelican"><circle cx="30" cy="40" r="20"/></g>\n'.repeat(1000);
    await render(<AgentMarkdown content={"```html\n" + source + "```"} />);
    expect(node.querySelector("iframe")).not.toBeNull();
    await click("显示源码");
    expect(node.querySelector(".cm-editor")).not.toBeNull();
    expect(node.querySelector('[contenteditable="true"]')).toBeNull();
    await click("复制代码");
    expect(writeText).toHaveBeenCalledWith(source);
    expect(request.mock.calls.filter(([input]) => input.kind === "code")).toHaveLength(1);
    await click("预览 HTML");
    expect(node.querySelector(".cm-editor")).toBeNull();
    expect(node.querySelector("iframe")).not.toBeNull();
  });

  it("reuses a highlighted HTML source editor across unrelated parent updates", async () => {
    const highlight = vi.spyOn(highlighter, "highlightCode");
    const content = "```html\n<h1>示例</h1>\n```";
    await render(<AgentMarkdown content={content} />);
    await click("显示源码");
    const editor = node.querySelector(".cm-editor");
    expect(editor).not.toBeNull();
    expect(editor?.querySelector(".cm-line span[class]")).not.toBeNull();
    await render(<AgentMarkdown content={content} />);
    expect(node.querySelector(".cm-editor")).toBe(editor);
    expect(highlight).not.toHaveBeenCalled();
  });

  it("switches each HTML fence independently without nesting cards or losing copy", async () => {
    const writeText = vi.fn(() => Promise.resolve());
    vi.stubGlobal("navigator", { clipboard: { writeText } });
    await render(<AgentMarkdown content={"```html\n<p>第一个</p>\n```\n\n```html\n<p>第二个</p>\n```"} />);
    const blocks = node.querySelectorAll(".agent-markdown__code-block");
    expect(blocks).toHaveLength(2);
    expect([...blocks].every(block => block.querySelector("iframe") !== null)).toBe(true);
    await act(async () => { blocks[1]!.querySelector<HTMLButtonElement>('[aria-label="显示源码"]')!.click(); await Promise.resolve(); });
    expect(blocks[0]!.querySelector("iframe")).not.toBeNull();
    expect(blocks[0]!.querySelector("pre")).toBeNull();
    expect(blocks[1]!.querySelector(".cm-content")?.textContent).toBe("<p>第二个</p>");
    await act(async () => { blocks[0]!.querySelector<HTMLButtonElement>('[aria-label="复制代码"]')!.click(); await Promise.resolve(); });
    expect(writeText).toHaveBeenCalledWith("<p>第一个</p>\n");
    expect([...blocks].every(block => block.querySelectorAll("header").length === 1)).toBe(true);
  });

  it("opens local HTML links, clears previews on message updates and leaves external links alone", async () => {
    await render(<AgentMarkdown content="[页面](pages/demo.html) [官网](https://example.com/demo.html)" />);
    await act(async () => { node.querySelector<HTMLAnchorElement>('a[href="pages/demo.html"]')!.click(); await Promise.resolve(); });
    expect(request).toHaveBeenCalledWith({ kind: "file", conversationId, path: "pages/demo.html" });
    await render(<AgentMarkdown content="更新后的消息" />);
    expect(node.querySelector("iframe")).toBeNull();
    expect(request).toHaveBeenCalledWith({ kind: "release", conversationId, id: result.id });
  });

  it("reserves the last measured file height when remounted without leaking it to other sources", async () => {
    const card = <HtmlPreviewCard source={{ kind: "file", path: "art/height-test.jsx" }} />;
    await render(card);
    const frame = node.querySelector("iframe")!;
    vi.spyOn(frame, "getBoundingClientRect").mockReturnValue(new DOMRect(0, 0, 720, 320));
    act(() => { window.dispatchEvent(new MessageEvent("message", { source: frame.contentWindow, origin: "null",
      data: { type: "html-preview.resize", id: result.id, height: 618 } })); });
    await render(null);
    await render(card);
    expect(node.querySelector("iframe")?.style.height).toBe("618px");
    await click("刷新文件预览");
    expect(node.querySelector("iframe")?.style.height).toBe("618px");
    await render(<HtmlPreviewCard source={{ kind: "file", path: "art/another.jsx" }} />);
    expect(node.querySelector("iframe")?.style.height).toBe("320px");
  });

  it("fits natural content within the preview height limits and only accepts messages from its own sandbox", async () => {
    await render(<HtmlPreviewCard source={{ kind: "file", path: "demo.html" }} />);
    const frame = node.querySelector("iframe")!;
    const bounds = vi.spyOn(frame, "getBoundingClientRect").mockReturnValue(new DOMRect(0, 0, 720, 320));
    const resize = (height: unknown, source: MessageEventSource | null = frame.contentWindow, id = result.id, origin = "null"): void => {
      act(() => { window.dispatchEvent(new MessageEvent("message", { source, origin, data: { type: "html-preview.resize", id, height } })); });
    };
    resize(80);
    expect(frame.style.height).toBe("80px");
    resize(24);
    expect(frame.style.height).toBe("24px");
    resize(1);
    expect(frame.style.height).toBe("24px");
    resize(360);
    expect(frame.style.height).toBe("360px");
    resize(361);
    expect(frame.style.height).toBe("360px");
    for (const height of [520, 600, 675]) {
      resize(height);
      expect(frame.style.height).toBe(`${height}px`);
    }
    for (const height of [676, 677, 900, 20_000]) {
      resize(height);
      expect(frame.style.height).toBe("520px");
    }
    resize(675);
    expect(frame.style.height).toBe("675px");
    resize(360);
    bounds.mockReturnValue(new DOMRect());
    resize(1);
    expect(frame.style.height).toBe("360px");
    bounds.mockReturnValue(new DOMRect(0, 0, 720, 720));
    for (const height of [-1, 0, 1_000_000, NaN, "900"]) resize(height);
    resize(900, window);
    resize(900, frame.contentWindow, "00000000-0000-4000-8000-000000000099");
    resize(900, frame.contentWindow, result.id, "https://example.com");
    expect(frame.style.height).toBe("360px");
    resize(430);
    expect(frame.style.height).toBe("430px");
    expect(frame.parentElement?.className).not.toContain("resize-y");
    await click("显示源码");
    await click("预览 HTML");
    resize(999);
    expect(node.querySelector("iframe")?.style.height).not.toBe("999px");
  });

  it("follows the workbench theme without recreating or reloading the preview", async () => {
    const previousTheme = useWorkbenchUiStore.getState().themeMode;
    useWorkbenchUiStore.setState({ themeMode: "light" });
    await render(<HtmlPreviewCard source={{ kind: "code", html: "<p>theme</p>" }} />);
    const frame = node.querySelector("iframe")!;
    const post = vi.spyOn(frame.contentWindow!, "postMessage");
    expect(frame.style.colorScheme).toBe("light");
    act(() => useWorkbenchUiStore.setState({ themeMode: "dark" }));
    expect(node.querySelector("iframe")).toBe(frame);
    expect(frame.style.colorScheme).toBe("dark");
    expect(post).toHaveBeenCalledWith(expect.objectContaining({ type: "html-preview.theme", id: result.id, theme: "dark" }), "*");
    expect(request.mock.calls.filter(([input]) => input.kind === "code")).toHaveLength(1);
    act(() => useWorkbenchUiStore.setState({ themeMode: previousTheme }));
  });

  it("remeasures a cached preview when its container becomes visible without recreating it", async () => {
    let callback: ResizeObserverCallback = () => {};
    const disconnect = vi.fn();
    vi.stubGlobal("ResizeObserver", class {
      constructor(next: ResizeObserverCallback) { callback = next; }
      observe() {}
      disconnect = disconnect;
    });
    await render(<HtmlPreviewCard source={{ kind: "file", path: "demo.html" }} />);
    const frame = node.querySelector("iframe")!;
    const post = vi.spyOn(frame.contentWindow!, "postMessage");
    const observer: ResizeObserver = { observe() {}, unobserve() {}, disconnect };
    const notify = (width: number): void => {
      act(() => callback([{ contentRect: new DOMRect(0, 0, width, 320), target: frame, borderBoxSize: [], contentBoxSize: [], devicePixelContentBoxSize: [] }], observer));
    };
    notify(720);
    expect(post).toHaveBeenLastCalledWith({ type: "html-preview.measure", id: result.id }, "*");
    post.mockClear();
    notify(0);
    expect(post).not.toHaveBeenCalled();
    notify(720);
    expect(post).toHaveBeenCalledTimes(1);
    notify(720);
    expect(post).toHaveBeenCalledTimes(1);
    expect(request.mock.calls.filter(([input]) => input.kind === "file")).toHaveLength(1);
    await click("显示源码");
    expect(disconnect).toHaveBeenCalled();
  });

  it("releases late responses after unmount and lets failed file previews retry", async () => {
    let resolve!: (value: HtmlPreview) => void;
    request.mockImplementationOnce(() => new Promise(done => { resolve = done; }));
    await render(<HtmlPreviewCard source={{ kind: "file", path: "demo.html" }} />);
    await render(null);
    await act(async () => { resolve(result); await Promise.resolve(); });
    expect(request).toHaveBeenCalledWith({ kind: "release", conversationId, id: result.id });
    request.mockRejectedValueOnce(new Error("文件不存在"));
    await render(<HtmlPreviewCard source={{ kind: "file", path: "demo.html" }} />);
    expect(node.querySelector('header [aria-label="HTML 预览错误"]')).not.toBeNull();
    expect(node.querySelector('[role="alert"]')).toBeNull();
    await click("显示源码");
    await click("预览 HTML");
    expect(node.querySelector("iframe")).not.toBeNull();
    await click("显示源码");
    expect(node.querySelector("iframe")).toBeNull();
    await click("预览 HTML");
    expect(node.querySelector("iframe")).not.toBeNull();
  });

  it("keeps browser errors in a focusable title action and clears them after retry", async () => {
    const message = "The workspace did not confirm that the browser tab was opened in time.";
    await render(<HtmlPreviewCard source={{ kind: "file", path: "demo.html" }} />);
    request.mockRejectedValueOnce(new Error(message));
    await click("在侧边浏览器打开 HTML");
    const error = node.querySelector<HTMLButtonElement>('header [aria-label="HTML 预览错误"]');
    expect(error).not.toBeNull();
    expect(error?.nextElementSibling?.getAttribute("aria-label")).toBe("显示源码");
    expect(node.querySelector('[role="alert"]')).toBeNull();
    expect(node.querySelector("iframe")?.getAttribute("src")).toBe(result.url);
    await act(async () => { error!.focus(); await Promise.resolve(); });
    expect(document.querySelector('[role="tooltip"]')?.textContent).toContain(message);
    await click("在侧边浏览器打开 HTML");
    expect(node.querySelector('[aria-label="HTML 预览错误"]')).toBeNull();
  });

  it("highlights a large HTML document without generating the whole document as DOM", async () => {
    const source = '<style>.card { color: red }</style>\n<script>const count = 42;</script>\n' + '<div class="card">内容</div>\n'.repeat(1000);
    await render(<HtmlPreviewCard source={{ kind: "code", html: source }} initialMode="source" />);
    expect(node.querySelector(".cm-line span[class]")).not.toBeNull();
    expect(node.querySelectorAll(".cm-line").length).toBeLessThan(200);
    expect(node.querySelector('[contenteditable="true"]')).toBeNull();
    expect(request).not.toHaveBeenCalled();
  });

  it("marks browser opening immediately and prevents duplicate requests until it settles", async () => {
    await render(<HtmlPreviewCard source={{ kind: "file", path: "demo.html" }} />);
    let finish!: () => void;
    request.mockImplementationOnce(() => new Promise(resolve => { finish = () => resolve(null); }));
    await click("在侧边浏览器打开 HTML");
    const button = node.querySelector<HTMLButtonElement>('[aria-label="在侧边浏览器打开 HTML"]');
    expect(button?.disabled).toBe(true);
    expect(button?.getAttribute("aria-busy")).toBe("true");
    await click("在侧边浏览器打开 HTML");
    expect(request.mock.calls.filter(([input]) => input.kind === "browser")).toHaveLength(1);
    await act(async () => { finish(); await Promise.resolve(); });
    const settled = node.querySelector<HTMLButtonElement>('[aria-label="在侧边浏览器打开 HTML"]');
    expect(settled?.disabled).toBe(false);
    expect(settled?.getAttribute("aria-busy")).toBe("false");
  });

  it("defers iframe remeasurement while OS window resize is active and measures once settled", async () => {
    let callback: ResizeObserverCallback = () => {};
    const disconnect = vi.fn();
    vi.stubGlobal("ResizeObserver", class {
      constructor(next: ResizeObserverCallback) { callback = next; }
      observe() {}
      disconnect = disconnect;
    });
    await render(<HtmlPreviewCard source={{ kind: "file", path: "demo.html" }} />);
    const frame = node.querySelector("iframe")!;
    const post = vi.spyOn(frame.contentWindow!, "postMessage");
    const observer: ResizeObserver = { observe() {}, unobserve() {}, disconnect };
    const notify = (width: number): void => {
      act(() => callback([{ contentRect: new DOMRect(0, 0, width, 320), target: frame, borderBoxSize: [], contentBoxSize: [], devicePixelContentBoxSize: [] }], observer));
    };

    try {
      document.body.dataset.resizingWindow = "true";
      notify(640);
      notify(760);
      expect(post).not.toHaveBeenCalled();

      delete document.body.dataset.resizingWindow;
      act(() => {
        emitWindowResize({ phase: "end" });
      });
      expect(post).toHaveBeenCalledTimes(1);
      expect(post).toHaveBeenLastCalledWith({ type: "html-preview.measure", id: result.id }, "*");
    } finally {
      delete document.body.dataset.resizingWindow;
    }
  });

  it("notifies preview iframes when window resize starts and ends", async () => {
    await render(<HtmlPreviewCard source={{ kind: "file", path: "demo.html" }} />);
    const frame = node.querySelector("iframe")!;
    const post = vi.spyOn(frame.contentWindow!, "postMessage");

    act(() => {
      emitWindowResize({ phase: "start" });
    });
    expect(post).toHaveBeenCalledWith({ type: "html-preview.resizing", id: result.id, active: true }, "*");

    act(() => {
      emitWindowResize({ phase: "end" });
    });
    expect(post).toHaveBeenCalledWith({ type: "html-preview.resizing", id: result.id, active: false }, "*");
  });

  it("forces iframe measurement on resize end when container width changed during active window resize", async () => {
    let callback: ResizeObserverCallback = () => {};
    const disconnect = vi.fn();
    vi.stubGlobal("ResizeObserver", class {
      constructor(next: ResizeObserverCallback) { callback = next; }
      observe() {}
      disconnect = disconnect;
    });
    await render(<HtmlPreviewCard source={{ kind: "file", path: "demo.html" }} />);
    const frame = node.querySelector("iframe")!;
    const post = vi.spyOn(frame.contentWindow!, "postMessage");
    const observer: ResizeObserver = { observe() {}, unobserve() {}, disconnect };

    try {
      document.body.dataset.resizingWindow = "true";
      act(() => {
        emitWindowResize({ phase: "start" });
        callback([{ contentRect: new DOMRect(0, 0, 560, 320), target: frame, borderBoxSize: [], contentBoxSize: [], devicePixelContentBoxSize: [] }], observer);
      });
      expect(post).toHaveBeenCalledTimes(1);
      expect(post).toHaveBeenLastCalledWith({ type: "html-preview.resizing", id: result.id, active: true }, "*");

      delete document.body.dataset.resizingWindow;
      act(() => {
        emitWindowResize({ phase: "end" });
      });
      expect(post).toHaveBeenCalledTimes(2);
      expect(post).toHaveBeenLastCalledWith({ type: "html-preview.resizing", id: result.id, active: false, measure: true }, "*");
    } finally {
      delete document.body.dataset.resizingWindow;
    }
  });
});
