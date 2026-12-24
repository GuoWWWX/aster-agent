import { useCallback, useEffect, useState, type ReactElement, type RefObject } from "react";
import { AtSign, Bot, MessageSquareText, Pencil, X } from "lucide-react";
import type { ConversationSummary, ConversationToolItem, ProjectSummary } from "@agent/protocol";
import { IconButton, showMessage } from "@agent/ui";
import {
  clearActiveWorkbenchDrag,
  getActiveWorkbenchDrag,
  readWorkbenchDragData,
  subscribeWorkbenchDrag,
} from "@/shared/ui/conversation-drag.js";
import { MessageReferenceQuote } from "../../../components/markdown/message-reference-quote.js";
import type { AgentClient } from "@agent/client";
import { ConversationWidgetSlotRenderer } from "../../../shared/extensions/index.js";
import { useWorkbenchUiStore } from "../../../stores/workbench-ui-store.js";
import { findSessionCompanion, isCompanionSession, useCompanionsStore } from "../../companions/use-companions-store.js";
import { ConversationProjectPicker } from "../../projects/sessions/conversation-project-picker.js";
import type { ProjectSession } from "../../projects/sessions/project-session-model.js";
import { AttachmentChip, AttachmentStrip } from "./conversation-attachments.js";
import {
  ConversationComposerPopovers,
  renderComposerReferenceIcon,
  renderConversationReferenceAvatar,
} from "./conversation-composer-popovers.js";
import {
  ConversationComposerLeadingAction,
  ConversationComposerPrimaryActions,
  ConversationComposerToolbar,
} from "./conversation-composer-toolbar.js";
import { ConversationApprovalQueue } from "./conversation-approval-queue.js";
import { ConversationChangesBadge } from "../deliveries/conversation-file-changes.js";
import { findMentionQuery, findSlashQuery } from "./conversation-mentions.js";
import {
  ConversationPendingMessageQueue,
  SubagentApprovalQueue,
} from "./conversation-pending-queue.js";
import { ConversationTaskListPanel } from "../session/conversation-task-list-panel.js";
import type { ComposerInputHandle, ComposerLayoutMetrics } from "./composer-input-handle.js";
import { ComposerMarkdownEditor } from "./composer-markdown-editor.js";
import type { ConversationWorkspaceState } from "../session/use-conversation-workspace-state.js";
import { useConversationVoice } from "./use-conversation-voice.js";
import { ConversationDisplayPreview } from "../../display/display-workspace.js";
import { ComputerAccessPanel } from "./computer-access-panel.js";
import { UserQuestionPanel } from "./user-question-panel.js";
import { VoiceSessionBar } from "../../voice/voice-session-bar.js";

const SINGLE_LINE_COLLAPSE_RESERVED_PX = 160;
let measureCanvasContext: CanvasRenderingContext2D | null | undefined;

function measureSingleLineTextWidth(text: string, font: string): number | null {
  if (typeof document === "undefined") return null;
  if (typeof navigator !== "undefined" && /\bjsdom\b/i.test(navigator.userAgent)) return null;
  if (measureCanvasContext === undefined) {
    try {
      measureCanvasContext = document.createElement("canvas").getContext("2d");
    } catch {
      measureCanvasContext = null;
    }
  }
  if (measureCanvasContext === null) return null;
  if (font.length > 0) measureCanvasContext.font = font;
  return measureCanvasContext.measureText(text).width;
}

function shouldUseMultilineComposer(
  current: boolean,
  metrics: ComposerLayoutMetrics,
): boolean {
  if (metrics.displayValue.length === 0) return false;
  if (metrics.displayValue.includes("\n") || metrics.isWrapped) return true;
  if (!current) return false;
  if (metrics.clientWidth <= 0) return false;
  const measuredWidth = measureSingleLineTextWidth(metrics.displayValue, metrics.font);
  if (measuredWidth === null) return false;
  const singleLineSafeWidth = Math.max(0, metrics.clientWidth - SINGLE_LINE_COLLAPSE_RESERVED_PX);
  return measuredWidth > singleLineSafeWidth;
}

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
  composerRef: RefObject<ComposerInputHandle | null>;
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
    userQuestions,
  } = state;
  const [mentionDropState, setMentionDropState] = useState<{ title: string; invalid: boolean } | null>(null);
  const [isMultilineComposer, setIsMultilineComposer] = useState<boolean>(() => composerValue.includes("\n"));
  const handleComposerLayoutMetrics = useCallback((metrics: ComposerLayoutMetrics) => {
    setIsMultilineComposer((current) => shouldUseMultilineComposer(current, metrics));
  }, []);
  const [activeConversationDragId, setActiveConversationDragId] = useState<string | null>(() => {
    const drag = getActiveWorkbenchDrag();
    return drag?.kind === "conversation" ? drag.conversation.id : null;
  });

  useEffect(
    () => subscribeWorkbenchDrag(() => {
      const drag = getActiveWorkbenchDrag();
      setActiveConversationDragId(drag?.kind === "conversation" ? drag.conversation.id : null);
      if (drag === null) setMentionDropState(null);
    }),
    [],
  );

  const companion = useCompanionsStore((store) => findSessionCompanion(store.companions, session));
  const isCompanionChat = useCompanionsStore((store) => isCompanionSession(store.companions, session));
  const canHandoff = !modelState.isMockRuntime && !teamManaged && !session.isArchived
    && session.threadKind === "agent" && onOpenTeamConversation !== undefined;
  const handoff = async (source: Parameters<typeof actions.handleHandoff>[0]) => {
    const child = await actions.handleHandoff(source);
    if (child) onOpenTeamConversation?.({ ...child, pinOrder: child.pinOrder ?? null }, session.id);
  };
  const showProjectPicker = !isCompanionChat && canChangeProject && onAddProject !== undefined;
  const canAcceptConversationMention = groupChat === null && !isEndedSubagent;
  const isConversationDragReady =
    activeConversationDragId !== null
    && activeConversationDragId !== session.id
    && canAcceptConversationMention;
  const planMode = !groupChat && /^\/plan(?:\s|$)/iu.test(composerValue);
  const hasTopChrome = planMode ||
    (groupChat !== null && composer.groupReply !== null)
    || composer.isEditingComposerMessage
    || isEndedSubagent
    || showProjectPicker
    || attachments.composerAttachments.length > 0
    || mentions.mentionQuery !== null
    || mentions.slashQuery !== null;

  const currentActiveRunId = timelineSession.activeRunId ?? session.activeRunId;
  const pendingCurrentApprovals = groupChat !== null || currentActiveRunId === null
    ? []
    : state.paging.timeline.filter(
        (item): item is ConversationToolItem =>
          item.kind === "tool"
          && item.status === "awaiting_approval"
          && item.runId === currentActiveRunId,
      );
  const { handleOpenVoiceSettings, voice } = useConversationVoice({
    active,
    agentClient,
    conversationTitle: session.title,
    groupChat,
    onFocusConversation: () => {
      const uiStore = useWorkbenchUiStore.getState();
      if (groupChat !== null) {
        uiStore.openTeamChat({ instanceId: groupChat.instanceId });
      } else {
        uiStore.closeTeamChat();
        onSessionSelected?.(session.id);
      }
      uiStore.setActiveActivity("conversations");
    },
    pendingCurrentApprovals,
    sessionId: session.id,
    state,
  });

  return (
    <div
      ref={composerOverlayRef}
      className="conversation-workspace__composer-overlay"
      data-selection-ignore="true"
    >
      {groupChat !== null ? null : timelineSession.taskList !== null ? (
        <ConversationTaskListPanel
          relatedSessions={relatedSessions}
          active={active}
          allowClose={teamManaged || !isEndedSubagent}
          fileChanges={timelineView.activeFileChanges}
          onOpenReview={path => actions.openChangeReview(timelineSession.activeRunId, path)}
          isActioning={actions.taskListAction !== null || isEndedSubagent || actions.pendingMessageActionId !== null}
          {...(canHandoff ? {
            onHandoff: (taskId: string, updatedAt: string) => void handoff({ kind: "task", taskId, updatedAt }),
            onOpenChild: (id: string) => {
              const child = relatedSessions.find(candidate => candidate.id === id);
              if (child) onOpenTeamConversation?.(child, session.id);
              else void actions.locateHandoff(id).then(result => {
                if (result) onOpenTeamConversation?.({ ...result, pinOrder: result.pinOrder ?? null }, session.id);
              });
            },
          } : {})}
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
          {...(canHandoff ? { onHandoff: (pendingMessageId: string) => void handoff({ kind: "queue", pendingMessageId }) } : {})}
        />
      ) : null}

      {groupChat === null && pendingCurrentApprovals.length > 0 ? (
        <ConversationApprovalQueue
          approvalErrors={actions.approvalErrors}
          approvals={pendingCurrentApprovals}
          approvingToolId={actions.approvingToolId}
          onChangeApproval={actions.handleChangeApproval}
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
        <ComputerAccessPanel key={`computer-access-${session.id}`} agentClient={agentClient} conversationId={session.id} />
      ) : null}

      {groupChat === null ? (
        <UserQuestionPanel active={active} controller={userQuestions} />
      ) : null}
      {active && groupChat === null && (isRunning || currentActiveRunId !== null) ? (
        <ConversationDisplayPreview agentClient={agentClient} conversationId={session.id} />
      ) : null}
      <VoiceSessionBar voice={voice} onOpenSettings={handleOpenVoiceSettings} />
      <form
        className="conversation-workspace__composer"
        data-conversation-drag={isConversationDragReady ? "true" : undefined}
        data-mention-droppable={canAcceptConversationMention ? "true" : "false"}
        onDragLeave={(event) => {
          if (
            !(event.relatedTarget instanceof Node)
            || !event.currentTarget.contains(event.relatedTarget)
          ) {
            setMentionDropState(null);
          }
        }}
        onDragOver={(event) => {
          const payload = getActiveWorkbenchDrag() ?? readWorkbenchDragData(event.dataTransfer);
          if (payload === null || payload.kind !== "conversation" || groupChat !== null || isEndedSubagent) {
            setMentionDropState(null);
            return;
          }
          event.preventDefault();
          event.stopPropagation();
          const invalid = payload.conversation.id === session.id;
          event.dataTransfer.dropEffect = invalid ? "none" : "copy";
          setMentionDropState((current) => (
            current?.title === payload.title && current.invalid === invalid
              ? current
              : { title: payload.title, invalid }
          ));
        }}
        onDrop={(event) => {
          const payload = getActiveWorkbenchDrag() ?? readWorkbenchDragData(event.dataTransfer);
          if (payload === null || payload.kind !== "conversation" || groupChat !== null || isEndedSubagent) {
            setMentionDropState(null);
            return;
          }
          event.preventDefault();
          event.stopPropagation();
          setMentionDropState(null);
          clearActiveWorkbenchDrag();
          if (payload.conversation.id === session.id) return;
          if (!mentions.addConversationMention(payload.conversation)) {
            showMessage({
              id: "mention-limit",
              title: "单条消息最多 @引用 5 个对话",
              type: "info",
            });
          }
        }}
        onSubmit={(event) => {
          if (voice.active) voice.interruptSpeech();
          void composer.handleSubmit(event);
        }}
      >
        <div
          className="conversation-workspace__composer-surface"
          data-answering-question={userQuestions.isAnsweringQuestion ? "true" : undefined}
          data-expanded-chrome={hasTopChrome ? "true" : undefined}
          data-multiline={isMultilineComposer ? "true" : undefined}
          data-mention-droppable={canAcceptConversationMention ? "true" : "false"}
          data-mention-drop={
            mentionDropState !== null
              ? (mentionDropState.invalid ? "invalid" : "active")
              : isConversationDragReady
                ? "ready"
                : undefined
          }
        >
          {planMode && <button type="button" className="plan-chip" aria-label="退出计划模式"
            onClick={() => { mentions.changeComposerValue(composerValue.replace(/^\/plan\s*/iu, ""), 0); composerRef.current?.focus(); }}>
            计划模式 <X aria-hidden="true" size={16}/>
          </button>}
          {mentionDropState !== null ? (
            <div aria-hidden="true" className="conversation-workspace__composer-drop-hint">
              <span className="conversation-workspace__composer-drop-pill">
                <AtSign size={14} />
                <span>
                  {mentionDropState.invalid
                    ? "当前对话无需 @引用自身"
                    : `松手以 @引用「${mentionDropState.title}」`}
                </span>
              </span>
            </div>
          ) : null}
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
                onClick={() => {
                  composer.handleCancelEditing();
                }}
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
          {showProjectPicker ? (
            <div className="conversation-workspace__composer-project">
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
          {!state.outgoing.sending && attachments.composerAttachments.length > 0 ? (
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
          <div
            className="conversation-workspace__composer-row"
            data-multiline={isMultilineComposer ? "true" : undefined}
          >
            <ConversationComposerLeadingAction state={state} />
            <div className="conversation-workspace__composer-input">
              <ComposerMarkdownEditor
                ariaLabel="输入任务"
                composerRef={composerRef}
                disabled={isSending || userQuestions.isSubmitting || actions.pendingMessageActionId !== null || (!userQuestions.isAnsweringQuestion && modelState.isModelUnavailable) || isEndedSubagent}
                isMultiline={isMultilineComposer}
                minHeight={isMultilineComposer ? 52 : 44}
                placeholder={isEndedSubagent
                  ? "Subagent 已结束，可查看完整过程"
                  : userQuestions.isAnsweringQuestion && userQuestions.activeQuestion !== null && userQuestions.activePrompt !== null
                    ? `${userQuestions.activeQuestion.questions.length > 1 ? `回答第 ${userQuestions.activePromptIndex + 1}/${userQuestions.activeQuestion.questions.length} 题：` : ""}${userQuestions.activePromptChoice.length > 0 ? `已选「${userQuestions.activePromptChoice}」，回车提交或输入自定义回答…` : userQuestions.activePrompt.options.length > 0 ? "点选上方选项，或直接输入回答…" : "直接在此输入你的回答…"}`
                    : modelState.isModelUnavailable
                      ? "请先在设置中配置模型"
                      : isCompanionChat
                        ? `给 ${companion?.name ?? session.title} 发消息`
                        : state.teamCollaboration.activeTeamInstance !== null
                          ? `向团队「${state.teamCollaboration.activeTeamInstance.name}」发送协作需求…`
                          : modelState.selectedAgent === undefined
                            ? "输入任务"
                            : `向 ${modelState.selectedAgent.name} 输入任务`}
                query={mentions.mentionQuery ?? mentions.slashQuery}
                references={mentions.composerReferences}
                renderReferenceIcon={renderComposerReferenceIcon({
                  activeProjectFileMentions: mentions.activeProjectFileMentions,
                  composerValue,
                  conversationAgentAvatars,
                  draftQuotes: state.draftQuotes,
                  groupChat,
                  relatedSessions,
                  selectedConversationMentions: mentions.selectedConversationMentions,
                  selectedTeamMentions: mentions.selectedTeamMentions,
                })}
                value={composerValue}
                onClick={(selectionStart, selectionEnd) => {
                  state.trackComposerSelection(selectionStart, selectionEnd);
                  const activeQuoteRanges = mentions.composerReferences.filter((range) => range.kind === "quote");
                  const rawMentionQuery = findMentionQuery(composerValue, selectionStart);
                  const nextMentionQuery = rawMentionQuery !== null
                    && !activeQuoteRanges.some((range) => rawMentionQuery.start < range.end && rawMentionQuery.end > range.start)
                    ? rawMentionQuery
                    : null;
                  const rawSlashQuery = nextMentionQuery === null ? findSlashQuery(composerValue, selectionStart) : null;
                  const nextSlashQuery = rawSlashQuery !== null
                    && !activeQuoteRanges.some((range) => rawSlashQuery.start < range.end && rawSlashQuery.end > range.start)
                    ? rawSlashQuery
                    : null;
                  mentions.setMentionQuery(nextMentionQuery);
                  mentions.setSlashQuery(nextSlashQuery);
                  mentions.setMentionSelectionIndex(0);
                }}
                onFocus={composer.composerHistory.onFocus}
                onKeyDown={(event) => {
                  if (!composer.composerHistory.onKeyDown(event)) composer.handleComposerKeyDown(event);
                }}
                onLayoutMetricsChange={handleComposerLayoutMetrics}
                onPaste={attachments.handlePasteAttachments}
                onReferenceDelete={(range) => {
                  const nextValue = composerValue.slice(0, range.start) + composerValue.slice(range.end);
                  mentions.changeComposerValue(nextValue, range.start);
                  if (userQuestions.isAnsweringQuestion) userQuestions.syncComposerText(nextValue);
                  state.trackComposerSelection(range.start, range.start);
                  mentions.setMentionQuery(null);
                  mentions.setSlashQuery(null);
                  queueMicrotask(() => composerRef.current?.setSelectionRange(range.start, range.start));
                }}
                onSelect={(selectionStart, selectionEnd) => {
                  state.trackComposerSelection(selectionStart, selectionEnd);
                }}
                onValueChange={(nextValue, caret) => {
                  mentions.changeComposerValue(nextValue, caret);
                  if (userQuestions.isAnsweringQuestion) userQuestions.syncComposerText(nextValue);
                  state.trackComposerSelection(caret, caret);
                }}
              />
            </div>
            <ConversationComposerPrimaryActions
              state={state}
              voice={voice}
            />
          </div>
        </div>
        <ConversationComposerToolbar
          groupChat={groupChat}
          isCompanionChat={isCompanionChat}
          onSessionUpdated={onSessionUpdated}
          project={project}
          session={session}
          state={state}
          teamManaged={teamManaged}
        />
        <ConversationWidgetSlotRenderer
          slot="composer-footer"
          context={{
            active,
            contextWindowTokens: modelState.activeModel?.contextWindow ?? 0,
            conversationId: session.id,
            isGroupChat: groupChat !== null,
            modelName: modelState.activeModel?.displayName ?? null,
            providerUsage:
              usage.lastProviderUsage?.conversationId === usage.usageConversationId
                ? usage.lastProviderUsage.usage
                : null,
            showContextUsage: modelState.showContextUsage,
            usage: usage.contextUsage,
          }}
        />
      </form>
    </div>
  );
}
