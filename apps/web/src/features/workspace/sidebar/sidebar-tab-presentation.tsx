import { FileText, Globe2, ListTodo, MessageSquareText, Puzzle, SquareCheckBig, Terminal, UsersRound } from "lucide-react";
import type { ReactElement } from "react";
import type { AgentProfile, TeamInstanceView } from "@agent/protocol";
import type { WorkspaceTabExtension } from "@/shared/extensions/index.js";
import { FolderIcon } from "@/shared/ui/folder-icon.js";
import { FileTypeIcon } from "@/shared/ui/file-type-icon.js";
import { conversationIdentity } from "../../chat/session/conversation-identity.js";
import type { ProjectSession } from "../../projects/sessions/project-session-model.js";
import { AgentAvatar, SubagentAvatar } from "../../team/avatar/agent-avatar.js";
import { BrowserControlPointer, useOperatingBrowserTab } from "./browser-tab-activity.js";
import type { SidebarTab } from "./sidebar-workspace-types.js";

/** Resolves the display title for a right-sidebar tab. */
export function sidebarTabTitle(
  tab: SidebarTab,
  agentProfiles: readonly AgentProfile[],
  teamInstances: readonly TeamInstanceView[],
  sessions: readonly ProjectSession[],
): string {
  return tab.kind === "chat"
    ? conversationIdentity(tab.session, agentProfiles, teamInstances, sessions).title
    : tab.name;
}

/** Resolves a short category tag label shown inline on the right of tab overview rows. */
export function sidebarTabCategoryTag(tab: SidebarTab): string {
  switch (tab.kind) {
    case "file":
      return "文件";
    case "configuration-file":
      return "配置";
    case "managed-browser":
      return tab.background === true ? "后台浏览器" : "浏览器";
    case "terminal":
      return "终端";
    case "background-command":
      return "后台命令";
    case "conversation-terminal":
      return "终端";
    case "git-review":
      return "Git";
    case "conversation-review":
      return "审阅";
    case "task-list":
      return "任务";
    case "group-details":
      return "群聊";
    case "agent-prompt":
      return "指令";
    case "extension-tab":
      return "扩展";
    case "chat":
      return tab.session.threadKind === "subagent" ? "子代理" : "子对话";
  }
}

/** Resolves a concise secondary descriptor for tab overview cards. */
export function sidebarTabSubtitle(tab: SidebarTab): string {
  switch (tab.kind) {
    case "file":
      return tab.path !== tab.name ? tab.path : "项目文件";
    case "configuration-file":
      return tab.path !== tab.name ? tab.path : "配置文件";
    case "managed-browser":
      return tab.background === true ? "后台浏览器" : "浏览器";
    case "terminal":
      return "终端";
    case "background-command":
      return "后台命令";
    case "conversation-terminal":
      return "终端详情";
    case "git-review":
      return "Git 审阅";
    case "conversation-review":
      return "变更审阅";
    case "task-list":
      return "任务列表";
    case "group-details":
      return "群聊详情";
    case "agent-prompt":
      return "核心指令";
    case "extension-tab":
      return "扩展视图";
    case "chat":
      return tab.session.threadKind === "subagent" ? "子代理对话" : "子对话";
  }
}

function BrowserTabIcon({ sessionId, size }: { sessionId: string | undefined; size: number }) {
  const operating = useOperatingBrowserTab();
  return sessionId === operating ? <BrowserControlPointer size={size} /> : <Globe2 aria-hidden="true" size={size} />;
}

/** Renders the icon or avatar representing a right-sidebar tab. */
export function SidebarTabIcon({
  tab,
  agentProfiles,
  extensionTabs,
  size = 14,
}: {
  tab: SidebarTab;
  agentProfiles: readonly AgentProfile[];
  extensionTabs: readonly WorkspaceTabExtension[];
  size?: number | undefined;
}): ReactElement {
  if (tab.kind === "chat") {
    if (tab.session.threadKind === "subagent") {
      return (
        <SubagentAvatar
          icon={tab.session.avatarIcon}
          seed={tab.session.id}
          size="compact"
        />
      );
    }
    const tabAgent = tab.session.agentId === null
      ? undefined
      : agentProfiles.find((agent) => agent.id === tab.session.agentId);
    return tabAgent === undefined
      ? <MessageSquareText aria-hidden="true" size={size} />
      : <AgentAvatar avatar={tabAgent.avatar} size="compact" />;
  }
  if (tab.kind === "task-list") return <ListTodo aria-hidden="true" size={size} />;
  if (tab.kind === "git-review" || tab.kind === "conversation-review") return <SquareCheckBig aria-hidden="true" size={size} />;
  if (tab.kind === "terminal" || tab.kind === "background-command" || tab.kind === "conversation-terminal") return <Terminal aria-hidden="true" size={size} />;
  if (tab.kind === "managed-browser") return <BrowserTabIcon sessionId={tab.session?.sessionId} size={size} />;
  if (tab.kind === "group-details") return <UsersRound aria-hidden="true" size={size} />;
  if (tab.kind === "extension-tab") {
    return extensionTabs.find((candidate) => candidate.id === tab.extensionTabId)?.icon
      ?? <Puzzle aria-hidden="true" size={size} />;
  }
  if (tab.kind === "file" && tab.isDirectory) return <FolderIcon name={tab.name} size={size} />;
  if (tab.kind === "agent-prompt") return <FileText aria-hidden="true" size={size} />;
  return (
    <FileTypeIcon
      javaDeclarationKind={tab.kind === "file" ? tab.javaDeclarationKind : undefined}
      path={tab.path}
      size={size}
    />
  );
}
