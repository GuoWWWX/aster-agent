import { Fragment, type MouseEvent, type ReactElement, type ReactNode } from "react";
import {
  ArchiveRestore,
  FileDiff,
  FileSearch,
  Folder,
  Globe,
  ListTodo,
  MessageSquareText,
  Quote,
  Sparkles,
  Terminal,
  UsersRound,
} from "lucide-react";
import type { ChatReference, ProjectSummary } from "@agent/protocol";
import { FileTypeIcon } from "@/shared/ui/file-type-icon.js";
import type { ComposerQuoteItem } from "../../../components/selection/text-selection-actions.js";
import type { ComposerReferenceRange } from "./composer-reference-ranges.js";
import type { AgentProfile } from "../../../stores/agent-directory-store.js";
import type { ProjectSession } from "../../projects/sessions/project-session-model.js";
import { AgentAvatar, SubagentAvatar } from "../../team/avatar/agent-avatar.js";
import {
  MENTION_GROUPS,
  threadKindLabel,
  type ConversationMention,
  type MentionOption,
  type MentionQuery,
  type ProjectFileMention,
  type SlashOption,
  type TeamMention,
} from "./conversation-mentions.js";

export function renderConversationReferenceAvatar(
  conversationAgentAvatars: ReadonlyMap<string, AgentProfile["avatar"]>,
  reference: Extract<ChatReference, { kind: "message" }>,
): ReactNode {
  const id = reference.senderConversationId;
  if (id == null) return undefined;
  const avatar = conversationAgentAvatars.get(id);
  return avatar === undefined
    ? <SubagentAvatar icon={null} seed={id} size="compact" />
    : <AgentAvatar avatar={avatar} size="compact" />;
}

export function renderComposerReferenceIcon({
  activeProjectFileMentions,
  composerValue,
  conversationAgentAvatars,
  draftQuotes,
  groupChat,
  relatedSessions,
  selectedConversationMentions,
  selectedTeamMentions,
}: {
  activeProjectFileMentions: readonly ProjectFileMention[];
  composerValue: string;
  conversationAgentAvatars: ReadonlyMap<string, AgentProfile["avatar"]>;
  draftQuotes: readonly ComposerQuoteItem[];
  groupChat: { instanceId: string } | null;
  relatedSessions: readonly ProjectSession[];
  selectedConversationMentions: readonly ConversationMention[];
  selectedTeamMentions: readonly TeamMention[];
}) {
  return (range: ComposerReferenceRange): ReactNode => {
    if (range.kind === "quote") {
      const token = composerValue.slice(range.start, range.end);
      const matchedQuote = draftQuotes.find((quote) => quote.token === token);
      const sourceKind = range.sourceKind ?? matchedQuote?.sourceKind ?? "selection";
      switch (sourceKind) {
        case "chat":
          return <MessageSquareText size={12} aria-hidden="true" />;
        case "file": {
          const filePath = matchedQuote?.sourceDetail || matchedQuote?.sourceLabel;
          return filePath ? <FileTypeIcon path={filePath} size={12} /> : <FileSearch size={12} aria-hidden="true" />;
        }
        case "diff":
          return <FileDiff size={12} aria-hidden="true" />;
        case "browser":
          return <Globe size={12} aria-hidden="true" />;
        case "terminal":
          return <Terminal size={12} aria-hidden="true" />;
        case "selection":
          return <Quote size={12} aria-hidden="true" />;
      }
    }
    const label = composerValue.slice(range.start, range.end);
    if (label === "/compact") return <ArchiveRestore size={12} aria-hidden="true" />;
    if (label === "/plan") return <ListTodo size={12} aria-hidden="true" />;
    if (label === "/review") return <FileSearch size={12} aria-hidden="true" />;
    if (label === "/test") return <Terminal size={12} aria-hidden="true" />;
    if (label.startsWith("/")) return <Sparkles size={12} aria-hidden="true" />;
    if (groupChat !== null && label === "@全体成员") return <UsersRound size={12} aria-hidden="true" />;
    if (selectedTeamMentions.some((item) => `@${item.name}` === label)) return <UsersRound size={12} aria-hidden="true" />;
    const file = activeProjectFileMentions.find((item) => `@${item.path}` === label);
    if (file !== undefined) return <FileTypeIcon path={file.path} size={12} />;
    const reference = selectedConversationMentions.find((item) => `@${item.title}` === label);
    if (groupChat !== null && reference !== undefined) {
      const avatar = conversationAgentAvatars.get(reference.id);
      return (
        <span className="inline-flex shrink-0 scale-[0.65]">
          {avatar === undefined
            ? <SubagentAvatar icon={null} seed={reference.id} size="compact" />
            : <AgentAvatar avatar={avatar} size="compact" />}
        </span>
      );
    }
    const child = relatedSessions.find((item) => item.id === reference?.id && item.parentConversationId !== null);
    if (child !== undefined) {
      return (
        <span className="inline-flex shrink-0 scale-[0.65]">
          <SubagentAvatar icon={child.avatarIcon} seed={child.id} size="compact" />
        </span>
      );
    }
    return <MessageSquareText size={12} aria-hidden="true" />;
  };
}

export function ConversationComposerPopovers({
  conversationAgentAvatars,
  groupChat,
  mentionOptions,
  mentionQuery,
  mentionSelectionIndex,
  onMentionOptionClick,
  onSlashCommandClick,
  projects,
  relatedSessions,
  slashOptions,
  slashQuery,
}: {
  conversationAgentAvatars: ReadonlyMap<string, AgentProfile["avatar"]>;
  groupChat: { instanceId: string } | null;
  mentionOptions: readonly MentionOption[];
  mentionQuery: MentionQuery | null;
  mentionSelectionIndex: number;
  onMentionOptionClick: (event: MouseEvent<HTMLButtonElement>) => void;
  onSlashCommandClick: (event: MouseEvent<HTMLButtonElement>) => void;
  projects: readonly ProjectSummary[];
  relatedSessions: readonly ProjectSession[];
  slashOptions: readonly SlashOption[];
  slashQuery: MentionQuery | null;
}): ReactElement | null {
  if (mentionQuery !== null && mentionOptions.length > 0) {
    return (
      <div className="conversation-mention-menu" role="listbox" aria-label={groupChat === null ? "引用对话或文件" : "选择群成员"}>
        {mentionOptions.map((option, index) => {
          const member = option.kind === "conversation" ? option.member : undefined;
          const memberAvatar = member === undefined ? undefined : conversationAgentAvatars.get(member.conversationId);
          const child = option.kind === "conversation"
            ? relatedSessions.find((candidate) => candidate.id === option.value.id)
            : undefined;
          const projectName = option.kind === "conversation"
            ? projects.find(
              (candidate) => candidate.id === option.value.projectId,
            )?.name
            : null;
          return (
            <Fragment key={option.kind === "conversation" || option.kind === "team" || option.kind === "all"
              ? `${option.kind}:${option.value.id}` : `${option.kind}:${option.value.path}`}>
              {index > 0 && (groupChat !== null || mentionOptions[index - 1]?.kind === option.kind) ? null : (
                <div role="presentation" className="px-2 py-1 text-[length:var(--app-font-size-auxiliary)] text-[var(--app-muted-foreground)]">
                  {member === undefined ? MENTION_GROUPS[option.kind] : "群成员"}
                </div>
              )}
              <button
                aria-selected={index === mentionSelectionIndex}
                className={index === mentionSelectionIndex ? "is-selected" : undefined}
                data-option-index={index}
                data-group-member={member?.conversationId}
                key={option.kind === "conversation" || option.kind === "team" || option.kind === "all"
                  ? `${option.kind}:${option.value.id}`
                  : `${option.kind}:${option.value.path}`}
                role="option"
                type="button"
                onMouseDown={(event) => event.preventDefault()}
                onClick={onMentionOptionClick}
              >
                {member !== undefined ? (
                  <div data-member-avatar className="flex h-5 w-5 items-center justify-center">
                    {memberAvatar === undefined ? <SubagentAvatar icon={null} seed={member.conversationId} size="compact" />
                      : <AgentAvatar avatar={memberAvatar} size="compact" />}
                  </div>
                ) : option.kind === "team" || option.kind === "all" ? (
                  <UsersRound aria-hidden="true" size={15} />
                ) : option.kind === "conversation" ? (
                  child?.parentConversationId != null ? (
                    <SubagentAvatar icon={child.avatarIcon} seed={child.id} size="compact" />
                  ) : <MessageSquareText aria-hidden="true" size={15} />
                ) : option.kind === "directory" ? (
                  <Folder aria-hidden="true" size={15} />
                ) : (
                  <FileTypeIcon path={option.value.path} size={15} />
                )}
                <span>
                  <strong title={option.kind === "conversation" ? option.value.title : option.value.name}>{option.kind === "conversation"
                    ? option.value.title
                    : option.kind === "team" ? option.value.name : option.value.name}</strong>
                  <small>{member !== undefined ? member.role : option.kind === "conversation"
                    ? `${projectName ?? "临时对话"} · ${threadKindLabel(option.value.threadKind)}`
                    : option.kind === "all" ? "通知所有当前群成员并请求回复" : option.kind === "team"
                      ? option.value.scope === "global"
                        ? "全局团队"
                        : option.value.scope === "project"
                          ? "项目团队"
                          : "对话团队"
                    : `${option.kind === "directory" ? "目录" : "文件"} · ${option.value.path}`}</small>
                </span>
              </button>
            </Fragment>
          );
        })}
      </div>
    );
  }

  if (slashQuery !== null) {
    return (
      <div className="conversation-mention-menu" role="listbox" aria-label="斜杠命令">
        {slashOptions.length === 0 ? (
          <p>没有匹配的命令</p>
        ) : slashOptions.map((option, index) => (
          <Fragment key={`${option.kind}:${option.kind === "skill" ? option.value.id : option.value.name}`}>
            {slashOptions[index - 1]?.kind === option.kind ? null : (
              <div role="presentation" className="px-2 py-1 text-[length:var(--app-font-size-auxiliary)] text-[var(--app-muted-foreground)]">
                {option.kind === "skill" ? "技能" : "指令"}
              </div>
            )}
            <button
              title={option.value.description}
              aria-selected={index === mentionSelectionIndex}
              className={[index === mentionSelectionIndex ? "is-selected" : "", option.kind === "skill" ? "grid-cols-[18px_minmax(0,1fr)_auto]!" : ""].join(" ")}
              data-option-index={index}
              key={`${option.kind}:${option.kind === "skill"
                ? option.value.id
                : option.value.name}`}
              role="option"
              type="button"
              onMouseDown={(event) => event.preventDefault()}
              onClick={onSlashCommandClick}
            >
              {option.kind === "skill" ? (
                <Sparkles aria-hidden="true" size={15} />
              ) : option.value.name === "compact" ? (
                <ArchiveRestore aria-hidden="true" size={15} />
              ) : option.value.name === "plan" ? (
                <ListTodo aria-hidden="true" size={15} />
              ) : option.value.name === "review" ? (
                <FileSearch aria-hidden="true" size={15} />
              ) : (
                <Terminal aria-hidden="true" size={15} />
              )}
              <span>
                <strong>/{option.value.name}{option.kind === "command" ? ` · ${option.value.title}` : ""}</strong>
                <small>{option.kind === "skill"
                  ? `Skill · ${option.value.description || "使用这个 Skill 处理任务"}`
                  : option.value.description}</small>
              </span>
              {option.kind === "skill" ? <small className="ml-auto shrink-0 whitespace-nowrap text-[length:var(--app-font-size-auxiliary)] text-[var(--app-muted-foreground)]">{option.value.origin === "system" ? "系统" : "个人"}</small> : null}
            </button>
          </Fragment>
        ))}
      </div>
    );
  }

  return null;
}
