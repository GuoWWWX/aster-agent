import {
  type ConversationAgentMessageItem,
  type ConversationRunFileChange,
  type ConversationToolItem,
} from "@agent/protocol";

function agentMessageFileChangeLines(message: ConversationAgentMessageItem): string[] {
  if (message.fileChanges.length === 0) return [];
  return [
    "Built-in file changes recorded for this run:",
    ...message.fileChanges.map((change) => `- ${change.toolName}: ${change.path}`),
    "This bounded list does not include file changes made indirectly by shell commands.",
  ];
}

export function runFileChangesFromTool(tool: ConversationToolItem): ConversationRunFileChange[] {
  if (tool.status !== "completed") return [];
  if (
    tool.name !== "write_file"
    && tool.name !== "replace_in_file"
    && tool.name !== "delete_file"
    && tool.name !== "apply_patch"
  ) {
    return [];
  }
  try {
    const parsed = JSON.parse(tool.arguments) as unknown;
    if (parsed === null || typeof parsed !== "object" || Array.isArray(parsed)) return [];
    const record = parsed as Record<string, unknown>;
    if (tool.name === "apply_patch") {
      if (typeof record.patch !== "string") return [];
      return [...record.patch.matchAll(/^(?:--- a\/|\+\+\+ b\/|\*\*\* Update File: )([^\t\r\n]+)$/gmu)]
        .map((match) => match[1]?.trim())
        .filter((path): path is string => path !== undefined && path.length > 0)
        .map((path) => ({ path, toolName: "apply_patch" as const }));
    }
    if (typeof record.path !== "string" || record.path.trim().length === 0) return [];
    return [{
      path: record.path.trim(),
      toolName: tool.name,
    }];
  } catch {
    return [];
  }
}

export function agentMessageModelContent(message: ConversationAgentMessageItem): string {
  if (message.messageType === "task_result") {
    if (message.content.startsWith(TEAM_WORK_ITEM_RESULT_PREFIX)) {
      return [
        "[Team WorkItem completion receipt]",
        `Team Lead conversation: ${message.senderTitle}`,
        `Team Lead conversationId: ${message.senderConversationId}`,
        ...(message.runId === null ? [] : [`Run ID: ${message.runId}`]),
        ...(message.executionStatus === undefined ? [] : [`Execution status: ${message.executionStatus}; summary: ${message.summaryStatus ?? "missing"}`]),
        "This is a private completion receipt from a Team WorkItem previously handed off from this main conversation. Review the Team's conclusion, changes, and verification evidence against the user's original request before answering. Use get_team_work_item_status or local read tools if evidence is missing or you want to verify key facts. Then deliver a clear, direct response to the user in this main conversation covering the result, key evidence or changes, and any unresolved risks or next steps. Do not call submit_team_work_item again unless follow-up team work is clearly needed, and do not call Subagent-only tools (such as end_subagent or send_agent_message) on the Team Lead.",
        ...agentMessageFileChangeLines(message),
        message.content,
      ].join("\n");
    }
    return [
      "[Subagent task result]",
      `Subagent conversation: ${message.senderTitle}`,
      `Subagent conversationId: ${message.senderConversationId}`,
      ...(message.runId === null ? [] : [`Run ID: ${message.runId}`]),
      ...(message.executionStatus === undefined ? [] : [`Execution status: ${message.executionStatus}; summary: ${message.summaryStatus ?? "missing"}`]),
      ...(message.taskId === null ? [] : [`Task ID: ${message.taskId}`]),
      "This is a private completion receipt from a reusable Subagent. Synthesize it into your response. When the summary is missing, truncated, or insufficient to assess the work, use read_agent_conversation with conversationId and runId to read or search this execution. Do not retrieve the full child history merely to repeat an adequate receipt. Continue the same Subagent with send_agent_message for follow-up. End it only after accepting its work and deciding no follow-up is needed.",
      ...agentMessageFileChangeLines(message),
      "Assess the receipt against the original scope before accepting it. For code changes, inspect relevant changes when the receipt cannot establish preservation of existing behavior; a passing build alone is not functional verification. Request follow-up from the same Subagent if evidence is missing.",
      "Completion receipt:",
      message.content
    ].join("\n");
  }
  if (message.messageType === "agent_result") {
    return [
      "[Agent result]",
      `Executor conversation: ${message.senderTitle}`,
      `Executor conversationId: ${message.senderConversationId}`,
      ...(message.runId === null ? [] : [`Run ID: ${message.runId}`]),
      ...(message.executionStatus === undefined ? [] : [`Execution status: ${message.executionStatus}; summary: ${message.summaryStatus ?? "missing"}`]),
      ...(message.taskId === null ? [] : [`Original collaboration message ID: ${message.taskId}`]),
      "This is a bounded completion receipt, not the executor's full answer. Full details remain only in the executor conversation; use read_agent_conversation with a chosen maxTokens budget when needed. Do not reply again unless follow-up work is required.",
      ...agentMessageFileChangeLines(message),
      "Completion receipt:",
      message.content,
    ].join("\n");
  }
  if (message.messageType === "notification") {
    return [
      "[Agent collaboration notification]",
      `Sender conversation: ${message.senderTitle}`,
      `Sender conversationId: ${message.senderConversationId}`,
      "This progress or notification message does not request an automatic result. Continue the current work as appropriate.",
      "Message:",
      message.content,
    ].join("\n");
  }
  return [
    "[Agent collaboration request]",
    `Sender conversation: ${message.senderTitle}`,
    `Sender conversationId: ${message.senderConversationId}`,
    "Complete the requested work in this persistent conversation. Start the final answer with the concise completion receipt requested below, add a standalone Markdown --- line, then keep full details after the divider in this conversation. The runtime can return only a bounded completion receipt before the divider. Call send_agent_message only for progress, clarification, or another proactive message.",
    `Completion receipt request: ${message.replyInstruction ?? "Summarize the conclusion, key evidence, and unresolved risks concisely."}`,
    "Message:",
    message.content
  ].join("\n");
}

const MAX_SUBAGENT_RESULT_SUMMARY_LENGTH = 2_000;

const SUBAGENT_RESULT_SUMMARY_TRUNCATION = "\n\n[完成回执已截断，可读取完整子对话]";

export function subagentResultSummaryContent(input: {
  content: string;
  status: "completed" | "failed" | "cancelled";
}): string {
  const divider = input.status === "completed"
    ? /\n\s*---+\s*(?:\n|$)/u.exec(input.content)
    : null;
  const extracted = divider?.index === undefined
    ? input.content
    : input.content.slice(0, divider.index).trimEnd();
  const summary = extracted.trim().length === 0 ? input.content : extracted;
  if (summary.length <= MAX_SUBAGENT_RESULT_SUMMARY_LENGTH) return summary;
  const contentBudget = MAX_SUBAGENT_RESULT_SUMMARY_LENGTH
    - SUBAGENT_RESULT_SUMMARY_TRUNCATION.length;
  return `${summary.slice(0, contentBudget).trimEnd()}${SUBAGENT_RESULT_SUMMARY_TRUNCATION}`;
}

export const TEAM_WORK_ITEM_RESULT_PREFIX = "[Team WorkItem result]";

const MAX_TEAM_WORK_ITEM_RESULT_LENGTH = 4_000;

const TEAM_WORK_ITEM_RESULT_TRUNCATION = "\n\n[团队结果已截断，可调用 get_team_work_item_status 查看更多细节]";

export function teamWorkItemResultContent(input: {
  error: string | null;
  resultSummary: string | null;
  status: "completed" | "failed";
  title: string;
  workItemId: string;
}): string {
  const rawSummary = input.resultSummary?.trim() ?? "";
  let body: string;
  if (input.status === "failed") {
    body = `团队任务执行失败：${input.error?.trim() || "未提供错误信息。"}`;
  } else if (rawSummary.length === 0) {
    body = "团队本轮执行已结束，未提供文字总结；请调用 get_team_work_item_status 检查成员输出与执行状态。";
  } else if (rawSummary.length <= MAX_TEAM_WORK_ITEM_RESULT_LENGTH) {
    body = rawSummary;
  } else {
    const budget = MAX_TEAM_WORK_ITEM_RESULT_LENGTH - TEAM_WORK_ITEM_RESULT_TRUNCATION.length;
    body = `${rawSummary.slice(0, Math.max(0, budget)).trimEnd()}${TEAM_WORK_ITEM_RESULT_TRUNCATION}`;
  }
  return [
    TEAM_WORK_ITEM_RESULT_PREFIX,
    `WorkItem ID: ${input.workItemId}`,
    `Title: ${input.title}`,
    `Outcome: ${input.status === "completed" ? "completed (ready for review)" : "failed"}`,
    body,
  ].join("\n");
}
