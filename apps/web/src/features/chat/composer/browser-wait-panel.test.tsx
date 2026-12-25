// @vitest-environment jsdom
import { act } from "react";
import { createRoot } from "react-dom/client";
import { expect, it, vi } from "vitest";
import type { ConversationRunEvent } from "@agent/protocol";
import { MockAgentClient } from "@agent/client";
import { BrowserWaitPanel } from "./browser-wait-panel.js";

it("shows the certificate notice only in its conversation until the matching run resumes", () => {
  Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });
  const client = new MockAgentClient();
  let emit!: (event: ConversationRunEvent) => void;
  vi.spyOn(client, "onConversationRunEvent").mockImplementation(listener => {
    emit = listener;
    return () => undefined;
  });
  const container = document.createElement("div");
  const root = createRoot(container);
  act(() => root.render(<BrowserWaitPanel agentClient={client} conversationId="one" />));
  const notice = { type: "browser.wait", conversationId: "one", runId: "r", host: "gateway.example:8889", reason: "certificate" } as const;
  act(() => emit({ ...notice, conversationId: "other" }));
  expect(container.textContent).toBe("");
  act(() => emit(notice));
  expect(container.textContent).toContain("gateway.example:8889");
  expect(container.textContent).toContain("自动继续");
  act(() => emit({ ...notice, reason: "done", runId: "other" }));
  expect(container.textContent).toContain("等待你核对网站证书");
  act(() => emit({ ...notice, reason: "done" }));
  expect(container.textContent).toBe("");
  act(() => root.unmount());
});
