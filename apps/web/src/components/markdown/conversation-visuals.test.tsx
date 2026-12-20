// @vitest-environment jsdom
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { MockAgentClient } from "@agent/client";
import { TooltipProvider } from "@agent/ui";
import { AgentMarkdown, AgentMarkdownWorkspaceScope, renderAgentMarkdown } from "./agent-markdown.js";
import { parseWorkflow } from "./workflow-model.js";
import { mediaPreviewRequestEvent } from "../media/media-preview-request.js";

let root: Root;
let host: HTMLDivElement;
beforeEach(() => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  vi.stubGlobal("ResizeObserver", class { observe() {} unobserve() {} disconnect() {} });
  vi.stubGlobal("IntersectionObserver", undefined);
  host = document.createElement("div");
  document.body.append(host);
  root = createRoot(host);
});
afterEach(() => {
  act(() => root.unmount());
  document.body.replaceChildren();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

const projectId = "00000000-0000-4000-8000-000000000001";
async function show(content: string, client = new MockAgentClient(), streaming = false) {
  await act(async () => {
    root.render(<TooltipProvider>
      <AgentMarkdownWorkspaceScope projectId={projectId} conversationId="chat" agentClient={client} projectRootPath="D:/example" onOpenFile={vi.fn()}>
        <AgentMarkdown content={content} streaming={streaming} />
      </AgentMarkdownWorkspaceScope>
    </TooltipProvider>);
    await Promise.resolve();
  });
}

it("renders a standalone file and groups two adjacent images, with one disk read per path", async () => {
  const client = new MockAgentClient();
  const read = vi.spyOn(client, "readProjectPreviewImage").mockResolvedValue({ mimeType: "image/png", data: "AQID" });
  await show("[文件](docs/链接.png)\n\n![封面](docs/封面.png)\n\n![同一张](docs/封面.png) ![细节](docs/细节.jpg)\n\n[说明](docs/手册.md)", client);
  const rows = [...host.querySelectorAll(".agent-markdown__image-row")];
  expect(rows.map(row => row.querySelectorAll("img").length)).toEqual([1, 2]);
  expect(read).toHaveBeenCalledTimes(2);
  expect(read).toHaveBeenCalledWith({ path: "封面.png", projectId, sourcePath: "docs/封面.png" });
  const picture = rows[0]!.querySelector("img")!;
  expect(picture.src).toBe("data:image/png;base64,AQID");
  expect(host.textContent).toContain("手册.md");
  const preview = vi.fn();
  window.addEventListener(mediaPreviewRequestEvent, preview, { once: true });
  act(() => picture.click());
  expect(preview).toHaveBeenCalledOnce();
  expect(picture.dataset.imageKey).toBe(`project:${projectId}:docs/封面.png`);
});

it("keeps missing image links clickable and never reads external, escaped or code links as local images", async () => {
  const client = new MockAgentClient();
  const read = vi.spyOn(client, "readProjectPreviewImage").mockRejectedValue(new Error("not found"));
  await show("[缺图](miss.png)\n\n![加载失败](missing.png)\n\n[外部](https://example.com/x.png) [越界](../x.png) `[代码](code.png)`", client);
  expect(read).toHaveBeenCalledTimes(1);
  expect(read).toHaveBeenCalledWith({ path: "missing.png", projectId, sourcePath: "missing.png" });
  expect(host.querySelector('a[data-file-ref-href="miss.png"]')).not.toBeNull();
  expect(host.querySelector("img[data-image-key]")?.hasAttribute("hidden")).toBe(true);
});

it("loads an ordinary managed image link only on click in its owning conversation", async () => {
  const client = new MockAgentClient();
  const read = vi.spyOn(client, "readConversationAttachmentPreview").mockResolvedValue({ mimeType: "image/png", data: "AQID" });
  const id = "00000000-0000-4000-8000-000000000002";
  await show(`[截图](attachments/${id}.png)`, client);
  expect(host.querySelector("img")).toBeNull();
  expect(read).not.toHaveBeenCalled();
  const preview = vi.fn();
  window.addEventListener(mediaPreviewRequestEvent, preview, { once: true });
  await act(async () => { host.querySelector<HTMLAnchorElement>("a[data-file-ref-href]")!.click(); await Promise.resolve(); });
  expect(read).toHaveBeenCalledExactlyOnceWith({ attachmentId: id, conversationId: "chat" });
  expect(preview).toHaveBeenCalledOnce();
});

it("keeps chat attachments and the workspace attachments directory separate", async () => {
  const client = new MockAgentClient();
  const read = vi.spyOn(client, "readProjectPreviewImage").mockResolvedValue({ mimeType: "image/png", data: "AQID" });
  const attachment = vi.spyOn(client, "readConversationAttachmentPreview").mockResolvedValue({ mimeType: "image/png", data: "AQID" });
  const id = "00000000-0000-4000-8000-000000000002";
  await show(`![截图](attachments/${id}.png) ![文件](./attachments/${id}.png)`, client);
  expect(attachment).toHaveBeenCalledExactlyOnceWith({ attachmentId: id, conversationId: "chat" });
  expect(read).toHaveBeenCalledExactlyOnceWith({ path: `${id}.png`, sourcePath: `attachments/${id}.png`, projectId });
});

it("does not re-read workspace images on each partial response", async () => {
  const client = new MockAgentClient();
  const read = vi.spyOn(client, "readProjectPreviewImage").mockResolvedValue({ mimeType: "image/png", data: "AQID" });
  await show("![图片](demo.png)", client, true);
  expect(read).not.toHaveBeenCalled();
  await show("![图片](demo.png)", client);
  expect(read).toHaveBeenCalledOnce();
});

it("steps through a local simulation and never treats model labels as executable markup", async () => {
  const flow = { title: "订单处理", steps: [
    { title: "核对库存", detail: "<script>unsafe</script>", branches: [{ label: "仓库", status: "active" }] },
    { title: "已出库", branches: [{ label: "仓库", status: "done" }] },
  ] };
  await show("~~~workflow\n" + JSON.stringify(flow) + "\n~~~");
  const panel = host.querySelector('section[aria-label="订单处理"]')!;
  const button = (label: string) => [...panel.querySelectorAll("button")].find(node => node.textContent === label)!;
  expect(panel.textContent).toContain("进行中");
  expect(panel.querySelector("script")).toBeNull();
  expect(button("上一步").disabled).toBe(true);
  act(() => button("下一步").click());
  expect(panel.textContent).toContain("已完成");
  expect(button("下一步").disabled).toBe(true);
  act(() => button("上一步").click());
  expect(panel.textContent).toContain("核对库存");
});

it("accepts scenario snapshots, leaving invalid and incomplete blocks readable as source", () => {
  const source = JSON.stringify({ title: "审核", scenarios: [
    { label: "正常", steps: [{ title: "提交" }, { title: "通过" }] },
    { label: "驳回", steps: [{ title: "提交" }, { title: "修改" }] },
  ] });
  expect(parseWorkflow(source)?.scenarios).toHaveLength(2);
  expect(renderAgentMarkdown("~~~workflow\n" + source)).not.toContain("data-workflow-slot");
  expect(renderAgentMarkdown("~~~workflow\n{}\n~~~")).toContain("复制代码");
  expect(parseWorkflow('{"title":"检查","steps":[{"title":"x"},{"title":"y","branches":[{"status":"invalid","label":"A"}]}]}')).toBeNull();
});
