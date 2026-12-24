import { randomUUID } from "node:crypto";
import type {
  ConversationRunEvent, ConversationSummary, ConversationTaskList,
  ForkConversationInput, SendConversationMessageInput,
} from "@agent/protocol";
import type { AgentDatabase } from "../storage/agent-database.js";
import type { AgentRuntime } from "./agent-runtime.js";

type Handoff = NonNullable<ForkConversationInput["handoff"]>;
type Store = Pick<AgentDatabase, "getConversation" | "getTaskList" | "getPendingMessageRecord"
  | "createConversationAttachment" | "getConversationAttachment" | "updateTaskList"
  | "sendAgentMessage" | "isTeamWorkItemExecutionTreeConversation" | "hasConversation">;

export function resolveHandoffSource(database: Store, parentId: string, source: Handoff) {
  const parent = database.getConversation(parentId);
  if (parent.isArchived || parent.threadKind !== "agent" || database.isTeamWorkItemExecutionTreeConversation(parentId)) {
    throw new Error("当前对话不支持转交。");
  }
  if (source.kind === "queue") {
    const { input, message } = database.getPendingMessageRecord(source.pendingMessageId);
    if (message.conversationId !== parentId || input.conversationId !== parentId
      || message.deliveryMode !== "queue" || input.teamCollaborationInstanceId !== undefined) {
      throw new Error("消息已发送、属于其他对话或已指定协作团队，无法转交。");
    }
    const attachments = message.attachmentIds.map(id => {
      const item = database.getConversationAttachment(parentId, id);
      if (item.messageId !== null || item.pendingMessageId !== message.id) throw new Error("附件归属已变更。");
      return item;
    });
    return { title: message.content || attachments[0]?.name || "排队消息", input, attachments, list: null };
  }
  const list = database.getTaskList(parentId);
  const task = list?.tasks.find(candidate => candidate.id === source.taskId);
  if (!list || list.updatedAt !== source.updatedAt || !task
    || (task.delegatedConversationId && database.hasConversation(task.delegatedConversationId)
      && database.getConversation(task.delegatedConversationId).activeRunId !== null)
    || task.delegation?.status === "returned" || task.status === "completed" || task.status === "running") {
    throw new Error("待办已更新、执行或转交，请检查最新清单。");
  }
  const content = [
    "请只处理以下转交给你的待办。主对话的历史仅供参考，不要接手其他待办。完成后说明结果和验证情况。",
    task.title, task.description, task.reason,
    task.description?.includes("#L") ? "按引用的文件行段核对验收条件，缺少原文时读取对应范围，完成前逐项比对实际结果。" : null,
  ].filter(Boolean).join("\n");
  const input: SendConversationMessageInput = { conversationId: parentId, content };
  return { title: task.title, input, attachments: [], list };
}

function handoffProgress(
  task: ConversationTaskList["tasks"][number],
  event: Extract<ConversationRunEvent, { type: "model.retry_updated" | "run.finished" }>,
): ConversationTaskList["tasks"][number] {
  if (event.type === "model.retry_updated") {
    const { attempt, maxAttempts, status } = event.retry;
    return { ...task, delegation: status === "retrying" ? { status, attempt, maxAttempts } : undefined };
  }
  if (event.status === "completed") {
    return { ...task, status: "pending", delegation: { status: "returned" }, reason: null };
  }
  const stopped = event.status === "cancelled";
  return { ...task, status: "failed", delegation: stopped ? { status: "stopped" } : undefined,
    reason: stopped ? "子对话已停止，可重新转交" : "子对话执行失败，请查看子对话后重新转交" };
}

// Admission and source withdrawal are synchronous in the parent's journal command.
// No renderer-provided prompt, paths, permissions or attachment IDs are trusted.
export function startSideHandoff(
  database: Store,
  parentId: string,
  source: Handoff,
  fork: () => ConversationSummary,
  runtime: Pick<AgentRuntime, "sendMessage">,
  withdraw: (id: string) => void,
  publishList: (list: ConversationTaskList, runId: string) => void,
  publishNotice: (message: ReturnType<Store["sendAgentMessage"]>) => void,
  emit: (event: ConversationRunEvent) => void,
  report: (error: unknown) => void,
): ConversationSummary {
  const { title, input, attachments, list } = resolveHandoffSource(database, parentId, source);
  const child = fork();
  const label = Array.from(title.replace(/\s+/gu, " ").trim()).slice(0, 64).join("");
  const attachmentIds = attachments.map(item => database.createConversationAttachment({
    ...item, conversationId: child.id, id: randomUUID(), pendingMessageId: null,
  }).id);
  const notice = (runId: string, content: string) => {
    try {
      if (!database.hasConversation(parentId) || database.getConversation(parentId).isArchived) return;
      publishNotice(database.sendAgentMessage({
        autoWake: false, handoff: true, content, messageType: "notification", runId,
        senderConversationId: child.id, targetConversationId: parentId,
      }));
    } catch (error) {
      // The child has already been accepted. A missing receipt must not trigger a duplicate retry.
      report(error);
    }
  };
  let childRunId: string | undefined;
  const accepted = runtime.sendMessage({
    ...input, conversationId: child.id, attachmentIds,
    permissionMode: child.permissionMode ?? "ask_before_changes",
  }, event => {
    emit(event);
    if ((event.type !== "run.finished" && event.type !== "model.retry_updated")
      || event.runId !== childRunId || event.conversationId !== child.id) return;
    if (event.type === "run.finished") childRunId = undefined;
    if (source.kind === "task" && database.hasConversation(parentId)) {
      try {
        const current = database.getTaskList(parentId);
        const task = current?.tasks.find(item => item.id === source.taskId
          && item.delegatedConversationId === child.id && item.status === "running");
        if (current && task && (event.type === "run.finished" || event.retry.status !== "failed")) {
          const next = handoffProgress(task, event);
          const updated = database.updateTaskList(parentId, current.tasks.map(item => item === task ? next : item));
          publishList(updated, database.getConversation(parentId).activeRunId ?? event.runId);
        }
      } catch (error) {
        report(error);
      }
    }
    if (event.type === "run.finished") {
      const result = event.status === "completed" ? "已返回，请核验结果" : event.status === "failed" ? "执行失败" : "已停止";
      notice(event.runId, `转交任务「${label}」${result}。`);
    }
  }, {
    titleOverride: label,
    beforeRunScheduled: ({ runId }) => {
      childRunId = runId;
      if (source.kind === "queue") {
        withdraw(source.pendingMessageId);
      } else if (list !== null) {
        const updated = database.updateTaskList(parentId, list.tasks.map(task => task.id === source.taskId
          ? { ...task, delegatedConversationId: child.id, delegation: undefined, status: "running", reason: null } : task));
        publishList(updated, database.getConversation(parentId).activeRunId ?? runId);
      }
    },
  });
  if (accepted.kind !== "started") throw new Error("子对话未能启动。");
  notice(accepted.runId, `用户已将${source.kind === "queue" ? "排队消息" : "待办"}「${label}」交给子对话。请勿重复执行，继续处理其他工作。`);
  return database.getConversation(child.id);
}
