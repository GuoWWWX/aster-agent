import { MessageSquareText, UsersRound } from "lucide-react";
import { useState, type ReactElement } from "react";
import type {
  TeamCollaborationProjection,
  TeamWorkItemExecutionView,
  TeamWorkItemView,
} from "@agent/protocol";
import { toProjectSession, type ProjectSession } from "../../projects/sessions/project-session-model.js";
import { AgentAvatar } from "../avatar/agent-avatar.js";
import { CollaborationGraph } from "../collaboration/collaboration-graph.js";
import { formatTeamWorkItemTime } from "./team-work-item-time.js";
import {
  TeamRequirementDialog,
  TeamWorkItemPublishButton,
} from "./team-workspace-dialogs.js";
import {
  teamTaskStatusLabel,
  teamWorkItemStatusLabel,
  workItemPriorityLabel,
} from "./team-workspace-model.js";

export function TeamWorkItemStatusPanel({
  execution,
  isPublishing,
  item,
  onNavigateToConversation,
  projectName,
  projection,
  onOpenConversation,
  onPublish,
}: {
  execution: TeamWorkItemExecutionView | null;
  isPublishing: boolean;
  item: TeamWorkItemView;
  onNavigateToConversation?: (conversationId: string) => void;
  projectName: string;
  projection: TeamCollaborationProjection | null;
  onOpenConversation: (conversation: ProjectSession, sourceConversationId?: string) => void;
  onPublish: () => void;
}): ReactElement {
  const lead = execution?.workItemId === item.id
    ? execution.agents.find((member) => member.depth === 0) ?? null
    : null;
  const [isRequirementOpen, setIsRequirementOpen] = useState(false);
  const status = teamWorkItemStatusLabel(item.status);
  const priority = workItemPriorityLabel(item.priority);
  const publishAction = (
    <TeamWorkItemPublishButton
      isPublishing={isPublishing}
      status={item.status}
      onPublish={onPublish}
    />
  );

  return (
    <>
      <section
        aria-labelledby="team-work-item-requirement-heading"
        className="team-command-panel grid min-h-0 grid-rows-[40px_minmax(0,1fr)]"
        data-team-runtime-card="requirement"
      >
        <header className="team-command-panel__heading">
          <h2 id="team-work-item-requirement-heading">用户需求</h2>
          <div className="flex min-w-0 items-center gap-[5px]">
            <span
              className="max-w-[120px] truncate rounded-[var(--app-radius-small)] border border-[var(--app-border)] bg-[var(--app-panel-subtle)] px-[5px] py-[2px] text-[var(--app-muted-foreground)]"
              title={`所属项目：${projectName}`}
            >
              {projectName}
            </span>
            <span className="rounded-[var(--app-radius-small)] bg-[var(--app-selection)] px-[5px] py-[2px] font-semibold text-[var(--app-selection-foreground)]">
              {status}
            </span>
            <span className="rounded-[var(--app-radius-small)] border border-[var(--app-border)] bg-[var(--app-panel)] px-[5px] py-[2px] font-semibold text-[var(--app-foreground)]">
              {priority}
            </span>
            <time className="truncate text-[length:var(--app-font-size-caption)] text-[var(--app-muted-foreground)]">
              创建于 {formatTeamWorkItemTime(item.createdAt)}
            </time>
          </div>
        </header>
        <div
          aria-label="用户需求"
          className="grid min-h-0 grid-rows-[32px_minmax(0,1fr)] gap-[5px] px-[10px] py-[8px]"
        >
          <div className="flex min-w-0 items-center justify-between border-b border-[var(--app-border)] pb-[5px]">
            <span className="flex min-w-0 items-center gap-[5px] text-[length:var(--app-font-size-control)] text-[var(--app-muted-foreground)]">
              <span data-team-lead-avatar="true">
                <AgentAvatar
                  avatar={{ icon: lead?.conversation.avatarIcon ?? "sparkles", kind: "icon" }}
                  size="compact"
                />
              </span>
              <span className="truncate">Team Lead 主对话：{lead?.agent?.name ?? "等待创建"}</span>
            </span>
            <div className="flex shrink-0 items-center gap-[5px]">
              <button
                className="inline-flex h-[28px] items-center rounded-[var(--app-radius)] px-[8px] text-[length:var(--app-font-size-control)] font-semibold text-[var(--app-accent)] hover:bg-[var(--app-hover)] focus-visible:outline-2 focus-visible:outline-[var(--app-focus-ring)] focus-visible:outline-offset-1"
                type="button"
                onClick={() => setIsRequirementOpen(true)}
              >
                查看完整需求
              </button>
              <button
                aria-label={lead === null ? "等待 Team Lead 创建执行对话" : "打开 Team Lead 对话"}
                className="inline-flex h-[28px] items-center gap-[4px] rounded-[var(--app-radius)] border border-[var(--app-accent)] bg-[var(--app-panel)] px-[8px] text-[length:var(--app-font-size-control)] font-semibold text-[var(--app-accent)] hover:bg-[var(--app-hover)] disabled:cursor-not-allowed disabled:opacity-50 focus-visible:outline-2 focus-visible:outline-[var(--app-focus-ring)] focus-visible:outline-offset-1"
                disabled={lead === null}
                type="button"
                onClick={() =>
                  lead === null
                    ? undefined
                    : onOpenConversation(
                        toProjectSession(lead.conversation),
                        item.sourceConversationId ?? undefined,
                      )
                }
              >
                <MessageSquareText aria-hidden="true" size={14} />打开对话
              </button>
            </div>
          </div>
          <p
            className="m-0 line-clamp-2 self-start text-[length:var(--app-font-size-body)] leading-[1.5] font-medium text-[var(--app-foreground)]"
            title={item.requirement}
          >
            {item.requirement}
          </p>
        </div>
      </section>
      <div aria-label="协作与执行" className="grid min-h-0" data-team-runtime-card="collaboration">
        {projection === null ? (
          <div className="team-command-panel grid min-h-0 grid-rows-[38px_minmax(0,1fr)] overflow-hidden">
            <header className="flex min-w-0 items-center justify-between border-b border-[var(--app-border)] px-[10px]">
              <strong className="text-[length:var(--app-font-size-body)] text-[var(--app-foreground)]">
                协作计划与通信
              </strong>
              <div className="flex items-center text-[length:var(--app-font-size-auxiliary)] text-[var(--app-muted-foreground)]">
                <span>尚未发布计划 · 0 条消息</span>
                {publishAction}
              </div>
            </header>
            <div className="team-runtime-empty">
              Team Lead 领取任务后，这里会显示计划路线和真实通信。
            </div>
          </div>
        ) : (
          <CollaborationGraph
            headerAction={publishAction}
            projection={projection}
            title="协作计划与通信"
            variant="embedded"
            onOpenConversation={(conversationId) => {
              const conversation = execution?.agents.find(
                (participant) => participant.conversation.id === conversationId,
              )?.conversation;
              if (conversation !== undefined) {
                onOpenConversation(
                  toProjectSession(conversation),
                  item.sourceConversationId ?? undefined,
                );
              }
            }}
            {...(onNavigateToConversation === undefined ? {} : { onNavigateToConversation })}
          />
        )}
      </div>
      <TeamRequirementDialog
        open={isRequirementOpen}
        requirement={item.requirement}
        onClose={() => setIsRequirementOpen(false)}
      />
    </>
  );
}

export function ExecutionProgressPanel({
  execution,
  item,
}: {
  execution: TeamWorkItemExecutionView | null;
  item: TeamWorkItemView;
}): ReactElement {
  const activeMemberCount = execution?.workItemId === item.id
    ? execution.agents.filter((member) => member.conversation.activeRunId !== null).length
    : 0;
  const summary = item.blockedReason ?? item.resultSummary;

  return (
    <main
      className="team-command-panel grid min-h-0 grid-rows-[40px_minmax(0,1fr)]"
      aria-labelledby="team-execution-progress-heading"
    >
      <header className="team-command-panel__heading">
        <h2 id="team-execution-progress-heading">执行进度</h2>
        <span>
          {execution === null
            ? "等待执行谱系"
            : `${activeMemberCount}/${execution.agents.length} 个成员运行中`}
        </span>
      </header>
      <div className="grid min-h-0 content-start gap-[10px] overflow-auto p-[10px]">
        {summary === null ? null : (
          <section className="grid gap-[3px] rounded-[var(--app-radius)] border border-[var(--app-border)] bg-[var(--app-panel-subtle)] px-[10px] py-[8px]">
            <strong
              className={
                item.blockedReason === null
                  ? "text-[var(--app-foreground)]"
                  : "text-[var(--app-destructive)]"
              }
            >
              {item.blockedReason === null ? "阶段结果" : "需要处理"}
            </strong>
            <p className="m-0 line-clamp-3 text-[length:var(--app-font-size-auxiliary)] leading-[1.5] text-[var(--app-muted-foreground)]">
              {summary}
            </p>
          </section>
        )}
        <ol className="m-0 grid list-none gap-[5px] p-0">
          {item.tasks.length === 0 ? (
            <li className="text-[length:var(--app-font-size-auxiliary)] text-[var(--app-muted-foreground)]">
              Team Lead 正在理解需求、拆分任务或分派成员。
            </li>
          ) : (
            item.tasks.map((task, index) => (
              <li
                key={task.id}
                className="grid grid-cols-[auto_minmax(0,1fr)_auto] items-center gap-[8px] rounded-[var(--app-radius-small)] border border-[var(--app-border)] px-[8px] py-[7px]"
              >
                <span className="grid h-[20px] w-[20px] place-items-center rounded-full bg-[var(--app-panel-subtle)] text-[length:var(--app-font-size-caption)] text-[var(--app-muted-foreground)]">
                  {index + 1}
                </span>
                <span className="truncate text-[length:var(--app-font-size-auxiliary)] text-[var(--app-foreground)]">
                  {task.title}
                </span>
                <span className="text-[length:var(--app-font-size-caption)] text-[var(--app-muted-foreground)]">
                  {teamTaskStatusLabel(task.status)}
                </span>
              </li>
            ))
          )}
        </ol>
      </div>
    </main>
  );
}

export function EmptyTeamWorkspace(): ReactElement {
  return (
    <section className="team-workspace team-workspace--empty" aria-label="团队控制台">
      <UsersRound aria-hidden="true" size={24} />
      <h1>还没有团队</h1>
      <p>请先在设置中创建 Agent 和团队。</p>
    </section>
  );
}
