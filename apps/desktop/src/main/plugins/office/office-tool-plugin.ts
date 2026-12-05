import { z } from "zod";
import { relativeProjectPathSchema } from "@agent/protocol";
import type { RuntimeToolContext } from "../../agent/runtime-tool-context.js";
import { toolErrorContent } from "../../errors/tool-error.js";
import type { ModelToolDefinition } from "../../model/model-contracts.js";
import { modelToolParameters, parseToolArguments } from "../../model/tool-arguments.js";
import { BUILTIN_TOOL_PLUGIN_IDS, type AgentToolPlugin } from "../tool-plugin.js";
import type { OfficeDocumentService } from "./office-document-service.js";

const OFFICE_READ_TOOL_NAME = "office_read_document";
const OFFICE_WRITE_TOOL_NAME = "office_write_document";

const officePathSchema = relativeProjectPathSchema
  .refine((value) => value.length > 0, "A workspace-relative Office file path is required.")
  .refine((value) => /\.(?:docx|xlsx|pptx)$/iu.test(value), "Only .docx, .xlsx, and .pptx files are supported.");

const officeReadArgumentsSchema = z.object({
  endSlide: z.number().int().positive().optional()
    .describe("Optional 1-based inclusive end slide number for .pptx."),
  maxRows: z.number().int().min(1).max(500).default(200)
    .describe("Maximum rows per worksheet when reading .xlsx files."),
  path: officePathSchema.describe("Workspace-relative path to a .docx, .xlsx, or .pptx file."),
  sheetName: z.string().trim().min(1).max(120).optional()
    .describe("Optional exact worksheet name to read from .xlsx."),
  startSlide: z.number().int().positive().optional()
    .describe("Optional 1-based start slide number for .pptx."),
}).strict();

const docxBlockSchema = z.discriminatedUnion("type", [
  z.object({ level: z.union([z.literal(1), z.literal(2), z.literal(3)]).default(1), text: z.string().min(1).max(2000), type: z.literal("heading") }).strict(),
  z.object({ text: z.string().max(20_000), type: z.literal("paragraph") }).strict(),
  z.object({ items: z.array(z.string().max(4_000)).min(1).max(200), type: z.literal("bullets") }).strict(),
  z.object({ items: z.array(z.string().max(4_000)).min(1).max(200), type: z.literal("numbered") }).strict(),
  z.object({
    headers: z.array(z.string().max(500)).max(30).optional(),
    rows: z.array(z.array(z.string().max(2_000)).max(30)).max(500),
    type: z.literal("table"),
  }).strict(),
]);

const xlsxCellValueSchema = z.union([z.string().max(4_000), z.number(), z.boolean(), z.null()]);

const pptxSlideSchema = z.object({
  bullets: z.array(z.string().max(1_000)).max(30).optional(),
  notes: z.string().max(4_000).optional(),
  table: z.array(z.array(z.string().max(500)).max(15)).max(25).optional(),
  title: z.string().min(1).max(400),
}).strict();

const officeWriteArgumentsSchema = z.object({
  docx: z.object({
    blocks: z.array(docxBlockSchema).min(1).max(300),
  }).strict().optional()
    .describe("Structured content blocks for .docx files."),
  mode: z.enum(["overwrite", "merge"]).optional()
    .describe("overwrite replaces the file; merge preserves unaffected sheets or appends content when updating existing files."),
  path: officePathSchema.describe("Workspace-relative output path ending in .docx, .xlsx, or .pptx."),
  pptx: z.object({
    slides: z.array(pptxSlideSchema).min(1).max(100),
  }).strict().optional()
    .describe("Slides for .pptx decks."),
  xlsx: z.object({
    sheets: z.array(z.object({
      name: z.string().trim().min(1).max(31),
      rows: z.array(z.array(xlsxCellValueSchema).max(60)).max(2_000),
    }).strict()).min(1).max(30),
  }).strict().optional()
    .describe("Worksheets and cell matrices for .xlsx workbooks (strings starting with '=' become Excel formulas)."),
}).strict();

const OFFICE_DEFINITIONS: readonly ModelToolDefinition[] = [
  {
    description: "Read structured text, headings, tables, worksheets, formulas, or slides from workspace .docx, .xlsx, and .pptx files without launching desktop UI.",
    name: OFFICE_READ_TOOL_NAME,
    parameters: modelToolParameters(officeReadArgumentsSchema),
  },
  {
    description: "Create or update workspace Word (.docx), Excel (.xlsx), or PowerPoint (.pptx) files cleanly in OOXML format. Load the office-documents Skill for formatting guidance. Use mode='merge' to update specific .xlsx sheets or append sections while keeping untouched parts.",
    name: OFFICE_WRITE_TOOL_NAME,
    parameters: modelToolParameters(officeWriteArgumentsSchema),
  },
];

/** Built-in Office tool plugin exposing Word/Excel/PowerPoint structured read & write to AgentRuntime. */
export function createOfficeToolPlugin(
  officeService: OfficeDocumentService,
): AgentToolPlugin<RuntimeToolContext> {
  return {
    id: BUILTIN_TOOL_PLUGIN_IDS.office,
    allowedRoles: ["conversation", "team_member", "subagent"],
    permissionCategory: (toolName) => (
      toolName === OFFICE_READ_TOOL_NAME ? "workspace-read" : "patch-write"
    ),
    matchesToolName: (toolName) => (
      toolName === OFFICE_READ_TOOL_NAME || toolName === OFFICE_WRITE_TOOL_NAME
    ),
    isAvailable: ({ projectId }) => projectId !== undefined,
    getDefinitions: () => OFFICE_DEFINITIONS,
    getExecutionPolicy: ({ toolName }) => (
      toolName === OFFICE_READ_TOOL_NAME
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
          const args = officeReadArgumentsSchema.parse(parseToolArguments(rawArguments));
          const result = await officeService.readDocument({
            ...(args.endSlide === undefined ? {} : { endSlide: args.endSlide }),
            maxRows: args.maxRows,
            path: args.path,
            projectId,
            ...(args.sheetName === undefined ? {} : { sheetName: args.sheetName }),
            ...(args.startSlide === undefined ? {} : { startSlide: args.startSlide }),
          });
          return {
            content: JSON.stringify({ ok: true, value: result }),
            isError: false,
            kind: "completed",
          };
        }

        const args = officeWriteArgumentsSchema.parse(parseToolArguments(rawArguments));
        const performWrite = async () => {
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
        };

        if (context.permissionMode === "full_access") {
          return await performWrite();
        }
        return {
          action: {
            execute: performWrite,
            pattern: args.path,
            permissionTool: "write_file",
            rejectionMessage: `用户拒绝写入 Office 文档 ${args.path}。`,
          },
          content: JSON.stringify({ ok: true, value: { path: args.path, status: "awaiting_approval" } }),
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
