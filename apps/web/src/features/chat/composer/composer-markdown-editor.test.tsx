// @vitest-environment jsdom
import { DEFAULT_AGENT_DIRECTORY_CONFIGURATION } from "@agent/protocol";
import { MockAgentClient } from "@agent/client";
import { TooltipProvider } from "@agent/ui";
import { act, createRef, useState } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { createProjectSession } from "../../projects/sessions/project-session-model.js";
import { ConversationWorkspace } from "../workspace-content.js";
import type { ComposerInputHandle } from "./composer-input-handle.js";
import { ComposerMarkdownEditor } from "./composer-markdown-editor.js";
import type { ComposerReferenceRange } from "./composer-reference-ranges.js";
import { findComposerInput, getComposerValue, setComposerSelection } from "./composer-test-utils.js";

let root: Root | undefined;

class TestResizeObserver implements ResizeObserver {
  observe(): void {}
  unobserve(): void {}
  disconnect(): void {}
}

beforeEach(() => {
  Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });
  vi.stubGlobal("ResizeObserver", TestResizeObserver);
  const createRange = document.createRange.bind(document);
  vi.spyOn(document, "createRange").mockImplementation(() => {
    const range = createRange();
    range.getClientRects = () => Object.assign([], { item: () => null });
    range.getBoundingClientRect = () => new DOMRect();
    return range;
  });
});

afterEach(() => {
  act(() => root?.unmount());
  root = undefined;
  document.body.replaceChildren();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

async function flush(): Promise<void> {
  for (let index = 0; index < 4; index += 1) {
    await new Promise((resolve) => window.setTimeout(resolve, 0));
  }
}

describe("ComposerMarkdownEditor", () => {
  it("renders Markdown live across unfocused/other lines and reveals raw source only on the cursor line", async () => {
    const sample = "# 标题\n请看 **加粗** 和 `code`\n- 列表项";
    const container = document.createElement("div");
    document.body.append(container);
    root = createRoot(container);
    const ref = createRef<ComposerInputHandle>();

    act(() => {
      root?.render(
        <ComposerMarkdownEditor
          composerRef={ref}
          query={null}
          value={sample}
        />,
      );
    });

    const input = findComposerInput(container);
    const lines = (): HTMLElement[] => [...input.querySelectorAll<HTMLElement>(".cm-line")];

    // Unfocused initial state: all lines are rendered live (no raw `# `, `**`, `` ` ``, or `- ` markers).
    expect(lines()[0]?.textContent).toBe("标题");
    expect(lines()[0]?.classList.contains("mk-cm-h1")).toBe(true);
    expect(lines()[1]?.textContent).toBe("请看 加粗 和 code");
    expect(lines()[1]?.querySelector(".mk-cm-strong")?.textContent).toBe("加粗");
    expect(lines()[1]?.querySelector(".mk-cm-inline-code")?.textContent).toBe("code");
    expect(lines()[2]?.querySelector(".mk-cm-bullet")).not.toBeNull();

    // Focus editor and place cursor on line 2: line 2 shows raw Markdown, lines 1 & 3 stay rendered.
    act(() => {
      input.focus();
      input.dispatchEvent(new FocusEvent("focus"));
    });
    const line2MidOffset = sample.indexOf("加粗") + 1;
    setComposerSelection(input, line2MidOffset);

    expect(lines()[0]?.textContent).toBe("标题");
    expect(lines()[1]?.textContent).toBe("请看 **加粗** 和 `code`");
    expect(lines()[2]?.querySelector(".mk-cm-bullet")).not.toBeNull();

    // Move cursor to line 1: line 1 reveals `# 标题`, while line 2 snaps back to rendered form.
    setComposerSelection(input, 2);
    expect(lines()[0]?.textContent).toBe("# 标题");
    expect(lines()[1]?.textContent).toBe("请看 加粗 和 code");

    // Blur editor: every line returns to rendered presentation.
    await act(async () => {
      input.blur();
      input.dispatchEvent(new FocusEvent("blur"));
      await flush();
    });
    expect(lines()[0]?.textContent).toBe("标题");
    expect(lines()[1]?.textContent).toBe("请看 加粗 和 code");
  });

  it("lets Enter submit via onKeyDown when prevented and allows Shift+Enter to insert a newline", () => {
    const sample = "第一行";
    const container = document.createElement("div");
    document.body.append(container);
    root = createRoot(container);
    const ref = createRef<ComposerInputHandle>();
    const onValueChange = vi.fn();

    function Controlled() {
      const [text, setText] = useState(sample);
      return (
        <ComposerMarkdownEditor
          composerRef={ref}
          query={null}
          value={text}
          onKeyDown={(event) => {
            if (event.key === "Enter" && !event.shiftKey) {
              event.preventDefault();
            }
          }}
          onValueChange={(next, caret) => {
            setText(next);
            onValueChange(next, caret);
          }}
        />
      );
    }

    act(() => {
      root?.render(<Controlled />);
    });

    const input = findComposerInput(container);
    setComposerSelection(input, sample.length);

    act(() => {
      input.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true, cancelable: true }));
    });
    expect(getComposerValue(input)).toBe("第一行");
    expect(onValueChange).not.toHaveBeenCalled();

    act(() => {
      input.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", shiftKey: true, bubbles: true, cancelable: true }));
    });
    expect(getComposerValue(input)).toBe("第一行\n");
    expect(onValueChange).toHaveBeenCalledWith("第一行\n", 4);
  });

  it("coexists cleanly with @mentions and inline quote tags on the same line and supports atomic deletion", () => {
    const quote = "❝文件摘录";
    const value = `请看 ${quote} 和 **@app.ts** *斜体*`;
    const quoteStart = value.indexOf(quote);
    const mentionStart = value.indexOf("@app.ts");
    const references: ComposerReferenceRange[] = [
      { start: quoteStart, end: quoteStart + quote.length, kind: "quote", sourceKind: "file" },
      { start: mentionStart, end: mentionStart + 7 },
    ];
    const onReferenceDelete = vi.fn();

    const container = document.createElement("div");
    document.body.append(container);
    root = createRoot(container);
    const ref = createRef<ComposerInputHandle>();

    act(() => {
      root?.render(
        <ComposerMarkdownEditor
          composerRef={ref}
          query={null}
          references={references}
          renderReferenceIcon={() => <svg data-testid="ref-svg" width="12" height="12" />}
          value={value}
          onReferenceDelete={onReferenceDelete}
        />,
      );
    });

    const input = findComposerInput(container);
    const quoteChip = container.querySelector<HTMLElement>('[data-composer-quote-tag="true"]');
    expect(quoteChip).not.toBeNull();
    expect(quoteChip?.textContent).toBe("文件摘录");
    expect(container.querySelector('[data-composer-query="true"]')?.textContent).toBe("app.ts");
    expect(container.querySelector('.mk-cm-em')?.textContent).toBe("斜体");

    setComposerSelection(input, mentionStart + 2);
    act(() => {
      input.dispatchEvent(new KeyboardEvent("keydown", { key: "Backspace", bubbles: true, cancelable: true }));
    });
    expect(onReferenceDelete).toHaveBeenCalledExactlyOnceWith(references[1]);
  });

  it("renders no Eye markdown-preview toggle button inside the conversation composer", async () => {
    const client = new MockAgentClient();
    const conv = await client.createConversation({ projectId: null });
    const session = { ...createProjectSession(null, [], conv.id), title: "无眼睛按钮验收" };
    const defaultAgent = DEFAULT_AGENT_DIRECTORY_CONFIGURATION.agents[0];
    if (defaultAgent !== undefined) {
      session.agentId = defaultAgent.id;
    }

    const container = document.createElement("div");
    document.body.append(container);
    root = createRoot(container);

    await act(async () => {
      root?.render(
        <TooltipProvider>
          <ConversationWorkspace active agentClient={client} project={null} session={session} />
        </TooltipProvider>,
      );
      await flush();
    });

    expect(container.querySelector('button[aria-label="预览 Markdown 效果"]')).toBeNull();
    expect(container.querySelector('button[aria-label="返回编辑 Markdown"]')).toBeNull();
    expect(container.querySelector(".conversation-workspace__preview-toggle")).toBeNull();
    expect(container.querySelector('[aria-label="输入任务"].cm-content')).not.toBeNull();
  });
});
