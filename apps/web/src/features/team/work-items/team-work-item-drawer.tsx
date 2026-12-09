import type {
  ConversationSummary,
  TeamCollaborationProjection,
  TeamWorkItemExecutionAgent,
  TeamWorkItemExecutionView,
  TeamWorkItemView,
} from "@agent/protocol";
import { Badge, Button, IconButton } from "@agent/ui";
import {
  Check,
  CheckCircle2,
  ChevronDown,
  ChevronUp,
  FolderKanban,
  GitBranch,
  MessageSquareText,
  Pencil,
  SendHorizontal,
  ShieldCheck,
  Trash2,
  UserRound,
  X,
} from "lucide-react";
import { useState, type ReactElement } from "react";
import { toProjectSession, type ProjectSession } from "../../projects/sessions/project-session-model.js";
import { AgentAvatar } from "../avatar/agent-avatar.js";
import { CollaborationGraph } from "../collaboration/collaboration-graph.js";
import type { TeamConversationActivity } from "./team-operations-panel.js";
import type { TeamWorkItemPrototype } from "./team-runtime-prototype.js";
import { deliveryResultItems } from "./team-work-item-lifecycle-panel.js";
import { formatTeamWorkItemTime } from "./team-work-item-time.js";
import { TeamWorkItemPublishButton } from "./team-workspace-dialogs.js";
import {
  teamTaskStatusLabel,
  teamWorkItemStatusLabel,
  workItemPriorityLabel,
} from "./team-workspace-model.js";

function isMemberActive(member: TeamWorkItemExecutionAgent): boolean {
  return member.conversation.activeRunId !== null || member.delegation?.status === "running";
}

function memberDisplayName(member: TeamWorkItemExecutionAgent): string {
  return member.agent?.name ?? member.conversation.title;
}

function statusTone(status: TeamWorkItemView["status"]): "danger" | "info" | "success" | "warning" {
  if (status === "completed") return "success";
  if (status === "running" || status === "reviewing") return "warning";
  if (status === "blocked" || status === "failed" || status === "cancelled") return "danger";
  return "info";
}

export function TeamWorkItemDrawer({
  activities,
  execution,
  isPublishing,
  item,
  onAccept,
  onClose,
  onDelete,
  onEdit,
  onNavigateToConversation,
  onOpenConversation,
  onPublish,
  onRequestRework,
  projectName,
  projection,
  prototype,
}: {
  activities: readonly TeamConversationActivity[];
  execution: TeamWorkItemExecutionView | null;
  isPublishing: boolean;
  item: TeamWorkItemView;
  onAccept: (acceptedCriteria: readonly string[]) => Promise<void>;
  onClose: () => void;
  onDelete: () => void;
  onEdit: () => void;
  onNavigateToConversation?: (conversationId: string) => void;
  onOpenConversation: (
    conversation: ProjectSession,
    sourceConversationId?: string,
    timelineItemId?: string,
  ) => void;
  onPublish: () => void;
  onRequestRework: (feedback: string) => Promise<boolean>;
  projectName: string;
  projection: TeamCollaborationProjection | null;
  prototype: TeamWorkItemPrototype;
}): ReactElement {
  const [expandRequirement, setExpandRequirement] = useState(false);
  const [showGraph, setShowGraph] = useState(false);
  const [showRework, setShowRework] = useState(false);
  const [reworkFeedback, setReworkFeedback] = useState("");
  const [submittingDecision, setSubmittingDecision] = useState(false);

  const members = execution?.workItemId === item.id ? execution.agents : [];
  const lead = members.find((member) => member.depth === 0) ?? null;
  const deliveryItems = prototype.delivery === null ? [] : deliveryResultItems(prototype.delivery);
  const isAwaitingAcceptance = item.status === "waiting_user";
  const isLongRequirement = item.requirement.length > 180 || item.requirement.includes("\n");

  const openMemberChat = (
    conversation: ConversationSummary,
    timelineItemId?: string,
  ): void => {
    onOpenConversation(
      toProjectSession(conversation),
      item.sourceConversationId ?? undefined,
      timelineItemId,
    );
  };

  const handleAccept = async (): Promise<void> => {
    if (submittingDecision) return;
    setSubmittingDecision(true);
    try {
      await onAccept(prototype.acceptance);
    } finally {
      setSubmittingDecision(false);
    }
  };

  const handleRework = async (): Promise<void> => {
    const feedback = reworkFeedback.trim();
    if (feedback.length === 0 || submittingDecision) return;
    setSubmittingDecision(true);
    try {
      const ok = await onRequestRework(feedback);
      if (ok) {
        setReworkFeedback("");
        setShowRework(false);
      }
    } finally {
      setSubmittingDecision(false);
    }
  };

  return (
    <aside
      aria-label="任务详情"
      className="flex min-h-0 w-[min(460px,46vw)] shrink-0 flex-col overflow-hidden rounded-[var(--app-radius-large)] border border-[var(--app-border)] bg-[var(--app-panel)] shadow-[var(--app-shadow-card)] @max-[900px]:w-full"
      data-team-detail-drawer="true"
    >
      <header className="flex shrink-0 flex-col gap-2 border-b border-[var(--app-border)] px-3.5 py-3">
        <div className="flex min-w-0 items-start justify-between gap-2">
          <h2 className="m-0 min-w-0 flex-1 break-words text-[length:var(--app-font-size-subtitle)] font-semibold leading-snug text-[var(--app-foreground)]">
            {item.title}
          </h2>
          <div className="flex shrink-0 items-center gap-0.5">
            {item.status === "queued" ? (
              <IconButton label="修改任务" size="toolbar" onClick={onEdit}>
                <Pencil aria-hidden="true" size={14} />
              </IconButton>
            ) : null}
            <IconButton label="删除任务" size="toolbar" variant="destructive" onClick={onDelete}>
              <Trash2 aria-hidden="true" size={14} />
            </IconButton>
            <IconButton label="关闭任务详情" size="toolbar" onClick={onClose}>
              <X aria-hidden="true" size={15} />
            </IconButton>
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-1.5 text-[length:var(--app-font-size-caption)]">
          <Badge tone={statusTone(item.status)}>{teamWorkItemStatusLabel(item.status)}</Badge>
          <span className="rounded-[var(--app-radius-small)] border border-[var(--app-border)] bg-[var(--app-panel-subtle)] px-1.5 py-0.5 font-medium text-[var(--app-foreground)]">
            {workItemPriorityLabel(item.priority)}
          </span>
          <span className="inline-flex max-w-[160px] items-center gap-1 truncate rounded-[var(--app-radius-small)] bg-[var(--app-status-info-bg)] px-1.5 py-0.5 text-[var(--app-status-info-fg)]">
            <FolderKanban aria-hidden="true" className="shrink-0" size={11} />
            <span className="truncate">{projectName}</span>
          </span>
          <time className="ml-auto text-[var(--app-muted-foreground)]">
            {formatTeamWorkItemTime(item.createdAt)}
          </time>
        </div>

        <div className="flex flex-wrap items-center gap-1.5 pt-0.5">
          <TeamWorkItemPublishButton
            isPublishing={isPublishing}
            status={item.status}
            onPublish={onPublish}
          />
          <Button
            disabled={lead === null}
            size="sm"
            type="button"
            variant="outline"
            onClick={() => (lead === null ? undefined : openMemberChat(lead.conversation))}
          >
            <MessageSquareText aria-hidden="true" className="mr-1 size-3.5 shrink-0" />
            {lead === null ? "等待主对话" : "打开主对话"}
          </Button>
          <Button
            aria-expanded={showGraph}
            size="sm"
            type="button"
            variant={showGraph ? "secondary" : "ghost"}
            onClick={() => setShowGraph((current) => !current)}
          >
            <GitBranch aria-hidden="true" className="mr-1 size-3.5 shrink-0" />
            {showGraph ? "收起协作图" : "协作图"}
          </Button>
        </div>
      </header>

      <div className="grid min-h-0 flex-1 content-start gap-3 overflow-y-auto p-3.5">
        {item.blockedReason !== null ? (
          <section
            role="alert"
            className="grid gap-1 rounded-[var(--app-radius)] border border-[var(--app-destructive)]/35 bg-[var(--app-status-danger-bg)] px-3 py-2 text-[length:var(--app-font-size-control)] text-[var(--app-status-danger-fg)]"
          >
            <strong>需要处理</strong>
            <p className="m-0 whitespace-pre-wrap break-words leading-relaxed">{item.blockedReason}</p>
          </section>
        ) : null}

        {isAwaitingAcceptance || deliveryItems.length > 0 ? (
          <section className="grid gap-2.5 rounded-[var(--app-radius)] border border-[var(--app-border)] bg-[var(--app-panel-subtle)] p-3">
            <div className="flex items-center justify-between gap-2">
              <strong className="inline-flex items-center gap-1.5 text-[length:var(--app-font-size-body)] text-[var(--app-foreground)]">
                <CheckCircle2 aria-hidden="true" className="text-[var(--app-status-success-fg)]" size={15} />
                {isAwaitingAcceptance ? "交付待验收" : "交付摘要"}
              </strong>
              <span className="text-[length:var(--app-font-size-caption)] text-[var(--app-muted-foreground)]">
                第 {prototype.acceptanceRound} 轮
              </span>
            </div>
            {deliveryItems.length > 0 ? (
              <ol className="m-0 grid list-none gap-1.5 p-0">
                {deliveryItems.slice(0, 6).map((entry, index) => (
                  <li
                    key={`${index}-${entry}`}
                    className="grid grid-cols-[auto_minmax(0,1fr)] items-start gap-1.5 text-[length:var(--app-font-size-control)] leading-relaxed text-[var(--app-foreground)]"
                  >
                    <Check aria-hidden="true" className="mt-1 shrink-0 text-[var(--app-status-success-fg)]" size={13} />
                    <span className="min-w-0 break-words">{entry}</span>
                  </li>
                ))}
              </ol>
            ) : (
              <p className="m-0 text-[length:var(--app-font-size-auxiliary)] text-[var(--app-muted-foreground)]">
                团队尚未写入交付摘要，可直接打开主对话查看结果。
              </p>
            )}

            {isAwaitingAcceptance ? (
              <div className="grid gap-2 border-t border-[var(--app-border)] pt-2.5">
                <div className="flex flex-wrap items-center gap-2">
                  <Button
                    disabled={prototype.delivery === null || submittingDecision}
                    size="sm"
                    type="button"
                    onClick={() => void handleAccept()}
                  >
                    <ShieldCheck aria-hidden="true" className="mr-1 size-3.5 shrink-0" />
                    验收通过
                  </Button>
                  <Button
                    size="sm"
                    type="button"
                    variant="outline"
                    onClick={() => setShowRework((current) => !current)}
                  >
                    {showRework ? "收起返工" : "打回返工"}
                  </Button>
                </div>
                {showRework ? (
                  <div className="grid gap-2">
                    <textarea
                      aria-label="返工意见"
                      className="min-h-[68px] w-full resize-y rounded-[var(--app-radius)] border border-[var(--app-border)] bg-[var(--app-panel)] px-2.5 py-2 text-[length:var(--app-font-size-control)] text-[var(--app-foreground)] outline-none focus:border-[var(--app-focus-ring)]"
                      maxLength={500}
                      placeholder="写明需要修改或补充的点…"
                      value={reworkFeedback}
                      onChange={(event) => setReworkFeedback(event.currentTarget.value)}
                    />
                    <div className="flex items-center justify-between gap-2">
                      <span className="text-[length:var(--app-font-size-caption)] text-[var(--app-muted-foreground)]">
                        {reworkFeedback.length} / 500
                      </span>
                      <Button
                        disabled={reworkFeedback.trim().length === 0 || submittingDecision}
                        size="sm"
                        type="button"
                        onClick={() => void handleRework()}
                      >
                        <SendHorizontal aria-hidden="true" className="mr-1 size-3.5 shrink-0" />
                        提交返工
                      </Button>
                    </div>
                  </div>
                ) : null}
              </div>
            ) : null}
          </section>
        ) : null}

        <section aria-label="任务需求" className="grid gap-1.5">
          <div className="flex items-center justify-between gap-2">
            <h3 className="m-0 text-[length:var(--app-font-size-auxiliary)] font-semibold text-[var(--app-muted-foreground)]">
              需求说明
            </h3>
            {isLongRequirement ? (
              <button
                className="inline-flex items-center gap-0.5 text-[length:var(--app-font-size-caption)] text-[var(--app-accent)] hover:underline"
                type="button"
                onClick={() => setExpandRequirement((current) => !current)}
              >
                {expandRequirement ? (
                  <>收起<ChevronUp aria-hidden="true" size={12} /></>
                ) : (
                  <>展开全文<ChevronDown aria-hidden="true" size={12} /></>
                )}
              </button>
            ) : null}
          </div>
          <p
            className={`m-0 whitespace-pre-wrap break-words rounded-[var(--app-radius)] border border-[var(--app-border)] bg-[var(--app-panel-subtle)] px-3 py-2 text-[length:var(--app-font-size-control)] leading-relaxed text-[var(--app-foreground)] ${expandRequirement ? "" : "line-clamp-4"}`}
          >
            {item.requirement}
          </p>
        </section>

        {showGraph ? (
          <section aria-label="协作图" className="grid min-h-[260px] gap-1.5" data-team-drawer-graph="true">
            {projection === null ? (
              <div className="grid place-items-center rounded-[var(--app-radius)] border border-[var(--app-border)] bg-[var(--app-panel-subtle)] p-6 text-[length:var(--app-font-size-auxiliary)] text-[var(--app-muted-foreground)]">
                任务开始执行后将自动生成 Agent 协作拓扑图。
              </div>
            ) : (
              <CollaborationGraph
                projection={projection}
                title="协作图"
                variant="embedded"
                onOpenConversation={(conversationId) => {
                  const target = members.find((member) => member.conversation.id === conversationId)?.conversation;
                  if (target !== undefined) openMemberChat(target);
                }}
                {...(onNavigateToConversation === undefined ? {} : { onNavigateToConversation })}
              />
            )}
          </section>
        ) : null}

        {item.tasks.length > 0 ? (
          <section className="grid gap-1.5">
            <h3 className="m-0 text-[length:var(--app-font-size-auxiliary)] font-semibold text-[var(--app-muted-foreground)]">
              子任务进度（{item.tasks.filter((task) => task.status === "completed").length}/{item.tasks.length}）
            </h3>
            <ol className="m-0 grid list-none gap-1 p-0">
              {item.tasks.map((task, index) => (
                <li
                  key={task.id}
                  className="grid grid-cols-[auto_minmax(0,1fr)_auto] items-center gap-2 rounded-[var(--app-radius-small)] border border-[var(--app-border)] px-2.5 py-1.5 text-[length:var(--app-font-size-control)]"
                >
                  <span className="inline-flex size-5 items-center justify-center rounded-full bg-[var(--app-panel-subtle)] text-[length:var(--app-font-size-caption)] text-[var(--app-muted-foreground)]">
                    {index + 1}
                  </span>
                  <span className="truncate text-[var(--app-foreground)]">{task.title}</span>
                  <span className="shrink-0 text-[length:var(--app-font-size-caption)] text-[var(--app-muted-foreground)]">
                    {teamTaskStatusLabel(task.status)}
                  </span>
                </li>
              ))}
            </ol>
          </section>
        ) : null}

        <section className="grid gap-1.5">
          <h3 className="m-0 text-[length:var(--app-font-size-auxiliary)] font-semibold text-[var(--app-muted-foreground)]">
            参与成员（{members.length}）
          </h3>
          {members.length === 0 ? (
            <p className="m-0 text-[length:var(--app-font-size-auxiliary)] text-[var(--app-muted-foreground)]">
              尚未创建成员执行会话。
            </p>
          ) : (
            <div className="flex flex-wrap gap-1.5">
              {members.map((member) => {
                const active = isMemberActive(member);
                return (
                  <button
                    key={member.conversation.id}
                    aria-label={`打开 ${memberDisplayName(member)} 的对话`}
                    className="inline-flex items-center gap-1.5 rounded-[var(--app-radius)] border border-[var(--app-border)] bg-[var(--app-panel-subtle)] px-2 py-1 text-[length:var(--app-font-size-control)] text-[var(--app-foreground)] hover:bg-[var(--app-hover)]"
                    type="button"
                    onClick={() => openMemberChat(member.conversation)}
                  >
                    <AgentAvatar
                      avatar={{ icon: member.conversation.avatarIcon ?? "bot", kind: "icon" }}
                      size="compact"
                    />
                    <span className="max-w-[140px] truncate font-medium">{memberDisplayName(member)}</span>
                    <span
                      aria-hidden="true"
                      className={`size-1.5 rounded-full ${active ? "bg-[var(--app-accent)]" : "bg-[var(--app-border)]"}`}
                    />
                  </button>
                );
              })}
            </div>
          )}
        </section>

        {activities.length > 0 ? (
          <section className="grid gap-1.5">
            <h3 className="m-0 text-[length:var(--app-font-size-auxiliary)] font-semibold text-[var(--app-muted-foreground)]">
              最近动态（{activities.length}）
            </h3>
            <div className="divide-y divide-[var(--app-border)] overflow-hidden rounded-[var(--app-radius)] border border-[var(--app-border)]">
              {activities.slice(0, 8).map((activity) => {
                const actorMember = activity.actorConversationId === null
                  ? null
                  : members.find((member) => member.conversation.id === activity.actorConversationId) ?? null;
                return (
                  <button
                    key={activity.id}
                    className="grid w-full grid-cols-[auto_minmax(0,1fr)_auto] items-start gap-2 bg-transparent px-2.5 py-2 text-left hover:bg-[var(--app-hover)]"
                    type="button"
                    onClick={() => openMemberChat(activity.conversation, activity.timelineItemId)}
                  >
                    {actorMember !== null ? (
                      <AgentAvatar
                        avatar={{ icon: actorMember.conversation.avatarIcon ?? "bot", kind: "icon" }}
                        size="compact"
                      />
                    ) : (
                      <span className="inline-flex size-5 items-center justify-center rounded-[var(--app-radius-small)] bg-[var(--app-panel-subtle)] text-[var(--app-muted-foreground)]">
                        {activity.actor === "用户" ? <UserRound size={12} /> : <MessageSquareText size={12} />}
                      </span>
                    )}
                    <p className="m-0 line-clamp-2 min-w-0 text-[length:var(--app-font-size-auxiliary)] leading-snug text-[var(--app-muted-foreground)]">
                      <strong className="mr-1 text-[var(--app-foreground)]">{activity.actor}</strong>
                      {activity.content}
                    </p>
                    <time className="shrink-0 text-[length:var(--app-font-size-caption)] text-[var(--app-muted-foreground)]">
                      {activity.time}
                    </time>
                  </button>
                );
              })}
            </div>
          </section>
        ) : null}
      </div>
    </aside>
  );
}
