import { describe, expect, it, vi } from "vitest";

import type { ConversationRunEvent, DesktopBridge } from "@agent/protocol";

import { createDesktopAgentClient } from "./desktop-agent-client.js";

describe("createDesktopAgentClient", () => {
  it("subscribes only to requested conversation streams and releases them with the view", async () => {
    const subscribe = vi.fn().mockResolvedValue(undefined);
    const client = createDesktopAgentClient({
      onConversationRunEvent: () => () => {},
      setConversationStreamSubscriptions: subscribe,
    } as unknown as DesktopBridge);
    const first = client.onConversationRunEvent(() => {}, ["first"]);
    const second = client.onConversationRunEvent(() => {}, ["second"]);
    await Promise.resolve();
    expect(subscribe).toHaveBeenLastCalledWith(["first", "second"]);
    first();
    await Promise.resolve();
    expect(subscribe).toHaveBeenLastCalledWith(["second"]);
    second();
    await Promise.resolve();
    expect(subscribe).toHaveBeenLastCalledWith([]);
  });

  it("shares one bridge event subscription across conversation listeners", () => {
    let bridgeListener: ((event: ConversationRunEvent) => void) | undefined;
    const disposeBridgeListener = vi.fn();
    const onConversationRunEvent = vi.fn((listener: (event: ConversationRunEvent) => void) => {
      bridgeListener = listener;
      return disposeBridgeListener;
    });
    const client = createDesktopAgentClient({
      onConversationRunEvent,
      setConversationStreamSubscriptions: vi.fn().mockResolvedValue(undefined),
    } as unknown as DesktopBridge);
    const firstListener = vi.fn();
    const secondListener = vi.fn();

    const disposeFirst = client.onConversationRunEvent(firstListener);
    const disposeSecond = client.onConversationRunEvent(secondListener);
    const event = { type: "conversation.updated" } as ConversationRunEvent;
    bridgeListener?.(event);

    expect(onConversationRunEvent).toHaveBeenCalledTimes(1);
    expect(firstListener).toHaveBeenCalledWith(event);
    expect(secondListener).toHaveBeenCalledWith(event);

    disposeFirst();
    expect(disposeBridgeListener).not.toHaveBeenCalled();
    disposeSecond();
    expect(disposeBridgeListener).toHaveBeenCalledTimes(1);
  });

  it("forwards standard bridge methods directly and adapts wrapped signatures", async () => {
    const renameConversation = vi.fn().mockResolvedValue({ id: "conv-1", title: "Renamed" });
    const getRuntimeInfo = vi.fn().mockResolvedValue({ capabilities: { git: true, mode: "desktop" } });
    const getTeamWorkItemExecution = vi.fn().mockResolvedValue({ workItemId: "wi-1", agents: [] });
    const client = createDesktopAgentClient({
      getRuntimeInfo,
      getTeamWorkItemExecution,
      renameConversation,
    } as unknown as DesktopBridge);

    await expect(client.renameConversation({ conversationId: "conv-1", title: "Renamed" })).resolves.toEqual({
      id: "conv-1",
      title: "Renamed",
    });
    expect(renameConversation).toHaveBeenCalledWith({ conversationId: "conv-1", title: "Renamed" });
    await expect(client.getCapabilities()).resolves.toEqual({ git: true, mode: "desktop" });
    await client.getTeamWorkItemExecution("wi-1");
    expect(getTeamWorkItemExecution).toHaveBeenCalledWith({ workItemId: "wi-1" });
  });
});
