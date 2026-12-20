import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, type ReactElement } from "react";
import type { ConversationSummary, PostTeamChatInput, TeamChatMember, TeamChatMessage, TeamChatActivity } from "@agent/protocol";
import { ArrowDown, ExternalLink, MessageSquareReply, Workflow, UsersRound } from "lucide-react";
import { IconButton } from "@agent/ui";
import {
  isWorkbenchPanelResizing,
  subscribeWorkbenchPanelResizeEnd,
} from "../../../components/layout/live-panel-resize.js";
import type { AgentClient } from "@agent/client";
import { AgentMarkdown, AgentMarkdownWorkspaceScope } from "../../../components/markdown/agent-markdown.js";
import type { WorkspaceFileRevealTarget } from "../../../components/markdown/workspace-file-link.js";
import { HtmlPreviewCard, HtmlPreviewScope } from "../../../components/html-preview/html-preview-card.js";
import { FileTypeIcon } from "@/shared/ui/file-type-icon.js";
import { ChatMessageBubble } from "../../chat/timeline/chat-message-bubble.js";
import { ChatMessageMeta } from "../../chat/timeline/chat-message-meta.js";
import { UserMessageContent } from "../../chat/timeline/user-message-content.js";
import { MessageReferenceQuote } from "../../../components/markdown/message-reference-quote.js";
import { useWorkbenchUiStore } from "../../../stores/workbench-ui-store.js";
import {
  loadSharedConversationHierarchy,
  TeamParticipantAvatar,
  useTeamChatDirectory,
} from "./use-team-chat-directory.js";

const deliveryLabels = {
  pending: "待处理",
  delivered: "已送达",
  consumed: "处理中",
  completed: "处理结束",
  failed: "处理失败",
  cancelled: "已取消",
};

function hasFourInterveningMessages(
  messages: readonly TeamChatMessage[],
  startIndex: number,
  endIndex: number,
  afterSequence: number,
  beforeSequence: number,
  rootMessageId: string,
): boolean {
  let count = 0;
  for (let index = startIndex + 1; index < endIndex; index += 1) {
    const candidate = messages[index];
    if (
      candidate !== undefined
      && candidate.sequence > afterSequence
      && candidate.sequence < beforeSequence
      && candidate.rootMessageId !== rootMessageId
    ) {
      count += 1;
      if (count >= 4) return true;
    }
  }
  return false;
}

export function TeamChatPanel({
  agentClient,
  teamInstanceId,
  onOpenConversation,
  focusMessageId,
  active = true,
  composerClearance = 0,
  onEditMessage,
  onReplyMessage,
  onOpenFile,
  projectId = null,
  projectRootPath = null,
  editingMessageId,
  onCoordinatorLoaded,
  onActivityLoaded,
}: {
  agentClient: AgentClient;
  teamInstanceId: string;
  focusMessageId?: string;
  active?: boolean;
  composerClearance?: number;
  onOpenConversation: (conversation: ConversationSummary, messageId?: string) => void;
  onEditMessage?: (message: TeamChatMessage) => void;
  editingMessageId?: string | null;
  onReplyMessage?: (message: TeamChatMessage) => void;
  onOpenFile?: (conversationId: string, path: string, reveal?: WorkspaceFileRevealTarget) => void;
  projectId?: string | null | undefined;
  projectRootPath?: string | null | undefined;
  onCoordinatorLoaded?: (coordinator: PostTeamChatInput["coordinator"] | null) => void;
  onActivityLoaded?: (activity: TeamChatActivity | null) => void;
}): ReactElement {
  const [messages, setMessages] = useState<TeamChatMessage[]>([]);
  const {
    agentsById,
    conversationsById,
    error: directoryError,
    membersByConversationId,
  } = useTeamChatDirectory({
    agentClient,
    teamInstanceId,
    fallbackError: "群成员读取失败",
  });
  const navigationTarget = useWorkbenchUiStore((state) => state.teamChatTarget);
  const [cursor, setCursor] = useState<number | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [copiedMessageId, setCopiedMessageId] = useState<string | null>(null);
  const [showScrollToBottom, setShowScrollToBottom] = useState(false);

  const viewport = useRef<HTMLDivElement>(null);
  const messageList = useRef<HTMLOListElement>(null);
  const atBottom = useRef(focusMessageId === undefined);
  const hasLoaded = useRef(false);
  const automaticScrollTop = useRef<number | null>(null);
  const revealedMessage = useRef<string | undefined>(undefined);
  const revealedNavigation = useRef<typeof navigationTarget>(null);
  const latestOwnSequence = useRef<number | null>(null);
  const loadVersion = useRef(0);
  const needsRefresh = useRef(true);

  const load = useCallback(async (beforeSequence?: number) => {
    if (beforeSequence === undefined) needsRefresh.current = true;
    const version = ++loadVersion.current;
    try {
      const page = await agentClient.readTeamChat({
        teamInstanceId,
        ...(beforeSequence === undefined ? {} : { beforeSequence }),
      });
      if (version !== loadVersion.current) return;
      if (!hasLoaded.current) onCoordinatorLoaded?.(page.coordinator ?? null);
      onActivityLoaded?.(page.activity ?? null);
      setMessages((previous) =>
        [...new Map([...previous, ...page.messages].map((message) => [message.id, message])).values()]
          .sort((a, b) => a.sequence - b.sequence),
      );
      if (beforeSequence !== undefined || !hasLoaded.current) setCursor(page.nextBeforeSequence);
      hasLoaded.current = true;
      if (beforeSequence === undefined) needsRefresh.current = false;
      if (
        active
        && beforeSequence === undefined
        && atBottom.current
        && page.messages.length > 0
        && document.visibilityState === "visible"
      ) {
        await agentClient.markTeamChatRead({
          teamInstanceId,
          throughSequence: page.messages.at(-1)!.sequence,
        });
      }
      setError(null);
    } catch (reason) {
      if (version === loadVersion.current) {
        setError(reason instanceof Error ? reason.message : "群聊加载失败");
      }
    }
    // Existing pages are retained when new messages arrive; pagination owns the older cursor.
  }, [agentClient, teamInstanceId, active, onCoordinatorLoaded, onActivityLoaded]);

  useEffect(() => {
    if (active && (!hasLoaded.current || needsRefresh.current)) {
      void Promise.resolve().then(() => load());
    }
    return () => {
      loadVersion.current += 1;
    };
  }, [load, active]);

  useEffect(() => agentClient.onConversationRunEvent((event) => {
    if (event.type === "collaboration.changed" && event.reason === "read") return;
    if (
      event.type !== "collaboration.changed"
      && event.type !== "run.finished"
      && event.type !== "run.started"
    ) return;
    const memberEvent = membersByConversationId.has(event.conversationId);
    const relevant = event.type === "collaboration.changed"
      ? event.teamInstanceId === teamInstanceId || (event.teamInstanceId === undefined && memberEvent)
      : memberEvent;
    if (!relevant) return;
    if (!active) {
      needsRefresh.current = true;
      return;
    }
    if (event.type === "collaboration.changed") {
      if (event.teamInstanceId === teamInstanceId || (event.teamInstanceId === undefined && memberEvent)) {
        void load();
      }
    } else if (memberEvent) {
      void load();
    }
  }), [agentClient, load, teamInstanceId, membersByConversationId, active]);

  const lastScrollTop = useRef<number | null>(null);
  const lastScrollHeight = useRef(0);
  const followBottom = useCallback((): void => {
    const element = viewport.current;
    if (!active || !atBottom.current || element === null) return;
    element.scrollTop = element.scrollHeight;
    automaticScrollTop.current = element.scrollTop;
    lastScrollTop.current = element.scrollTop;
    lastScrollHeight.current = element.scrollHeight;
  }, [active]);

  useLayoutEffect(() => {
    if (!active) return;
    const messageId = focusMessageId
      ?? (navigationTarget?.instanceId === teamInstanceId ? navigationTarget.messageId : undefined);
    if (
      messageId !== undefined
      && navigationTarget?.instanceId === teamInstanceId
      && revealedNavigation.current !== navigationTarget
    ) {
      revealedNavigation.current = navigationTarget;
      revealedMessage.current = undefined;
    }
    const ownSequence = messages.findLast((message) => message.senderConversationId === null)?.sequence ?? null;
    if (ownSequence !== null && latestOwnSequence.current !== null && ownSequence > latestOwnSequence.current) {
      atBottom.current = true;
      revealedMessage.current = focusMessageId;
    }
    latestOwnSequence.current = ownSequence;
    if (messageId !== undefined && revealedMessage.current !== messageId) {
      atBottom.current = false;
      const target = viewport.current?.querySelector(`[data-group-message="${CSS.escape(messageId)}"]`);
      if (target) {
        target.scrollIntoView({ block: "center" });
        revealedMessage.current = messageId;
        return;
      }
      if (cursor !== null) {
        void Promise.resolve().then(() => load(cursor));
        return;
      }
    }
    // Revealing the group must not force layout in the React commit.
    const frame = window.requestAnimationFrame(followBottom);
    return () => window.cancelAnimationFrame(frame);
  }, [messages, focusMessageId, navigationTarget, teamInstanceId, cursor, load, active, composerClearance, followBottom]);

  useLayoutEffect(() => {
    if (!active || messageList.current === null || typeof ResizeObserver === "undefined") return;
    let pendingFollow = false;
    const observer = new ResizeObserver(() => {
      if (isWorkbenchPanelResizing()) {
        pendingFollow = true;
        return;
      }
      pendingFollow = false;
      followBottom();
    });
    observer.observe(messageList.current);
    const unsubscribeResizeEnd = subscribeWorkbenchPanelResizeEnd(() => {
      if (!pendingFollow) return;
      pendingFollow = false;
      followBottom();
    });
    return () => {
      observer.disconnect();
      unsubscribeResizeEnd();
    };
  }, [active, followBottom]);

  const openProcess = async (conversationId: string, runId: string | null) => {
    try {
      const conversation = conversationsById.get(conversationId)
        ?? (await loadSharedConversationHierarchy(agentClient)).find((item) => item.id === conversationId);
      if (!conversation) throw new Error("成员对话已删除");
      let timeline = await agentClient.listConversationTimelinePage({ conversationId, limit: 100 });
      let source = timeline.items.find((item) => "runId" in item && item.runId === runId);
      while (source === undefined && runId !== null && timeline.nextBeforeSequence !== null) {
        timeline = await agentClient.listConversationTimelinePage({
          conversationId,
          beforeSequence: timeline.nextBeforeSequence,
          limit: 100,
        });
        source = timeline.items.find((item) => "runId" in item && item.runId === runId);
      }
      onOpenConversation(conversation, source?.id);
    } catch (reason) {
      setError(String(reason));
    }
  };

  const memberReferences = useCallback((message: TeamChatMessage) => {
    const references = new Map<string, {
      conversation: ConversationSummary;
      member: TeamChatMember;
    }>();
    for (const id of message.recipientConversationIds) {
      const member = membersByConversationId.get(id);
      const conversation = conversationsById.get(id);
      if (member === undefined || conversation === undefined) continue;
      references.set(`@${conversation.title}`, { member, conversation });
      references.set(`@${member.name}`, { member, conversation });
    }
    const result = [...references].map(([label, { member, conversation }]) => {
      const agent = conversation.agentId === null ? undefined : agentsById.get(conversation.agentId);
      return {
        label,
        content: (
          <button
            type="button"
            aria-label={`打开成员 ${member.name} 的对话`}
            title={`打开 ${member.name} 的对话`}
            onClick={() => onOpenConversation(conversation)}
            className="inline-flex max-w-full items-center gap-[5px] rounded-[var(--app-radius-small)] align-middle text-[var(--app-accent)] hover:underline focus-visible:outline-2 focus-visible:outline-[var(--app-focus-ring)]"
          >
            <TeamParticipantAvatar
              agent={agent}
              conversation={conversation}
              seed={member.conversationId}
              size="compact"
            />
            <span className="min-w-0 truncate">@{member.name}</span>
          </button>
        ),
      };
    });
    if (message.allMembers) {
      result.push({
        label: "@全体成员",
        content: (
          <button
            type="button"
            className="inline-flex items-center gap-[5px] align-middle text-[var(--app-accent)] hover:underline"
            onClick={() => useWorkbenchUiStore.getState().openTeamChatDetails({
              instanceId: teamInstanceId,
              section: "info",
            })}
          >
            <UsersRound size={14} />@全体成员
          </button>
        ),
      });
    }
    return result;
  }, [agentsById, conversationsById, membersByConversationId, onOpenConversation, teamInstanceId]);

  const messageIndex = useMemo(() => {
    const byId = new Map<string, TeamChatMessage>();
    const indexById = new Map<string, number>();
    const superseded = new Set<string>();
    let latestUserId: string | undefined;

    for (let index = 0; index < messages.length; index += 1) {
      const candidate = messages[index];
      if (candidate === undefined) continue;
      byId.set(candidate.id, candidate);
      indexById.set(candidate.id, index);
      if (candidate.supersedesId != null) superseded.add(candidate.supersedesId);
      if (candidate.senderConversationId === null) latestUserId = candidate.id;
    }

    const visible = messages.filter((message) => !superseded.has(message.id));
    return { byId, indexById, latestUserId, visible };
  }, [messages]);

  const copyMessage = async (message: TeamChatMessage) => {
    try {
      await navigator.clipboard.writeText(message.content);
      setCopiedMessageId(message.id);
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : "复制失败");
    }
  };

  const visibleError = error ?? directoryError;

  return (
    <section
      aria-label="团队群聊"
      className="relative flex min-h-0 min-w-0 flex-1 flex-col gap-[5px] text-[length:var(--app-font-size-control)]"
    >
      {visibleError === null ? null : (
        <p role="alert" className="m-0 text-[var(--app-destructive)]">
          {visibleError}
          <button type="button" onClick={() => void load()} className="ml-2 underline">重试读取</button>
        </p>
      )}
      <div
        ref={viewport}
        role="log"
        aria-label="群消息"
        data-deferred-scroll-root=""
        data-viewport-inactive={active ? undefined : ""}
        className="conversation-workspace__messages"
        style={{ scrollPaddingBottom: composerClearance }}
        onScroll={() => {
          const element = viewport.current;
          if (!active || element === null) return;
          if (element.scrollTop === automaticScrollTop.current) {
            automaticScrollTop.current = null;
            if (atBottom.current) setShowScrollToBottom(false);
            return;
          }
          const nearBottom = element.scrollHeight - element.scrollTop - element.clientHeight < 32;
          const grewWhilePinned = atBottom.current
            && !nearBottom
            && lastScrollHeight.current > 0
            && lastScrollTop.current !== null
            && element.scrollHeight > lastScrollHeight.current + 1
            && Math.abs(element.scrollTop - lastScrollTop.current) <= 2;
          if (grewWhilePinned) {
            followBottom();
            setShowScrollToBottom(false);
            return;
          }
          automaticScrollTop.current = null;
          lastScrollTop.current = element.scrollTop;
          lastScrollHeight.current = element.scrollHeight;
          atBottom.current = nearBottom;
          setShowScrollToBottom(!nearBottom);
          const last = messages.at(-1);
          if (nearBottom && last && document.visibilityState === "visible") {
            void agentClient.markTeamChatRead({
              teamInstanceId,
              throughSequence: last.sequence,
            }).catch((reason) => setError(String(reason)));
          }
        }}
      >
        {cursor === null ? null : (
          <button type="button" className="my-2 underline" onClick={() => void load(cursor)}>
            加载更早消息
          </button>
        )}
        {messages.length === 0 ? (
          <p className="text-[var(--app-muted-foreground)]">
            暂无群消息。可以直接提问，或输入 @ 选择需要回答的成员。
          </p>
        ) : null}
        <ol ref={messageList} data-group-message-list className="conversation-workspace__content-enter m-0 flex list-none flex-col gap-5 p-0">
          {messageIndex.visible.map((message) => {
            const role = message.senderConversationId === null ? "user" : "assistant";
            const references = memberReferences(message);
            const conversation = message.senderConversationId === null
              ? undefined
              : conversationsById.get(message.senderConversationId);
            const agent = conversation?.agentId == null
              ? undefined
              : agentsById.get(conversation.agentId);

            const replySource = message.replyToId === null
              ? undefined
              : messageIndex.byId.get(message.replyToId);
            const replyConversation = replySource?.senderConversationId == null
              ? undefined
              : conversationsById.get(replySource.senderConversationId);
            const replyAgent = replyConversation?.agentId == null
              ? undefined
              : agentsById.get(replyConversation.agentId);

            const replySourceIndex = replySource === undefined
              ? undefined
              : messageIndex.indexById.get(replySource.id);
            const currentIndex = messageIndex.indexById.get(message.id);
            const showReplyQuote = message.replyToId !== null && (
              role === "user"
              || replySource === undefined
              || (
                replySourceIndex !== undefined
                && currentIndex !== undefined
                && hasFourInterveningMessages(
                  messages,
                  replySourceIndex,
                  currentIndex,
                  replySource.sequence,
                  message.sequence,
                  message.rootMessageId,
                )
              )
            );

            const actionableDeliveries = message.deliveries.filter(
              (delivery) =>
                delivery.status !== "completed"
                && delivery.status !== "consumed"
                && delivery.status !== "delivered",
            );
            const completedDeliveries = message.deliveries.filter(
              (delivery) => delivery.status === "completed",
            ).length;
            const failedDeliveries = message.deliveries.filter(
              (delivery) => delivery.status === "failed",
            ).length;

            return (
              <li key={message.id} data-group-message={message.id} data-role={role} className="chat-message-group">
                {role === "user" ? null : (
                  <div data-group-sender className="mb-[5px] flex min-w-0 items-center gap-[5px] text-[var(--app-muted-foreground)]">
                    <span aria-label={`${message.senderName}图标`}>
                      <TeamParticipantAvatar
                        agent={agent}
                        conversation={conversation}
                        seed={message.senderConversationId!}
                        size="compact"
                      />
                    </span>
                    <strong className="min-w-0 truncate">{message.senderName}</strong>
                  </div>
                )}
                <ChatMessageBubble role={role} enclosed={role === "assistant"}>
                  {showReplyQuote ? (
                    <MessageReferenceQuote
                      senderName={replySource?.senderName ?? "较早的群消息"}
                      content={replySource?.content ?? "点击查看原消息"}
                      avatar={replySource?.senderConversationId == null ? undefined : (
                        <TeamParticipantAvatar
                          agent={replyAgent}
                          conversation={replyConversation}
                          seed={replySource.senderConversationId}
                          size="compact"
                        />
                      )}
                      onOpen={() => useWorkbenchUiStore.getState().openTeamChat({
                        instanceId: teamInstanceId,
                        messageId: message.replyToId!,
                      })}
                    />
                  ) : null}
                  {role === "user" ? (
                    <UserMessageContent content={message.content} inlineReferences={references} />
                  ) : (
                    <AgentMarkdownWorkspaceScope
                      agentClient={agentClient}
                      onOpenFile={onOpenFile === undefined
                        ? undefined
                        : (path, reveal) => {
                          const targetConversationId = message.fileReferences?.find((file) => file.path === path)?.conversationId
                            ?? message.senderConversationId!;
                          if (reveal === undefined) onOpenFile(targetConversationId, path);
                          else onOpenFile(targetConversationId, path, reveal);
                        }}
                      projectId={projectId}
                      projectRootPath={projectRootPath}
                    >
                      <HtmlPreviewScope client={agentClient} conversationId={message.senderConversationId!}>
                        <AgentMarkdown content={message.content} inlineReferences={references} />
                      </HtmlPreviewScope>
                    </AgentMarkdownWorkspaceScope>
                  )}
                  {message.fileReferences?.map((file) => (
                    <GroupFileReference
                      key={file.path}
                      file={file}
                      agentClient={agentClient}
                      active={active}
                      senderName={membersByConversationId.get(file.conversationId)?.name ?? "原作者"}
                      onOpenFile={onOpenFile}
                    />
                  ))}
                </ChatMessageBubble>
                <ChatMessageMeta
                  role={role}
                  content={message.content}
                  createdAt={message.createdAt}
                  completedAt={message.createdAt}
                  copied={copiedMessageId === message.id}
                  editing={editingMessageId === message.id}
                  onCopy={() => void copyMessage(message)}
                  {...(role === "user"
                    && message.id === messageIndex.latestUserId
                    && onEditMessage !== undefined
                    && message.coordinator?.status !== "pending"
                    && !message.deliveries.some((delivery) => ["consumed", "delivered"].includes(delivery.status))
                    ? { onEdit: () => onEditMessage(message) }
                    : {})}
                >
                  {onReplyMessage === undefined || role === "user" ? null : (
                    <IconButton
                      label={`回复 ${message.senderName} 的消息`}
                      size="compact"
                      variant="quiet"
                      onClick={() => onReplyMessage(message)}
                    >
                      <MessageSquareReply size={14} />
                    </IconButton>
                  )}
                  {message.sourceRunId && message.senderConversationId ? (
                    <IconButton
                      label="查看工作过程"
                      size="compact"
                      type="button"
                      variant="quiet"
                      onClick={() => void openProcess(message.senderConversationId!, message.sourceRunId)}
                    >
                      <ExternalLink aria-hidden="true" size={14} />
                    </IconButton>
                  ) : null}
                  {message.coordinator != null ? (
                    <IconButton
                      label="查看协调过程"
                      size="compact"
                      variant="quiet"
                      onClick={() => useWorkbenchUiStore.getState().openTeamChatCoordination({
                        instanceId: teamInstanceId,
                        agentId: message.coordinator!.agentId,
                        ...(message.coordinator!.userMessageId === undefined
                          ? {}
                          : { timelineItemId: message.coordinator!.userMessageId }),
                        messageId: message.id,
                        sequence: message.sequence,
                      })}
                    >
                      <Workflow size={14} />
                    </IconButton>
                  ) : null}
                </ChatMessageMeta>
                {message.coordinator?.status === "failed"
                  || message.coordinator?.status === "pending"
                  || message.coordinator?.status === "paused" ? (
                  <div className="flex flex-wrap items-center gap-[5px] text-[length:var(--app-font-size-control)] text-[var(--app-muted-foreground)]">
                    {message.coordinator.status === "paused" ? <span>协调已暂停</span> : null}
                    {message.coordinator.status === "failed" ? (
                      <span className="text-[var(--app-destructive)]">
                        {message.coordinator.error ?? "协调失败"}
                      </span>
                    ) : null}
                    <button
                      type="button"
                      className="hover:underline"
                      onClick={() => {
                        void agentClient.resumeTeamChatDelivery({ id: message.id })
                          .then(() => load())
                          .catch((reason) => setError(String(reason)));
                      }}
                    >
                      {message.coordinator.status === "failed" ? "重试协调" : "继续协调"}
                    </button>
                  </div>
                ) : null}
                {message.deliveries.length >= 2 || actionableDeliveries.length > 0 ? (
                  <div className="mt-1 flex flex-wrap items-center gap-x-3 gap-y-1 text-[length:var(--app-font-size-control)] text-[var(--app-muted-foreground)]">
                    {message.deliveries.length >= 2 ? (
                      <span
                        data-delivery-summary=""
                        className="inline-flex items-center gap-1 rounded-full border border-[var(--app-border)] bg-[var(--app-panel-subtle)] px-2 py-0.5 text-[length:var(--app-font-size-caption)] text-[var(--app-muted-foreground)]"
                      >
                        已回复 {completedDeliveries}/{message.deliveries.length}
                        {failedDeliveries > 0 ? ` · ${failedDeliveries} 失败` : ""}
                      </span>
                    ) : null}
                    {actionableDeliveries.map((delivery) => (
                      <span key={delivery.id}>
                        @{membersByConversationId.get(delivery.conversationId)?.name ?? "成员"} · {deliveryLabels[delivery.status]}
                        {delivery.error ? (
                          <span className="ml-1 text-[var(--app-destructive)]">{delivery.error}</span>
                        ) : null}
                        {delivery.runId ? (
                          <button
                            type="button"
                            className="ml-1 hover:underline"
                            onClick={() => void openProcess(delivery.conversationId, delivery.runId)}
                          >
                            过程
                          </button>
                        ) : null}
                        {delivery.status === "pending" && delivery.error ? (
                          <button
                            type="button"
                            className="ml-1 hover:underline"
                            onClick={() => {
                              void agentClient.resumeTeamChatDelivery({ id: delivery.id })
                                .then(() => load())
                                .catch((reason) => setError(String(reason)));
                            }}
                          >
                            继续投递
                          </button>
                        ) : null}
                        {delivery.status === "pending" ? (
                          <button
                            type="button"
                            className="ml-1 hover:underline"
                            onClick={() => {
                              void agentClient.cancelTeamChatDelivery({ id: delivery.id })
                                .then(() => load())
                                .catch((reason) => setError(String(reason)));
                            }}
                          >
                            取消投递
                          </button>
                        ) : null}
                      </span>
                    ))}
                  </div>
                ) : null}
              </li>
            );
          })}
        </ol>
        <div aria-hidden="true" className="w-full shrink-0" style={{ height: `${composerClearance}px` }} />
      </div>
      {showScrollToBottom ? (
        <button
          type="button"
          aria-label="回到底部"
          className="absolute right-4 z-10 inline-flex h-7 items-center gap-1 rounded-full border border-[var(--app-popover-border)] bg-[var(--app-popover)] px-2.5 text-[length:var(--app-font-size-caption)] font-medium text-[var(--app-foreground)] shadow-[var(--app-shadow-popup)] hover:bg-[var(--app-hover)]"
          style={{ bottom: `${composerClearance + 12}px` }}
          onClick={() => {
            atBottom.current = true;
            setShowScrollToBottom(false);
            followBottom();
          }}
        >
          <ArrowDown aria-hidden="true" size={13} />
          回到底部
        </button>
      ) : null}
    </section>
  );
}

function GroupFileReference({
  file,
  agentClient,
  active,
  senderName,
  onOpenFile,
}: {
  file: NonNullable<TeamChatMessage["fileReferences"]>[number];
  agentClient: AgentClient;
  active: boolean;
  senderName: string;
  onOpenFile: ((conversationId: string, path: string) => void) | undefined;
}): ReactElement {
  const [preview, setPreview] = useState(false);
  const visual = /\.html?$/iu.test(file.path);
  return (
    <div
      className="mt-[5px] flex min-w-0 flex-col gap-[5px] border-t border-[var(--app-border)] pt-[5px]"
      data-group-file-source={file.conversationId}
    >
      <button
        type="button"
        disabled={onOpenFile === undefined}
        aria-label={`打开原始成果 ${file.path}`}
        onClick={() => onOpenFile?.(file.conversationId, file.path)}
        className="inline-flex min-w-0 items-center gap-[5px] text-left text-[var(--app-accent)] hover:underline"
      >
        <FileTypeIcon path={file.path} size={14} />
        <span className="min-w-0 truncate">{file.path.split("/").at(-1)}</span>
      </button>
      <span className="truncate text-[length:var(--app-font-size-auxiliary)] text-[var(--app-muted-foreground)]">
        成果来源：{senderName}
      </span>
      {visual ? (
        <button
          type="button"
          className="self-start text-[var(--app-accent)] hover:underline"
          aria-expanded={preview}
          onClick={() => setPreview((value) => !value)}
        >
          {preview ? "收起预览" : "预览页面"}
        </button>
      ) : null}
      {visual && preview ? (
        <HtmlPreviewScope client={agentClient} conversationId={file.conversationId}>
          <HtmlPreviewCard embedded suspended={!active} source={{ kind: "file", path: file.path }} />
        </HtmlPreviewScope>
      ) : null}
    </div>
  );
}
