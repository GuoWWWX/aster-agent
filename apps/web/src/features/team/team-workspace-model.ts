import type {
  ConversationSummary,
  ConversationTimelineItem,
  ProjectSummary,
  TeamWorkItemExecutionView,
  TeamWorkItemView,
} from "@agent/protocol";
import type { ProjectSession } from "../projects/project-session-model.js";
import type { TeamConversationActivity } from "./team-operations-panel.js";
import type { TeamWorkItemPrototype } from "./team-runtime-prototype.js";
import { formatTeamWorkItemTime } from "./team-work-item-time.js";

export type TeamWorkspaceView = "board" | "planning" | "runtime" | "context";

export function toProjectSession(conversation: ConversationSummary): ProjectSession {
  return {
    activeSubagentCount: conversation.activeSubagentCount,
    activeRunId: conversation.activeRunId,
    agentId: conversation.agentId,
    avatarIcon: conversation.avatarIcon ?? null,
    hasUnreadResult: conversation.hasUnreadResult,
    id: conversation.id,
    isArchived: conversation.isArchived,
    isPinned: conversation.isPinned,
    lastRunStatus: conversation.lastRunStatus,
    modelSelection: conversation.modelSelection,
    parentConversationId: conversation.parentConversationId,
    pinOrder: conversation.pinOrder ?? null,
    projectId: conversation.projectId,
    teamId: conversation.teamId,
    teamWorkItemId: conversation.teamWorkItemId,
    threadKind: conversation.threadKind,
    title: conversation.title,
    updatedAt: conversation.updatedAt,
    workspaceRootPath: conversation.workspaceRootPath,
    ...(conversation.subagentTaskStatus === undefined
      ? {}
      : { subagentTaskStatus: conversation.subagentTaskStatus }),
  };
}

export function executionMemberName(
  member: TeamWorkItemExecutionView["agents"][number],
): string {
  return member.agent?.name ?? member.conversation.title;
}

export function buildTeamConversationActivities(
  execution: TeamWorkItemExecutionView,
  timelines: ReadonlyMap<string, readonly ConversationTimelineItem[]>,
): TeamConversationActivity[] {
  const membersByConversationId = new Map(execution.agents.map((member) => [
    member.conversation.id,
    member,
  ]));
  return execution.agents.flatMap((member) => (
    (timelines.get(member.conversation.id) ?? []).flatMap((timelineItem) => {
      if (
        timelineItem.kind === "tool"
        || timelineItem.kind === "model_retry"
        || (timelineItem.kind === "agent_message" && timelineItem.messageType === "task_result")
      ) return [];
      const content = timelineItem.content.trim();
      if (content.length === 0) return [];
      const actorMember = timelineItem.kind === "agent_message"
        ? membersByConversationId.get(timelineItem.senderConversationId)
        : timelineItem.role === "assistant" ? member : undefined;
      const actor = timelineItem.kind === "agent_message"
        ? actorMember === undefined
          ? timelineItem.senderTitle
          : executionMemberName(actorMember)
        : timelineItem.role === "user" ? "用户" : executionMemberName(member);
      return [{
        actor,
        actorConversationId: actorMember?.conversation.id ?? null,
        content,
        conversation: member.conversation,
        createdAt: timelineItem.createdAt,
        id: `${member.conversation.id}:${timelineItem.id}`,
        time: formatTeamWorkItemTime(timelineItem.createdAt),
        timelineItemId: timelineItem.id,
      }];
    })
  )).sort((left, right) => (
    Date.parse(right.createdAt) - Date.parse(left.createdAt)
    || right.id.localeCompare(left.id)
  ));
}

export function prototypeStatus(
  status: TeamWorkItemView["status"],
): TeamWorkItemPrototype["status"] {
  if (status === "inbox" || status === "queued") return "queued";
  if (status === "triaging" || status === "planned") return "planning";
  if (status === "running") return "executing";
  if (status === "reviewing") return "reviewing";
  if (status === "waiting_user") return "awaiting_acceptance";
  if (status === "completed") return "completed";
  return "blocked";
}

export function nextAction(item: TeamWorkItemView): string {
  if (item.status === "waiting_user") return "等待用户逐项验收，或提交返工要求。";
  if (item.status === "completed") return "工作项已完成。";
  if (item.status === "failed" || item.status === "blocked") {
    return item.blockedReason ?? "任务需要人工处理后才能继续。";
  }
  if (item.status === "queued") return "等待团队调度容量。";
  return "团队正在执行、验证并整理交付结果。";
}

export function toPrototypeWorkItem(
  item: TeamWorkItemView,
  projects: readonly ProjectSummary[],
): TeamWorkItemPrototype {
  const status = prototypeStatus(item.status);
  return {
    acceptance: item.acceptanceCriteria.length === 0
      ? ["执行结果覆盖用户需求", "相关验证通过", "风险和未决事项已说明"]
      : item.acceptanceCriteria,
    acceptedCriteria: item.acceptedCriteria,
    acceptanceRound: item.revision,
    createdAt: item.createdAt,
    delivery: item.resultSummary === null ? null : {
      changedFiles: 0,
      commits: 0,
      summary: item.resultSummary,
      tests: item.tasks.filter((task) => task.status === "completed").map((task) => task.title),
    },
    events: item.events.map((event) => ({
      actor: event.type === "accepted"
        || event.type === "commented"
        || event.type === "rework_requested"
        || event.type === "updated"
        ? "用户"
        : "Team Lead",
      detail: event.detail,
      id: event.id,
      time: formatTeamWorkItemTime(event.createdAt),
      type: event.type === "accepted" || event.type === "rework_requested"
        ? "review"
        : event.type === "failed" || event.type === "blocked"
          ? "status"
          : event.type === "review_ready"
            ? "completion"
            : "assignment",
    })),
    finalizationAction: status === "completed" ? "complete" : null,
    id: item.id,
    nextAction: nextAction(item),
    plan: item.tasks.length === 0
      ? "Agent 正在检查项目并决定是否需要拆分任务或委派成员。"
      : item.tasks.map((task) => task.title).join(" → "),
    priority: item.priority,
    project: item.projectId === null
      ? "独立工作区"
      : projects.find((project) => project.id === item.projectId)?.name ?? "未知项目",
    projectId: item.projectId,
    reworkRequest: item.events.filter((event) => event.type === "rework_requested").at(-1)?.detail ?? null,
    source: item.sourceConversationId === null ? "direct" : "conversation",
    status,
    tasks: item.tasks.map((task) => ({
      agent: "团队 Agent",
      id: task.id,
      result: task.reason ?? (task.status === "completed" ? "已完成" : "等待运行时更新"),
      role: task.title.includes("评审") ? "reviewer" : task.title.includes("测试") ? "tester" : "developer",
      status: task.status === "pending"
        ? "queued"
        : task.status === "running"
          ? "running"
          : task.status === "completed"
            ? "completed"
            : "blocked",
      title: task.title,
    })),
    title: item.title,
    updatedAt: item.updatedAt,
  };
}

export function isPublishableWorkItemStatus(status: TeamWorkItemView["status"]): boolean {
  return status === "queued"
    || status === "blocked"
    || status === "failed"
    || status === "cancelled";
}

export function teamWorkItemStatusLabel(status: TeamWorkItemView["status"]): string {
  if (status === "queued") return "等待调度";
  if (status === "triaging" || status === "planned") return "方案整理中";
  if (status === "running") return "执行中";
  if (status === "reviewing") return "测试与评审中";
  if (status === "waiting_user") return "等待验收";
  if (status === "completed") return "已完成";
  return "需要处理";
}

export function workItemPriorityLabel(
  priority: TeamWorkItemView["priority"],
): "P1" | "P2" | "P3" {
  if (priority === "high") return "P1";
  if (priority === "normal") return "P2";
  return "P3";
}

export function teamTaskStatusLabel(
  status: TeamWorkItemView["tasks"][number]["status"],
): string {
  if (status === "pending") return "待处理";
  if (status === "running") return "处理中";
  if (status === "completed") return "已完成";
  if (status === "blocked") return "已阻塞";
  return "失败";
}

export function workItemTitleFromRequirement(requirement: string): string {
  return requirement.split(/\r?\n/u)[0]?.slice(0, 120) || "新团队需求";
}

export function isLifecyclePanelStatus(
  status: TeamWorkItemPrototype["status"],
): boolean {
  return status === "queued"
    || status === "awaiting_acceptance"
    || status === "finalizing"
    || status === "completed";
}
