// @vitest-environment jsdom
import { act } from "react";
import { createRoot } from "react-dom/client";
import { expect, it, vi } from "vitest";
import { MockAgentClient } from "@agent/client";
import type { ConversationMessageItem, ConversationTimelinePage } from "@agent/protocol";
import { TooltipProvider } from "@agent/ui";
import { ConversationWorkspace } from "../workspace-content.js";
import { findComposerInput } from "../composer/composer-test-utils.js";
import { rememberConversationTimelinePage } from "./conversation-timeline-cache.js";

it("bounds a deep cached anchor before and after IPC without replacing the viewport or composer focus", async () => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  vi.stubGlobal("ResizeObserver", class { observe(): void {} unobserve(): void {} disconnect(): void {} });
  const scrollIntoView = vi.fn();
  const beforeScrollIntoView = Object.getOwnPropertyDescriptor(HTMLElement.prototype, "scrollIntoView");
  Object.defineProperty(HTMLElement.prototype, "scrollIntoView", { configurable: true, value: scrollIntoView });
  const client = new MockAgentClient();
  const session = await client.createConversation({ projectId: null });
  const items: ConversationMessageItem[] = Array.from({ length: 1_200 }, (_, index) => ({
    attachments: [], conversationId: session.id, createdAt: session.createdAt,
    content: "history fixture " + index, id: "fixture-" + index, kind: "message",
    modelId: null, role: "user", runId: null, status: "completed",
  }));
  const cache = { hasMore: false, items, nextBeforeSequence: null };
  rememberConversationTimelinePage(client, session.id, cache);
  const ready = Promise.withResolvers<ConversationTimelinePage>();
  const request = vi.spyOn(client, "listConversationTimelinePage").mockImplementation(raw =>
    raw.aroundItemId === undefined ? Promise.resolve(cache) : ready.promise);
  const host = document.createElement("div");
  document.body.append(host);
  const root = createRoot(host);
  const render = (requestId?: number): void => root.render(
    <TooltipProvider><ConversationWorkspace active agentClient={client} project={null}
      session={{ ...session, pinOrder: null }}
      locateTimelineItem={requestId === undefined ? null : { id: items[50]!.id, requestId }}
    /></TooltipProvider>,
  );
  try {
    await act(() => { render(); return Promise.resolve(); });
    const messages = host.querySelector<HTMLElement>('[aria-label="对话记录"]')!;
    const markers = host.querySelector('[aria-label="对话轮次导航"]')!;
    expect(markers.querySelectorAll("button").length).toBeGreaterThan(0);
    expect(markers.querySelectorAll("button").length).toBeLessThanOrEqual(64);
    const composer = findComposerInput(host);
    act(() => composer.focus());
    await act(() => { render(1); return Promise.resolve(); });
    expect(request).toHaveBeenCalledWith({ aroundItemId: items[50]!.id, conversationId: session.id, limit: 32 });
    expect(messages.querySelectorAll("[data-conversation-timeline-item]").length).toBeLessThanOrEqual(48);
    expect(messages.querySelector('[data-conversation-timeline-item="fixture-50"]')).toBeNull();
    expect(document.activeElement).toBe(composer);
    await act(async () => {
      ready.resolve({ hasMore: true, nextBeforeSequence: 35, nextAfterSequence: 67, items: items.slice(35, 67) });
      await ready.promise;
    });
    expect(host.querySelector('[aria-label="对话记录"]')).toBe(messages);
    expect(messages.querySelectorAll("[data-conversation-timeline-item]")).toHaveLength(32);
    expect(messages.querySelector('[data-conversation-timeline-item="fixture-50"]')).not.toBeNull();
    expect(scrollIntoView).toHaveBeenCalledWith({ behavior: "smooth", block: "center" });
    expect(document.activeElement).toBe(composer);
  } finally {
    act(() => root.unmount());
    host.remove();
    if (beforeScrollIntoView === undefined) Reflect.deleteProperty(HTMLElement.prototype, "scrollIntoView");
    else Object.defineProperty(HTMLElement.prototype, "scrollIntoView", beforeScrollIntoView);
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
  }
});
