// @vitest-environment jsdom
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, expect, it, vi } from "vitest";
import type { ComputerAccessRequest, ConversationRunEvent } from "@agent/protocol";
import { MockAgentClient } from "@agent/client";
import { ComputerAccessPanel } from "./computer-access-panel.js";

let root: Root | undefined;

afterEach(() => {
  act(() => root?.unmount());
  root = undefined;
  document.body.replaceChildren();
});

function createAccessRequest(overrides: Partial<ComputerAccessRequest> = {}): ComputerAccessRequest {
  return {
    id: "11111111-1111-4111-8111-111111111111",
    conversationId: "22222222-2222-4222-8222-222222222222",
    displayConversationId: "22222222-2222-4222-8222-222222222222",
    sourceTitle: "画图助手",
    runId: "33333333-3333-4333-8333-333333333333",
    application: {
      id: "44444444-4444-4444-8444-444444444444",
      name: "画图",
      executablePath: "C:\\Windows\\System32\\mspaint.exe",
      enabled: true,
    },
    iconDataUrl: "data:image/png;base64,aGVsbG8=",
    status: "pending",
    decision: null,
    createdAt: "2026-12-07T03:00:00.000Z",
    ...overrides,
  };
}

it("renders hydrated and real-time software access cards with app logo and decision actions", async () => {
  Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });
  const client = new MockAgentClient();
  const initialRequest = createAccessRequest();
  let runListener: ((event: ConversationRunEvent) => void) | undefined;

  vi.spyOn(client, "listComputerUseAccessRequests").mockResolvedValue([initialRequest]);
  const respondSpy = vi
    .spyOn(client, "respondComputerUseAccessRequest")
    .mockImplementation(({ decision }) =>
      Promise.resolve({ ...initialRequest, status: "resolved", decision }),
    );
  vi.spyOn(client, "onConversationRunEvent").mockImplementation((listener) => {
    runListener = listener;
    return () => undefined;
  });

  const container = document.createElement("div");
  document.body.append(container);
  root = createRoot(container);

  await act(async () => {
    root?.render(
      <ComputerAccessPanel
        agentClient={client}
        conversationId={initialRequest.displayConversationId}
      />,
    );
    await Promise.resolve();
  });

  const section = container.querySelector('[data-composer-tray="computer-access"]');
  expect(section).not.toBeNull();
  expect(section?.textContent).toContain("电脑控制 · 软件访问授权");
  expect(section?.textContent).toContain("画图");
  expect(section?.textContent).toContain("C:\\Windows\\System32\\mspaint.exe");
  const logoImage = section?.querySelector("img");
  expect(logoImage?.getAttribute("src")).toBe("data:image/png;base64,aGVsbG8=");

  const sessionButton = Array.from(section?.querySelectorAll("button") ?? [])
    .find((btn) => btn.textContent?.includes("仅本次允许"));
  await act(async () => {
    sessionButton?.click();
    await Promise.resolve();
  });

  expect(respondSpy).toHaveBeenCalledWith({ requestId: initialRequest.id, decision: "session" });
  expect(container.querySelector('[data-composer-tray="computer-access"]')).toBeNull();

  // Emit a subagent request without an icon and click permanent grant.
  const subagentRequest = createAccessRequest({
    id: "55555555-5555-4555-8555-555555555555",
    conversationId: "66666666-6666-4666-8666-666666666666",
    sourceTitle: "子代理任务",
    iconDataUrl: null,
    application: {
      id: "77777777-7777-4777-8777-777777777777",
      name: "notepad",
      executablePath: "C:\\Windows\\System32\\notepad.exe",
      enabled: true,
    },
  });
  respondSpy.mockRejectedValueOnce(new Error("提交失败"));

  await act(async () => {
    runListener?.({
      type: "computer_access.updated",
      conversationId: subagentRequest.displayConversationId,
      request: subagentRequest,
      reason: "created",
    });
    await Promise.resolve();
  });

  const subagentSection = container.querySelector('[data-composer-tray="computer-access"]');
  expect(subagentSection?.textContent).toContain("来自 子代理任务");
  expect(subagentSection?.querySelector('[data-app-logo-fallback="true"]')).not.toBeNull();

  const permanentButton = Array.from(subagentSection?.querySelectorAll("button") ?? [])
    .find((btn) => btn.textContent?.includes("永久允许"));
  await act(async () => {
    permanentButton?.click();
    await Promise.resolve();
  });
  expect(respondSpy).toHaveBeenLastCalledWith({ requestId: subagentRequest.id, decision: "permanent" });
  expect(container.querySelector('[role="alert"]')?.textContent).toContain("提交失败");

  // Cancellation clears the pending card cleanly.
  await act(async () => {
    runListener?.({
      type: "computer_access.updated",
      conversationId: subagentRequest.displayConversationId,
      request: { ...subagentRequest, status: "cancelled" },
      reason: "cancelled",
    });
    await Promise.resolve();
  });
  expect(container.querySelector('[data-composer-tray="computer-access"]')).toBeNull();
});
