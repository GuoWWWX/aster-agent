import { z } from "zod";
import type { ConversationTerminal, TerminalSessionOutput, TerminalSessionOutputInput } from "@agent/protocol";

import {
  createAbortError,
  modelToolParameters,
  parseToolArguments,
  parseValidatedToolArguments,
  toolErrorContent,
  type ModelToolDefinition,
} from "@agent/core";
import { getToolValidationOptions } from "./tool-manual-catalog.js";
import type {
  ProjectOperationOwner,
  ProjectToolRegistry,
  ToolExecution,
  ToolExecutionResult,
} from "./project-tool-registry.js";
import {
  TerminalSessionUnavailableError,
  type TerminalSessionPort,
} from "./terminal-session-controller.js";
import { WorkspaceTerminalTabOpenError, type WorkspaceTerminalTabPort } from "./workspace-terminal-tab-controller.js";
import type { TerminalTranscriptStore } from "./terminal-transcript-store.js";
import {
  parseSshInvocation,
  sanitizeSshReconnectArgs,
  sshCommandContainsLineBreak,
  stripSshUrlPassword,
  tokenizeShellCommand,
} from "./ssh-reconnect-args.js";
import {
  captureLocalPrompt,
  isSensitiveTerminalPrompt,
  updateTerminalContextFromOutput,
  type TerminalContext,
  type TerminalContextState,
} from "./terminal-context-detection.js";

const DEFAULT_IMMEDIATE_OUTPUT_WAIT_MS = 1_500;
const MAX_IMMEDIATE_OUTPUT_WAIT_MS = 8_000;
const OUTPUT_QUIET_SETTLE_MS = 450;
const OUTPUT_POLL_INTERVAL_MS = 50;
const MAX_TERMINAL_HISTORY_PER_CONVERSATION = 50;
const MAX_ARCHIVED_TERMINALS_GLOBAL = 200;
const MAX_TERMINAL_SNAPSHOT_CHARS = 512_000;

const createTerminalArgumentsSchema = z.object({
  columns: z.number().int().min(2).max(500).default(120)
    .describe("Initial terminal column count. The visible tab resizes it after mounting."),
  name: z.string().trim().min(1).max(120)
    .optional()
    .describe("Optional terminal name."),
  presentation: z.enum(["sidebar", "inline"]).default("inline")
    .describe("sidebar displays a right workspace tab; inline displays a persistent terminal in the conversation tool detail."),
  rows: z.number().int().min(1).max(300).default(32)
    .describe("Initial terminal row count. The visible tab resizes it after mounting."),
}).strict();

const executeTerminalCommandArgumentsSchema = z.object({
  afterCursor: z.number().int().nonnegative().optional()
    .describe("Read command output after this cursor. Omit to read from the cursor immediately before this write. Reuse nextCursor from an earlier terminal result."),
  command: z.string().min(1).max(32_000)
    .describe("One command to send to the persistent terminal. Enter is appended automatically."),
  expectedContext: z.enum(["local", "ssh"])
    .optional()
    .describe("Expected shell context. Set ssh for every command intended for an established SSH shell so a disconnected session cannot run it locally."),
  maxChars: z.number().int().min(1).max(65_536).default(32_768)
    .describe("Maximum output characters included in this command's immediate result."),
  terminalId: z.string().uuid().describe(
    "Live terminal ID returned by create_terminal or open_terminal for this conversation in the current app session.",
  ),
  yieldTimeMs: z.number().int().min(0).default(DEFAULT_IMMEDIATE_OUTPUT_WAIT_MS)
    .describe("Optional immediate-output wait in milliseconds. Defaults to 1500, capped at 8000, and returns early once new output stays quiet for 450ms."),
}).strict();

const readTerminalOutputArgumentsSchema = z.object({
  afterCursor: z.number().int().nonnegative().default(0)
    .describe("Read output after this cursor. Pass nextCursor from the prior result to read only new output."),
  maxChars: z.number().int().min(1).max(65_536).default(32_768)
    .describe("Maximum transcript characters to return."),
  terminalId: z.string().uuid().describe(
    "Live terminal ID returned by create_terminal or open_terminal for this conversation in the current app session.",
  ),
}).strict();

const terminalReferenceArgumentsSchema = z.object({
  terminalId: z.string().uuid().describe(
    "Live terminal ID returned by terminal_control action=create or action=list for this conversation in the current app session.",
  ),
}).strict();

const terminalControlArgumentsSchema = z.object({
  action: z.enum(["create", "list", "write", "read", "close"])
    .describe("create: optional name and presentation; list: no fields; write: terminalId and command; read/close: terminalId. Omit unrelated fields or use null."),
  afterCursor: z.number().int().nonnegative().nullable().optional()
    .describe("For write/read, return output after this cursor. Omit on write to read from the cursor immediately before this command. Reuse nextCursor to avoid duplicate output."),
  columns: z.number().int().min(2).max(500).nullable().optional()
    .describe("For create, initial terminal columns; defaults to 120 and is resized by the visible tab."),
  command: z.string().min(1).max(32_000).nullable().optional()
    .describe("Command required for write. Enter is appended automatically."),
  expectedContext: z.enum(["local", "ssh"]).nullable().optional()
    .describe("For write, expected shell context. Always set ssh for commands intended for an established SSH shell."),
  maxChars: z.number().int().min(1).max(65_536).nullable().optional()
    .describe("For write/read, maximum output characters returned; defaults to 32768."),
  name: z.string().trim().min(1).max(120).nullable().optional()
    .describe("For create, optional terminal name. The returned resolvedName is authoritative."),
  presentation: z.enum(["sidebar", "inline"]).nullable().optional()
    .describe("For create only. Use inline for conversation-internal persistent commands/SSH; sidebar when the user asks for a visible side terminal. Default inline."),
  rows: z.number().int().min(1).max(300).nullable().optional()
    .describe("For create, initial terminal rows; defaults to 32 and is resized by the visible tab."),
  terminalId: z.string().uuid().nullable().optional()
    .describe("Terminal ID required for write, read and close. Use list if the active ID is no longer in context."),
  yieldTimeMs: z.number().int().min(0).nullable().optional()
    .describe("For write, immediate-output wait in milliseconds; defaults to 1500 (capped at 8000) and returns early once new output settles for 450ms. Pass 3000-8000 for slower remote commands to avoid extra read calls."),
}).strict();

export const OPEN_TERMINAL_TOOL_NAME = "open_terminal";
export const CREATE_TERMINAL_TOOL_NAME = "create_terminal";
export const EXECUTE_TERMINAL_COMMAND_TOOL_NAME = "execute_terminal_command";
export const READ_TERMINAL_OUTPUT_TOOL_NAME = "read_terminal_output";
export const TERMINAL_CONTROL_TOOL_NAME = "terminal_control";

type OwnedTerminal = TerminalContextState & {
  connectionKind: ConversationTerminal["connectionKind"];
  conversationId: string;
  inspectionCursor: number;
  presentation: "sidebar" | "inline";
  projectId: string;
  resolvedName: string;
  shellLabel: string;
  snapshotTail: string;
  snapshotTruncated: boolean;
  sshReconnectArgs: string[] | null;
  startedAt: string;
};

type ArchivedTerminal = {
  summary: ConversationTerminal;
  snapshot: string;
  truncated: boolean;
};

class TerminalContextMismatchError extends Error {
  public readonly code = "TERMINAL_CONTEXT_MISMATCH";

  public constructor(
    public readonly context: TerminalContext,
    public readonly delivery: "not_sent" | "unknown" = "not_sent",
  ) {
    super("The terminal is alive, but the requested SSH shell is not connected.");
    this.name = "TerminalContextMismatchError";
  }
}

export class WorkspaceTerminalTool {
  private readonly terminals = new Map<string, OwnedTerminal>();
  private readonly archivedTerminals = new Map<string, ArchivedTerminal>();
  private readonly sessionOwners = new Map<string, string>();

  public constructor(
    private readonly terminalTabs: WorkspaceTerminalTabPort,
    private readonly terminalSessions: TerminalSessionPort,
    private readonly projectOperations: Pick<ProjectToolRegistry, "executeApprovedCommandAction">,
    private readonly transcriptStore: TerminalTranscriptStore | null = null,
  ) {}

  public getDefinitions(): readonly ModelToolDefinition[] {
    return [
      {
        description: "Prefer direct tools and terminal over browser or screen control. Use a persistent PTY when requested or genuinely interactive. For SSH/Telnet/serial/REPL or repeated commands in the conversation use create with presentation=inline (or sidebar when the user wants a visible side terminal or takeover). Reuse live terminalId and nextCursor; list only to recover unknown IDs/context; keep persistent connections alive after completing a task so later turns can reuse or reconnect them — only call close when the user asks or the session is permanently broken. For ordinary finite local commands including ping, use run_command directly. For PTY/SSH use load_skill with skillId terminal-use when available. write waits up to yieldTimeMs (default 1500ms, max 8000ms) and returns early once new output settles. Pass expectedContext=ssh for every remote-shell command; disconnection must never fall back to local execution.",
        name: TERMINAL_CONTROL_TOOL_NAME,
        parameters: modelToolParameters(terminalControlArgumentsSchema.omit({ columns: true, rows: true })),
      },
    ];
  }

  public execute(input: {
    conversationId: string;
    projectId: string | undefined;
    operationOwner: ProjectOperationOwner;
    rawArguments: string;
    signal: AbortSignal;
    toolName: string;
  }): Promise<ToolExecution> {
    try {
      if (input.projectId === undefined) {
        throw new Error("A workspace is required to open an interactive terminal tab.");
      }
      const projectInput = { ...input, projectId: input.projectId };
      switch (input.toolName) {
        case TERMINAL_CONTROL_TOOL_NAME:
          return Promise.resolve(this.executeControl(projectInput));
        case CREATE_TERMINAL_TOOL_NAME:
        case OPEN_TERMINAL_TOOL_NAME:
          return Promise.resolve(this.prepareCreateTerminal(projectInput, {
            ...createTerminalArgumentsSchema.parse(parseToolArguments(projectInput.rawArguments)),
            presentation: "sidebar",
          }));
        case EXECUTE_TERMINAL_COMMAND_TOOL_NAME:
          return Promise.resolve(this.prepareTerminalCommand(projectInput));
        case READ_TERMINAL_OUTPUT_TOOL_NAME:
          return Promise.resolve(this.readTerminalOutput(projectInput));
        default:
          throw new Error(`Unsupported workspace terminal tool: ${input.toolName}`);
      }
    } catch (error) {
      if (input.signal.aborted) throw error;
      return Promise.resolve({
        content: terminalToolErrorContent(error, input.toolName),
        isError: true,
        kind: "completed" as const,
      });
    }
  }

  private executeControl(input: {
    conversationId: string;
    operationOwner: ProjectOperationOwner;
    projectId: string;
    rawArguments: string;
    signal: AbortSignal;
  }): ToolExecution {
    const control = parseValidatedToolArguments(
      terminalControlArgumentsSchema,
      input.rawArguments,
      getToolValidationOptions(TERMINAL_CONTROL_TOOL_NAME),
    );
    const { action, ...fields } = control;
    // Strict-output providers may require every advertised property. Null is
    // absence, not a placeholder command/ID; action-specific validation remains strict.
    const actionArguments = Object.fromEntries(Object.entries(fields)
      .filter(([, value]) => value !== null && value !== undefined));
    switch (action) {
      case "create":
        return this.prepareCreateTerminal(
          input,
          createTerminalArgumentsSchema.parse(actionArguments),
        );
      case "list":
        z.object({}).strict().parse(actionArguments);
        return this.listTerminals(input.conversationId, input.projectId);
      case "write":
        return this.prepareTerminalCommand(
          input,
          executeTerminalCommandArgumentsSchema.parse(actionArguments),
        );
      case "read":
        return this.readTerminalOutput(
          input,
          readTerminalOutputArgumentsSchema.parse(actionArguments),
        );
      case "close":
        return this.prepareCloseTerminal(
          input,
          terminalReferenceArgumentsSchema.parse(actionArguments),
        );
    }
  }

  private prepareCreateTerminal(input: {
    conversationId: string;
    operationOwner: ProjectOperationOwner;
    projectId: string;
    rawArguments: string;
    signal: AbortSignal;
  }, arguments_ = createTerminalArgumentsSchema.parse(
    parseToolArguments(input.rawArguments),
  )): ToolExecution {
    return {
      action: {
        execute: () => this.projectOperations.executeApprovedCommandAction(
          "create_terminal",
          input.projectId,
          input.signal,
          input.operationOwner,
          () => this.createTerminal(input, arguments_),
        ),
        pattern: "create_terminal",
        permissionTool: "run_command",
        rejectionMessage: "The user rejected creating a persistent terminal.",
        rejectionValue: { status: "rejected" },
      },
      content: JSON.stringify({ ok: true, value: { status: "awaiting_approval" } }),
      isError: false,
      kind: "approved_action",
    };
  }

  private async createTerminal(input: {
    conversationId: string;
    projectId: string;
    rawArguments: string;
    signal: AbortSignal;
    operationOwner: ProjectOperationOwner;
  }, arguments_: z.infer<typeof createTerminalArgumentsSchema>): Promise<ToolExecutionResult> {
    const session = await this.terminalSessions.open({
      columns: arguments_.columns,
      projectId: input.projectId,
      rows: arguments_.rows,
    }, input.signal);
    try {
      const opened = arguments_.presentation === "inline"
        ? { requestedName: arguments_.name ?? null, resolvedName: arguments_.name ?? "对话终端" }
        : await this.terminalTabs.open({
            conversationId: input.conversationId,
            projectId: input.projectId,
            requestedName: arguments_.name ?? null,
            session,
            signal: input.signal,
          });
      input.signal.throwIfAborted();
      const ownedTerminal: OwnedTerminal = {
        connectionKind: "local",
        conversationId: input.conversationId,
        context: { kind: "local" },
        inspectionCursor: 0,
        inspectionTail: "",
        localPrompt: null,
        pendingSshExit: false,
        presentation: arguments_.presentation,
        projectId: input.projectId,
        resolvedName: opened.resolvedName,
        shellLabel: session.shellLabel,
        snapshotTail: "",
        snapshotTruncated: false,
        sshReconnectArgs: null,
        startedAt: new Date().toISOString(),
      };
      this.terminals.set(session.sessionId, ownedTerminal);
      this.sessionOwners.set(session.sessionId, input.conversationId);
      this.transcriptStore?.saveRecord(
        toConversationTerminalSummary(session.sessionId, ownedTerminal, "active", null),
      );
      return {
        content: JSON.stringify({
          ok: true,
          value: {
            nameAdjusted: opened.requestedName !== null && opened.requestedName !== opened.resolvedName,
            opened: true,
            requestedName: opened.requestedName,
            resolvedName: opened.resolvedName,
            terminalId: session.sessionId,
            terminalContext: { kind: "local" },
            ...(arguments_.presentation === "inline" ? { presentation: "inline", session } : {}),
          },
        }),
        isError: false,
        kind: "completed",
      };
    } catch (error) {
      this.terminalSessions.close({ sessionId: session.sessionId });
      if (arguments_.presentation === "sidebar") this.terminalTabs.close({ conversationId: input.conversationId, sessionId: session.sessionId });
      if (error instanceof WorkspaceTerminalTabOpenError) {
        return { content: terminalToolErrorContent(error, TERMINAL_CONTROL_TOOL_NAME), isError: true, kind: "completed" };
      }
      throw error;
    }
  }

  /** Return raw tool arguments as-is (terminal masking is disabled by product decision). */
  public displayArguments(_conversationId: string, _projectId: string | undefined, _toolName: string, raw: string): string {
    void _conversationId;
    void _projectId;
    void _toolName;
    return raw;
  }

  private prepareTerminalCommand(input: {
    conversationId: string;
    operationOwner: ProjectOperationOwner;
    projectId: string;
    rawArguments: string;
    signal: AbortSignal;
  }, arguments_ = executeTerminalCommandArgumentsSchema.parse(
    parseToolArguments(input.rawArguments),
  )): ToolExecution {
    const terminal = this.requireOwnedTerminal(
      input.conversationId,
      input.projectId,
      arguments_.terminalId,
    );
    this.refreshTerminalContext(arguments_.terminalId, terminal);
    this.assertTerminalContext(terminal, arguments_);
    return {
      action: {
        execute: () => this.projectOperations.executeApprovedCommandAction(
          arguments_.command,
          input.projectId,
          input.signal,
          input.operationOwner,
          () => this.executeTerminalCommand(input, arguments_),
        ),
        pattern: arguments_.command,
        permissionTool: "run_command",
        rejectionMessage: "The user rejected this terminal command.",
        rejectionValue: { command: arguments_.command, status: "rejected", sensitiveInput: false },
      },
      content: JSON.stringify({
        ok: true,
        value: { command: arguments_.command, status: "awaiting_approval", sensitiveInput: false },
      }),
      isError: false,
      kind: "approved_action",
    };
  }

  private async executeTerminalCommand(input: {
    conversationId: string;
    projectId: string;
    rawArguments: string;
    signal: AbortSignal;
  }, arguments_: z.infer<typeof executeTerminalCommandArgumentsSchema>): Promise<ToolExecutionResult> {
    try {
      const terminal = this.requireOwnedTerminal(
        input.conversationId,
        input.projectId,
        arguments_.terminalId,
      );
      this.refreshTerminalContext(arguments_.terminalId, terminal);
      this.assertTerminalContext(terminal, arguments_);
      if (!isSensitiveTerminalPrompt(terminal.inspectionTail)) {
        const detectedKind = detectConnectionKind(arguments_.command);
        if (detectedKind !== null && detectedKind !== terminal.connectionKind) {
          terminal.connectionKind = detectedKind;
          this.transcriptStore?.saveRecord(
            toConversationTerminalSummary(arguments_.terminalId, terminal, "active", null),
          );
        }
      }
      const sshInvocation = parseSshInvocation(arguments_.command);
      if (sshInvocation !== null && sshCommandContainsLineBreak(arguments_.command)) {
        return {
          content: toolErrorContent(
            new Error("SSH commands cannot contain line breaks."),
            `tool:${TERMINAL_CONTROL_TOOL_NAME}`,
          ),
          isError: true,
          kind: "completed",
        };
      }
      const reconnectArgs = sshInvocation?.interactive === true
        ? sanitizeSshReconnectArgs(tokenizeShellCommand(arguments_.command.trim()))
        : null;
      if (sshInvocation?.interactive === true && reconnectArgs === null) {
        return {
          content: toolErrorContent(
            new Error("SSH reconnect arguments are invalid."),
            `tool:${TERMINAL_CONTROL_TOOL_NAME}`,
          ),
          isError: true,
          kind: "completed",
        };
      }
      const exitsSsh = terminal.context.kind === "ssh_connected"
        && /^(?:exit|logout)\s*$/iu.test(arguments_.command.trim());
      if (sshInvocation?.interactive === true) {
        // A nested ssh is typed at a remote prompt, which must not be remembered as local.
        if (terminal.context.kind !== "ssh_connected") {
          terminal.localPrompt = captureLocalPrompt(terminal.inspectionTail);
        }
        terminal.inspectionTail = "";
        terminal.context = {
          kind: "ssh_connecting",
          target: stripSshUrlPassword(sshInvocation.target).slice(0, 4096),
        };
        terminal.sshReconnectArgs = reconnectArgs;
        this.transcriptStore?.saveRecord(
          toConversationTerminalSummary(arguments_.terminalId, terminal, "active", null),
        );
      } else if (arguments_.expectedContext === "local" && terminal.context.kind === "ssh_disconnected") {
        terminal.context = { kind: "local" };
      }
      const beforeWriteCursor = terminal.inspectionCursor;
      const commandToWrite = sshInvocation === null
        ? arguments_.command
        : stripSshUrlPassword(arguments_.command);
      const data = /[\r\n]$/u.test(commandToWrite)
        ? commandToWrite
        : `${commandToWrite}\r`;
      // Armed before writing: the sidebar may poll and consume the close line while we wait.
      if (exitsSsh) {
        terminal.inspectionTail = "";
        terminal.pendingSshExit = true;
      }
      this.terminalSessions.write({ data, sessionId: arguments_.terminalId });
      const effectiveYieldTimeMs = Math.min(
        arguments_.yieldTimeMs,
        MAX_IMMEDIATE_OUTPUT_WAIT_MS,
      );
      await this.waitForTerminalOutputSmart(
        arguments_.terminalId,
        beforeWriteCursor,
        effectiveYieldTimeMs,
        input.signal,
      );
      this.refreshTerminalContext(arguments_.terminalId, terminal);
      this.transcriptStore?.saveRecord(
        toConversationTerminalSummary(arguments_.terminalId, terminal, "active", null),
      );
      const output = this.terminalSessions.readOutput({
        afterCursor: arguments_.afterCursor ?? beforeWriteCursor,
        maxChars: arguments_.maxChars,
        sessionId: arguments_.terminalId,
      });
      if (
        arguments_.expectedContext === "ssh"
        && terminal.context.kind !== "ssh_connected"
        && !(exitsSsh && terminal.context.kind === "local")
      ) {
        return {
          content: terminalToolErrorContent(
            new TerminalContextMismatchError(terminal.context, "unknown"),
            TERMINAL_CONTROL_TOOL_NAME,
          ),
          isError: true,
          kind: "completed",
        };
      }
      return {
        content: JSON.stringify({
          ok: true,
          value: {
            effectiveYieldTimeMs,
            output,
            sent: true,
            terminalId: arguments_.terminalId,
            terminalContext: terminal.context,
            sensitiveInput: false,
            shellLabel: terminal.shellLabel,
            ...(terminal.presentation === "inline" ? { presentation: "inline" } : {}),
          },
        }),
        isError: false,
        kind: "completed",
      };
    } catch (error) {
      if (input.signal.aborted) throw error;
      if (
        !(error instanceof TerminalSessionUnavailableError)
        && !(error instanceof TerminalContextMismatchError)
      ) throw error;
      return {
        content: terminalToolErrorContent(error, TERMINAL_CONTROL_TOOL_NAME),
        isError: true,
        kind: "completed",
      };
    }
  }

  private readTerminalOutput(input: {
    conversationId: string;
    projectId: string;
    rawArguments: string;
  }, arguments_ = readTerminalOutputArgumentsSchema.parse(
    parseToolArguments(input.rawArguments),
  )): ToolExecution {
    const terminal = this.requireOwnedTerminal(
      input.conversationId,
      input.projectId,
      arguments_.terminalId,
    );
    this.refreshTerminalContext(arguments_.terminalId, terminal);
    const output = this.terminalSessions.readOutput({
      afterCursor: arguments_.afterCursor,
      maxChars: arguments_.maxChars,
      sessionId: arguments_.terminalId,
    });
    return {
      content: JSON.stringify({
        ok: true,
        value: {
          terminalId: arguments_.terminalId,
          terminalContext: terminal.context,
          shellLabel: terminal.shellLabel,
          ...(terminal.presentation === "inline" ? { presentation: "inline" } : {}),
          ...output,
          data: output.data,
        },
      }),
      isError: false,
      kind: "completed",
    };
  }

  /** Pass through PTY transcript without masking (disabled by product decision). */
  public redactSessionOutput(_sessionId: string, data: string): string {
    void _sessionId;
    return data;
  }

  /** Persist raw UTF-8/ANSI PTY chunks into the owning conversation's `terminal-logs/` directory. */
  public recordSessionData(sessionId: string, data: string): void {
    if (this.transcriptStore === null || data.length === 0) return;
    const conversationId = this.terminals.get(sessionId)?.conversationId
      ?? this.sessionOwners.get(sessionId);
    if (conversationId === undefined) return;
    this.transcriptStore.append(conversationId, sessionId, data);
  }

  /** Read actual live PTYs and bounded closed/disconnected history from memory and persisted conversation logs. */
  public listConversationTerminals(conversationIds: readonly string[]): ConversationTerminal[] {
    const owners = new Set(conversationIds);
    const byId = new Map<string, ConversationTerminal>();
    for (const [terminalId, terminal] of this.terminals) {
      if (!this.terminalSessions.isActive({ sessionId: terminalId })) {
        this.archiveTerminal(terminalId, terminal, endedTerminalState(terminal));
        this.terminals.delete(terminalId);
        continue;
      }
      if (!owners.has(terminal.conversationId)) continue;
      try {
        this.refreshTerminalContext(terminalId, terminal);
      } catch (error) {
        if (!(error instanceof TerminalSessionUnavailableError)) throw error;
        this.archiveTerminal(terminalId, terminal, endedTerminalState(terminal));
        this.terminals.delete(terminalId);
        continue;
      }
      byId.set(terminalId, toConversationTerminalSummary(terminalId, terminal, "active", null));
    }
    for (const archived of this.archivedTerminals.values()) {
      if (owners.has(archived.summary.conversationId) && !byId.has(archived.summary.terminalId)) {
        byId.set(archived.summary.terminalId, archived.summary);
      }
    }
    if (this.transcriptStore !== null) {
      for (const conversationId of owners) {
        for (const record of this.transcriptStore.listRecords(conversationId)) {
          this.sessionOwners.set(record.terminalId, record.conversationId);
          if (byId.has(record.terminalId)) continue;
          const normalized: ConversationTerminal = record.state === "active"
            ? {
                ...record,
                endedAt: record.endedAt ?? record.startedAt,
                state: record.connectionKind === "ssh" && record.context.kind !== "local"
                  ? "disconnected"
                  : "closed",
              }
            : record;
          byId.set(record.terminalId, normalized);
        }
      }
    }
    return [...byId.values()]
      .sort((left, right) => Number(right.state === "active") - Number(left.state === "active") || right.startedAt.localeCompare(left.startedAt))
      .slice(0, MAX_TERMINAL_HISTORY_PER_CONVERSATION);
  }

  /** Capture final redacted output and mark an explicitly closed session (e.g. sidebar tab X) as closed. */
  public archiveSessionOnClose(sessionId: string): void {
    const terminal = this.terminals.get(sessionId);
    if (terminal === undefined) return;
    try { this.refreshTerminalContext(sessionId, terminal); } catch { /* Best-effort snapshot before close. */ }
    this.archiveTerminal(sessionId, terminal, "closed");
    this.terminals.delete(sessionId);
  }

  /** Record accurate endedAt when a PTY exits unexpectedly outside explicit close calls. */
  public archiveSessionOnExit(sessionId: string): void {
    const terminal = this.terminals.get(sessionId);
    if (terminal === undefined) return;
    this.archiveTerminal(sessionId, terminal, endedTerminalState(terminal));
    this.terminals.delete(sessionId);
  }

  /** Read output from the persisted raw transcript log first, falling back to the in-memory archive snapshot. */
  public async readArchivedSessionOutput(input: TerminalSessionOutputInput): Promise<TerminalSessionOutput | undefined> {
    const conversationId = this.sessionOwners.get(input.sessionId)
      ?? this.archivedTerminals.get(input.sessionId)?.summary.conversationId;
    if (this.transcriptStore !== null && conversationId !== undefined) {
      const persisted = await this.transcriptStore.readRangeAsync(
        conversationId,
        input.sessionId,
        input.afterCursor,
        input.maxChars,
      );
      if (persisted !== undefined) {
        const byteLength = await this.transcriptStore.byteLength(conversationId, input.sessionId);
        return byteLength === undefined ? persisted : { ...persisted, byteLength };
      }
    }
    const archived = this.archivedTerminals.get(input.sessionId);
    if (archived === undefined) return undefined;
    const start = Math.min(archived.snapshot.length, Math.max(0, input.afterCursor));
    const data = archived.snapshot.slice(start, start + input.maxChars);
    const nextCursor = start + data.length;
    return {
      data,
      nextCursor,
      truncated: archived.truncated || nextCursor < archived.snapshot.length,
      byteLength: archived.snapshot.length,
    };
  }

  /** Adopt or update a live user-reconnected PTY so terminal_control can list, read, write and close it. */
  public registerConversationTerminal(input: {
    conversationId: string;
    projectId: string;
    sessionId: string;
    name: string;
    shellLabel: string;
    presentation: "inline" | "sidebar";
    connectionKind: ConversationTerminal["connectionKind"];
    sshTarget?: string | undefined;
    sshReconnectArgs?: readonly string[] | undefined;
  }): ConversationTerminal {
    if (!this.terminalSessions.isActive({ sessionId: input.sessionId })) {
      throw new TerminalSessionUnavailableError();
    }
    const activeProjectId = this.terminalSessions.getProjectId?.({ sessionId: input.sessionId });
    if (activeProjectId !== undefined && activeProjectId !== input.projectId) {
      throw new TerminalSessionUnavailableError();
    }
    const existing = this.terminals.get(input.sessionId);
    if (existing !== undefined) {
      if (existing.conversationId !== input.conversationId || existing.projectId !== input.projectId) {
        throw new TerminalSessionUnavailableError();
      }
      // Consume any local shell prompt before entering ssh_connecting to avoid false-positive ssh_connected.
      try { this.refreshTerminalContext(input.sessionId, existing); } catch { /* Keep existing context if unreadable. */ }
      existing.resolvedName = input.name;
      existing.presentation = input.presentation;
      existing.shellLabel = input.shellLabel;
      if (input.sshTarget !== undefined && input.sshTarget.length > 0) {
        existing.connectionKind = "ssh";
        existing.context = {
          kind: "ssh_connecting",
          target: stripSshUrlPassword(input.sshTarget).slice(0, 4096),
        };
        existing.localPrompt = captureLocalPrompt(existing.inspectionTail);
        existing.inspectionTail = "";
        existing.sshReconnectArgs = resolveRegisteredSshReconnectArgs(input);
      } else {
        existing.connectionKind = input.connectionKind;
      }
      const summary = toConversationTerminalSummary(input.sessionId, existing, "active", null);
      this.transcriptStore?.saveRecord(summary);
      return summary;
    }
    const ownedTerminal: OwnedTerminal = {
      connectionKind: input.sshTarget !== undefined && input.sshTarget.length > 0 ? "ssh" : input.connectionKind,
      conversationId: input.conversationId,
      context: { kind: "local" },
      inspectionCursor: 0,
      inspectionTail: "",
      localPrompt: null,
      pendingSshExit: false,
      presentation: input.presentation,
      projectId: input.projectId,
      resolvedName: input.name,
      shellLabel: input.shellLabel,
      snapshotTail: "",
      snapshotTruncated: false,
      sshReconnectArgs: null,
      startedAt: new Date().toISOString(),
    };
    const shouldBackfill = !this.sessionOwners.has(input.sessionId);
    try {
      this.refreshTerminalContext(input.sessionId, ownedTerminal);
      if (shouldBackfill && this.transcriptStore !== null && ownedTerminal.snapshotTail.length > 0) {
        this.transcriptStore.append(input.conversationId, input.sessionId, ownedTerminal.snapshotTail);
      }
    } catch { /* Best-effort initial transcript capture. */ }
    if (input.sshTarget !== undefined && input.sshTarget.length > 0) {
      ownedTerminal.context = {
        kind: "ssh_connecting",
        target: stripSshUrlPassword(input.sshTarget).slice(0, 4096),
      };
      ownedTerminal.localPrompt = captureLocalPrompt(ownedTerminal.inspectionTail);
      ownedTerminal.inspectionTail = "";
      ownedTerminal.sshReconnectArgs = resolveRegisteredSshReconnectArgs(input);
    }
    this.terminals.set(input.sessionId, ownedTerminal);
    this.sessionOwners.set(input.sessionId, input.conversationId);
    const summary = toConversationTerminalSummary(input.sessionId, ownedTerminal, "active", null);
    this.transcriptStore?.saveRecord(summary);
    return summary;
  }

  public stopConversationTerminal(conversationIds: readonly string[], terminalId: string): void {
    const terminal = this.terminals.get(terminalId);
    if (terminal === undefined || !conversationIds.includes(terminal.conversationId)) {
      throw new TerminalSessionUnavailableError();
    }
    this.closeTerminal(terminal.conversationId, terminalId, terminal.projectId);
  }

  private listTerminals(conversationId: string, projectId: string): ToolExecution {
    const terminals = [];
    for (const [terminalId, terminal] of this.terminals) {
      if (!this.terminalSessions.isActive({ sessionId: terminalId })) {
        this.archiveTerminal(terminalId, terminal, endedTerminalState(terminal));
        this.terminals.delete(terminalId);
        continue;
      }
      if (terminal.conversationId !== conversationId || terminal.projectId !== projectId) continue;
      this.refreshTerminalContext(terminalId, terminal);
      terminals.push({
        resolvedName: terminal.resolvedName,
        shellLabel: terminal.shellLabel,
        terminalId,
        terminalContext: terminal.context,
        ...(terminal.presentation === "inline" ? { presentation: "inline" } : {}),
      });
    }
    return {
      content: JSON.stringify({ ok: true, value: { terminals } }),
      isError: false,
      kind: "completed",
    };
  }

  private prepareCloseTerminal(input: {
    conversationId: string;
    operationOwner: ProjectOperationOwner;
    projectId: string;
    signal: AbortSignal;
  }, arguments_: z.infer<typeof terminalReferenceArgumentsSchema>): ToolExecution {
    this.requireOwnedTerminal(input.conversationId, input.projectId, arguments_.terminalId);
    return {
      action: {
        execute: () => this.projectOperations.executeApprovedCommandAction(
          `close_terminal:${arguments_.terminalId}`,
          input.projectId,
          input.signal,
          input.operationOwner,
          () => Promise.resolve(this.closeTerminal(input.conversationId, arguments_.terminalId, input.projectId)),
        ),
        pattern: `close_terminal:${arguments_.terminalId}`,
        permissionTool: "run_command",
        rejectionMessage: "The user rejected closing this persistent terminal.",
        rejectionValue: { status: "rejected", terminalId: arguments_.terminalId },
      },
      content: JSON.stringify({
        ok: true,
        value: { status: "awaiting_approval", terminalId: arguments_.terminalId },
      }),
      isError: false,
      kind: "approved_action",
    };
  }

  private closeTerminal(conversationId: string, terminalId: string, projectId: string): ToolExecutionResult {
    const terminal = this.requireOwnedTerminal(conversationId, projectId, terminalId);
    try { this.refreshTerminalContext(terminalId, terminal); } catch { /* Best-effort snapshot before close. */ }
    this.archiveTerminal(terminalId, terminal, "closed");
    this.terminalSessions.close({ sessionId: terminalId });
    if (terminal.presentation === "sidebar") this.terminalTabs.close({ conversationId, sessionId: terminalId });
    this.terminals.delete(terminalId);
    return {
      content: JSON.stringify({ ok: true, value: { closed: true, terminalId } }),
      isError: false,
      kind: "completed",
    };
  }

  private requireOwnedTerminal(
    conversationId: string,
    projectId: string,
    terminalId: string,
  ): OwnedTerminal {
    const terminal = this.terminals.get(terminalId);
    if (terminal === undefined || terminal.conversationId !== conversationId || terminal.projectId !== projectId) {
      throw new TerminalSessionUnavailableError();
    }
    if (!this.terminalSessions.isActive({ sessionId: terminalId })) {
      this.archiveTerminal(terminalId, terminal, endedTerminalState(terminal));
      this.terminals.delete(terminalId);
      throw new TerminalSessionUnavailableError();
    }
    return terminal;
  }

  private assertTerminalContext(
    terminal: OwnedTerminal,
    arguments_: z.infer<typeof executeTerminalCommandArgumentsSchema>,
  ): void {
    const sshInvocation = parseSshInvocation(arguments_.command);
    // Never let a nested SSH command circumvent its explicitly requested remote context.
    if (arguments_.expectedContext === "ssh" && terminal.context.kind !== "ssh_connected") {
      throw new TerminalContextMismatchError(terminal.context);
    }
    if (arguments_.expectedContext === "local" &&
      (terminal.context.kind === "ssh_connected" || terminal.context.kind === "ssh_connecting")) {
      throw new TerminalContextMismatchError(terminal.context);
    }
    if (sshInvocation !== null) {
      if (terminal.context.kind === "ssh_connecting") throw new TerminalContextMismatchError(terminal.context);
      return;
    }
    if (
      arguments_.expectedContext === undefined
      && terminal.context.kind === "ssh_disconnected"
    ) {
      throw new TerminalContextMismatchError(terminal.context);
    }
  }

  private refreshTerminalContext(terminalId: string, terminal: OwnedTerminal): void {
    for (let index = 0; index < 8; index += 1) {
      const output = this.terminalSessions.readOutput({
        afterCursor: terminal.inspectionCursor,
        maxChars: 65_536,
        sessionId: terminalId,
      });
      terminal.inspectionCursor = output.nextCursor;
      if (output.data.length > 0) {
        const combined = terminal.snapshotTail + output.data;
        if (combined.length > MAX_TERMINAL_SNAPSHOT_CHARS) {
          terminal.snapshotTail = combined.slice(-MAX_TERMINAL_SNAPSHOT_CHARS);
          terminal.snapshotTruncated = true;
        } else {
          terminal.snapshotTail = combined;
        }
      }
      if (output.truncated) terminal.snapshotTruncated = true;
      updateTerminalContextFromOutput(terminal, output.data);
      if (!output.truncated || output.data.length === 0) return;
    }
  }

  private async waitForTerminalOutputSmart(
    terminalId: string,
    startCursor: number,
    timeoutMs: number,
    signal: AbortSignal,
  ): Promise<void> {
    if (timeoutMs <= 0) return;
    const startedAt = Date.now();
    const deadline = startedAt + timeoutMs;
    let lastCursor = startCursor;
    let lastOutputAt: number | null = null;
    while (true) {
      const remaining = deadline - Date.now();
      if (remaining <= 0) return;
      await waitForTerminalOutput(Math.min(OUTPUT_POLL_INTERVAL_MS, remaining), signal);
      try {
        const probe = this.terminalSessions.readOutput({
          afterCursor: lastCursor,
          maxChars: 65_536,
          sessionId: terminalId,
        });
        if (probe.nextCursor > lastCursor) {
          lastCursor = probe.nextCursor;
          lastOutputAt = Date.now();
        } else if (lastOutputAt !== null && Date.now() - lastOutputAt >= OUTPUT_QUIET_SETTLE_MS) {
          return;
        }
      } catch (error) {
        if (error instanceof TerminalSessionUnavailableError) return;
        throw error;
      }
    }
  }

  private archiveTerminal(terminalId: string, terminal: OwnedTerminal, state: "closed" | "disconnected"): void {
    const snapshot = terminal.snapshotTail;
    const summary = toConversationTerminalSummary(terminalId, terminal, state, new Date().toISOString());
    this.sessionOwners.set(terminalId, terminal.conversationId);
    this.archivedTerminals.delete(terminalId);
    this.archivedTerminals.set(terminalId, {
      summary,
      snapshot,
      truncated: terminal.snapshotTruncated,
    });
    this.transcriptStore?.saveRecord(summary);
    void this.transcriptStore?.flush(terminal.conversationId, terminalId);
    const ownedIds = [...this.archivedTerminals.entries()]
      .filter(([, entry]) => entry.summary.conversationId === terminal.conversationId)
      .map(([id]) => id);
    while (ownedIds.length > MAX_TERMINAL_HISTORY_PER_CONVERSATION) {
      const oldest = ownedIds.shift();
      if (oldest !== undefined) this.archivedTerminals.delete(oldest);
    }
    while (this.archivedTerminals.size > MAX_ARCHIVED_TERMINALS_GLOBAL) {
      const oldestKey = this.archivedTerminals.keys().next().value;
      if (oldestKey === undefined) break;
      this.archivedTerminals.delete(oldestKey);
    }
  }
}

function endedTerminalState(terminal: OwnedTerminal): "closed" | "disconnected" {
  return terminal.connectionKind === "ssh" && terminal.context.kind !== "local" ? "disconnected" : "closed";
}

function toConversationTerminalSummary(
  terminalId: string,
  terminal: OwnedTerminal,
  state: ConversationTerminal["state"],
  endedAt: string | null,
): ConversationTerminal {
  return {
    conversationId: terminal.conversationId,
    projectId: terminal.projectId,
    terminalId,
    name: terminal.resolvedName,
    presentation: terminal.presentation,
    shellLabel: terminal.shellLabel,
    startedAt: terminal.startedAt,
    state,
    endedAt,
    connectionKind: terminal.connectionKind,
    context: terminal.context.kind === "local" ? terminal.context : {
      kind: terminal.context.kind,
      target: stripSshUrlPassword(terminal.context.target).slice(0, 4096),
    },
    ...(terminal.sshReconnectArgs === null ? {} : { sshReconnectArgs: terminal.sshReconnectArgs }),
  };
}

function resolveRegisteredSshReconnectArgs(input: {
  sshTarget?: string | undefined;
  sshReconnectArgs?: readonly string[] | undefined;
}): string[] | null {
  if (input.sshReconnectArgs !== undefined) {
    const sanitized = sanitizeSshReconnectArgs(input.sshReconnectArgs);
    if (sanitized === null) throw new Error("SSH reconnect arguments are invalid.");
    return sanitized;
  }
  if (input.sshTarget === undefined || input.sshTarget.length === 0) return null;
  return sanitizeSshReconnectArgs(["ssh", stripSshUrlPassword(input.sshTarget)]);
}

function detectConnectionKind(command: string): ConversationTerminal["connectionKind"] | null {
  const trimmed = command.trim();
  if (!trimmed) return null;
  if (/^(?:ssh|sftp)(?:\.exe)?\b|\bplink(?:\.exe)?\s+[^|;&]*-ssh\b/iu.test(trimmed)) return "ssh";
  if (/^telnet(?:\.exe)?\b|\bplink(?:\.exe)?\s+[^|;&]*-telnet\b/iu.test(trimmed)) return "telnet";
  if (/^(?:picocom|minicom|socat)\b|^screen\s+\/dev\/tty(?:USB|ACM|S)\d*\b|^cu\s+[^|;&]*-l\s+\/dev\/tty(?:USB|ACM|S)\d*\b|^stty\s+[^|;&]*(?:-F|--file)\s+\/dev\/tty(?:USB|ACM|S)\d*\b|^mode\s+COM\d+\b|^python(?:3|\.exe)?\s+-m\s+serial\.tools\.miniterm\b|\bplink(?:\.exe)?\s+[^|;&]*-serial\b/iu.test(trimmed)) return "serial";
  if (/^(?:python(?:3|\.exe)?|node(?:\.exe)?|psql|mysql|redis-cli|sqlite3)(?:\s*)$/iu.test(trimmed)) return "repl";
  return null;
}

function terminalToolErrorContent(error: unknown, toolName: string): string {
  return error instanceof TerminalContextMismatchError
    ? toolErrorContent(error, `tool:${toolName}`, {
        code: "TERMINAL_CONTEXT_MISMATCH",
        recovery: {
          action: "reconnect_ssh",
          instruction: error.delivery === "not_sent"
            ? "这条命令尚未写入终端。PTY 仍在运行，但其中的 SSH 子会话没有连接。先发送不带远程命令的交互式 ssh user@host，完成认证并读取到 terminalContext.kind=ssh_connected；随后用 expectedContext=ssh 重试远程命令。"
            : "这条命令已经写入终端后才检测到 SSH 断开，远端是否执行未知。先重新连接并检查远端实际状态；只有确认未执行时才重新发送，不要盲目重试副作用命令。",
          retryable: true,
        },
        value: {
          delivery: error.delivery,
          sent: error.delivery === "unknown",
          terminalContext: error.context,
        },
      })
    : error instanceof WorkspaceTerminalTabOpenError
    ? toolErrorContent(error, `tool:${toolName}`, {
        code: "TERMINAL_TAB_UNAVAILABLE",
        recovery: {
          action: "recreate_terminal",
          instruction: "终端标签尚未打开，也未发送 SSH 命令。确认当前对话可见且终端可用后再创建。用户明确要求侧边终端时，不得静默改用后台命令或屏幕控制。",
          retryable: error.reason !== "workspace_mismatch",
        },
        value: { reason: error.reason, opened: false, sent: false },
      })
    : error instanceof TerminalSessionUnavailableError
    ? toolErrorContent(error, `tool:${toolName}`, {
        code: "TERMINAL_UNAVAILABLE",
        recovery: {
          action: "recreate_terminal",
          instruction: "这个 terminalId 已失效。先调用 terminal_control action=list 查找当前对话的活动终端；没有可用终端时调用 action=create，再使用返回的新 terminalId 重试。不要继续重试旧 ID。",
          retryable: true,
        },
      })
    : toolErrorContent(error, `tool:${toolName}`);
}

function waitForTerminalOutput(timeoutMs: number, signal: AbortSignal): Promise<void> {
  if (timeoutMs === 0) return Promise.resolve();
  if (signal.aborted) return Promise.reject(createAbortError(signal));
  return new Promise((resolve, reject) => {
    const timeout = setTimeout(() => {
      signal.removeEventListener("abort", onAbort);
      resolve();
    }, timeoutMs);
    const onAbort = (): void => {
      clearTimeout(timeout);
      reject(createAbortError(signal));
    };
    signal.addEventListener("abort", onAbort, { once: true });
  });
}
