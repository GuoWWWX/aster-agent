import { z } from "zod";
import {
  agentAvatarIconSchema,
  isChatModel,
  isReasoningOptionEnabled,
  isRecord,
  type AgentAvatarIcon,
  type ModelRuntimeStatus,
} from "@agent/protocol";
import {
  delegationModelSelectionFields,
  extractDelegationModelOverride,
  validateDelegationModelSelection,
  type DelegationModelOverride,
} from "./delegation-model-selection.js";

import { toolErrorContent } from "@agent/core";
import type { ModelToolDefinition } from "@agent/core";
import { modelToolParameters, parseToolArguments } from "@agent/core";
import {
  AgentDatabase,
  type SubagentTask,
} from "../storage/agent-database.js";
import type { ToolExecutionPolicy } from "../tools/tool-execution-policy.js";

const SPAWN_SUBAGENT_TOOL_NAME = "spawn_subagent";
const LIST_MODELS_TOOL_NAME = "list_models";
const LIST_SUBAGENTS_TOOL_NAME = "list_subagents";
const WAIT_FOR_SUBAGENTS_TOOL_NAME = "wait_for_subagents";
const END_SUBAGENT_TOOL_NAME = "end_subagent";
const toolNames = new Set([
  SPAWN_SUBAGENT_TOOL_NAME,
  LIST_MODELS_TOOL_NAME,
  LIST_SUBAGENTS_TOOL_NAME,
  WAIT_FOR_SUBAGENTS_TOOL_NAME,
  END_SUBAGENT_TOOL_NAME,
]);

const spawnArgumentsSchema = z.object({
  taskContextId: z.string().uuid().optional().describe("Assign this child one persistent goal by ID when working on multiple goals or a follow-up. Omit for untracked work."),
  agentId: z.string().trim().min(1).max(80).optional()
    .describe("Optional configured Agent or current team-member ID."),
  icon: agentAvatarIconSchema.optional()
    .describe("Optional dedicated avatar icon. Use only a stable icon ID declared by this schema."),
  ...delegationModelSelectionFields,
  name: z.string().trim().min(1).max(80).optional()
    .describe("Optional short Subagent name shown in the conversation tree and tool results."),
  projectId: z.string().uuid().optional()
    .describe("Optional local project UUID when delegating work to a specific local project from a global companion conversation."),
  task: z.string().trim().min(1).max(20_000)
    .describe("Independent, bounded, and verifiable task. The child does not inherit parent history: include relevant user constraints, environment facts, file ownership, dependencies, and acceptance criteria."),
}).strict().superRefine(validateDelegationModelSelection);
const emptyArgumentsSchema = z.object({}).strict();
const endArgumentsSchema = z.object({
  conversationId: z.string().uuid()
    .describe("Child conversation UUID returned by spawn_subagent."),
}).strict();
const waitArgumentsSchema = z.object({
  taskIds: z.array(z.string().uuid()).min(1).max(32)
    .refine((ids) => new Set(ids).size === ids.length, "Task identifiers must be unique.")
    .describe("Unique task UUIDs returned by spawn_subagent."),
  timeoutMs: z.number().int().min(1_000).max(600_000).optional()
    .describe("Optional maximum wait. Omit to wait until the condition is met. Timeout does not stop Subagents; cancellation, missing execution and stalled progress release the wait."),
  waitFor: z.enum(["any", "all"]).default("any")
    .describe("Use any to wait for one task to finish, or all to wait for every task."),
}).strict();

function omitUnsupportedSpawnIcon(value: unknown): unknown {
  if (!isRecord(value) || value.icon === undefined) return value;
  if (agentAvatarIconSchema.safeParse(value.icon).success) return value;
  const normalized = { ...value };
  delete normalized.icon;
  return normalized;
}

type SubagentToolExecution = {
  content: string;
  isError: boolean;
  kind: "completed";
};

type TaskWaiter = {
  parentConversationId: string;
  check: () => void;
  interrupt: () => void;
};

type WaitResult = { status: "ready" | "timeout" | "interrupted"; tasks: SubagentTask[];
  reason?: "execution_unavailable" | "no_progress" | "new_input" };

function isTerminal(task: SubagentTask): boolean {
  return task.status === "completed"
    || task.status === "failed"
    || task.status === "cancelled"
    || task.status === "ended";
}

function success(value: unknown): SubagentToolExecution {
  return {
    content: JSON.stringify({ ok: true, value }),
    isError: false,
    kind: "completed",
  };
}

function boundedText(value: string | null, limit: number): string | null {
  if (value === null || value.length <= limit) return value;
  return `${value.slice(0, limit - 16)}\n[Content truncated]`;
}

function toToolTask(database: AgentDatabase, task: SubagentTask, frozen = false): Record<string, unknown> {
  if (!database.hasConversation(task.childConversationId)) return {
    id: task.id, childConversationId: task.childConversationId, runId: task.targetRunId,
    name: task.title, status: "deleted", result: null, error: "子对话已删除。",
  };
  const conversation = database.getConversation(task.childConversationId);
  return {
    avatarIcon: conversation.avatarIcon ?? null,
    childConversationId: task.childConversationId,
    completedAt: task.completedAt,
    createdAt: task.createdAt,
    error: boundedText(task.error, 4_000),
    id: task.id,
    runId: task.targetRunId,
    lastRunStatus: frozen ? task.status : conversation.lastRunStatus,
    lifecycleStatus: task.status === "ended"
      ? "ended"
      : (frozen ? isTerminal(task) : conversation.activeRunId === null)
        ? "completed"
        : "working",
    name: task.title,
    result: boundedText(task.result, 8_000),
    status: task.status,
    task: boundedText(task.task, 2_000),
    title: task.title,
    updatedAt: task.updatedAt,
  };
}

export function isSubagentToolName(name: string): boolean {
  return toolNames.has(name);
}

export class SubagentTool {
  private readonly waiters = new Set<TaskWaiter>();

  public constructor(
    private readonly database: AgentDatabase,
    private readonly getModelStatus?: () => ModelRuntimeStatus,
    private readonly isRunActive?: (runId: string) => boolean,
  ) {}

  public getListModelsDefinition(): ModelToolDefinition {
    return {
      description: "List configured model providers, models, enabled reasoning options, and recent health timestamps. Results prefer models that succeeded most recently. Use this before explicitly selecting another model or reasoning option for spawn_subagent, send_agent_message, post_team_message, or submit_team_work_item.",
      name: LIST_MODELS_TOOL_NAME,
      parameters: modelToolParameters(emptyArgumentsSchema),
    };
  }

  public getSubagentDefinitions(): ModelToolDefinition[] {
    return [
      {
        description: "Start an independent reusable Subagent with one bounded first task. By default it inherits the parent conversation's model and reasoning; pass reasoning alone to adjust reasoning on the inherited model, or call list_models and pass providerId, modelId, and optional reasoning to pick another model. Give it a short name. Usually omit icon so the app generates a stable identity; only pass an exact value from the declared enum when a specific icon matters. An unsupported optional icon is ignored instead of blocking creation. You may also select a configured Agent or team member with agentId. The tool returns immediately; use wait_for_subagents only when the current work depends on its result. When delegating multiple independent subtasks, emit all spawn_subagent calls together in one single turn so they start concurrently, then call wait_for_subagents once with all taskIds if you need their results. After a run completes, use send_agent_message with its childConversationId for follow-up work in the same context, or end_subagent when no follow-up is needed. Its concise completion receipt is delivered privately and automatically for the parent to synthesize; supporting detail remains in the child conversation. Do not list or read the child merely to retrieve a normal completion result.",
        name: SPAWN_SUBAGENT_TOOL_NAME,
        parameters: modelToolParameters(spawnArgumentsSchema),
      },
      {
        description: "List Subagents created by this conversation and inspect their lifecycle status: working, completed and reusable, or explicitly ended. Normal completion already delivers the final result automatically, so do not poll this tool merely to retrieve it.",
        name: LIST_SUBAGENTS_TOOL_NAME,
        parameters: modelToolParameters(emptyArgumentsSchema),
      },
      {
        description: "Wait for any or all selected Subagent tasks. Use this only when their result blocks the current work. A timeout is not a failure; the Subagents continue in the background and completion will still reactivate this conversation.",
        name: WAIT_FOR_SUBAGENTS_TOOL_NAME,
        parameters: modelToolParameters(waitArgumentsSchema),
      },
      {
        description: "End one completed Subagent after its work is accepted and no follow-up is needed. Ending makes that Subagent conversation read-only but does not delete its history or workspace files. A running Subagent cannot be ended; only the user can delete a Subagent from the UI.",
        name: END_SUBAGENT_TOOL_NAME,
        parameters: modelToolParameters(endArgumentsSchema),
      },
    ];
  }

  public getDefinitions(): ModelToolDefinition[] {
    const [spawnDefinition, ...rest] = this.getSubagentDefinitions();
    return [spawnDefinition!, this.getListModelsDefinition(), ...rest];
  }

  public getExecutionPolicy(toolName: string): ToolExecutionPolicy {
    switch (toolName) {
      case LIST_SUBAGENTS_TOOL_NAME:
      case LIST_MODELS_TOOL_NAME:
        return { group: "read", kind: "parallel" };
      case SPAWN_SUBAGENT_TOOL_NAME:
      case WAIT_FOR_SUBAGENTS_TOOL_NAME:
      case END_SUBAGENT_TOOL_NAME:
        return { kind: "serial" };
      default:
        throw new Error(`Unknown Subagent tool: ${toolName}`);
    }
  }

  public async execute(input: {
    arguments: string;
    conversationId: string;
    end: (childConversationId: string) => SubagentTask;
    onResultMessagesRead?: (messageIds: readonly string[]) => void;
    signal: AbortSignal;
    spawn: (
      task: string,
      name: string | undefined,
      icon: AgentAvatarIcon | undefined,
      agentId: string | undefined,
      modelOverride: DelegationModelOverride | undefined,
      projectId: string | undefined,
      taskContextId?: string,
    ) => SubagentTask | Promise<SubagentTask>;
    toolName: string;
  }): Promise<SubagentToolExecution> {
    try {
      const argumentsValue = parseToolArguments(input.arguments);
      switch (input.toolName) {
        case SPAWN_SUBAGENT_TOOL_NAME: {
          const parsed = spawnArgumentsSchema.parse(omitUnsupportedSpawnIcon(argumentsValue));
          return success({
            task: toToolTask(this.database, await input.spawn(
              parsed.task,
              parsed.name,
              parsed.icon,
              parsed.agentId,
              extractDelegationModelOverride(parsed),
              parsed.projectId,
              parsed.taskContextId,
            )),
          });
        }
        case LIST_MODELS_TOOL_NAME: {
          emptyArgumentsSchema.parse(argumentsValue);
          const status = this.getModelStatus?.();
          if (status === undefined) throw new Error("The model catalog is unavailable.");
          const models = status.models.filter(isChatModel).sort((left, right) => {
            const statusOrder = { healthy: 0, unknown: 1, error: 2 } as const;
            const byStatus = statusOrder[left.connectionStatus] - statusOrder[right.connectionStatus];
            if (byStatus !== 0) return byStatus;
            return (right.lastSuccessfulAt ?? "").localeCompare(left.lastSuccessfulAt ?? "");
          });
          return success({
            defaultSelection: status.providerId === null || status.modelId === null
              ? null
              : { modelId: status.modelId, providerId: status.providerId },
            models: models.map((model) => ({
              connectionStatus: model.connectionStatus,
              connectionStatusUpdatedAt: model.connectionStatusUpdatedAt,
              displayName: model.displayName,
              lastSuccessfulAt: model.lastSuccessfulAt,
              modelId: model.modelId,
              providerApiFormat: model.providerApiFormat,
              providerId: model.providerId,
              providerName: model.providerName,
              reasoningOptions: model.reasoningOptions.filter(isReasoningOptionEnabled),
            })),
            recentSelection: status.recentSelection,
          });
        }
        case LIST_SUBAGENTS_TOOL_NAME:
          emptyArgumentsSchema.parse(argumentsValue);
          return success({
            tasks: this.database.listSubagentTasks(input.conversationId).slice(-50)
              .map((task) => toToolTask(this.database, task)),
          });
        case WAIT_FOR_SUBAGENTS_TOOL_NAME: {
          const parsed = waitArgumentsSchema.parse(argumentsValue);
          const result = await this.waitForTasks({
            ...parsed,
            onResultMessagesRead: input.onResultMessagesRead,
            parentConversationId: input.conversationId,
            signal: input.signal,
          });
          return success({
            status: result.status,
            ...(result.reason === undefined ? {} : { reason: result.reason }),
            tasks: result.tasks.map((task) => toToolTask(this.database, task, true)),
          });
        }
        case END_SUBAGENT_TOOL_NAME: {
          const parsed = endArgumentsSchema.parse(argumentsValue);
          return success({ task: toToolTask(this.database, input.end(parsed.conversationId)) });
        }
        default:
          throw new Error(`Unknown Subagent tool: ${input.toolName}`);
      }
    } catch (error) {
      if (input.signal.aborted) throw error;
      return {
        content: toolErrorContent(error, `tool:${input.toolName}`),
        isError: true,
        kind: "completed",
      };
    }
  }

  public notifyTaskCompleted(task: SubagentTask): void {
    for (const waiter of [...this.waiters]) {
      if (waiter.parentConversationId === task.parentConversationId) waiter.check();
    }
  }

  public interruptWait(conversationId: string): void {
    for (const waiter of [...this.waiters]) if (waiter.parentConversationId === conversationId) waiter.interrupt();
  }

  private async waitForTasks(input: {
    onResultMessagesRead: ((messageIds: readonly string[]) => void) | undefined;
    parentConversationId: string;
    signal: AbortSignal;
    taskIds: string[];
    timeoutMs?: number | undefined;
    waitFor: "any" | "all";
  }): Promise<WaitResult> {
    const initial = this.readTasks(input.parentConversationId, input.taskIds).map((task) => {
      const run = this.database.getConversationRunOutcome(task.childConversationId);
      const sameRun = run === null || run.runId === task.targetRunId;
      return { ...task, targetRunId: run?.runId ?? task.targetRunId,
        status: run?.status ?? task.status, error: run?.error ?? (sameRun ? task.error : null),
        result: run?.result ?? (sameRun ? task.result : null),
        resultMessageId: sameRun ? task.resultMessageId : null };
    });
    const read = () => {
      const originals = new Map(this.database.listSubagentTasks(input.parentConversationId).map((task) => [task.id, task]));
      return initial.map((snapshot) => {
      if (!this.database.hasConversation(snapshot.childConversationId)) return { ...snapshot, status: "cancelled" as const, error: "子对话已删除。" };
      const run = this.database.getConversationRunOutcome(snapshot.childConversationId, snapshot.targetRunId ?? undefined);
      const original = originals.get(snapshot.id);
      if (run === null) return { ...snapshot, status: "cancelled" as const, error: "对应执行已不存在。" };
      return { ...snapshot, status: run.status, result: run.result ?? (original?.targetRunId === snapshot.targetRunId ? original.result : null),
        error: run.error, resultMessageId: original?.targetRunId === snapshot.targetRunId ? original.resultMessageId : null };
      });
    };
    if (this.isReady(initial, input.waitFor)) {
      this.markResultsRead(initial, input.onResultMessagesRead);
      return { status: "ready", tasks: initial };
    }
    if (input.signal.aborted) throw this.abortError(input.signal);
    if (this.database.getNextPendingMessageRecord(input.parentConversationId)?.message.deliveryMode === "steer") {
      this.markResultsRead(initial, input.onResultMessagesRead);
      return { status: "interrupted", reason: "new_input", tasks: initial };
    }

    return new Promise((resolve, reject) => {
      let settled = false;
      const cleanup = (): void => {
        if (timeout !== undefined) clearTimeout(timeout);
        clearInterval(watchdog);
        input.signal.removeEventListener("abort", onAbort);
        this.waiters.delete(waiter);
      };
      const finish = (value: WaitResult): void => {
        if (settled) return;
        settled = true;
        cleanup();
        try {
          this.markResultsRead(value.tasks, input.onResultMessagesRead);
          resolve(value);
        } catch (error) { reject(error instanceof Error ? error : new Error(String(error))); }
      };
      const onAbort = (): void => {
        if (settled) return;
        settled = true;
        cleanup();
        reject(this.abortError(input.signal));
      };
      const progress = new Map<string, { value: string; at: number }>();
      const check = () => {
        try {
          const tasks = read();
          if (this.isReady(tasks, input.waitFor)) { finish({ status: "ready", tasks }); return; }
          for (const task of tasks.filter((task) => !isTerminal(task))) {
            if (task.targetRunId === null) continue;
            const run = this.database.getConversationRunOutcome(task.childConversationId, task.targetRunId);
            if (run === null) continue;
            const previous = progress.get(task.targetRunId);
            if (previous === undefined || previous.value !== run.progress || run.awaitingApproval) {
              progress.set(task.targetRunId, { value: run.progress, at: Date.now() });
            }
            const unavailable = this.isRunActive !== undefined && !this.isRunActive(task.targetRunId);
            if (unavailable || (!run.awaitingApproval && previous?.value === run.progress && Date.now() - previous.at >= 300_000)) {
              finish({ status: "interrupted", tasks, reason: unavailable ? "execution_unavailable" : "no_progress" }); return;
            }
          }
        } catch (error) { cleanup(); reject(error instanceof Error ? error : new Error(String(error))); }
      };
      const release = (status: "interrupted" | "timeout") => {
        try { finish({ status, tasks: read(), ...(status === "interrupted" ? { reason: "new_input" as const } : {}) }); }
        catch (error) { cleanup(); reject(error instanceof Error ? error : new Error(String(error))); }
      };
      const waiter: TaskWaiter = { parentConversationId: input.parentConversationId, check,
        interrupt: () => release("interrupted") };
      const timeout = input.timeoutMs === undefined ? undefined : setTimeout(() => release("timeout"), input.timeoutMs);
      const watchdog = setInterval(check, 1_000);
      watchdog.unref();
      this.waiters.add(waiter);
      input.signal.addEventListener("abort", onAbort, { once: true });
      check();
    });
  }

  private readTasks(parentConversationId: string, taskIds: readonly string[]): SubagentTask[] {
    return taskIds.map((taskId) => {
      const task = this.database.getSubagentTask(taskId);
      if (task.parentConversationId !== parentConversationId) {
        throw new Error("A conversation can only wait for its own Subagent tasks.");
      }
      return task;
    });
  }

  private isReady(tasks: readonly SubagentTask[], waitFor: "any" | "all"): boolean {
    return waitFor === "all" ? tasks.every(isTerminal) : tasks.some(isTerminal);
  }

  private markResultsRead(
    tasks: readonly SubagentTask[],
    onResultMessagesRead: ((messageIds: readonly string[]) => void) | undefined,
  ): void {
    const finished = tasks.filter(isTerminal);
    const parentId = finished[0]?.parentConversationId;
    const receipts = parentId === undefined ? [] : this.database.listUnreadAgentMessages(parentId).filter((message) =>
      (message.messageType === "task_result" || message.messageType === "agent_result")
      && finished.some((task) => task.childConversationId === message.senderConversationId && task.targetRunId === message.runId));
    const messageIds = [...new Set([...finished.flatMap((task) => task.resultMessageId === null ? [] : [task.resultMessageId]),
      ...receipts.map((message) => message.id)])];
    if (messageIds.length === 0) return;
    if (onResultMessagesRead !== undefined) {
      for (let offset = 0; offset < messageIds.length; offset += 50) onResultMessagesRead(messageIds.slice(offset, offset + 50));
    }
    else this.database.markAgentMessagesRead(messageIds);
  }

  private abortError(signal: AbortSignal): Error {
    return signal.reason instanceof Error
      ? signal.reason
      : new DOMException("The operation was aborted.", "AbortError");
  }
}
