import type {
  ConversationModelSelection,
  ConversationSummary,
  ModelProfile,
  ModelRuntimeStatus,
  ProjectEntry,
  SkillConfiguration,
  TeamChatMember,
  TeamInstanceScope,
} from "@agent/protocol";
import type { ProjectSession } from "../../projects/sessions/project-session-model.js";

export type ConversationMention = Pick<
  ConversationSummary,
  "id" | "projectId" | "teamId" | "threadKind" | "title"
>;

export type ProjectFileMention = Pick<ProjectEntry, "name" | "path"> & {
  workspaceId: string;
};

export type TeamMention = {
  id: string;
  name: string;
  scope: TeamInstanceScope;
};

export type MentionOption =
  | { kind: "all"; value: { id: string; name: string } }
  | { kind: "conversation"; value: ConversationMention; member?: TeamChatMember }
  | { kind: "directory"; value: ProjectFileMention }
  | { kind: "file"; value: ProjectFileMention }
  | { kind: "team"; value: TeamMention };

export const MENTION_GROUPS = {
  all: "群成员",
  conversation: "对话",
  team: "团队",
  directory: "文件夹",
  file: "文件",
};

export type MentionQuery = {
  end: number;
  query: string;
  start: number;
};

export const MAX_SELECTED_CONVERSATION_MENTIONS = 5;
export const MAX_SELECTED_PROJECT_FILE_MENTIONS = 10;
export const EMPTY_PROJECT_SESSIONS: readonly ProjectSession[] = [];

export const SLASH_COMMANDS = [
  { description: "立即压缩较早的对话上下文", name: "compact", title: "压缩上下文" },
  { description: "生成可编辑的 Markdown 计划，确认后再执行", name: "plan", title: "计划模式" },
  { description: "审查实现中的缺陷、风险和回归", name: "review", title: "审查代码" },
  { description: "运行相关测试并根据结果修复", name: "test", title: "运行测试" },
] as const;

export type SlashCommand = (typeof SLASH_COMMANDS)[number];

export type SlashOption =
  | { kind: "command"; value: SlashCommand }
  | { kind: "skill"; value: SkillConfiguration };

export function modelKey(model: Pick<ModelProfile, "modelId" | "providerId">): string {
  return `${model.providerId}:${encodeURIComponent(model.modelId)}`;
}

export function resolveInitialConversationModelSelection(
  sessionSelection: ConversationModelSelection | null,
  status: ModelRuntimeStatus | null,
): ConversationModelSelection | null {
  return sessionSelection ?? status?.recentSelection ?? null;
}

export function findMentionQuery(value: string, cursor: number): MentionQuery | null {
  const beforeCursor = value.slice(0, cursor);
  const match = beforeCursor.match(/(?:^|\s)@([^\s@]*)$/u);
  if (match === null) return null;
  const matchedText = match[0];
  const leadingWhitespace = /^\s/u.test(matchedText) ? 1 : 0;
  return {
    end: cursor,
    query: match[1] ?? "",
    start: cursor - matchedText.length + leadingWhitespace,
  };
}

export function findSlashQuery(value: string, cursor: number): MentionQuery | null {
  const beforeCursor = value.slice(0, cursor);
  const match = beforeCursor.match(/(?:^|\s)\/([^\s/]*)$/u);
  if (match === null) return null;
  return {
    end: cursor,
    query: match[1] ?? "",
    start: cursor - (match[1]?.length ?? 0) - 1,
  };
}

export function parseProjectMentionQuery(query: string): {
  directoryPath: string;
  entryQuery: string;
} | null {
  const normalized = query.replaceAll("\\", "/");
  if (
    normalized.startsWith("/")
    || normalized.includes("//")
    || normalized.split("/").some((segment) => segment === "..")
  ) {
    return null;
  }
  const slashIndex = normalized.lastIndexOf("/");
  return slashIndex < 0
    ? { directoryPath: "", entryQuery: normalized }
    : {
      directoryPath: normalized.slice(0, slashIndex),
      entryQuery: normalized.slice(slashIndex + 1),
    };
}

export function threadKindLabel(kind: ConversationSummary["threadKind"]): string {
  switch (kind) {
    case "agent":
      return "Agent";
    case "team_lead":
      return "Team Lead";
    case "subagent":
      return "Subagent";
  }
}
