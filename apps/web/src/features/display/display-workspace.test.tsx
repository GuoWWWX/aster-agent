// @vitest-environment jsdom
import { act } from "react";
import { createRoot } from "react-dom/client";
import { afterEach, expect, it, vi } from "vitest";
import { TooltipProvider } from "@agent/ui";
import { MockAgentClient } from "@agent/client";
import type { AgentClient } from "@agent/client";
import type { DisplayFrame } from "@agent/protocol";
import { useWorkbenchUiStore } from "../../stores/workbench-ui-store.js";
import { ConversationDisplayPreview, DisplayWorkspace } from "./display-workspace.js";

afterEach(() => {
  vi.useRealTimers();
  useWorkbenchUiStore.getState().setActiveActivity("conversations");
  document.body.replaceChildren();
});

it("shares a single read loop across the display tab and participating conversations without starting control", async () => {
  Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });
  vi.useFakeTimers();
  const client: AgentClient = new MockAgentClient();
  const start = vi.spyOn(client, "startComputerUse");
  const stop = vi.spyOn(client, "stopComputerUse");
  const frame: DisplayFrame = {
    width: 1920, height: 1080, image: "data:image/jpeg;base64,AA==",
    conversationIds: ["one", "two"], cursors: [{ label: "文档核对", color: "#2563eb", x: 0.5, y: 0.5 }],
  };
  const read = vi.spyOn(client, "getDisplayFrame").mockResolvedValue(frame);
  const host = document.body.appendChild(document.createElement("div"));
  const root = createRoot(host);
  try {
    await act(async () => {
      root.render(
        <TooltipProvider>
          <DisplayWorkspace agentClient={client} />
          {["one", "two", "other"].map((id) => (
            <ConversationDisplayPreview key={id} agentClient={client} conversationId={id} />
          ))}
        </TooltipProvider>,
      );
      await Promise.resolve();
    });
    await act(async () => vi.advanceTimersByTimeAsync(5).then(() => undefined));
    expect(read).toHaveBeenLastCalledWith({ full: true, conversationIds: ["one", "two", "other"] });
    expect(host.querySelectorAll("img")).toHaveLength(3);
    expect(host.textContent).toContain("文档核对");
    const before = read.mock.calls.length;
    read.mockResolvedValue({ ...frame, conversationIds: ["two"] });
    await act(async () => vi.advanceTimersByTimeAsync(66).then(() => undefined));
    expect(read).toHaveBeenCalledTimes(before + 1);
    expect(host.querySelectorAll(".display-mini")).toHaveLength(1);
    act(() => host.querySelector<HTMLButtonElement>(".display-mini")!.click());
    expect(useWorkbenchUiStore.getState().activeActivity).toBe("display");
    read.mockResolvedValue({ ...frame, conversationIds: [], idleConversationId: "two" });
    await act(async () => vi.advanceTimersByTimeAsync(80).then(() => undefined));
    expect(host.querySelectorAll(".display-mini")).toHaveLength(1);
    expect(host.querySelector(".display-mini")?.textContent).toContain("已连接");
    read.mockResolvedValue(null);
    await act(async () => vi.advanceTimersByTimeAsync(350).then(() => undefined));
    expect(host.querySelectorAll("img")).toHaveLength(0);
  } finally {
    act(() => root.unmount());
  }
  const count = read.mock.calls.length;
  await vi.advanceTimersByTimeAsync(2000);
  expect(read).toHaveBeenCalledTimes(count);
  expect(start).not.toHaveBeenCalled();
  expect(stop).not.toHaveBeenCalled();
});
