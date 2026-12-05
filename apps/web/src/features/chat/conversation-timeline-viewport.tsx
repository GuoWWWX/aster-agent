import { Fragment, useCallback, type ReactElement, type RefObject } from "react";
import { ArrowDown } from "lucide-react";
import type { TeamInstanceView } from "@agent/protocol";
import { IconButton, LoadingState, Spinner } from "@agent/ui";
import { MarkdownArtifactScope } from "../../components/markdown/artifact-references.js";
import { MarkdownLayoutScope } from "../../components/markdown/markdown-layout-scope.js";
import type { AgentClient } from "../../runtime/index.js";
import type { ProjectSession } from "../projects/project-session-model.js";
import { CollaborationProjectionGraph } from "../team/collaboration/collaboration-graph.js";
import { formatConversationDateTime, formatConversationTime } from "./chat-message-meta.js";
import { HtmlDeliveryPreview } from "./conversation-artifacts.js";
import { ConversationChangesCard } from "./conversation-file-changes.js";
import { ConversationFindBar } from "./conversation-find-bar.js";
import { PendingMessageAttachmentPreviews } from "./conversation-pending-queue.js";
import { ModelActivityIndicator, RunProgressIndicator } from "./conversation-run-indicators.js";
import { formatRunDuration } from "./conversation-run-progress.js";
import { resolveSubmittedTeamGraphTitle, submittedTeamWorkItems } from "./conversation-team-summary.js";
import { TimelineItem } from "./conversation-timeline-items.js";
import { ConversationTurnNavigator } from "./conversation-turn-navigator.js";
import { CONVERSATION_WORKSPACE_CACHE_TTL_MS } from "./conversation-workspace-cache.js";
import { ConversationWorkIndicator } from "./conversation-work-state.js";
import { GeneratedImagesResult, ImageGenerationVisibilityProvider } from "./generated-images-result.js";
import { questionForAnswer } from "./question-answer-reference.js";
import { ToolDisclosureContext, ToolRevealContext } from "./tool-disclosure-state.js";
import type { ConversationWorkspaceState } from "./use-conversation-workspace-state.js";

export function ConversationTimelineViewport({
  active,
  agentClient,
  compact,
  locateTimelineItem,
  messagesRef,
  onForkConversation,
  onNavigateToTeamConversation,
  onOpenProjectFile,
  onOpenTeamConversation,
  onSessionSelected,
  relatedSessions,
  session,
  state,
  teamInstances,
  teamManaged,
}: {
  active: boolean;
  agentClient: AgentClient;
  compact: boolean;
  locateTimelineItem: { id: string; requestId: number } | null;
  messagesRef: RefObject<HTMLDivElement | null>;
  onForkConversation: ((conversationId: string, throughMessageId: string) => Promise<void>) | undefined;
  onNavigateToTeamConversation: ((conversationId: string) => void) | undefined;
  onOpenProjectFile: ((path: string) => void) | undefined;
  onOpenTeamConversation: ((
    conversation: ProjectSession,
    sourceConversationId?: string,
    timelineItemId?: string,
  ) => void) | undefined;
  onSessionSelected: ((sessionId: string) => void) | undefined;
  relatedSessions: readonly ProjectSession[];
  session: ProjectSession;
  state: ConversationWorkspaceState;
  teamInstances: readonly TeamInstanceView[];
  teamManaged: boolean;
}): ReactElement {
  const {
    actions,
    composer,
    conversationAgentAvatars,
    editingMessageId,
    isEndedSubagent,
    modelState,
    paging,
    scrollAnchor,
    shouldStickToBottomRef,
    timelineSession,
    timelineView,
    toolDisclosureChoices,
  } = state;

  const handleOpenSubagent = useCallback((conversationId: string) => {
    if (onOpenTeamConversation === undefined) return;
    const conversation = relatedSessions.find(
      (candidate) => candidate.id === conversationId,
    );
    if (conversation !== undefined) {
      onOpenTeamConversation(conversation, session.id);
    }
  }, [onOpenTeamConversation, relatedSessions, session.id]);

  return (
    <>
      <ConversationFindBar
        active={active}
        containerRef={messagesRef}
        revision={paging.timeline}
        onReveal={paging.revealTimelineSearchResult}
        search={paging.searchConversationTimeline}
      />
      <ConversationTurnNavigator
        bottomOffsetPx={scrollAnchor.composerOverlayHeight + 12}
        containerRef={messagesRef}
        hidden={compact}
        timeline={paging.timeline}
        onNavigateStart={() => {
          shouldStickToBottomRef.current = false;
        }}
      />
      <div
        ref={messagesRef}
        data-deferred-scroll-root=""
        className={timelineView.hasHtmlGallery ? "conversation-workspace__messages justify-end-safe" : "conversation-workspace__messages"}
        aria-label="对话记录"
        onClickCapture={scrollAnchor.handleTimelineDisclosureInteraction}
        onScroll={scrollAnchor.handleMessagesScroll}
      >
        {paging.isLoadingOlderTimeline ? (
          <div className="conversation-workspace__history-loading" role="status">
            <Spinner aria-hidden="true" size={14} />
            <span>正在加载更早记录</span>
          </div>
        ) : null}
        {paging.isLoadingTimeline ? (
          <LoadingState label="正在加载对话" className="flex-1 self-stretch" />
        ) : timelineView.displayTimeline.length === 0
          && timelineSession.runProgresses.length === 0
          && timelineSession.modelActivity === null ? (
          <div className="conversation-workspace__blank">等待任务</div>
        ) : (
          <MarkdownLayoutScope onResize={scrollAnchor.handleHtmlGalleryResize}>
            <ImageGenerationVisibilityProvider>
              <ToolDisclosureContext.Provider value={toolDisclosureChoices}>
                <ToolRevealContext.Provider value={locateTimelineItem}>
                  {timelineView.displayTimeline.map((item, index) => {
                    const answerQuestion = item.kind === "message" ? questionForAnswer(item, timelineSession.userQuestions) : null;
                    const deliveries = (timelineView.htmlDeliveries.get(item.id) ?? []).filter(
                      delivery => !timelineView.referencedArtifactTools.has(delivery.id),
                    );
                    const images = (timelineView.imageDeliveries.get(item.id) ?? []).filter(
                      image => !timelineView.referencedArtifactTools.has(image.id),
                    );
                    const changes = timelineView.changeCards.get(item.id);
                    const beforeMessage = deliveries.length === 0 && images.length === 0 ? null : (
                      <div className="chat-message-group gap-[5px]" data-role="assistant">
                        {images.map(image => <GeneratedImagesResult key={image.id} agentClient={agentClient} item={image} />)}
                        {deliveries.map(delivery => (
                          <HtmlDeliveryPreview
                            key={delivery.id}
                            delivery={delivery}
                            cacheTtlMs={CONVERSATION_WORKSPACE_CACHE_TTL_MS}
                            onResize={scrollAnchor.handleHtmlGalleryResize}
                          />
                        ))}
                      </div>
                    );
                    const afterMessage = item.kind === "message" || changes === undefined || changes.length === 0 ? null : (
                      <div className="chat-message-group gap-[5px]" data-role="assistant">
                        {changes.map(change => (
                          <ConversationChangesCard
                            key={change.runId}
                            summary={change.summary}
                            onReview={path => actions.openChangeReview(change.runId, path)}
                          />
                        ))}
                      </div>
                    );
                    return (
                      <Fragment key={item.id}>
                        {(timelineView.runDurationsByInsertIndex.get(index) ?? []).map((durationMs, durationIndex) => (
                          <div
                            className="conversation-run-duration"
                            key={`${item.id}:duration:${durationIndex}`}
                          >
                            <span>用时 {formatRunDuration(0, durationMs)}</span>
                          </div>
                        ))}
                        {(timelineView.runProgressesByInsertIndex.get(index) ?? [])
                          .filter((progress) =>
                            (progress.runId === null || !timelineView.runningContextCompactionRunIds.has(progress.runId))
                            && (!timelineView.showModelActivityIndicator || timelineSession.modelActivity?.runId !== progress.runId)
                            && (
                              item.kind !== "run_activity"
                              || progress.runId === null
                              || !item.runIds.includes(progress.runId)
                            )
                          )
                          .map((progress) => (
                            <RunProgressIndicator key={progress.runId ?? "pending"} startedAt={progress.startedAt} />
                          ))}
                        {timelineSession.modelActivity !== null && timelineView.showModelActivityIndicator
                          && timelineView.modelActivityInsertIndex === index
                          && item.kind !== "tool_batch"
                          && item.kind !== "run_activity" ? (
                          <ModelActivityIndicator activity={timelineSession.modelActivity} />
                        ) : null}
                        {timelineView.repeatedAssistantFailureMessageIds.has(item.id) ? null : (
                          <div
                            className="contents"
                            data-conversation-timeline-item={item.kind === "message"
                              && item.continuationMessages !== undefined ? undefined : item.id}
                          >
                            {item.kind === "message" ? beforeMessage : null}
                            <MarkdownArtifactScope artifacts={item.kind === "message" && item.role === "assistant" ? timelineView.artifactContents : undefined}>
                              <TimelineItem
                                agentClient={agentClient}
                                changeCards={item.kind === "message" ? changes : undefined}
                                item={item}
                                sourceConversations={relatedSessions}
                                questionAnswer={answerQuestion}
                                onLocateQuestion={actions.locateQuestion}
                                agentAvatar={item.kind === "agent_message"
                                  ? conversationAgentAvatars.get(item.senderConversationId)
                                    ?? modelState.agentProfiles.find((agent) =>
                                      item.senderTitle === agent.name
                                      || item.senderTitle.startsWith(`${agent.name} ·`)
                                    )?.avatar
                                    ?? null
                                  : null}
                                agentAvatarSeed={item.kind === "agent_message"
                                  && timelineSession.subagentConversationIds.has(item.senderConversationId)
                                  ? item.senderConversationId
                                  : null}
                                teamManaged={teamManaged}
                                activeRunId={timelineSession.activeRunId}
                                isCurrentActivity={index === timelineView.currentRunActivityIndex}
                                latestActiveToolId={timelineView.latestActiveToolId}
                                currentToolId={timelineView.currentToolId}
                                modelActivity={timelineSession.modelActivity !== null
                                  && timelineView.modelActivityInsertIndex === index
                                  && (item.kind === "tool_batch" || item.kind === "run_activity")
                                  ? timelineSession.modelActivity
                                  : null}
                                runProgress={item.kind === "run_activity"
                                  ? timelineView.runProgressesByInsertIndex.get(index)?.find((progress) =>
                                      progress.runId !== null && item.runIds.includes(progress.runId)
                                    )
                                    ?? null
                                  : null}
                                approvalErrors={actions.approvalErrors}
                                approvingToolId={actions.approvingToolId}
                                copiedMessageId={actions.copiedMessageId}
                                editingMessageId={editingMessageId}
                                forkingMessageId={actions.forkingMessageId}
                                canForkMessage={item.kind === "message"
                                  && timelineView.forkableAssistantMessageIds.has(item.id)
                                  && onForkConversation !== undefined
                                  && !isEndedSubagent}
                                canShowCompletionTime={item.kind === "message"
                                  && timelineView.forkableAssistantMessageIds.has(item.id)}
                                canCopyMessage={item.kind === "message" && (
                                  item.role === "user"
                                    ? item.content.length > 0
                                    : timelineView.forkableAssistantMessageIds.has(item.id)
                                )}
                                canForceContextCompaction={item.kind === "tool"
                                  && item.id === timelineView.forceableCompactionId}
                                latestUserMessageId={teamManaged ? null : timelineView.latestUserMessageId}
                                onChangeApproval={actions.handleChangeApproval}
                                onCopyMessage={actions.handleCopyMessage}
                                onEditMessage={composer.handleEditMessage}
                                onForkMessage={actions.handleForkMessage}
                                onForceContextCompaction={composer.handleForceContextCompaction}
                                onOpenChangeReview={actions.openChangeReview}
                                {...(onOpenTeamConversation === undefined ? {} : {
                                  onOpenSubagent: handleOpenSubagent,
                                })}
                                onOpenProjectFile={onOpenProjectFile}
                                onSessionSelected={onSessionSelected}
                                liveToolOutputs={timelineSession.liveToolOutputs}
                              />
                            </MarkdownArtifactScope>
                          </div>
                        )}
                        {item.kind === "message" ? null : <>{beforeMessage}{afterMessage}</>}
                        {submittedTeamWorkItems(item).map((workItem) => (
                          <CollaborationProjectionGraph
                            agentClient={agentClient}
                            key={workItem.id}
                            title={resolveSubmittedTeamGraphTitle(workItem, teamInstances, modelState.teams)}
                            variant="conversation"
                            workItemId={workItem.id}
                            {...(onOpenTeamConversation === undefined ? {} : {
                              onOpenConversation: (conversationId: string) => {
                                const conversation = relatedSessions.find(
                                  (candidate) => candidate.id === conversationId,
                                );
                                if (conversation !== undefined) onOpenTeamConversation(conversation, session.id);
                              },
                            })}
                            {...(onNavigateToTeamConversation === undefined ? {} : {
                              onNavigateToConversation: onNavigateToTeamConversation,
                            })}
                          />
                        ))}
                      </Fragment>
                    );
                  })}
                  {(timelineView.runProgressesByInsertIndex.get(timelineView.displayTimeline.length) ?? [])
                    .filter((progress) =>
                      (progress.runId === null || !timelineView.runningContextCompactionRunIds.has(progress.runId))
                      && (!timelineView.showModelActivityIndicator || timelineSession.modelActivity?.runId !== progress.runId)
                    )
                    .map((progress) => (
                      <RunProgressIndicator key={progress.runId ?? "pending"} startedAt={progress.startedAt} />
                    ))}
                  {timelineSession.modelActivity !== null
                    && timelineView.showModelActivityIndicator
                    && timelineView.modelActivityInsertIndex === timelineView.displayTimeline.length ? (
                    <ModelActivityIndicator activity={timelineSession.modelActivity} />
                  ) : null}
                  {timelineView.showWorkTail ? (
                    <div className="conversation-work-tail chat-message-group text-[var(--app-muted-foreground)]" role="status" aria-label="正在处理">
                      <ConversationWorkIndicator runId={timelineView.tailRunId} fallback={timelineView.tailWorkPhase} size={15} showLabel />
                    </div>
                  ) : null}
                </ToolRevealContext.Provider>
              </ToolDisclosureContext.Provider>
            </ImageGenerationVisibilityProvider>
          </MarkdownLayoutScope>
        )}
        {timelineView.sentSteerMessages.map((message) => (
          <div className="chat-message-group" data-role="user" data-sent-steer={message.id} key={message.id}>
            <PendingMessageAttachmentPreviews
              agentClient={agentClient}
              attachmentIds={message.attachmentIds}
              conversationId={message.conversationId}
              sent
            />
            {message.content.length > 0 ? (
              <article className="chat-message" data-role="user" data-status="completed">
                <p>{message.content}</p>
              </article>
            ) : null}
            <div className="chat-message__meta">
              <time dateTime={message.createdAt} title={formatConversationDateTime(message.createdAt)}>
                {formatConversationTime(message.createdAt)}
              </time>
            </div>
          </div>
        ))}
        <div
          aria-hidden="true"
          className="w-full shrink-0"
          data-conversation-composer-clearance
          style={{ height: `${scrollAnchor.composerOverlayHeight}px` }}
        />
      </div>
      {scrollAnchor.isScrolledAwayFromBottom ? (
        <IconButton
          className="absolute left-1/2 z-[5] -translate-x-1/2 rounded-full border border-[var(--app-border)] bg-[var(--app-panel)] text-[var(--app-foreground)] shadow-md hover:bg-[var(--app-hover)]"
          label="回到对话底部"
          size="compact"
          style={{ bottom: `${scrollAnchor.composerOverlayHeight + 5}px` }}
          variant="quiet"
          onClick={scrollAnchor.handleScrollToBottom}
        >
          <ArrowDown aria-hidden="true" size={16} />
        </IconButton>
      ) : null}
    </>
  );
}
