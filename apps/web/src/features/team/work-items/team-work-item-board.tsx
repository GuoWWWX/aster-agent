import {
  Badge,
  IconButton,
  Popover,
  PopoverContent,
  PopoverTrigger,
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
  Spinner,
} from "@agent/ui";
import {
  CheckCircle2,
  ChevronRight,
  CircleDotDashed,
  Clock3,
  FolderKanban,
  MoreHorizontal,
  Pencil,
  Play,
  Plus,
  Search,
  Trash2,
} from "lucide-react";
import { useMemo, useState, type FormEvent, type ReactElement } from "react";

import type { TeamWorkItemPrototype, TeamWorkItemStatus } from "./team-runtime-prototype.js";
import { DeleteTeamWorkItemDialog } from "./team-workspace-dialogs.js";
import {
  compareTeamWorkItems,
  DEFAULT_TEAM_WORK_ITEM_SORT,
  TeamWorkItemSortButton,
  type TeamWorkItemSort,
} from "./team-work-item-sort.js";
import { formatTeamWorkItemTime } from "./team-work-item-time.js";

type WorkItemBoardColumnId = "acceptance" | "completed" | "processing" | "queued";
export type BoardPriorityFilter = "all" | TeamWorkItemPrototype["priority"];

type WorkItemBoardColumn = {
  id: WorkItemBoardColumnId;
  label: string;
};

const BOARD_COLUMNS: readonly WorkItemBoardColumn[] = [
  { id: "queued", label: "待执行" },
  { id: "processing", label: "处理中" },
  { id: "acceptance", label: "待验收" },
  { id: "completed", label: "已完成" },
];

const STATUS_LABEL: Record<TeamWorkItemStatus, string> = {
  awaiting_acceptance: "待验收",
  blocked: "待处理",
  completed: "已完成",
  executing: "执行中",
  finalizing: "收尾中",
  planning: "规划中",
  queued: "待执行",
  reworking: "返工中",
  reviewing: "评审中",
};

function priorityTag(priority: TeamWorkItemPrototype["priority"]): "P1" | "P2" | "P3" {
  if (priority === "high") return "P1";
  if (priority === "low") return "P3";
  return "P2";
}

function statusBadgeTone(status: TeamWorkItemStatus): "danger" | "info" | "success" | "warning" {
  if (status === "completed") return "success";
  if (status === "executing" || status === "reviewing" || status === "reworking" || status === "finalizing") {
    return "warning";
  }
  if (status === "blocked") return "danger";
  return "info";
}

export function TeamWorkItemBoard({
  items,
  onDelete,
  onEdit,
  onOpen,
  onPublish,
  onQuickAdd,
  priority: controlledPriority,
  publishingWorkItemId = null,
  query: controlledQuery,
  quickAddDisabled = false,
  selectedId = null,
  showToolbar = true,
  sort: controlledSort,
  viewMode = "board",
}: {
  items: readonly TeamWorkItemPrototype[];
  onDelete?: (workItemId: string) => Promise<void>;
  onEdit?: (workItemId: string) => void;
  onOpen: (workItemId: string) => void;
  onPublish?: (workItemId: string) => void;
  onQuickAdd?: (text: string) => Promise<void>;
  priority?: BoardPriorityFilter;
  publishingWorkItemId?: string | null;
  query?: string;
  quickAddDisabled?: boolean;
  selectedId?: string | null;
  showToolbar?: boolean;
  sort?: TeamWorkItemSort;
  viewMode?: "board" | "list";
}): ReactElement {
  const [localQuery, setLocalQuery] = useState("");
  const [localPriority, setLocalPriority] = useState<BoardPriorityFilter>("all");
  const [localSort, setLocalSort] = useState<TeamWorkItemSort>(DEFAULT_TEAM_WORK_ITEM_SORT);
  const [quickDraft, setQuickDraft] = useState("");
  const [isQuickAdding, setIsQuickAdding] = useState(false);
  const [deleteTarget, setDeleteTarget] = useState<TeamWorkItemPrototype | null>(null);
  const [isDeleting, setIsDeleting] = useState(false);

  const query = controlledQuery ?? localQuery;
  const priority = controlledPriority ?? localPriority;
  const sort = controlledSort ?? localSort;

  const visibleItems = useMemo(() => {
    const normalizedQuery = query.trim().toLocaleLowerCase();
    return items
      .filter((item) => priority === "all" || item.priority === priority)
      .filter((item) => normalizedQuery.length === 0 || [
        item.title,
        item.project,
        item.nextAction,
      ].some((value) => value.toLocaleLowerCase().includes(normalizedQuery)))
      .toSorted((left, right) => compareTeamWorkItems(left, right, sort));
  }, [items, priority, query, sort]);

  const confirmDelete = async (): Promise<void> => {
    if (deleteTarget === null || onDelete === undefined || isDeleting) return;
    setIsDeleting(true);
    try {
      await onDelete(deleteTarget.id);
      setDeleteTarget(null);
    } catch {
      // Keep the confirmation open; the workspace reports the mutation error.
    } finally {
      setIsDeleting(false);
    }
  };

  const handleQuickAddSubmit = async (event: FormEvent<HTMLFormElement>): Promise<void> => {
    event.preventDefault();
    const trimmed = quickDraft.trim();
    if (trimmed.length === 0 || onQuickAdd === undefined || isQuickAdding || quickAddDisabled) return;
    setIsQuickAdding(true);
    try {
      await onQuickAdd(trimmed);
      setQuickDraft("");
    } catch {
      // Workspace error banner surfaces failure.
    } finally {
      setIsQuickAdding(false);
    }
  };

  const renderCardMenu = (item: TeamWorkItemPrototype): ReactElement | null => {
    if (onDelete === undefined && onEdit === undefined) return null;
    return (
      <Popover>
        <PopoverTrigger render={(
          <IconButton
            className="size-[24px] bg-[var(--app-panel)] opacity-75 hover:opacity-100"
            label={`管理任务：${item.title}`}
          >
            <MoreHorizontal aria-hidden="true" size={14} />
          </IconButton>
        )} />
        <PopoverContent
          align="end"
          className="grid w-[132px] gap-[3px] rounded-[var(--app-radius)] border border-[var(--app-border)] bg-[var(--app-panel)] p-[4px] shadow-lg"
          side="bottom"
          sideOffset={4}
        >
          {onEdit === undefined || item.status !== "queued" ? null : (
            <button
              className="flex h-[30px] items-center gap-[7px] rounded-[var(--app-radius-small)] px-[8px] text-left text-[length:var(--app-font-size-control)] text-[var(--app-foreground)] hover:bg-[var(--app-hover)]"
              type="button"
              onClick={() => onEdit(item.id)}
            >
              <Pencil aria-hidden="true" size={13} />修改任务
            </button>
          )}
          {onDelete === undefined ? null : (
            <button
              className="flex h-[30px] items-center gap-[7px] rounded-[var(--app-radius-small)] px-[8px] text-left text-[length:var(--app-font-size-control)] text-[var(--app-destructive)] hover:bg-[var(--app-status-danger-bg)]"
              type="button"
              onClick={() => setDeleteTarget(item)}
            >
              <Trash2 aria-hidden="true" size={13} />删除任务
            </button>
          )}
        </PopoverContent>
      </Popover>
    );
  };

  return (
    <section
      className="team-workitem-board"
      aria-label="任务看板列表"
      data-compact={showToolbar ? "false" : "true"}
    >
      {showToolbar ? (
        <header className="flex min-w-0 flex-wrap items-center gap-[5px] rounded-[var(--app-radius)] border border-[var(--app-border)] bg-[var(--app-panel)] px-[8px] py-[5px]">
          <div className="mr-auto flex min-w-[120px] items-baseline gap-[6px]">
            <strong className="text-[length:var(--app-font-size-body)] text-[var(--app-foreground)]">任务看板</strong>
            <span className="text-[length:var(--app-font-size-caption)] text-[var(--app-muted-foreground)]">
              {visibleItems.length}/{items.length}
            </span>
          </div>
          <label className="flex h-[30px] w-[240px] max-w-full flex-none items-center gap-[5px] rounded-[var(--app-radius)] border border-[var(--app-border)] bg-[var(--app-panel)] px-[8px] focus-within:border-[var(--app-focus-ring)]">
            <Search aria-hidden="true" className="shrink-0 text-[var(--app-muted-foreground)]" size={13} />
            <input
              aria-label="搜索看板任务"
              className="min-w-0 flex-1 bg-transparent text-[length:var(--app-font-size-control)] text-[var(--app-foreground)] outline-none placeholder:text-[var(--app-muted-foreground)]"
              placeholder="搜索标题或项目"
              value={query}
              onChange={(event) => setLocalQuery(event.currentTarget.value)}
            />
          </label>
          <Select value={priority} onValueChange={(value) => setLocalPriority(value as BoardPriorityFilter)}>
            <SelectTrigger aria-label="按优先级过滤看板任务" className="h-[30px] w-[108px] bg-[var(--app-panel)] text-[length:var(--app-font-size-control)]">
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              <SelectItem value="all">全部优先级</SelectItem>
              <SelectItem value="high">P1 · 高</SelectItem>
              <SelectItem value="normal">P2 · 普通</SelectItem>
              <SelectItem value="low">P3 · 低</SelectItem>
            </SelectContent>
          </Select>
          <TeamWorkItemSortButton
            ariaLabel="排序看板任务"
            value={sort}
            onChange={setLocalSort}
          />
        </header>
      ) : null}

      {viewMode === "list" ? (
        <div
          aria-label="任务列表视图"
          className="flex min-h-0 flex-col overflow-auto rounded-[var(--app-radius-large)] border border-[var(--app-border)] bg-[var(--app-panel)] shadow-[var(--app-shadow-card)]"
        >
          {visibleItems.length === 0 ? (
            <div className="grid flex-1 place-items-center p-8 text-[length:var(--app-font-size-control)] text-[var(--app-muted-foreground)]">
              {query.trim().length > 0 || priority !== "all" ? "没有匹配任务" : "暂无任务，点击右上角或切回看板快速新建"}
            </div>
          ) : (
            <div className="divide-y divide-[var(--app-border)]">
              {visibleItems.map((item) => {
                const canQuickRun = onPublish !== undefined && (item.status === "queued" || item.status === "blocked");
                return (
                  <article
                    key={item.id}
                    className={`flex min-w-0 items-center gap-3 px-3.5 py-2.5 transition-colors hover:bg-[var(--app-hover)] ${
                      item.id === selectedId ? "bg-[var(--app-selection)]" : ""
                    }`}
                    data-selected={item.id === selectedId ? "true" : undefined}
                  >
                    <button
                      className="flex min-w-0 flex-1 items-center gap-3 bg-transparent p-0 text-left outline-none"
                      type="button"
                      onClick={() => onOpen(item.id)}
                    >
                      <strong className="min-w-0 flex-1 truncate text-[length:var(--app-font-size-body)] font-medium text-[var(--app-foreground)]">
                        {item.title}
                      </strong>
                      <span
                        className="inline-flex max-w-[140px] shrink-0 items-center gap-1 truncate rounded-[var(--app-radius-small)] bg-[var(--app-status-info-bg)] px-1.5 py-0.5 text-[length:var(--app-font-size-caption)] text-[var(--app-status-info-fg)]"
                        data-work-item-project="true"
                        title={item.project}
                      >
                        <FolderKanban aria-hidden="true" className="shrink-0" size={11} />
                        <span className="truncate">{item.project}</span>
                      </span>
                      <Badge className="shrink-0" tone={statusBadgeTone(item.status)}>
                        {STATUS_LABEL[item.status]}
                      </Badge>
                      <span className="w-7 shrink-0 text-center text-[length:var(--app-font-size-caption)] font-medium text-[var(--app-muted-foreground)]">
                        {priorityTag(item.priority)}
                      </span>
                      <time className="w-20 shrink-0 text-right text-[length:var(--app-font-size-caption)] text-[var(--app-muted-foreground)]">
                        {formatTeamWorkItemTime(item.createdAt)}
                      </time>
                    </button>
                    <div className="flex shrink-0 items-center gap-1">
                      {canQuickRun ? (
                        <button
                          className="inline-flex h-6 items-center gap-1 rounded-[var(--app-radius-small)] border border-[var(--app-border)] bg-[var(--app-panel-subtle)] px-2 text-[length:var(--app-font-size-caption)] font-medium text-[var(--app-foreground)] hover:border-[var(--app-accent)] hover:text-[var(--app-accent)] disabled:opacity-50"
                          disabled={publishingWorkItemId === item.id}
                          type="button"
                          onClick={() => onPublish(item.id)}
                        >
                          {publishingWorkItemId === item.id ? <Spinner size={11} /> : <Play aria-hidden="true" size={11} />}
                          {item.status === "queued" ? "执行" : "重跑"}
                        </button>
                      ) : null}
                      {renderCardMenu(item)}
                    </div>
                  </article>
                );
              })}
            </div>
          )}
        </div>
      ) : (
        <div className="team-workitem-board__columns">
          {BOARD_COLUMNS.map((column) => {
            const columnItems = visibleItems.filter((item) => workItemBoardColumnForStatus(item.status) === column.id);
            return (
              <section key={column.id} className="team-workitem-board__column" data-column={column.id} aria-labelledby={`team-board-${column.id}`}>
                <header>
                  <div>
                    {column.id === "completed" ? (
                      <CheckCircle2 aria-hidden="true" size={13} />
                    ) : column.id === "queued" ? (
                      <Clock3 aria-hidden="true" size={13} />
                    ) : (
                      <CircleDotDashed aria-hidden="true" size={13} />
                    )}
                  </div>
                  <h3 id={`team-board-${column.id}`}>{column.label}</h3>
                  <span>{columnItems.length}</span>
                </header>
                <div className="team-workitem-board__list">
                  {column.id === "queued" && onQuickAdd !== undefined ? (
                    <form
                      className="flex items-center gap-1 rounded-[var(--app-radius)] border border-dashed border-[var(--app-border)] bg-[var(--app-panel-subtle)] px-2 py-1 focus-within:border-solid focus-within:border-[var(--app-focus-ring)]"
                      onSubmit={(event) => void handleQuickAddSubmit(event)}
                    >
                      <input
                        aria-label="快速新建任务"
                        className="h-6 min-w-0 flex-1 bg-transparent text-[length:var(--app-font-size-control)] text-[var(--app-foreground)] outline-none placeholder:text-[var(--app-muted-foreground)]"
                        disabled={quickAddDisabled || isQuickAdding}
                        maxLength={500}
                        placeholder="输入一句话，回车快速入队…"
                        value={quickDraft}
                        onChange={(event) => setQuickDraft(event.currentTarget.value)}
                      />
                      <button
                        aria-label="提交快速新建任务"
                        className="inline-flex size-6 shrink-0 items-center justify-center rounded-[var(--app-radius-small)] text-[var(--app-muted-foreground)] hover:bg-[var(--app-hover)] hover:text-[var(--app-foreground)] disabled:opacity-40"
                        disabled={quickDraft.trim().length === 0 || quickAddDisabled || isQuickAdding}
                        type="submit"
                      >
                        {isQuickAdding ? <Spinner size={12} /> : <Plus aria-hidden="true" size={14} />}
                      </button>
                    </form>
                  ) : null}

                  {columnItems.length === 0 ? (
                    <p>{query.trim().length > 0 || priority !== "all" ? "没有匹配任务" : "暂无任务"}</p>
                  ) : columnItems.map((item) => {
                    const canQuickRun = onPublish !== undefined && (item.status === "queued" || item.status === "blocked");
                    return (
                      <article
                        key={item.id}
                        className="team-workitem-board__card group relative"
                        data-selected={item.id === selectedId ? "true" : undefined}
                      >
                        <button
                          className="team-workitem-board__card-main"
                          type="button"
                          onClick={() => onOpen(item.id)}
                        >
                          <span className="team-workitem-board__card-title pr-[24px]">
                            <strong>{item.title}</strong>
                            <ChevronRight aria-hidden="true" size={13} />
                          </span>
                          <span className="flex min-w-0 items-center justify-between gap-[5px]">
                            <span
                              className="inline-flex min-w-0 max-w-[68%] items-center gap-[3px] rounded-[var(--app-radius-small)] bg-[var(--app-status-info-bg)] px-[5px] py-[2px] text-[var(--app-status-info-fg)]"
                              data-work-item-project="true"
                              title={item.project}
                            >
                              <FolderKanban aria-hidden="true" className="shrink-0" size={11} />
                              <span className="overflow-hidden text-ellipsis whitespace-nowrap">{item.project}</span>
                            </span>
                            <small data-status={item.status}>{STATUS_LABEL[item.status]}</small>
                          </span>
                          <span className="flex min-w-0 items-center justify-between gap-[5px] text-[length:var(--app-font-size-caption)]">
                            <span>{priorityTag(item.priority)} · {item.source === "conversation" ? "来自对话" : "直接投递"}</span>
                            <time>{formatTeamWorkItemTime(item.createdAt)}</time>
                          </span>
                        </button>
                        {canQuickRun ? (
                          <button
                            aria-label={`${item.status === "queued" ? "执行任务" : "重跑任务"}：${item.title}`}
                            className="absolute right-[30px] top-[5px] z-10 inline-flex h-[22px] items-center gap-1 rounded-[var(--app-radius-small)] border border-[var(--app-border)] bg-[var(--app-panel)] px-1.5 text-[11px] font-medium text-[var(--app-accent)] opacity-0 shadow-sm transition-opacity hover:border-[var(--app-accent)] group-hover:opacity-100 focus-visible:opacity-100 disabled:opacity-50"
                            disabled={publishingWorkItemId === item.id}
                            type="button"
                            onClick={(event) => {
                              event.stopPropagation();
                              onPublish(item.id);
                            }}
                          >
                            {publishingWorkItemId === item.id ? <Spinner size={10} /> : <Play aria-hidden="true" size={10} />}
                            {item.status === "queued" ? "执行" : "重跑"}
                          </button>
                        ) : null}
                        <div className="absolute right-[4px] top-[4px] z-10">
                          {renderCardMenu(item)}
                        </div>
                      </article>
                    );
                  })}
                </div>
              </section>
            );
          })}
        </div>
      )}

      <DeleteTeamWorkItemDialog
        isDeleting={isDeleting}
        target={deleteTarget}
        onCancel={() => setDeleteTarget(null)}
        onConfirm={() => void confirmDelete()}
      />
    </section>
  );
}

export function workItemBoardColumnForStatus(status: TeamWorkItemStatus): WorkItemBoardColumnId {
  if (status === "queued") return "queued";
  if (status === "awaiting_acceptance") return "acceptance";
  if (status === "completed") return "completed";
  return "processing";
}
