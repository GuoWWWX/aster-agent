// @vitest-environment jsdom

import { TooltipProvider } from "@agent/ui";
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { MockAgentClient } from "@agent/client";
import { ExtensionRegistryProvider, WorkbenchExtensionRegistry } from "../../../shared/extensions/index.js";
import { FilePreview } from "../sidebar/sidebar-project-file-preview.js";
import { BUILTIN_OFFICE_EXTENSION } from "./office-extension.js";
import { buildDocxDocumentLayout, extractDocxOutline, splitDocxHtmlIntoPages } from "./office-docx-pagination.js";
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

    expect(container.querySelector(".office-viewer__topbar--standalone")).not.toBeNull();
    expect(container.textContent).not.toContain("Word 文档");
    const openExternalBtn = container.querySelector<HTMLButtonElement>('button[aria-label="默认打开"]');
    const revealBtn = container.querySelector<HTMLButtonElement>('button[aria-label="所在文件夹"]');
    const reloadBtn = container.querySelector<HTMLButtonElement>('button[aria-label="刷新预览"]');
    expect(openExternalBtn?.textContent).toBe("");
    expect(revealBtn?.textContent).toBe("");
    expect(reloadBtn?.textContent).toBe("");
    expect(container.textContent).toContain("100%");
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
    const filter = container.querySelector<HTMLInputElement>('input[aria-label="筛选表格行"]')!;
    act(() => {
      Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set?.call(filter, "no-match");
      filter.dispatchEvent(new Event("input", { bubbles: true }));
    });
    expect(container.textContent).toContain("匹配 0 行");
    act(() => {
      sheet2Tab?.click();
    });
    expect(filter.value).toBe("");
    expect(container.querySelector('td[data-quote-location="支出!A1"]')).not.toBeNull();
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

    const openSpy = vi.spyOn(client, "openProjectFileExternal").mockResolvedValue();
    const revealSpy = vi.spyOn(client, "revealProjectFileInFolder").mockResolvedValue();
    const openExternalBtn = container.querySelector<HTMLButtonElement>('button[aria-label="默认打开"]');
    const revealBtn = container.querySelector<HTMLButtonElement>('button[aria-label="所在文件夹"]');
    await act(async () => {
      openExternalBtn?.click();
      revealBtn?.click();
      await Promise.resolve();
    });
    expect(openSpy).toHaveBeenCalledWith({ path: "deck.pptx", projectId: "proj-1" });
    expect(revealSpy).toHaveBeenCalledWith({ path: "deck.pptx", projectId: "proj-1" });
  });

  it("renders styled XLSX merged cells, DOCX landscape header/footer, and rich 16:9 PPTX canvas elements", async () => {
    const client = new MockAgentClient();
    const previewMock = vi.spyOn(client, "readProjectOfficePreview");

    previewMock.mockResolvedValueOnce({
      byteLength: 1024,
      footer: "页脚信息",
      header: "页眉标题",
      headings: ["概览"],
      html: '<h1 class="docx-title">文档标题</h1>',
      kind: "docx",
      name: "landscape.docx",
      orientation: "landscape",
      path: "landscape.docx",
      plainTextPreview: "文档标题",
      projectId: "proj-1",
      stats: { paragraphs: 1, tables: 0, words: 2 },
      warnings: [],
    });
    const container = document.createElement("div");
    document.body.append(container);
    root = createRoot(container);
    act(() => {
      root?.render(
        <OfficeFileViewer agentClient={client} content={null} filePath="landscape.docx" projectId="proj-1" readOnly />,
      );
    });
    await flushMicrotasks();
    expect(container.querySelector(".office-docx-sheet--landscape")).not.toBeNull();
    expect(container.textContent).toContain("页眉标题");
    expect(container.textContent).toContain("页脚信息");

    previewMock.mockResolvedValueOnce({
      byteLength: 1024,
      kind: "xlsx",
      name: "styled.xlsx",
      path: "styled.xlsx",
      projectId: "proj-1",
      sheets: [{
        colCount: 2,
        colWidths: [140, 120],
        freezeRow: 1,
        merges: [{ endCol: 1, endRow: 0, startCol: 0, startRow: 0 }],
        name: "汇总",
        rowCount: 2,
        rows: [
          [{ style: { align: "center", backgroundColor: "#1E3A5F", bold: true, color: "#FFFFFF" }, type: "string", value: "合并表头" }, { type: "empty", value: "" }],
          [{ type: "string", value: "收入" }, { style: { color: "#16A34A", numFmt: "currency" }, type: "number", value: "¥2,000.00" }],
        ],
        truncated: false,
      }],
    });
    act(() => {
      root?.render(
        <OfficeFileViewer agentClient={client} content={null} filePath="styled.xlsx" projectId="proj-1" readOnly />,
      );
    });
    await flushMicrotasks();
    const mergedCell = container.querySelector<HTMLTableCellElement>('td[colspan="2"]');
    expect(mergedCell?.textContent).toBe("合并表头");
    expect(container.querySelectorAll("colgroup col")).toHaveLength(3);

    previewMock.mockResolvedValueOnce({
      byteLength: 2048,
      kind: "pptx",
      name: "themed.pptx",
      path: "themed.pptx",
      projectId: "proj-1",
      slides: [{
        backgroundColor: "#1E3A5F",
        elements: [{
          fillColor: "#EFF6FF",
          h: 25,
          kind: "shape",
          paragraphs: [{ runs: [{ bold: true, color: "#1E3A5F", fontSize: 28, text: "视觉封面" }] }],
          shape: "roundRect",
          w: 70,
          x: 15,
          y: 35,
        }],
        index: 1,
        notes: "",
        tables: [],
        texts: [],
        title: "视觉封面",
      }],
    });
    act(() => {
      root?.render(
        <OfficeFileViewer agentClient={client} content={null} filePath="themed.pptx" projectId="proj-1" readOnly />,
      );
    });
    await flushMicrotasks();
    expect(container.querySelector(".office-pptx-canvas")).not.toBeNull();
    expect(container.textContent).toContain("视觉封面");
  });

  it("supports Ctrl+Wheel zoom across DOCX/XLSX/PPTX without compressing Excel fixed widths or overriding selected cell colors", async () => {
    const client = new MockAgentClient();
    const previewMock = vi.spyOn(client, "readProjectOfficePreview");

    previewMock.mockResolvedValueOnce({
      byteLength: 1024,
      headings: [],
      html: "<p>比例正文</p>",
      kind: "docx",
      name: "zoom.docx",
      path: "zoom.docx",
      plainTextPreview: "比例正文",
      projectId: "proj-1",
      stats: { paragraphs: 1, tables: 0, words: 4 },
      warnings: [],
    });
    const container = document.createElement("div");
    document.body.append(container);
    root = createRoot(container);
    act(() => {
      root?.render(
        <OfficeFileViewer agentClient={client} content={null} filePath="zoom.docx" projectId="proj-1" readOnly />,
      );
    });
    await flushMicrotasks();

    const docxDesk = container.querySelector<HTMLElement>(".office-desk")!;
    const plainWheel = new WheelEvent("wheel", { bubbles: true, cancelable: true, deltaY: -120 });
    act(() => {
      docxDesk.dispatchEvent(plainWheel);
    });
    expect(plainWheel.defaultPrevented).toBe(false);
    expect(container.textContent).toContain("100%");

    const ctrlWheelIn = new WheelEvent("wheel", { bubbles: true, cancelable: true, ctrlKey: true, deltaY: -120 });
    act(() => {
      docxDesk.dispatchEvent(ctrlWheelIn);
    });
    expect(ctrlWheelIn.defaultPrevented).toBe(true);
    expect(container.textContent).toContain("110%");

    const resetBtn = container.querySelector<HTMLButtonElement>('button[aria-label="重置缩放到 100%"]');
    act(() => {
      resetBtn?.click();
    });
    expect(container.textContent).toContain("100%");

    previewMock.mockResolvedValueOnce({
      byteLength: 1024,
      kind: "xlsx",
      name: "fixed.xlsx",
      path: "fixed.xlsx",
      projectId: "proj-1",
      sheets: [{
        colCount: 2,
        colWidths: [140, 120],
        freezeRow: 1,
        merges: [{ endCol: 1, endRow: 0, startCol: 0, startRow: 0 }],
        name: "表1",
        rowCount: 2,
        rows: [
          [{ style: { backgroundColor: "#17365D", bold: true, color: "#FFFFFF" }, type: "string", value: "标题" }, { type: "empty", value: "" }],
          [{ type: "string", value: "A" }, { type: "number", value: "100" }],
        ],
        truncated: false,
      }],
    });
    act(() => {
      root?.render(
        <OfficeFileViewer agentClient={client} content={null} filePath="fixed.xlsx" projectId="proj-1" readOnly />,
      );
    });
    await flushMicrotasks();

    const table = container.querySelector<HTMLTableElement>(".office-xlsx-table")!;
    expect(table.style.width).toBe("302px");
    const selectedCell = container.querySelector<HTMLTableCellElement>("td.is-selected")!;
    expect(selectedCell.textContent).toBe("标题");
    expect(selectedCell.style.backgroundColor).toBe("rgb(23, 54, 93)");
    expect(selectedCell.style.color).toBe("rgb(255, 255, 255)");

    const xlsxViewport = container.querySelector<HTMLElement>(".office-xlsx-sheet-viewport")!;
    const xlsxWheelOut = new WheelEvent("wheel", { bubbles: true, cancelable: true, ctrlKey: true, deltaY: 120 });
    act(() => {
      xlsxViewport.dispatchEvent(xlsxWheelOut);
    });
    expect(xlsxWheelOut.defaultPrevented).toBe(true);
    expect(container.textContent).toContain("90%");

    previewMock.mockResolvedValueOnce({
      byteLength: 2048,
      kind: "pptx",
      name: "fixed.pptx",
      path: "fixed.pptx",
      projectId: "proj-1",
      slides: [{ index: 1, notes: "", tables: [], texts: ["要点"], title: "封面" }],
    });
    act(() => {
      root?.render(
        <OfficeFileViewer agentClient={client} content={null} filePath="fixed.pptx" projectId="proj-1" readOnly />,
      );
    });
    await flushMicrotasks();
    const pptViewport = container.querySelector<HTMLElement>(".office-pptx-viewport")!;
    const pptWheelIn = new WheelEvent("wheel", { bubbles: true, cancelable: true, ctrlKey: true, deltaY: -120 });
    act(() => {
      pptViewport.dispatchEvent(pptWheelIn);
    });
    expect(pptWheelIn.defaultPrevented).toBe(true);
    expect(container.textContent).toContain("110%");
  });

  it("portals zoom and file actions into FilePreview top bar and renders Word/PPT card navigation", async () => {
    const client = new MockAgentClient();
    const previewMock = vi.spyOn(client, "readProjectOfficePreview");
    const scrollIntoViewMock = vi.fn();
    Object.defineProperty(HTMLElement.prototype, "scrollIntoView", {
      configurable: true,
      value: scrollIntoViewMock,
    });

    previewMock.mockResolvedValueOnce({
      byteLength: 2048,
      headings: ["引言", "核心指标分析", "后续行动计划"],
      html: [
        "<h1>引言</h1><p>开篇说明。</p>",
        "<h2>核心指标分析</h2><p>收入与毛利情况。</p>",
        "<h2>后续行动计划</h2><p>下阶段安排。</p>",
      ].join(""),
      kind: "docx",
      name: "随手小记.docx",
      path: "随手小记.docx",
      plainTextPreview: "引言 开篇说明",
      projectId: "proj-1",
      stats: { paragraphs: 3, tables: 0, words: 24 },
      warnings: [],
    });

    const registry = new WorkbenchExtensionRegistry();
    registry.register(BUILTIN_OFFICE_EXTENSION);

    const container = document.createElement("div");
    document.body.append(container);
    root = createRoot(container);

    act(() => {
      root?.render(
        <ExtensionRegistryProvider registry={registry}>
          <TooltipProvider>
            <FilePreview
              agentClient={client}
              imageNavigation={null}
              isDark={false}
              isTreeCollapsed={false}
              state={{
                conflict: null,
                contentRevision: 1,
                draft: "",
                error: null,
                file: {
                  byteLength: 2048,
                  content: null,
                  isBinary: true,
                  name: "随手小记.docx",
                  path: "随手小记.docx",
                  projectId: "proj-1",
                  truncated: false,
                },
                imageDataUrl: null,
                isDirty: false,
                isLoading: false,
                isSaving: false,
                savedContent: "",
              }}
              tab={{
                id: "file:proj-1:随手小记.docx",
                javaDeclarationKind: undefined,
                kind: "file",
                name: "随手小记.docx",
                path: "随手小记.docx",
                projectId: "proj-1",
              }}
              onChange={() => undefined}
              onDirty={() => undefined}
              onLocateDirectory={() => undefined}
              onLocateFile={() => undefined}
              onNavigateImage={() => undefined}
              onOverwrite={() => undefined}
              onReload={() => undefined}
              onRequestSave={() => undefined}
              onToggleTree={() => undefined}
            />
          </TooltipProvider>
        </ExtensionRegistryProvider>,
      );
    });
    await flushMicrotasks();

    // Only a single top header bar exists with icon-only action buttons + zoom portaled into FilePreview header.
    const header = container.querySelector(".right-sidebar-file__header")!;
    expect(header.textContent).toContain("100%");
    expect(header.querySelector<HTMLButtonElement>('button[aria-label="文档大纲与预览"]')).not.toBeNull();
    expect(header.querySelector<HTMLButtonElement>('button[aria-label="默认打开"]')?.textContent).toBe("");
    expect(header.querySelector<HTMLButtonElement>('button[aria-label="所在文件夹"]')?.textContent).toBe("");
    expect(header.querySelector<HTMLButtonElement>('button[aria-label="刷新预览"]')?.textContent).toBe("");
    expect(container.querySelector(".office-viewer__topbar")).toBeNull();
    expect(container.querySelector(".office-viewer__subbar")).toBeNull();
    expect(container.textContent).not.toContain("Word 文档 ·");

    // Left navigation sidebar exists, shows H1/H2 badges & page numbers, has no zoom controls inside, and supports outline search + jump.
    const navCard = container.querySelector<HTMLElement>(".office-nav-card")!;
    expect(navCard).not.toBeNull();
    expect(navCard.querySelector('[aria-label="放大页面"]')).toBeNull();
    expect(navCard.textContent).toContain("H1");
    expect(navCard.textContent).toContain("H2");
    const currentHeading = '.office-nav-card__outline-item[aria-current="location"]';
    expect(navCard.querySelectorAll(currentHeading)).toHaveLength(1);
    expect(navCard.textContent).toContain("第1页");

    // Keyboard & pointer-resize support on left sidebar separator.
    const resizer = navCard.querySelector<HTMLElement>('[role="separator"][aria-label="调整左侧导航宽度"]')!;
    expect(navCard.style.width).toBe("224px");
    act(() => {
      resizer.dispatchEvent(new KeyboardEvent("keydown", { bubbles: true, key: "ArrowRight" }));
    });
    expect(navCard.style.width).toBe("240px");

    const searchInput = navCard.querySelector<HTMLInputElement>('input[aria-label="搜索文档大纲"]')!;
    expect(searchInput).not.toBeNull();
    act(() => {
      const descriptor = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!;
      descriptor.set?.call(searchInput, "指标");
      searchInput.dispatchEvent(new Event("input", { bubbles: true }));
    });
    const outlineButtons = Array.from(navCard.querySelectorAll<HTMLButtonElement>(".office-nav-card__outline-item"));
    expect(outlineButtons).toHaveLength(1);
    expect(outlineButtons[0]?.textContent).toContain("H2");
    expect(outlineButtons[0]?.textContent).toContain("核心指标分析");
    expect(navCard.querySelector(currentHeading)).toBeNull();
    expect(outlineButtons[0]?.textContent).toContain("第1页");

    act(() => {
      outlineButtons[0]?.click();
    });
    expect(scrollIntoViewMock).toHaveBeenCalled();
    expect(navCard.querySelector(currentHeading)).toBe(outlineButtons[0]);

    // Switch left panel to Page Preview mode and click thumbnail.
    const previewTab = Array.from(navCard.querySelectorAll<HTMLButtonElement>('[role="tab"]'))
      .find((tab) => tab.textContent?.includes("预览"))!;
    act(() => {
      previewTab.click();
    });
    expect(navCard.querySelector('input[aria-label="搜索文档大纲"]')).toBeNull();
    const pageThumb = navCard.querySelector<HTMLButtonElement>(".office-nav-card__page-thumb")!;
    expect(pageThumb).not.toBeNull();
    expect(pageThumb.querySelector(".office-nav-card__thumb-caption")?.textContent).toBe("1");
    act(() => {
      pageThumb.click();
    });
    expect(scrollIntoViewMock).toHaveBeenCalledTimes(2);

    // Collapse left panel and reopen it from the left-edge trigger button directly.
    const collapseBtn = navCard.querySelector<HTMLButtonElement>('button[aria-label="收起导航卡片"]')!;
    act(() => {
      collapseBtn.click();
    });
    expect(container.querySelector(".office-nav-card")).toBeNull();
    const reopenLeftBtn = container.querySelector<HTMLButtonElement>('button.office-workspace__nav-reopen[aria-label="打开文档大纲与预览"]')!;
    expect(reopenLeftBtn).not.toBeNull();
    act(() => {
      reopenLeftBtn.click();
    });
    expect(container.querySelector(".office-nav-card")).not.toBeNull();

    // Verify PPT uses the card-style left sidebar without legacy subbar/filmstrip.
    previewMock.mockResolvedValueOnce({
      byteLength: 2048,
      kind: "pptx",
      name: "deck.pptx",
      path: "deck.pptx",
      projectId: "proj-1",
      slides: [
        { index: 1, notes: "", tables: [], texts: ["要点 1"], title: "第1页" },
        { index: 2, notes: "", tables: [], texts: ["要点 2"], title: "第2页" },
      ],
    });
    act(() => {
      root?.render(
        <ExtensionRegistryProvider registry={registry}>
          <TooltipProvider>
            <FilePreview
              agentClient={client}
              imageNavigation={null}
              isDark={false}
              isTreeCollapsed={false}
              state={{
                conflict: null,
                contentRevision: 1,
                draft: "",
                error: null,
                file: {
                  byteLength: 2048,
                  content: null,
                  isBinary: true,
                  name: "deck.pptx",
                  path: "deck.pptx",
                  projectId: "proj-1",
                  truncated: false,
                },
                imageDataUrl: null,
                isDirty: false,
                isLoading: false,
                isSaving: false,
                savedContent: "",
              }}
              tab={{
                id: "file:proj-1:deck.pptx",
                javaDeclarationKind: undefined,
                kind: "file",
                name: "deck.pptx",
                path: "deck.pptx",
                projectId: "proj-1",
              }}
              onChange={() => undefined}
              onDirty={() => undefined}
              onLocateDirectory={() => undefined}
              onLocateFile={() => undefined}
              onNavigateImage={() => undefined}
              onOverwrite={() => undefined}
              onReload={() => undefined}
              onRequestSave={() => undefined}
              onToggleTree={() => undefined}
            />
          </TooltipProvider>
        </ExtensionRegistryProvider>,
      );
    });
    await flushMicrotasks();

    expect(header.textContent).toContain("第 1 / 2 页");
    expect(header.querySelector<HTMLButtonElement>('button[aria-label="幻灯片页面预览"]')).not.toBeNull();
    const pptNav = container.querySelector<HTMLElement>(".office-nav-card.office-nav-card--pptx")!;
    expect(pptNav).not.toBeNull();
    expect(container.querySelector(".office-pptx-filmstrip")).toBeNull();
    const slideThumbs = container.querySelectorAll<HTMLButtonElement>(".office-pptx-thumb");
    expect(slideThumbs).toHaveLength(2);
    expect(slideThumbs[0]?.getAttribute("aria-current")).toBe("page");
    const searchSlides = pptNav.querySelector<HTMLInputElement>('input[aria-label="搜索幻灯片"]')!;
    act(() => {
      Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set?.call(searchSlides, "要点 2");
      searchSlides.dispatchEvent(new Event("input", { bubbles: true }));
      searchSlides.dispatchEvent(new KeyboardEvent("keydown", { bubbles: true, key: "ArrowRight" }));
    });
    expect(pptNav.querySelectorAll(".office-pptx-thumb")).toHaveLength(1);
    expect(header.textContent).toContain("第 1 / 2 页");
    expect(Array.from(slideThumbs, (thumb) => thumb.querySelector(".office-nav-card__thumb-caption")?.textContent)).toEqual(["1", "2"]);
    act(() => {
      slideThumbs[1]?.click();
    });
    expect(header.textContent).toContain("第 2 / 2 页");

    act(() => {
      pptNav.querySelector<HTMLButtonElement>('button[aria-label="收起幻灯片预览"]')?.click();
    });
    expect(container.querySelector(".office-nav-card--pptx")).toBeNull();
    const reopenPptBtn = container.querySelector<HTMLButtonElement>('button.office-workspace__nav-reopen[aria-label="打开幻灯片预览"]')!;
    expect(reopenPptBtn).not.toBeNull();
    act(() => {
      reopenPptBtn.click();
    });
    expect(container.querySelector(".office-nav-card--pptx")).not.toBeNull();
  });

  it("extracts hierarchical DOCX outline with exact page numbers and paginates explicit breaks cleanly", () => {
    const html = [
      "<h1>第一章</h1><p>内容一</p>",
      '<hr class="docx-page-break" />',
      "<h2>1.1 小节</h2><p>内容二</p>",
    ].join("");
    expect(extractDocxOutline(html, [])).toEqual([
      { headingIndex: 0, level: 1, pageIndex: 0, pageNumber: 1, text: "第一章" },
      { headingIndex: 1, level: 2, pageIndex: 1, pageNumber: 2, text: "1.1 小节" },
    ]);
    const layout = buildDocxDocumentLayout(html, "第一章 内容一 1.1 小节 内容二", [], false);
    expect(layout.pages).toHaveLength(2);
    expect(layout.outlineItems[1]?.pageNumber).toBe(2);
    const pages = splitDocxHtmlIntoPages(html, "第一章 内容一 1.1 小节 内容二", false);
    expect(pages).toHaveLength(2);
    expect(pages[0]?.previewLabel).toContain("第一章");
    expect(pages[1]?.previewLabel).toContain("1.1 小节");
  });
});
