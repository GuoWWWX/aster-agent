import { z } from "zod";
import {
  conversationTaskStatusSchema,
  type ConversationTaskList,
} from "@agent/protocol";

import type { ModelToolDefinition } from "@agent/core";
import { modelToolParameters, parseToolArguments } from "@agent/core";
import { AgentDatabase } from "../storage/agent-database.js";
import { toolErrorContent } from "@agent/core";
import type { ToolExecutionPolicy } from "../tools/tool-execution-policy.js";

export const UPDATE_TASK_LIST_TOOL_NAME = "update_task_list";
export const CLOSE_TASK_LIST_TOOL_NAME = "close_task_list";

const taskListToolNames = new Set([
  UPDATE_TASK_LIST_TOOL_NAME,
  CLOSE_TASK_LIST_TOOL_NAME
]);

const EMPTY_NOTE_PLACEHOLDER_PATTERN = /^(无|暂无|无备注|无需备注|无说明|略|none|n\/a|null|-+|—+)$/iu;

function normalizeComparableStepText(value: string): string {
  return value.replace(/\s+/gu, " ").trim().replace(/[.。!！:：;；]+$/gu, "").trim();
}

function normalizeTaskDescription(
  title: string,
  description: string | null | undefined,
): string | null {
  if (description == null) return null;
  const trimmed = description.trim();
  if (trimmed.length === 0) return null;
  if (EMPTY_NOTE_PLACEHOLDER_PATTERN.test(trimmed)) return null;
  if (normalizeComparableStepText(trimmed) === normalizeComparableStepText(title)) return null;
  return trimmed;
}

const taskListUpdateSchema = z
  .object({
    close: z.boolean().optional().describe("When all steps are completed, set true in this final update to close the checklist in the same call. Omit while work remains."),
    tasks: z.array(
      z.object({
        title: z.string().trim().min(1).max(300).describe(
          "Self-contained, concise step title. Most steps need only title and status."
        ),
        status: conversationTaskStatusSchema
          .describe("Step status. Use running for every step currently being handled, including independent work progressing concurrently. Use blocked with a reason when external input is required, or failed with a reason when work cannot continue."),
        reason: z.string().trim().min(1).max(600).nullable().optional().describe(
          "Short reason when the step is blocked or failed. Omit it for other statuses."
        ),
        description: z.string().max(2000).nullable().optional().describe(
          "For complex steps include concise acceptance criteria. When executing a Markdown plan, start with the exact workspace link [plan](docs/plan.md#L12-L26) using real path and inclusive lines. Omit for routine steps. Omission preserves notes on the same step; null clears them."
        ),
      }).strict()
    ).min(1).max(20).describe("Resubmit all steps. One real step is enough for an explicitly requested checklist; never invent filler.")
  })
  .strict()
  .superRefine((value, context) => {
    if (value.close && value.tasks.some(task => task.status !== "completed")) context.addIssue({
      code: "custom", path: ["close"], message: "Only close a checklist when every submitted step is completed.",
    });
    value.tasks.forEach((task, index) => {
      const requiresReason = task.status === "blocked" || task.status === "failed";
      if (requiresReason && task.reason == null) {
        context.addIssue({
          code: "custom",
          message: "Blocked and failed tasks require a short reason.",
          path: ["tasks", index, "reason"]
        });
      }
      if (!requiresReason && task.reason != null) {
        context.addIssue({
          code: "custom",
          message: "Only blocked and failed tasks may include a reason.",
          path: ["tasks", index, "reason"]
        });
      }
    });
  });

const closeTaskListSchema = z.object({}).strict();

export type TaskListToolExecution = {
  changed: boolean;
  content: string;
  isError: boolean;
  kind: "completed";
  taskList: ConversationTaskList | null;
};

export function isTaskListToolName(value: string): boolean {
  return taskListToolNames.has(value);
}

function resultContent(taskList: ConversationTaskList | null, changed: boolean): string {
  return JSON.stringify({
    ok: true,
    value: taskList === null
      ? { status: "closed" }
      : changed ? { status: "updated", taskCount: taskList.tasks.length }
        : { status: "unchanged", taskCount: taskList.tasks.length,
          message: "待办清单没有变化，无需再次提交。继续当前实际工作；若已回答或正在等待，本轮可直接结束，不要重复更新无关步骤。" },
  });
}

/**
 * The task list is metadata only: it is model-controlled but never grants
 * filesystem or command access, so it can run in every conversation type.
 */
export class TaskListTool {
  public constructor(private readonly database: AgentDatabase) {}

  public getDefinitions(): ModelToolDefinition[] {
    const taskListParameters = modelToolParameters(taskListUpdateSchema);

    return [
      {
        description: [
          "Create or update this conversation's local execution checklist (to-do list) above its input for complex work or whenever the user asks for a checklist, including a single step. This does not create or update persistent task records in the conversation header.",
          "Send one complete list combining every currently known step change (for example, finish the previous step and start the next together). Default to title-only steps: omit description for simple or routine steps and never restate the title in description. Split an existing plan into verifiable steps with file ranges in description. For complex work note constraints and acceptance checks. Before completing each step, compare actual results to the cited lines (read_file if missing or stale); fix and recheck gaps or report a blocker. Do not submit separate updates per step or bookkeeping-only transitions. Set close=true with all steps completed to finish and close in one call; no separate close_task_list is needed. Multiple tasks may be running at once. Blocked and failed tasks require a short reason."
        ].join(" "),
        name: UPDATE_TASK_LIST_TOOL_NAME,
        parameters: taskListParameters
      },
      {
        description: "Close the local execution checklist after all its steps are completed and before giving the final answer. This does not remove or complete persistent task records in the conversation header.",
        name: CLOSE_TASK_LIST_TOOL_NAME,
        parameters: modelToolParameters(closeTaskListSchema)
      }
    ];
  }

  public getExecutionPolicy(toolName: string): ToolExecutionPolicy {
    if (!taskListToolNames.has(toolName)) throw new Error(`Unknown task list tool: ${toolName}`);
    return { kind: "serial" };
  }

  public execute(
    toolName: string,
    rawArguments: string,
    conversationId: string
  ): TaskListToolExecution {
    try {
      const parsedArguments = parseToolArguments(rawArguments);
      const { taskList, changed } = this.executeTaskListOperation(toolName, parsedArguments, conversationId);
      return { content: resultContent(taskList, changed), changed, isError: false, kind: "completed", taskList };
    } catch (error) {
      return {
        content: toolErrorContent(error, `tool:${toolName}`),
        changed: false,
        isError: true,
        kind: "completed",
        taskList: null
      };
    }
  }

  private executeTaskListOperation(
    toolName: string,
    rawArguments: unknown,
    conversationId: string
  ): { taskList: ConversationTaskList | null; changed: boolean } {
    switch (toolName) {
      case UPDATE_TASK_LIST_TOOL_NAME: {
        const input = taskListUpdateSchema.parse(rawArguments);
        const previous = this.database.getTaskList(conversationId);
        if (input.close) {
          if (previous !== null) this.database.closeTaskList(conversationId);
          return { taskList: null, changed: previous !== null };
        }
        const normalizedTasks = input.tasks.map((task, index) => ({
          // Match the same identity rule as saveActiveTaskList. A status-only
          // update must not silently drop a plan link or its acceptance notes.
          description: task.description === undefined && previous?.tasks[index]?.title === task.title
            ? previous.tasks[index].description
            : normalizeTaskDescription(task.title, task.description),
          reason: task.reason ?? null,
          status: task.status,
          title: task.title,
        }));
        if (previous?.tasks.length === normalizedTasks.length && normalizedTasks.every((task, index) => {
          const old = previous.tasks[index]!;
          return old.title === task.title
            && old.status === task.status
            && old.reason === task.reason
            && old.description === task.description;
        })) return { taskList: previous, changed: false };
        return { taskList: this.database.updateTaskList(conversationId, normalizedTasks), changed: true };
      }
      case CLOSE_TASK_LIST_TOOL_NAME:
        closeTaskListSchema.parse(rawArguments);
        this.database.closeTaskList(conversationId);
        return { taskList: null, changed: true };
      default:
        throw new Error(`Unknown task list tool: ${toolName}`);
    }
  }
}
