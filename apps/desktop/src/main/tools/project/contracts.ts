import path from "node:path";
import {
  relativeProjectPathSchema,
  type AgentPermissionTool,
} from "@agent/protocol";
import { z } from "zod";
import { MAX_COMMAND_TIMEOUT_MS, MAX_SERVICE_NAME_LENGTH } from "@agent/core";
import type { PreparedCommand } from "../command-session-runner.js";
import type { ToolExecutionResult } from "../tool-execution-result.js";

export const MAX_READ_FILE_BYTES = 250_000;
// A full replacement can contain both the old and new text in the persisted diff.
export const MAX_EDIT_FILE_BYTES = 200_000;
export const MAX_EDITABLE_FILE_BYTES = 2 * 1024 * 1024;
export const MAX_READ_LINES = 400;
export const MAX_FIND_RESULTS = 500;
export const MAX_COMMAND_LENGTH = 4_000;
export { MAX_COMMAND_TIMEOUT_MS, MAX_SERVICE_NAME_LENGTH };
export const MAX_COMMAND_WAIT_MS = 10 * 60_000;
export const MAX_COMMAND_YIELD_MS = 30_000;

export const PARALLEL_READ_TOOL_NAMES = new Set([
  "list_project_operations",
  "list_background_commands",
  "read_command_output",
  "read_file",
  "view_image",
  "search_text",
  "find_files",
]);

export const COMMAND_TOOL_NAMES = new Set([
  "list_background_commands",
  "read_command_output",
  "run_command",
  "wait_for_commands",
  "stop_command",
]);

export const PREPARE_BEFORE_BATCH_TOOL_NAMES = new Set([
  "write_file",
  "delete_file",
  "replace_in_file",
  "apply_patch",
]);

export const viewImageArgumentsSchema = z.object({
  path: relativeProjectPathSchema.refine((value) => /\.(png|jpe?g|webp|gif)$/iu.test(value),
    "Use a workspace-relative PNG, JPEG, WebP or GIF image path.")
    .refine((value) => !/[?#]/u.test(value), "Image paths containing URL query or fragment delimiters are unsupported.")
    .describe("Image file path relative to the current workspace, not a URL or absolute path."),
}).strict();

export const readFileArgumentsSchema = z
  .object({
    path: relativeProjectPathSchema.refine((value) => value.length > 0, {
      message: "A file path is required."
    }).describe("Project-relative POSIX file path."),
    startLine: z.number().int().positive().default(1)
      .describe("One-based first line to return. Defaults to 1; use nextStartLine from a previous result to continue."),
    lineCount: z.number().int().min(1).max(MAX_READ_LINES).nullish().transform((value) => value ?? undefined)
      .describe(`Preferred limit: NUMBER OF LINES (1-${MAX_READ_LINES}), not an end line. Example: startLine=650, lineCount=220 reads lines 650-869. Omit or set null when using endLine. If both are supplied they must describe the same range; if neither is supplied read up to ${MAX_READ_LINES} lines.`),
    endLine: z.number().int().positive().nullish().transform((value) => value ?? undefined)
      .describe(`Alternative limit: one-based inclusive END LINE NUMBER. Example: startLine=650, endLine=869. Must be >= startLine and select at most ${MAX_READ_LINES} lines. Omit or set null when using lineCount. If both are supplied, endLine must equal startLine+lineCount-1.`),
  })
  .strict()
  .superRefine((value, context) => {
    if (value.lineCount !== undefined && value.endLine !== undefined
      && value.endLine !== value.startLine + value.lineCount - 1) {
      context.addIssue({
        code: "custom",
        message: "Choose either lineCount or endLine, not both. Remove endLine to read a number of lines, or remove lineCount to read through an inclusive end line.",
        path: ["endLine"],
      });
      return;
    }
    if (value.endLine === undefined || value.endLine >= value.startLine) {
      if (
        value.endLine !== undefined
        && value.endLine - value.startLine + 1 > MAX_READ_LINES
      ) {
        context.addIssue({
          code: "custom",
          message: `The selected line range cannot exceed ${MAX_READ_LINES} lines. Lower endLine or raise startLine.`,
          path: ["endLine"],
        });
      }
      return;
    }
    context.addIssue({
      code: "custom",
      message: `endLine is an absolute line number, not a count; it must be >= startLine (${value.startLine}). If ${value.endLine} means how many lines to read, replace endLine with lineCount (1-${MAX_READ_LINES}) and keep startLine.`,
      path: ["endLine"],
    });
  });

export const externalReadFileArgumentsSchema = z
  .object({
    path: z.string().trim().min(1).max(4_096)
      .refine((value) => path.isAbsolute(value), {
        message: "An absolute file path is required.",
      })
      .describe("Absolute UTF-8 text file path outside the authorized project."),
  })
  .strict();

export const searchTextArgumentsSchema = z
  .object({
    caseMode: z.enum(["smart", "sensitive", "insensitive"]).default("smart")
      .describe("Case handling: smart follows query casing; sensitive or insensitive forces the mode."),
    excludeGlobs: z.array(z.string().trim().min(1).max(200)).max(20).default([])
      .describe("Optional ripgrep exclude globs, matched against project-relative paths even when path selects a subdirectory."),
    includeGlobs: z.array(z.string().trim().min(1).max(200)).max(20).default([])
      .describe("Optional ripgrep include globs, matched against project-relative paths even when path selects a subdirectory."),
    maxResults: z.number().int().min(1).max(100).default(50)
      .describe("Maximum number of matching lines to return."),
    mode: z.enum(["literal", "regex"]).default("literal")
      .describe("literal searches exact text; regex interprets query as a regular expression."),
    path: relativeProjectPathSchema.default("")
      .describe("Project-relative POSIX file or directory path, e.g. src/main.ts or src. Empty searches the project root. A file path searches only that file."),
    query: z.string().min(1).max(200).describe("Literal text or regular expression to search for.")
  })
  .strict();

export const findFilesArgumentsSchema = z
  .object({
    maxResults: z.number().int().min(1).max(MAX_FIND_RESULTS).default(200)
      .describe("Maximum number of file paths to return."),
    path: relativeProjectPathSchema.default("")
      .describe("Optional project-relative POSIX directory path; empty means the project root."),
    pattern: z.string().min(1).max(200)
      .describe("Ripgrep glob relative to path, not the project root when path is set. Example: path=src-tauri, pattern=icons/icon.ico. With an empty path, use **/package.json or src/**/*.ts. Brace alternatives must be closed, e.g. {README.md,package.json}.")
  })
  .strict();

export const writeFileArgumentsSchema = z
  .object({
    content: z.string().max(MAX_EDIT_FILE_BYTES).describe("Complete UTF-8 contents for the file."),
    overwrite: z.boolean().default(false)
      .describe("Allow replacing an existing file; false rejects existing targets."),
    path: relativeProjectPathSchema.refine((value) => value.length > 0, {
      message: "A file path is required."
    }).describe("Project-relative POSIX file path.")
  })
  .strict();

export const deleteFileArgumentsSchema = z
  .object({
    path: relativeProjectPathSchema.refine((value) => value.length > 0, {
      message: "A file path is required."
    }).describe("Project-relative POSIX file path.")
  })
  .strict();

const editLine = z.number().int().positive().max(MAX_EDITABLE_FILE_BYTES + 1).optional();

export const replaceInFileArgumentsSchema = z
  .object({
    line: editLine.describe("Optional 1-based original line for an exact single-line oldText. No fallback outside it."),
    expectedReplacements: z.number().int().min(1).max(100).default(1)
      .describe("Exact number of oldText occurrences required before preparing the change."),
    newText: z.string().max(MAX_EDIT_FILE_BYTES).optional().describe("Replacement UTF-8 text for single replacement."),
    oldText: z.string().min(1).max(MAX_EDIT_FILE_BYTES).optional()
      .describe("Exact UTF-8 text expected in the current file for single replacement."),
    edits: z.array(z.object({
      line: editLine,
      expectedReplacements: z.number().int().min(1).max(100).default(1),
      newText: z.string().max(MAX_EDIT_FILE_BYTES),
      oldText: z.string().min(1).max(MAX_EDIT_FILE_BYTES),
    }).strict()).min(1).max(20).optional()
      .describe("Ordered edits in one file. If any edit sets line, match all on original content without overlaps."),
    path: relativeProjectPathSchema.refine((value) => value.length > 0, {
      message: "A file path is required."
    }).describe("Project-relative POSIX file path.")
  })
  .strict()
  .superRefine((value, context) => {
    const hasSingle = value.oldText !== undefined || value.newText !== undefined;
    const hasEdits = value.edits !== undefined;
    if (hasSingle === hasEdits) {
      context.addIssue({
        code: "custom",
        message: "Provide either oldText+newText for one replacement, or edits[] for multiple replacements in this file.",
        path: ["edits"],
      });
      return;
    }
    if (hasSingle && (value.oldText === undefined || value.newText === undefined)) {
      context.addIssue({
        code: "custom",
        message: "Single replacement requires both oldText and newText.",
        path: [value.oldText === undefined ? "oldText" : "newText"],
      });
      return;
    }
    if (hasEdits && value.line !== undefined) {
      context.addIssue({ code: "custom", path: ["line"], message: "Set line on the individual edits, not the batch." });
    }
    for (const [index, edit] of (value.edits ?? [value]).entries()) {
      if (edit.line !== undefined && /[\r\n]/u.test(edit.oldText ?? "")) {
        context.addIssue({ code: "custom", path: hasEdits ? ["edits", index, "line"] : ["line"],
          message: "Omit line for multi-line oldText." });
      }
    }
    const totalBytes = hasEdits
      ? value.edits!.reduce((sum, edit) => sum + edit.oldText.length + edit.newText.length, 0)
      : value.oldText!.length + value.newText!.length;
    if (totalBytes > MAX_EDIT_FILE_BYTES * 2) {
      context.addIssue({
        code: "custom",
        message: "Combined edit payload exceeds maximum size.",
        path: ["edits"],
      });
    }
  });

export const applyPatchArgumentsSchema = z
  .object({
    patch: z.string().min(1).max(MAX_EDIT_FILE_BYTES)
      .describe("Single existing-file patch: standard ---/+++ unified diff, or Begin Patch / Update File / @@ / End Patch with exact source context."),
  })
  .strict();

export const runCommandArgumentsSchema = z
  .object({
    command: z.string().trim().min(1).max(MAX_COMMAND_LENGTH)
      .describe("One non-interactive command for the configured project shell."),
    description: z.string().trim().max(200).optional()
      .describe("Recommended short user-facing purpose in the response language: action + actual target + important conditions. Examples: ping -n 4 www.baidu.com => 'Ping Baidu to check network connectivity and latency'; mvn -pl order-service -am package -DskipTests => 'Package order-service with Maven (skip tests)'; java -jar target/order-service.jar with mode=service => 'Start order-service in the background'. Use targets from this task; describe intent, not unverified success. Optional; omission or an empty value uses the command as the display title."),
    mode: z.enum(["batch", "service"]).default("batch")
      .describe("batch is a finite command such as a build or test; service is intentionally persistent. Both may return while running after yieldTimeMs."),
    parallel: z.boolean().default(true)
      .describe("Run alongside other independent commands from the same model turn by default; set false when this command depends on another command or shared mutable state."),
    timeoutMs: z.number().int().min(1_000).max(MAX_COMMAND_TIMEOUT_MS).nullable().optional()
      .describe("Execution safety limit in milliseconds, not the requested task duration. Omit for batch's 30-minute default or service's unlimited lifetime; null explicitly disables the limit for long builds. A finite command must still exit by itself."),
    serviceName: z.string().trim().min(1).max(MAX_SERVICE_NAME_LENGTH).optional()
      .describe("Human-readable name for a service command, such as Vite development server."),
    yieldTimeMs: z.number().int().min(0).max(MAX_COMMAND_YIELD_MS).default(10_000)
      .describe("Observation window for either mode (0-30000 ms). Return final output if the process exits sooner; otherwise return running with commandId. This never limits the process lifetime."),
  })
  .strict();

export const listBackgroundCommandsArgumentsSchema = z.object({}).strict();

export const readCommandOutputArgumentsSchema = z.object({
  commandId: z.string().uuid().describe("Command UUID returned by run_command or list_background_commands in this conversation."),
  stdoutOffset: z.number().int().min(0).default(0).describe("Character offset from nextStdoutOffset in the previous read; omit to read from the beginning of retained stdout."),
  stderrOffset: z.number().int().min(0).default(0).describe("Character offset from nextStderrOffset in the previous read; omit to read from the beginning of retained stderr."),
  maxChars: z.number().int().min(1).max(32_000).default(12_000).describe("Maximum characters returned per output stream. Retained logs are bounded; truncated reports the retention limit."),
  yieldTimeMs: z.number().int().min(0).max(MAX_COMMAND_YIELD_MS).default(10_000).describe("If still running, observe for up to this many milliseconds or until exit. Use 0 for an immediate snapshot. Does not stop the command."),
}).strict();

export const waitForCommandsArgumentsSchema = z.object({
  commandIds: z.array(z.string().uuid()).min(1).max(20)
    .describe("Command UUIDs returned by run_command."),
  timeoutMs: z.number().int().min(1_000).max(MAX_COMMAND_WAIT_MS).default(30_000)
    .describe("Maximum duration of this wait; it does not stop the commands."),
  waitFor: z.enum(["any", "all"]).default("all")
    .describe("any returns after one command finishes; all waits for every selected command."),
}).strict();

export const stopCommandArgumentsSchema = z.object({
  commandId: z.string().uuid().describe("Command UUID returned by run_command."),
}).strict();

export const listProjectOperationsArgumentsSchema = z.object({}).strict();
export const waitForProjectOperationArgumentsSchema = z.object({
  operationId: z.string().uuid().describe("Operation UUID returned by a project conflict result."),
  timeoutMs: z.number().int().min(1_000).max(MAX_COMMAND_TIMEOUT_MS).default(30_000)
    .describe("Maximum duration of this wait; it does not cancel the conflicting operation."),
}).strict();

export type PreparedFileChange = {
  content: string | null;
  diff: string;
  expectedContent: string | null;
  operation: "apply_patch" | "delete_file" | "replace_in_file" | "write_file";
  path: string;
};

export type PreparedExternalFileRead = {
  canonicalPath: string;
  path: string;
  sizeBytes: number;
};

export type PreparedApprovedAction = {
  execute(): Promise<ToolExecutionResult>;
  pattern: string;
  permissionTool: AgentPermissionTool;
  rejectionMessage: string;
  rejectionValue?: Record<string, unknown>;
};

export type ProjectOperationOwner = {
  conversationId: string;
  conversationTitle: string;
  runId: string;
};

export type ProjectOperationScope =
  | { kind: "command"; command: string; parallel: boolean }
  | { kind: "file"; path: string };

export type ProjectOperationRecord = ProjectOperationOwner & {
  completedAt: string | null;
  completion: Promise<void>;
  operationId: string;
  projectId: string | undefined;
  scope: ProjectOperationScope;
  startedAt: string;
  status: "active" | "completed" | "failed";
  workspaceKey: string;
};

export class ProjectOperationConflictError extends Error {
  public readonly code = "PROJECT_OPERATION_CONFLICT";

  public constructor(public readonly conflict: ProjectOperationRecord) {
    super(`Project operation conflicts with conversation ${conflict.conversationTitle}.`);
    this.name = "ProjectOperationConflictError";
  }
}

export class PreparedFileChangeStaleError extends Error {
  public readonly code = "FILE_CHANGED";

  public constructor(public readonly filePath: string, message = "The file changed after the diff was generated.") {
    super(message);
    this.name = "PreparedFileChangeStaleError";
  }
}

export type ToolExecution =
  | ToolExecutionResult
  | {
      action: PreparedApprovedAction;
      content: string;
      isError: false;
      kind: "approved_action";
    }
  | {
      change: PreparedFileChange;
      content: string;
      isError: false;
      kind: "change";
    }
  | {
      command: PreparedCommand;
      content: string;
      isError: false;
      kind: "command";
    }
  | {
      content: string;
      externalRead: PreparedExternalFileRead;
      isError: false;
      kind: "external_read";
    };

export function unknownOperationOwner(): ProjectOperationOwner {
  return {
    conversationId: "unknown",
    conversationTitle: "未知对话",
    runId: "unknown",
  };
}

/**
 * Sentinel owner for saves issued directly from the desktop UI editor, outside any
 * Agent conversation. Distinct from `unknownOperationOwner()` so operation listings
 * can tell "a human is editing this file" apart from "an untracked caller".
 */
export const USER_EDITOR_OPERATION_OWNER: ProjectOperationOwner = {
  conversationId: "user-editor",
  conversationTitle: "用户编辑器",
  runId: "user-editor",
};
