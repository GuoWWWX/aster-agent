import type { ComputerAccessRequest, ConversationRunEvent, UserQuestion } from "@agent/protocol";
import type { AttentionConversation } from "../storage/database/projects-and-conversations-read-store.js";

import { inMainStage } from "../diagnostics/main-thread-monitor.js";
import { approvalPreview, type NoticeTarget } from "./conversation-notice.js";

const listeners = new Set<(event?: ConversationRunEvent) => void>();
export function publishConversationAttentionEvent(event?: ConversationRunEvent): void {
  for (const listener of listeners) listener(event);
}
export function subscribeConversationAttention(listener: (event?: ConversationRunEvent) => void): () => void {
  listeners.add(listener);
  return () => { listeners.delete(listener); };
}

type AttentionPort = {
  conversations(sourceIds: readonly string[], includeUnread: boolean): AttentionConversation[];
  questions(): UserQuestion[];
  computerAccessRequests?: () => ComputerAccessRequest[];
  awaitingApprovalConversationIds?: () => string[];
  unreadTeamInstanceIds?: () => string[];
  result(conversationId: string, runId: string): string | null;
  badge(count: number): void;
  notify(title: string, body: string, conversationId: string, target: NoticeTarget): void;
  onError(error: unknown): void;
};

const ATTENTION_EVENTS = new Set<ConversationRunEvent["type"]>([
  "conversation.updated",
  "run.started",
  "run.finished",
  "tool.approval_requested",
  "tool.started",
  "tool.completed",
  "user_question.updated",
  "computer_access.updated",
  "collaboration.changed",
]);

function isHiddenCoordinator(conversation: AttentionConversation): boolean {
  return conversation.coordinationTeamInstanceId !== undefined;
}

function isManagedTeamWorkItem(conversation: AttentionConversation): boolean {
  return conversation.teamWorkItemId !== null && conversation.teamWorkItemId !== undefined;
}

function resolveAttentionRoot(
  conversation: AttentionConversation,
  byId: ReadonlyMap<string, AttentionConversation>,
): AttentionConversation {
  let root = conversation;
  const visited = new Set<string>();
  while (root.parentConversationId !== null && !visited.has(root.id)) {
    visited.add(root.id);
    if (root.teamId !== null && !isManagedTeamWorkItem(root) && root.threadKind !== "subagent") break;
    const parent = byId.get(root.parentConversationId);
    if (parent === undefined) break;
    root = parent;
  }
  return root;
}

function isVisibleAttentionRoot(root: AttentionConversation): boolean {
  return (
    !root.isArchived
    && !isHiddenCoordinator(root)
    && root.threadKind !== "subagent"
    && !(root.parentConversationId !== null && root.teamId === null)
  );
}

/** Native attention follows durable read state, including acknowledgements from the renderer. */
export class ConversationAttention {
  private readonly timers = new Map<string, ReturnType<typeof setTimeout>>();
  private lastCount = -1;
  private badgeTimer: ReturnType<typeof setTimeout> | undefined;
  private approvalSources = new Set<string>();
  public constructor(private readonly port: AttentionPort) { this.refresh(); }
  public handle(event?: ConversationRunEvent): void {
    if (event === undefined) { this.refresh(); return; }
    if (!ATTENTION_EVENTS.has(event.type)) return;
    this.safely(() => {
      if (event.type === "tool.started" || event.type === "tool.completed") {
        const timer = this.timers.get(event.tool.id);
        if (timer !== undefined) {
          clearTimeout(timer);
          this.timers.delete(event.tool.id);
        }
        // An ordinary tool transition cannot affect a badge. An approval
        // restored at startup can be resolved even without a local timer.
        if (!this.approvalSources.has(event.conversationId) && event.tool.status !== "awaiting_approval") return;
      }
      if (
        event.type === "run.started" || event.type === "run.finished" || event.type === "conversation.updated"
        || event.type === "tool.started" || event.type === "tool.completed" || event.type === "tool.approval_requested"
      ) {
        // A fixed window bounds the delay even during a continuous stream.
        this.badgeTimer ??= setTimeout(() => this.refresh(), 64);
      } else {
        this.refresh();
      }
      if (event.type === "tool.approval_requested" && event.tool.status === "awaiting_approval") {
        this.schedule(event.tool.id, () => {
          const byId = new Map(this.port.conversations([event.conversationId], false).map(item => [item.id, item]));
          const source = byId.get(event.conversationId);
          if (!source || source.isArchived || isHiddenCoordinator(source)) return;
          const root = resolveAttentionRoot(source, byId);
          if (!isVisibleAttentionRoot(root)) return;
          const title = source.id === root.id ? root.title : `${root.title} · ${source.title}`;
          this.port.notify(title, approvalPreview(event.tool), root.id, {
            kind: "approval", runId: event.runId, sourceId: source.id, toolId: event.tool.id,
            allowSession: event.tool.name !== "read_external_file",
          });
        });
      }
      if (event.type === "run.finished" && event.status === "completed") {
        this.schedule(event.runId, () => {
          const conversation = this.port.conversations([event.conversationId], false).find((item) => item.id === event.conversationId);
          if (
            !conversation
            || conversation.isArchived
            || isHiddenCoordinator(conversation)
            || conversation.parentConversationId !== null
            || conversation.threadKind === "subagent"
            || !conversation.hasUnreadResult
          ) return;
          const body = notificationPreview(this.port.result(conversation.id, event.runId) ?? "对话已完成。");
          this.port.notify(conversation.title, body, conversation.id, { kind: "result", runId: event.runId });
        });
      }
      if (event.type === "user_question.updated" && event.reason === "created") {
        this.schedule(event.question.id, () => {
          const question = this.port.questions().find((item) => item.id === event.question.id);
          const conversation = this.port.conversations([event.conversationId], false).find((item) => item.id === event.conversationId);
          if (
            !question
            || question.viewed
            || question.status !== "pending"
            || !conversation
            || conversation.isArchived
            || isHiddenCoordinator(conversation)
          ) return;
          const title = question.conversationId === conversation.id ? conversation.title : `${conversation.title} · ${question.sourceTitle}`;
          this.port.notify(title, notificationPreview(question.questions.map((prompt) => prompt.question).join("\n")), conversation.id, { kind: "question", question });
        });
      }
      if (event.type === "computer_access.updated" && event.reason === "created") {
        this.schedule(event.request.id, () => {
          const pending = this.port.computerAccessRequests?.().find((item) => item.id === event.request.id);
          const conversation = this.port.conversations([event.conversationId], false).find((item) => item.id === event.conversationId);
          if (
            !pending
            || pending.status !== "pending"
            || !conversation
            || conversation.isArchived
            || isHiddenCoordinator(conversation)
          ) return;
          const title = pending.conversationId === conversation.id || !pending.sourceTitle
            ? conversation.title
            : `${conversation.title} · ${pending.sourceTitle}`;
          this.port.notify(title, `电脑控制请求访问「${pending.application.name}」，点击前往授权`, conversation.id, {
            kind: "access", requestId: pending.id, runId: pending.runId,
          });
        });
      }
    });
  }
  public dispose(): void {
    clearTimeout(this.badgeTimer);
    this.badgeTimer = undefined;
    for (const timer of this.timers.values()) clearTimeout(timer);
    this.timers.clear();
  }
  private refresh(): void {
    this.safely(() => inMainStage("badge", () => {
      clearTimeout(this.badgeTimer);
      this.badgeTimer = undefined;
      const questions = this.port.questions().filter(question => question.status === "pending" && !question.viewed);
      const requests = this.port.computerAccessRequests?.().filter(request => request.status === "pending") ?? [];
      this.approvalSources = new Set(this.port.awaitingApprovalConversationIds?.() ?? []);
      const conversations = this.port.conversations([
        ...this.approvalSources,
        ...questions.map(question => question.displayConversationId),
        ...requests.map(request => request.displayConversationId),
      ], true);
      const byId = new Map(conversations.map((item) => [item.id, item]));
      const attention = new Set<string>();
      for (const item of conversations) {
        if (!item.hasUnreadResult || item.isArchived || isHiddenCoordinator(item) || item.threadKind === "subagent") continue;
        const root = resolveAttentionRoot(item, byId);
        if (isVisibleAttentionRoot(root)) attention.add(root.id);
      }
      for (const conversationId of this.approvalSources) {
        const source = byId.get(conversationId);
        if (source === undefined || source.isArchived) continue;
        const root = resolveAttentionRoot(source, byId);
        if (!root.isArchived && !isHiddenCoordinator(root) && root.threadKind !== "subagent") {
          attention.add(root.id);
        }
      }
      for (const question of questions) {
        const display = byId.get(question.displayConversationId);
        if (display === undefined || display.isArchived) continue;
        const root = resolveAttentionRoot(display, byId);
        if (isVisibleAttentionRoot(root)) attention.add(root.id);
      }
      for (const request of requests) {
        const display = byId.get(request.displayConversationId);
        if (display === undefined || display.isArchived) continue;
        const root = resolveAttentionRoot(display, byId);
        if (isVisibleAttentionRoot(root)) attention.add(root.id);
      }
      for (const teamInstanceId of this.port.unreadTeamInstanceIds?.() ?? []) {
        attention.add(`team-chat:${teamInstanceId}`);
      }
      if (this.lastCount === attention.size) return;
      this.port.badge(attention.size); this.lastCount = attention.size;
    }));
  }
  private schedule(id: string, action: () => void): void {
    if (this.timers.has(id)) return;
    // Allow a focused, visible conversation to acknowledge the new content first.
    this.timers.set(id, setTimeout(() => {
      this.timers.delete(id); this.safely(action);
    }, 350));
  }
  private safely(action: () => void): void {
    try { action(); } catch (error) { this.port.onError(error); }
  }
}

export function notificationPreview(value: string): string {
  return value.replace(/<think(?:ing)?>[\s\S]*?<\/think(?:ing)?>/giu, " ")
    .replace(/\[([^\]]+)\]\([^)]+\)/gu, "$1")
    .replace(/(^|\s)_{1,2}([^\n]+?)_{1,2}(?=\s|$)/gu, "$1$2")
    .replace(/[`*>#]+/gu, " ").replace(/\s+/gu, " ").trim().slice(0, 300) || "对话已完成。";
}
