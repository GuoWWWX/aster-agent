// @vitest-environment jsdom
import { act, useCallback, useState } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { clearMessages, MessageViewport } from "@agent/ui";
import { splitErrorToastContent, useErrorMessageToast } from "./use-error-message-toast.js";

let root: Root | null = null;

beforeEach(() => {
  Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });
  vi.stubGlobal("ResizeObserver", class {
    observe(): void {}
    unobserve(): void {}
    disconnect(): void {}
  });
  clearMessages();
});

afterEach(() => {
  clearMessages();
  act(() => root?.unmount());
  root = null;
  document.body.replaceChildren();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

describe("splitErrorToastContent & useErrorMessageToast", () => {
  it("splits internal error detail markers and multiline messages cleanly", () => {
    expect(splitErrorToastContent("软件内部发生错误，请重试。 内部错误详情：External buffers are not allowed")).toEqual({
      description: "External buffers are not allowed",
      title: "软件内部发生错误，请重试",
    });

    expect(splitErrorToastContent("保存配置失败\nHTTP 500 Internal Server Error")).toEqual({
      description: "HTTP 500 Internal Server Error",
      title: "保存配置失败",
    });

    expect(splitErrorToastContent("网络连接超时")).toEqual({
      title: "网络连接超时",
    });
  });

  it("emits floating toast with split description and clears local error state", async () => {
    function Harness() {
      const [error, setError] = useState<string | null>(
        "软件内部发生错误，请重试。 内部错误详情：External buffers are not allowed",
      );
      const clear = useCallback(() => setError(null), []);
      useErrorMessageToast(error, clear, "test-toast");
      return <span data-error-state={error === null ? "cleared" : "set"} />;
    }

    const container = document.createElement("div");
    document.body.append(container);
    root = createRoot(container);
    await act(async () => {
      root?.render(<><MessageViewport /><Harness /></>);
      await Promise.resolve();
    });

    expect(container.querySelector("span")?.getAttribute("data-error-state")).toBe("cleared");
    const cards = document.querySelectorAll<HTMLElement>('[data-slot="app-message"]');
    expect(cards).toHaveLength(1);
    const card = cards[0]!;
    expect(card.getAttribute("data-type")).toBe("error");
    expect(card.getAttribute("data-expandable")).toBe("true");
    expect(card.querySelector(".ui-message-title")?.textContent).toBe("软件内部发生错误，请重试");
    expect(card.querySelector(".ui-message-description")?.textContent).toBe("External buffers are not allowed");
  });
});
