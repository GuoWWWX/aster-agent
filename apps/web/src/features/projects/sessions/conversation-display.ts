import type { ConversationAgentMessageItem } from "@agent/protocol";

export function conversationDisplayTitle(id: string, title?: string, fallback?: string): string {
  return [title, fallback].map(value => value?.trim()).find(value => value && value !== id) ?? "未命名对话";
}

export function isHandoffReceipt(item: ConversationAgentMessageItem): boolean {
  if (item.messageType !== "notification" || item.autoWake !== false) return false;
  if (item.handoff) return true;
  // Older logs have no marker. Only match the original templates with this sender's ID.
  const { content, senderConversationId } = item;
  return ((content.startsWith("用户已将待办「") || content.startsWith("用户已将排队消息「"))
    && content.endsWith(`」交给子对话 ${senderConversationId}。请勿重复执行，继续处理其他工作。`))
    || (content.startsWith("转交任务「") && ["已返回，请核验结果", "执行失败", "已停止"].some(result =>
      content.endsWith(`」${result}。子对话 ${senderConversationId}。`)));
}
