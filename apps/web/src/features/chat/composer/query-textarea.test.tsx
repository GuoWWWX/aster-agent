// @vitest-environment jsdom
import { act, createRef } from "react";
import { createRoot } from "react-dom/client";
import { afterEach, describe, expect, it, vi } from "vitest";
import { tokenizeComposerMarkdown } from "./composer-markdown-highlight.js";
import { QueryTextarea } from "./query-textarea.js";

afterEach(() => { vi.unstubAllGlobals(); document.body.replaceChildren(); });

describe("query textarea", () => {
  it("replaces selected prefixes with icons while preserving raw edits and clipboard text", () => {
    Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });
    vi.stubGlobal("ResizeObserver", class { observe() {} disconnect() {} });
    const container = document.createElement("div");
    document.body.append(container);
    const root = createRoot(container);
    const textareaRef = createRef<HTMLTextAreaElement>();
    const change = vi.fn();
    act(() => root.render(<QueryTextarea value="先 /test @file" query={null}
      references={[{ start: 2, end: 7 }, { start: 8, end: 13 }]}
      renderReferenceIcon={() => <svg data-testid="icon" />} onValueChange={change} textareaRef={textareaRef} />));
    const input = textareaRef.current!;
    expect(input.value).toBe("先 \u3000test \u3000file");
    expect(container.querySelectorAll('[data-testid="icon"]')).toHaveLength(2);
    input.setSelectionRange(0, 13);
    const clipboard = { setData: vi.fn() };
    const copy = new Event("copy", { bubbles: true, cancelable: true });
    Object.defineProperty(copy, "clipboardData", { value: clipboard });
    act(() => { input.dispatchEvent(copy); });
    expect(clipboard.setData).toHaveBeenCalledWith("text/plain", "先 /test @file");
    act(() => {
      Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, "value")!.set!.call(input, "先 \u3000test \u3000file 后文");
      input.dispatchEvent(new Event("input", { bubbles: true }));
    });
    expect(change).toHaveBeenCalledWith("先 /test @file 后文", 16);
    act(() => root.unmount());
  });
  it.each([
    ["Backspace", 5, 5, 5], ["Backspace", 6, 6, 6], ["Delete", 0, 0, 5], ["Delete", 2, 4, 5],
  ])("atomically deletes a selected reference with %s at %i", (key, start, end, expectedEnd) => {
    Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });
    vi.stubGlobal("ResizeObserver", class { observe() {} disconnect() {} });
    const container = document.createElement("div");
    document.body.append(container);
    const root = createRoot(container);
    const textareaRef = createRef<HTMLTextAreaElement>();
    const remove = vi.fn();
    act(() => root.render(<QueryTextarea value="@file 后文" query={null} references={[{ start: 0, end: 5 }]}
      onReferenceDelete={remove} onChange={vi.fn()} textareaRef={textareaRef} />));
    expect(container.querySelector("[data-composer-query]")?.textContent).toBe("@file");
    textareaRef.current?.setSelectionRange(start, end);
    act(() => { textareaRef.current?.dispatchEvent(new KeyboardEvent("keydown", { key, bubbles: true, cancelable: true })); });
    expect(remove).toHaveBeenCalledWith({ start: 0, end: expectedEnd });
    act(() => root.unmount());
  });
  it.each([
    ["打算打 @", 4, 5, "@"],
    ["先看看 @README 后面的说明", 4, 11, "@README"],
    ["/review 后面的说明", 0, 7, "/review"],
    ["第一行\n第二行 @文件", 8, 11, "@文件"],
  ])("highlights only the query in %s", (value, start, end, text) => {
    Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });
    vi.stubGlobal("ResizeObserver", class { observe() {} disconnect() {} });
    const container = document.createElement("div");
    document.body.append(container);
    const root = createRoot(container);
    const textareaRef = createRef<HTMLTextAreaElement>();
    act(() => root.render(<QueryTextarea value={value} query={{ start, end }} textareaRef={textareaRef} readOnly />));
    expect(container.querySelector("[data-composer-query]")?.textContent).toBe(text);
    const mirror = container.querySelector<HTMLDivElement>('[aria-hidden="true"]');
    expect(mirror?.textContent).toBe(value + "\u200b");
    expect(textareaRef.current?.value).toBe(value);
    const textarea = textareaRef.current;
    if (textarea === null) throw new Error("Expected textarea");
    textarea.scrollTop = 45;
    act(() => { textarea.dispatchEvent(new Event("scroll", { bubbles: true })); });
    expect(mirror?.scrollTop).toBe(45);
    act(() => root.render(<QueryTextarea value={value} query={null} textareaRef={textareaRef} readOnly />));
    expect(container.querySelector('[aria-hidden="true"]')).toBeNull();
    expect(textareaRef.current?.hasAttribute("data-query-active")).toBe(false);
    act(() => root.unmount());
  });

  it("renders adjacent inline quote pill Tags, allows typing around them, and moves caret atomically", () => {
    Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });
    vi.stubGlobal("ResizeObserver", class { observe() {} disconnect() {} });
    const container = document.createElement("div");
    document.body.append(container);
    const root = createRoot(container);
    const textareaRef = createRef<HTMLTextAreaElement>();
    const change = vi.fn();
    const remove = vi.fn();
    const tokenA = "❝app.ts · “const x = 1;”";
    const tokenB = "❝Guide · “Spec”";
    const value = `${tokenA}${tokenB}`;
    const references = [
      { start: 0, end: tokenA.length, kind: "quote" as const, sourceKind: "file" as const },
      { start: tokenA.length, end: value.length, kind: "quote" as const, sourceKind: "browser" as const },
    ];

    act(() => root.render(
      <QueryTextarea
        value={value}
        query={null}
        references={references}
        renderReferenceIcon={(range) => <svg data-testid={`quote-icon-${range.sourceKind}`} />}
        onValueChange={change}
        onReferenceDelete={remove}
        textareaRef={textareaRef}
      />,
    ));

    const quoteTags = container.querySelectorAll<HTMLElement>('[data-composer-quote-tag="true"]');
    expect(quoteTags).toHaveLength(2);
    expect(quoteTags[0]?.dataset.sourceKind).toBe("file");
    expect(quoteTags[1]?.dataset.sourceKind).toBe("browser");
    expect(container.querySelectorAll('[data-composer-query]')).toHaveLength(0);

    const input = textareaRef.current!;
    // ArrowRight at quote start jumps atomically past quote A.
    input.setSelectionRange(0, 0);
    act(() => {
      input.dispatchEvent(new KeyboardEvent("keydown", { key: "ArrowRight", bubbles: true, cancelable: true }));
    });
    expect(input.selectionStart).toBe(tokenA.length);

    // ArrowLeft at quote end jumps atomically before quote A.
    act(() => {
      input.dispatchEvent(new KeyboardEvent("keydown", { key: "ArrowLeft", bubbles: true, cancelable: true }));
    });
    expect(input.selectionStart).toBe(0);

    // Clicking inside quote B snaps to nearer boundary.
    input.setSelectionRange(tokenA.length + 2, tokenA.length + 2);
    act(() => {
      input.dispatchEvent(new MouseEvent("click", { bubbles: true, cancelable: true }));
    });
    expect(input.selectionStart).toBe(tokenA.length);

    // Backspace at quote A's end triggers atomic removal preserving quote metadata.
    input.setSelectionRange(tokenA.length, tokenA.length);
    act(() => {
      input.dispatchEvent(new KeyboardEvent("keydown", { key: "Backspace", bubbles: true, cancelable: true }));
    });
    expect(remove).toHaveBeenCalledWith({ start: 0, end: tokenA.length });

    // Typing before quote A and then after quote B preserves exact quote tokens.
    const withPrefixDisplay = `前文${input.value}`;
    act(() => {
      Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, "value")!.set!.call(input, withPrefixDisplay);
      input.setSelectionRange(2, 2);
      input.dispatchEvent(new Event("input", { bubbles: true }));
    });
    expect(change).toHaveBeenLastCalledWith(`前文${value}`, 2);

    const shiftedReferences = references.map((range) => ({
      ...range,
      start: range.start + 2,
      end: range.end + 2,
    }));
    act(() => root.render(
      <QueryTextarea
        value={`前文${value}`}
        query={null}
        references={shiftedReferences}
        renderReferenceIcon={(range) => <svg data-testid={`quote-icon-${range.sourceKind}`} />}
        onValueChange={change}
        onReferenceDelete={remove}
        textareaRef={textareaRef}
      />,
    ));

    const withBothDisplay = `${input.value}后文`;
    act(() => {
      Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, "value")!.set!.call(input, withBothDisplay);
      input.setSelectionRange(withBothDisplay.length, withBothDisplay.length);
      input.dispatchEvent(new Event("input", { bubbles: true }));
    });
    expect(change).toHaveBeenLastCalledWith(`前文${value}后文`, withBothDisplay.length);

    act(() => root.unmount());
  });

  it("tokenizes Markdown constructs cleanly and renders non-overlapping composer highlights", () => {
    Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });
    vi.stubGlobal("ResizeObserver", class { observe() {} disconnect() {} });
    const sample = "# 标题\n\n请看 **加粗** *斜体* ~~删除~~ `code` [docs](https://example.com) @app.ts";
    const tokens = tokenizeComposerMarkdown(sample);
    expect(tokens.some((token) => token.kind === "heading" && sample.slice(token.start, token.end) === "标题")).toBe(true);
    expect(tokens.some((token) => token.kind === "bold" && sample.slice(token.start, token.end) === "加粗")).toBe(true);
    expect(tokens.some((token) => token.kind === "italic" && sample.slice(token.start, token.end) === "斜体")).toBe(true);
    expect(tokens.some((token) => token.kind === "strike" && sample.slice(token.start, token.end) === "删除")).toBe(true);
    expect(tokens.some((token) => token.kind === "code" && sample.slice(token.start, token.end) === "code")).toBe(true);
    expect(tokens.some((token) => token.kind === "link-text" && sample.slice(token.start, token.end) === "docs")).toBe(true);

    for (let i = 1; i < tokens.length; i += 1) {
      expect(tokens[i]!.start).toBeGreaterThanOrEqual(tokens[i - 1]!.end);
    }

    const container = document.createElement("div");
    document.body.append(container);
    const root = createRoot(container);
    const textareaRef = createRef<HTMLTextAreaElement>();
    const mentionStart = sample.indexOf("@app.ts");
    act(() => root.render(
      <QueryTextarea
        enableMarkdownHighlight
        value={sample}
        query={null}
        references={[{ start: mentionStart, end: mentionStart + 7 }]}
        textareaRef={textareaRef}
      />,
    ));

    expect(container.querySelector("textarea")?.getAttribute("data-query-active")).toBe("true");
    expect(container.querySelector('[data-composer-markdown="heading"]')?.textContent).toBe("标题");
    expect(container.querySelector('[data-composer-markdown="bold"]')?.textContent).toBe("加粗");
    expect(container.querySelector('[data-composer-query="true"]')?.textContent).toBe("@app.ts");
    act(() => root.unmount());
  });
});
