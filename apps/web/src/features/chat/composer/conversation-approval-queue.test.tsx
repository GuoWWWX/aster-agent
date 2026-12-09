// @vitest-environment jsdom
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, expect, it, vi } from "vitest";
import type { ConversationToolItem } from "@agent/protocol";
import { ConversationApprovalQueue } from "./conversation-approval-queue.js";

let root: Root | undefined;

afterEach(() => {
  act(() => root?.unmount());
  root = undefined;
  document.body.replaceChildren();
});

function pendingTool(overrides: Partial<ConversationToolItem> = {}): ConversationToolItem {
  return {
    arguments: JSON.stringify({ path: "reports/summary.docx" }),
    batchId: null,
    conversationId: "conv-1",
    createdAt: "2026-12-05T18:00:00Z",
    diff: null,
    id: "tool-approve-1",
    kind: "tool",
    name: "office_write_document",
    result: null,
    runId: "run-1",
    status: "awaiting_approval",
    ...overrides,
  };
}

it("renders pending current-conversation approvals above the composer and dispatches approval decisions", async () => {
  Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });
  const onChangeApproval = vi.fn().mockResolvedValue(undefined);
  const container = document.createElement("div");
  document.body.append(container);
  root = createRoot(container);

  const officeTool = pendingTool();
  const externalRead = pendingTool({
    arguments: JSON.stringify({ path: "C:\\Windows\\System32\\drivers\\etc\\hosts" }),
    id: "tool-approve-2",
    name: "read_external_file",
  });
  const computerStart = pendingTool({
    arguments: JSON.stringify({ action: "start" }),
    id: "tool-approve-3",
    name: "computer_use",
  });
  const computerClick = pendingTool({
    arguments: JSON.stringify({ action: "click", windowId: "123", x: 120, y: 240 }),
    id: "tool-approve-4",
    name: "computer_use",
  });

  await act(async () => {
    await Promise.resolve();
    root?.render(
      <ConversationApprovalQueue
        approvalErrors={{}}
        approvals={[officeTool, externalRead, computerStart, computerClick]}
        approvingToolId={null}
        onChangeApproval={onChangeApproval}
      />,
    );
  });

  const section = container.querySelector('[aria-label="当前对话待审批操作"]');
  expect(section).not.toBeNull();
  expect(section?.textContent).toContain("需要权限审批");
  expect(section?.textContent).toContain("4 项");
  expect(section?.textContent).toContain("reports/summary.docx");

  const articles = Array.from(section?.querySelectorAll("article") ?? []);
  expect(articles).toHaveLength(4);
  expect(articles[2]?.textContent).toContain("启动电脑控制");
  expect(articles[2]?.textContent).not.toContain("· start");
  expect(articles[3]?.textContent).toContain("点击窗口");
  expect(articles[3]?.textContent).toContain("坐标 (120, 240)");
  // Session-wide approval is offered for workspace write, but omitted for external file reads.
  expect(articles[0]?.textContent).toContain("本对话允许");
  expect(articles[1]?.textContent).not.toContain("本对话允许");

  const allowSessionButton = Array.from(articles[0]?.querySelectorAll("button") ?? [])
    .find((btn) => btn.textContent?.includes("本对话允许"));
  act(() => {
    allowSessionButton?.click();
  });
  expect(onChangeApproval).toHaveBeenCalledWith(officeTool, true, "session");

  const rejectButton = Array.from(articles[1]?.querySelectorAll("button") ?? [])
    .find((btn) => btn.textContent?.includes("拒绝"));
  act(() => {
    rejectButton?.click();
  });
  expect(onChangeApproval).toHaveBeenCalledWith(externalRead, false);
});
