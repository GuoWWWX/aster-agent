import { groupPreviews } from "./turn-preview-projection.js";
import { TurnPreviews, type PreviewFrames } from "../../display/turn-previews.js";
import { useChatCallback } from "../session/use-chat-callback.js";
import { LiveToolOutputContext } from "./live-tool-outputs.js";
import { subscribeLiveReply, type LiveReplyStore } from "./live-reply.js";
import { Fragment, memo, startTransition, useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, type ReactElement, type RefObject } from "react";
import { ArrowDown, Sparkles } from "lucide-react";
import type { TeamInstanceView } from "@agent/protocol";
import { IconButton, LoadingState, Spinner } from "@agent/ui";
import { MarkdownArtifactScope } from "../../../components/markdown/artifact-references.js";
import { MarkdownLayoutScope } from "../../../components/markdown/markdown-layout-scope.js";
import type { AgentClient } from "@agent/client";
import type { ProjectSession } from "../../projects/sessions/project-session-model.js";
import { hasTeamChatSource } from "../../team/chat/team-chat-source-content.js";
import { CollaborationProjectionGraph } from "../../team/collaboration/collaboration-graph.js";
import {
  formatConversationBurstTime,
  formatConversationDateTime,
  formatConversationTime,
} from "./chat-message-meta.js";
import { HtmlDeliveryPreview } from "../deliveries/conversation-artifacts.js";
import { ConversationChangesCard } from "../deliveries/conversation-file-changes.js";
import { ConversationFindBar } from "./conversation-find-bar.js";
import { PendingMessageAttachmentPreviews } from "../composer/conversation-pending-queue.js";
import { ModelActivityIndicator, RunProgressIndicator } from "./conversation-run-indicators.js";
import { formatRunDuration } from "./conversation-run-progress.js";
import { resolveSubmittedTeamGraphTitle, submittedTeamWorkItems } from "../session/conversation-team-summary.js";
import { TimelineItem, type TimelineItemProps } from "./conversation-timeline-items.js";
import { useLiveTimelineMotion } from "./live-timeline-motion.js";
import { DeferredConversationTurnNavigator, findConversationTurnAnchor, scrollConversationTurnIntoView } from "./conversation-turn-navigator.js";
import { CONVERSATION_WORKSPACE_CACHE_TTL_MS } from "../session/conversation-workspace-cache.js";
import { ConversationWorkIndicator } from "../session/conversation-work-state.js";
import { GeneratedImagesResult, ImageGenerationVisibilityProvider } from "../tools/generated-images-result.js";
import { OfficeDeliveryList } from "../deliveries/office-delivery-card.js";
import { questionForAnswer } from "../composer/question-answer-reference.js";
import { ToolDisclosureContext, ToolRevealContext } from "../tools/tool-disclosure-state.js";
import type { ConversationWorkspaceState } from "../session/use-conversation-workspace-state.js";

type TimelineRowProps = TimelineItemProps & { replyStore: LiveReplyStore; scrollRoot: RefObject<HTMLDivElement | null> };
const NO_SOURCES: TimelineItemProps["sourceConversations"] = [];

function TimelineRow({ replyStore, scrollRoot, ...props }: TimelineRowProps): ReactElement {
  return props.item.kind === "message" && props.item.role === "assistant"
    ? <StreamingReplyRow {...props} replyStore={replyStore} scrollRoot={scrollRoot} />
    : <TimelineItem {...props} />;
}

function StreamingReplyRow({ replyStore, scrollRoot, ...props }: TimelineRowProps): ReactElement {
  const { item } = props;
  const id = item.kind === "message" && item.status === "streaming" ? item.id : null;
  const [live, setLive] = useState(() => id === null ? null : replyStore.getState());
  useEffect(() => {
    if (id === null) return;
    const update = () => {
      const next = replyStore.getState();
      startTransition(() => setLive(next?.messageId === id ? next : null));
    };
    const unsubscribe = subscribeLiveReply(replyStore, scrollRoot.current, update);
    update();
    return unsubscribe;
  }, [id, replyStore, scrollRoot]);
  if (!live || item.kind !== "message" || id !== live.messageId || item.runId !== live.runId
    || live.content.length <= item.content.length || !live.content.startsWith(item.content)) {
    return <TimelineItem {...props} />;
  }
  const next = { ...item, content: live.content };
  if (item.continuationMessages) {
    next.continuationMessages = item.continuationMessages.map(message =>
      message.id === live.messageId ? { ...message, content: live.content } : message);
  }
  return <TimelineItem {...props} item={next} />;
}

const LAYOUT_CONTAINMENT_HISTORY_THRESHOLD = 48;
const LIVE_TIMELINE_LAYOUT_TAIL = 12;

export const ConversationTimelineViewport = memo(function ConversationTimelineViewport({
  active,
  releaseTranscript = false,
  agentClient,
  compact,
  encloseAssistantMessages = false,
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
  releaseTranscript?: boolean;
  agentClient: AgentClient;
  compact: boolean;
  encloseAssistantMessages?: boolean | undefined;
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
    progressiveWindow,
    scrollAnchor,
    shouldStickToBottomRef,
    timelineSession,
    timelineView,
    toolDisclosureChoices,
  } = state;

  const beginTurnNavigation = useCallback(() => {
    shouldStickToBottomRef.current = false;
  }, [shouldStickToBottomRef]);
  const locateQuestion = useChatCallback(actions.locateQuestion);
  const forkMessage = useChatCallback(actions.handleForkMessage);
  const editMessage = useChatCallback(composer.handleEditMessage);
  const [turnSeek, setTurnSeek] = useState<{ conversationId: string; itemId: string; ready: boolean } | null>(null);
  // Keep the exact DOM when the user is reading history or navigating a
  // search match. A tail-following viewport can be rebuilt from its page.
  const releaseBody = !active && releaseTranscript && !scrollAnchor.isScrolledAwayFromBottom
    && !paging.timelineHasNewer && paging.timelineAnchorId === null && locateTimelineItem === null
    && turnSeek === null && !paging.isLoadingOlderTimeline;
  // A background prepend can turn an underfilled page into a scrollable one.
  // Align that commit before paint, but never force layout on tab activation.
  const remainingHistory = active && progressiveWindow.alignTail && !paging.isLoadingTimeline && turnSeek === null
    ? progressiveWindow.hiddenTopCount : null;
  const previousHistory = useRef<number | null>(null);
  const followTail = scrollAnchor.handleHtmlGalleryResize;
  const previews = useMemo(() => groupPreviews(paging.timeline, timelineView.displayTimeline), [paging.timeline, timelineView.displayTimeline]);
  const previewRun = active && !paging.timelineHasNewer ? timelineSession.activeRunId : null;
  // Only the current run can hand off a frame between its activity row and its final message.
  const previewFrames = useMemo<PreviewFrames>(() => new Map(), []);
  const previewProps = { frames: previewFrames, client: agentClient, conversationId: session.id, activeRun: previewRun, onLayout: followTail };
  useLayoutEffect(() => {
    const previous = previousHistory.current;
    previousHistory.current = remainingHistory;
    if (remainingHistory !== null && previous !== null && remainingHistory < previous) followTail();
  }, [remainingHistory, followTail]);

  const centeredTurnRef = useRef<typeof turnSeek>(null);
  const revealTurn = paging.revealTimelineSearchResult;
  const seekHiddenTurn = useCallback((itemId: string): void => {
    const request = { conversationId: session.id, itemId, ready: false };
    setTurnSeek(request);
    void revealTurn(request).then(found => {
      setTurnSeek(current => current === request ? (found ? { ...request, ready: true } : null) : current);
    });
  }, [revealTurn, session.id]);
  useLayoutEffect(() => {
    if (!active || turnSeek === null || !turnSeek.ready || turnSeek.conversationId !== session.id
      || centeredTurnRef.current === turnSeek || paging.timelineAnchorId !== turnSeek.itemId) return;
    const viewport = messagesRef.current;
    if (viewport === null) return;
    const anchor = findConversationTurnAnchor(viewport, turnSeek.itemId);
    if (anchor === null) return;
    centeredTurnRef.current = turnSeek;
    scrollConversationTurnIntoView(viewport, anchor, "smooth");
  }, [active, messagesRef, paging.timeline, paging.timelineAnchorId, progressiveWindow.visibleDisplayTimeline, session.id, turnSeek]);

  const handleOpenSubagent = useCallback((conversationId: string) => {
    if (onOpenTeamConversation === undefined) return;
    const conversation = relatedSessions.find(
      (candidate) => candidate.id === conversationId,
    );
    if (conversation !== undefined) {
      onOpenTeamConversation(conversation, session.id);
    }
  }, [onOpenTeamConversation, relatedSessions, session.id]);

  const liveItemIds = useLiveTimelineMotion({
    sessionId: session.id,
    isLoadingTimeline: paging.isLoadingTimeline,
    isLoadingOlderTimeline: paging.isLoadingOlderTimeline,
    displayTimeline: progressiveWindow.visibleDisplayTimeline,
  });

  let latestAssistantMessageId: string | null = null;
  for (let index = timelineView.displayTimeline.length - 1; index >= 0; index -= 1) {
    const entry = timelineView.displayTimeline[index];
    if (entry !== undefined && entry.kind === "message" && entry.role === "assistant") {
      latestAssistantMessageId = entry.id;
      break;
    }
  }

  const burstTimesByItemId = new Map<string, string>();
  if (encloseAssistantMessages) {
    let lastMessageMs: number | null = null;
    for (const entry of timelineView.displayTimeline) {
      if (entry.kind !== "message") continue;
      const ms = Date.parse(entry.createdAt);
      if (Number.isNaN(ms)) continue;
      if (lastMessageMs !== null && ms - lastMessageMs >= 15 * 60 * 1_000) {
        const formatted = formatConversationBurstTime(entry.createdAt);
        if (formatted.length > 0) burstTimesByItemId.set(entry.id, formatted);
      }
      lastMessageMs = ms;
    }
  }

  return (
    <>
      <ConversationFindBar
        active={active}
        containerRef={messagesRef}
        revision={progressiveWindow.visibleDisplayTimeline}
        onReveal={paging.revealTimelineSearchResult}
        search={paging.searchConversationTimeline}
      />
      <DeferredConversationTurnNavigator
        key={session.id}
        bottomOffsetPx={scrollAnchor.composerOverlayHeight + 12}
        containerRef={messagesRef}
        hidden={compact || encloseAssistantMessages}
        timeline={paging.timeline}
        onNavigateHidden={seekHiddenTurn}
        onNavigateStart={beginTurnNavigation}
      />
      <div
        ref={messagesRef}
        data-deferred-scroll-root=""
        data-viewport-inactive={active ? undefined : ""}
        data-reveal-history={locateTimelineItem || turnSeek || paging.timelineAnchorId || paging.timelineHasNewer ? "" : undefined}
        className={paging.timelineHasMore && progressiveWindow.alignTail
          ? "conversation-workspace__messages justify-end-safe"
          : "conversation-workspace__messages"}
        aria-label="对话记录"
        style={{
          scrollPaddingBottom: `${scrollAnchor.composerOverlayHeight}px`,
          // While following the tail, only the chat scroll anchor should move the viewport.
          overflowAnchor: scrollAnchor.isScrolledAwayFromBottom ? "auto" : "none",
        }}
        onClickCapture={scrollAnchor.handleTimelineDisclosureInteraction}
        onScroll={scrollAnchor.handleMessagesScroll}
      >
        {paging.isLoadingOlderTimeline ? (
          <div className="conversation-workspace__history-loading" role="status">
            <Spinner aria-hidden="true" size={14} />
            <span>正在加载更早记录</span>
          </div>
        ) : null}
        {releaseBody ? null : paging.isLoadingTimeline && !state.outgoing.pendingId ? (
          <LoadingState label="正在加载对话" className="conversation-workspace__deferred-loading flex-1 self-stretch" />
        ) : timelineView.displayTimeline.length === 0
          && timelineSession.runProgresses.length === 0
          && timelineSession.modelActivity === null ? (
          <div className="conversation-workspace__blank conversation-workspace__content-enter">
            <span aria-hidden="true" className="conversation-workspace__blank-icon">
              <Sparkles size={18} strokeWidth={1.75} />
            </span>
            <span className="conversation-workspace__blank-title">等待任务</span>
            <span className="conversation-workspace__blank-hint">输入问题、粘贴代码，或拖入文件开始对话</span>
          </div>
        ) : (
          <div className="conversation-workspace__messages-stage conversation-workspace__content-enter">
            <MarkdownLayoutScope onResize={scrollAnchor.handleHtmlGalleryResize}>
            <ImageGenerationVisibilityProvider>
              <LiveToolOutputContext.Provider value={timelineSession.liveToolOutputs}>
              <ToolDisclosureContext.Provider value={toolDisclosureChoices}>
                <ToolRevealContext.Provider value={locateTimelineItem}>
                  {progressiveWindow.visibleDisplayTimeline.map((item, visibleIndex) => {
                    const index = progressiveWindow.hiddenTopCount + visibleIndex;
                    const renderKey = state.outgoing.keyFor(item.id);
                    const isLiveItem = renderKey !== item.id || state.outgoing.pendingId === item.id || liveItemIds.has(item.id);
                    const answerQuestion = item.kind === "message" ? questionForAnswer(item, state.userQuestions.allQuestions) : null;
                    const deliveries = (timelineView.htmlDeliveries.get(item.id) ?? []).filter(
                      delivery => !timelineView.referencedArtifactTools.has(delivery.id),
                    );
                    const images = (timelineView.imageDeliveries.get(item.id) ?? []).filter(
                      image => !timelineView.referencedArtifactTools.has(image.id),
                    );
                    const changes = timelineView.changeCards.get(item.id);
                    const controls = previews.get(item.id);
                    const officeFiles = timelineView.officeDeliveries.get(item.id) ?? [];
                    const officeDeliveryElement = officeFiles.length === 0 ? null : (
                      <OfficeDeliveryList
                        agentClient={agentClient}
                        deliveries={officeFiles}
                        onOpenProjectFile={onOpenProjectFile}
                        projectId={session.projectId}
                      />
                    );
                    const beforeMessage = deliveries.length === 0 && images.length === 0 ? null : (
                      <div
                        className="chat-message-group gap-[5px]"
                        data-live-enter={isLiveItem ? "true" : undefined}
                        data-role="assistant"
                      >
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
                    const afterMessage = item.kind === "message"
                      ? officeDeliveryElement
                      : ((changes === undefined || changes.length === 0) && officeDeliveryElement === null ? null : (
                        <div
                          className="chat-message-group gap-[5px]"
                          data-live-enter={isLiveItem ? "true" : undefined}
                          data-role="assistant"
                        >
                          {officeDeliveryElement}
                          {changes?.map(change => (
                            <ConversationChangesCard
                              key={change.runId}
                              summary={change.summary}
                              onReview={path => actions.openChangeReview(change.runId, path)}
                            />
                          ))}
                        </div>
                      ));
                    const deferLayout = progressiveWindow.visibleDisplayTimeline.length >= LAYOUT_CONTAINMENT_HISTORY_THRESHOLD
                      && visibleIndex < progressiveWindow.visibleDisplayTimeline.length - LIVE_TIMELINE_LAYOUT_TAIL
                      && !isLiveItem && (timelineSession.activeRunId === null || !("runId" in item) || item.runId !== timelineSession.activeRunId)
                      && locateTimelineItem?.id !== item.id
                      && (item.kind !== "message" || item.continuationMessages?.some(message => message.id === locateTimelineItem?.id) !== true);
                    const burstTime = encloseAssistantMessages ? burstTimesByItemId.get(item.id) : undefined;
                    return (
                      <Fragment key={renderKey}>
                        {encloseAssistantMessages ? null : (
                          <>
                            {(timelineView.runDurationsByInsertIndex.get(index) ?? []).map((durationMs, durationIndex) => (
                              <div
                                className="conversation-run-duration"
                                data-live-enter={isLiveItem ? "true" : undefined}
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
                          </>
                        )}
                        {burstTime === undefined ? null : (
                          <div className="conversation-burst-time">{burstTime}</div>
                        )}
                        {timelineView.repeatedAssistantFailureMessageIds.has(item.id) ? null : (
                          <div
                            className="contents"
                            data-defer-history-layout={deferLayout ? "" : undefined}
                            data-viewport-priority={remainingHistory !== null && item.kind === "message"
                              && visibleIndex === progressiveWindow.visibleDisplayTimeline.length - 1 ? "high" : undefined}
                            data-conversation-timeline-item={item.kind === "message"
                              && item.continuationMessages !== undefined ? undefined : item.id}
                          >
                            {item.kind === "message" ? beforeMessage : null}
                            <MarkdownArtifactScope allowFilePreviews={item.kind === "message" && item.role === "assistant" && item.status === "completed"} artifacts={item.kind === "message" && item.role === "assistant" && timelineView.artifactContents.size > 0 ? timelineView.artifactContents : undefined}>
                              <TimelineRow
                                scrollRoot={messagesRef}
                                replyStore={timelineSession.liveReply}
                                agentClient={agentClient}
                                controlPreview={controls && { ...previewProps, entries: controls }}
                                afterMessage={item.kind === "message" ? afterMessage : undefined}
                                changeCards={item.kind === "message" ? changes : undefined}
                                encloseAssistantMessages={encloseAssistantMessages}
                                isLatestAssistantMessage={item.kind === "message" && item.id === latestAssistantMessageId}
                                item={item}
                                liveEnter={isLiveItem}
                                liveItemIds={item.kind === "run_activity" || item.kind === "tool_batch" ? liveItemIds : undefined}
                                sourceConversations={item.kind === "message" && hasTeamChatSource(item) ? relatedSessions : NO_SOURCES}
                                questionAnswer={answerQuestion}
                                onLocateQuestion={locateQuestion}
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
                                canForkMessage={!encloseAssistantMessages
                                  && item.kind === "message"
                                  && timelineView.forkableAssistantMessageIds.has(item.id)
                                  && onForkConversation !== undefined
                                  && !isEndedSubagent}
                                canShowCompletionTime={item.kind === "message" && (
                                  encloseAssistantMessages
                                    ? item.status === "completed"
                                    : timelineView.forkableAssistantMessageIds.has(item.id)
                                )}
                                canCopyMessage={item.kind === "message" && (
                                  item.role === "user"
                                    ? item.content.length > 0
                                    : encloseAssistantMessages
                                      ? item.status === "completed" && item.content.length > 0
                                      : timelineView.forkableAssistantMessageIds.has(item.id)
                                )}
                                canForceContextCompaction={item.kind === "tool"
                                  && item.id === timelineView.forceableCompactionId}
                                latestUserMessageId={teamManaged || state.outgoing.pendingId ? null : timelineView.latestUserMessageId}
                                onChangeApproval={actions.handleChangeApproval}
                                onCopyMessage={actions.handleCopyMessage}
                                onEditMessage={editMessage}
                                onForkMessage={forkMessage}
                                onForceContextCompaction={composer.handleForceContextCompaction}
                                onOpenChangeReview={actions.openChangeReview}
                                {...(onOpenTeamConversation === undefined ? {} : {
                                  onOpenSubagent: handleOpenSubagent,
                                })}
                                onOpenProjectFile={onOpenProjectFile}
                                onSessionSelected={onSessionSelected}
                              />
                            </MarkdownArtifactScope>
                          </div>
                        )}
                        {item.kind === "message" ? null : <>{beforeMessage}{afterMessage}</>}
                        {item.kind !== "message" && controls && <div className="chat-message-group" data-role="assistant">
                          <TurnPreviews entries={controls} {...previewProps} />
                        </div>}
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
                  {encloseAssistantMessages ? null : (
                    <>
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
                    </>
                  )}
                  {timelineView.showWorkTail ? (
                    encloseAssistantMessages ? (
                      timelineView.tailWorkPhase === "writing" ? null : (
                        <div className="conversation-work-tail chat-message-group" data-role="assistant" role="status" aria-label="正在处理">
                          <div className="chat-message chat-message--enclosed text-[var(--app-muted-foreground)]">
                            <ConversationWorkIndicator runId={timelineView.tailRunId} fallback={timelineView.tailWorkPhase} size={14} showLabel />
                          </div>
                        </div>
                      )
                    ) : (
                      <div className="conversation-work-tail chat-message-group text-[var(--app-muted-foreground)]" role="status" aria-label="正在处理">
                        <ConversationWorkIndicator runId={timelineView.tailRunId} fallback={timelineView.tailWorkPhase} size={15} showLabel />
                      </div>
                    )
                  ) : null}
                </ToolRevealContext.Provider>
              </ToolDisclosureContext.Provider>
              </LiveToolOutputContext.Provider>
            </ImageGenerationVisibilityProvider>
          </MarkdownLayoutScope>
          </div>
        )}
        {timelineView.sentSteerMessages.map((message) => (
          <div className="chat-message-group" data-live-enter="true" data-role="user" data-sent-steer={message.id} key={state.outgoing.keyFor(message.id)}>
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
          style={{
            height: `${scrollAnchor.composerOverlayHeight}px`,
            minHeight: `${scrollAnchor.composerOverlayHeight}px`,
          }}
        />
      </div>
      {scrollAnchor.isScrolledAwayFromBottom ? (
        <IconButton
          className="conversation-scroll-bottom-button absolute left-1/2 z-[5] -translate-x-1/2 rounded-full border border-[var(--app-border)] bg-[var(--app-panel)] text-[var(--app-foreground)] shadow-lg hover:bg-[var(--app-hover)]"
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
}, (previous, next) => !previous.active && !next.active && previous.releaseTranscript === next.releaseTranscript);
