// @vitest-environment jsdom
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { clearMessages, MessageViewport, TooltipProvider } from "@agent/ui";
import { MockAgentClient } from "@agent/client";
import { useWorkbenchUiStore } from "../../../stores/workbench-ui-store.js";
import { MemorySettings } from "./memory-settings-page.js";

let root: Root | null = null;

async function flush(): Promise<void> {
  await act(async () => {
    await new Promise((resolve) => setTimeout(resolve, 0));
  });
}

beforeEach(() => {
  Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });
  vi.stubGlobal(
    "ResizeObserver",
    class {
      observe(): void {}
      disconnect(): void {}
    },
  );
  useWorkbenchUiStore.setState({ settingsSection: "memory" });
});

afterEach(() => {
  clearMessages();
  act(() => root?.unmount());
  root = null;
  document.body.replaceChildren();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

describe("MemorySettings page", () => {
  it("allows toggling long-term memory, configuring style, managing Markdown entries, and consolidating", async () => {
    const client = new MockAgentClient();
    const container = document.createElement("div");
    document.body.append(container);
    root = createRoot(container);

    act(() => {
      root?.render(
        <TooltipProvider>
          <MessageViewport />
          <MemorySettings agentClient={client} />
        </TooltipProvider>,
      );
    });
    await flush();

    expect(container.querySelector("h2")?.textContent).toBe("个性化与记忆");
    const cleanSaveBtn = container.querySelector<HTMLButtonElement>('button[aria-label="已保存"]')!;
    expect(cleanSaveBtn.disabled).toBe(true);
    expect(cleanSaveBtn.getAttribute("data-dirty")).toBe("false");

    const instructionsInput = container.querySelector<HTMLTextAreaElement>('textarea[aria-label="自定义回答指令"]')!;
    const textareaDescriptor = Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, "value");
    act(() => {
      textareaDescriptor?.set?.call(instructionsInput, "回答尽量简洁");
      instructionsInput.dispatchEvent(new Event("input", { bubbles: true }));
    });
    const dirtySaveBtn = container.querySelector<HTMLButtonElement>('button[aria-label="保存修改"]')!;
    expect(dirtySaveBtn.disabled).toBe(false);
    expect(dirtySaveBtn.getAttribute("data-dirty")).toBe("true");
    await act(async () => {
      dirtySaveBtn.click();
      await Promise.resolve();
    });
    await flush();
    expect(container.querySelector<HTMLButtonElement>('button[aria-label="已保存"]')?.disabled).toBe(true);
    expect((await client.getMemoryState()).configuration.personalization.customInstructions).toBe("回答尽量简洁");

    const memoryToggle = container.querySelector<HTMLInputElement>('input[aria-label="启用长期记忆"]')!;
    expect(memoryToggle.checked).toBe(false);

    await act(async () => {
      memoryToggle.click();
      await Promise.resolve();
    });
    await flush();
    expect(memoryToggle.checked).toBe(true);

    // Select a response style preset via dropdown
    const styleTrigger = container.querySelector<HTMLButtonElement>('[aria-label="回答基础风格"]')!;
    expect(styleTrigger).not.toBeNull();
    expect(styleTrigger.textContent).toContain("默认");
    expect(container.querySelector('[role="radiogroup"][aria-label="回答基础风格"]')).toBeNull();
    await act(async () => {
      styleTrigger.click();
      await Promise.resolve();
    });
    await flush();
    const conciseOption = [...document.querySelectorAll<HTMLElement>('[role="option"]')].find((option) =>
      option.textContent?.includes("精简直接"),
    )!;
    expect(conciseOption).toBeDefined();
    await act(async () => {
      conciseOption.click();
      await Promise.resolve();
    });
    await flush();
    expect(styleTrigger.textContent).toContain("精简直接");
    expect((await client.getMemoryState()).configuration.personalization.baseStyle).toBe("concise");

    const stackedRow = container.querySelector<HTMLElement>(".settings-general-row--stacked");
    expect(stackedRow).not.toBeNull();
    const instructionsTextarea = stackedRow?.querySelector<HTMLTextAreaElement>('textarea[aria-label="自定义回答指令"]');
    expect(instructionsTextarea?.className).toContain("resize-none");

    // Add a new memory entry
    const input = container.querySelector<HTMLInputElement>('input[aria-label="新增长期记忆内容"]')!;
    const valueDescriptor = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value");
    act(() => {
      valueDescriptor?.set?.call(input, "偏好使用 TypeScript 严格模式");
      input.dispatchEvent(new Event("input", { bubbles: true }));
    });
    const addBtn = [...container.querySelectorAll("button")].find((b) => b.textContent?.includes("添加记忆"))!;
    await act(async () => {
      addBtn.click();
      await Promise.resolve();
    });
    await flush();

    expect(container.textContent).toContain("偏好使用 TypeScript 严格模式");

    // Pin then consolidate
    const pinBtn = container.querySelector<HTMLButtonElement>('button[aria-label="置顶记忆"]')!;
    await act(async () => {
      pinBtn.click();
      await Promise.resolve();
    });
    await flush();
    expect(container.textContent).toContain("已置顶");

    const consolidateBtn = [...container.querySelectorAll("button")].find((b) => b.textContent?.includes("立即整理记忆"))!;
    await act(async () => {
      consolidateBtn.click();
      await Promise.resolve();
    });
    await flush();
    expect(document.body.textContent).toContain("记忆整理完成");

    // Delete entry
    const deleteBtn = container.querySelector<HTMLButtonElement>('button[aria-label="删除记忆"]')!;
    await act(async () => {
      deleteBtn.click();
      await Promise.resolve();
    });
    await flush();
    expect(container.textContent).not.toContain("偏好使用 TypeScript 严格模式");
  });
});
