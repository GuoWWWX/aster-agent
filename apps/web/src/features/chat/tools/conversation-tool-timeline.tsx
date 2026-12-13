import { useContext, useEffect, useId, useState, type ReactElement } from "react";
import { ChevronRight } from "lucide-react";
import { Collapsible, CollapsiblePanel, useLastOpenValue } from "@agent/ui";
import type {
  ApproveToolChangeInput,
  ConversationModelRetryItem,
  ConversationToolItem,
} from "@agent/protocol";
import { AgentMarkdown } from "../../../components/markdown/agent-markdown.js";
import { useUiLanguage } from "@/shared/i18n/ui-language.js";
import type { AgentClient } from "@agent/client";
import type { LiveToolOutput } from "./command-tool-result-model.js";
import { RunElapsedLabel } from "../timeline/conversation-run-indicators.js";
import {
  formatRunDuration,
  modelActivityLabel,
  type ModelActivity,
  type RunProgress,
} from "../timeline/conversation-run-progress.js";
import {
  ModelRetryTimelineItem,
  ReasoningDisclosure,
} from "../timeline/conversation-timeline-blocks.js";
import type {
  RunActivityItem,
  RunActivityTextItem,
  RunActivityTimelineItem as RunActivityProjection,
  TimelineDisplayItem,
  ToolBatchTimelineItem as ToolBatchProjection,
} from "../timeline/conversation-timeline-projection.js";
import { ToolTypeIcon, toolItemHasFailure } from "./conversation-tool-presentation.js";
import { ToolTimelineItem } from "./conversation-tool-timeline-item.js";
import {
  representativeToolName,
  toolActivityLabel,
  toolBatchCurrentToolLabel,
  toolBatchLabel,
} from "./tool-activity-presentation.js";
import {
  ToolDisclosureContext,
  ToolRevealContext,
  useToolDisclosure,
} from "./tool-disclosure-state.js";

export type RunActivityDisplayItem =
  | ConversationModelRetryItem
  | ConversationToolItem
  | RunActivityTextItem
  | ToolBatchProjection;

export function groupRunActivityItems(
  items: RunActivityItem[],
): RunActivityDisplayItem[] {
  const grouped: RunActivityDisplayItem[] = [];
  let tools: ConversationToolItem[] = [];

  const flushTools = (): void => {
    if (tools.length === 0) return;
    const firstTool = tools[0];
    if (firstTool === undefined) return;
    if (tools.length === 1) {
      grouped.push(firstTool);
    } else {
      grouped.push({
        batchId: firstTool.batchId ?? firstTool.id,
        id: `tool-batch:${firstTool.id}`,
        kind: "tool_batch",
        tools,
      });
    }
    tools = [];
  };

  for (const item of items) {
    if (item.kind === "tool") {
      tools.push(item);
      continue;
    }
    flushTools();
    grouped.push(item);
  }
  flushTools();
  return grouped;
}

export function RunActivityTimelineItem({
  agentClient,
  compactBubbleMode = false,
  item,
  teamManaged,
  activeRunId,
  isCurrentActivity,
  latestActiveToolId,
  currentToolId,
  modelActivity,
  runProgress,
  approvalErrors,
  approvingToolId,
  onOpenSubagent,
  onOpenProjectFile,
  onChangeApproval,
  liveToolOutputs,
  liveEnter = false,
  liveItemIds,
}: {
  agentClient: AgentClient;
  compactBubbleMode?: boolean | undefined;
  item: RunActivityProjection;
  teamManaged: boolean;
  activeRunId: string | null;
  isCurrentActivity: boolean;
  latestActiveToolId: string | null;
  currentToolId: string | null;
  modelActivity: ModelActivity | null;
  runProgress: RunProgress | null;
  approvalErrors: Readonly<Record<string, string>>;
  approvingToolId: string | null;
  onOpenSubagent: ((conversationId: string) => void) | undefined;
  onOpenProjectFile: ((path: string) => void) | undefined;
  onChangeApproval: (
    tool: ConversationToolItem,
    approved: boolean,
    scope?: ApproveToolChangeInput["scope"],
  ) => Promise<void>;
  liveToolOutputs: Readonly<Record<string, LiveToolOutput>>;
  liveEnter?: boolean | undefined;
  liveItemIds?: ReadonlySet<string> | undefined;
}): ReactElement {
  const isActive = activeRunId !== null && item.runIds.includes(activeRunId);
  const isInProgress = isCurrentActivity && (isActive || runProgress !== null || item.streaming);
  const reveal = useContext(ToolRevealContext);
  const disclosureChoices = useContext(ToolDisclosureContext);
  const revealThisRun = item.items.some((entry) => entry.kind === "tool" && entry.id === reveal?.id);
  const [expandedChoice, setIsExpanded] = useToolDisclosure(item.id, [], isInProgress);
  const isExpanded = isInProgress || expandedChoice;
  useEffect(() => { if (revealThisRun) setIsExpanded(true); }, [reveal?.requestId, revealThisRun, setIsExpanded]);
  useEffect(() => {
    if (!isInProgress && !revealThisRun && !disclosureChoices?.has(item.id)) setIsExpanded(false);
  }, [isInProgress, revealThisRun, disclosureChoices, item.id, setIsExpanded]);
  const contentId = useId();
  const [fallbackStartedAt] = useState(() => Date.now());
  // Don't build closed history on first paint. Keep its contents while the panel animates out.
  const hasOpened = useLastOpenValue(isExpanded ? true : null);
  const groupedItems = hasOpened ? groupRunActivityItems(item.items) : [];
  const displayItems = compactBubbleMode
    ? groupedItems.filter((entry) => entry.kind !== "activity_reasoning")
    : groupedItems;
  const toolCount = item.items.filter((entry) => entry.kind === "tool").length;
  const label = compactBubbleMode
    ? isInProgress
      ? "正在执行操作"
      : toolCount > 0
        ? `已执行 ${toolCount} 步操作`
        : "查看过程"
    : isInProgress
      ? <RunElapsedLabel startedAt={runProgress?.startedAt ?? fallbackStartedAt} durationMs={item.durationMs ?? 0} />
      : item.durationMs === null ? "已处理" : `用时 ${formatRunDuration(0, item.durationMs)}`;
  const hasReasoning = displayItems.some((entry) => entry.kind === "activity_reasoning");
  const reasoningStreaming = displayItems.some((entry) =>
    entry.kind === "activity_reasoning" && entry.streaming
  );
  const currentModelActivity = isActive && modelActivity?.runId != null && item.runIds.includes(modelActivity.runId)
    ? modelActivity : null;
  const hasFailure = item.items.some((entry) =>
    entry.kind === "tool"
    && (toolItemHasFailure(entry) || approvalErrors[entry.id] !== undefined)
  );
  const toggleLabel = isExpanded ? "收起工作过程" : "展开工作过程";
  const activityContent = displayItems.map((entry) => {
    const entryLiveEnter = liveItemIds?.has(entry.id) ?? false;
    if (entry.kind === "model_retry") {
      return <ModelRetryTimelineItem item={entry} key={entry.id} liveEnter={entryLiveEnter} />;
    }
    if (entry.kind === "activity_reasoning") {
      return (
        <div
          className="conversation-run-activity__text min-w-0 py-[5px] text-[length:var(--app-font-size-body)] text-[var(--app-foreground)]"
          data-live-enter={entryLiveEnter ? "true" : undefined}
          key={entry.id}
        >
          <AgentMarkdown content={entry.content} streaming={isInProgress && entry.streaming} />
        </div>
      );
    }
    if (entry.kind === "activity_progress") {
      return (
        <div
          className="conversation-run-activity__text py-[5px] text-[length:var(--app-font-size-body)] text-[var(--app-foreground)]"
          data-live-enter={entryLiveEnter ? "true" : undefined}
          key={entry.id}
        >
          <AgentMarkdown content={entry.content} streaming={isInProgress && entry.streaming} />
        </div>
      );
    }
    if (entry.kind === "tool_batch") {
      return (
        <ToolBatchTimelineItem
          agentClient={agentClient}
          activeRunId={activeRunId}
          approvalErrors={approvalErrors}
          approvingToolId={approvingToolId}
          item={entry}
          key={entry.id}
          liveEnter={entryLiveEnter}
          liveItemIds={liveItemIds}
          latestActiveToolId={latestActiveToolId}
          currentToolId={currentToolId}
          liveToolOutputs={liveToolOutputs}
          modelActivity={entry.tools.some(tool => tool.id === currentToolId) ? currentModelActivity : null}
          onChangeApproval={onChangeApproval}
          onOpenSubagent={onOpenSubagent}
          onOpenProjectFile={onOpenProjectFile}
          teamManaged={teamManaged}
        />
      );
    }
    return (
      <ToolTimelineItem
        agentClient={agentClient}
        approvalActionable={entry.runId === activeRunId}
        approvalError={approvalErrors[entry.id] ?? null}
        isApproving={approvingToolId === entry.id}
        item={entry}
        key={entry.id}
        liveEnter={entryLiveEnter}
        latestActiveToolId={latestActiveToolId}
        liveOutput={liveToolOutputs[entry.id]}
        onChangeApproval={onChangeApproval}
        onOpenSubagent={onOpenSubagent}
        onOpenProjectFile={onOpenProjectFile}
        teamManaged={teamManaged}
        variant="activity"
      />
    );
  });
  return (
    <Collapsible
      className="conversation-run-activity flex w-full min-w-0 flex-col"
      data-live-enter={liveEnter ? "true" : undefined}
      data-status={hasFailure ? "failed" : isInProgress ? "running" : "completed"}
      data-ui-collapsible=""
      open={isExpanded}
      render={<section />}
    >
      <button
        aria-controls={contentId}
        aria-expanded={isExpanded}
        disabled={isInProgress}
        className="flex w-full min-w-0 items-center gap-[5px] border-0 border-b border-solid border-[var(--app-border)] bg-transparent px-0 py-[6px] text-left text-[length:var(--app-font-size-body)] font-normal text-[var(--app-muted-foreground)] hover:text-[var(--app-foreground)] focus-visible:rounded-[var(--app-radius-small)] focus-visible:outline-2 focus-visible:outline-[var(--app-focus-ring)] focus-visible:outline-offset-2"
        title={isInProgress ? "推理完成后可收起工作过程" : toggleLabel}
        type="button"
        onClick={() => setIsExpanded((current) => !current)}
      >
        <span className="min-w-0 truncate" aria-live={isInProgress ? "polite" : undefined}>{label}</span>
        <ChevronRight
          aria-hidden="true"
          className={`shrink-0 transition-transform duration-[180ms] ease-[cubic-bezier(0.22,1,0.36,1)] motion-reduce:transition-none ${isExpanded ? "rotate-90" : ""}`}
          size={15}
        />
      </button>
      <CollapsiblePanel id={contentId}>
        <div className="flex min-w-0 flex-col gap-[5px] pt-[5px]">
          {hasReasoning ? (
            <ReasoningDisclosure key={revealThisRun ? reveal?.requestId : "normal"} streaming={isInProgress && reasoningStreaming} reveal={revealThisRun}>
              {activityContent}
            </ReasoningDisclosure>
          ) : (
            <>
              {activityContent}
            </>
          )}
        </div>
      </CollapsiblePanel>
    </Collapsible>
  );
}

export function ToolBatchTimelineItem({
  agentClient,
  item,
  teamManaged,
  activeRunId,
  latestActiveToolId,
  currentToolId,
  modelActivity,
  approvalErrors,
  approvingToolId,
  onOpenSubagent,
  onOpenProjectFile,
  onChangeApproval,
  liveToolOutputs,
  liveEnter = false,
  liveItemIds,
}: {
  agentClient: AgentClient;
  item: Extract<TimelineDisplayItem, { kind: "tool_batch" }>;
  teamManaged: boolean;
  activeRunId: string | null;
  latestActiveToolId: string | null;
  currentToolId: string | null;
  modelActivity: ModelActivity | null;
  approvalErrors: Readonly<Record<string, string>>;
  approvingToolId: string | null;
  onOpenSubagent: ((conversationId: string) => void) | undefined;
  onOpenProjectFile: ((path: string) => void) | undefined;
  onChangeApproval: (
    tool: ConversationToolItem,
    approved: boolean,
    scope?: ApproveToolChangeInput["scope"],
  ) => Promise<void>;
  liveToolOutputs: Readonly<Record<string, LiveToolOutput>>;
  liveEnter?: boolean | undefined;
  liveItemIds?: ReadonlySet<string> | undefined;
}): ReactElement {
  const locale = useUiLanguage();
  const [isExpanded, setIsExpanded] = useToolDisclosure(item.id, item.tools.map((tool) => tool.id));
  const reveal = useContext(ToolRevealContext);
  const revealThisBatch = item.tools.some((tool) => tool.id === reveal?.id);
  useEffect(() => { if (revealThisBatch) setIsExpanded(true); }, [reveal?.requestId, revealThisBatch, setIsExpanded]);
  const hasFailure = item.tools.some((tool) =>
    toolItemHasFailure(tool) || approvalErrors[tool.id] !== undefined
  );
  const currentTool = item.tools.find((tool) => tool.id === currentToolId);
  const isCurrentBatch = currentTool !== undefined && currentTool.runId === activeRunId;
  const hasReasoningSummary = Boolean(modelActivity?.preview?.trim());
  const label = hasReasoningSummary && modelActivity !== null ? modelActivityLabel(modelActivity)
    : isCurrentBatch ? (toolBatchCurrentToolLabel([currentTool], teamManaged, locale) ?? toolActivityLabel(currentTool, teamManaged, locale))
    : toolBatchLabel(item.tools, teamManaged, locale);
  const toggleLabel = isExpanded
    ? (locale === "en-US" ? "Collapse tool batch" : "收起本轮工具调用")
    : (locale === "en-US" ? "Expand tool batch" : "展开本轮工具调用");
  const headerLabel = label;
  const hasOpened = useLastOpenValue(isExpanded ? true : null);

  return (
    <Collapsible
      className="tool-activity-batch"
      data-live-enter={liveEnter ? "true" : undefined}
      data-status={hasFailure ? "failed" : isCurrentBatch ? "running" : undefined}
      data-ui-collapsible=""
      open={isExpanded}
      render={<section />}
    >
      <header className="tool-activity-batch__header">
        <span className="tool-activity-batch__identity">
          <button
            aria-expanded={isExpanded}
            aria-label={`${toggleLabel}：${headerLabel}`}
            className="inline-flex min-w-0 flex-[0_1_auto] cursor-pointer items-center gap-[7px] overflow-hidden border-0 bg-transparent p-0 text-left text-[var(--app-muted-foreground)] transition-colors hover:text-[var(--app-foreground)] focus-visible:rounded-[var(--app-radius-small)] focus-visible:outline-2 focus-visible:outline-[var(--app-focus-ring)] focus-visible:outline-offset-1 [font:inherit]"
            title={headerLabel}
            type="button"
            onClick={() => setIsExpanded((current) => !current)}
          >
            {hasReasoningSummary ? null : (() => {
              const repName = isCurrentBatch ? currentTool.name : representativeToolName(item.tools);
              const repTool = isCurrentBatch
                ? currentTool
                : (item.tools.find((tool) => tool.name === repName) ?? item.tools[0]);
              return (
                <ToolTypeIcon
                  arguments={repTool?.arguments}
                  name={repName}
                  result={repTool?.result}
                />
              );
            })()}
            <span className="tool-activity-batch__label min-w-0 truncate" aria-live={isCurrentBatch || modelActivity !== null ? "polite" : undefined}>{label}</span>
          </button>
          {hasFailure ? <span className="tool-activity-batch__status">有失败项</span> : null}
          <button
            aria-expanded={isExpanded}
            aria-label={toggleLabel}
            className="tool-activity-batch__toggle"
            title={toggleLabel}
            type="button"
            onClick={() => setIsExpanded((current) => !current)}
          >
            <ChevronRight aria-hidden="true" size={15} />
          </button>
        </span>
      </header>
      <CollapsiblePanel>
        <div className="tool-activity-batch__items">
          {hasOpened && item.tools.map((tool) => (
            <ToolTimelineItem
              agentClient={agentClient}
              key={tool.id}
              item={tool}
              liveEnter={liveItemIds?.has(tool.id) ?? false}
              teamManaged={teamManaged}
              latestActiveToolId={latestActiveToolId}
              approvalActionable={tool.runId === activeRunId}
              approvalError={approvalErrors[tool.id] ?? null}
              isApproving={approvingToolId === tool.id}
              onOpenSubagent={onOpenSubagent}
              onOpenProjectFile={onOpenProjectFile}
              variant="activity"
              onChangeApproval={onChangeApproval}
              liveOutput={liveToolOutputs[tool.id]}
            />
          ))}
        </div>
      </CollapsiblePanel>
    </Collapsible>
  );
}
