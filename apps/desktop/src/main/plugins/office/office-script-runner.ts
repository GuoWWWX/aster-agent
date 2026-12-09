import { execFile } from "node:child_process";
import { randomUUID } from "node:crypto";
import { mkdir, readFile, rm, stat, writeFile } from "node:fs/promises";
import { createRequire } from "node:module";
import os from "node:os";
import path from "node:path";
import { promisify } from "node:util";
import type { ProjectRegistry } from "@agent/core";
import { loadSafeOfficeZip, MAX_OFFICE_FILE_BYTES } from "./office-xml.js";

const execFileAsync = promisify(execFile);
const DEFAULT_SCRIPT_TIMEOUT_MS = 30_000;
const MAX_SCRIPT_OUTPUT_CHARS = 16_000;

const moduleRequire = typeof __filename === "string"
  ? createRequire(__filename)
  : createRequire(import.meta.url);

export type OfficeScriptFormat = "docx" | "xlsx" | "pptx";

export type OfficeScriptOutputInfo = {
  byteLength: number;
  format: OfficeScriptFormat;
  path: string;
};

export type OfficeScriptRunResult = {
  outputs: OfficeScriptOutputInfo[];
  path: string;
  projectId: string;
  stderr: string;
  stdout: string;
  summary: string;
};

function detectOfficeScriptFormat(filePath: string): OfficeScriptFormat {
  const lower = filePath.trim().toLowerCase();
  if (lower.endsWith(".docx")) return "docx";
  if (lower.endsWith(".xlsx")) return "xlsx";
  if (lower.endsWith(".pptx")) return "pptx";
  throw new Error(`输出路径必须以 .docx、.xlsx 或 .pptx 结尾：${filePath}`);
}

function truncateText(value: string, maxChars: number): string {
  if (value.length <= maxChars) return value;
  return `${value.slice(0, maxChars)}\n...（输出过长已截断）`;
}

const RUNNER_WRAPPER_SOURCE = `"use strict";
const path = require("node:path");
const fs = require("node:fs");
const fsp = require("node:fs/promises");
const { createRequire } = require("node:module");
const baseRequire = createRequire(__filename);

const packageEntries = {
  docx: process.env.ASTER_OFFICE_DOCX,
  exceljs: process.env.ASTER_OFFICE_EXCELJS,
  jszip: process.env.ASTER_OFFICE_JSZIP,
  pptxgenjs: process.env.ASTER_OFFICE_PPTXGENJS,
};

const scriptRequire = (id) => {
  if (Object.prototype.hasOwnProperty.call(packageEntries, id) && packageEntries[id]) {
    return baseRequire(packageEntries[id]);
  }
  return baseRequire(id);
};

const workspaceDir = path.resolve(process.env.ASTER_OFFICE_WORKSPACE || process.cwd());
const resolveWorkspacePath = (relativePath) => {
  if (typeof relativePath !== "string" || relativePath.trim().length === 0) {
    throw new Error("文件路径不能为空。");
  }
  if (path.isAbsolute(relativePath)) {
    throw new Error("只能访问当前工作区内的相对路径：" + relativePath);
  }
  const target = path.resolve(workspaceDir, relativePath);
  const rel = path.relative(workspaceDir, target);
  if (rel === ".." || rel.startsWith(".." + path.sep) || path.isAbsolute(rel)) {
    throw new Error("路径越界，拒绝访问工作区外路径：" + relativePath);
  }
  return target;
};

const ExcelJS = scriptRequire("exceljs");
const docx = scriptRequire("docx");
const PptxGenJS = scriptRequire("pptxgenjs");
const JSZip = scriptRequire("jszip");
const userCode = Buffer.from(process.env.ASTER_OFFICE_CODE_B64 || "", "base64").toString("utf8");
const AsyncFunction = Object.getPrototypeOf(async function () {}).constructor;

(async () => {
  const fn = new AsyncFunction(
    "workspaceDir",
    "resolveWorkspacePath",
    "ExcelJS",
    "docx",
    "PptxGenJS",
    "JSZip",
    "fs",
    "fsp",
    "path",
    "require",
    "__dirname",
    "__filename",
    userCode,
  );
  await fn(
    workspaceDir,
    resolveWorkspacePath,
    ExcelJS,
    docx,
    PptxGenJS,
    JSZip,
    fs,
    fsp,
    path,
    scriptRequire,
    workspaceDir,
    path.join(workspaceDir, "office-script.js"),
  );
})().catch((error) => {
  console.error(error && error.stack ? error.stack : String(error));
  process.exitCode = 1;
});
`;

/** Executes custom Office generation/editing JS in an isolated Node subprocess with pre-bundled ExcelJS/docx/PptxGenJS/JSZip. */
export async function runBundledOfficeScript(input: {
  code: string;
  outputs: readonly string[];
  projectId: string;
  projects: ProjectRegistry;
  signal?: AbortSignal;
  timeoutMs?: number;
}): Promise<OfficeScriptRunResult> {
  const projectSummary = await input.projects.ensureWorkspaceRoot(input.projectId);
  const resolvedOutputs: { absolutePath: string; format: OfficeScriptFormat; path: string }[] = [];

  for (const rawPath of input.outputs) {
    const format = detectOfficeScriptFormat(rawPath);
    const absolutePath = await input.projects.resolveWritableProjectPath(input.projectId, rawPath);
    await mkdir(path.dirname(absolutePath), { recursive: true });
    resolvedOutputs.push({ absolutePath, format, path: rawPath });
  }

  const primaryOutput = resolvedOutputs[0];
  if (primaryOutput === undefined) {
    throw new Error("请至少指定一个工作区输出文件路径。");
  }

  const runnerPath = path.join(os.tmpdir(), `aster-office-script-${randomUUID()}.cjs`);
  await writeFile(runnerPath, RUNNER_WRAPPER_SOURCE, "utf8");

  let stdout: string;
  let stderr: string;
  try {
    const execResult = await execFileAsync(process.execPath, [runnerPath], {
      cwd: projectSummary.rootPath,
      env: {
        ...process.env,
        ASTER_OFFICE_CODE_B64: Buffer.from(input.code, "utf8").toString("base64"),
        ASTER_OFFICE_DOCX: moduleRequire.resolve("docx"),
        ASTER_OFFICE_EXCELJS: moduleRequire.resolve("exceljs"),
        ASTER_OFFICE_JSZIP: moduleRequire.resolve("jszip"),
        ASTER_OFFICE_PPTXGENJS: moduleRequire.resolve("pptxgenjs"),
        ASTER_OFFICE_WORKSPACE: projectSummary.rootPath,
        ELECTRON_RUN_AS_NODE: "1",
      },
      maxBuffer: 2 * 1024 * 1024,
      ...(input.signal === undefined ? {} : { signal: input.signal }),
      timeout: input.timeoutMs ?? DEFAULT_SCRIPT_TIMEOUT_MS,
      windowsHide: true,
    });
    stdout = truncateText(execResult.stdout, MAX_SCRIPT_OUTPUT_CHARS);
    stderr = truncateText(execResult.stderr, MAX_SCRIPT_OUTPUT_CHARS);
  } catch (error) {
    const err = error as Error & { killed?: boolean; stderr?: string; stdout?: string };
    if (input.signal?.aborted || err.name === "AbortError") {
      throw error;
    }
    const detail = [
      err.stderr?.trim() || err.message,
      err.stdout?.trim() ? `stdout:\n${err.stdout.trim()}` : "",
    ].filter(Boolean).join("\n");
    throw new Error(
      err.killed
        ? `Office 脚本执行超时（>${input.timeoutMs ?? DEFAULT_SCRIPT_TIMEOUT_MS}ms）。`
        : `Office 脚本执行失败：\n${truncateText(detail, MAX_SCRIPT_OUTPUT_CHARS)}`,
      { cause: error },
    );
  } finally {
    await rm(runnerPath, { force: true }).catch(() => undefined);
  }

  const validatedOutputs: OfficeScriptOutputInfo[] = [];
  for (const output of resolvedOutputs) {
    let info;
    try {
      info = await stat(output.absolutePath);
    } catch {
      throw new Error(`Office 脚本未生成声明的输出文件：${output.path}`);
    }
    if (!info.isFile() || info.size === 0) {
      throw new Error(`Office 脚本生成的输出文件无效或为空：${output.path}`);
    }
    if (info.size > MAX_OFFICE_FILE_BYTES) {
      throw new Error(`Office 文件超过 ${MAX_OFFICE_FILE_BYTES / (1024 * 1024)} MB 大小上限：${output.path}`);
    }
    const buffer = await readFile(output.absolutePath);
    await loadSafeOfficeZip(buffer);
    validatedOutputs.push({
      byteLength: info.size,
      format: output.format,
      path: output.path,
    });
  }

  return {
    outputs: validatedOutputs,
    path: primaryOutput.path,
    projectId: input.projectId,
    stderr,
    stdout,
    summary: validatedOutputs.length === 1
      ? `已通过脚本生成 ${validatedOutputs[0]!.path}（${Math.max(1, Math.round(validatedOutputs[0]!.byteLength / 1024))} KB）`
      : `已通过脚本生成 ${validatedOutputs.map((entry) => entry.path).join("、")}`,
  };
}
