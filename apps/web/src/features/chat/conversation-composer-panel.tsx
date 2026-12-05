import type { ReactElement, RefObject } from "react";
import { Bot, MessageSquareText, Pencil, X } from "lucide-react";
import type { ConversationSummary, ProjectSummary } from "@agent/protocol";
import { IconButton } from "@agent/ui";
import { MessageReferenceQuote } from "../../components/markdown/message-reference-quote.js";
import type { AgentClient } from "../../runtime/index.js";
import { useWorkbenchUiStore } from "../../stores/workbench-ui-store.js";
import { ConversationProjectPicker } from "../projects/conversation-project-picker.js";
import type { ProjectSession } from "../projects/project-session-model.js";
import { ProviderCacheStatus } from "./context-usage-indicator.js";
import { AttachmentChip, AttachmentStrip } from "./conversation-attachments.js";
import {
  ConversationComposerPopovers,
  renderComposerReferenceIcon,
  renderConversationReferenceAvatar,
} from "./conversation-composer-popovers.js";
import { ConversationComposerToolbar } from "./conversation-composer-toolbar.js";
import { ConversationChangesBadge } from "./conversation-file-changes.js";
import { findMentionQuery, findSlashQuery } from "./conversation-mentions.js";
import {
  ConversationPendingMessageQueue,
  SubagentApprovalQueue,
} from "./conversation-pending-queue.js";
import { ConversationTaskListPanel } from "./conversation-task-list-panel.js";
import { QueryTextarea } from "./query-textarea.js";
import type { ConversationWorkspaceState } from "./use-conversation-workspace-state.js";
import { UserQuestionPanel } from "./user-question-panel.js";

export function ConversationComposerPanel({
  active,
  agentClient,
  canAddProjects,
  composerOverlayRef,
  composerRef,
  groupChat,
  isAddingProject,
  onAddProject,
  onOpenTeamConversation,
  onSessionSelected,
  onSessionUpdated,
  project,
  projects,
  relatedSessions,
  session,
  state,
  teamManaged,
}: {
  active: boolean;
  agentClient: AgentClient;
  canAddProjects: boolean;
  composerOverlayRef: RefObject<HTMLDivElement | null>;
  composerRef: RefObject<HTMLTextAreaElement | null>;
  groupChat: { instanceId: string } | null;
  isAddingProject: boolean;
  onAddProject: (() => Promise<ProjectSummary | null>) | undefined;
  onOpenTeamConversation: ((
    conversation: ProjectSession,
    sourceConversationId?: string,
    timelineItemId?: string,
  ) => void) | undefined;
  onSessionSelected: ((sessionId: string) => void) | undefined;
  onSessionUpdated: ((conversation: ConversationSummary) => void) | undefined;
  project: ProjectSummary | null;
  projects: readonly ProjectSummary[];
  relatedSessions: readonly ProjectSession[];
  session: ProjectSession;
  state: ConversationWorkspaceState;
  teamManaged: boolean;
}): ReactElement {
  const {
    actions,
    attachments,
    canChangeProject,
    composer,
    composerValue,
    conversationAgentAvatars,
    editingPendingMessageId,
    isEndedSubagent,
    isRunning,
    isSending,
    mentions,
    modelState,
    timelineSession,
    timelineView,
    usage,
  } = state;

  return (
    <div ref={composerOverlayRef} className="conversation-workspace__composer-overlay">
      {groupChat !== null ? null : timelineSession.taskList !== null ? (
        <ConversationTaskListPanel
          active={active}
          allowClose={teamManaged || !isEndedSubagent}
          fileChanges={timelineView.activeFileChanges}
          onOpenReview={path => actions.openChangeReview(timelineSession.activeRunId, path)}
          isActioning={actions.taskListAction !== null || isEndedSubagent}
          isRunActive={isRunning}
          lastRunStatus={session.lastRunStatus}
          taskList={timelineSession.taskList}
          onClose={() => void actions.handleCloseTaskList()}
        />
      ) : timelineView.activeFileChanges !== undefined ? (
        <div className="mx-auto mb-[5px] max-w-full">
          <ConversationChangesBadge
            summary={timelineView.activeFileChanges}
            onReview={path => actions.openChangeReview(timelineSession.activeRunId, path)}
          />
        </div>
      ) : null}

      {groupChat === null && timelineView.queuedMessages.length > 0 ? (
        <ConversationPendingMessageQueue
          agentClient={agentClient}
          actioningMessageId={actions.pendingMessageActionId}
          editingMessageId={editingPendingMessageId}
          messages={timelineView.queuedMessages}
          paused={timelineSession.pendingQueuePaused}
          onTogglePaused={actions.handleTogglePendingQueuePaused}
          onDelete={actions.handleDeletePendingMessage}
          onEdit={composer.handleEditPendingMessage}
          onReorder={actions.handleReorderPendingMessages}
          onPromote={actions.handlePromotePendingMessage}
        />
      ) : null}

      {groupChat === null && timelineSession.subagentApprovals.length > 0 ? (
        <SubagentApprovalQueue
          approvalErrors={actions.approvalErrors}
          approvals={timelineSession.subagentApprovals}
          approvingToolId={actions.approvingToolId}
          onChangeApproval={actions.handleChangeApproval}
          {...(onOpenTeamConversation === undefined && onSessionSelected === undefined
            ? {}
            : {
                onOpenSubagent: (conversationId: string) => {
                  const conversation = relatedSessions.find(
                    (candidate) => candidate.id === conversationId,
                  );
                  if (conversation !== undefined && onOpenTeamConversation !== undefined) {
                    onOpenTeamConversation(conversation, session.id);
                    return;
                  }
                  onSessionSelected?.(conversationId);
                },
              })}
        />
      ) : null}

      {groupChat === null ? (
        <UserQuestionPanel key={session.id} agentClient={agentClient} conversationId={session.id} active={active} />
      ) : null}
      <form className="conversation-workspace__composer" onSubmit={(event) => void composer.handleSubmit(event)}>
        <div className="conversation-workspace__composer-surface">
          {groupChat !== null && composer.groupReply !== null ? (
            <div className="flex min-w-0 items-center gap-[5px] border-b border-[var(--app-border)] px-2 py-[5px] text-[length:var(--app-font-size-control)] text-[var(--app-muted-foreground)]" role="status">
              <MessageSquareText size={14} className="shrink-0" />
              <div className="min-w-0 flex-1">
                <MessageReferenceQuote
                  senderName={composer.groupReply.senderName}
                  content={composer.groupReply.content}
                  avatar={composer.groupReply.senderConversationId === null
                    ? undefined
                    : renderConversationReferenceAvatar(conversationAgentAvatars, {
                        kind: "message",
                        id: composer.groupReply.id,
                        sourceKind: "group",
                        containerId: groupChat.instanceId,
                        senderName: composer.groupReply.senderName,
                        senderConversationId: composer.groupReply.senderConversationId,
                        content: composer.groupReply.content,
                        createdAt: composer.groupReply.createdAt,
                      })}
                  onOpen={() => useWorkbenchUiStore.getState().openTeamChat({
                    instanceId: groupChat.instanceId,
                    messageId: composer.groupReply!.id,
                  })}
                />
              </div>
              <IconButton label="取消引用回复" size="compact" onClick={() => composer.setGroupReply(null)}>
                <X size={14} />
              </IconButton>
            </div>
          ) : null}
          {composer.isEditingComposerMessage ? (
            <div className="conversation-workspace__editing" role="status">
              <Pencil aria-hidden="true" size={14} />
              <span>{editingPendingMessageId === null ? "正在编辑最新消息" : "正在编辑排队消息"}</span>
              <IconButton
                disabled={isSending || actions.pendingMessageActionId !== null}
                label="取消编辑"
                size="compact"
                type="button"
                variant="quiet"
                onClick={composer.handleCancelEditing}
              >
                <X aria-hidden="true" size={14} />
              </IconButton>
            </div>
          ) : null}
          {isEndedSubagent ? (
            <div className="conversation-workspace__readonly" role="status">
              <Bot aria-hidden="true" size={14} />
              <span>Subagent 已结束，可查看完整过程</span>
            </div>
          ) : null}
          {canChangeProject && onAddProject !== undefined ? (
            <div className="conversation-workspace__composer-project">
              <span>项目</span>
              <ConversationProjectPicker
                canAddProjects={canAddProjects}
                disabled={isRunning || isSending || actions.isChangingProject}
                isAddingProject={isAddingProject}
                projects={projects}
                selectedProjectId={session.projectId}
                onAddProject={onAddProject}
                onProjectChange={actions.handleChangeProject}
              />
            </div>
          ) : null}
          {attachments.composerAttachments.length > 0 ? (
            <AttachmentStrip variant="draft">
              {attachments.composerAttachments.map((attachment) => (
                <AttachmentChip
                  agentClient={agentClient}
                  key={attachment.id}
                  attachment={attachment}
                  isRemoving={attachments.removingAttachmentId === attachment.id}
                  {...(attachments.draftAttachmentPreviewUrls[attachment.id] === undefined
                    ? {}
                    : { previewUrl: attachments.draftAttachmentPreviewUrls[attachment.id] })}
                  onRemove={() => void attachments.handleRemoveAttachment(attachment)}
                />
              ))}
            </AttachmentStrip>
          ) : null}
          <div className="conversation-workspace__composer-input">
            <ConversationComposerPopovers
              conversationAgentAvatars={conversationAgentAvatars}
              groupChat={groupChat}
              mentionOptions={mentions.mentionOptions}
              mentionQuery={mentions.mentionQuery}
              mentionSelectionIndex={mentions.mentionSelectionIndex}
              onMentionOptionClick={mentions.handleMentionOptionClick}
              onSlashCommandClick={mentions.handleSlashCommandClick}
              projects={projects}
              relatedSessions={relatedSessions}
              slashOptions={mentions.slashOptions}
              slashQuery={mentions.slashQuery}
            />
            <QueryTextarea
              onFocus={composer.composerHistory.onFocus}
              textareaRef={composerRef}
              aria-label="输入任务"
              query={mentions.mentionQuery ?? mentions.slashQuery}
              references={mentions.composerReferences}
              renderReferenceIcon={renderComposerReferenceIcon({
                activeProjectFileMentions: mentions.activeProjectFileMentions,
                composerValue,
                conversationAgentAvatars,
                groupChat,
                relatedSessions,
                selectedConversationMentions: mentions.selectedConversationMentions,
                selectedTeamMentions: mentions.selectedTeamMentions,
              })}
              onReferenceDelete={(range) => {
                mentions.changeComposerValue(composerValue.slice(0, range.start) + composerValue.slice(range.end), range.start);
                mentions.setMentionQuery(null);
                mentions.setSlashQuery(null);
                queueMicrotask(() => composerRef.current?.setSelectionRange(range.start, range.start));
              }}
              disabled={isSending || actions.pendingMessageActionId !== null || modelState.isModelUnavailable || isEndedSubagent}
              placeholder={isEndedSubagent
                ? "Subagent 已结束，可查看完整过程"
                : modelState.isModelUnavailable
                  ? "请先在设置中配置模型"
                  : modelState.selectedAgent === undefined
                    ? "输入任务"
                    : `向 ${modelState.selectedAgent.name} 输入任务`}
              rows={2}
              value={composerValue}
              onValueChange={mentions.changeComposerValue}
              onClick={(event) => {
                const nextMentionQuery = findMentionQuery(
                  composerValue,
                  event.currentTarget.selectionStart,
                );
                mentions.setMentionQuery(nextMentionQuery);
                mentions.setSlashQuery(nextMentionQuery === null
                  ? findSlashQuery(
                    composerValue,
                    event.currentTarget.selectionStart,
                  )
                  : null);
                mentions.setMentionSelectionIndex(0);
              }}
              onKeyDown={(event) => {
                if (!composer.composerHistory.onKeyDown(event)) composer.handleComposerKeyDown(event);
              }}
              onPaste={attachments.handlePasteAttachments}
            />
          </div>
          <ConversationComposerToolbar
            groupChat={groupChat}
            onSessionUpdated={onSessionUpdated}
            project={project}
            session={session}
            state={state}
            teamManaged={teamManaged}
          />
        </div>
        {modelState.showContextUsage && active ? (
          <ProviderCacheStatus
            key={usage.usageConversationId}
            usage={usage.lastProviderUsage?.conversationId === usage.usageConversationId
              ? usage.lastProviderUsage.usage
              : null}
          />
        ) : null}
      </form>
    </div>
  );
}
