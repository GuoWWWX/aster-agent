import type { BackgroundCommand, BackgroundCommandOutput } from "@agent/protocol";
import { randomUUID } from "node:crypto";
import { mkdir, mkdtemp, readdir, readFile, realpath, rename, stat, unlink, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import {
  formatMultiRootVirtualPath,
  parseMultiRootPath,
  projectFileSchema,
  type ProjectFile,
  type WriteProjectFileInput,
} from "@agent/protocol";
import { applyPatch, createTwoFilesPatch, parsePatch } from "diff";
import {
  ProjectRegistry,
  ToolArgumentsError,
  parseToolArguments,
  parseValidatedToolArguments,
  suggestClosestKey,
  throwIfAborted,
  toolErrorContent,
  type ModelToolDefinition,
} from "@agent/core";
import { z } from "zod";
import type { CommandLauncher } from "./command-launcher.js";
import type { ToolOutputStore } from "../storage/tool-output-store.js";
import { getToolValidationOptions } from "./tool-manual-catalog.js";
import { parseCodexUpdatePatch } from "./codex-update-patch.js";
import { findFilesWithRipgrep, searchTextWithRipgrep } from "./ripgrep-search.js";
import { readTextLines } from "./read-text-lines.js";
import type { ToolExecutionPolicy } from "./tool-execution-policy.js";
import {
  CommandSessionRunner,
  DEFAULT_TERMINAL_CONFIGURATION_PROVIDER,
  type PreparedCommand,
  type CommandOutputListener,
  type TerminalConfigurationProvider,
} from "./command-session-runner.js";
import type { ToolExecutionResult } from "./tool-execution-result.js";
import {
  applyPatchArgumentsSchema,
  deleteFileArgumentsSchema,
  externalReadFileArgumentsSchema,
  findFilesArgumentsSchema,
  listBackgroundCommandsArgumentsSchema,
  listProjectOperationsArgumentsSchema,
  MAX_COMMAND_TIMEOUT_MS,
  MAX_EDITABLE_FILE_BYTES,
  MAX_READ_FILE_BYTES,
  MAX_READ_LINES,
  PreparedFileChangeStaleError,
  ProjectOperationConflictError,
  readCommandOutputArgumentsSchema,
  readFileArgumentsSchema,
  replaceInFileArgumentsSchema,
  runCommandArgumentsSchema,
  searchTextArgumentsSchema,
  stopCommandArgumentsSchema,
  unknownOperationOwner,
  USER_EDITOR_OPERATION_OWNER,
  viewImageArgumentsSchema,
  waitForCommandsArgumentsSchema,
  waitForProjectOperationArgumentsSchema,
  writeFileArgumentsSchema,
  type PreparedApprovedAction,
  type PreparedExternalFileRead,
  type PreparedFileChange,
  type ProjectOperationOwner,
  type ProjectOperationScope,
  type ToolExecution,
} from "./project/contracts.js";
import {
  getProjectToolDefinitions,
  getProjectToolExecutionPolicy,
  isCommandToolName,
} from "./project/definitions.js";
import { normalizeModelUnifiedDiff, toProjectRelativePatchPath } from "./project/diff-utils.js";
import { projectOperationWorkspaceKey, ProjectOperationTracker } from "./project/operation-tracker.js";

export { commandEnvironmentWithBundledRipgrep, decodeTerminalOutput, type PreparedCommand, type CommandOutputEvent, type CommandOutputListener } from "./command-session-runner.js";
export type { ToolExecutionResult } from "./tool-execution-result.js";
export type {
  PreparedApprovedAction,
  PreparedExternalFileRead,
  PreparedFileChange,
  ProjectOperationOwner,
  ToolExecution,
};

function resolveReplaceInFilePair(
  content: string,
  oldText: string,
  newText: string,
  expectedReplacements: number,
): { matchText: string; replacementText: string; occurrences: number } {
  const exactOccurrences = content.split(oldText).length - 1;
  if (exactOccurrences === expectedReplacements) {
    return { matchText: oldText, replacementText: newText, occurrences: exactOccurrences };
  }
  if (exactOccurrences === 0) {
    // read_file normalizes \r\n to \n; align model-supplied LF text back to CRLF while preserving disk line endings.
    if (content.includes("\r\n") && oldText.includes("\n") && !oldText.includes("\r\n")) {
      const crlfOld = oldText.replaceAll("\n", "\r\n");
      const crlfOccurrences = content.split(crlfOld).length - 1;
      if (crlfOccurrences > 0) {
        return {
          matchText: crlfOld,
          replacementText: newText.replaceAll("\r\n", "\n").replaceAll("\n", "\r\n"),
          occurrences: crlfOccurrences,
        };
      }
    } else if (!content.includes("\r\n") && oldText.includes("\r\n")) {
      const lfOld = oldText.replaceAll("\r\n", "\n");
      const lfOccurrences = content.split(lfOld).length - 1;
      if (lfOccurrences > 0) {
        return {
          matchText: lfOld,
          replacementText: newText.replaceAll("\r\n", "\n"),
          occurrences: lfOccurrences,
        };
      }
    }
  }
  return { matchText: oldText, replacementText: newText, occurrences: exactOccurrences };
}

export class ProjectToolRegistry {
  private readonly operations = new ProjectOperationTracker();
  private readonly commands: CommandSessionRunner;
  /** Temporary conversations use an isolated command directory instead of a user workspace. */
  private readonly temporaryCommandRoots = new Map<string, Promise<string>>();

  public constructor(
    private readonly projects: ProjectRegistry,
    terminalConfiguration: TerminalConfigurationProvider =
      DEFAULT_TERMINAL_CONFIGURATION_PROVIDER,
    toolOutputStore: ToolOutputStore | null = null,
    launch?: CommandLauncher,
  ) {
    this.commands = new CommandSessionRunner(terminalConfiguration, toolOutputStore, launch);
  }

  public getDefinitions(): ModelToolDefinition[] {
    return getProjectToolDefinitions(this.getCommandEnvironmentDescription());
  }

  public getCommandDefinitions(): ModelToolDefinition[] {
    return this.getDefinitions().filter((definition) => isCommandToolName(definition.name));
  }

  public getProjectDefinitions(): ModelToolDefinition[] {
    return this.getDefinitions().filter((definition) => !isCommandToolName(definition.name));
  }

  public isCommandTool(toolName: string): boolean {
    return isCommandToolName(toolName);
  }

  public getExecutionPolicy(
    toolName: string,
    rawArguments: string,
    allowParallelCommands: boolean,
  ): ToolExecutionPolicy {
    return getProjectToolExecutionPolicy(toolName, rawArguments, allowParallelCommands);
  }

  public getCommandEnvironmentDescription(): string {
    return this.commands.getEnvironmentDescription();
  }

  public async execute(
    name: string,
    rawArguments: string,
    projectId: string | undefined,
    signal: AbortSignal,
    owner: ProjectOperationOwner = unknownOperationOwner(),
  ): Promise<ToolExecution> {
    try {
      throwIfAborted(signal);
      if (name === "list_background_commands") {
        this.parseArguments(listBackgroundCommandsArgumentsSchema, name, rawArguments);
        return this.success({
          commands: this.commands.listBackgroundCommands(projectId, owner.conversationId),
        });
      }
      if (name === "list_project_operations") {
        if (projectId === undefined) throw new Error("A workspace is required for project operation inspection.");
        this.parseArguments(listProjectOperationsArgumentsSchema, name, rawArguments);
        const workspaceKey = projectOperationWorkspaceKey(this.projects.getProject(projectId).rootPath);
        return this.success({ operations: this.operations.listActiveOperations(workspaceKey, owner.conversationId) });
      }
      if (name === "wait_for_project_operation") {
        if (projectId === undefined) throw new Error("A workspace is required for project operation inspection.");
        const input = this.parseArguments(waitForProjectOperationArgumentsSchema, name, rawArguments);
        const workspaceKey = projectOperationWorkspaceKey(this.projects.getProject(projectId).rootPath);
        return await this.operations.waitForOperation(input.operationId, workspaceKey, input.timeoutMs, signal);
      }
      if (name === "wait_for_commands") {
        const input = this.parseArguments(waitForCommandsArgumentsSchema, name, rawArguments);
        return await this.commands.waitForCommands(input, projectId, owner.conversationId, signal);
      }
      if (name === "read_command_output") {
        const input = this.parseArguments(readCommandOutputArgumentsSchema, name, rawArguments);
        return await this.commands.readCommandOutput(input, projectId, owner.conversationId, signal);
      }
      if (name === "stop_command") {
        const input = this.parseArguments(stopCommandArgumentsSchema, name, rawArguments);
        return this.commands.stopCommand(input.commandId, projectId, owner.conversationId);
      }
      if (name === "read_file") {
        if (projectId === undefined) throw new Error("A workspace is required for file inspection.");
        return await this.readProjectFile(rawArguments, projectId, signal);
      }
      if (name === "view_image") {
        if (projectId === undefined) throw new Error("A workspace is required for image inspection.");
        const input = this.parseArguments(viewImageArgumentsSchema, name, rawArguments);
        const image = await this.projects.readPreviewImage({ projectId, path: path.posix.basename(input.path), sourcePath: input.path });
        throwIfAborted(signal);
        return {
          ...this.success({ image: { projectId, path: input.path, mimeType: image.mimeType } }),
          modelAttachments: [{
            id: randomUUID(), kind: "image", data: image.data, mimeType: image.mimeType,
            name: path.posix.basename(input.path), projectPath: input.path, source: "project",
            readPath: input.path.startsWith("attachments/") ? `./${input.path}` : input.path,
            contextTokens: Math.min(8192, Math.max(1024, Math.ceil(image.data.length * 0.75 / 2048))),
            readState: "full", truncated: false,
          }],
        };
      }
      if (name === "read_external_file") {
        return await this.prepareExternalFileRead(rawArguments, signal);
      }
      if (name === "search_text") {
        if (projectId === undefined) throw new Error("A workspace is required for project search.");
        return await this.searchProject(rawArguments, projectId, signal);
      }
      if (name === "find_files") {
        if (projectId === undefined) throw new Error("A workspace is required for file search.");
        return await this.findProjectFiles(rawArguments, projectId, signal);
      }
      if (name === "write_file") {
        if (projectId === undefined) throw new Error("A workspace is required for file changes.");
        return await this.prepareWriteFile(rawArguments, projectId, signal);
      }
      if (name === "delete_file") {
        if (projectId === undefined) throw new Error("A workspace is required for file changes.");
        return await this.prepareDeleteFile(rawArguments, projectId, signal);
      }
      if (name === "replace_in_file") {
        if (projectId === undefined) throw new Error("A workspace is required for file changes.");
        return await this.prepareReplaceInFile(rawArguments, projectId, signal);
      }
      if (name === "apply_patch") {
        if (projectId === undefined) throw new Error("A workspace is required for file changes.");
        return await this.preparePatch(rawArguments, projectId, signal);
      }
      if (name === "run_command") {
        return this.prepareCommand(rawArguments);
      }
      throw new Error(`Unknown tool: ${name}`);
    } catch (error) {
      if (signal.aborted) throw error;
      return {
        kind: "completed",
        content: toolErrorContent(error, `tool:${name}`),
        isError: true,
      };
    }
  }

  private parseArguments<TSchema extends z.ZodType>(
    schema: TSchema,
    toolName: string,
    rawArguments: string,
  ): z.output<TSchema> {
    return parseValidatedToolArguments(schema, rawArguments, getToolValidationOptions(toolName));
  }

  private async nearbyFileSuggestions(projectId: string, requestedRelativePath: string): Promise<string[]> {
    try {
      const roots = this.projects.getProjectRoots(projectId);
      const parsed = parseMultiRootPath(roots.length, requestedRelativePath);
      const rootPath = roots[parsed.rootIndex]!;
      const requestedDir = path.posix.dirname(parsed.innerPath);
      const targetName = path.posix.basename(parsed.innerPath);
      let scanRelDir = requestedDir === "." ? "" : requestedDir;
      let scanAbsDir = path.resolve(rootPath, scanRelDir);
      let entries: string[];
      try {
        entries = await readdir(scanAbsDir);
      } catch {
        scanRelDir = "";
        scanAbsDir = rootPath;
        entries = await readdir(scanAbsDir);
      }
      const formatSuggestion = (candidate: string): string =>
        parsed.isVirtualRoot ? formatMultiRootVirtualPath(parsed.rootIndex, candidate) : candidate;
      const bounded = entries.slice(0, 200);
      const suggestions: string[] = [];
      const closest = suggestClosestKey(targetName, bounded);
      if (closest !== null) {
        suggestions.push(formatSuggestion(scanRelDir ? `${scanRelDir}/${closest}` : closest));
      }
      const lowerTarget = targetName.toLowerCase();
      for (const entry of bounded) {
        const candidate = formatSuggestion(scanRelDir ? `${scanRelDir}/${entry}` : entry);
        if (suggestions.includes(candidate)) continue;
        if (entry.toLowerCase().includes(lowerTarget) || lowerTarget.includes(entry.toLowerCase())) {
          suggestions.push(candidate);
        }
        if (suggestions.length >= 5) break;
      }
      if (suggestions.length === 0) {
        return bounded.slice(0, 5).map((entry) => formatSuggestion(scanRelDir ? `${scanRelDir}/${entry}` : entry));
      }
      return suggestions;
    } catch {
      return [];
    }
  }

  private async readProjectFile(
    rawArguments: string,
    projectId: string,
    signal: AbortSignal,
  ): Promise<ToolExecutionResult> {
    const input = this.parseArguments(readFileArgumentsSchema, "read_file", rawArguments);
    try {
      const filePath = await this.projects.resolveProjectPath(projectId, input.path);
      const range = await readTextLines(
        filePath,
        input.startLine,
        input.endLine ?? input.startLine + (input.lineCount ?? MAX_READ_LINES) - 1,
        signal,
        input.endLine === undefined ? "lineCount" : "endLine",
      );
      return this.success({ ...range, path: input.path });
    } catch (error) {
      const errCode = error instanceof Error
        ? (("code" in error ? error.code : undefined)
          ?? ("cause" in error && error.cause !== null && typeof error.cause === "object" && "code" in error.cause ? error.cause.code : undefined))
        : undefined;
      if (!signal.aborted && errCode === "ENOENT") {
        const candidates = await this.nearbyFileSuggestions(projectId, input.path);
        const suggestionLines = candidates.length > 0
          ? [`目标 "${input.path}" 不存在。附近/候选路径：${candidates.join(", ")}`]
          : [`目标 "${input.path}" 在工作区中不存在，请先调用 find_files 查找准确路径。`];
        return {
          kind: "completed",
          content: toolErrorContent(error, "tool:read_file", {
            guidance: {
              manualHint: "请核对工作区相对路径；不确定目录结构时先调用 find_files。",
              suggestions: suggestionLines,
            },
          }),
          isError: true,
        };
      }
      throw error;
    }
  }

  private async prepareExternalFileRead(
    rawArguments: string,
    signal: AbortSignal,
  ): Promise<ToolExecution> {
    const input = this.parseArguments(externalReadFileArgumentsSchema, "read_external_file", rawArguments);
    const canonicalPath = await realpath(input.path);
    const fileInfo = await stat(canonicalPath);
    if (!fileInfo.isFile()) throw new Error("Requested external path is not a file.");
    if (fileInfo.size > MAX_READ_FILE_BYTES) {
      throw new Error("Requested external file exceeds the read size limit.");
    }
    throwIfAborted(signal);
    return {
      content: JSON.stringify({
        ok: true,
        value: { path: input.path, sizeBytes: fileInfo.size, status: "awaiting_approval" },
      }),
      externalRead: { canonicalPath, path: input.path, sizeBytes: fileInfo.size },
      isError: false,
      kind: "external_read",
    };
  }

  public async executePreparedExternalFileRead(
    prepared: PreparedExternalFileRead,
    signal: AbortSignal,
  ): Promise<ToolExecutionResult> {
    const canonicalPath = await realpath(prepared.path);
    if (canonicalPath !== prepared.canonicalPath) {
      throw new Error("The external file path changed while approval was pending.");
    }
    const fileInfo = await stat(canonicalPath);
    if (!fileInfo.isFile() || fileInfo.size !== prepared.sizeBytes) {
      throw new Error("The external file changed while approval was pending.");
    }
    if (fileInfo.size > MAX_READ_FILE_BYTES) {
      throw new Error("Requested external file exceeds the read size limit.");
    }
    throwIfAborted(signal);
    const contents = await readFile(canonicalPath, "utf8");
    if (contents.includes("\u0000")) throw new Error("Requested external file is not UTF-8 text.");
    return this.success({ content: contents, path: prepared.path, sizeBytes: fileInfo.size });
  }

  private async searchProject(
    rawArguments: string,
    projectId: string,
    signal: AbortSignal,
  ): Promise<ToolExecutionResult> {
    const input = this.parseArguments(searchTextArgumentsSchema, "search_text", rawArguments);
    const roots = this.projects.getProjectRoots(projectId);
    if (input.path.length === 0 && roots.length > 1) {
      const matches: { line: number; path: string; text: string }[] = [];
      let scannedFiles = 0;
      let truncated = false;
      for (const [rootIndex, projectRoot] of roots.entries()) {
        const remaining = input.maxResults - matches.length;
        if (remaining <= 0) {
          truncated = true;
          break;
        }
        const rootResult = await searchTextWithRipgrep({
          caseMode: input.caseMode,
          excludeGlobs: input.excludeGlobs,
          includeGlobs: input.includeGlobs,
          maxResults: remaining,
          mode: input.mode,
          path: "",
          projectRoot,
          query: input.query,
          signal,
        });
        scannedFiles += rootResult.scannedFiles;
        truncated = truncated || rootResult.truncated;
        for (const match of rootResult.matches) {
          matches.push({
            ...match,
            path: rootIndex === 0 ? match.path : formatMultiRootVirtualPath(rootIndex, match.path),
          });
        }
      }
      return this.success({
        caseMode: input.caseMode,
        excludeGlobs: input.excludeGlobs,
        includeGlobs: input.includeGlobs,
        matches,
        mode: input.mode,
        query: input.query,
        scannedFiles,
        searchPath: input.path,
        truncated,
      });
    }
    const parsed = parseMultiRootPath(roots.length, input.path);
    const searchRoot = await this.projects.resolveProjectPath(projectId, input.path);
    const rootInfo = await stat(searchRoot);
    if (!rootInfo.isDirectory() && !rootInfo.isFile()) {
      throw new ToolArgumentsError("Search path must be a regular file or directory.", [{
        code: "invalid_type",
        path: ["path"],
        message: "Provide a project-relative regular file or directory path; use an empty path for the project root.",
      }]);
    }
    const result = await searchTextWithRipgrep({
      caseMode: input.caseMode,
      excludeGlobs: input.excludeGlobs,
      includeGlobs: input.includeGlobs,
      maxResults: input.maxResults,
      mode: input.mode,
      path: parsed.innerPath,
      projectRoot: roots[parsed.rootIndex]!,
      query: input.query,
      signal,
    });
    return this.success({
      ...result,
      matches: parsed.isVirtualRoot
        ? result.matches.map((match) => ({
            ...match,
            path: formatMultiRootVirtualPath(parsed.rootIndex, match.path),
          }))
        : result.matches,
      caseMode: input.caseMode,
      excludeGlobs: input.excludeGlobs,
      includeGlobs: input.includeGlobs,
      mode: input.mode,
      query: input.query,
      searchPath: input.path,
    });
  }

  private async findProjectFiles(
    rawArguments: string,
    projectId: string,
    signal: AbortSignal,
  ): Promise<ToolExecutionResult> {
    const input = this.parseArguments(findFilesArgumentsSchema, "find_files", rawArguments);
    const roots = this.projects.getProjectRoots(projectId);
    if (input.path.length === 0 && roots.length > 1) {
      const matches: string[] = [];
      let scannedEntries = 0;
      let truncated = false;
      for (const [rootIndex, projectRoot] of roots.entries()) {
        const remaining = input.maxResults - matches.length;
        if (remaining <= 0) {
          truncated = true;
          break;
        }
        const rootResult = await findFilesWithRipgrep({
          maxResults: remaining,
          path: "",
          pattern: input.pattern,
          projectRoot,
          signal,
        });
        scannedEntries += rootResult.scannedEntries;
        truncated = truncated || rootResult.truncated;
        for (const match of rootResult.matches) {
          matches.push(rootIndex === 0 ? match : formatMultiRootVirtualPath(rootIndex, match));
        }
      }
      matches.sort((left, right) => left.localeCompare(right));
      return this.success({
        matches,
        pattern: input.pattern,
        scannedEntries,
        searchPath: input.path,
        truncated,
      });
    }
    const parsed = parseMultiRootPath(roots.length, input.path);
    const searchRoot = await this.projects.resolveProjectPath(projectId, input.path);
    const rootInfo = await stat(searchRoot);
    if (!rootInfo.isDirectory()) {
      throw new ToolArgumentsError("Search path is not a directory.", [{
        code: "invalid_type",
        path: ["path"],
        message: "find_files searches directories. To read a known file, use read_file; to search its contents, use search_text.",
      }]);
    }
    const result = await findFilesWithRipgrep({
      maxResults: input.maxResults,
      path: parsed.innerPath,
      pattern: input.pattern,
      projectRoot: roots[parsed.rootIndex]!,
      signal,
    });
    return this.success({
      ...result,
      matches: parsed.isVirtualRoot
        ? result.matches.map((match) => formatMultiRootVirtualPath(parsed.rootIndex, match))
        : result.matches,
      pattern: input.pattern,
      searchPath: input.path,
    });
  }

  public async applyPreparedChange(
    change: PreparedFileChange,
    projectId: string,
    signal: AbortSignal,
    owner: ProjectOperationOwner = unknownOperationOwner(),
  ): Promise<ToolExecutionResult> {
    try {
      return await this.runProjectMutation(
        projectId,
        { kind: "file", path: change.path },
        owner,
        signal,
        async () => {
          throwIfAborted(signal);
          const filePath = await this.projects.resolveWritableProjectPath(projectId, change.path);
          if (change.operation === "write_file" && change.expectedContent === null) {
            await mkdir(path.dirname(filePath), { recursive: true });
            await this.projects.resolveWritableProjectPath(projectId, change.path);
            throwIfAborted(signal);
          }
          const existing = await this.readEditableFile(filePath, true);
          if (existing !== change.expectedContent) {
            throw new PreparedFileChangeStaleError(
              change.path,
              change.expectedContent === null && existing !== null
                ? "The target file was created after the diff was generated."
                : "The file changed after the diff was generated. Read it again and prepare a new change.",
            );
          }
          if (change.content === null) {
            await unlink(filePath);
            return this.success({ operation: change.operation, path: change.path, status: "applied" });
          }
          const temporaryPath = path.join(
            path.dirname(filePath),
            `.${path.basename(filePath)}.agent-${Date.now()}-${Math.random().toString(16).slice(2)}.tmp`,
          );
          try {
            await writeFile(temporaryPath, change.content, "utf8");
            throwIfAborted(signal);
            await rename(temporaryPath, filePath);
          } finally {
            // `rename` removes the temporary name. A cancelled write may leave no file here.
            await this.removeTemporaryFile(temporaryPath);
          }
          return this.success({ operation: change.operation, path: change.path, status: "applied" });
        },
      );
    } catch (error) {
      if (error instanceof ProjectOperationConflictError) {
        return this.operations.operationConflict(error.conflict, "file");
      }
      if (error instanceof PreparedFileChangeStaleError) {
        return this.operations.staleFileChange(error);
      }
      throw error;
    }
  }

  /**
   * Writes a project file from the desktop UI editor (not a model tool call).
   * Participates in the same `runProjectMutation` lock as `applyPreparedChange`.
   */
  public async writeUserFile(
    input: WriteProjectFileInput,
    signal: AbortSignal,
  ): Promise<ProjectFile> {
    const filePath = await this.projects.resolveWritableProjectPath(input.projectId, input.path);
    return this.runProjectMutation(
      input.projectId,
      { kind: "file", path: input.path },
      USER_EDITOR_OPERATION_OWNER,
      signal,
      async () => {
        const current = await this.readCurrentFileForStaleCheck(input.projectId, input.path);
        if (current !== input.expectedContent) {
          throw new PreparedFileChangeStaleError(
            input.path,
            input.expectedContent === null && current !== null
              ? "The target file was created after it was opened for editing."
              : "The file changed after it was opened for editing. Reload it before saving again.",
          );
        }

        const temporaryPath = path.join(
          path.dirname(filePath),
          `.${path.basename(filePath)}.user-edit-${Date.now()}-${Math.random().toString(16).slice(2)}.tmp`,
        );
        try {
          await writeFile(temporaryPath, input.content, "utf8");
          throwIfAborted(signal);
          await rename(temporaryPath, filePath);
        } finally {
          await this.removeTemporaryFile(temporaryPath);
        }

        return projectFileSchema.parse({
          byteLength: Buffer.byteLength(input.content, "utf8"),
          content: input.content,
          isBinary: false,
          name: path.basename(filePath),
          path: input.path,
          projectId: input.projectId,
          truncated: false,
        });
      },
    );
  }

  /** `null` return means the file does not exist yet, matching `PreparedFileChange.expectedContent` semantics. */
  private async readCurrentFileForStaleCheck(
    projectId: string,
    relativePath: string,
  ): Promise<string | null> {
    let current: ProjectFile;
    try {
      current = await this.projects.readFile({ path: relativePath, projectId });
    } catch (error) {
      if (error instanceof Error && "code" in error && error.code === "ENOENT") return null;
      throw error;
    }
    if (current.isBinary || current.truncated) {
      throw new PreparedFileChangeStaleError(
        relativePath,
        "The file is binary or too large to safely overwrite from the editor. Reload it before saving again.",
      );
    }
    return current.content;
  }

  public async executePreparedCommand(
    command: PreparedCommand,
    projectId: string | undefined,
    signal: AbortSignal,
    owner: ProjectOperationOwner = unknownOperationOwner(),
    onOutput?: CommandOutputListener,
  ): Promise<ToolExecutionResult> {
    const launch = this.commands.prepareLaunch(command.command);
    try {
      let resolveStarted!: (commandId: string) => void;
      let rejectStarted!: (error: unknown) => void;
      const started = new Promise<string>((resolve, reject) => {
        resolveStarted = resolve;
        rejectStarted = reject;
      });
      const operation = this.runCommandMutation(
        projectId,
        owner.conversationId,
        { command: command.command, kind: "command", parallel: command.parallel },
        owner,
        signal,
        async (commandId) => {
          const workingDirectory = await this.resolveCommandWorkingDirectory(
            projectId,
            owner.conversationId,
          );
          throwIfAborted(signal);
          const completion = this.commands.start({
            commandId, command, projectId, conversationId: owner.conversationId,
            workingDirectory, signal, launch, onOutput,
          });
          resolveStarted(commandId);
          if (command.mode === "batch") await completion;
          return commandId;
        },
      );
      // Keep the batch operation/lock alive until process exit, even after
      // returning control to the model. Handle startup rejection separately.
      void operation.then(resolveStarted, rejectStarted);
      return await this.commands.observe(await started, command.yieldTimeMs, signal);
    } catch (error) {
      if (error instanceof ProjectOperationConflictError) {
        return this.operations.operationConflict(error.conflict, "command");
      }
      throw error;
    }
  }

  public async executeApprovedCommandAction(
    command: string,
    projectId: string,
    signal: AbortSignal,
    owner: ProjectOperationOwner,
    action: () => Promise<ToolExecutionResult>,
  ): Promise<ToolExecutionResult> {
    try {
      return await this.runProjectMutation(
        projectId,
        { command, kind: "command", parallel: false },
        owner,
        signal,
        async () => action(),
      );
    } catch (error) {
      if (error instanceof ProjectOperationConflictError) {
        return this.operations.operationConflict(error.conflict, "command");
      }
      throw error;
    }
  }

  private async prepareWriteFile(
    rawArguments: string,
    projectId: string,
    signal: AbortSignal,
  ): Promise<ToolExecution> {
    const input = this.parseArguments(writeFileArgumentsSchema, "write_file", rawArguments);
    const filePath = await this.projects.resolveWritableProjectPath(projectId, input.path);
    const current = await this.readEditableFile(filePath, true);
    if (current !== null && !input.overwrite) {
      const detail = "The target file already exists. Read it and use replace_in_file or set overwrite: true.";
      throw new ToolArgumentsError(detail, [{
        code: "custom",
        path: ["overwrite"],
        message: detail,
      }]);
    }
    throwIfAborted(signal);
    return this.change({
      content: input.content,
      expectedContent: current,
      operation: "write_file",
      path: input.path,
    });
  }

  private async prepareReplaceInFile(
    rawArguments: string,
    projectId: string,
    signal: AbortSignal,
  ): Promise<ToolExecution> {
    const input = this.parseArguments(replaceInFileArgumentsSchema, "replace_in_file", rawArguments);
    const filePath = await this.projects.resolveProjectPath(projectId, input.path);
    const current = await this.readEditableFile(filePath, false);
    if (current === null) throw new Error("The target file does not exist.");
    const edits = input.edits ?? [{
      expectedReplacements: input.expectedReplacements,
      newText: input.newText!,
      oldText: input.oldText!,
    }];
    let nextContent = current;
    for (const [index, edit] of edits.entries()) {
      const { matchText, replacementText, occurrences } = resolveReplaceInFilePair(
        nextContent,
        edit.oldText,
        edit.newText,
        edit.expectedReplacements,
      );
      if (occurrences !== edit.expectedReplacements) {
        const prefix = input.edits === undefined ? "" : `Edit #${index + 1}: `;
        const detail = `${prefix}Expected ${edit.expectedReplacements} exact matches, found ${occurrences}. Read the file and retry.`;
        throw new ToolArgumentsError(detail, [{
          code: "custom",
          path: input.edits === undefined ? ["oldText"] : ["edits", index, "oldText"],
          message: detail,
        }]);
      }
      nextContent = nextContent.replaceAll(matchText, replacementText);
    }
    throwIfAborted(signal);
    return this.change({
      content: nextContent,
      expectedContent: current,
      operation: "replace_in_file",
      path: input.path,
    });
  }

  private async prepareDeleteFile(
    rawArguments: string,
    projectId: string,
    signal: AbortSignal,
  ): Promise<ToolExecution> {
    const input = this.parseArguments(deleteFileArgumentsSchema, "delete_file", rawArguments);
    const filePath = await this.projects.resolveProjectPath(projectId, input.path);
    const current = await this.readEditableFile(filePath, false);
    if (current === null) throw new Error("The target file does not exist.");
    throwIfAborted(signal);
    return this.change({
      content: null,
      expectedContent: current,
      operation: "delete_file",
      path: input.path,
    });
  }

  private async preparePatch(
    rawArguments: string,
    projectId: string,
    signal: AbortSignal,
  ): Promise<ToolExecution> {
    const input = this.parseArguments(applyPatchArgumentsSchema, "apply_patch", rawArguments);
    const update = parseCodexUpdatePatch(input.patch);
    if (update !== null) {
      const patchPath = toProjectRelativePatchPath(update.path);
      const filePath = await this.projects.resolveProjectPath(projectId, patchPath);
      const current = await this.readEditableFile(filePath, false);
      if (current === null) throw new Error("补丁目标文件不存在；新建文件请使用 write_file。");
      const next = update.apply(current);
      throwIfAborted(signal);
      return this.change({ content: next, expectedContent: current, operation: "apply_patch", path: patchPath });
    }
    const normalizedPatch = normalizeModelUnifiedDiff(input.patch);
    const patches = parsePatch(normalizedPatch);
    if (patches.length !== 1) {
      throw new Error("apply_patch 每次只能修改一个已存在文件，并且补丁必须包含 --- 和 +++ 文件头。");
    }
    const patch = patches[0];
    if (patch === undefined || patch.oldFileName === "/dev/null" || patch.newFileName === "/dev/null") {
      throw new Error("新建文件请使用 write_file，删除文件请使用 delete_file。");
    }
    const patchFileName = patch.newFileName ?? patch.oldFileName;
    if (patchFileName === undefined) {
      throw new Error("补丁中缺少目标文件路径；请提供 --- 和 +++ 文件头。");
    }
    const patchPath = toProjectRelativePatchPath(patchFileName);
    const filePath = await this.projects.resolveProjectPath(projectId, patchPath);
    const current = await this.readEditableFile(filePath, false);
    if (current === null) throw new Error("补丁目标文件不存在；新建文件请使用 write_file。");
    const next = applyPatch(current, normalizedPatch);
    if (next === false) {
      throw new Error(
        "补丁无法应用：@@ 块的行数声明或上下文与当前文件不匹配；请重新读取文件后生成新补丁，整段替换可改用 replace_in_file。",
      );
    }
    throwIfAborted(signal);
    return this.change({
      content: next,
      expectedContent: current,
      operation: "apply_patch",
      path: patchPath,
    });
  }

  private prepareCommand(rawArguments: string): ToolExecution {
    const input = this.parseArguments(runCommandArgumentsSchema, "run_command", rawArguments);
    const rawObject = parseToolArguments(rawArguments);
    const modeWasProvided = Object.hasOwn(rawObject, "mode");
    const mode = !modeWasProvided && input.serviceName !== undefined
      ? "service"
      : input.mode;
    const command: PreparedCommand = {
      ...input,
      mode,
      timeoutMs: input.timeoutMs === undefined ? (mode === "batch" ? MAX_COMMAND_TIMEOUT_MS : null) : input.timeoutMs,
    };
    return {
      command,
      content: JSON.stringify({
        ok: true,
        value: {
          command: command.command,
          mode: command.mode,
          serviceName: command.serviceName ?? this.commands.defaultServiceName(command.command),
          status: "awaiting_approval",
          timeoutMs: command.timeoutMs,
        },
      }),
      isError: false,
      kind: "command",
    };
  }

  public listConversationCommands(conversationIds: readonly string[]): BackgroundCommand[] {
    return this.commands.listConversationCommands(conversationIds);
  }

  public async stopConversationCommand(commandId: string, conversationIds: readonly string[]): Promise<BackgroundCommand> {
    return this.commands.stopConversationCommand(commandId, conversationIds);
  }

  public readConversationCommand(commandId: string, conversationIds: readonly string[], maxChars = 24000): BackgroundCommandOutput {
    return this.commands.readConversationCommand(commandId, conversationIds, maxChars);
  }

  public async dispose(): Promise<void> {
    await this.commands.dispose();
  }

  private async readEditableFile(
    filePath: string,
    allowMissing: boolean,
  ): Promise<string | null> {
    try {
      const fileInfo = await stat(filePath);
      if (!fileInfo.isFile()) throw new Error("Requested path is not a file.");
      if (fileInfo.size > MAX_EDITABLE_FILE_BYTES) {
        throw new ToolArgumentsError("文件超过可编辑大小上限。", [{
          code: "too_big",
          path: ["path"],
          message: `目标文件为 ${fileInfo.size} 字节，可编辑上限为 ${MAX_EDITABLE_FILE_BYTES} 字节。不能通过缩小补丁解决；请说明限制，不要重复提交相同请求。`,
        }]);
      }
      const contents = await readFile(filePath, "utf8");
      if (contents.includes("\u0000")) throw new Error("Requested file is not UTF-8 text.");
      return contents;
    } catch (error) {
      if (
        allowMissing &&
        error instanceof Error &&
        "code" in error &&
        error.code === "ENOENT"
      ) {
        return null;
      }
      throw error;
    }
  }

  private change(input: Omit<PreparedFileChange, "diff">): ToolExecution {
    if (input.content !== null && Buffer.byteLength(input.content, "utf8") > MAX_EDITABLE_FILE_BYTES) {
      throw new ToolArgumentsError("修改后的文件超过可编辑大小上限。", [{
        code: "too_big",
        path: ["path"],
        message: `修改后文件的 UTF-8 大小不能超过 ${MAX_EDITABLE_FILE_BYTES} 字节；请减少新增内容后重新生成变更。`,
      }]);
    }
    return {
      change: {
        ...input,
        diff: createTwoFilesPatch(
          input.path,
          input.path,
          input.expectedContent ?? "",
          input.content ?? "",
        ),
      },
      content: JSON.stringify({ ok: true, value: { path: input.path, status: "awaiting_approval" } }),
      isError: false,
      kind: "change",
    };
  }

  private async removeTemporaryFile(filePath: string): Promise<void> {
    try {
      await unlink(filePath);
    } catch (error) {
      if (!(error instanceof Error && "code" in error && error.code === "ENOENT")) {
        throw error;
      }
    }
  }

  private async runProjectMutation<T>(
    projectId: string,
    scope: ProjectOperationScope,
    owner: ProjectOperationOwner,
    signal: AbortSignal,
    operation: (operationId: string) => Promise<T>,
  ): Promise<T> {
    throwIfAborted(signal);
    const workspaceKey = projectOperationWorkspaceKey(this.projects.getProject(projectId).rootPath);
    return this.operations.runOperation(
      projectId,
      workspaceKey,
      scope,
      owner,
      signal,
      operation,
      (operationId) => this.commands.forgetCompleted(operationId),
    );
  }

  private async runCommandMutation<T>(
    projectId: string | undefined,
    conversationId: string,
    scope: ProjectOperationScope,
    owner: ProjectOperationOwner,
    signal: AbortSignal,
    operation: (operationId: string) => Promise<T>,
  ): Promise<T> {
    if (projectId !== undefined) {
      return this.runProjectMutation(projectId, scope, owner, signal, operation);
    }
    return this.operations.runOperation(
      undefined,
      `temporary-command:${conversationId}`,
      scope,
      owner,
      signal,
      operation,
      (operationId) => this.commands.forgetCompleted(operationId),
    );
  }

  private async resolveCommandWorkingDirectory(
    projectId: string | undefined,
    conversationId: string,
  ): Promise<string> {
    if (projectId !== undefined) {
      return (await this.projects.ensureWorkspaceRoot(projectId)).rootPath;
    }
    const key = conversationId.length > 0 ? conversationId : "unknown";
    let root = this.temporaryCommandRoots.get(key);
    if (root === undefined) {
      root = mkdtemp(path.join(os.tmpdir(), "agent-command-"));
      this.temporaryCommandRoots.set(key, root);
    }
    return root;
  }

  private success(value: unknown): ToolExecutionResult {
    return { kind: "completed", content: JSON.stringify({ ok: true, value }), isError: false };
  }
}
