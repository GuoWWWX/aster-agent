// @vitest-environment jsdom
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { MockAgentClient } from "@agent/client";
import { planLink, planPath, type ConversationPlan } from "@agent/protocol";
import { TooltipProvider } from "@agent/ui";
import { VoiceReplyContent } from "../../voice/voice-reply-content.js";
import { AgentMarkdown } from "../../../components/markdown/agent-markdown.js";
import { PlanWorkspace } from "./plan-workspace.js";

const owner = "00000000-0000-4000-8000-000000000001";
const planId = "00000000-0000-4000-8000-000000000002";
const plan: ConversationPlan = { conversationId: owner, planId, revision: 1, latestRevision: 1, title: "验收计划",
  markdown: "# 验收计划\n范围\n核对", total: 0, completed: 0, status: "draft" };
const client = new MockAgentClient();
const openFile = vi.fn();
const send = vi.fn(async () => {});
let root: Root, node: HTMLDivElement;

beforeEach(() => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  vi.stubGlobal("ResizeObserver", class { observe() {} unobserve() {} disconnect() {} });
  const createRange = document.createRange.bind(document);
  vi.spyOn(document, "createRange").mockImplementation(() => {
    const range = createRange();
    range.getClientRects = () => Object.assign([], { item: () => null });
    range.getBoundingClientRect = () => new DOMRect();
    return range;
  });
  node = document.createElement("div"); document.body.append(node); root = createRoot(node);
});
afterEach(() => { act(() => root.unmount()); node.remove(); vi.restoreAllMocks(); vi.unstubAllGlobals(); send.mockClear(); openFile.mockClear(); });
async function render() {
  await act(async () => {
    root.render(<TooltipProvider><PlanWorkspace conversationId={owner} agentClient={client} onOpenFile={openFile} busy={false} send={send}>
      <VoiceReplyContent messageId="answer" content={planLink(plan)} streaming={false} />
      <AgentMarkdown content={`[核对](${planPath(planId, 1)}#L2-L3)`} immediate />
    </PlanWorkspace></TooltipProvider>);
    await Promise.resolve();
  });
}
it("executes exactly the revision shown and opens task references at the requested lines", async () => {
  const read = vi.spyOn(client, "conversationPlan").mockResolvedValue(plan);
  await render();
  expect(node.textContent).toContain("验收计划.md");
  act(() => node.querySelector<HTMLButtonElement>("[aria-label^=打开计划文档]")!.click());
  expect(openFile).toHaveBeenCalledWith(`@aster-plans/${owner}/${planId}/v1/验收计划.md`, undefined);
  await act(async () => { node.querySelector<HTMLButtonElement>(".plan-primary")!.click(); await Promise.resolve(); });
  expect(send).toHaveBeenCalledWith("执行计划 " + planLink(plan));
  const link = node.querySelector<HTMLAnchorElement>(".agent-markdown__file-link");
  expect(link).not.toBeNull();
  await act(async () => { link!.click(); await Promise.resolve(); });
  expect(read).toHaveBeenLastCalledWith({ action: "read", conversationId: owner, planId, revision: 1 });
  expect(document.querySelector("[role=dialog]")).toBeNull();
  expect(openFile).toHaveBeenLastCalledWith(`@aster-plans/${owner}/${planId}/v1/验收计划.md`,
    expect.objectContaining({ startLine: 2, endLine: 3 }));
});
it("refuses to run a document edited since the last preview", async () => {
  vi.spyOn(client, "conversationPlan").mockResolvedValueOnce(plan).mockResolvedValue({ ...plan, revision: 2, latestRevision: 2 });
  await render();
  await act(async () => { node.querySelector<HTMLButtonElement>(".plan-primary")!.click(); await Promise.resolve(); });
  expect(send).not.toHaveBeenCalled();
  expect(node.textContent).toContain("历史版本");
  expect(node.querySelector(".plan-primary")).toBeNull();
});
