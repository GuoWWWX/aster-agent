import { randomUUID } from "node:crypto";
import { lstat, mkdir, readFile, rename, stat, unlink, writeFile } from "node:fs/promises";
import path from "node:path";
import type {
  OfficeDocumentPreview,
  ReadProjectOfficePreviewInput,
} from "@agent/protocol";
import { readProjectOfficePreviewInputSchema } from "@agent/protocol";
import type { ProjectRegistry } from "@agent/core";
import type { OffscreenRenderPort } from "../../rendering/offscreen-html-renderer.js";
import {
  renderOfficePreviewPages,
  type OfficePagePreviewOptions,
} from "./office-page-preview-renderer.js";
import type {
  DocxBlockInput,
  DocxPageSetupInput,
  OfficeEditInput,
  PptxSlideInput,
  PptxThemeInput,
  XlsxSheetInput,
} from "./office-types.js";
import {
  imageMimeTypeForExt,
  MAX_OFFICE_FILE_BYTES,
  type OfficeImageResolver,
} from "./office-xml.js";
import {
  appendDocxBlocksToBuffer,
  buildDocxBuffer,
  editDocxBuffer,
  readDocxPreview,
  readDocxStructured,
} from "./ooxml-docx.js";
import {
  buildXlsxBuffer,
  editXlsxBuffer,
  mergeXlsxSheetsBuffer,
  readXlsxWorkbook,
} from "./ooxml-xlsx.js";
import {
  appendPptxSlidesToBuffer,
  buildPptxBuffer,
  editPptxBuffer,
  readPptxSlides,
} from "./ooxml-pptx.js";
import { readCsv, readPdf } from "./read-extra-documents.js";
import { runBundledOfficeScript, type OfficeScriptRunResult } from "./office-script-runner.js";

export type OfficeDocumentFormat = "docx" | "xlsx" | "pptx";

export type OfficeWriteInput = {
  docx?: { blocks: readonly DocxBlockInput[]; pageSetup?: DocxPageSetupInput | undefined };
  mode?: "overwrite" | "merge";
  path: string;
  pptx?: { slides: readonly PptxSlideInput[]; theme?: PptxThemeInput | undefined };
  projectId: string;
  xlsx?: { sheets: readonly XlsxSheetInput[] };
};

export function detectOfficeFormat(filePath: string): OfficeDocumentFormat {
  const lower = filePath.trim().toLowerCase();
  if (lower.endsWith(".docx")) return "docx";
  if (lower.endsWith(".xlsx")) return "xlsx";
  if (lower.endsWith(".pptx")) return "pptx";
  throw new Error("仅支持 .docx、.xlsx 和 .pptx Office 文档。");
}

async function readBoundedOfficeBuffer(filePath: string): Promise<{ buffer: Buffer; byteLength: number }> {
  const fileInfo = await stat(filePath);
  if (!fileInfo.isFile()) {
    throw new Error("目标路径不是普通文件。");
  }
  if (fileInfo.size > MAX_OFFICE_FILE_BYTES) {
    throw new Error(`Office 文件超过 ${MAX_OFFICE_FILE_BYTES / (1024 * 1024)} MB 大小上限。`);
  }
  const buffer = await readFile(filePath);
  return { buffer, byteLength: fileInfo.size };
}

async function atomicWriteFile(targetPath: string, buffer: Buffer): Promise<void> {
  await mkdir(path.dirname(targetPath), { recursive: true });
  const tempPath = path.join(path.dirname(targetPath), `.office-${randomUUID()}.tmp`);
  try {
    await writeFile(tempPath, buffer);
    await rename(tempPath, targetPath);
  } catch (error) {
    await unlink(tempPath).catch(() => undefined);
    throw error;
  }
}

/** Reads, previews, structurally creates, and surgically edits Word/Excel/PowerPoint files. */
export class OfficeDocumentService {
  public constructor(
    private readonly projects: ProjectRegistry,
    private readonly offscreenRenderer?: Pick<OffscreenRenderPort, "renderHtmlToImages">,
  ) {}

  private createImageResolver(projectId: string): OfficeImageResolver {
    return async (relativePath: string) => {
      const resolved = await this.projects.resolveProjectPath(projectId, relativePath);
      const info = await stat(resolved);
      if (!info.isFile()) throw new Error(`图片路径不是普通文件：${relativePath}`);
      if (info.size > MAX_OFFICE_FILE_BYTES) {
        throw new Error(`图片文件过大（超过 ${MAX_OFFICE_FILE_BYTES / (1024 * 1024)} MB）：${relativePath}`);
      }
      const ext = path.extname(resolved).replace(/^\./u, "").toLowerCase();
      const mimeType = imageMimeTypeForExt(ext);
      if (mimeType === null) throw new Error(`不支持的图片格式：${relativePath}`);
      return { buffer: await readFile(resolved), ext, mimeType };
    };
  }

  public async readPreview(input: ReadProjectOfficePreviewInput): Promise<OfficeDocumentPreview> {
    const validated = readProjectOfficePreviewInputSchema.parse(input);
    const filePath = await this.projects.resolveProjectPath(validated.projectId, validated.path);
    const format = detectOfficeFormat(validated.path);
    const { buffer, byteLength } = await readBoundedOfficeBuffer(filePath);
    const name = path.basename(filePath);

    if (format === "docx") {
      return readDocxPreview(filePath, { byteLength, name, path: validated.path, projectId: validated.projectId });
    }
    if (format === "xlsx") {
      return {
        byteLength,
        kind: "xlsx",
        name,
        path: validated.path,
        projectId: validated.projectId,
        sheets: await readXlsxWorkbook(buffer),
      };
    }
    return {
      byteLength,
      kind: "pptx",
      name,
      path: validated.path,
      projectId: validated.projectId,
      slides: await readPptxSlides(buffer),
    };
  }

  public async readDocument(input: {
    endSlide?: number;
    maxRows?: number;
    path: string;
    projectId: string;
    sheetName?: string;
    startPage?: number;
    startSlide?: number;
  }) {
    if (/\.pdf$/iu.test(input.path)) return readPdf(this.projects, input);
    if (/\.csv$/iu.test(input.path)) return readCsv(this.projects, input);
    const filePath = await this.projects.resolveProjectPath(input.projectId, input.path);
    const format = detectOfficeFormat(input.path);
    const { buffer, byteLength } = await readBoundedOfficeBuffer(filePath);

    if (format === "docx") {
      const doc = await readDocxStructured(buffer);
      return {
        byteLength,
        format,
        headings: doc.headings,
        paragraphCount: doc.paragraphs.length,
        path: input.path,
        plainText: doc.plainText.slice(0, 24_000),
        tables: doc.tables.slice(0, 20),
      };
    }
    if (format === "xlsx") {
      const sheets = await readXlsxWorkbook(buffer, {
        maxRows: input.maxRows ?? 200,
        ...(input.sheetName === undefined ? {} : { sheetName: input.sheetName }),
      });
      return { byteLength, format, path: input.path, sheets };
    }
    const slides = await readPptxSlides(buffer, {
      ...(input.endSlide === undefined ? {} : { endSlide: input.endSlide }),
      ...(input.startSlide === undefined ? {} : { startSlide: input.startSlide }),
    });
    return { byteLength, format, path: input.path, slides };
  }

  public async writeDocument(input: OfficeWriteInput): Promise<{
    byteLength: number;
    format: OfficeDocumentFormat;
    operation: "create" | "modify";
    path: string;
    summary: string;
  }> {
    const format = detectOfficeFormat(input.path);
    const targetPath = await this.projects.resolveWritableProjectPath(input.projectId, input.path);
    const existed = await lstat(targetPath).then(() => true, () => false);
    const mode = input.mode ?? (existed ? "merge" : "overwrite");
    const resolveImage = this.createImageResolver(input.projectId);

    let buffer: Buffer;
    let summary: string;

    if (format === "docx") {
      if (input.docx === undefined) throw new Error("写入 .docx 文件时必须提供 docx.blocks。");
      if (existed && mode === "merge") {
        const existingBuffer = (await readBoundedOfficeBuffer(targetPath)).buffer;
        buffer = await appendDocxBlocksToBuffer(existingBuffer, input.docx.blocks, resolveImage);
        summary = `DOCX 文档（已非破坏性追加 ${input.docx.blocks.length} 个内容块）`;
      } else {
        buffer = await buildDocxBuffer(input.docx.blocks, input.docx.pageSetup, resolveImage);
        summary = `DOCX 文档（共 ${input.docx.blocks.length} 个内容块）`;
      }
    } else if (format === "xlsx") {
      if (input.xlsx === undefined) throw new Error("写入 .xlsx 文件时必须提供 xlsx.sheets。");
      if (existed && mode === "merge") {
        const existingBuffer = (await readBoundedOfficeBuffer(targetPath)).buffer;
        buffer = await mergeXlsxSheetsBuffer(existingBuffer, input.xlsx.sheets);
        summary = `XLSX 工作簿（已合并更新 ${input.xlsx.sheets.map((s) => s.name).join("、")}）`;
      } else {
        buffer = await buildXlsxBuffer(input.xlsx.sheets);
        summary = `XLSX 工作簿（${input.xlsx.sheets.map((s) => s.name).join("、")}，共 ${input.xlsx.sheets.length} 个工作表）`;
      }
    } else {
      if (input.pptx === undefined) throw new Error("写入 .pptx 文件时必须提供 pptx.slides。");
      if (existed && mode === "merge") {
        const existingBuffer = (await readBoundedOfficeBuffer(targetPath)).buffer;
        buffer = await appendPptxSlidesToBuffer(existingBuffer, input.pptx.slides, input.pptx.theme, resolveImage);
        summary = `PPTX 演示文稿（已追加 ${input.pptx.slides.length} 页幻灯片）`;
      } else {
        buffer = await buildPptxBuffer(input.pptx.slides, input.pptx.theme, resolveImage);
        summary = `PPTX 演示文稿（共 ${input.pptx.slides.length} 页幻灯片）`;
      }
    }

    await atomicWriteFile(targetPath, buffer);
    return {
      byteLength: buffer.byteLength,
      format,
      operation: existed ? "modify" : "create",
      path: input.path,
      summary,
    };
  }

  public async editDocument(input: OfficeEditInput): Promise<{
    appliedOperations: number;
    byteLength: number;
    format: OfficeDocumentFormat;
    operation: "modify";
    path: string;
    summary: string;
  }> {
    const format = detectOfficeFormat(input.path);
    const targetPath = await this.projects.resolveWritableProjectPath(input.projectId, input.path);
    const existing = (await readBoundedOfficeBuffer(targetPath)).buffer;
    const resolveImage = this.createImageResolver(input.projectId);

    let result: { appliedOperations: number; buffer: Buffer };
    if (format === "docx") {
      if (input.docx === undefined) throw new Error("编辑 .docx 文件时必须提供 docx.operations。");
      result = await editDocxBuffer(existing, input.docx.operations, resolveImage);
    } else if (format === "xlsx") {
      if (input.xlsx === undefined) throw new Error("编辑 .xlsx 文件时必须提供 xlsx.operations。");
      result = await editXlsxBuffer(existing, input.xlsx.operations);
    } else {
      if (input.pptx === undefined) throw new Error("编辑 .pptx 文件时必须提供 pptx.operations。");
      result = await editPptxBuffer(existing, input.pptx.operations, resolveImage);
    }

    await atomicWriteFile(targetPath, result.buffer);
    return {
      appliedOperations: result.appliedOperations,
      byteLength: result.buffer.byteLength,
      format,
      operation: "modify",
      path: input.path,
      summary: `已对 ${format.toUpperCase()} 文档执行 ${result.appliedOperations} 项局部编辑操作`,
    };
  }

  public async previewPages(
    input: OfficePagePreviewOptions & { path: string; projectId: string },
    signal?: AbortSignal,
  ) {
    if (this.offscreenRenderer === undefined) {
      throw new Error("当前运行环境未初始化 Office 离屏渲染服务。");
    }
    const format = detectOfficeFormat(input.path);
    const preview = await this.readPreview({ path: input.path, projectId: input.projectId });
    const rendered = await renderOfficePreviewPages(
      preview,
      {
        ...(input.pages === undefined ? {} : { pages: input.pages }),
        ...(input.startPage === undefined ? {} : { startPage: input.startPage }),
        ...(input.endPage === undefined ? {} : { endPage: input.endPage }),
        ...(input.sheetName === undefined ? {} : { sheetName: input.sheetName }),
      },
      this.offscreenRenderer,
      signal,
    );
    return {
      path: input.path,
      format,
      coordinateSpace: "page_preview_pixels" as const,
      ...rendered,
    };
  }

  public runScript(input: {
    code: string;
    outputs: readonly string[];
    projectId: string;
    signal?: AbortSignal;
    timeoutMs?: number;
  }): Promise<OfficeScriptRunResult> {
    return runBundledOfficeScript({
      ...input,
      projects: this.projects,
    });
  }
}
