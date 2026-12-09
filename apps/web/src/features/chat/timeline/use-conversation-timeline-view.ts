import { useMemo } from "react";
import type {
  ConversationPendingMessage,
  ConversationTimelineItem,
} from "@agent/protocol";
import type { AgentClient } from "@agent/client";
import { standaloneArtifactReferences } from "../../../components/markdown/artifact-references.js";
import { conversationArtifacts } from "../deliveries/conversation-artifacts.js";
import { isRunningContextCompaction, forceableContextCompactionId } from "./conversation-compaction-item.js";
import {
  scopeRunProgressToLatestInput,
  type ModelActivity,
  type RunProgress,
} from "./conversation-run-progress.js";
import {
  combineAutomaticContinuationDurations,
  getConversationRunDurationInsertIndexes,
  getConversationRunProgressInsertIndex,
  getFinalCompletedAssistantMessageIds,
  getLatestActiveToolId,
  getModelActivityInsertIndex,
  getRepeatedAssistantFailureMessageIds,
  groupRunActivities,
  projectSubagentMessagesForParentTimeline,
  stripLeadingThinkingSummary,
} from "./conversation-timeline-projection.js";
import { CONVERSATION_WORKSPACE_CACHE_TTL_MS } from "../session/conversation-workspace-cache.js";
import { toolWorkPhase } from "../session/conversation-work-state.js";
import { htmlPresentationDeliveries } from "../deliveries/html-presentations.js";
import { imageGenerationDeliveries } from "../deliveries/image-generation-deliveries.js";
import { officeDocumentDeliveries } from "../deliveries/office-document-deliveries.js";
import {
  conversationChangeAnchors,
  conversationChangeSummaries,
} from "../deliveries/task-file-change-summary.js";

export function useConversationTimelineView({
  activeRunId,
  agentClient,
  modelActivity,
  onHtmlGalleryResize,
  pendingMessages,
  runProgresses,
  subagentConversationIds,
  timeline,
}: {
  activeRunId: string | null;
  agentClient: AgentClient;
  modelActivity: ModelActivity | null;
  onHtmlGalleryResize: () => void;
  pendingMessages: readonly ConversationPendingMessage[];
  runProgresses: readonly RunProgress[];
  subagentConversationIds: ReadonlySet<string>;
  timeline: ConversationTimelineItem[];
}) {
  const latestUserMessageId = useMemo(
    () => timeline.findLast((item) => item.kind === "message" && item.role === "user")?.id ?? null,
    [timeline],
  );
  const forkableAssistantMessageIds = useMemo(
    () => getFinalCompletedAssistantMessageIds(timeline),
    [timeline],
  );

  const projectedTimeline = useMemo(
    () => projectSubagentMessagesForParentTimeline(timeline, subagentConversationIds),
    [timeline, subagentConversationIds],
  );
  const groupedTimeline = useMemo(
    () => groupRunActivities(projectedTimeline),
    [projectedTimeline],
  );
  const activityRunId = modelActivity?.runId;
  const activityAnchorId = modelActivity?.anchorTimelineItemId ?? null;
  const displayTimeline = useMemo(() => {
    if (
      activityRunId == null
      || activityRunId !== activeRunId
      || groupedTimeline.some(item => item.kind === "run_activity" && item.runIds.includes(activityRunId))
    ) {
      return groupedTimeline;
    }
    const withActivity = [...groupedTimeline];
    withActivity.splice(
      getModelActivityInsertIndex(withActivity, activityRunId, activityAnchorId),
      0,
      {
        id: `run-activity:${activityRunId}`,
        kind: "run_activity",
        runId: activityRunId,
        runIds: [activityRunId],
        items: [],
        durationMs: null,
        streaming: false,
      },
    );
    return combineAutomaticContinuationDurations(withActivity);
  }, [activeRunId, activityAnchorId, activityRunId, groupedTimeline]);

  const htmlDeliveries = useMemo(
    () => htmlPresentationDeliveries(timeline, displayTimeline, activeRunId),
    [activeRunId, displayTimeline, timeline],
  );
  const imageDeliveries = useMemo(
    () => imageGenerationDeliveries(timeline, displayTimeline),
    [displayTimeline, timeline],
  );
  const officeDeliveries = useMemo(
    () => officeDocumentDeliveries(timeline, displayTimeline),
    [displayTimeline, timeline],
  );
  const artifacts = useMemo(
    () => conversationArtifacts(timeline, agentClient, {
      cacheTtlMs: CONVERSATION_WORKSPACE_CACHE_TTL_MS,
      onResize: onHtmlGalleryResize,
    }),
    [timeline, agentClient, onHtmlGalleryResize],
  );
  const artifactContents = useMemo(
    () => new Map([...artifacts].map(([ref, artifact]) => [ref, artifact.content])),
    [artifacts],
  );
  const referencedArtifactTools = useMemo(() => new Set(displayTimeline.flatMap(item =>
    item.kind !== "message" || item.role !== "assistant" ? []
      : (item.continuationMessages ?? [item]).flatMap(message =>
        [...standaloneArtifactReferences(message.content, message.status === "streaming")]
          .flatMap(ref => artifacts.has(ref) ? [artifacts.get(ref)!.toolId] : []),
      ),
  )), [artifacts, displayTimeline]);
  const hasHtmlGallery = useMemo(
    () => [...htmlDeliveries.values()].some(deliveries =>
      deliveries.some(delivery => "pages" in delivery),
    ),
    [htmlDeliveries],
  );

  const queuedMessages = useMemo(
    () => pendingMessages.filter((message) => message.deliveryMode === "queue"),
    [pendingMessages],
  );
  // Pending records are durable sent input, but are not a model/timer boundary until consumed.
  const sentSteerMessages = useMemo(
    () => pendingMessages.filter((message) => message.deliveryMode === "steer"
      && !timeline.some((item) => item.id === message.id)),
    [pendingMessages, timeline],
  );
  const forceableCompactionId = forceableContextCompactionId(timeline, activeRunId);
  const displayRunProgresses = useMemo(
    () => runProgresses.map((progress) => scopeRunProgressToLatestInput(progress, timeline)),
    [runProgresses, timeline],
  );
  const runningContextCompactionRunIds = useMemo(() => new Set(
    displayTimeline.flatMap((item) =>
      item.kind === "tool" && isRunningContextCompaction(item) && item.runId !== null
        ? [item.runId]
        : [],
    ),
  ), [displayTimeline]);
  const latestInputIndex = getConversationRunProgressInsertIndex(
    displayTimeline,
    displayRunProgresses.find(progress => progress.runId === activeRunId)?.anchorTimelineItemId ?? null,
  );
  const currentRunActivityIndex = activeRunId === null && displayRunProgresses.some(progress => progress.runId === null)
    ? -1
    : displayTimeline.findLastIndex((item, index) =>
      index >= latestInputIndex && item.kind === "run_activity"
      && (activeRunId === null ? item.streaming
        : item.runIds.includes(activeRunId) && !runningContextCompactionRunIds.has(activeRunId)),
    );

  const latestActiveToolId = useMemo(() => getLatestActiveToolId(timeline), [timeline]);
  const latestRunItem = activeRunId === null ? undefined : timeline.findLast((item) => item.runId === activeRunId
    && (item.kind === "tool" || (item.kind === "message" && item.role === "assistant"
      && stripLeadingThinkingSummary(item.content).trim().length > 0)));
  const currentToolId = latestRunItem?.kind === "tool" ? latestRunItem.id : null;
  const tailRunId = activeRunId ?? modelActivity?.runId ?? null;
  const tailActivity = displayTimeline[currentRunActivityIndex];
  const tailTool = tailActivity?.kind === "run_activity" ? tailActivity.items.findLast(item =>
    item.kind === "tool" && item.runId === tailRunId
    && (item.status === "running" || item.status === "awaiting_approval"),
  ) : undefined;
  const tailWorkPhase = tailTool?.kind === "tool"
    ? tailTool.status === "awaiting_approval" ? "waiting" : toolWorkPhase(tailTool.name)
    : latestRunItem?.kind === "message" && latestRunItem.status === "streaming"
      ? "writing" : "thinking";
  const showWorkTail = (displayRunProgresses.length > 0 || modelActivity !== null || currentRunActivityIndex >= 0)
    && (tailRunId === null || !runningContextCompactionRunIds.has(tailRunId));

  const runDurationsByInsertIndex = useMemo(
    () => getConversationRunDurationInsertIndexes(displayTimeline),
    [displayTimeline],
  );
  const repeatedAssistantFailureMessageIds = useMemo(
    () => getRepeatedAssistantFailureMessageIds(displayTimeline),
    [displayTimeline],
  );
  const runProgressesByInsertIndex = useMemo(() => {
    const progressByIndex = new Map<number, RunProgress[]>();
    for (const progress of displayRunProgresses) {
      const inputIndex = getConversationRunProgressInsertIndex(
        displayTimeline,
        progress.anchorTimelineItemId,
      );
      const insertIndex = progress.runId === activeRunId && currentRunActivityIndex >= inputIndex
        ? currentRunActivityIndex
        : progress.runId === null || !displayTimeline.some(item => "runId" in item && item.runId === progress.runId)
          ? displayTimeline.length : inputIndex;
      const items = progressByIndex.get(insertIndex) ?? [];
      items.push(progress);
      progressByIndex.set(insertIndex, items);
    }
    return progressByIndex;
  }, [displayTimeline, displayRunProgresses, activeRunId, currentRunActivityIndex]);

  const modelActivityInsertIndex = modelActivity === null
    ? -1
    : Math.max(modelActivity.runId === activeRunId ? currentRunActivityIndex : -1, getModelActivityInsertIndex(
        displayTimeline,
        modelActivity.runId,
        displayRunProgresses.find((progress) => progress.runId === modelActivity.runId)
          ?.anchorTimelineItemId
          ?? modelActivity.anchorTimelineItemId,
      ));
  const showModelActivityIndicator = modelActivity !== null && (
    (modelActivity.preview?.trim().length ?? 0) > 0
    || !displayRunProgresses.some(progress => progress.runId === modelActivity.runId
      || (modelActivity.runId === null && progress.runId === activeRunId))
  );

  const changeSummaries = useMemo(() => conversationChangeSummaries(timeline), [timeline]);
  const activeFileChanges = activeRunId === null ? undefined : changeSummaries.get(activeRunId);
  const changeCards = useMemo(
    () => conversationChangeAnchors(changeSummaries, displayTimeline, activeRunId),
    [activeRunId, changeSummaries, displayTimeline],
  );

  return {
    activeFileChanges,
    artifactContents,
    changeCards,
    currentRunActivityIndex,
    currentToolId,
    displayRunProgresses,
    displayTimeline,
    forceableCompactionId,
    forkableAssistantMessageIds,
    hasHtmlGallery,
    htmlDeliveries,
    imageDeliveries,
    latestActiveToolId,
    latestUserMessageId,
    modelActivityInsertIndex,
    officeDeliveries,
    queuedMessages,
    referencedArtifactTools,
    repeatedAssistantFailureMessageIds,
    runDurationsByInsertIndex,
    runProgressesByInsertIndex,
    runningContextCompactionRunIds,
    sentSteerMessages,
    showModelActivityIndicator,
    showWorkTail,
    tailRunId,
    tailWorkPhase,
  };
}
