import { APPLICATION_DISPLAY_NAME } from "@agent/protocol";
import type { ModelToolDefinition } from "@agent/core";
import { modelToolParameters, parseToolArguments } from "@agent/core";
import type { ToolExecutionPolicy } from "../tool-execution-policy.js";
import {
  applyPatchArgumentsSchema,
  COMMAND_TOOL_NAMES,
  deleteFileArgumentsSchema,
  externalReadFileArgumentsSchema,
  findFilesArgumentsSchema,
  listBackgroundCommandsArgumentsSchema,
  listProjectOperationsArgumentsSchema,
  MAX_READ_LINES,
  PARALLEL_READ_TOOL_NAMES,
  PREPARE_BEFORE_BATCH_TOOL_NAMES,
  readCommandOutputArgumentsSchema,
  readFileArgumentsSchema,
  replaceInFileArgumentsSchema,
  runCommandArgumentsSchema,
  searchTextArgumentsSchema,
  stopCommandArgumentsSchema,
  waitForProjectOperationArgumentsSchema,
  writeFileArgumentsSchema,
} from "./contracts.js";

export function isCommandToolName(toolName: string): boolean {
  return COMMAND_TOOL_NAMES.has(toolName);
}

export function getProjectToolDefinitions(commandEnvironment: string): ModelToolDefinition[] {
  return [
    {
      description:
        "List project mutations currently owned by other Agent conversations. Use this only to understand a PROJECT_OPERATION_CONFLICT; the conflicting request is already discarded and must not be replayed.",
      name: "list_project_operations",
      parameters: modelToolParameters(listProjectOperationsArgumentsSchema),
    },
    {
      description:
        "Wait for one project operation to finish. Use its operationId from a conflict result when useful, then re-read affected files or otherwise reassess project state before preparing a new request; waiting never revives the discarded request.",
      name: "wait_for_project_operation",
      parameters: modelToolParameters(waitForProjectOperationArgumentsSchema),
    },
    {
      description:
        "List still-running finite commands and background services started by run_command in this conversation. Recover commandIds missing from recent context. Returns metadata without logs; use read_command_output for bounded logs and final status.",
      name: "list_background_commands",
      parameters: modelToolParameters(listBackgroundCommandsArgumentsSchema),
    },
    {
      description: "Read bounded incremental stdout/stderr and current or final status of an existing command in this conversation. Reuse its commandId; never rerun the command just to inspect progress. Pass nextStdoutOffset and nextStderrOffset from the previous read to avoid duplicating logs. A running result is not success: before dependent work or reporting completion, confirm completedAt and exitCode. Logs update the original command card; this read does not launch a process. Prefer useful independent work between reads over repeated immediate polling.",
      name: "read_command_output",
      parameters: modelToolParameters(readCommandOutputArgumentsSchema),
    },
    {
      description: "Stop one running background command by the commandId returned from run_command. Returns a compact status receipt without command output; completedAt=null means process exit is not yet confirmed. If the ID is no longer in recent context, call list_background_commands first instead of guessing or reusing an old ID.",
      name: "stop_command",
      parameters: modelToolParameters(stopCommandArgumentsSchema),
    },
    {
      description:
        `Read a UTF-8 text file inside the authorized workspace. Prefer startLine + lineCount (number of lines); alternatively use startLine + endLine (inclusive line number). Choose only one limit; omit both for up to ${MAX_READ_LINES} lines. Large files support partial reads, at most 250000 bytes per range. nextStartLine gives the next page; totalLines is null until EOF. Read a known path directly to verify it: find_files may omit ignored files.`,
      name: "read_file",
      parameters: modelToolParameters(readFileArgumentsSchema),
    },
    {
      description:
        "Prepare a read of one absolute UTF-8 text file outside the current workspace. This always requires explicit user approval; the file contents are not read before approval.",
      name: "read_external_file",
      parameters: modelToolParameters(externalReadFileArgumentsSchema),
    },
    {
      description:
        "Search text in a file or directory inside the current authorized workspace with bundled ripgrep. Supports literal or regex matching, smart/sensitive/insensitive case handling, and include/exclude globs. maxResults bounds returned matches. Returns a successful empty result when nothing matches and bounded structured matches otherwise. Directory searches respect project ignore files; an explicit file path targets that file directly. Prefer this over a shell pipeline for ordinary discovery and expected no-match checks. Use run_command with rg directly when exact CLI output, context lines, counts, or several expressions are required.",
      name: "search_text",
      parameters: modelToolParameters(searchTextArgumentsSchema),
    },
    {
      description:
        "Find files with ripgrep. pattern is relative to the selected directory: path=src-tauri and pattern=icons/icon.ico. Results always use workspace-relative POSIX paths. maxResults bounds returned paths. Empty results mean no matches under the glob and ignore rules, not proof that a known file is missing; use read_file on the known path to verify.",
      name: "find_files",
      parameters: modelToolParameters(findFilesArgumentsSchema),
    },
    {
      description:
        "Use this tool, not apply_patch, to create any new UTF-8 text file. Missing parent directories are created only after the file change is approved. It can replace an existing file only when overwrite=true; read it first when changing existing content. This produces a reviewable diff before writing.",
      name: "write_file",
      parameters: modelToolParameters(writeFileArgumentsSchema),
    },
    {
      description:
        "Propose deleting one existing UTF-8 text file. Read it first so the deletion has a reviewable diff and requires the configured write approval.",
      name: "delete_file",
      parameters: modelToolParameters(deleteFileArgumentsSchema),
    },
    {
      description:
        "Preferred editor for one exact change or ordered edits[] in an existing UTF-8 file. Read first. Use short unique oldText+newText for long lines or SVG. Optional line limits a match to that original line. Use expectedReplacements (default 1), never replaceAll.",
      name: "replace_in_file",
      parameters: modelToolParameters(replaceInFileArgumentsSchema),
    },
    {
      description:
        "Edit exactly one existing UTF-8 file. Accepts standard ---/+++ unified diff or *** Begin Patch / *** Update File: path / @@ hunks / *** End Patch. Prefix unchanged lines with a space, removals with -, additions with +. Update hunks require exact, unique source context on complete lines in source order. For partial lines use replace_in_file with short exact text. No multiple files, Move, Add or Delete directives. Read before editing. Prefer replace_in_file for one exact replacement; use write_file for new files and delete_file for deletion. All changes require normal approval and stale-content checks.",
      name: "apply_patch",
      parameters: modelToolParameters(applyPatchArgumentsSchema),
    },
    {
      description:
        `Prefer direct tools, files, API and commands over browser or screen control. Run one non-interactive ${commandEnvironment} command as the default choice for ordinary commands; does not open a visible terminal tab (use terminal_control for SSH/REPL/interactive prompts; prefer search_text/find_files for simple searches). mode=batch runs finite commands (default 30m limit, waits up to yieldTimeMs=10s; use read_command_output with commandId while running instead of rerunning; nonzero final exit code marks the command failed). mode=service keeps dev servers/watchers alive under serviceName. Runs in the active workspace (or temporary ${APPLICATION_DISPLAY_NAME} dir) with bundled rg.${/powershell|pwsh/iu.test(commandEnvironment) ? " Use concrete paths and one spelling per parameter (-EA is -ErrorAction)." : ""}`,
      name: "run_command",
      parameters: modelToolParameters(runCommandArgumentsSchema),
    },
  ];
}

export function getProjectToolExecutionPolicy(
  toolName: string,
  rawArguments: string,
  allowParallelCommands: boolean,
): ToolExecutionPolicy {
  if (PARALLEL_READ_TOOL_NAMES.has(toolName)) {
    return { group: "read", kind: "parallel" };
  }
  if (PREPARE_BEFORE_BATCH_TOOL_NAMES.has(toolName)) {
    return { kind: "serial", prepareBeforeBatch: true };
  }
  if (toolName === "run_command" && allowParallelCommands) {
    try {
      const input = runCommandArgumentsSchema.parse(parseToolArguments(rawArguments));
      if (input.parallel) return { group: "command", kind: "parallel" };
    } catch {
      // The handler will return the structured argument error during execution.
    }
  }
  if (
    toolName === "list_project_operations"
    || toolName === "read_file"
    || toolName === "search_text"
    || toolName === "find_files"
    || toolName === "run_command"
    || toolName === "wait_for_commands"
    || toolName === "stop_command"
    || toolName === "wait_for_project_operation"
    || toolName === "read_external_file"
    || PREPARE_BEFORE_BATCH_TOOL_NAMES.has(toolName)
  ) {
    return { kind: "serial" };
  }
  throw new Error(`Unknown project tool: ${toolName}`);
}
