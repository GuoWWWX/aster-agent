// @vitest-environment jsdom
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { clearMessages, MessageViewport, TooltipProvider } from "@agent/ui";
import { MockAgentClient } from "@agent/client";
import { VoiceSettings } from "./voice-settings-page.js";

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

describe("VoiceSettings floating toast migration", () => {
  it("routes VoiceSettings runtime errors to global floating Message instead of an inline alert banner", async () => {
    const client = new MockAgentClient();
    vi.spyOn(client, "getVoiceStatus").mockRejectedValue(
      new Error("软件内部发生错误，请重试。 内部错误详情：External buffers are not allowed"),
    );

    const container = document.createElement("div");
    document.body.append(container);
    root = createRoot(container);
    await act(async () => {
      root?.render(
        <TooltipProvider>
          <MessageViewport />
          <VoiceSettings agentClient={client} />
        </TooltipProvider>,
      );
      for (let i = 0; i < 10; i += 1) await Promise.resolve();
    });

    expect(container.querySelector('[role="alert"]')).toBeNull();
    const alert = document.querySelector<HTMLElement>('[role="alert"]');
    expect(alert?.textContent).toContain("软件内部发生错误，请重试");
    expect(alert?.querySelector(".ui-message-description")?.textContent).toBe("External buffers are not allowed");
  });
});
