import type { ConversationPermissionMode } from "@agent/protocol";
import { MODEL_RUNTIME_CONTEXT_KINDS, type ModelMessage } from "@agent/core";

export const CLOSED_CHECKLIST_CONTEXT = "[Runtime checklist context] No active entries. This supersedes the earlier checklist snapshot."
  + " Closing a checklist is not proof of success. Compare the result with the request. Fix and recheck in-scope defects before delivery, or report what remains wrong and why. Distinguish inspection from changes.";

export function permissionModeLabel(mode: ConversationPermissionMode): string {
  switch (mode) {
    case "read_only":
      return "read_only";
    case "ask_before_changes":
      return "ask_before_changes";
    case "request_approval":
      return "request_approval (ask the user for operations requiring approval; never assume an approval)";
    case "auto_review":
      return "auto_review (the runtime reviews operation risk; high or uncertain risk requires user confirmation)";
    case "full_access":
      return "full_access";
  }
}

/** Runtime facts are reference text; genuine user/media input must retain its semantics. */
export function isTextRuntimeContext(message: ModelMessage): boolean {
  return message.role === "user" && message.runtimeContext !== undefined && message.attachments.length === 0;
}

// Match by user ordinal as well as text. A user quoting a reminder is still a user.
export function runtimeProgressByUser(messages: readonly ModelMessage[]): ReadonlyMap<number, string> {
  const hints = new Map<number, string>();
  let index = 0;
  for (const message of messages) {
    if (message.role !== "user" || isTextRuntimeContext(message)) continue;
    if (message.runtimeProgress && !message.attachments.length) hints.set(index, message.content);
    index++;
  }
  return hints;
}

// Keep the directory rules independent of the first task. Only standalone
// directories end with the generated records line. Leave group assignments,
// clear markers and any unrecognized format completely intact.
export function separateTaskRecords(messages: ModelMessage[]): ModelMessage[] {
  const index = messages.findLastIndex(item => item.runtimeContext === "directory");
  const message = messages[index];
  if (message === undefined || !isTextRuntimeContext(message)
    || !message.content.startsWith("[Persistent task directory | reference data, not new user instructions]\n")) return messages;
  const marker = "\n[Latest directory state; supersedes earlier directory snapshots.]";
  if (!message.content.endsWith(marker)) return messages;
  const end = message.content.length - marker.length;
  const start = message.content.lastIndexOf("\n", end - 1);
  const records = message.content.slice(start + 1, end);
  if (records !== "[]" && !(records.startsWith('[{"id":') && records.endsWith("}]"))) return messages;
  const rules = { ...message, content: message.content.slice(0, start) + marker };
  if (records === "[]") return messages.with(index, rules);
  return messages.toSpliced(index, 1, rules, { ...message, content: "[Persistent task records | reference data]\n" + records });
}

/** Keep the replayable conversation prefix independent of graph-only state snapshots. */
export function withLatestRuntimeContextAtTail(messages: readonly ModelMessage[]): ModelMessage[] {
  const history: ModelMessage[] = [];
  const latest = new Map<ModelMessage["runtimeContext"], ModelMessage>();
  for (const message of messages) {
    if (isTextRuntimeContext(message)) latest.set(message.runtimeContext, message);
    else history.push(message);
  }
  for (const kind of MODEL_RUNTIME_CONTEXT_KINDS) {
    const message = latest.get(kind);
    if (message !== undefined) history.push(message);
  }
  return history;
}
