import { useEffect, useState } from "react";
import { ArrowUpRight, ChevronDown, RefreshCw } from "lucide-react";
import { IconButton, Popover, PopoverContent, PopoverTrigger, Spinner } from "@agent/ui";
import { useWorkbenchUiStore } from "../../stores/workbench-ui-store.js";
import type { AgentClient } from "@agent/client";
import type { ConversationPendingMessage, ConversationSummary, ConversationTaskList, ScheduledTask, TaskContextPage } from "@agent/protocol";

type Props = {
  active: boolean;
  client: AgentClient;
  parentId: string;
  companionId: string;
  activeChildren: number;
  running: boolean;
  label: string;
  checklist?: ConversationTaskList | null | undefined;
  pending?: readonly ConversationPendingMessage[] | undefined;
  paused?: boolean | undefined;
  onOpenChild?: ((child: ConversationSummary) => void) | undefined;
};

export function checklistProgress(list?: ConversationTaskList | null) {
  if (!list?.tasks.length) return null;
  const completed = list.tasks.filter(item => item.status === "completed").length;
  const current = list.tasks.find(item => item.status === "blocked" || item.status === "failed")
    ?? list.tasks.find(item => item.status === "running");
  return { completed, total: list.tasks.length, current };
}

function Checklist({ list }: { list: ConversationTaskList | null | undefined }) {
  const progress = checklistProgress(list);
  if (!progress) return null;
  const { completed, total, current } = progress;
  return <div className="grid gap-1 text-xs text-[var(--app-muted-foreground)]">
    <div className="flex items-center gap-2">
      <progress aria-label="已完成步骤" className="h-1.5 min-w-0 flex-1 accent-[var(--app-accent)]" value={completed} max={total} />
      <span className="tabular-nums">{completed}/{total} 步</span>
    </div>
    {current && <div className="truncate" title={current.reason || current.title}>
      {current.status === "blocked" ? "阻塞 · " : current.status === "failed" ? "失败 · " : ""}{current.title}
    </div>}
  </div>;
}

const statusLabel = { pending: "待开始", blocked: "受阻", completed: "已结束", cancelled: "已停止", failed: "失败", running: "执行中", queued: "等待中" };

function Tasks({ client, parentId, companionId, checklist, pending, running, paused, onOpenChild }: Props) {
  const [children, setChildren] = useState<ConversationSummary[] | null>(null);
  const [plans, setPlans] = useState<Record<string, ConversationTaskList | null>>({});
  const [schedules, setSchedules] = useState<ScheduledTask[]>([]);
  const [registry, setRegistry] = useState<TaskContextPage | null>(null);
  const [error, setError] = useState(false);
  const [refresh, setRefresh] = useState(0);
  useEffect(() => {
    let disposed = false;
    let revision = 0;
    const loaded = new Map<string, string>();
    const load = async () => {
      const version = ++revision;
      try {
        const [forks, tasks, page] = await Promise.all([
          client.listConversationForks({ conversationId: parentId }), client.listScheduledTasks(),
          client.listTaskContexts({ conversationId: parentId, limit: 5 }),
        ]);
        if (disposed || version !== revision) return;
        setError(false);
        setRegistry(page);
        setSchedules(tasks.filter(item => item.ownerCompanionId === companionId));
        setChildren(forks.filter(child => !child.isArchived));
        for (const child of forks) {
          if (child.isArchived || !child.activeRunId || loaded.get(child.id) === child.activeRunId) continue;
          loaded.set(child.id, child.activeRunId);
          void client.getConversationTaskList({ conversationId: child.id }).then(list => {
            if (!disposed && loaded.get(child.id) === child.activeRunId) {
              setPlans(current => child.id in current ? current : { ...current, [child.id]: list });
            }
          }).catch(() => { if (loaded.get(child.id) === child.activeRunId) loaded.delete(child.id); });
        }
      } catch {
        if (!disposed && version === revision) setError(true);
      }
    };
    void load();
    let timer: ReturnType<typeof setTimeout> | undefined;
    const requestRefresh = () => {
      if (timer !== undefined) return;
      timer = setTimeout(() => { timer = undefined; void load(); }, 160);
    };
    const unsubscribe = client.onConversationRunEvent(event => {
      if (event.type === "collaboration.changed" && event.conversationId === parentId) requestRefresh();
      if (event.type === "conversation.updated" && event.conversation.parentConversationId === parentId) {
        const next = event.conversation;
        setChildren(old => {
          const rest = (old ?? []).filter(child => child.id !== next.id);
          return next.isArchived ? rest : [next, ...rest];
        });
        if (loaded.get(next.id) !== next.activeRunId) {
          loaded.delete(next.id);
          setPlans(old => { const updated = { ...old }; delete updated[next.id]; return updated; });
        }
        requestRefresh();
      }
      if (event.type === "task_list.updated" && loaded.has(event.conversationId)) {
        setPlans(current => ({ ...current, [event.conversationId]: event.taskList }));
      }
      if (event.type === "tool.completed" && event.conversationId === parentId && event.tool.name === "manage_companion_watchers") requestRefresh();
    });
    return () => { disposed = true; clearTimeout(timer); unsubscribe(); };
  }, [client, companionId, parentId, refresh]);

  const openTask = (taskId?: string) => useWorkbenchUiStore.getState().openTaskList({
    workspaceId: parentId, scope: { conversationId: parentId }, ...(taskId ? { taskId } : {}),
  });
  const sorted = (children ?? []).slice().sort((a, b) => Number(!!b.activeRunId) - Number(!!a.activeRunId) || b.updatedAt.localeCompare(a.updatedAt));
  const activeCount = sorted.filter(child => child.activeRunId).length;
  const completed = sorted.filter(child => !child.activeRunId && child.lastRunStatus === "completed").length;
  const queue = pending?.filter(item => item.deliveryMode === "queue") ?? [];
  return <div className="grid min-w-0 grid-cols-1 gap-2 text-[length:var(--app-font-size-control)]">
    <div className="flex items-center justify-between gap-2">
      <strong>后台任务</strong>
      {children && <span className="text-xs text-[var(--app-muted-foreground)]">{activeCount} 执行中 · {completed} 已结束 · {queue.length} 排队</span>}
      <IconButton label="刷新任务进度" size="compact" onClick={() => { setPlans({}); setRefresh(value => value + 1); }}><RefreshCw size={14} /></IconButton>
    </div>
    {error && <div role="alert">任务状态读取失败，请刷新。</div>}
    {children === null && !error && <Spinner size={14} />}
    <div className="grid max-h-[min(52vh,440px)] min-w-0 grid-cols-1 gap-2 overflow-y-auto overscroll-contain">
      {(running || checklist) && <div className="grid gap-1"><strong>主对话 · {running ? "处理中" : "待办清单"}</strong><Checklist list={checklist} /></div>}
      {registry && registry.items.length > 0 && <>
        <button className="flex items-center justify-between text-[var(--app-accent)]" type="button" onClick={() => openTask()}>
          <strong>已登记 {registry.total ?? registry.items.length} 个任务</strong><span>全部任务 ↗</span>
        </button>
        {registry.items.map(task => <button key={task.id} type="button" onClick={() => openTask(task.id)}
          className="grid min-w-0 gap-0.5 rounded-[var(--app-radius)] p-1 text-left hover:bg-[var(--app-hover)]">
          <span className="flex min-w-0 items-center gap-2">
            <span className="flex-1 truncate">{task.title}</span>
            <span className="text-xs text-[var(--app-muted-foreground)]">{task.completionRequested ? "待确认" : statusLabel[task.status]}</span>
          </span>
          {!!task.nextStep && task.status !== "completed" && <span className="truncate text-xs text-[var(--app-muted-foreground)]" title={task.nextStep}>{task.nextStep}</span>}
        </button>)}
      </>}
      {sorted.length > 0 && <strong>子对话 · {sorted.length}</strong>}
      {sorted.map(child => <button type="button" key={child.id} disabled={!onOpenChild} onClick={() => onOpenChild?.(child)}
        className="grid w-full min-w-0 gap-1 rounded-[var(--app-radius)] bg-[var(--app-panel-subtle)] p-2 text-left enabled:hover:bg-[var(--app-hover)]">
        <span className="flex min-w-0 items-center gap-2">
          <span className="min-w-0 flex-1 truncate" title={child.title}>{child.title}</span>
          <span className={child.activeRunId ? "text-[var(--app-accent)]" : child.lastRunStatus === "failed" ? "text-[var(--app-status-danger-fg)]" : "text-[var(--app-muted-foreground)]"}>
            {child.activeRunId ? "执行中" : child.lastRunStatus ? statusLabel[child.lastRunStatus] : "未开始"}
          </span>
          {onOpenChild && <ArrowUpRight size={14} />}
        </span>
        {child.activeRunId && <Checklist list={plans[child.id]} />}
      </button>)}
      {queue.map(item => <div key={item.id} className="truncate text-xs" title={item.content}>
        {paused ? "队列已暂停" : "排队中"} · {item.content || `${item.attachmentIds.length} 个附件`}
      </div>)}
      {children && !registry?.items.length && !sorted.length && !running && !checklist && !queue.length && <div className="py-2 text-[var(--app-muted-foreground)]">暂无后台任务</div>}
      {!!schedules.length && <strong>定时任务</strong>}
      {schedules.map(task => <div className="grid gap-0.5" key={task.id}>
        <span className="truncate">{task.name}</span>
        <span className="text-xs text-[var(--app-muted-foreground)]">{task.executions[0] && `最近${statusLabel[task.executions[0].status]} · `}
          {!task.enabled ? "已停用" : task.nextRunAt ? `下次 ${new Date(task.nextRunAt).toLocaleString()}` : "无下次执行"}
        </span>
      </div>)}
    </div>
  </div>;
}

export function CompanionTaskProgress(props: Props) {
  const [open, setOpen] = useState(false);
  const count = props.activeChildren;
  const waiting = props.pending?.filter(item => item.deliveryMode === "queue").length ?? 0;
  return <Popover open={props.active && open} onOpenChange={setOpen}>
    <PopoverTrigger render={<button type="button" aria-label="查看后台任务进度" title={props.label}
      className="pointer-events-auto inline-flex h-6 max-w-[min(300px,60vw)] items-center gap-1 rounded-full border border-[var(--app-border)] bg-[var(--app-panel)] px-2 text-xs text-[var(--app-muted-foreground)] shadow-xs hover:text-[var(--app-accent)]">
      <span className="truncate">{props.label}</span>
      {count > 0 && <span className="shrink-0 text-[var(--app-accent)]">{count} 执行中</span>}
      {waiting > 0 && <span className="shrink-0">{props.paused ? "已暂停" : "排队"} {waiting}</span>}
      <ChevronDown className="shrink-0" size={13} />
    </button>} />
    <PopoverContent className="w-[min(360px,var(--available-width))] p-3" side="bottom" align="center" sideOffset={6}>
      {props.active && open && <Tasks {...props} onOpenChild={props.onOpenChild && (child => { setOpen(false); props.onOpenChild?.(child); })} />}
    </PopoverContent>
  </Popover>;
}
