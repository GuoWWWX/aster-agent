// @vitest-environment jsdom
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { emitLivePanelResize } from "../../../components/layout/live-panel-resize.js";
import { UserMessageContent } from "./user-message-content.js";
import { MarkdownLayoutScope } from "../../../components/markdown/markdown-layout-scope.js";

let root: Root | undefined;
const observers: TestResizeObserver[] = [];
let textHeight = 40;
class TestResizeObserver implements ResizeObserver {
  public target: Element = document.createElement("p");
  public constructor(private readonly callback: ResizeObserverCallback) { observers.push(this); }
  public observe(target: Element): void { this.target = target; }
  public disconnect(): void {}
  public unobserve(): void {}
  public resize(width = 300): void { this.callback([{ target: this.target, contentRect: new DOMRect(0, 0, width, textHeight),
    borderBoxSize: [], contentBoxSize: [], devicePixelContentBoxSize: [] }], this); }
}
beforeEach(() => {
  Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });
  textHeight = 40;
  vi.stubGlobal("ResizeObserver", TestResizeObserver);
  vi.spyOn(HTMLElement.prototype, "scrollHeight", "get").mockImplementation(() => textHeight);
  const computedStyle = document.createElement("p").style; computedStyle.lineHeight = "20px";
  vi.spyOn(window, "getComputedStyle").mockReturnValue(computedStyle);
});
afterEach(() => { act(() => root?.unmount()); root = undefined; observers.length = 0; document.body.replaceChildren(); delete document.body.dataset.resizingPanel; vi.restoreAllMocks(); vi.unstubAllGlobals(); });
function render(content: string, measured = true): HTMLDivElement {
  const container = document.createElement("div"); document.body.append(container); root = createRoot(container);
  act(() => root?.render(<UserMessageContent content={content} />));
  if (measured) act(() => observers.at(-1)?.resize());
  return container;
}
it("waits for browser layout before measuring and ignores hidden cached messages", () => {
  const measure = vi.spyOn(window, "getComputedStyle");
  textHeight = 260;
  const container = render("长消息\n".repeat(20), false);
  expect(measure).not.toHaveBeenCalled();
  act(() => observers.at(-1)?.resize());
  expect(container.querySelector("button")?.textContent).toContain("展开全文");
  measure.mockClear();
  act(() => observers.at(-1)?.resize(0));
  expect(measure).not.toHaveBeenCalled();
  expect(container.querySelector("button")?.textContent).toContain("展开全文");
});
it("notifies the conversation when deferred folding changes the whole message height", () => {
  const resized = vi.fn(); textHeight = 260;
  const container = document.createElement("div"); document.body.append(container); root = createRoot(container);
  act(() => root?.render(<MarkdownLayoutScope onResize={resized}><UserMessageContent content="长消息" /></MarkdownLayoutScope>));
  const body = container.querySelector("[data-user-message-content]");
  const markdownBody = container.querySelector(".user-message-content__markdown");
  const observer = observers.find(candidate => candidate.target === body);
  expect(observer).toBeDefined();
  expect(resized).not.toHaveBeenCalled();
  act(() => observer?.resize()); expect(resized).toHaveBeenCalledTimes(1);
  act(() => observers.find(candidate => candidate.target === markdownBody)?.resize());
  expect(container.querySelector("button")?.textContent).toContain("展开全文");
  act(() => observer?.resize());
  expect(resized).toHaveBeenCalledTimes(2);
});
it("leaves short and medium messages up to ten lines visible without a disclosure", () => {
  textHeight = 180;
  const container = render("九行以内的消息");
  expect(container.querySelector(".user-message-content__markdown")?.textContent).toContain("九行以内的消息");
  expect(container.querySelector("button")).toBeNull();
});
it("folds overflowing markdown body above ten lines with a bottom-centered toggle without truncating the original", () => {
  textHeight = 260;
  const content = "长消息\n".repeat(20); const container = render(content);
  const toggleRow = container.querySelector<HTMLElement>(".user-message-content__toggle-row");
  const button = toggleRow?.querySelector<HTMLButtonElement>("button") ?? null;
  const markdownBody = container.querySelector(".user-message-content__markdown");
  expect(toggleRow).not.toBeNull();
  expect(button).not.toBeNull();
  expect(button!.getAttribute("aria-expanded")).toBe("false");
  expect(markdownBody?.classList.contains("user-message-content__markdown--collapsed")).toBe(true);
  expect(markdownBody?.querySelectorAll("br").length).toBeGreaterThanOrEqual(19);
  act(() => button!.click());
  expect(button!.getAttribute("aria-expanded")).toBe("true");
  expect(markdownBody?.classList.contains("user-message-content__markdown--collapsed")).toBe(false);
  act(() => button!.click());
  expect(button!.getAttribute("aria-expanded")).toBe("false");
});
it("expands when clicking anywhere on a collapsed bubble while ignoring text selections and nested interactive buttons", () => {
  textHeight = 260;
  const content = "@前端开发 长消息\n".repeat(15);
  const onMentionClick = vi.fn();
  const container = document.createElement("div");
  document.body.append(container);
  root = createRoot(container);
  act(() => {
    root?.render(
      <article className="chat-message" data-role="user">
        <UserMessageContent
          content={content}
          inlineReferences={[{
            label: "@前端开发",
            content: <button type="button" onClick={onMentionClick}>@前端开发</button>,
          }]}
        />
      </article>,
    );
  });
  act(() => observers.at(-1)?.resize());

  const bubble = container.querySelector<HTMLElement>(".chat-message")!;
  const toggleButton = container.querySelector<HTMLButtonElement>("button[aria-controls]")!;
  const markdownBody = container.querySelector<HTMLElement>(".user-message-content__markdown")!;
  expect(bubble.dataset.expandable).toBe("true");
  expect(toggleButton.getAttribute("aria-expanded")).toBe("false");

  // Clicking a nested mention button must not trigger expand.
  const mentionButton = markdownBody.querySelector<HTMLButtonElement>("button")!;
  act(() => mentionButton.click());
  expect(onMentionClick).toHaveBeenCalledOnce();
  expect(toggleButton.getAttribute("aria-expanded")).toBe("false");

  // Active text selection must not trigger expand.
  const selectionSpy = vi.spyOn(window, "getSelection").mockReturnValue({
    toString: () => "长消息",
  } as Selection);
  act(() => markdownBody.click());
  expect(toggleButton.getAttribute("aria-expanded")).toBe("false");
  selectionSpy.mockRestore();

  // Clicking the outer bubble expands the collapsed message.
  act(() => bubble.click());
  expect(toggleButton.getAttribute("aria-expanded")).toBe("true");
  expect(bubble.dataset.expandable).toBeUndefined();

  // Clicking the bubble again while expanded keeps it expanded.
  act(() => markdownBody.click());
  expect(toggleButton.getAttribute("aria-expanded")).toBe("true");

  // Clicking the toggle collapses it, and clicking the body expands it again.
  act(() => toggleButton.click());
  expect(toggleButton.getAttribute("aria-expanded")).toBe("false");
  act(() => markdownBody.click());
  expect(toggleButton.getAttribute("aria-expanded")).toBe("true");
});
it("detects wrapping after resize and folds edited text afresh", () => {
  const container = render("一段会因窗口变窄而换行的消息");
  act(() => { textHeight = 240; observers.at(-1)?.resize(); });
  expect(container.querySelector("button")?.textContent).toContain("展开全文");
  act(() => container.querySelector<HTMLButtonElement>("button")?.click());
  act(() => root?.render(<UserMessageContent content="编辑后的另一条长消息" />));
  act(() => observers.at(-1)?.resize());
  expect(container.querySelector("button")?.getAttribute("aria-expanded")).toBe("false");
});

it("defers overflow measurement while dragging a panel divider and flushes once drag ends", () => {
  const measure = vi.spyOn(window, "getComputedStyle");
  textHeight = 260;
  const container = render("长消息\n".repeat(20), false);
  document.body.dataset.resizingPanel = "true";
  act(() => {
    observers.at(-1)?.resize(320);
  });
  expect(measure).not.toHaveBeenCalled();
  expect(container.querySelector("button")).toBeNull();

  delete document.body.dataset.resizingPanel;
  act(() => {
    emitLivePanelResize({ id: "right-workspace", phase: "end", size: 420 });
  });
  expect(measure).toHaveBeenCalledOnce();
  expect(container.querySelector("button")?.textContent).toContain("展开全文");
});

it("renders attributed quote blocks as styled cards with preserved inline mentions and searchable text", () => {
  const container = document.createElement("div");
  document.body.append(container);
  root = createRoot(container);
  const content = [
    "@前端开发 请帮我看一下",
    "",
    "> 引用自对话「主对话」（对话 · AI 回复）",
    ">",
    "> ，单靠算日子不可靠。",
    "",
    "补充说明",
  ].join("\n");

  act(() => {
    root?.render(
      <UserMessageContent
        content={content}
        inlineReferences={[{ label: "@前端开发", content: <button type="button">@前端开发</button> }]}
      />,
    );
  });

  const quote = container.querySelector<HTMLElement>('[data-user-message-quote="true"]')!;
  expect(quote).not.toBeNull();
  expect(quote.dataset.sourceKind).toBe("chat");
  expect(container.textContent).not.toContain("> 引用自");
  expect(quote.querySelector(".user-message-quote__source")?.textContent).toBe("主对话");
  expect(quote.querySelector(".user-message-quote__meta")?.textContent).toBe("AI 回复");
  expect(quote.querySelector(".user-message-quote__body")?.textContent).toBe("，单靠算日子不可靠。");
  expect(container.querySelector(".user-message-content__markdown button")?.textContent).toBe("@前端开发");
});

it("renders Markdown headings, emphasis, inline code, and lists inside user bubbles", () => {
  const container = render("### 任务目标\n\n请检查 **关键字段** 和 `todos.json`：\n\n- 合并重复项");
  const body = container.querySelector(".user-message-content__markdown")!;
  expect(body.querySelector("h3")?.textContent).toBe("任务目标");
  expect(body.querySelector("strong")?.textContent).toBe("关键字段");
  expect(body.querySelector("code")?.textContent).toBe("todos.json");
  expect(body.querySelector("li")?.textContent).toBe("合并重复项");
});

it("keeps collapse disclosure stable for overflowing quote cards across expand and resize events", () => {
  textHeight = 200;
  vi.spyOn(HTMLElement.prototype, "clientHeight", "get").mockReturnValue(120);
  const content = [
    "问题如下",
    "",
    "> 引用自对话「主对话」（对话 · AI 回复）",
    ">",
    "> 第一行\n> 第二行\n> 第三行\n> 第四行\n> 第五行",
  ].join("\n");

  const container = render(content);
  const flow = container.querySelector<HTMLElement>(".user-message-content__flow")!;
  expect(flow.classList.contains("user-message-content__flow--collapsed")).toBe(true);
  const toggleButton = container.querySelector<HTMLButtonElement>('button[aria-controls]')!;
  expect(toggleButton.textContent).toContain("展开全文");
  expect(toggleButton.classList.contains("select-none")).toBe(true);
  expect(toggleButton.dataset.selectionIgnore).toBe("true");
  expect(flow.closest('[data-selection-ignore="true"]')).toBeNull();
  expect(toggleButton.getAttribute("aria-expanded")).toBe("false");

  act(() => {
    toggleButton.click();
  });
  expect(flow.classList.contains("user-message-content__flow--collapsed")).toBe(false);
  expect(toggleButton.textContent).toContain("收起");
  expect(toggleButton.dataset.selectionIgnore).toBe("true");
  expect(toggleButton.getAttribute("aria-expanded")).toBe("true");

  // Triggering ResizeObserver while expanded must not clear the collapse button.
  textHeight = 120;
  act(() => {
    observers.find((candidate) => candidate.target === flow)?.resize(320);
  });
  expect(container.querySelector<HTMLButtonElement>('button[aria-controls]')?.textContent).toContain("收起");

  act(() => {
    container.querySelector<HTMLButtonElement>('button[aria-controls]')?.click();
  });
  expect(flow.classList.contains("user-message-content__flow--collapsed")).toBe(true);
  expect(container.querySelector<HTMLButtonElement>('button[aria-controls]')?.textContent).toContain("展开全文");
});
