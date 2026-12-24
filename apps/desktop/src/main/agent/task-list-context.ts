import {
  CONTEXT_MESSAGE_OVERHEAD_TOKENS,
  estimateContextTokens,
  type ConversationTaskList,
} from "@agent/protocol";

import type { ModelMessage } from "@agent/core";

const MAX_CONTEXT_TASK_TITLE_CHARACTERS = 120;
const MAX_CONTEXT_TASK_REASON_CHARACTERS = 240;
const MAX_CONTEXT_TASK_DESCRIPTION_CHARACTERS = 500;

function taskListContextHeader(hasActiveNotes: boolean): string {
  return [
    "[Current task list | live state]",
    "This is the only authoritative task state for this conversation and is refreshed before every model call. Do not replace it with task state from older tool results, chat history, or compression summaries.",
    "This list is progress metadata, not authorization to resume work. It may contain unfinished steps from a different request. Follow the current message and its assigned scope; do not add casual discussion or acknowledgements to an unrelated list, or update/close that list just to finish the current turn. Pending steps can remain while you await input or another member.",
    "Before completing a check, compare expected and observed behavior. Fix in-scope defects, recheck and deliver the corrected result. Otherwise explain each unresolved issue and why. A successful tool call alone is not verification.",
    "Update only when a step actually changes; repeating an identical list does not advance work. A completed public answer or internal receipt can end this turn without touching unrelated steps.",
    `Call update_task_list once with the complete list and all currently known step changes, including completing one step and starting the next. Multiple tasks may be running at once. Default to title-only steps. For complex steps add acceptance criteria in description; when following a saved plan cite its relevant lines, e.g. [plan](docs/plan.md#L12-L26).${hasActiveNotes ? " Before marking a step with Notes completed, verify every requirement in its Notes against actual results. Use read_file with path, startLine and endLine for missing or stale excerpts. If the plan moved, locate the requirement and correct the link. Never infer success from a link alone." : ""} For steps you created or started for the current request, complete the actual work and close the checklist (or mark blocked/failed with a reason) before stopping with a text-only answer, unless genuinely waiting on external input or another member. A blocked or failed task requires a short reason. In the final update set close=true with every step completed, avoiding a separate close_task_list call.`,
  ].join("\n");
}

function contextTaskTitle(title: string): string {
  if (title.length <= MAX_CONTEXT_TASK_TITLE_CHARACTERS) return title;
  return `${title.slice(0, MAX_CONTEXT_TASK_TITLE_CHARACTERS - 1)}…`;
}

function contextTaskReason(reason: string): string {
  if (reason.length <= MAX_CONTEXT_TASK_REASON_CHARACTERS) return reason;
  return `${reason.slice(0, MAX_CONTEXT_TASK_REASON_CHARACTERS - 1)}…`;
}

function formatContextTaskDescription(description: string): string {
  const normalized = description.replace(/\s+/g, " ").trim();
  if (normalized.length <= MAX_CONTEXT_TASK_DESCRIPTION_CHARACTERS) return normalized;
  // Keep references even when the author placed them after a long note.
  const links = normalized.match(/\[[^\]]{0,160}\]\([^)]{1,350}#L\d+(?:-L?\d+)?\)/giu) ?? [];
  const references = [...new Set(links)].join(" ");
  const text = references ? references + " " + links.reduce((rest, link) => rest.replace(link, ""), normalized).trim() : normalized;
  return text.length <= MAX_CONTEXT_TASK_DESCRIPTION_CHARACTERS ? text
    : `${text.slice(0, MAX_CONTEXT_TASK_DESCRIPTION_CHARACTERS - 3).trimEnd()}...`;
}

function taskListContextContent(taskList: ConversationTaskList): string {
  const hasActiveNotes = taskList.tasks.some((task) => task.status !== "completed" && task.description !== null);
  return [
    taskListContextHeader(hasActiveNotes),
    ...taskList.tasks.map((task, index) => [
      `${index + 1}. [${task.status}] ${contextTaskTitle(task.title)}`,
      task.delegatedConversationId === undefined || task.status === "completed" ? null
        : task.delegation?.status === "returned"
          ? `   Side conversation ${task.delegatedConversationId} has returned. Verify its result before marking complete. Do not repeat the task.`
        : `   Delegated by the user to side conversation ${task.delegatedConversationId}. Do not repeat this task. Verify its result before marking complete.`,
      task.status === "completed" || task.description === null
        ? null
        : `   Notes: ${formatContextTaskDescription(task.description)}`,
      task.status !== "blocked" && task.status !== "failed"
        ? null
        : task.reason === null ? null : `   Reason: ${contextTaskReason(task.reason)}`,
    ].filter((line): line is string => line !== null).join("\n")),
  ].join("\n");
}

/**
 * The task list is mutable working state, not conversation history. It is
 * injected ephemerally for one model call and never added to the graph state.
 */
export function activeTaskListContextMessage(
  taskList: ConversationTaskList | null,
): ModelMessage | null {
  if (taskList === null || taskList.status !== "active") return null;
  return {
    attachments: [],
    content: taskListContextContent(taskList),
    // Keep mutable state at the request tail. A secondary system message would
    // have to precede history for Anthropic compatibility and would invalidate
    // the provider's cached prefix whenever task progress changes.
    role: "user",
    toolCallId: null,
    toolCalls: [],
  };
}

/** Returns the exact budget used by the currently active dynamic block. */
export function activeTaskListContextTokens(taskList: ConversationTaskList | null): number {
  const message = activeTaskListContextMessage(taskList);
  return message === null
    ? 0
    : estimateContextTokens(message.content) + CONTEXT_MESSAGE_OVERHEAD_TOKENS;
}

/** Only called for a checklist actually changed by this run. Older lists
 * may describe unrelated requests, or work awaiting another participant. */
export function unfinishedChecklistNotice(list: ConversationTaskList | null): string | null {
  if (list?.status !== "active") return null;
  const running = list.tasks.some(task => task.status === "running");
  const pending = list.tasks.some(task => task.status === "pending");
  if (!running && (!pending || list.tasks.some(task => task.status === "blocked" || task.status === "failed"))) return null;
  return [
    "[Runtime notice] This request has unfinished checklist steps. Your last response is already in the conversation.",
    "Continue only authorized work on this request, including outstanding verification. If waiting, cancelled or blocked, stop and explain what remains.",
    "Judge the actual result against the goal. Fix and recheck defects in scope, then deliver the revised result. Report any unresolved issues explicitly.",
    "Update the checklist from evidence. Do not mark work done just to close it.",
  ].join(" ");
}
