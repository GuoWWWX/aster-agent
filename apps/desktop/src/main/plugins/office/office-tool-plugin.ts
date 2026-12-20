import { randomUUID } from "node:crypto";
import path from "node:path";
import type { RuntimeToolContext } from "../../agent/runtime-tool-context.js";
import { toolErrorContent } from "@agent/core";
import type { ModelToolDefinition } from "@agent/core";
import { modelToolParameters, parseValidatedToolArguments } from "@agent/core";
import { getToolValidationOptions } from "../../tools/tool-manual-catalog.js";
import { BUILTIN_TOOL_PLUGIN_IDS, type AgentToolPlugin } from "../tool-plugin.js";
import type { OfficeDocumentService } from "./office-document-service.js";
import {
  officeEditArgumentsSchema,
  officePreviewPagesArgumentsSchema,
  officeReadArgumentsSchema,
  officeRunScriptArgumentsSchema,
  officeWriteArgumentsSchema,
} from "./office-types.js";

const OFFICE_READ_TOOL_NAME = "office_read_document";
const OFFICE_WRITE_TOOL_NAME = "office_write_document";
const OFFICE_EDIT_TOOL_NAME = "office_edit_document";
const OFFICE_RUN_SCRIPT_TOOL_NAME = "office_run_script";
const OFFICE_PREVIEW_PAGES_TOOL_NAME = "office_preview_pages";

const OFFICE_ENTRIES = [
  {
    description: "Read structured text, headings, tables, worksheets, formulas, styles summary, or slides from workspace .docx, .xlsx, .pptx, .csv rows or .pdf text (startPage, up to five pages).",
    name: OFFICE_READ_TOOL_NAME,
    permission: "workspace-read",
    parameters: modelToolParameters(officeReadArgumentsSchema),
  },
  {
    description: "Create or update workspace Word (.docx), Excel (.xlsx), or PowerPoint (.pptx) files cleanly in rich styled OOXML format (supports fonts/colors/alignments/callouts/merges/number formats/formulas/themes/layouts/images). Load the office-documents Skill for full guidance. Use mode='merge' to non-destructively update specific .xlsx sheets or append Word/PPT content.",
    name: OFFICE_WRITE_TOOL_NAME,
    permission: "patch-write",
    parameters: modelToolParameters(officeWriteArgumentsSchema),
  },
  {
    description: "Perform targeted, non-destructive surgical edits on existing .docx (replace_text, append_blocks, insert_after_text, delete_paragraph, update_table_cell, style_paragraphs, style_table_cells, update_page_setup), .xlsx (set_cells, set_range_style, append_rows, add/delete/rename_sheet, merge/unmerge_cells, set_column_widths, replace_text), or .pptx (replace_text, update_notes, append_slides, delete_slide, reorder_slides, style_slide, style_text, update_shape_style) files while preserving original styles and untouched content.",
    name: OFFICE_EDIT_TOOL_NAME,
    permission: "patch-write",
    parameters: modelToolParameters(officeEditArgumentsSchema),
  },
  {
    description: "Execute custom Node.js (async/CJS) scripts in the project workspace with pre-bundled ExcelJS, docx, PptxGenJS, JSZip, fs, fsp, path, workspaceDir, and resolveWorkspacePath(relPath). Ideal for complex workbooks (conditional formatting, data validations, rich multi-sheet transforms), native PPTX charts/shapes, or complex Word layouts without requiring external Python/npm setup.",
    name: OFFICE_RUN_SCRIPT_TOOL_NAME,
    permission: "command-run",
    parameters: modelToolParameters(officeRunScriptArgumentsSchema),
  },
  {
    description: "Render preview images (up to 4 pages/slides/sheet slices per call; inspect remaining pages in a subsequent call) for a workspace .docx, .pptx, or .xlsx document so the model can visually inspect layout, typography, colors, spacing, and formatting after creating or editing.",
    name: OFFICE_PREVIEW_PAGES_TOOL_NAME,
    permission: "workspace-read",
    parameters: modelToolParameters(officePreviewPagesArgumentsSchema),
  },
] as const;

const OFFICE_DEFINITIONS: readonly ModelToolDefinition[] = OFFICE_ENTRIES.map(
  ({ name, description, parameters }) => ({ name, description, parameters }),
);
const findEntry = (name: string) => OFFICE_ENTRIES.find(entry => entry.name === name);

/** Built-in Office tool plugin exposing Word/Excel/PowerPoint structured read, styled write, surgical edit, multi-page preview rendering, and bundled script execution. */
export function createOfficeToolPlugin(
  officeService: OfficeDocumentService,
): AgentToolPlugin<RuntimeToolContext> {
  return {
    id: BUILTIN_TOOL_PLUGIN_IDS.office,
    allowedRoles: ["conversation", "team_member", "subagent"],
    disclosure: {
      linkedSkillIds: ["office-documents"],
      mode: "deferred",
      summary: "结构化读取、创建、局部编辑、脚本生成与页面预览 .docx/.xlsx/.pptx，读取 CSV 表格和 PDF 文字",
      title: "Office 文档",
      toolkitId: "office-documents",
    },
    permissionCategory: name => findEntry(name)?.permission ?? "patch-write",
    matchesToolName: name => !!findEntry(name),
    isAvailable: ({ projectId }) => projectId !== undefined,
    getDefinitions: () => OFFICE_DEFINITIONS,
    getExecutionPolicy: ({ toolName }) => (
      findEntry(toolName)?.permission === "workspace-read"
        ? { group: "read", kind: "parallel" }
        : { kind: "serial" }
    ),
    execute: async ({ context, rawArguments, toolName }) => {
      try {
        context.signal.throwIfAborted();
        if (context.projectId === undefined) {
          return {
            content: toolErrorContent(new Error("Office 文档工具需要在已选择项目或对话工作区中运行。"), `tool:${toolName}`),
            isError: true,
            kind: "completed",
          };
        }
        const projectId = context.projectId;
        if (toolName === OFFICE_READ_TOOL_NAME) {
          const args = parseValidatedToolArguments(officeReadArgumentsSchema, rawArguments, getToolValidationOptions(OFFICE_READ_TOOL_NAME));
          const result = await officeService.readDocument({
            path: args.path, projectId, maxRows: args.maxRows,
            ...(args.startPage === undefined ? {} : { startPage: args.startPage }),
            ...(args.startSlide === undefined ? {} : { startSlide: args.startSlide }),
            ...(args.endSlide === undefined ? {} : { endSlide: args.endSlide }),
            ...(args.sheetName === undefined ? {} : { sheetName: args.sheetName }),
          });
          return { content: JSON.stringify({ ok: true, value: result }), isError: false, kind: "completed" };
        }
        if (toolName === OFFICE_PREVIEW_PAGES_TOOL_NAME) {
          const args = parseValidatedToolArguments(officePreviewPagesArgumentsSchema, rawArguments, getToolValidationOptions(OFFICE_PREVIEW_PAGES_TOOL_NAME));
          const preview = await officeService.previewPages(
            {
              path: args.path,
              projectId,
              ...(args.pages === undefined ? {} : { pages: args.pages }),
              ...(args.startPage === undefined ? {} : { startPage: args.startPage }),
              ...(args.endPage === undefined ? {} : { endPage: args.endPage }),
              ...(args.sheetName === undefined ? {} : { sheetName: args.sheetName }),
            },
            context.signal,
          );
          const baseName = path.basename(args.path, path.extname(args.path));
          return {
            content: JSON.stringify({
              ok: true,
              value: {
                path: preview.path,
                format: preview.format,
                coordinateSpace: preview.coordinateSpace,
                totalPages: preview.totalPages,
                hasMorePages: preview.hasMorePages || (args.pages !== undefined && new Set(args.pages).size > preview.renderedPages.length),
                ...(args.pages && new Set(args.pages).size > preview.renderedPages.length
                  ? { remainingPages: [...new Set(args.pages)].slice(preview.renderedPages.length) } : {}),
                renderedPages: preview.renderedPages,
              },
            }),
            isError: false,
            kind: "completed",
            modelAttachments: preview.images.map((img) => ({
              id: randomUUID(),
              kind: "image" as const,
              mimeType: img.mimeType,
              data: img.data,
              contextTokens: 2048,
              name: `${baseName}-page-${img.pageNumber}.jpg`,
              projectPath: null,
              readState: "full" as const,
              source: "generated" as const,
              truncated: false,
            })),
          };
        }

        if (toolName !== OFFICE_EDIT_TOOL_NAME && toolName !== OFFICE_RUN_SCRIPT_TOOL_NAME && toolName !== OFFICE_WRITE_TOOL_NAME) {
          throw new Error("未知的文档工具。");
        }
        const performMutation = toolName === OFFICE_RUN_SCRIPT_TOOL_NAME
          ? (() => {
              const args = parseValidatedToolArguments(officeRunScriptArgumentsSchema, rawArguments, getToolValidationOptions(OFFICE_RUN_SCRIPT_TOOL_NAME));
              return {
                execute: async () => {
                  const executed = await officeService.runScript({
                    code: args.code,
                    outputs: args.outputs,
                    projectId,
                    signal: context.signal,
                    ...(args.timeoutMs === undefined ? {} : { timeoutMs: args.timeoutMs }),
                  });
                  return {
                    content: JSON.stringify({ ok: true, value: executed }),
                    fileChange: { operation: "write_file" as const, path: executed.path },
                    isError: false,
                    kind: "completed" as const,
                  };
                },
                path: args.outputs[0]!,
                permissionPattern: `office_run_script:${args.outputs.join(",")}`,
                permissionTool: "run_command" as const,
                rejectionMessage: `用户拒绝执行 Office 脚本（目标文档：${args.outputs.join("、")}）。`,
              };
            })()
          : toolName === OFFICE_EDIT_TOOL_NAME
            ? (() => {
                const args = parseValidatedToolArguments(officeEditArgumentsSchema, rawArguments, getToolValidationOptions(OFFICE_EDIT_TOOL_NAME));
                return {
                  execute: async () => {
                    const edited = await officeService.editDocument({
                      ...(args.docx === undefined ? {} : { docx: args.docx }),
                      path: args.path,
                      ...(args.pptx === undefined ? {} : { pptx: args.pptx }),
                      projectId,
                      ...(args.xlsx === undefined ? {} : { xlsx: args.xlsx }),
                    });
                    return {
                      content: JSON.stringify({ ok: true, value: edited }),
                      fileChange: { operation: "write_file" as const, path: edited.path },
                      isError: false,
                      kind: "completed" as const,
                    };
                  },
                  path: args.path,
                  permissionPattern: args.path,
                  permissionTool: "write_file" as const,
                  rejectionMessage: `用户拒绝编辑 Office 文档 ${args.path}。`,
                };
              })()
            : (() => {
                const args = parseValidatedToolArguments(officeWriteArgumentsSchema, rawArguments, getToolValidationOptions(OFFICE_WRITE_TOOL_NAME));
                return {
                  execute: async () => {
                    const written = await officeService.writeDocument({
                      ...(args.docx === undefined ? {} : { docx: args.docx }),
                      ...(args.mode === undefined ? {} : { mode: args.mode }),
                      path: args.path,
                      ...(args.pptx === undefined ? {} : { pptx: args.pptx }),
                      projectId,
                      ...(args.xlsx === undefined ? {} : { xlsx: args.xlsx }),
                    });
                    return {
                      content: JSON.stringify({ ok: true, value: written }),
                      fileChange: { operation: "write_file" as const, path: written.path },
                      isError: false,
                      kind: "completed" as const,
                    };
                  },
                  path: args.path,
                  permissionPattern: args.path,
                  permissionTool: "write_file" as const,
                  rejectionMessage: `用户拒绝写入 Office 文档 ${args.path}。`,
                };
              })();

        if (context.permissionMode === "full_access") {
          return await performMutation.execute();
        }
        return {
          action: {
            execute: performMutation.execute,
            pattern: performMutation.permissionPattern,
            permissionTool: performMutation.permissionTool,
            rejectionMessage: performMutation.rejectionMessage,
          },
          content: JSON.stringify({ ok: true, value: { path: performMutation.path, status: "awaiting_approval" } }),
          isError: false,
          kind: "approved_action",
        };
      } catch (error) {
        if (context.signal.aborted || (error instanceof Error && error.name === "AbortError")) {
          throw error;
        }
        return {
          content: toolErrorContent(error, `tool:${toolName}`),
          isError: true,
          kind: "completed",
        };
      }
    },
  };
}
