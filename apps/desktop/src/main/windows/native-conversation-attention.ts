import { app, nativeImage, type BrowserWindow } from "electron";
import { IPC_CHANNELS } from "@agent/protocol";
import { reportMainError, toMainAgentError } from "@agent/core";
import type { ComputerApplicationAccessService } from "../computer-use/computer-application-access-service.js";
import type { ConversationControl } from "../control/conversation-control.js";
import type { AgentDatabase } from "../storage/agent-database.js";
import { ConversationAttention, subscribeConversationAttention } from "./conversation-attention.js";
import { ConversationNotifications } from "./conversation-notifications.js";
import type { BannerHost } from "./conversation-banner-window.js";
import { unreadBadgePng } from "./unread-badge.js";

export function attachNativeConversationAttention(
  window: BrowserWindow,
  database: AgentDatabase,
  computerAccess?: Pick<ComputerApplicationAccessService, "list" | "respond">,
  control?: Pick<ConversationControl, "execute">,
  banners?: BannerHost,
): () => void {
  const onError = (error: unknown): void => reportMainError(toMainAgentError(error, { operation: "conversation.notification" }), error);
  const notifications = new ConversationNotifications({
    error: onError,
    open: conversationId => {
      if (window.isDestroyed()) return;
      if (window.isMinimized()) window.restore();
      window.show();
      window.focus();
      window.webContents.send(IPC_CHANNELS.conversationRunEvent, { type: "notification.activated", conversationId });
    },
    current: ({ conversationId, target }) => {
      if (window.isDestroyed()) return false;
      try {
        if (database.getConversation(conversationId).isArchived) return false;
        switch (target.kind) {
          case "result": {
            const latest = database.getConversationRunOutcome(conversationId);
            return latest?.runId === target.runId && latest.status === "completed";
          }
          case "approval": {
            const tool = database.getTimelineItem(target.sourceId, target.toolId);
            return tool?.kind === "tool" && tool.runId === target.runId && tool.status === "awaiting_approval";
          }
          case "question": {
            const question = database.getUserQuestion(target.question.id);
            return question.status === "pending" && question.displayConversationId === conversationId;
          }
          case "access":
            return computerAccess?.list().some(request => request.id === target.requestId
              && request.displayConversationId === conversationId && request.status === "pending") ?? false;
        }
      } catch {
        // The user can delete a conversation while a toast is still in Action Center.
        return false;
      }
    },
    execute: command => {
      if (!control) throw new Error("无法连接到当前对话。");
      return control.execute(command);
    },
    respond: input => {
      if (!computerAccess) throw new Error("电脑控制服务不可用。");
      computerAccess.respond(input);
    },
  }, process.platform === "win32", banners);
  const attention = new ConversationAttention({
    conversations: (ids, includeUnread) => database.listAttentionConversations(ids, includeUnread),
    questions: () => database.listUnviewedQuestions(),
    computerAccessRequests: () => computerAccess?.list() ?? [],
    awaitingApprovalConversationIds: () => database.listAwaitingApprovalConversationIds(),
    unreadTeamInstanceIds: () => database.collaboration.listUnreadTeamInstanceIds(),
    result: (id, runId) => database.getConversationRunOutcome(id, runId)?.result ?? null,
    badge: (count) => {
      if (window.isDestroyed()) return;
      if (process.platform === "win32") window.setOverlayIcon(count === 0 ? null : nativeImage.createFromBuffer(unreadBadgePng(count)), `${count} 个未读对话`);
      else app.setBadgeCount(count);
    },
    notify: (title, body, conversationId, target) => notifications.show({ title, body, conversationId, target }),
    onError,
  });
  const unsubscribe = subscribeConversationAttention(event => {
    notifications.handle(event);
    attention.handle(event);
  });
  return () => {
    unsubscribe();
    attention.dispose();
    notifications.dispose();
  };
}
