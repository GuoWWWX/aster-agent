// @vitest-environment jsdom
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { ConversationMessageItem, ConversationToolItem } from "@agent/protocol";
import { MockAgentClient } from "@agent/client";
import { OfficeDeliveryList } from "./office-delivery-card.js";
import { officeDocumentDeliveries } from "./office-document-deliveries.js";

let root: Root | undefined;

afterEach(() => {
  act(() => root?.unmount());
  root = undefined;
  document.body.replaceChildren();
  vi.restoreAllMocks();
});

function toolItem(overrides: Partial<ConversationToolItem> = {}): ConversationToolItem {
  return {
    arguments: JSON.stringify({ path: "deliverables/季度汇总.xlsx" }),
    batchId: null,
    conversationId: "conv-1",
    createdAt: "2026-12-05T18:00:00Z",
    diff: null,
    id: "tool-xlsx-1",
    kind: "tool",
    name: "office_write_document",
    result: JSON.stringify({ ok: true, value: { path: "deliverables/季度汇总.xlsx" } }),
    runId: "run-1",
    status: "completed",
    ...overrides,
  };
}

function assistantAnchor(id: string, runId: string): ConversationMessageItem {
  return {
    attachments: [],
    content: "文档已生成。",
    conversationId: "conv-1",
    createdAt: "2026-12-05T18:00:05Z",
    id,
    kind: "message",
    modelId: null,
    role: "assistant",
    runId,
    status: "completed",
  };
}

describe("officeDocumentDeliveries & OfficeDeliveryList", () => {
  it("anchors deduplicated Word/Excel/PPT deliverables to the final assistant response", () => {
    const timeline = [
      toolItem({ id: "t1", arguments: JSON.stringify({ path: "reports/summary.docx" }), result: JSON.stringify({ ok: true, value: { path: "reports/summary.docx" } }) }),
      toolItem({ id: "t2", name: "office_edit_document", arguments: JSON.stringify({ path: "reports/summary.docx" }), result: JSON.stringify({ ok: true, value: { path: "reports/summary.docx" } }) }),
      toolItem({ id: "t3", name: "write_file", arguments: JSON.stringify({ path: "notes/readme.md" }), result: JSON.stringify({ ok: true, value: { path: "notes/readme.md" } }) }),
      assistantAnchor("msg-1", "run-1"),
      assistantAnchor("msg-final", "run-1"),
    ];
    const map = officeDocumentDeliveries(timeline, [
      { id: "msg-1", runId: "run-1" },
      { id: "msg-final", runId: "run-1" },
    ]);
    expect(map.get("msg-1")).toBeUndefined();
    expect(map.get("msg-final")).toEqual([
      {
        fileName: "summary.docx",
        path: "reports/summary.docx",
        projectId: null,
        runId: "run-1",
        toolId: "t2",
      },
    ]);
  });

  it("opens preview on click and offers sidebar preview, external open, and reveal-in-folder via menu & contextmenu", async () => {
    Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });
    const client = new MockAgentClient();
    const externalSpy = vi.spyOn(client, "openProjectFileExternal").mockResolvedValue();
    const revealSpy = vi.spyOn(client, "revealProjectFileInFolder").mockResolvedValue();
    const onOpenProjectFile = vi.fn();

    const container = document.createElement("div");
    document.body.append(container);
    root = createRoot(container);

    act(() => {
      root?.render(
        <OfficeDeliveryList
          agentClient={client}
          deliveries={[{
            fileName: "台账_20261111.xlsx",
            path: "docs/台账_20261111.xlsx",
            projectId: null,
            runId: "run-1",
            toolId: "tool-1",
          }]}
          onOpenProjectFile={onOpenProjectFile}
          projectId="proj-1"
        />,
      );
    });

    expect(container.textContent).toContain("台账_20261111.xlsx");
    expect(container.textContent).toContain("打开预览");

    const previewBtn = container.querySelector<HTMLButtonElement>('button[aria-label="预览 Office 文档：台账_20261111.xlsx"]');
    act(() => {
      previewBtn?.click();
    });
    expect(onOpenProjectFile).toHaveBeenCalledWith("docs/台账_20261111.xlsx");

    // Open dropdown menu via "打开 ▾" button
    const dropdownBtn = container.querySelector<HTMLButtonElement>('button[aria-label="打开选项：台账_20261111.xlsx"]');
    act(() => {
      dropdownBtn?.click();
    });
    const menuItems = Array.from(document.body.querySelectorAll<HTMLButtonElement>('[role="menuitem"]'));
    expect(menuItems.map((el) => el.textContent?.trim())).toEqual([
      "在侧边栏预览",
      "用系统默认应用打开",
      "在文件夹中显示",
    ]);
    await act(async () => {
      menuItems[2]?.click();
      await Promise.resolve();
    });
    expect(revealSpy).toHaveBeenCalledWith({ path: "docs/台账_20261111.xlsx", projectId: "proj-1" });

    // Open menu via right-click contextmenu and choose external open
    const card = container.querySelector<HTMLElement>('[data-office-delivery-card="docs/台账_20261111.xlsx"]')!;
    act(() => {
      card.dispatchEvent(new MouseEvent("contextmenu", { bubbles: true, cancelable: true, clientX: 120, clientY: 160 }));
    });
    const extBtn = Array.from(document.body.querySelectorAll<HTMLButtonElement>('[role="menuitem"]'))
      .find((el) => el.textContent?.includes("用系统默认应用打开"));
    await act(async () => {
      extBtn?.click();
      await Promise.resolve();
    });
    expect(externalSpy).toHaveBeenCalledWith({ path: "docs/台账_20261111.xlsx", projectId: "proj-1" });
  });

  it("collects every output generated by office_run_script into bottom delivery cards", () => {
    const timeline = [
      toolItem({
        id: "t-script",
        name: "office_run_script",
        arguments: JSON.stringify({ code: "// script", outputs: ["out/chart.xlsx", "out/slides.pptx"] }),
        result: JSON.stringify({
          ok: true,
          value: {
            outputs: [
              { byteLength: 1024, format: "xlsx", path: "out/chart.xlsx" },
              { byteLength: 2048, format: "pptx", path: "out/slides.pptx" },
            ],
            path: "out/chart.xlsx",
            projectId: "proj-script",
          },
        }),
      }),
      assistantAnchor("msg-script", "run-1"),
    ];
    const map = officeDocumentDeliveries(timeline, [{ id: "msg-script", runId: "run-1" }]);
    expect(map.get("msg-script")).toEqual([
      {
        fileName: "chart.xlsx",
        path: "out/chart.xlsx",
        projectId: "proj-script",
        runId: "run-1",
        toolId: "t-script",
      },
      {
        fileName: "slides.pptx",
        path: "out/slides.pptx",
        projectId: "proj-script",
        runId: "run-1",
        toolId: "t-script",
      },
    ]);
  });
});
