import { useRef, useState, type ReactElement } from "react";
import { Check, ChevronDown, ChevronUp, CircleAlert, ListTodo, X } from "lucide-react";
import type { ConversationTaskList } from "@agent/protocol";
import { IconButton, Popover, PopoverContent, PopoverTrigger, Spinner } from "@agent/ui";
import type { ProjectSession } from "../projects/project-session-model.js";
import { ConversationChangesBadge } from "./conversation-file-changes.js";
import type { TaskFileChangeSummary } from "./task-file-change-summary.js";

export function ConversationTaskListPanel({
  active,
  allowClose = true,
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
  fileChanges: TaskFileChangeSummary | undefined;
  onOpenReview: (path?: string) => void;
  isActioning: boolean;
  isRunActive: boolean;
  lastRunStatus: ProjectSession["lastRunStatus"];
  taskList: ConversationTaskList;
  onClose: () => void;
}): ReactElement {
  const [expanded, setExpanded] = useState(false);
  const runningCount = taskList.tasks.filter((task) => task.status === "running").length;
  const blockedIndex = taskList.tasks.findIndex((task) => task.status === "blocked");
  const failedIndex = taskList.tasks.findIndex((task) => task.status === "failed");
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
        : inactiveRunningStatus ?? "active";
  const summaryControlRef = useRef<HTMLDivElement>(null);
  const summaryId = `conversation-task-list-${taskList.conversationId}`;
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
      }}>
      <div className="conversation-task-list__body">
          <PopoverContent className="conversation-task-list__details w-max min-w-[min(var(--anchor-width),var(--available-width))] max-w-[min(560px,var(--available-width))]" id={summaryId} role="list" side="top" align="center" sideOffset={5}
            anchor={summaryControlRef} initialFocus={false} finalFocus={false} data-native-overlay-interactive="false">
            {taskList.tasks.map((task) => {
              const displayStatus = task.status === "running" && inactiveRunningStatus !== null
                ? inactiveRunningStatus
                : task.status;
              return (
                <div className="conversation-task-list__task" key={task.id} role="listitem">
                  <span
                    aria-label={
                      displayStatus === "completed"
                        ? "已完成"
                        : displayStatus === "running"
                          ? "正在进行"
                          : displayStatus === "blocked"
                            ? "已阻塞"
                            : displayStatus === "failed"
                              ? "已失败"
                              : displayStatus === "stopped"
                                ? "已停止"
                                : displayStatus === "interrupted"
                                  ? "已中断"
                                  : "已暂停"
                    }
                    className="conversation-task-list__status"
                    data-status={displayStatus}
                  >
                    {displayStatus === "completed" ? (
                      <Check aria-hidden="true" size={15} strokeWidth={2.4} />
                    ) : displayStatus === "running" ? (
                      <Spinner aria-hidden="true" size={15} />
                    ) : displayStatus === "blocked" ? (
                      <CircleAlert aria-hidden="true" size={15} strokeWidth={2.2} />
                    ) : displayStatus === "paused" ? (
                      <ListTodo aria-hidden="true" size={15} strokeWidth={1.9} />
                    ) : (
                      <X aria-hidden="true" size={15} strokeWidth={2.2} />
                    )}
                  </span>
                  <div className="conversation-task-list__task-content">
                    <span>{task.title}</span>
                  </div>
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
                ? "任务已完成"
                : summaryStatus === "failed"
                  ? "任务已失败"
                  : summaryStatus === "blocked"
                    ? "任务已阻塞"
                    : summaryStatus === "stopped"
                      ? "任务已停止"
                      : summaryStatus === "interrupted"
                        ? "任务已中断"
                        : summaryStatus === "paused"
                          ? "任务待继续"
                          : runningCount > 0
                            ? `${runningCount} 项进行中`
                            : "任务清单"
            }</span>
            {expanded ? <ChevronUp aria-hidden="true" className="conversation-task-list__chevron" size={15} />
              : <ChevronDown aria-hidden="true" className="conversation-task-list__chevron" size={15} />}
          </button>} />
          {fileChanges !== undefined ? <ConversationChangesBadge summary={fileChanges} joined onReview={onOpenReview} /> : null}
        </div>
      </div>
      </Popover>
      {allowClose ? <IconButton
        className="conversation-task-list__action"
        disabled={isActioning}
        label="关闭任务清单"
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
