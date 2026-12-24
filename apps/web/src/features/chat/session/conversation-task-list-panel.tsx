import { conversationDisplayTitle } from "../../projects/sessions/conversation-display.js";
import { useLayoutEffect, useRef, useState, type ReactElement } from "react";
import { Check, ChevronDown, ChevronRight, ChevronUp, Circle, CircleAlert, GitFork, ListTodo, X } from "lucide-react";
import type { ConversationTaskList } from "@agent/protocol";
import { IconButton, Popover, PopoverContent, PopoverTrigger, Spinner } from "@agent/ui";
import { subscribeWorkbenchPanelResizeEnd } from "../../../components/layout/live-panel-resize.js";
import { AgentMarkdown } from "../../../components/markdown/agent-markdown.js";
import type { ProjectSession } from "../../projects/sessions/project-session-model.js";
import { ConversationChangesBadge } from "../deliveries/conversation-file-changes.js";
import type { TaskFileChangeSummary } from "../deliveries/task-file-change-summary.js";

type TaskDisplayStatus =
  | ConversationTaskList["tasks"][number]["status"]
  | "delegated"
  | "returned"
  | "retrying"
  | "paused"
  | "stopped"
  | "interrupted";

function taskStatusLabel(status: TaskDisplayStatus): string {
  switch (status) {
    case "completed":
      return "已完成";
    case "running":
      return "正在进行";
    case "pending":
      return "待开始";
    case "blocked":
      return "已阻塞";
    case "failed":
      return "已失败";
    case "stopped":
      return "已停止";
    case "interrupted":
      return "已中断";
    case "delegated":
      return "子对话执行中";
    case "returned":
      return "待核验";
    case "retrying":
      return "正在重试";
    case "paused":
      return "已暂停";
  }
}

function renderTaskStatusBadge(status: TaskDisplayStatus): ReactElement {
  return (
    <span
      aria-label={taskStatusLabel(status)}
      className="conversation-task-list__status"
      data-status={status}
    >
      {status === "delegated" || status === "returned" ? (
        <GitFork aria-hidden="true" size={15} />
      ) : status === "completed" ? (
        <Check aria-hidden="true" size={15} strokeWidth={2.4} />
      ) : status === "running" || status === "retrying" ? (
        <Spinner aria-hidden="true" size={15} />
      ) : status === "pending" ? (
        <Circle aria-hidden="true" size={15} strokeWidth={1.9} />
      ) : status === "blocked" ? (
        <CircleAlert aria-hidden="true" size={15} strokeWidth={2.2} />
      ) : status === "paused" ? (
        <ListTodo aria-hidden="true" size={15} strokeWidth={1.9} />
      ) : (
        <X aria-hidden="true" size={15} strokeWidth={2.2} />
      )}
    </span>
  );
}

function isTaskToggleElement(target: EventTarget | null | undefined): boolean {
  return target instanceof Element && target.closest(".conversation-task-list__task-toggle") !== null;
}

export function ConversationTaskListPanel({
  active,
  allowClose = true,
  onHandoff,
  onOpenChild,
  relatedSessions = [],
  fileChanges,
  isActioning,
  isRunActive,
  lastRunStatus,
  taskList,
  onClose,
  onOpenReview,
}: {
  active: boolean;
  allowClose?: boolean;
  onHandoff?: (taskId: string, updatedAt: string) => void;
  onOpenChild?: (id: string) => void;
  relatedSessions?: readonly ProjectSession[];
  fileChanges: TaskFileChangeSummary | undefined;
  onOpenReview: (path?: string) => void;
  isActioning: boolean;
  isRunActive: boolean;
  lastRunStatus: ProjectSession["lastRunStatus"];
  taskList: ConversationTaskList;
  onClose: () => void;
}): ReactElement {
  const [expanded, setExpanded] = useState(false);
  const [selectedTaskId, setSelectedTaskId] = useState<string | null>(null);
  const selectedRowAnchorRef = useRef<HTMLDivElement | null>(null);
  const detailsRef = useRef<HTMLDivElement | null>(null);
  const [stackDetails, setStackDetails] = useState(false);
  useLayoutEffect(() => {
    if (!active || !expanded || !selectedTaskId) return;
    const place = () => {
      const rect = detailsRef.current?.getBoundingClientRect();
      // 320px note + 8px gap + 12px window padding. On narrow screens
      // anchor above the whole list so neighboring rows remain clickable.
      if (rect) setStackDetails(Math.max(rect.left, window.innerWidth - rect.right) < 340);
    };
    place();
    window.addEventListener("resize", place);
    const unsubscribe = subscribeWorkbenchPanelResizeEnd(place);
    return () => {
      unsubscribe();
      window.removeEventListener("resize", place);
    };
  }, [active, expanded, selectedTaskId]);
  const toggleTaskDetail = (taskId: string, rowElement: HTMLDivElement | null): void => {
    selectedRowAnchorRef.current = rowElement;
    setSelectedTaskId((current) => (current === taskId ? null : taskId));
  };
  const delegatedCount = taskList.tasks.filter(task => task.delegatedConversationId && task.status === "running").length;
  const runningCount = taskList.tasks.filter((task) => task.status === "running").length - delegatedCount;
  const blockedIndex = taskList.tasks.findIndex((task) => task.status === "blocked");
  const stopped = (task: ConversationTaskList["tasks"][number]) => task.delegation?.status === "stopped"
    || (task.delegatedConversationId && task.status === "failed" && task.reason === "子对话已停止，可重新转交");
  const failedIndex = taskList.tasks.findIndex(task => task.status === "failed" && !stopped(task));
  const returnedCount = taskList.tasks.filter(task => task.delegation?.status === "returned").length;
  const completedCount = taskList.tasks.filter((task) => task.status === "completed").length;
  const isCompleted = completedCount === taskList.tasks.length;
  const inactiveRunningStatus = runningCount === 0 || isRunActive
    ? null
    : lastRunStatus === "cancelled"
      ? "stopped"
      : lastRunStatus === "failed"
        ? "interrupted"
        : "paused";
  const summaryStatus = isCompleted
    ? "completed"
    : failedIndex >= 0
      ? "failed"
      : blockedIndex >= 0
        ? "blocked"
        : taskList.tasks.some(stopped) ? "stopped" : inactiveRunningStatus ?? "active";
  const summaryControlRef = useRef<HTMLDivElement>(null);
  const summaryId = `conversation-task-list-${taskList.conversationId}`;
  const selectedTask = active && expanded && selectedTaskId !== null
    ? taskList.tasks.find((task) => task.id === selectedTaskId && (task.description !== null || task.reason !== null)) ?? null
    : null;
  function taskStatus(task: ConversationTaskList["tasks"][number]): TaskDisplayStatus {
    if (stopped(task)) return "stopped";
    if (task.delegation) return task.delegation.status;
    if (task.status !== "running") return task.status;
    return task.delegatedConversationId ? "delegated" : inactiveRunningStatus ?? "running";
  }
  const selectedTaskDisplayStatus = selectedTask && taskStatus(selectedTask);

  return (
    <div
      className="conversation-task-list"
      data-has-changes={fileChanges !== undefined}
      data-expanded={String(expanded)}
      data-status={summaryStatus}
    >
      <Popover open={active && expanded} onOpenChange={(open, details) => {
        if (details.reason === "escape-key" || details.reason === "outside-press" || details.reason === "focus-out") {
          details.cancel();
          return;
        }
        setExpanded(open);
        if (!open) setSelectedTaskId(null);
      }}>
      <div className="conversation-task-list__body">
          <PopoverContent ref={detailsRef} className="conversation-task-list__details w-[min(max(var(--anchor-width),340px),var(--available-width))]" id={summaryId} role="list" side="top" align="center" sideOffset={4}
            anchor={summaryControlRef} initialFocus={false} finalFocus={false} data-native-overlay-interactive="false">
            {taskList.tasks.map((task) => {
              const displayStatus = taskStatus(task);
              const childId = task.delegatedConversationId;
              const childTitle = childId && conversationDisplayTitle(childId,
                relatedSessions.find(session => session.id === childId)?.title, task.title);
              const progress = task.delegation?.status === "retrying"
                ? `重试 ${task.delegation.attempt}/${task.delegation.maxAttempts}` : taskStatusLabel(displayStatus);
              const hasDetail = task.description !== null || task.reason !== null;
              const isDetailOpen = selectedTask?.id === task.id;
              const detailKind = task.reason !== null ? task.status : "description";
              const planLink = task.description?.match(/\]\([^)]*\.md(?:x)?#L\d+/iu);
              return (
                <div
                  ref={isDetailOpen ? (node) => {
                    if (node !== null) selectedRowAnchorRef.current = node;
                  } : undefined}
                  className="conversation-task-list__task"
                  data-detail-open={hasDetail ? String(isDetailOpen) : undefined}
                  data-has-detail={hasDetail ? "true" : undefined}
                  key={task.id}
                  role="listitem"
                >
                  {renderTaskStatusBadge(displayStatus)}
                  <div className="conversation-task-list__task-content">
                    {hasDetail ? (
                      <button
                        aria-expanded={isDetailOpen}
                        aria-haspopup="dialog"
                        className="conversation-task-list__task-toggle"
                        type="button"
                        onClick={(event) => toggleTaskDetail(
                          task.id,
                          event.currentTarget.closest<HTMLDivElement>(".conversation-task-list__task"),
                        )}
                      >
                        <span className="conversation-task-list__task-title">{task.title}</span>
                        <span
                          className="conversation-task-list__task-detail-trigger"
                          data-kind={detailKind}
                        >
                          <span>{task.reason !== null ? "原因" : planLink ? "计划" : "备注"}</span>
                          <ChevronRight aria-hidden="true" className="conversation-task-list__task-chevron" size={15} />
                        </span>
                      </button>
                    ) : (
                      <span className="conversation-task-list__task-title">{task.title}</span>
                    )}
                    {childId && (
                      <div className="flex min-w-0 items-center gap-[5px] text-xs text-[var(--app-muted-foreground)]">
                        <span className="shrink-0">{progress}</span>
                        <button className="min-w-0 truncate text-[var(--app-accent)] hover:underline"
                          aria-label={`查看子对话 ${childTitle}`} title={childTitle} disabled={!onOpenChild}
                          type="button" onClick={() => onOpenChild?.(childId)}>
                          {childTitle === task.title ? "查看子对话" : childTitle}
                        </button>
                      </div>
                    )}
                  </div>
                  {onHandoff && (childId ? task.status === "failed" : task.status !== "completed" && task.status !== "running") ? (
                    <IconButton label={childId ? "重新转交" : "交给子对话"} size="compact" type="button" variant="quiet"
                      disabled={isActioning} onClick={() => onHandoff(task.id, taskList.updatedAt)}>
                      <GitFork aria-hidden="true" size={15} />
                    </IconButton>
                  ) : null}
                </div>
              );
            })}
          </PopoverContent>
        <div ref={summaryControlRef} className="conversation-task-list__summary-control">
          <PopoverTrigger render={<button
            aria-controls={summaryId}
            aria-expanded={expanded}
            className="conversation-task-list__summary"
            type="button"
          >
            {isCompleted ? (
              <Check aria-hidden="true" className="conversation-task-list__summary-status" size={15} />
            ) : summaryStatus === "failed" ? (
              <X aria-hidden="true" className="conversation-task-list__summary-status" size={15} />
            ) : summaryStatus === "blocked" ? (
              <CircleAlert aria-hidden="true" className="conversation-task-list__summary-status" size={15} />
            ) : summaryStatus === "paused" ? (
              <ListTodo aria-hidden="true" className="conversation-task-list__summary-status" size={15} strokeWidth={1.9} />
            ) : summaryStatus === "stopped" || summaryStatus === "interrupted" ? (
              <X aria-hidden="true" className="conversation-task-list__summary-status" size={15} />
            ) : runningCount > 0 ? (
              <Spinner aria-hidden="true" className="conversation-task-list__summary-status" size={15} />
            ) : (
              <ListTodo aria-hidden="true" size={15} strokeWidth={1.9} />
            )}
            <span className="shrink-0">{`${completedCount}/${taskList.tasks.length} 已完成`}</span>
            <span className="conversation-task-list__summary-divider" aria-hidden="true">·</span>
            <span className="min-w-0 truncate">{
              isCompleted
                ? "待办已完成"
                : summaryStatus === "failed"
                  ? "待办已失败"
                  : summaryStatus === "blocked"
                    ? "待办已阻塞"
                    : summaryStatus === "stopped"
                      ? "待办已停止"
                      : summaryStatus === "interrupted"
                        ? "待办已中断"
                        : summaryStatus === "paused"
                          ? "待办已暂停"
                          : runningCount > 0
                            ? `${runningCount} 项进行中`
                            : delegatedCount > 0 ? `${delegatedCount} 项已转交`
                              : returnedCount > 0 ? `${returnedCount} 项待核验` : "待办清单"
            }</span>
            {expanded ? <ChevronUp aria-hidden="true" className="conversation-task-list__chevron" size={15} />
              : <ChevronDown aria-hidden="true" className="conversation-task-list__chevron" size={15} />}
          </button>} />
          {fileChanges !== undefined ? <ConversationChangesBadge summary={fileChanges} joined onReview={onOpenReview} /> : null}
        </div>
      </div>
      </Popover>
      {selectedTask !== null && selectedTaskDisplayStatus !== null ? (
        <Popover
          open
          onOpenChange={(open, details) => {
            if (open) return;
            if (details.reason === "outside-press" && isTaskToggleElement(details.event.target)) {
              details.cancel();
              return;
            }
            if (details.reason === "focus-out" && "relatedTarget" in details.event && isTaskToggleElement(details.event.relatedTarget)) {
              details.cancel();
              return;
            }
            setSelectedTaskId(null);
          }}
        >
          <PopoverContent
            anchor={stackDetails ? detailsRef : selectedRowAnchorRef}
            align={stackDetails ? "center" : "start"}
            aria-label={`待办详情：${selectedTask.title}`}
            className="conversation-task-list__detail-popover w-[min(320px,var(--available-width))]"
            collisionPadding={12}
            data-native-overlay-interactive="false"
            finalFocus={false}
            initialFocus={false}
            role="dialog"
            side={stackDetails ? "top" : "right"}
            sideOffset={8}
          >
            <div className="conversation-task-list__detail-header">
              {renderTaskStatusBadge(selectedTaskDisplayStatus)}
              <span className="conversation-task-list__detail-title">{selectedTask.title}</span>
              <span className="conversation-task-list__detail-close-slot">
                <IconButton
                  label="关闭待办详情"
                  size="toolbar"
                  variant="quiet"
                  onClick={() => setSelectedTaskId(null)}
                >
                  <X aria-hidden="true" size={15} />
                </IconButton>
              </span>
            </div>
            <div className="conversation-task-list__detail-body">
              {selectedTask.description !== null ? (
                selectedTask.description.includes("](") ? (
                  <div className="conversation-task-list__task-description">
                    <AgentMarkdown immediate content={selectedTask.description} />
                  </div>
                ) : <p className="conversation-task-list__task-description">{selectedTask.description}</p>
              ) : null}
              {selectedTask.reason !== null ? (
                <p className="conversation-task-list__task-reason" data-status={selectedTask.status}>
                  {`${selectedTask.status === "blocked" ? "阻塞原因" : "失败原因"}：${selectedTask.reason}`}
                </p>
              ) : null}
            </div>
          </PopoverContent>
        </Popover>
      ) : null}
      {allowClose ? <IconButton
        className="conversation-task-list__action"
        disabled={isActioning}
        label="关闭待办清单"
        size="compact"
        variant="quiet"
        onClick={onClose}
      >
        {isActioning ? (
          <Spinner aria-hidden="true" size={14} />
        ) : (
          <X aria-hidden="true" size={15} />
        )}
      </IconButton> : null}
    </div>
  );
}
