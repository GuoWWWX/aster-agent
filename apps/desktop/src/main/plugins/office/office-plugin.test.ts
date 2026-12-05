import { mkdtemp, rm, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { ConversationRunEvent } from "@agent/protocol";
import { AgentRuntime } from "../../agent/agent-runtime.js";
import type { ComputerUseTool } from "../../computer-use/computer-use-tool.js";
import { ProjectRegistry } from "../../projects/project-registry.js";
import { AgentDatabase } from "../../storage/agent-database.js";
import { ProjectToolRegistry } from "../../tools/project-tool-registry.js";
import { createBuiltinToolPlugins } from "../builtin-tool-plugins.js";
import { adaptComputerUseToolPlugin } from "../computer-use-tool-plugin.js";
import { OfficeDocumentService } from "./office-document-service.js";
import { createOfficeToolPlugin } from "./office-tool-plugin.js";
import { buildDocxBuffer } from "./ooxml-docx.js";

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
    expect(docxRead.format).toBe("docx");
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
});
