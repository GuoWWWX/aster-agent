import { type ReactElement } from "react";
import { UsersRound, Search, Settings2 } from "lucide-react";
import type { ConversationSummary, ProjectSummary, TeamInstanceView } from "@agent/protocol";
import { IconButton, LoadingState } from "@agent/ui";
import type { AgentClient } from "@agent/client";
import type { WorkspaceFileRevealTarget } from "../../../components/markdown/workspace-file-link.js";
import { ConversationWorkspace } from "../../chat/workspace-content.js";
import { teamChatTabId } from "../../chat/workbench-split/workbench-tabs.js";
import type { ProjectSession } from "../../projects/sessions/project-session-model.js";
import { useWorkbenchUiStore } from "../../../stores/workbench-ui-store.js";
import { TaskListLauncher } from "./task-context-directory.js";
import { TeamChatCoordinationResults } from "./team-chat-coordination-results.js";
import { loadSharedConversationHierarchy } from "./use-team-chat-directory.js";

export function TeamChatWorkspace({
  agentClient,
  instance,
  active,
  focusMessageId,
  onOpenConversation,
  onOpenFile,
  receiveExternalQuotes,
  sessions,
  projects,
  onSessionUpdated,
}: {
  agentClient: AgentClient;
  instance: TeamInstanceView;
  active: boolean;
  focusMessageId?: string;
  receiveExternalQuotes?: boolean;
  sessions: readonly ProjectSession[];
  projects: readonly ProjectSummary[];
  onSessionUpdated: (conversation: ConversationSummary) => void;
  onOpenConversation: (conversation: ConversationSummary, messageId?: string) => void;
  onOpenFile?: (conversationId: string, path: string, reveal?: WorkspaceFileRevealTarget) => void;
}): ReactElement {
  const lead = sessions.find((session) => session.id === instance.rootConversationId);
  const sourceAgentId = sessions.find((session) => session.id === instance.sourceConversationId)?.agentId;

  return (
    <section aria-label={`${instance.name}群聊对话`} className="conversation-workspace">
      <header className="conversation-workspace__header">
        <div className="conversation-workspace__path">
          <UsersRound size={14} />
          <strong className="min-w-0 truncate">{instance.name}</strong>
          <span>群聊</span>
        </div>
        <div className="flex shrink-0 items-center gap-[5px]">
          <IconButton
            label="查询群聊历史消息"
            tooltip="聊天记录"
            tooltipSide="bottom"
            size="toolbar"
            variant="quiet"
            onClick={() => useWorkbenchUiStore.getState().openTeamChatDetails({
              instanceId: instance.id,
              section: "history",
            })}
          >
            <Search aria-hidden="true" size={14} />
          </IconButton>
          <IconButton
            label="群资料与设置"
            tooltip="群资料与设置"
            tooltipSide="bottom"
            size="toolbar"
            variant="quiet"
            onClick={() => useWorkbenchUiStore.getState().openTeamChatDetails({
              instanceId: instance.id,
              section: "info",
            })}
          >
            <Settings2 aria-hidden="true" size={14} />
          </IconButton>
          <TeamChatCoordinationResults agentClient={agentClient} teamInstanceId={instance.id} active={active} />
          <TaskListLauncher
            agentClient={agentClient}
            scope={{ teamInstanceId: instance.id }}
            workspaceId={teamChatTabId(instance.id)}
            active={active}
          />
        </div>
      </header>
      <div className="conversation-workspace__surface">
        {lead === undefined ? (
          <LoadingState label="正在加载团队对话" className="conversation-workspace__deferred-loading flex-1 self-stretch" />
        ) : (
          <ConversationWorkspace
            agentClient={agentClient}
            session={lead}
            active={active}
            {...(receiveExternalQuotes === undefined ? {} : { receiveExternalQuotes })}
            project={projects.find((project) => project.id === lead.projectId) ?? null}
            projects={projects}
            relatedSessions={sessions}
            onSessionUpdated={onSessionUpdated}
            onOpenTeamConversation={(conversation, _sourceConversationId, messageId) => {
              void loadSharedConversationHierarchy(agentClient).then((hierarchy) => {
                const original = hierarchy.find((item) => item.id === conversation.id);
                if (original) onOpenConversation(original, messageId);
              });
            }}
            groupChat={{
              instanceId: instance.id,
              ...(onOpenFile === undefined ? {} : { onOpenFile }),
              ...(sourceAgentId == null ? {} : { initialAgentId: sourceAgentId }),
              ...(focusMessageId === undefined ? {} : { focusMessageId }),
            }}
          />
        )}
      </div>
    </section>
  );
}
