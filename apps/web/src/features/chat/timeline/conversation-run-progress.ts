import type { Dispatch, SetStateAction } from "react";
import type {
  AgentAvatarIcon,
  ConversationRunEvent,
  ConversationTimelineItem,
  ConversationToolItem,
} from "@agent/protocol";
import type { ProjectSession } from "../../projects/sessions/project-session-model.js";
import { type LiveToolOutput, commandReceiptSummary } from "../tools/command-tool-result-model.js";
import { upsertTimelineItem } from "./conversation-timeline-projection.js";
import {
  appendAssistantDelta,
  appendAssistantReasoningDelta,
  completeStreamingAssistantMessages,
} from "./conversation-timeline-state.js";

export type ModelActivity = {
  anchorTimelineItemId: string | null;
  preview?: string;
  runId: string | null;
  status: "progress" | "thinking";
};

export type RunProgress = {
  anchorTimelineItemId: string | null;
  outputStartedAt: number | null;
  runId: string | null;
  startedAt: number;
};

export type SubagentPendingApproval = {
  childAvatarIcon: AgentAvatarIcon | null;
  childConversationId: string;
  childTitle: string;
  tool: ConversationToolItem;
};

export function collectSubagentPendingApprovals(
  subagents: readonly Pick<ProjectSession, "activeRunId" | "avatarIcon" | "id" | "title">[],
  timelines: ReadonlyMap<string, readonly ConversationTimelineItem[]>,
): SubagentPendingApproval[] {
  return subagents.flatMap((subagent) => {
    if (subagent.activeRunId === null) return [];
    return (timelines.get(subagent.id) ?? []).flatMap((item) =>
      item.kind === "tool"
      && item.runId === subagent.activeRunId
      && item.status === "awaiting_approval"
        ? [{
            childAvatarIcon: subagent.avatarIcon ?? null,
            childConversationId: subagent.id,
            childTitle: subagent.title,
            tool: item,
          }]
        : []
    );
  });
}

export function createRestoredRunProgresses(
  runId: string | null,
  startedAt = Date.now(),
): RunProgress[] {
  return runId === null
    ? []
    : [{ anchorTimelineItemId: null, outputStartedAt: null, runId, startedAt }];
}

export function scopeRunProgressToLatestInput(
  progress: RunProgress,
  timeline: readonly ConversationTimelineItem[],
): RunProgress {
  const inputs = timeline.filter((item) => item.kind === "message"
    && item.role === "user" && item.runId === progress.runId);
  const latest = inputs.at(-1);
  if (latest === undefined || (inputs.length < 2
    && timeline.find((item) => item.runId === progress.runId)?.id === latest.id)) return progress;
  const startedAt = Date.parse(latest.createdAt);
  if (!Number.isFinite(startedAt)) return progress;
  return {
    ...progress,
    anchorTimelineItemId: latest.id,
    outputStartedAt: progress.outputStartedAt !== null && progress.outputStartedAt >= startedAt
      ? progress.outputStartedAt : null,
    startedAt,
  };
}

export function modelActivityLabel(activity: ModelActivity): string {
  const preview = activity.preview?.trim();
  return preview === undefined || preview.length === 0
    ? "正在推理"
    : normalizeModelActivityPreview(preview);
}

export function normalizeModelActivityPreview(preview: string): string {
  return preview
    .trim()
    .replace(/([\p{L}\p{N}])[*_]{3,}(?=[\p{L}\p{N}])/gu, "$1 · ")
    .replace(/(^|[\s([{])(?:\*{1,3}|_{1,3})(?=\S)/gu, "$1")
    .replace(/([\p{L}\p{N})\]}])(?:\*{1,3}|_{1,3})(?=$|[\s.,!?;:)\]}])/gu, "$1")
    .replace(/[\t ]*·[\t ]*/gu, " · ")
    .replace(/[\t ]{2,}/gu, " ");
}

export function beginRunProgress(
  setRunProgresses: Dispatch<SetStateAction<RunProgress[]>>,
  runId: string | null,
  anchorTimelineItemId: string | null,
): void {
  const startedAt = Date.now();
  setRunProgresses((current) => {
    if (current.some((progress) => progress.runId === runId)) return current;
    const pending = runId === null
      ? undefined
      : current.findLast((progress) => progress.runId === null);
    if (pending !== undefined) {
      return current.map((progress) => progress === pending
        ? { ...progress, anchorTimelineItemId, runId }
        : progress);
    }
    return [
      ...current,
      { anchorTimelineItemId, outputStartedAt: null, runId, startedAt },
    ];
  });
}

export function confirmRunProgress(
  setRunProgresses: Dispatch<SetStateAction<RunProgress[]>>,
  runId: string,
  anchorTimelineItemId: string,
): void {
  const startedAt = Date.now();
  setRunProgresses((current) => {
    const existing = current.find((progress) => progress.runId === runId);
    const pending = current.findLast((progress) => progress.runId === null);
    if (existing !== undefined) {
      return current
        .filter((progress) => progress !== pending)
        .map((progress) => progress === existing
          ? { ...progress, anchorTimelineItemId }
          : progress);
    }
    if (pending === undefined) {
      return [
        ...current,
        { anchorTimelineItemId, outputStartedAt: null, runId, startedAt },
      ];
    }
    return current.map((progress) => progress === pending
      ? { ...progress, anchorTimelineItemId, runId }
      : progress);
  });
}

export function discardPendingRunProgress(
  setRunProgresses: Dispatch<SetStateAction<RunProgress[]>>,
): void {
  setRunProgresses((current) => current.filter((progress) => progress.runId !== null));
}

export function markRunOutputStarted(
  setRunProgresses: Dispatch<SetStateAction<RunProgress[]>>,
  runId: string,
): void {
  const outputStartedAt = Date.now();
  setRunProgresses((current) => current.map((progress) =>
    progress.runId === runId && progress.outputStartedAt === null
      ? { ...progress, outputStartedAt }
      : progress,
  ));
}

export function removeRunProgress(
  setRunProgresses: Dispatch<SetStateAction<RunProgress[]>>,
  runId: string,
): void {
  setRunProgresses((current) => current.filter((progress) => progress.runId !== runId));
}

export function formatRunDuration(startedAt: number, outputStartedAt: number): string {
  let remainingSeconds = Math.max(0, Math.floor((outputStartedAt - startedAt) / 1_000));
  const days = Math.floor(remainingSeconds / 86_400);
  remainingSeconds -= days * 86_400;
  const hours = Math.floor(remainingSeconds / 3_600);
  remainingSeconds -= hours * 3_600;
  const minutes = Math.floor(remainingSeconds / 60);
  const seconds = remainingSeconds - minutes * 60;

  if (days > 0) return `${days}天 ${hours}小时 ${minutes}分 ${seconds}秒`;
  if (hours > 0) return `${hours}小时 ${minutes}分 ${seconds}秒`;
  if (minutes > 0) return `${minutes}分 ${seconds}秒`;
  return `${seconds}秒`;
}

export function handleRunEvent(
  event: ConversationRunEvent,
  setTimeline: (updater: (current: ConversationTimelineItem[]) => ConversationTimelineItem[]) => void,
  setActiveRunId: (runId: string | null | ((current: string | null) => string | null)) => void,
  setIsCancelling: (value: boolean) => void,
  timelineRef: { current: ConversationTimelineItem[] },
  setModelActivity: Dispatch<SetStateAction<ModelActivity | null>>,
  setRunProgresses: Dispatch<SetStateAction<RunProgress[]>>,
  setLiveToolOutputs: Dispatch<SetStateAction<Record<string, LiveToolOutput>>>,
): void {
  const updateTimeline = (
    updater: (current: ConversationTimelineItem[]) => ConversationTimelineItem[],
  ): void => {
    setTimeline((current) => {
      const next = updater(current);
      timelineRef.current = next;
      return next;
    });
  };

  switch (event.type) {
    case "agent_message.received":
      updateTimeline((current) => upsertTimelineItem(
        completeStreamingAssistantMessages(current),
        event.message,
      ));
      return;
    case "model.request_started":
      updateTimeline(completeStreamingAssistantMessages);
      beginRunProgress(
        setRunProgresses,
        event.runId,
        timelineRef.current.at(-1)?.id ?? null,
      );
      setModelActivity((current) => current?.runId === event.runId && current.preview?.trim()
        ? current : {
        anchorTimelineItemId: timelineRef.current.at(-1)?.id ?? null,
        runId: event.runId,
        status: "thinking",
      });
      return;
    case "model.retry_updated":
      updateTimeline((current) => upsertTimelineItem(
        completeStreamingAssistantMessages(current),
        event.retry,
      ));
      return;
    case "assistant.reasoning_delta": {
      if (event.kind === "content") {
        setModelActivity((current) => current?.runId === event.runId ? null : current);
        updateTimeline((current) => appendAssistantReasoningDelta(current, event));
        return;
      }
      if (event.delta.length === 0) return;
      updateTimeline(completeStreamingAssistantMessages);
      const anchorTimelineItemId = timelineRef.current.at(-1)?.id ?? null;
      setModelActivity((current) => {
        const isContinuingSummary = current?.runId === event.runId && !event.reset;
        const previousPreview = isContinuingSummary
          ? current.preview ?? ""
          : "";
        return {
          anchorTimelineItemId: isContinuingSummary
            ? current.anchorTimelineItemId
            : anchorTimelineItemId,
          preview: `${previousPreview}${event.delta}`.slice(-600),
          runId: event.runId,
          status: event.kind === "progress" ? "progress" : "thinking"
        };
      });
      return;
    }
    case "assistant.delta":
      markRunOutputStarted(setRunProgresses, event.runId);
      setModelActivity((current) => current?.runId === event.runId ? null : current);
      updateTimeline((current) => appendAssistantDelta(current, event));
      return;
    case "run.finished":
      updateTimeline(completeStreamingAssistantMessages);
      setActiveRunId((current) => (current === event.runId ? null : current));
      setIsCancelling(false);
      setModelActivity((current) => current?.runId === event.runId ? null : current);
      removeRunProgress(setRunProgresses, event.runId);
      return;
    case "run.started":
      updateTimeline(completeStreamingAssistantMessages);
      setActiveRunId(event.runId);
      setIsCancelling(false);
      beginRunProgress(
        setRunProgresses,
        event.runId,
        timelineRef.current.at(-1)?.id ?? null,
      );
      return;
    case "tool.completed":
    case "tool.started":
      if (event.type === "tool.started") {
        setModelActivity((current) => current?.runId === event.runId ? null : current);
      }
      if (event.tool.name === "compact_context") {
        removeRunProgress(setRunProgresses, event.runId);
      }
      updateTimeline((current) => upsertTimelineItem(
        completeStreamingAssistantMessages(current),
        event.tool,
      ));
      if (event.type === "tool.completed" && event.tool.name === "run_command") {
        const result = commandReceiptSummary(event.tool).result;
        if (result?.status !== "running") {
          setLiveToolOutputs((current) => {
            if (!(event.tool.id in current)) return current;
            const next = { ...current };
            delete next[event.tool.id];
            return next;
          });
        }
      }
      return;
    case "tool.output_delta":
      setLiveToolOutputs((current) => {
        const previous = current[event.toolId] ?? {
          exitCode: null,
          stderr: "",
          stdout: "",
          status: event.status,
          timedOut: false,
          truncated: false,
        };
        const next = {
          ...previous,
          ...(event.commandId === undefined ? {} : { commandId: event.commandId }),
          ...(event.startedAt === undefined ? {} : { startedAt: event.startedAt }),
          ...(event.completedAt === undefined ? {} : { completedAt: event.completedAt }),
          [event.stream]: event.reset ? event.delta : `${previous[event.stream]}${event.delta}`,
          exitCode: event.exitCode,
          status: event.status,
          timedOut: event.timedOut,
          truncated: event.truncated,
        };
        return { ...current, [event.toolId]: next };
      });
      return;
    case "tool.approval_requested":
      setModelActivity((current) => current?.runId === event.runId ? null : current);
      updateTimeline((current) => upsertTimelineItem(
        completeStreamingAssistantMessages(current),
        event.tool,
      ));
      return;
    case "conversation.updated":
    case "task_list.updated":
      return;
  }
}
