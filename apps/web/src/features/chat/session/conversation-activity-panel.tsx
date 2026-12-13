import type { ApproveToolChangeInput, AgentProfile, ProjectSummary, TeamInstanceView } from "@agent/protocol";
import { PopoverContent, PopoverTrigger, Spinner, TooltipAnchor } from "@agent/ui";
import { Check, MessagesSquare, Search, ShieldAlert, ShieldCheck, X } from "lucide-react";
import type { ReactElement } from "react";
import type { ProjectSession } from "../../projects/sessions/project-session-model.js";
import { formatConversationDateTime, formatConversationTime } from "../timeline/chat-message-meta.js";
import type { LiveTool, LiveTools } from "./conversation-activity-hydration.js";
import { ConversationIdentityIcon, conversationIdentity } from "./conversation-identity.js";
import { ConversationWorkIndicator } from "./conversation-work-state.js";

export type ActivityGroup = "待处理" | "未读" | "进行中";
export type ActivityFilter = "all" | ActivityGroup;
export type ApprovalScope = ApproveToolChangeInput["scope"];

export type ConversationActivityRow = {
  session: ProjectSession;
  group: ActivityGroup;
  hasUnreadResult: boolean;
  unreadSession: ProjectSession | undefined;
  updatedAt: string;
  approvalToolId: string | undefined;
  status: string;
};

export type UnresolvedApprovalItem = {
  toolId: string;
  tool: LiveTool;
  session: ProjectSession | undefined;
};

const ACTIVITY_GROUPS: readonly ActivityGroup[] = ["待处理", "未读", "进行中"];

export function canApproveForSession(tool: LiveTool | undefined): boolean {
  return tool?.name !== undefined && tool.name !== "read_external_file";
}

function toolApprovalLabel(tool: LiveTool | undefined): string {
  if (tool?.name === undefined) return "审批";
  if (tool.name === "run_command") return "命令";
  if (tool.name === "read_external_file") return "读取文件";
  if (tool.name === "delete_file") return "删除文件";
  return "文件变更";
}

function activityRowStatusTone(group: ActivityGroup, status: string): string {
  if (group === "待处理") return "font-medium text-[var(--app-accent)]";
  if (status === "运行失败，待查看") return "font-medium text-[var(--app-status-danger-fg)]";
  if (group === "未读") return "text-[var(--app-status-success-fg)]";
  return "text-[var(--app-muted-foreground)]";
}

function activityDotTone(group: ActivityGroup, status: string): string {
  if (group === "待处理") return "bg-[var(--app-accent)]";
  if (status === "运行失败，待查看") return "bg-[var(--app-status-danger-fg)]";
  return "bg-[var(--app-status-success-fg)]";
}

export function ConversationActivityTrigger({
  open,
  approvalCount,
  unreadCount,
  attentionCount,
  runningCount,
  hasRunningActivity,
}: {
  open: boolean;
  approvalCount: number;
  unreadCount: number;
  attentionCount: number;
  runningCount: number;
  hasRunningActivity: boolean;
}): ReactElement {
  const ariaLabel = approvalCount > 0
    ? `对话动态，${attentionCount} 个待处理，其中 ${approvalCount} 个审批`
    : `对话动态，${unreadCount} 个未读`;

  const summaryParts = [
    approvalCount > 0 ? `${approvalCount} 个待审批` : null,
    unreadCount > 0 ? `${unreadCount} 个未读` : null,
    runningCount > 0
      ? `${runningCount} 个进行中`
      : hasRunningActivity
        ? "进行中"
        : null,
  ].filter((part): part is string => part !== null);

  const tooltipText = summaryParts.length > 0
    ? summaryParts.join(" · ")
    : "对话动态";

  const surfaceTone = hasRunningActivity
    ? "bg-[color-mix(in_srgb,var(--app-accent)_10%,transparent)] text-[var(--app-accent)] hover:bg-[color-mix(in_srgb,var(--app-accent)_16%,transparent)] data-[open=true]:bg-[color-mix(in_srgb,var(--app-accent)_18%,transparent)]"
    : approvalCount > 0
      ? "bg-[var(--app-selection)] text-[var(--app-accent)] ring-1 ring-inset ring-[color-mix(in_srgb,var(--app-accent)_36%,transparent)] hover:bg-[var(--app-selection)] data-[open=true]:bg-[var(--app-selection)]"
      : unreadCount > 0
        ? "text-[var(--app-foreground)] hover:bg-[var(--app-hover)] data-[open=true]:bg-[var(--app-hover)]"
        : "text-[var(--app-muted-foreground)] hover:bg-[var(--app-hover)] hover:text-[var(--app-foreground)] data-[open=true]:bg-[var(--app-hover)] data-[open=true]:text-[var(--app-foreground)]";

  return (
    <TooltipAnchor
      content={tooltipText}
      delay={260}
      interactive={false}
      open={open ? false : undefined}
      side="bottom"
    >
      <PopoverTrigger
        render={
          <button
            aria-label={ariaLabel}
            className={`relative mr-0.5 inline-flex h-8 w-8 shrink-0 items-center justify-center rounded-[var(--app-radius)] transition-[background-color,color,transform] duration-150 outline-none focus-visible:ring-2 focus-visible:ring-[var(--app-focus-ring)] active:scale-[0.95] ${surfaceTone}`}
            data-app-drag-region="false"
            data-approval-count={approvalCount}
            data-has-approval={String(approvalCount > 0)}
            data-open={open}
            data-running={String(hasRunningActivity)}
            data-running-count={runningCount}
            data-unread-count={unreadCount}
            type="button"
          >
            {hasRunningActivity ? (
              <>
                <svg
                  aria-hidden="true"
                  className="pointer-events-none absolute inset-0.5 size-7 text-[var(--app-accent)]"
                  fill="none"
                  viewBox="0 0 28 28"
                >
                  <circle cx="14" cy="14" opacity="0.22" r="12" stroke="currentColor" strokeWidth="1.5" />
                  <circle
                    className="app-activity-trigger__ring"
                    cx="14"
                    cy="14"
                    r="12"
                    stroke="currentColor"
                    strokeDasharray="24 52"
                    strokeLinecap="round"
                    strokeWidth="1.75"
                  />
                </svg>
                <span
                  aria-hidden="true"
                  className="pointer-events-none absolute right-[3px] bottom-[3px] flex size-2 items-center justify-center"
                >
                  <span className="app-activity-trigger__ping absolute inline-flex size-full rounded-full bg-[var(--app-accent)]" />
                  <span className="relative inline-flex size-1.5 rounded-full bg-[var(--app-accent)] ring-1 ring-[var(--app-titlebar)]" />
                </span>
              </>
            ) : null}
            <MessagesSquare aria-hidden="true" className="relative" size={16} />
            {attentionCount > 0 ? (
              <span
                aria-hidden="true"
                className="pointer-events-none absolute top-0 right-0 flex h-[15px] min-w-[15px] items-center justify-center rounded-full bg-[var(--app-accent)] px-1 text-[10px] leading-none font-semibold text-[var(--app-accent-foreground)] tabular-nums ring-[1.5px] ring-[var(--app-titlebar)]"
                data-slot="activity-badge"
              >
                {attentionCount > 99 ? "99+" : String(attentionCount)}
              </span>
            ) : null}
          </button>
        }
      />
    </TooltipAnchor>
  );
}

// Keep the popup shell for focus restoration and exit animations. Its portal
// mounts the expensive list only while the activity panel is actually shown.
export function ConversationActivityPopoverBody({
  isCompactEmpty, ...props
}: Parameters<typeof ActivityList>[0] & { isCompactEmpty: boolean }): ReactElement {
  return (
    <PopoverContent
      align="end"
      aria-label="对话动态列表"
      className={`${isCompactEmpty ? "w-[288px]" : "w-[min(368px,calc(100vw-24px))]"} overflow-hidden p-0 text-[length:var(--app-font-size-control)]`}
      side="bottom"
      sideOffset={6}
    >
      <ActivityList {...props} />
    </PopoverContent>
  );
}

function ActivityList({
  activeFilter,
  agents,
  approvalCount,
  approvalErrors,
  approvingToolIds,
  filtered,
  loadError,
  onApprove,
  onChangeFilter,
  onChangeQuery,
  onClose,
  onOpenApproval,
  onRetry,
  onSelect,
  projects,
  query,
  rows,
  runningCount,
  sessions,
  teamInstances,
  tools,
  unreadCount,
  unresolvedApprovalItems,
}: {
  activeFilter: ActivityFilter;
  agents: readonly AgentProfile[];
  approvalCount: number;
  approvalErrors: Readonly<Record<string, string>>;
  approvingToolIds: ReadonlySet<string>;
  filtered: readonly ConversationActivityRow[];
  loadError: boolean;
  onApprove: (toolId: string, tool: LiveTool | undefined, scope: ApprovalScope) => void;
  onChangeFilter: (filter: ActivityFilter) => void;
  onChangeQuery: (query: string) => void;
  onClose: () => void;
  onOpenApproval: (conversationId: string, toolId: string) => void;
  onRetry: () => void;
  onSelect: (id: string, timelineItemId?: string, ownerConversationId?: string) => void;
  projects: readonly ProjectSummary[];
  query: string;
  rows: readonly ConversationActivityRow[];
  runningCount: number;
  sessions: readonly ProjectSession[];
  teamInstances: readonly TeamInstanceView[];
  tools: LiveTools;
  unreadCount: number;
  unresolvedApprovalItems: readonly UnresolvedApprovalItem[];
}): ReactElement {
  const projectNames = new Map(projects.map((project) => [project.id, project.name]));
  const totalCount = rows.length + unresolvedApprovalItems.length;
  const totalGroupCounts: Record<ActivityGroup, number> = {
    "待处理": rows.filter((row) => row.group === "待处理").length + unresolvedApprovalItems.length,
    "未读": rows.filter((row) => row.group === "未读").length,
    "进行中": rows.filter((row) => row.group === "进行中").length,
  };
  const activeGroupCount = ACTIVITY_GROUPS.filter((group) => totalGroupCounts[group] > 0).length;
  const showFilters = activeGroupCount >= 2 || activeFilter !== "all";
  const visibleGroups = activeFilter === "all" ? ACTIVITY_GROUPS : ([activeFilter] as const);
  const hasVisibleRows = visibleGroups.some((group) => {
    const items = filtered.filter((row) => row.group === group);
    return items.length > 0 || (group === "待处理" && unresolvedApprovalItems.length > 0);
  });

  return (
    <>
      <div className="border-b border-[var(--app-border)] px-3 py-2.5">
        <div className="flex items-center justify-between gap-2">
          <span className="font-semibold text-[var(--app-foreground)]">对话动态</span>
          <div className="flex flex-wrap items-center gap-1">
            {approvalCount > 0 ? (
              <span className="rounded-full bg-[var(--app-selection)] px-1.5 py-0.5 text-[10px] leading-none font-medium text-[var(--app-accent)] tabular-nums">
                待审批 {approvalCount}
              </span>
            ) : null}
            {unreadCount > 0 ? (
              <span className="rounded-full bg-[var(--app-status-success-bg)] px-1.5 py-0.5 text-[10px] leading-none font-medium text-[var(--app-status-success-fg)] tabular-nums">
                未读 {unreadCount}
              </span>
            ) : null}
            {runningCount > 0 ? (
              <span className="rounded-full bg-[var(--app-panel-subtle)] px-1.5 py-0.5 text-[10px] leading-none font-medium text-[var(--app-muted-foreground)] tabular-nums">
                进行中 {runningCount}
              </span>
            ) : null}
          </div>
        </div>
        {showFilters ? (
          <div aria-label="状态筛选" className="mt-2 flex flex-wrap items-center gap-1" role="group">
            <FilterPill active={activeFilter === "all"} label={`全部 · ${totalCount}`} onClick={() => onChangeFilter("all")} />
            {ACTIVITY_GROUPS.map((group) => totalGroupCounts[group] > 0 ? (
              <FilterPill
                active={activeFilter === group}
                key={group}
                label={`${group} ${totalGroupCounts[group]}`}
                onClick={() => onChangeFilter(group)}
              />
            ) : null)}
          </div>
        ) : null}
      </div>

      {totalCount > 0 || query.trim().length > 0 ? (
        <div className="border-b border-[var(--app-border)] px-2.5 py-2">
          <label className="app-search-field">
            <Search size={14} />
            <input
              aria-label="搜索动态对话"
              placeholder="搜索对话或项目"
              value={query}
              onChange={(event) => onChangeQuery(event.target.value)}
            />
            {query.length > 0 ? (
              <button
                aria-label="清空搜索内容"
                className="rounded-[var(--app-radius-small)] p-0.5 text-[var(--app-muted-foreground)] hover:bg-[var(--app-hover)] hover:text-[var(--app-foreground)]"
                type="button"
                onClick={() => onChangeQuery("")}
              >
                <X size={12} />
              </button>
            ) : null}
          </label>
        </div>
      ) : null}

      {loadError ? (
        <p className="border-b border-[var(--app-border)] px-3 py-1.5 text-[var(--app-muted-foreground)]" role="status">
          部分动态暂不可用{" "}
          <button className="font-medium text-[var(--app-accent)] hover:underline" type="button" onClick={onRetry}>
            重试
          </button>
        </p>
      ) : null}

      <div className="max-h-[min(460px,65vh)] overflow-y-auto p-1.5">
        {visibleGroups.map((group) => {
          const items = filtered.filter((row) => row.group === group);
          const showUnresolved = group === "待处理" && unresolvedApprovalItems.length > 0;
          if (items.length === 0 && !showUnresolved) return null;
          const groupTotal = items.length + (showUnresolved ? unresolvedApprovalItems.length : 0);

          return (
            <section aria-label={group} className="mb-1 last:mb-0" key={group}>
              <h3 className="px-2 pt-1.5 pb-1 text-[length:var(--app-font-size-caption)] font-medium text-[var(--app-muted-foreground)]">
                {group} · {groupTotal}
              </h3>
              {items.map(({ session, status, updatedAt, unreadSession, approvalToolId }) => {
                const identity = conversationIdentity(session, agents, teamInstances, sessions);
                const projectName = session.projectId ? projectNames.get(session.projectId) ?? "" : "";
                return (
                  <div className="rounded-[var(--app-radius-large)] px-2 py-1.5 transition-colors hover:bg-[var(--app-hover)]" key={session.id}>
                    <div className="flex items-center gap-1.5">
                      <button
                        aria-label={`${identity.title}，${status}`}
                        className="flex min-w-0 flex-1 items-center gap-2.5 text-left outline-none"
                        type="button"
                        onClick={() => {
                          onClose();
                          if (approvalToolId !== undefined) onSelect(session.id, approvalToolId);
                          else if (unreadSession !== undefined && unreadSession.id !== session.id) {
                            onSelect(unreadSession.id, undefined, session.id);
                          } else {
                            onSelect(session.id);
                          }
                        }}
                      >
                        <span className="relative flex size-7 shrink-0 items-center justify-center rounded-[var(--app-radius)] bg-[var(--app-panel-subtle)]">
                          <ConversationIdentityIcon identity={identity} session={session} />
                          {group === "进行中" ? (
                            <ConversationWorkIndicator
                              className="absolute -right-1 -bottom-0.5 rounded-full bg-[var(--app-popover)] px-0.5"
                              runId={session.activeRunId}
                              size={10}
                            />
                          ) : (
                            <span
                              aria-label={status}
                              className={`absolute -right-0.5 -bottom-0.5 size-2 rounded-full ring-2 ring-[var(--app-popover)] ${activityDotTone(group, status)}`}
                            />
                          )}
                        </span>
                        <span className="min-w-0 flex-1">
                          <span className="flex items-center justify-between gap-2">
                            <span className="min-w-0 flex-1 truncate font-medium text-[var(--app-foreground)]">
                              {identity.title}
                            </span>
                            {updatedAt ? (
                              <time
                                className="shrink-0 text-[length:var(--app-font-size-caption)] text-[var(--app-muted-foreground)] tabular-nums"
                                dateTime={updatedAt}
                                title={formatConversationDateTime(updatedAt)}
                              >
                                {formatConversationTime(updatedAt)}
                              </time>
                            ) : null}
                          </span>
                          <span className="mt-0.5 flex items-center gap-1.5 text-[length:var(--app-font-size-caption)]">
                            <span className={`truncate ${activityRowStatusTone(group, status)}`}>{status}</span>
                            {projectName ? (
                              <>
                                <span aria-hidden="true" className="shrink-0 text-[var(--app-subtle-foreground)]">·</span>
                                <span className="min-w-0 truncate text-[var(--app-muted-foreground)]">{projectName}</span>
                              </>
                            ) : null}
                          </span>
                        </span>
                        {group === "待处理" ? (
                          <span className="shrink-0 rounded-[var(--app-radius-small)] bg-[var(--app-selection)] px-1.5 py-0.5 text-[length:var(--app-font-size-caption)] font-medium text-[var(--app-accent)]">
                            审批
                          </span>
                        ) : null}
                      </button>
                      {group === "待处理" && approvalToolId !== undefined ? (
                        <ActivityApprovalActions
                          isApproving={approvingToolIds.has(approvalToolId)}
                          tool={tools[approvalToolId]}
                          toolId={approvalToolId}
                          onApprove={(scope) => onApprove(approvalToolId, tools[approvalToolId], scope)}
                        />
                      ) : null}
                    </div>
                    {approvalToolId !== undefined && approvalErrors[approvalToolId] !== undefined ? (
                      <p className="px-1 pt-1 text-[length:var(--app-font-size-caption)] text-[var(--app-status-danger-fg)]" role="status">
                        {approvalErrors[approvalToolId]}
                      </p>
                    ) : null}
                  </div>
                );
              })}
              {showUnresolved
                ? unresolvedApprovalItems.map(({ toolId, tool, session }) => (
                    <div className="rounded-[var(--app-radius-large)] px-2 py-1.5 transition-colors hover:bg-[var(--app-hover)]" key={toolId}>
                      <div className="flex items-start gap-1.5">
                        <button
                          className="flex min-w-0 flex-1 items-start gap-2.5 text-left outline-none"
                          type="button"
                          onClick={() => {
                            onClose();
                            onOpenApproval(tool.conversationId, toolId);
                          }}
                        >
                          <span className="relative mt-0.5 flex size-7 shrink-0 items-center justify-center rounded-[var(--app-radius)] bg-[var(--app-selection)] text-[var(--app-accent)]">
                            <ShieldAlert aria-hidden="true" size={14} />
                          </span>
                          <span className="min-w-0 flex-1">
                            <span className="block truncate font-medium text-[var(--app-foreground)]">
                              {session?.title ?? "Subagent 审批"}
                            </span>
                            <span className="mt-0.5 block truncate text-[length:var(--app-font-size-caption)] text-[var(--app-muted-foreground)]">
                              等待审批 · 正在同步对话
                            </span>
                          </span>
                          <span className="mt-0.5 shrink-0 rounded-[var(--app-radius-small)] bg-[var(--app-selection)] px-1.5 py-0.5 text-[length:var(--app-font-size-caption)] font-medium text-[var(--app-accent)]">
                            审批
                          </span>
                        </button>
                        <ActivityApprovalActions
                          isApproving={approvingToolIds.has(toolId)}
                          tool={tool}
                          toolId={toolId}
                          onApprove={(scope) => onApprove(toolId, tool, scope)}
                        />
                      </div>
                      {approvalErrors[toolId] !== undefined ? (
                        <p className="px-1 pt-1 text-[length:var(--app-font-size-caption)] text-[var(--app-status-danger-fg)]" role="status">
                          {approvalErrors[toolId]}
                        </p>
                      ) : null}
                    </div>
                  ))
                : null}
            </section>
          );
        })}

        {!hasVisibleRows ? (
          <div className="flex flex-col items-center justify-center px-3 py-6 text-center">
            <span className="mb-2 flex size-9 items-center justify-center rounded-full bg-[var(--app-panel-subtle)] text-[var(--app-muted-foreground)]">
              <MessagesSquare aria-hidden="true" size={17} />
            </span>
            <p className="font-medium text-[var(--app-foreground)]">
              {query.trim().length > 0 ? "没有匹配的对话" : "暂无需要关注的对话"}
            </p>
            {query.trim().length > 0 ? (
              <button
                className="mt-2 rounded-[var(--app-radius)] px-2.5 py-1 text-[length:var(--app-font-size-caption)] font-medium text-[var(--app-accent)] hover:bg-[var(--app-selection)]"
                type="button"
                onClick={() => onChangeQuery("")}
              >
                清空搜索
              </button>
            ) : (
              <p className="mt-1 text-[length:var(--app-font-size-caption)] text-[var(--app-muted-foreground)]">
                进行中、未读或待审批的对话会汇聚在这里
              </p>
            )}
          </div>
        ) : null}
      </div>
    </>
  );
}

function FilterPill({
  active,
  label,
  onClick,
}: {
  active: boolean;
  label: string;
  onClick: () => void;
}): ReactElement {
  return (
    <button
      aria-pressed={active}
      className={`rounded-full px-2 py-0.5 text-[length:var(--app-font-size-caption)] font-medium transition-colors ${
        active
          ? "bg-[var(--app-selection)] text-[var(--app-selection-foreground)]"
          : "bg-[var(--app-panel-subtle)] text-[var(--app-muted-foreground)] hover:text-[var(--app-foreground)]"
      }`}
      type="button"
      onClick={onClick}
    >
      {label}
    </button>
  );
}

export function ActivityApprovalActions({
  compact = false,
  toolId,
  tool,
  isApproving,
  onApprove,
}: {
  compact?: boolean;
  toolId: string;
  tool: LiveTool | undefined;
  isApproving: boolean;
  onApprove: (scope: ApprovalScope) => void;
}): ReactElement | null {
  if (tool === undefined) return null;
  const buttonClass = compact
    ? "rounded-[var(--app-radius-small)] bg-[var(--app-selection)] p-1 text-[var(--app-accent)] outline-none transition-colors hover:bg-[var(--app-selection)] focus-visible:ring-2 focus-visible:ring-[var(--app-focus-ring)] disabled:cursor-wait disabled:opacity-60"
    : "rounded-[var(--app-radius-small)] p-1 text-[var(--app-accent)] outline-none transition-colors hover:bg-[var(--app-selection)] focus-visible:ring-2 focus-visible:ring-[var(--app-focus-ring)] disabled:cursor-wait disabled:opacity-60";
  return (
    <span
      aria-label={`${toolApprovalLabel(tool)}审批快捷操作`}
      className={compact ? "flex shrink-0 items-center gap-0.5" : "ml-1 flex shrink-0 items-center gap-0.5"}
      data-app-drag-region="false"
      data-tool-id={toolId}
      role="group"
      onClick={(event) => event.stopPropagation()}
    >
      <button
        aria-label="允许一次"
        className={buttonClass}
        disabled={isApproving}
        title="允许一次"
        type="button"
        onClick={() => onApprove("once")}
      >
        {isApproving ? <Spinner aria-hidden="true" size={14} /> : <Check aria-hidden="true" size={14} />}
      </button>
      {canApproveForSession(tool) ? (
        <button
          aria-label="本对话允许"
          className={buttonClass}
          disabled={isApproving}
          title="本对话允许"
          type="button"
          onClick={() => onApprove("session")}
        >
          <ShieldCheck aria-hidden="true" size={14} />
        </button>
      ) : null}
    </span>
  );
}
