import { Columns2, FolderKanban, MessageSquarePlus, Plus, Search, UsersRound } from "lucide-react";
import { useMemo, useState, type ReactElement } from "react";
import type { AgentProfile, ProjectSummary, TeamInstanceView } from "@agent/protocol";
import type { ProjectSession } from "../../projects/sessions/project-session-model.js";
import { conversationIdentity, ConversationIdentityIcon } from "../session/conversation-identity.js";
import { teamChatTabId } from "./workbench-tabs.js";

export function WorkbenchSplitEmptyPane({
  activeProject,
  agents,
  isCreatingSession,
  paneId,
  projects,
  sessions,
  teamInstances,
  onCreateProjectSession,
  onCreateTemporarySession,
  onOpenTabInPane,
}: {
  activeProject: ProjectSummary | null;
  agents: readonly AgentProfile[];
  isCreatingSession: boolean;
  paneId: string;
  projects: readonly ProjectSummary[];
  sessions: readonly ProjectSession[];
  teamInstances: readonly TeamInstanceView[];
  onCreateProjectSession: (projectId: string, paneId: string) => void;
  onCreateTemporarySession: (paneId: string) => void;
  onOpenTabInPane: (paneId: string, tabId: string) => void;
}): ReactElement {
  const [query, setQuery] = useState("");
  const projectNames = useMemo(
    () => new Map(projects.map((project) => [project.id, project.name])),
    [projects],
  );

  const candidates = useMemo(() => {
    const normalized = query.trim().toLocaleLowerCase();
    const sessionItems = sessions
      .filter((session) => !session.isArchived && session.parentConversationId === null && session.threadKind !== "subagent")
      .map((session) => {
        const identity = conversationIdentity(session, agents, teamInstances, sessions);
        const projectName = session.projectId === null ? "" : projectNames.get(session.projectId) ?? "";
        return {
          id: session.id,
          projectName,
          session,
          identity,
          title: identity.title,
          updatedAt: session.updatedAt ?? "",
        };
      })
      .filter((item) => normalized.length === 0
        || item.title.toLocaleLowerCase().includes(normalized)
        || item.projectName.toLocaleLowerCase().includes(normalized));

    const teamItems = teamInstances
      .filter((instance) => !instance.isArchived)
      .map((instance) => ({
        id: teamChatTabId(instance.id),
        projectName: instance.projectId === null ? "协作群聊" : projectNames.get(instance.projectId) ?? "协作群聊",
        session: null,
        identity: null,
        title: `${instance.name} · 群聊`,
        updatedAt: "",
      }))
      .filter((item) => normalized.length === 0
        || item.title.toLocaleLowerCase().includes(normalized)
        || item.projectName.toLocaleLowerCase().includes(normalized));

    return {
      sessionItems: sessionItems.slice(0, 12),
      teamItems: teamItems.slice(0, 6),
    };
  }, [agents, projectNames, query, sessions, teamInstances]);

  return (
    <div className="workbench-split-empty-pane">
      <div className="workbench-split-empty-pane__card">
        <div className="workbench-split-empty-pane__hero">
          <span className="workbench-split-empty-pane__badge">
            <Columns2 aria-hidden="true" size={16} />
          </span>
          <div>
            <h3>选择在此分屏打开的对话</h3>
            <p>可点击下方已有对话、新建会话，或从左侧栏/其他分屏直接拖拽对话至此。</p>
          </div>
        </div>

        <label className="app-search-field">
          <Search aria-hidden="true" size={14} />
          <input
            aria-label="搜索要在分屏打开的对话"
            placeholder="搜索对话或项目名称"
            value={query}
            onChange={(event) => setQuery(event.target.value)}
          />
        </label>

        <div className="workbench-split-empty-pane__actions">
          {activeProject !== null ? (
            <button
              className="workbench-split-empty-pane__action"
              disabled={isCreatingSession}
              type="button"
              onClick={() => onCreateProjectSession(activeProject.id, paneId)}
            >
              <FolderKanban aria-hidden="true" size={14} />
              <span>在「{activeProject.name}」新建对话</span>
            </button>
          ) : null}
          <button
            className="workbench-split-empty-pane__action"
            disabled={isCreatingSession}
            type="button"
            onClick={() => onCreateTemporarySession(paneId)}
          >
            <Plus aria-hidden="true" size={14} />
            <span>新建临时对话</span>
          </button>
        </div>

        <div className="workbench-split-empty-pane__list">
          {candidates.sessionItems.map((item) => (
            <button
              className="workbench-split-empty-pane__row"
              key={item.id}
              type="button"
              onClick={() => onOpenTabInPane(paneId, item.id)}
            >
              {item.session !== null && item.identity !== null ? (
                <ConversationIdentityIcon identity={item.identity} session={item.session} />
              ) : (
                <MessageSquarePlus aria-hidden="true" size={14} />
              )}
              <span className="workbench-split-empty-pane__row-title">{item.title}</span>
              {item.projectName ? (
                <span className="workbench-split-empty-pane__row-meta">{item.projectName}</span>
              ) : null}
            </button>
          ))}
          {candidates.teamItems.map((item) => (
            <button
              className="workbench-split-empty-pane__row"
              key={item.id}
              type="button"
              onClick={() => onOpenTabInPane(paneId, item.id)}
            >
              <UsersRound aria-hidden="true" size={14} />
              <span className="workbench-split-empty-pane__row-title">{item.title}</span>
              <span className="workbench-split-empty-pane__row-meta">{item.projectName}</span>
            </button>
          ))}
          {candidates.sessionItems.length === 0 && candidates.teamItems.length === 0 ? (
            <p className="workbench-split-empty-pane__none">没有匹配的对话</p>
          ) : null}
        </div>
      </div>
    </div>
  );
}
