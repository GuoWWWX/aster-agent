import type { ConversationPermissionMode } from "@agent/protocol";
import type { ModelMessage } from "@agent/core";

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

/** Keep the replayable conversation prefix independent of graph-only state snapshots. */
export function withLatestRuntimeContextAtTail(messages: readonly ModelMessage[]): ModelMessage[] {
  const history: ModelMessage[] = [];
  const latest = new Map<ModelMessage["runtimeContext"], ModelMessage>();
  for (const message of messages) {
    if (isTextRuntimeContext(message)) latest.set(message.runtimeContext, message);
    else history.push(message);
  }
  for (const kind of ["permission", "queue", "skills", "checklist", "directory"] as const) {
    const message = latest.get(kind);
    if (message !== undefined) history.push(message);
  }
  return history;
}
