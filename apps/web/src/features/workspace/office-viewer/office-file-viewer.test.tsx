// @vitest-environment jsdom

import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { MockAgentClient } from "../../../runtime/index.js";
import { OfficeFileViewer } from "./office-file-viewer.js";

let root: Root | null = null;

beforeEach(() => {
  Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });
});

afterEach(() => {
  act(() => root?.unmount());
  root = null;
  document.body.replaceChildren();
  vi.restoreAllMocks();
});

async function flushMicrotasks(): Promise<void> {
  await act(async () => {
    await Promise.resolve();
    await Promise.resolve();
  });
}

describe("OfficeFileViewer", () => {
  it("renders DOCX HTML preview and re-fetches when contentRevision bumps", async () => {
    const client = new MockAgentClient();
    const readSpy = vi.spyOn(client, "readProjectOfficePreview");
    const container = document.createElement("div");
    document.body.append(container);
    root = createRoot(container);

    act(() => {
      root?.render(
        <OfficeFileViewer
          agentClient={client}
          content={null}
          contentRevision={1}
          filePath="docs/report.docx"
          projectId="proj-1"
          readOnly
        />,
      );
    });
    await flushMicrotasks();

    expect(container.textContent).toContain("DOCX");
    expect(container.textContent).toContain("文档概览");
    expect(readSpy).toHaveBeenCalledTimes(1);

    act(() => {
      root?.render(
        <OfficeFileViewer
          agentClient={client}
          content={null}
          contentRevision={2}
          filePath="docs/report.docx"
          projectId="proj-1"
          readOnly
        />,
      );
    });
    await flushMicrotasks();
    expect(readSpy).toHaveBeenCalledTimes(2);
  });

  it("renders multi-sheet XLSX tables and switches sheets", async () => {
    const client = new MockAgentClient();
    vi.spyOn(client, "readProjectOfficePreview").mockResolvedValue({
      byteLength: 1024,
      kind: "xlsx",
      name: "budget.xlsx",
      path: "budget.xlsx",
      projectId: "proj-1",
      sheets: [
        {
          colCount: 2,
          name: "收入",
          rowCount: 2,
          rows: [
            [{ type: "string", value: "项目" }, { type: "string", value: "金额" }],
            [{ type: "string", value: "销售" }, { formula: "=500*2", type: "formula", value: "1000" }],
          ],
          truncated: false,
        },
        {
          colCount: 2,
          name: "支出",
          rowCount: 2,
          rows: [
            [{ type: "string", value: "项" }, { type: "string", value: "成本" }],
            [{ type: "string", value: "云主机" }, { type: "number", value: "300" }],
          ],
          truncated: false,
        },
      ],
    });

    const container = document.createElement("div");
    document.body.append(container);
    root = createRoot(container);
    act(() => {
      root?.render(
        <OfficeFileViewer
          agentClient={client}
          content={null}
          filePath="budget.xlsx"
          projectId="proj-1"
          readOnly
        />,
      );
    });
    await flushMicrotasks();

    expect(container.textContent).toContain("销售");
    const sheet2Tab = [...container.querySelectorAll('[role="tab"]')].find((el) => el.textContent === "支出") as HTMLButtonElement | undefined;
    expect(sheet2Tab).toBeDefined();
    act(() => {
      sheet2Tab?.click();
    });
    expect(container.textContent).toContain("云主机");
  });

  it("renders PPTX slides and navigates pages", async () => {
    const client = new MockAgentClient();
    vi.spyOn(client, "readProjectOfficePreview").mockResolvedValue({
      byteLength: 2048,
      kind: "pptx",
      name: "deck.pptx",
      path: "deck.pptx",
      projectId: "proj-1",
      slides: [
        { index: 1, notes: "备注 1", tables: [], texts: ["要点 A"], title: "封面标题" },
        { index: 2, notes: "", tables: [], texts: ["要点 B"], title: "总结页" },
      ],
    });

    const container = document.createElement("div");
    document.body.append(container);
    root = createRoot(container);
    act(() => {
      root?.render(
        <OfficeFileViewer
          agentClient={client}
          content={null}
          filePath="deck.pptx"
          projectId="proj-1"
          readOnly
        />,
      );
    });
    await flushMicrotasks();

    expect(container.textContent).toContain("封面标题");
    expect(container.textContent).toContain("第 1 / 2 页");
    const nextBtn = container.querySelector<HTMLButtonElement>('[aria-label="下一页幻灯片"]');
    act(() => {
      nextBtn?.click();
    });
    expect(container.textContent).toContain("总结页");
    expect(container.textContent).toContain("第 2 / 2 页");
  });
});
