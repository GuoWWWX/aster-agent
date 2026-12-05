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
import { AgentMarkdown } from "../../components/markdown/agent-markdown.js";
import type { AgentClient } from "../../runtime/index.js";
import type { AgentProfile } from "../../stores/agent-directory-store.js";
import { AgentAvatar, SubagentAvatar } from "../team/agent-avatar.js";
import { TeamChatSourceContent, TeamChatSourceHeader } from "../team/team-chat-source-content.js";
import { ChatMessageBubble } from "./chat-message-bubble.js";
import { ChatMessageMeta } from "./chat-message-meta.js";
import type { LiveToolOutput } from "./command-tool-result-model.js";
import { AttachmentChip, AttachmentStrip } from "./conversation-attachments.js";
import { ContextCompactionTimelineItem } from "./conversation-compaction-item.js";
import { ConversationErrorContent } from "./conversation-error.js";
import { ConversationChangesCard } from "./conversation-file-changes.js";
import type { ModelActivity, RunProgress } from "./conversation-run-progress.js";
import {
  AssistantReasoningBlock,
  ModelRetryTimelineItem,
} from "./conversation-timeline-blocks.js";
import {
  stripLeadingThinkingSummary,
  type TimelineDisplayItem,
} from "./conversation-timeline-projection.js";
import { ToolTimelineItem } from "./conversation-tool-timeline-item.js";
import {
  RunActivityTimelineItem,
  ToolBatchTimelineItem,
} from "./conversation-tool-timeline.js";
import type { TaskFileChangeSummary } from "./task-file-change-summary.js";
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
  afterMessage?: ReactNode;
  changeCards?: readonly TimelineChangeCard[] | undefined;
  item: TimelineDisplayItem;
  sourceConversations: readonly Pick<ConversationSummary, "id" | "title" | "agentId" | "avatarIcon">[];
  questionAnswer: UserQuestion | null;
  onLocateQuestion: (question: UserQuestion) => Promise<void>;
  agentAvatar: AgentProfile["avatar"] | null;
  agentAvatarSeed: string | null;
  teamManaged: boolean;
  activeRunId: string | null;
  isCurrentActivity: boolean;
  latestActiveToolId: string | null;
  currentToolId: string | null;
  modelActivity: ModelActivity | null;
  runProgress: RunProgress | null;
  approvalErrors: Readonly<Record<string, string>>;
  approvingToolId: string | null;
  canCopyMessage: boolean;
  canForceContextCompaction: boolean;
  canForkMessage: boolean;
  canShowCompletionTime: boolean;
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
  liveToolOutputs: Readonly<Record<string, LiveToolOutput>>;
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
    && previous.files.every((file, index) => file === next.files[index])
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
      (previous.latestActiveToolId === toolId) !== (next.latestActiveToolId === toolId)
      || (previous.currentToolId === toolId) !== (next.currentToolId === toolId)
      || previous.approvalErrors[toolId] !== next.approvalErrors[toolId]
      || (previous.approvingToolId === toolId) !== (next.approvingToolId === toolId)
      || previous.liveToolOutputs[toolId] !== next.liveToolOutputs[toolId]
    ) {
      return false;
    }
  }
  return true;
}

function areTimelineItemPropsEqual(
  previous: TimelineItemProps,
  next: TimelineItemProps,
): boolean {
  if (
    previous.item !== next.item
    || previous.agentClient !== next.agentClient
    || previous.teamManaged !== next.teamManaged
    || previous.afterMessage !== next.afterMessage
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
      previous.activeRunId === next.activeRunId
      && previous.modelActivity === next.modelActivity
      && areToolStatesEqualForIds(previous, next, item.tools.map((tool) => tool.id))
    );
  }

  return (
    previous.activeRunId === next.activeRunId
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
  afterMessage,
  changeCards,
  item,
  sourceConversations,
  questionAnswer,
  onLocateQuestion,
  agentAvatar,
  agentAvatarSeed,
  teamManaged,
  activeRunId,
  isCurrentActivity,
  latestActiveToolId,
  currentToolId,
  modelActivity,
  runProgress,
  approvalErrors,
  approvingToolId,
  canCopyMessage,
  canForceContextCompaction,
  canForkMessage,
  canShowCompletionTime,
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
  liveToolOutputs,
}: TimelineItemProps): ReactElement | null {
  if (item.kind === "model_retry") {
    return <ModelRetryTimelineItem item={item} />;
  }

  if (item.kind === "run_activity") {
    return (
      <RunActivityTimelineItem
        agentClient={agentClient}
        key={item.id}
        item={item}
        teamManaged={teamManaged}
        activeRunId={activeRunId}
        isCurrentActivity={isCurrentActivity}
        latestActiveToolId={latestActiveToolId}
        currentToolId={currentToolId}
        modelActivity={modelActivity}
        runProgress={runProgress}
        approvalErrors={approvalErrors}
        approvingToolId={approvingToolId}
        onOpenSubagent={onOpenSubagent}
        onOpenProjectFile={onOpenProjectFile}
        onChangeApproval={onChangeApproval}
        liveToolOutputs={liveToolOutputs}
      />
    );
  }

  if (item.kind === "tool_batch") {
    return (
      <ToolBatchTimelineItem
        agentClient={agentClient}
        key={item.id}
        item={item}
        teamManaged={teamManaged}
        activeRunId={activeRunId}
        latestActiveToolId={latestActiveToolId}
        currentToolId={currentToolId}
        modelActivity={modelActivity}
        approvalErrors={approvalErrors}
        approvingToolId={approvingToolId}
        onOpenSubagent={onOpenSubagent}
        onOpenProjectFile={onOpenProjectFile}
        onChangeApproval={onChangeApproval}
        liveToolOutputs={liveToolOutputs}
      />
    );
  }

  if (item.kind === "tool") {
    if (item.name === "compact_context") {
      return (
        <ContextCompactionTimelineItem
          canForce={canForceContextCompaction}
          item={item}
          onForce={onForceContextCompaction}
        />
      );
    }
    return (
      <ToolTimelineItem
        agentClient={agentClient}
        key={item.id}
        item={item}
        teamManaged={teamManaged}
        latestActiveToolId={latestActiveToolId}
        approvalActionable={item.runId === activeRunId}
        approvalError={approvalErrors[item.id] ?? null}
        isApproving={approvingToolId === item.id}
        onOpenSubagent={onOpenSubagent}
        onOpenProjectFile={onOpenProjectFile}
        variant="activity"
        onChangeApproval={onChangeApproval}
        liveOutput={liveToolOutputs[item.id]}
      />
    );
  }

  if (item.kind === "agent_message") {
    if (item.messageType === "task_result") return null;
    return (
      <div
        className="chat-message-group flex w-full max-w-[var(--conversation-content-max-width)] flex-col items-end gap-[5px] self-center"
        data-role="user"
      >
        <button
          aria-label={`打开来源对话 ${item.senderTitle}`}
          className="inline-flex min-w-0 max-w-full items-center gap-[6px] rounded-[var(--app-radius)] px-[2px] py-[1px] text-[length:var(--app-font-size-control)] font-semibold text-[var(--app-muted-foreground)] hover:bg-[var(--app-hover)] hover:text-[var(--app-foreground)] focus-visible:outline-2 focus-visible:outline-[var(--app-focus-ring)] focus-visible:outline-offset-1"
          title={`打开来源对话：${item.senderTitle}`}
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
            {item.senderTitle}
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
    <div className="chat-message-group" data-role={item.role}>
      {item.role === "user" ? <TeamChatSourceHeader content={item.content} source={item.groupSource} conversations={sourceConversations} onOpenConversation={onSessionSelected} /> : null}
      {item.role === "user" ? messageAttachments : null}
      {hasMessageBody ? (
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
                  <AgentMarkdown content={stripLeadingThinkingSummary(message.content)} streaming={message.status === "streaming"} />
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
                ? <AgentMarkdown content={renderedMessageContent} streaming={item.status === "streaming"} />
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
            renderedMessageContent.length > 0 ? <TeamChatSourceContent content={renderedMessageContent} source={item.groupSource} /> : null
          )}
        </ChatMessageBubble>
      ) : null}
      {item.role === "assistant" ? messageAttachments : null}
      {afterMessage}
      {changeCards !== undefined && changeCards.length > 0 && onOpenChangeReview !== undefined ? (
        <div className="chat-message-group gap-[5px]" data-role="assistant">
          {changeCards.map((change) => (
            <ConversationChangesCard
              key={change.runId}
              summary={change.summary}
              onReview={(path) => onOpenChangeReview(change.runId, path)}
            />
          ))}
        </div>
      ) : null}
      {showMessageMeta ? <ChatMessageMeta role={item.role} content={item.content} createdAt={item.createdAt}
        completedAt={canShowCompletionTime ? item.completedAt ?? null : null} copied={copied} editing={editing}
        {...(canCopyMessage ? { onCopy: () => void onCopyMessage(item) } : {})}
        {...(canEdit ? { onEdit: () => onEditMessage(item) } : {})}>
        {item.role === "assistant" && canForkMessage ? <IconButton disabled={isForking}
          label={isForking ? "正在创建分支对话" : "从此回复创建分支对话"} size="compact" type="button" variant="quiet" onClick={() => void onForkMessage(item)}>
          {isForking ? <Spinner aria-hidden="true" size={14} /> : <GitFork aria-hidden="true" size={14} />}
        </IconButton> : null}
      </ChatMessageMeta> : null}
    </div>
  );
}, areTimelineItemPropsEqual);
