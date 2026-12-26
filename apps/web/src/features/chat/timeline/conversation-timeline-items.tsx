import { conversationDisplayTitle } from "../../projects/sessions/conversation-display.js";
import { shallow } from "zustand/vanilla/shallow";
import { memo, type ReactElement, type ReactNode } from "react";
import { Bot, GitFork, MessageCircleQuestion } from "lucide-react";
import type {
  ApproveToolChangeInput,
  ConversationMessageItem,
  ConversationSummary,
  ConversationToolItem,
  UserQuestion,
} from "@agent/protocol";
import { IconButton, Spinner } from "@agent/ui";
import { VoiceReplyContent } from "../../voice/voice-reply-content.js";
import type { AgentClient } from "@agent/client";
import type { AgentProfile } from "../../../stores/agent-directory-store.js";
import { AgentAvatar, SubagentAvatar } from "../../team/avatar/agent-avatar.js";
import { TeamChatSourceContent, TeamChatSourceHeader } from "../../team/chat/team-chat-source-content.js";
import { ChatMessageBubble } from "./chat-message-bubble.js";
import { TurnPreviews, type TurnPreviewProps } from "../../display/turn-previews.js";
import { ChatMessageMeta } from "./chat-message-meta.js";
import { AttachmentChip, AttachmentStrip } from "../composer/conversation-attachments.js";
import { ContextCompactionTimelineItem } from "./conversation-compaction-item.js";
import { ConversationErrorContent } from "./conversation-error.js";
import { ConversationChangesCard } from "../deliveries/conversation-file-changes.js";
import type { ModelActivity, RunProgress } from "./conversation-run-progress.js";
import {
  AssistantReasoningBlock,
  ModelRetryTimelineItem,
} from "./conversation-timeline-blocks.js";
import {
  stripLeadingThinkingSummary,
  type TimelineDisplayItem,
} from "./conversation-timeline-projection.js";
import { ToolTimelineItem } from "../tools/conversation-tool-timeline-item.js";
import {
  RunActivityTimelineItem,
  ToolBatchTimelineItem,
} from "../tools/conversation-tool-timeline.js";
import type { TaskFileChangeSummary } from "../deliveries/task-file-change-summary.js";
import { UserMessageContent } from "./user-message-content.js";

export {
  AssistantReasoningBlock,
  ModelRetryTimelineItem,
  ReasoningDisclosure,
  mergeConversationAttachments,
  modelRetryStatusLabel,
} from "./conversation-timeline-blocks.js";

export type TimelineChangeCard = {
  runId: string;
  summary: TaskFileChangeSummary;
};

export type TimelineItemProps = {
  agentClient: AgentClient;
  controlPreview?: TurnPreviewProps | undefined;
  afterMessage?: ReactNode;
  changeCards?: readonly TimelineChangeCard[] | undefined;
  item: TimelineDisplayItem;
  sourceConversations: readonly Pick<ConversationSummary, "id" | "title" | "agentId" | "avatarIcon">[];
  questionAnswer: UserQuestion | null;
  onLocateQuestion: (question: UserQuestion) => Promise<void>;
  agentAvatar: AgentProfile["avatar"] | null;
  agentAvatarSeed: string | null;
  encloseAssistantMessages?: boolean | undefined;
  teamManaged: boolean;
  activeRunId: string | null;
  isCurrentActivity: boolean;
  currentToolId: string | null;
  modelActivity: ModelActivity | null;
  runProgress: RunProgress | null;
  approvalErrors: Readonly<Record<string, string>>;
  approvingToolId: string | null;
  canCopyMessage: boolean;
  canForceContextCompaction: boolean;
  canForkMessage: boolean;
  canShowCompletionTime: boolean;
  isLatestAssistantMessage?: boolean | undefined;
  copiedMessageId: string | null;
  editingMessageId: string | null;
  forkingMessageId: string | null;
  latestUserMessageId: string | null;
  onChangeApproval: (
    tool: ConversationToolItem,
    approved: boolean,
    scope?: ApproveToolChangeInput["scope"],
  ) => Promise<void>;
  onCopyMessage: (message: ConversationMessageItem) => Promise<void>;
  onEditMessage: (message: ConversationMessageItem) => void;
  onForkMessage: (message: ConversationMessageItem) => Promise<void>;
  onForceContextCompaction: () => Promise<void>;
  onOpenChangeReview?: ((runId: string, path?: string) => void) | undefined;
  onOpenSubagent?: ((conversationId: string) => void) | undefined;
  onOpenProjectFile: ((path: string) => void) | undefined;
  onSessionSelected: ((sessionId: string) => void) | undefined;
  liveEnter?: boolean | undefined;
  liveItemIds?: ReadonlySet<string> | undefined;
};

function areChangeSummariesEqual(
  previous: TaskFileChangeSummary,
  next: TaskFileChangeSummary,
): boolean {
  if (previous === next) return true;
  return (
    previous.additions === next.additions
    && previous.deletions === next.deletions
    && previous.files.length === next.files.length
    && previous.files.every((file, index) => shallow(file, next.files[index]))
  );
}

function areChangeCardsEqual(
  previous: readonly TimelineChangeCard[] | undefined,
  next: readonly TimelineChangeCard[] | undefined,
): boolean {
  if (previous === next) return true;
  const previousCount = previous?.length ?? 0;
  const nextCount = next?.length ?? 0;
  if (previousCount === 0 && nextCount === 0) return true;
  if (previous === undefined || next === undefined || previousCount !== nextCount) return false;
  return previous.every((card, index) => {
    const other = next[index];
    return other !== undefined
      && card.runId === other.runId
      && areChangeSummariesEqual(card.summary, other.summary);
  });
}

function areToolStatesEqualForIds(
  previous: TimelineItemProps,
  next: TimelineItemProps,
  toolIds: readonly string[],
): boolean {
  for (const toolId of toolIds) {
    if (
      (previous.currentToolId === toolId) !== (next.currentToolId === toolId)
      || previous.approvalErrors[toolId] !== next.approvalErrors[toolId]
      || (previous.approvingToolId === toolId) !== (next.approvingToolId === toolId)
    ) {
      return false;
    }
  }
  return true;
}

// A page refresh or activity projection can recreate an unchanged row. Compare
// only its flat fields and list entries, never serialize the message or tool body.
function sameDisplayItem(a: TimelineDisplayItem, b: TimelineDisplayItem): boolean {
  if (a === b) return true;
  if (a.kind === "message" && b.kind === "message") {
    const { attachments: left, continuationMessages: leftParts, ...previous } = a;
    const { attachments: right, continuationMessages: rightParts, ...next } = b;
    return shallow(previous, next) && shallow(left, right) && shallow(leftParts, rightParts);
  }
  if (a.kind === "run_activity" && b.kind === "run_activity") {
    return a.id === b.id && a.runId === b.runId && a.streaming === b.streaming
      && a.durationMs === b.durationMs && shallow(a.runIds, b.runIds)
      && a.items.length === b.items.length
      && a.items.every((entry, index) => shallow(entry, b.items[index]));
  }
  return false;
}

function samePreview(a?: TurnPreviewProps, b?: TurnPreviewProps): boolean {
  if (a === b) return true;
  if (!a || !b || a.conversationId !== b.conversationId || a.onLayout !== b.onLayout || a.entries.length !== b.entries.length) return false;
  return a.entries.every((entry, index) => shallow(entry, b.entries[index])
    && (entry.runId === a.activeRun) === (entry.runId === b.activeRun));
}

function areTimelineItemPropsEqual(
  previous: TimelineItemProps,
  next: TimelineItemProps,
): boolean {
  if (
    !sameDisplayItem(previous.item, next.item)
    || previous.agentClient !== next.agentClient
    || previous.encloseAssistantMessages !== next.encloseAssistantMessages
    || previous.teamManaged !== next.teamManaged
    || !samePreview(previous.controlPreview, next.controlPreview)
    || previous.afterMessage !== next.afterMessage
    || previous.liveEnter !== next.liveEnter
    || previous.onOpenChangeReview !== next.onOpenChangeReview
    || !areChangeCardsEqual(previous.changeCards, next.changeCards)
  ) {
    return false;
  }

  const { item } = next;
  if (item.kind === "model_retry") return true;

  if (item.kind === "agent_message") {
    return (
      previous.agentAvatar === next.agentAvatar
      && previous.agentAvatarSeed === next.agentAvatarSeed
      && previous.onSessionSelected === next.onSessionSelected
    );
  }

  if (item.kind === "message") {
    return (
      previous.questionAnswer === next.questionAnswer
      && previous.onLocateQuestion === next.onLocateQuestion
      && previous.onCopyMessage === next.onCopyMessage
      && previous.onEditMessage === next.onEditMessage
      && previous.onForkMessage === next.onForkMessage
      && previous.onSessionSelected === next.onSessionSelected
      && previous.canCopyMessage === next.canCopyMessage
      && previous.canForkMessage === next.canForkMessage
      && previous.canShowCompletionTime === next.canShowCompletionTime
      && previous.isLatestAssistantMessage === next.isLatestAssistantMessage
      && (previous.copiedMessageId === item.id) === (next.copiedMessageId === item.id)
      && (previous.editingMessageId === item.id) === (next.editingMessageId === item.id)
      && (previous.forkingMessageId === item.id) === (next.forkingMessageId === item.id)
      && (previous.latestUserMessageId === item.id) === (next.latestUserMessageId === item.id)
      && (
        item.role !== "user"
        || item.groupSource === undefined
        || previous.sourceConversations === next.sourceConversations
      )
    );
  }

  if (
    previous.onChangeApproval !== next.onChangeApproval
    || previous.onOpenSubagent !== next.onOpenSubagent
    || previous.onOpenProjectFile !== next.onOpenProjectFile
  ) {
    return false;
  }

  if (item.kind === "tool") {
    return (
      previous.canForceContextCompaction === next.canForceContextCompaction
      && previous.onForceContextCompaction === next.onForceContextCompaction
      && (item.runId === previous.activeRunId) === (item.runId === next.activeRunId)
      && areToolStatesEqualForIds(previous, next, [item.id])
    );
  }

  if (item.kind === "tool_batch") {
    return (
      (previous.activeRunId === next.activeRunId
        || !item.tools.some(tool => tool.runId === previous.activeRunId || tool.runId === next.activeRunId))
      && previous.modelActivity === next.modelActivity
      && areToolStatesEqualForIds(previous, next, item.tools.map((tool) => tool.id))
    );
  }

  return (
    (previous.activeRunId === next.activeRunId
      || !item.runIds.some(id => id === previous.activeRunId || id === next.activeRunId))
    && previous.isCurrentActivity === next.isCurrentActivity
    && previous.modelActivity === next.modelActivity
    && previous.runProgress === next.runProgress
    && areToolStatesEqualForIds(
      previous,
      next,
      item.items.flatMap((entry) => (entry.kind === "tool" ? [entry.id] : [])),
    )
  );
}

export const TimelineItem = memo(function TimelineItem({
  agentClient,
  controlPreview,
  afterMessage,
  changeCards,
  item,
  sourceConversations,
  questionAnswer,
  onLocateQuestion,
  agentAvatar,
  agentAvatarSeed,
  encloseAssistantMessages = false,
  teamManaged,
  activeRunId,
  isCurrentActivity,
  currentToolId,
  modelActivity,
  runProgress,
  approvalErrors,
  approvingToolId,
  canCopyMessage,
  canForceContextCompaction,
  canForkMessage,
  canShowCompletionTime,
  isLatestAssistantMessage = false,
  copiedMessageId,
  editingMessageId,
  forkingMessageId,
  latestUserMessageId,
  onChangeApproval,
  onCopyMessage,
  onEditMessage,
  onForkMessage,
  onForceContextCompaction,
  onOpenChangeReview,
  onOpenSubagent,
  onOpenProjectFile,
  onSessionSelected,
  liveEnter = false,
  liveItemIds,
}: TimelineItemProps): ReactElement | null {
  if (item.kind === "model_retry") {
    return <ModelRetryTimelineItem item={item} liveEnter={liveEnter} />;
  }

  if (item.kind === "run_activity") {
    if (
      encloseAssistantMessages
      && !item.items.some((entry) => entry.kind === "tool" || entry.kind === "model_retry")
    ) {
      return null;
    }
    return (
      <RunActivityTimelineItem
        agentClient={agentClient}
        compactBubbleMode={encloseAssistantMessages}
        key={item.id}
        item={item}
        liveEnter={liveEnter}
        liveItemIds={liveItemIds}
        teamManaged={teamManaged}
        activeRunId={activeRunId}
        isCurrentActivity={isCurrentActivity}
        currentToolId={currentToolId}
        modelActivity={modelActivity}
        runProgress={runProgress}
        approvalErrors={approvalErrors}
        approvingToolId={approvingToolId}
        onOpenSubagent={onOpenSubagent}
        onOpenProjectFile={onOpenProjectFile}
        onChangeApproval={onChangeApproval}
      />
    );
  }

  if (item.kind === "tool_batch") {
    return (
      <ToolBatchTimelineItem
        agentClient={agentClient}
        key={item.id}
        item={item}
        liveEnter={liveEnter}
        liveItemIds={liveItemIds}
        teamManaged={teamManaged}
        activeRunId={activeRunId}
        currentToolId={currentToolId}
        modelActivity={modelActivity}
        approvalErrors={approvalErrors}
        approvingToolId={approvingToolId}
        onOpenSubagent={onOpenSubagent}
        onOpenProjectFile={onOpenProjectFile}
        onChangeApproval={onChangeApproval}
      />
    );
  }

  if (item.kind === "tool") {
    if (item.name === "compact_context") {
      return (
        <ContextCompactionTimelineItem
          canForce={canForceContextCompaction}
          item={item}
          liveEnter={liveEnter}
          onForce={onForceContextCompaction}
        />
      );
    }
    return (
      <ToolTimelineItem
        agentClient={agentClient}
        key={item.id}
        item={item}
        liveEnter={liveEnter}
        teamManaged={teamManaged}
        approvalActionable={item.runId === activeRunId}
        approvalError={approvalErrors[item.id] ?? null}
        isApproving={approvingToolId === item.id}
        onOpenSubagent={onOpenSubagent}
        onOpenProjectFile={onOpenProjectFile}
        variant="activity"
        onChangeApproval={onChangeApproval}
      />
    );
  }

  if (item.kind === "agent_message") {
    if (item.messageType === "task_result") return null;
    const senderTitle = conversationDisplayTitle(item.senderConversationId, item.senderTitle);
    return (
      <div
        className="chat-message-group flex w-full max-w-[var(--conversation-content-max-width)] flex-col items-end gap-[5px] self-center"
        data-live-enter={liveEnter ? "true" : undefined}
        data-role="user"
      >
        <button
          aria-label={`打开来源对话 ${senderTitle}`}
          className="inline-flex min-w-0 max-w-full items-center gap-[6px] rounded-[var(--app-radius)] px-[2px] py-[1px] text-[length:var(--app-font-size-control)] font-semibold text-[var(--app-muted-foreground)] hover:bg-[var(--app-hover)] hover:text-[var(--app-foreground)] focus-visible:outline-2 focus-visible:outline-[var(--app-focus-ring)] focus-visible:outline-offset-1"
          title={`打开来源对话：${senderTitle}`}
          type="button"
          onClick={() => onSessionSelected?.(item.senderConversationId)}
        >
          {agentAvatar !== null ? (
            <AgentAvatar avatar={agentAvatar} size="compact" />
          ) : agentAvatarSeed !== null ? (
            <SubagentAvatar icon={null} seed={agentAvatarSeed} size="compact" />
          ) : (
            <Bot aria-hidden="true" className="shrink-0" size={15} />
          )}
          <span className="min-w-0 truncate">
            {senderTitle}
          </span>
        </button>
        <article
          className="chat-message"
          data-role="user"
          data-status={item.status}
        >
          <TeamChatSourceContent content={item.content} />
        </article>
      </div>
    );
  }

  const copied = copiedMessageId === item.id;
  const editing = editingMessageId === item.id;
  const isForking = forkingMessageId === item.id;
  const renderedReasoningContent = item.reasoningContent?.trim() ?? "";
  const renderedMessageContent = item.role === "assistant"
    ? stripLeadingThinkingSummary(item.content)
    : item.content;
  const canEdit = item.role === "user" && item.groupSource === undefined && questionAnswer === null && item.id === latestUserMessageId;
  const showMessageMeta = item.role === "user"
    || canShowCompletionTime
    || canCopyMessage
    || canForkMessage
    || canEdit;
  const hasMessageBody = item.role === "assistant"
    || renderedMessageContent.length > 0
    || item.attachments.length > 0;
  const messageAttachments = item.attachments.length > 0 ? (
    <AttachmentStrip variant="message">
      {item.attachments.map((attachment) => (
        <AttachmentChip
          agentClient={agentClient}
          key={attachment.id}
          attachment={attachment}
        />
      ))}
    </AttachmentStrip>
  ) : null;

  return (
    <div
      className="chat-message-group"
      data-latest-assistant={!encloseAssistantMessages && isLatestAssistantMessage ? "true" : undefined}
      data-live-enter={liveEnter ? "true" : undefined}
      data-role={item.role}
    >
      {item.role === "user" ? <TeamChatSourceHeader content={item.content} source={item.groupSource} conversations={sourceConversations} onOpenConversation={onSessionSelected} /> : null}
      {item.role === "user" ? messageAttachments : null}
      {encloseAssistantMessages && item.role === "assistant" ? (
        item.status === "failed" ? (
          <ChatMessageBubble enclosed role="assistant" status={item.status}>
            <ConversationErrorContent content={item.content} />
          </ChatMessageBubble>
        ) : item.continuationMessages !== undefined ? (
          <div className="flex min-w-0 max-w-full flex-col items-start gap-2">
            {item.continuationMessages.map((message) => {
              const text = stripLeadingThinkingSummary(message.content);
              return (
                <div
                  key={message.id}
                  className="flex min-w-0 max-w-full flex-col items-start gap-1"
                  data-conversation-timeline-item={message.id}
                >
                  {message.status === "failed" ? (
                    <ChatMessageBubble enclosed role="assistant" status={message.status}>
                      <ConversationErrorContent content={message.content} />
                    </ChatMessageBubble>
                  ) : text.length > 0 ? (
                    <ChatMessageBubble enclosed role="assistant" status={message.status}>
                      <VoiceReplyContent
                        content={text}
                        messageId={message.id}
                        streaming={message.status === "streaming"}
                      />
                    </ChatMessageBubble>
                  ) : null}
                </div>
              );
            })}
          </div>
        ) : (
          <>
            {renderedMessageContent.length > 0 ? (
              <ChatMessageBubble enclosed role="assistant" status={item.status}>
                <VoiceReplyContent
                  key={item.id}
                  messageId={item.id}
                  content={renderedMessageContent}
                  streaming={item.status === "streaming"}
                />
              </ChatMessageBubble>
            ) : null}
          </>
        )
      ) : hasMessageBody ? (
        <ChatMessageBubble role={item.role} status={item.status}>
          {questionAnswer === null ? null : (
            <button type="button" onClick={() => void onLocateQuestion(questionAnswer)}
              title={`跳到提问：${questionAnswer.questions.map((prompt) => prompt.question).join("；")}`}
              className="flex max-w-full min-w-0 items-center gap-[5px] rounded-[var(--app-radius-small)] border-0 bg-[var(--app-status-info-bg)] px-2 py-1 text-left text-[length:var(--app-font-size-control)] font-medium text-[var(--app-status-info-fg)] hover:underline focus-visible:outline-2 focus-visible:outline-[var(--app-focus-ring)]">
              <MessageCircleQuestion aria-hidden="true" size={14} className="shrink-0" />
              <span className="min-w-0 truncate">提问：{questionAnswer.questions.map((prompt) => prompt.question).join("；")}</span>
            </button>
          )}
          {item.role === "assistant" && item.status === "failed" ? (
            <ConversationErrorContent content={item.content} />
          ) : item.role === "assistant" ? (
            <>
              {item.continuationMessages !== undefined ? item.continuationMessages.map((message) => (
                <div key={message.id} data-conversation-timeline-item={message.id}>
                  <VoiceReplyContent messageId={message.id} content={stripLeadingThinkingSummary(message.content)} streaming={message.status === "streaming"} />
                </div>
              )) : <>
              {renderedReasoningContent.length > 0 ? (
                <AssistantReasoningBlock
                  content={renderedReasoningContent}
                  key={item.status}
                  streaming={item.status === "streaming"}
                />
              ) : null}
              {renderedMessageContent.length > 0
                ? <VoiceReplyContent key={item.id} messageId={item.id} content={renderedMessageContent} streaming={item.status === "streaming"} />
                : null}
              </>}
            </>
          ) : questionAnswer !== null ? (
            <UserMessageContent content={questionAnswer.questions.map((prompt) =>
              questionAnswer.questions.length === 1
                ? questionAnswer.answers?.[prompt.id] ?? ""
                : `${prompt.title}：${questionAnswer.answers?.[prompt.id] ?? ""}`,
            ).join("\n\n")} />
          ) : (
            renderedMessageContent.length > 0 ? (
              <TeamChatSourceContent content={renderedMessageContent} source={item.groupSource}>
                <UserMessageContent content={renderedMessageContent} immediate={liveEnter} />
              </TeamChatSourceContent>
            ) : null
          )}
        </ChatMessageBubble>
      ) : null}
      {item.role === "assistant" ? messageAttachments : null}
      {afterMessage}
      {changeCards !== undefined && changeCards.length > 0 && onOpenChangeReview !== undefined ? (
        <div
          className="chat-message-group gap-[5px]"
          data-live-enter={liveEnter ? "true" : undefined}
          data-role="assistant"
        >
          {changeCards.map((change) => (
            <ConversationChangesCard
              key={change.runId}
              summary={change.summary}
              onReview={(path) => onOpenChangeReview(change.runId, path)}
            />
          ))}
        </div>
      ) : null}
      {controlPreview && <TurnPreviews {...controlPreview} />}
      {showMessageMeta ? <ChatMessageMeta role={item.role} content={item.content} createdAt={item.createdAt}
        completedAt={canShowCompletionTime ? (item.completedAt ?? (encloseAssistantMessages ? item.createdAt : null)) : null} copied={copied} editing={editing}
        {...(canCopyMessage ? { onCopy: () => void onCopyMessage(item) } : {})}
        {...(canEdit ? { onEdit: () => onEditMessage(item) } : {})}>
        {item.role === "assistant" && canForkMessage ? <IconButton disabled={isForking}
          label={isForking ? "正在创建分支对话" : "从此回复创建分支对话"} size="compact" type="button" variant="quiet" onClick={() => void onForkMessage(item)}>
          {isForking ? <Spinner aria-hidden="true" size={13} /> : <GitFork aria-hidden="true" size={13} strokeWidth={1.75} />}
        </IconButton> : null}
      </ChatMessageMeta> : null}
    </div>
  );
}, areTimelineItemPropsEqual);
