import { mkdtemp, rm, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { assert, afterEach, describe, expect, it, vi } from "vitest";
import type { ConversationRunEvent } from "@agent/protocol";
import { AgentRuntime } from "../../agent/agent-runtime.js";
import type { ComputerUseTool } from "../../computer-use/computer-use-tool.js";
import { ProjectRegistry } from "@agent/core";
import { AgentDatabase } from "../../storage/agent-database.js";
import { ProjectToolRegistry } from "../../tools/project-tool-registry.js";
import { createBuiltinToolPlugins } from "../builtin-tool-plugins.js";
import { adaptComputerUseToolPlugin } from "../computer-use-tool-plugin.js";
import { OfficeDocumentService } from "./office-document-service.js";
import { createOfficeToolPlugin } from "./office-tool-plugin.js";
import { buildDocxBuffer, sanitizeDocxHtml } from "./ooxml-docx.js";
import {
  buildDocxPreviewPageHtmls,
  buildPptxPreviewPageHtmls,
  buildXlsxPreviewPageHtmls,
  selectPreviewPages,
} from "./office-page-preview-renderer.js";

const temporaryDirectories: string[] = [];

afterEach(async () => {
  await Promise.all(
    temporaryDirectories.splice(0).map((dir) => rm(dir, { force: true, recursive: true })),
  );
});

describe("Office backend plugin", () => {
  it("writes, reads, and previews .docx, .xlsx, and .pptx documents and sanitizes HTML", async () => {
    const workspaceRoot = await mkdtemp(path.join(os.tmpdir(), "aster-office-"));
    temporaryDirectories.push(workspaceRoot);
    const registry = new ProjectRegistry();
    const project = await registry.registerDirectory(workspaceRoot);
    const service = new OfficeDocumentService(registry);

    // DOCX round-trip + HTML XSS sanitization test
    const docxWrite = await service.writeDocument({
      docx: {
        blocks: [
          { level: 1, text: "季度总结", type: "heading" },
          { text: "核心结论：收入增长 25%。", type: "paragraph" },
          { items: ["完成插件架构升级", "落地 Office 预览"], type: "bullets" },
          { headers: ["指标", "数值"], rows: [["增长", "25%"]], type: "table" },
        ],
      },
      mode: "overwrite",
      path: "docs/report.docx",
      projectId: project.id,
    });
    expect(docxWrite.operation).toBe("create");
    const docxRead = await service.readDocument({ path: "docs/report.docx", projectId: project.id });
    assert(docxRead.format === "docx");
    expect(docxRead.plainText).toContain("季度总结");
    const docxPreview = await service.readPreview({ path: "docs/report.docx", projectId: project.id });
    expect(docxPreview.kind).toBe("docx");
    if (docxPreview.kind === "docx") {
      expect(docxPreview.html).toContain("<h1>季度总结</h1>");
      expect(docxPreview.html).not.toContain("<script>");
      expect(docxPreview.stats.tables).toBe(1);
    }

    // XLSX write -> merge second sheet -> preview formula
    await service.writeDocument({
      mode: "overwrite",
      path: "sheets/budget.xlsx",
      projectId: project.id,
      xlsx: {
        sheets: [{
          name: "收入",
          rows: [
            ["项目", "金额", "含税"],
            ["软件许可", 1000, "=B2*1.06"],
          ],
        }],
      },
    });
    await service.writeDocument({
      mode: "merge",
      path: "sheets/budget.xlsx",
      projectId: project.id,
      xlsx: {
        sheets: [{
          name: "支出",
          rows: [["类别", "金额"], ["服务器", 200]],
        }],
      },
    });
    const xlsxPreview = await service.readPreview({ path: "sheets/budget.xlsx", projectId: project.id });
    expect(xlsxPreview.kind).toBe("xlsx");
    if (xlsxPreview.kind === "xlsx") {
      expect(xlsxPreview.sheets.map((s) => s.name)).toEqual(["收入", "支出"]);
      expect(xlsxPreview.sheets[0]?.rows[1]?.[2]?.formula).toBe("=B2*1.06");
    }

    // PPTX write -> read -> preview
    await service.writeDocument({
      mode: "overwrite",
      path: "slides/roadmap.pptx",
      pptx: {
        slides: [
          { bullets: ["第一页要点"], notes: "开场白备注", title: "路线图" },
          { bullets: ["第二页要点"], table: [["里程碑", "状态"], ["M1", "完成"]], title: "交付计划" },
        ],
      },
      projectId: project.id,
    });
    const pptxPreview = await service.readPreview({ path: "slides/roadmap.pptx", projectId: project.id });
    expect(pptxPreview.kind).toBe("pptx");
    if (pptxPreview.kind === "pptx") {
      expect(pptxPreview.slides).toHaveLength(2);
      expect(pptxPreview.slides[0]?.notes).toBe("开场白备注");
      expect(pptxPreview.slides[1]?.tables[0]).toEqual([["里程碑", "状态"], ["M1", "完成"]]);
    }

    // Reject path traversal
    await expect(service.readPreview({ path: "../outside.docx", projectId: project.id })).rejects.toThrow();

    // Ensure raw HTML payload with script in docx text is safely escaped
    const xssDocxBuffer = await buildDocxBuffer([{ text: '<script>alert(1)</script><img src=x onerror=alert(2)>', type: "paragraph" }]);
    await writeFile(path.join(workspaceRoot, "xss.docx"), xssDocxBuffer);
    const xssPreview = await service.readPreview({ path: "xss.docx", projectId: project.id });
    if (xssPreview.kind === "docx") {
      expect(xssPreview.html).not.toContain("<script>");
      expect(xssPreview.html).not.toContain("<img");
      expect(xssPreview.html).toContain("&lt;script&gt;");
    }
  });

  it("exposes office_read_document and office_write_document through AgentRuntime and emits fileChange events", async () => {
    const tempDir = await mkdtemp(path.join(os.tmpdir(), "aster-office-runtime-"));
    temporaryDirectories.push(tempDir);
    const workspaceRoot = path.join(tempDir, "workspace");
    const database = new AgentDatabase(":memory:");
    const registry = new ProjectRegistry(database);
    const { mkdir } = await import("node:fs/promises");
    await mkdir(workspaceRoot, { recursive: true });
    const project = await registry.registerDirectory(workspaceRoot);
    const service = new OfficeDocumentService(registry);
    const officePlugin = createOfficeToolPlugin(service);
    const tools = new ProjectToolRegistry(registry);

    let turn = 0;
    const modelAdapter = {
      completeTurn: vi.fn((input: { tools: { name: string }[]; onTextDelta: (d: string) => void }) => {
        turn += 1;
        if (turn === 1) {
          expect(input.tools.some((t) => t.name === "office_write_document")).toBe(true);
          expect(input.tools.some((t) => t.name === "office_read_document")).toBe(true);
          return Promise.resolve({
            content: "",
            finishReason: "tool_calls" as const,
            toolCalls: [{
              arguments: JSON.stringify({
                docx: { blocks: [{ level: 1, text: "自动化报告", type: "heading" }] },
                path: "output.docx",
              }),
              id: "call_office_write",
              name: "office_write_document",
            }],
          });
        }
        input.onTextDelta("已生成 output.docx");
        return Promise.resolve({ content: "已生成 output.docx", finishReason: "stop" as const, toolCalls: [] });
      }),
    };

    const credentials = {
      getConfiguration: () => ({ apiFormat: "openai-chat-completions" as const, apiKey: "k", baseUrl: "https://example.test/v1", modelId: "m", reasoningOptions: [] }),
    };

    const toolPlugins = createBuiltinToolPlugins({ officeToolPlugin: officePlugin });
    const runtime = new AgentRuntime(
      database,
      credentials,
      registry,
      tools,
      modelAdapter,
      undefined,
      undefined,
      null,
      null,
      null,
      null,
      undefined,
      undefined,
      null,
      null,
      null,
      null,
      null,
      null,
      null,
      null,
      { toolPlugins },
    );

    const conversation = database.createConversation(project.id);
    const events: ConversationRunEvent[] = [];
    const finished = new Promise<Extract<ConversationRunEvent, { type: "run.finished" }>>((resolve) => {
      runtime.sendMessage(
        { content: "生成报告", conversationId: conversation.id, permissionMode: "full_access" },
        (event) => {
          events.push(event);
          if (event.type === "run.finished") resolve(event);
        },
      );
    });
    await expect(finished).resolves.toMatchObject({ status: "completed" });

    const completedEvent = events.find(
      (event): event is Extract<ConversationRunEvent, { type: "tool.completed" }> =>
        event.type === "tool.completed",
    );
    expect(completedEvent?.fileChange).toMatchObject({ operation: "write_file", path: "output.docx" });
    database.close();
  });

  it("adapts ComputerUseTool with skill gate and run-finish release", async () => {
    const execute = vi.fn().mockResolvedValue({ content: "{}", isError: false, kind: "completed" });
    const releaseRun = vi.fn();
    const fakeComputerUseTool = {
      execute,
      getDefinitions: () => [{ description: "cu", name: "computer_use", parameters: {} }],
      releaseRun,
    } as unknown as ComputerUseTool;

    const plugin = adaptComputerUseToolPlugin(fakeComputerUseTool);
    expect(plugin.id).toBe("builtin.computer-use");
    expect(plugin.permissionCategory).toBe("computer-control");
    expect(plugin.requiredSkill?.("computer_use", JSON.stringify({ action: "status" }))).toBeNull();
    expect(plugin.requiredSkill?.("computer_use", JSON.stringify({ action: "click", x: 10, y: 20 }))).toBe("computer-use");

    const controller = new AbortController();
    await plugin.onRunFinished?.({ conversationId: "c1", runId: "r1", signal: controller.signal });
    expect(releaseRun).toHaveBeenCalledWith(controller.signal);
  });

  it("retains safe base64 images and table cell spans while stripping external images and scripts", () => {
    const sample = sanitizeDocxHtml(
      '<h1 class="docx-title evil">标题</h1>'
      + '<table><tr><td colspan="2" rowspan="3" onclick="alert(1)">合并</td></tr></table>'
      + '<img src="data:image/png;base64,iVBORw0KGgo=" alt="图" onerror="alert(2)" />'
      + '<p style="color: #2563EB; background-image: url(https://evil.example/x); font-weight: 700">风格</p>'
      + '<img src="https://evil.example/a.png" /><a href="javascript:alert(3)">坏链</a><script>bad()</script>',
    );
    expect(sample.headings).toEqual(["标题"]);
    expect(sample.stats.tables).toBe(1);
    expect(sample.html).toContain('<h1 class="docx-title">标题</h1>');
    expect(sample.html).toContain('<td colspan="2" rowspan="3">合并</td>');
    expect(sample.html).toContain('<img src="data:image/png;base64,iVBORw0KGgo=" alt="图" />');
    expect(sample.html).toContain("color: #2563EB");
    expect(sample.html).toContain("font-weight: 700");
    expect(sample.html).not.toContain("background-image");
    expect(sample.html).not.toContain("evil.example");
    expect(sample.html).not.toContain("javascript:");
    expect(sample.html).not.toContain("onerror");
    expect(sample.html).not.toContain("onclick");
    expect(sample.html).not.toContain("<script>");
  });

  it("supports styled Word/Excel/PPT creation, visual preview metadata, embedded images, and surgical office_edit_document edits", async () => {
    const workspaceRoot = await mkdtemp(path.join(os.tmpdir(), "aster-office-rich-"));
    temporaryDirectories.push(workspaceRoot);
    const { mkdir } = await import("node:fs/promises");
    await mkdir(path.join(workspaceRoot, "assets"), { recursive: true });
    // Minimal 1x1 valid PNG (89 50 4E 47 ...)
    const tinyPng = Buffer.from(
      "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO7+f0kAAAAASUVORK5CYII=",
      "base64",
    );
    await writeFile(path.join(workspaceRoot, "assets/tiny.png"), tinyPng);

    const registry = new ProjectRegistry();
    const project = await registry.registerDirectory(workspaceRoot);
    const service = new OfficeDocumentService(registry);

    // 1. Rich Word (.docx) creation -> preview -> surgical editDocument
    await service.writeDocument({
      docx: {
        blocks: [
          { subtitle: "2026 Q4 内部简报", text: "季度经营分析", type: "title" },
          { level: 1, text: "一、核心指标", type: "heading" },
          {
            runs: [
              { bold: true, color: "#1D4ED8", text: "营收增速" },
              { text: "达到 " },
              { color: "#16A34A", fontSize: 13, italic: true, text: "28.5%" },
            ],
            style: { align: "left", firstLineIndentChars: 2 },
            type: "paragraph",
          },
          { borderColor: "#2563EB", fill: "#EFF6FF", text: "整体现金流健康。", title: "重点提示", type: "callout" },
          {
            columnWidths: [40, 60],
            headerFill: "#1E3A5F",
            headerTextColor: "#FFFFFF",
            headers: ["模块", "说明"],
            rows: [[{ bold: true, text: "云服务" }, { fill: "#F8FAFC", text: "保持增长" }]],
            type: "table",
          },
          { caption: "示例配图", path: "assets/tiny.png", type: "image", widthPx: 120 },
        ],
        pageSetup: {
          footer: "机密内部资料",
          header: "Aster 财报",
          orientation: "landscape",
          pageNumbers: true,
        },
      },
      mode: "overwrite",
      path: "rich/report.docx",
      projectId: project.id,
    });

    const richDocxPreview = await service.readPreview({ path: "rich/report.docx", projectId: project.id });
    expect(richDocxPreview.kind).toBe("docx");
    if (richDocxPreview.kind === "docx") {
      expect(richDocxPreview.orientation).toBe("landscape");
      expect(richDocxPreview.header).toContain("Aster 财报");
      expect(richDocxPreview.footer).toContain("机密内部资料");
      expect(richDocxPreview.html).toContain('class="docx-title"');
      expect(richDocxPreview.html).toContain('class="docx-callout"');
      expect(richDocxPreview.html).toContain("<img src=\"data:image/png;base64,");
      expect(richDocxPreview.html).toContain("#1D4ED8");
    }

    const editedDocx = await service.editDocument({
      docx: {
        operations: [
          { all: true, replaceWith: "保持稳健增长", search: "保持增长", type: "replace_text" },
          { colIndex: 0, rowIndex: 1, tableIndex: 0, text: "核心云平台", type: "update_table_cell" },
          { blocks: [{ text: "补充附录段落", type: "paragraph" }], type: "append_blocks" },
        ],
      },
      path: "rich/report.docx",
      projectId: project.id,
    });
    expect(editedDocx.appliedOperations).toBe(3);
    const readBackDocx = await service.readDocument({ path: "rich/report.docx", projectId: project.id });
    expect(readBackDocx.format).toBe("docx");
    if (readBackDocx.format === "docx") {
      expect(readBackDocx.plainText).toContain("补充附录段落");
      expect(readBackDocx.tables[0]?.[1]).toEqual(["核心云平台", "保持稳健增长"]);
    }

    // 2. Rich Excel (.xlsx) creation -> preview styles/merges/formulas -> surgical edits
    await service.writeDocument({
      mode: "overwrite",
      path: "rich/financials.xlsx",
      projectId: project.id,
      xlsx: {
        sheets: [{
          autoFilter: true,
          columnWidths: "auto",
          defaultBorders: true,
          freeze: { row: 2 },
          merges: ["A1:C1"],
          name: "利润表",
          rows: [
            [{ style: { align: "center", backgroundColor: "#1E3A5F", bold: true, color: "#FFFFFF", fontSize: 13 }, value: "2026 年度预算总表" }, null, null],
            ["科目", "金额", "占比"],
            ["研发投入", { style: { numFmt: "currency" }, value: 1200 }, { style: { numFmt: "percent" }, value: 0.4 }],
            ["市场推广", { style: { numFmt: "currency" }, value: 1800 }, { style: { numFmt: "percent" }, value: 0.6 }],
            ["合计", { formula: "=SUM(B3:B4)", style: { bold: true, borders: "bottom-double", numFmt: "currency" } }, 1],
          ],
          zebraFill: "#F8FAFC",
        }],
      },
    });

    const richXlsxPreview = await service.readPreview({ path: "rich/financials.xlsx", projectId: project.id });
    expect(richXlsxPreview.kind).toBe("xlsx");
    if (richXlsxPreview.kind === "xlsx") {
      const sheet = richXlsxPreview.sheets[0]!;
      expect(sheet.merges).toEqual([{ endCol: 2, endRow: 0, startCol: 0, startRow: 0 }]);
      expect(sheet.freezeRow).toBe(2);
      expect(sheet.colWidths?.length).toBe(3);
      expect(sheet.rows[0]?.[0]?.style?.backgroundColor).toBe("#1E3A5F");
      expect(sheet.rows[2]?.[1]?.value).toBe("¥1,200.00");
      expect(sheet.rows[2]?.[2]?.value).toBe("40.0%");
      expect(sheet.rows[4]?.[1]?.formula).toBe("=SUM(B3:B4)");
      expect(sheet.rows[4]?.[1]?.value).toBe("¥3,000.00");
    }

    await service.editDocument({
      path: "rich/financials.xlsx",
      projectId: project.id,
      xlsx: {
        operations: [
          {
            cells: [{ ref: "B3", style: { bold: true, color: "#DC2626", numFmt: "currency" }, value: 2200 }],
            sheetName: "利润表",
            type: "set_cells",
          },
          { sheet: { name: "明细", rows: [["项", "值"], ["人工", 500]] }, type: "add_sheet" },
        ],
      },
    });
    const afterXlsx = await service.readPreview({ path: "rich/financials.xlsx", projectId: project.id });
    if (afterXlsx.kind === "xlsx") {
      expect(afterXlsx.sheets.map((s) => s.name)).toEqual(["利润表", "明细"]);
      expect(afterXlsx.sheets[0]?.rows[2]?.[1]?.value).toBe("¥2,200.00");
    }

    // 3. Rich PowerPoint (.pptx) creation -> preview visual elements -> edit_document reorder/notes/replace
    await service.writeDocument({
      mode: "overwrite",
      path: "rich/deck.pptx",
      pptx: {
        slides: [
          { layout: "cover", notes: "封面备注", subtitle: "产品发布与规划", title: "年度路线图" },
          {
            cards: [
              { body: "覆盖核心业务流程", metric: "+35%", title: "效率提升" },
              { body: "支持富文本与表格编辑", metric: "100%", title: "样式完整" },
            ],
            layout: "cards",
            title: "核心亮点",
          },
          { image: { caption: "架构图", path: "assets/tiny.png" }, layout: "image_right", bullets: ["云边协同"], title: "技术方案" },
        ],
        theme: { footer: "Aster 产品团队", preset: "business_blue", showSlideNumbers: true },
      },
      projectId: project.id,
    });

    const richPptPreview = await service.readPreview({ path: "rich/deck.pptx", projectId: project.id });
    expect(richPptPreview.kind).toBe("pptx");
    if (richPptPreview.kind === "pptx") {
      expect(richPptPreview.slides).toHaveLength(3);
      expect(richPptPreview.slides[0]?.backgroundColor).toBe("#1E3A5F");
      expect(richPptPreview.slides[1]?.elements?.some((el) => el.kind === "shape" && el.shape === "roundRect")).toBe(true);
      expect(richPptPreview.slides[2]?.elements?.some((el) => el.kind === "image" && el.dataUrl.startsWith("data:image/png;base64,"))).toBe(true);
    }

    await service.editDocument({
      path: "rich/deck.pptx",
      pptx: {
        operations: [
          { notes: "更新后封面备注", slideIndex: 1, type: "update_notes" },
          { replaceWith: "产品演进路线图", search: "年度路线图", slideIndex: 1, type: "replace_text" },
          { order: [1, 3, 2], type: "reorder_slides" },
        ],
      },
      projectId: project.id,
    });
    const afterPpt = await service.readDocument({ path: "rich/deck.pptx", projectId: project.id });
    expect(afterPpt.format).toBe("pptx");
    if (afterPpt.format === "pptx") {
      expect(afterPpt.slides[0]?.title).toBe("产品演进路线图");
      expect(afterPpt.slides[0]?.notes).toBe("更新后封面备注");
      expect(afterPpt.slides[1]?.title).toBe("技术方案");
    }

    // Also verify plugin exposes all 5 Office tools including office_preview_pages.
    const officePlugin = createOfficeToolPlugin(service);
    expect(officePlugin.getDefinitions({} as never).map((d) => d.name)).toEqual([
      "office_read_document",
      "office_write_document",
      "office_edit_document",
      "office_run_script",
      "office_preview_pages",
    ]);
  });

  it("applies surgical style edits to .docx and .pptx and renders multi-page previews", async () => {
    const workspaceRoot = await mkdtemp(path.join(os.tmpdir(), "aster-office-styles-"));
    temporaryDirectories.push(workspaceRoot);
    const registry = new ProjectRegistry();
    const project = await registry.registerDirectory(workspaceRoot);
    const renderHtmlToImages = vi.fn((pages: readonly { width: number; height: number }[]) =>
      Promise.resolve(pages.map((p) => ({
        data: Buffer.from(`img-${p.width}x${p.height}`).toString("base64"),
        mimeType: "image/jpeg" as const,
        width: p.width,
        height: p.height,
      }))),
    );
    const service = new OfficeDocumentService(registry, { renderHtmlToImages });

    // Word: create -> style paragraphs, table cells & page setup -> verify OOXML & HTML page slicing
    await service.writeDocument({
      docx: {
        blocks: [
          { type: "heading", level: 1, text: "项目章程" },
          { type: "paragraph", text: "第一段需要改为红色居中大字。" },
          { type: "pageBreak" },
          { type: "heading", level: 2, text: "第二页预算" },
          { type: "table", headers: ["项目", "金额"], rows: [["服务器", "¥10,000"]] },
        ],
      },
      mode: "overwrite",
      path: "styled/spec.docx",
      projectId: project.id,
    });
    const docxEdit = await service.editDocument({
      docx: {
        operations: [
          {
            type: "style_paragraphs",
            matchText: "第一段需要改为红色居中大字",
            style: { align: "center", bold: true, color: "#DC2626", fontSize: 16, highlight: "#FEF3C7" },
          },
          {
            type: "style_table_cells",
            tableIndex: 0,
            rowIndex: 1,
            colIndex: 1,
            style: { align: "right", bold: true, color: "#15803D", fill: "#DCFCE7" },
          },
          { type: "update_page_setup", orientation: "landscape", marginsMm: { top: 20, left: 20 } },
        ],
      },
      path: "styled/spec.docx",
      projectId: project.id,
    });
    expect(docxEdit.appliedOperations).toBe(3);

    const docxPreview = await service.readPreview({ path: "styled/spec.docx", projectId: project.id });
    expect(docxPreview.kind).toBe("docx");
    if (docxPreview.kind === "docx") {
      expect(docxPreview.orientation).toBe("landscape");
      expect(docxPreview.html).toContain("#DC2626");
      expect(docxPreview.html).toContain("#DCFCE7");
      const docxSlices = buildDocxPreviewPageHtmls(docxPreview);
      expect(docxSlices.length).toBe(2);
      expect(docxSlices[0]?.width).toBe(1056);
    }

    const docxPageImages = await service.previewPages({
      path: "styled/spec.docx",
      projectId: project.id,
      pages: [1, 2],
    });
    expect(docxPageImages.totalPages).toBe(2);
    expect(docxPageImages.renderedPages.map((p) => p.pageNumber)).toEqual([1, 2]);
    expect(docxPageImages.images).toHaveLength(2);

    // PPTX: create -> style_slide + style_text + update_shape_style -> preview pages via plugin tool
    await service.writeDocument({
      pptx: {
        slides: [
          { layout: "cover", title: "第一页封面", subtitle: "副标题" },
          { layout: "content", title: "第二页正文", bullets: ["重点事项"] },
          { layout: "content", title: "第三页结论", bullets: ["最终决定"] },
        ],
        theme: { preset: "minimal_light" },
      },
      mode: "overwrite",
      path: "styled/deck.pptx",
      projectId: project.id,
    });
    const pptxEdit = await service.editDocument({
      pptx: {
        operations: [
          { type: "style_slide", slideIndex: 2, backgroundColor: "#0F172A" },
          { type: "style_text", slideIndex: 2, matchText: "第二页正文", style: { color: "#38BDF8", bold: true, fontSize: 30, align: "center" } },
          { type: "update_shape_style", slideIndex: 1, shapeIndex: 0, style: { fillColor: "#1E293B", borderColor: "#F59E0B", borderWidth: 2 } },
        ],
      },
      path: "styled/deck.pptx",
      projectId: project.id,
    });
    expect(pptxEdit.appliedOperations).toBe(3);

    const pptPreview = await service.readPreview({ path: "styled/deck.pptx", projectId: project.id });
    expect(pptPreview.kind).toBe("pptx");
    if (pptPreview.kind === "pptx") {
      expect(pptPreview.slides[1]?.backgroundColor).toBe("#0F172A");
      expect(pptPreview.slides[1]?.elements?.[0]?.kind === "shape").toBe(true);
      const pptSlices = buildPptxPreviewPageHtmls(pptPreview);
      expect(pptSlices).toHaveLength(3);
      const six = [...pptSlices, ...pptSlices].map((page, i) => ({ ...page, pageNumber: i + 1 }));
      expect(selectPreviewPages(six, { pages: [1, 2, 3, 4, 5, 6] }).map(page => page.pageNumber)).toEqual([1, 2, 3, 4]);
      expect(selectPreviewPages(six, { startPage: 1, endPage: 6 })).toHaveLength(4);
      expect(selectPreviewPages(six, { startPage: 5 })).toHaveLength(2);
      expect(selectPreviewPages(pptSlices, { pages: [1, 3] }).map((s) => s.pageNumber)).toEqual([1, 3]);
    }

    const plugin = createOfficeToolPlugin(service);
    const toolRes = await plugin.execute({
      context: { conversationId: "conv-1", projectId: project.id, signal: new AbortController().signal, permissionMode: "full_access" } as never,
      rawArguments: JSON.stringify({ path: "styled/deck.pptx", pages: [2, 3] }),
      toolName: "office_preview_pages",
    });
    expect(toolRes).toMatchObject({ kind: "completed", isError: false });
    if (toolRes.kind !== "completed") throw new Error("Expected completed tool execution");
    expect(toolRes.modelAttachments).toHaveLength(2);

    // XLSX page slicing check
    await service.writeDocument({
      xlsx: {
        sheets: [{
          name: "数据页",
          rows: Array.from({ length: 40 }, (_, i) => [`行${i + 1}`, i + 1]),
        }],
      },
      mode: "overwrite",
      path: "styled/big.xlsx",
      projectId: project.id,
    });
    const xlsxPreview = await service.readPreview({ path: "styled/big.xlsx", projectId: project.id });
    if (xlsxPreview.kind === "xlsx") {
      const slices = buildXlsxPreviewPageHtmls(xlsxPreview, "数据页");
      expect(slices).toHaveLength(2);
    }
  });

  it("executes office_run_script with pre-bundled ExcelJS and enforces workspace path boundaries", async () => {
    const workspaceRoot = await mkdtemp(path.join(os.tmpdir(), "aster-office-script-"));
    temporaryDirectories.push(workspaceRoot);
    const registry = new ProjectRegistry();
    const project = await registry.registerDirectory(workspaceRoot);
    const service = new OfficeDocumentService(registry);

    const scriptResult = await service.runScript({
      code: `
        const wb = new ExcelJS.Workbook();
        const ws = wb.addWorksheet("销售分析");
        ws.addRow(["产品", "销售额"]);
        ws.addRow(["旗舰版", 8800]);
        await wb.xlsx.writeFile(resolveWorkspacePath("reports/script-output.xlsx"));
      `,
      outputs: ["reports/script-output.xlsx"],
      projectId: project.id,
    });
    expect(scriptResult.path).toBe("reports/script-output.xlsx");
    expect(scriptResult.outputs).toHaveLength(1);
    expect(scriptResult.outputs[0]?.format).toBe("xlsx");
    expect(scriptResult.outputs[0]?.byteLength).toBeGreaterThan(500);

    const preview = await service.readPreview({ path: "reports/script-output.xlsx", projectId: project.id });
    expect(preview.kind).toBe("xlsx");
    if (preview.kind === "xlsx") {
      expect(preview.sheets[0]?.name).toBe("销售分析");
      expect(preview.sheets[0]?.rows[1]?.[0]?.value).toBe("旗舰版");
    }

    await expect(service.runScript({
      code: "resolveWorkspacePath('../escape.xlsx');",
      outputs: ["../escape.xlsx"],
      projectId: project.id,
    })).rejects.toThrow();
  });
});
