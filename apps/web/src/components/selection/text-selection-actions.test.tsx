// @vitest-environment jsdom
import { act, useRef } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { TooltipProvider } from "@agent/ui";
import { TextSelectionOverlay } from "./selection-action-popover.js";
import {
  appendQuoteToDraft,
  buildComposerQuoteItem,
  computeSelectionToolbarPosition,
  fileBaseName,
  findInlineQuoteRanges,
  formatBrowserSourceLabel,
  formatComposerQuotesForSubmit,
  formatInlineQuoteToken,
  formatQuotedSnippet,
  formatQuotePreviewSnippet,
  insertInlineQuoteIntoDraft,
  isEditableSelectionTarget,
  parseUserMessageQuoteSegments,
} from "./text-selection-actions.js";

let root: Root | null = null;
let container: HTMLDivElement | null = null;
const originalRangeBoundingRect = Object.getOwnPropertyDescriptor(
  Range.prototype,
  "getBoundingClientRect",
);

beforeEach(() => {
  Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });
  vi.stubGlobal("ResizeObserver", class {
    disconnect(): void {}
    observe(): void {}
    unobserve(): void {}
  });
});

afterEach(() => {
  window.getSelection()?.removeAllRanges();
  if (originalRangeBoundingRect === undefined) {
    delete (Range.prototype as unknown as Record<string, unknown>).getBoundingClientRect;
  } else {
    Object.defineProperty(Range.prototype, "getBoundingClientRect", originalRangeBoundingRect);
  }
  act(() => root?.unmount());
  root = null;
  container?.remove();
  container = null;
  document.body.replaceChildren();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

function renderOverlay({
  canSideAsk = true,
  onCopy = vi.fn(),
  onQuote = vi.fn(),
  onSideAsk = vi.fn(),
}: {
  canSideAsk?: boolean;
  onCopy?: (text: string) => void;
  onQuote?: (text: string, sourceLabel?: string) => void;
  onSideAsk?: (text: string, sourceLabel?: string) => void;
} = {}) {
  function Harness() {
    const ref = useRef<HTMLDivElement | null>(null);
    return (
      <TooltipProvider>
        <div ref={ref} data-testid="surface">
          <p data-testid="selectable">这是一段可供引用的对话内容。</p>
          <textarea data-testid="editable" defaultValue="可编辑输入内容" />
          <div data-selection-ignore="true">
            <span data-testid="ignored">被忽略的区域</span>
          </div>
          <TextSelectionOverlay
            canSideAsk={canSideAsk}
            containerRef={ref}
            sourceLabel="assistant"
            onCopy={onCopy}
            onQuote={onQuote}
            onSideAsk={onSideAsk}
          />
        </div>
      </TooltipProvider>
    );
  }
  container = document.createElement("div");
  document.body.append(container);
  root = createRoot(container);
  act(() => {
    root?.render(<Harness />);
  });
  return { onCopy, onQuote, onSideAsk };
}

function selectNodeText(element: Element): void {
  Object.defineProperty(Range.prototype, "getBoundingClientRect", {
    configurable: true,
    value: () => new DOMRect(160, 180, 180, 22),
  });
  const range = document.createRange();
  range.selectNodeContents(element);
  const selection = window.getSelection()!;
  selection.removeAllRanges();
  selection.addRange(range);
}

describe("text-selection-actions", () => {
  it("formats markdown blockquotes and appends cleanly to existing drafts", () => {
    expect(formatQuotedSnippet("  第一行\r\n\r\n第二行  ")).toBe("> 第一行\n>\n> 第二行\n\n");
    expect(formatQuotedSnippet("摘要内容", "docs/guide.md")).toBe(
      "> 引用自 `docs/guide.md`\n>\n> 摘要内容\n\n",
    );
    expect(appendQuoteToDraft("", "> 引用\n\n")).toBe("> 引用\n\n");
    expect(appendQuoteToDraft("已有提问", "> 引用\n\n")).toBe("已有提问\n\n> 引用\n\n");
    expect(appendQuoteToDraft("已有提问\n", "> 引用\n\n")).toBe("已有提问\n\n> 引用\n\n");
  });

  it("positions the selection toolbar above by default and flips below near top edge", () => {
    const above = computeSelectionToolbarPosition(
      new DOMRect(200, 120, 160, 20),
      { width: 1000, height: 800 },
      { width: 260, height: 32 },
    );
    expect(above).toEqual({ left: 150, top: 80, placement: "above" });

    const below = computeSelectionToolbarPosition(
      new DOMRect(10, 12, 80, 20),
      { width: 400, height: 800 },
      { width: 260, height: 32 },
    );
    expect(below).toEqual({ left: 8, top: 40, placement: "below" });
  });

  it("identifies editable inputs and ignored containers", () => {
    const wrapper = document.createElement("div");
    wrapper.innerHTML = `
      <textarea id="ta"></textarea>
      <div class="cm-editor"><span id="cm-inner">code</span></div>
      <div data-selection-ignore="true"><span id="ig-inner">x</span></div>
      <p id="plain">text</p>
    `;
    expect(isEditableSelectionTarget(wrapper.querySelector("#ta"))).toBe(true);
    expect(isEditableSelectionTarget(wrapper.querySelector("#cm-inner"))).toBe(true);
    expect(isEditableSelectionTarget(wrapper.querySelector("#cm-inner"), { allowCodeMirror: true })).toBe(false);
    expect(isEditableSelectionTarget(wrapper.querySelector("#ta"), { allowCodeMirror: true })).toBe(true);
    expect(isEditableSelectionTarget(wrapper.querySelector("#ig-inner"))).toBe(true);
    expect(isEditableSelectionTarget(wrapper.querySelector("#plain"))).toBe(false);
  });

  it("formats quote Tag excerpts, browser labels, and multi-source submission blocks", () => {
    expect(fileBaseName("src/features/chat/workspace-content.tsx")).toBe("workspace-content.tsx");
    expect(formatBrowserSourceLabel("", "https://docs.example.com/api")).toBe("docs.example.com");
    expect(formatQuotePreviewSnippet("  第一行\n\n第二行  多空格  ", 12)).toBe("第一行 第二行 多空格");
    expect(formatQuotePreviewSnippet("a".repeat(30), 10)).toBe("aaaaaaaaa…");

    const fileQuote = buildComposerQuoteItem({
      lineRange: "L10-L15",
      sourceDetail: "src/app.ts",
      sourceKind: "file",
      sourceLabel: "app.ts",
      text: "const ok = true;",
    })!;
    const browserQuote = buildComposerQuoteItem({
      sourceDetail: "https://example.com/guide",
      sourceKind: "browser",
      sourceLabel: "Guide",
      text: "Browser snippet",
    })!;
    const chatQuote = buildComposerQuoteItem({
      sourceDetail: "主对话",
      sourceKind: "chat",
      sourceLabel: "对话 · AI 回复",
      text: "Chat answer",
    })!;

    expect(formatComposerQuotesForSubmit([fileQuote, browserQuote, chatQuote], "请对比这三处")).toBe(
      "> 引用自文件 `src/app.ts`（L10-L15）\n>\n> const ok = true;\n\n"
      + "> 引用自浏览器「Guide」（https://example.com/guide）\n>\n> Browser snippet\n\n"
      + "> 引用自对话「主对话」（对话 · AI 回复）\n>\n> Chat answer\n\n"
      + "请对比这三处",
    );

    const inlineDraft = `先看${fileQuote.token}再对比${browserQuote.token}然后说明差异`;
    expect(findInlineQuoteRanges(inlineDraft, [fileQuote, browserQuote])).toHaveLength(2);
    expect(formatComposerQuotesForSubmit([fileQuote, browserQuote], inlineDraft)).toBe(
      "先看\n\n"
      + "> 引用自文件 `src/app.ts`（L10-L15）\n>\n> const ok = true;\n\n"
      + "再对比\n\n"
      + "> 引用自浏览器「Guide」（https://example.com/guide）\n>\n> Browser snippet\n\n"
      + "然后说明差异",
    );
  });

  it("inserts inline quote tokens at cursor/selection cleanly without splitting existing tokens", () => {
    const first = insertInlineQuoteIntoDraft({
      draftText: "请看这里的代码",
      quotes: [],
      payload: {
        lineRange: "L1-L2",
        sourceDetail: "src/app.ts",
        sourceKind: "file",
        sourceLabel: "app.ts",
        text: "const x = 1;",
      },
      selectionStart: 2,
      selectionEnd: 2,
    });
    expect(first.status).toBe("inserted");
    expect(first.nextQuotes).toHaveLength(1);
    const firstToken = first.nextQuotes[0]!.token;
    expect(firstToken).toBe(
      formatInlineQuoteToken({
        lineRange: "L1-L2",
        sourceLabel: "app.ts",
        text: "const x = 1;",
      }),
    );
    expect(first.nextText).toBe(`请看 ${firstToken} 这里的代码`);
    expect(first.nextCaret).toBe(`请看 ${firstToken} `.length);

    // Caret strictly inside an existing token snaps outward instead of slicing the token.
    const tokenStart = first.nextText.indexOf(firstToken);
    const second = insertInlineQuoteIntoDraft({
      draftText: first.nextText,
      quotes: first.nextQuotes,
      payload: {
        sourceKind: "terminal",
        sourceLabel: "npm test",
        text: "PASS 12 tests",
      },
      selectionStart: tokenStart + 3,
      selectionEnd: tokenStart + 3,
    });
    expect(second.status).toBe("inserted");
    expect(second.nextQuotes).toHaveLength(2);
    expect(findInlineQuoteRanges(second.nextText, second.nextQuotes)).toHaveLength(2);

    // Duplicate quote does not insert a second token and positions caret after the existing token.
    const duplicate = insertInlineQuoteIntoDraft({
      draftText: first.nextText,
      quotes: first.nextQuotes,
      payload: {
        lineRange: "L1-L2",
        sourceDetail: "src/app.ts",
        sourceKind: "file",
        sourceLabel: "app.ts",
        text: "const x = 1;",
      },
      selectionStart: 0,
      selectionEnd: 0,
    });
    expect(duplicate.status).toBe("duplicate");
    expect(duplicate.nextText).toBe(first.nextText);
    expect(duplicate.nextCaret).toBe(tokenStart + firstToken.length + 1);
  });

  it("parses all attributed quote block formats for sent user message cards while ignoring fenced code blocks", () => {
    expect(parseUserMessageQuoteSegments("普通文本\n> 非结构化引用")).toBeNull();

    const codeFenceOnly = [
      "示例：",
      "```markdown",
      "> 引用自文件 `src/example.ts`（L1-L3）",
      ">",
      "> const hidden = true;",
      "```",
    ].join("\n");
    expect(parseUserMessageQuoteSegments(codeFenceOnly)).toBeNull();

    const content = [
      "请先看",
      "",
      "> 引用自对话「项目开发启动与构建规则总结 · AI 回复」（对话 · 项目开发启动与构建规则总结）",
      ">",
      "> 单靠算日子不可靠。",
      "> 建议采用可靠方式。",
      "",
      "> 引用自对话「主对话」（对话 · AI 回复）",
      ">",
      "> 群聊片段",
      "",
      "> 引用自文件 `apps/web/src/app.tsx`（L12-L18）",
      ">",
      "> const ok = true;",
      "",
      "> 引用自文件变更 `src/diff.ts`",
      ">",
      "> + added line",
      "",
      "> 引用自浏览器「API 文档」（https://docs.example.com/guide）",
      ">",
      "> Browser excerpt",
      "",
      "> 引用自终端输出 `pnpm test`",
      ">",
      "> PASS 10 tests",
      "",
      "> 引用自 `自定义来源`",
      ">",
      "> Custom excerpt",
      "",
      "再说明原因",
    ].join("\n");

    expect(parseUserMessageQuoteSegments(content)).toEqual([
      { kind: "text", text: "请先看" },
      {
        kind: "quote",
        quote: {
          sourceKind: "chat",
          title: "项目开发启动与构建规则总结 · AI 回复",
          meta: undefined,
          body: "单靠算日子不可靠。\n建议采用可靠方式。",
        },
      },
      {
        kind: "quote",
        quote: {
          sourceKind: "chat",
          title: "主对话",
          meta: "AI 回复",
          body: "群聊片段",
        },
      },
      {
        kind: "quote",
        quote: {
          sourceKind: "file",
          title: "app.tsx",
          filePath: "apps/web/src/app.tsx",
          tooltip: "apps/web/src/app.tsx",
          meta: "L12-L18",
          body: "const ok = true;",
        },
      },
      {
        kind: "quote",
        quote: {
          sourceKind: "diff",
          title: "diff.ts",
          filePath: "src/diff.ts",
          tooltip: "src/diff.ts",
          meta: "文件变更",
          body: "+ added line",
        },
      },
      {
        kind: "quote",
        quote: {
          sourceKind: "browser",
          title: "API 文档",
          meta: "docs.example.com",
          metaTooltip: "https://docs.example.com/guide",
          body: "Browser excerpt",
        },
      },
      {
        kind: "quote",
        quote: {
          sourceKind: "terminal",
          title: "pnpm test",
          body: "PASS 10 tests",
        },
      },
      {
        kind: "quote",
        quote: {
          sourceKind: "selection",
          title: "自定义来源",
          body: "Custom excerpt",
        },
      },
      { kind: "text", text: "再说明原因" },
    ]);
  });
});

describe("TextSelectionOverlay", () => {
  it("retains the Office location on a selected excerpt", async () => {
    const onQuote = vi.fn();
    renderOverlay({ onQuote });
    const paragraph = container!.querySelector('[data-testid="selectable"]')!;
    paragraph.setAttribute("data-quote-location", "预算!B7");
    selectNodeText(paragraph);
    await act(async () => {
      document.dispatchEvent(new MouseEvent("mouseup", { bubbles: true, button: 0 }));
      await Promise.resolve();
    });
    const button = Array.from(document.querySelectorAll<HTMLButtonElement>('[role="toolbar"] button'))
      .find(item => item.textContent?.includes("引用"));
    act(() => button?.click());
    expect(onQuote.mock.calls[0]?.[2]).toMatchObject({ lineRange: "预算!B7" });
  });
  it("shows floating selection actions and invokes quote, side-ask, and copy", async () => {
    const { onCopy, onQuote, onSideAsk } = renderOverlay();
    const paragraph = container!.querySelector('[data-testid="selectable"]')!;

    selectNodeText(paragraph);
    await act(async () => {
      document.dispatchEvent(new MouseEvent("mouseup", { bubbles: true, button: 0 }));
      await Promise.resolve();
    });

    const toolbar = document.body.querySelector<HTMLElement>('[role="toolbar"]');
    expect(toolbar).not.toBeNull();
    expect(toolbar?.textContent).toContain("引用");
    expect(toolbar?.textContent).toContain("旁路提问");
    expect(toolbar?.textContent).toContain("复制");

    const buttons = Array.from(toolbar!.querySelectorAll("button"));
    act(() => {
      buttons.find((button) => button.textContent?.includes("引用"))!.click();
    });
    expect(onQuote).toHaveBeenCalledWith("这是一段可供引用的对话内容。", "assistant");
    expect(document.body.querySelector('[role="toolbar"]')).toBeNull();

    selectNodeText(paragraph);
    await act(async () => {
      document.dispatchEvent(new MouseEvent("mouseup", { bubbles: true, button: 0 }));
      await Promise.resolve();
    });
    const toolbar2 = document.body.querySelector<HTMLElement>('[role="toolbar"]')!;
    act(() => {
      Array.from(toolbar2.querySelectorAll("button"))
        .find((button) => button.textContent?.includes("旁路提问"))!
        .click();
    });
    expect(onSideAsk).toHaveBeenCalledWith("这是一段可供引用的对话内容。", "assistant");

    selectNodeText(paragraph);
    await act(async () => {
      document.dispatchEvent(new MouseEvent("mouseup", { bubbles: true, button: 0 }));
      await Promise.resolve();
    });
    const toolbar3 = document.body.querySelector<HTMLElement>('[role="toolbar"]')!;
    await act(async () => {
      Array.from(toolbar3.querySelectorAll("button"))
        .find((button) => button.textContent?.includes("复制"))!
        .click();
      await Promise.resolve();
    });
    expect(onCopy).toHaveBeenCalledWith("这是一段可供引用的对话内容。");
  });

  it("handles Ctrl+L and Ctrl+E shortcuts and unified right-click menu on selections", async () => {
    const { onCopy, onQuote, onSideAsk } = renderOverlay();
    const paragraph = container!.querySelector('[data-testid="selectable"]')!;

    selectNodeText(paragraph);
    act(() => {
      window.dispatchEvent(new KeyboardEvent("keydown", { bubbles: true, ctrlKey: true, key: "l" }));
    });
    expect(onQuote).toHaveBeenCalledWith("这是一段可供引用的对话内容。", "assistant");

    selectNodeText(paragraph);
    act(() => {
      window.dispatchEvent(new KeyboardEvent("keydown", { bubbles: true, ctrlKey: true, key: "e" }));
    });
    expect(onSideAsk).toHaveBeenCalledWith("这是一段可供引用的对话内容。", "assistant");

    selectNodeText(paragraph);
    await act(async () => {
      paragraph.dispatchEvent(new MouseEvent("contextmenu", { bubbles: true, clientX: 80, clientY: 90 }));
      await Promise.resolve();
    });
    const menu = document.body.querySelector<HTMLElement>('[role="menu"]');
    expect(menu).not.toBeNull();
    expect(menu?.textContent).toContain("复制");
    expect(menu?.textContent).toContain("引用到对话");
    expect(menu?.textContent).toContain("旁路提问");

    await act(async () => {
      Array.from(menu!.querySelectorAll("button"))
        .find((button) => button.textContent?.includes("复制"))!
        .click();
      await Promise.resolve();
    });
    expect(onCopy).toHaveBeenCalledWith("这是一段可供引用的对话内容。");
  });

  it("ignores selections inside editable or data-selection-ignore regions", async () => {
    renderOverlay();
    const ignored = container!.querySelector('[data-testid="ignored"]')!;
    selectNodeText(ignored);
    await act(async () => {
      document.dispatchEvent(new MouseEvent("mouseup", { bubbles: true, button: 0 }));
      await Promise.resolve();
    });
    expect(document.body.querySelector('[role="toolbar"]')).toBeNull();

    await act(async () => {
      ignored.dispatchEvent(new MouseEvent("contextmenu", { bubbles: true, clientX: 40, clientY: 40 }));
      await Promise.resolve();
    });
    expect(document.body.querySelector('[role="menu"]')).toBeNull();
  });
});
