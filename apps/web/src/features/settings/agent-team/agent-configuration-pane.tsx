import {
  Boxes,
  BrainCircuit,
  Check,
  ChevronRight,
  CirclePlus,
  Eye,
  UsersRound,
} from "lucide-react";
import type { ReactElement } from "react";
import { IconButton } from "@agent/ui";
import type { AgentClient } from "@agent/client";
import {
  useAgentDirectoryStore,
  type AgentModelStrategy,
  type AgentProfile,
  type AgentTeam,
} from "../../../stores/agent-directory-store.js";
import { useWorkbenchUiStore } from "../../../stores/workbench-ui-store.js";
import { AgentAvatar } from "../../team/avatar/agent-avatar.js";
import { AgentCapabilityEditor } from "../agents/agent-capability-editor.js";
import { SettingsConfigurationGroup } from "../components/settings-configuration-card.js";
import { SettingsDirectoryDeleteButton } from "../components/settings-directory-delete-button.js";
import { SettingsDirectoryList } from "../components/settings-directory-list.js";
import {
  AvatarEditor,
  ManagementEmpty,
  PaneHeading,
  PermissionEditor,
} from "./shared-controls.js";

const MODEL_STRATEGY_LABEL: Record<AgentModelStrategy, string> = {
  auto: "自动选择",
  fixed: "固定模型",
  inherit: "继承对话",
};

export function AgentManagementView({
  agentClient,
  agents,
  onCreateAgent,
  onDeleteAgent,
  onSelectAgent,
  selectedAgentId,
  teams,
}: {
  agentClient: AgentClient;
  agents: AgentProfile[];
  onCreateAgent: () => void;
  onDeleteAgent: (id: string) => void;
  onSelectAgent: (agentId: string) => void;
  selectedAgentId: string;
  teams: AgentTeam[];
}): ReactElement {
  const selectedAgent = agents.find((agent) => agent.id === selectedAgentId) ?? agents[0];

  return (
    <div className="agent-management-layout">
      <section className="agent-directory-pane" aria-label="Agent 列表">
        <PaneHeading
          label="Agent 目录"
          value={agents.length}
          action={<IconButton label="新建 Agent" size="compact" onClick={onCreateAgent}><CirclePlus aria-hidden="true" size={18} /></IconButton>}
        />
        <SettingsDirectoryList className="agent-directory-list" selectedId={selectedAgent?.id ?? null}>
          {agents.map((agent) => {
            const teamCount = teams.filter((team) => team.memberIds.includes(agent.id)).length;
            return (
              <div key={agent.id} className="group/directory relative" data-active={agent.id === selectedAgent?.id}>
                <button
                  aria-pressed={agent.id === selectedAgent?.id}
                  className="agent-directory-row w-full"
                  data-selected={agent.id === selectedAgent?.id}
                  type="button"
                  onClick={() => onSelectAgent(agent.id)}
                >
                  <AgentAvatar avatar={agent.avatar} status={agent.status} />
                  <span>
                    <span className="agent-directory-row__title">
                      <strong>{agent.name}</strong>
                      {agent.isDefault ? <small>默认</small> : null}
                    </span>
                    <small>{agent.role} · {teamCount} 个团队</small>
                  </span>
                  <ChevronRight aria-hidden="true" size={14} />
                </button>
                <SettingsDirectoryDeleteButton
                  disabled={agent.isDefault}
                  {...(agent.isDefault ? { disabledReason: "默认 Agent 不能删除" } : {})}
                  label={`删除 Agent ${agent.name}`}
                  onDelete={() => onDeleteAgent(agent.id)}
                />
              </div>
            );
          })}
        </SettingsDirectoryList>
        <footer className="team-directory-footer">共 {agents.length} 个 Agent</footer>
      </section>
      {selectedAgent === undefined ? (
        <ManagementEmpty icon={BrainCircuit} label="还没有 Agent" />
      ) : (
        <AgentConfigurationPane agent={selectedAgent} agentClient={agentClient} teams={teams} />
      )}
    </div>
  );
}

function AgentConfigurationPane({
  agent,
  agentClient,
  teams,
}: {
  agent: AgentProfile;
  agentClient: AgentClient;
  teams: AgentTeam[];
}): ReactElement {
  const updateAgent = useAgentDirectoryStore((state) => state.updateAgent);
  const openAgentPromptWorkspace = useWorkbenchUiStore(
    (state) => state.openAgentPromptWorkspace,
  );
  const memberships = teams.filter((team) => team.memberIds.includes(agent.id));

  return (
    <aside className="agent-configuration-pane" aria-label={`${agent.name} 配置`}>
      <div className="management-detail-body grid content-start gap-[18px]">
        <SettingsConfigurationGroup cardClassName="management-profile-card p-0" icon={BrainCircuit} title="基本配置">
          <div className="management-detail-heading">
            <AgentAvatar avatar={agent.avatar} status={agent.status} />
            <div>
              <h2>{agent.name}</h2>
            </div>
            <button
              aria-pressed={agent.enabled}
              className="management-toggle"
              data-enabled={agent.enabled}
              disabled={agent.isDefault}
              type="button"
              onClick={() => updateAgent(agent.id, { enabled: !agent.enabled })}
            >
              {agent.enabled ? "已启用" : "已停用"}
            </button>
          </div>

          <div className="agent-editor-grid">
            <AvatarEditor agent={agent} onUpdate={(patch) => updateAgent(agent.id, patch)} />

            <div className="management-form">
              <div className="flex min-w-0 items-center justify-between gap-2">
                <h3 className="m-0 text-[length:var(--app-font-size-auxiliary)] font-bold text-[var(--app-muted-foreground)]">
                  Markdown 文档属性
                </h3>
                <span className="shrink-0 text-[length:var(--app-font-size-caption)] font-semibold text-[var(--app-accent)]">自动同步</span>
              </div>
              <div className="management-form__row">
                <label>
                  <span>名称</span>
                  <input
                    aria-label="名称"
                    value={agent.name}
                    onChange={(event) => updateAgent(agent.id, { name: event.target.value })}
                  />
                </label>
                <label>
                  <span>角色</span>
                  <input
                    aria-label="角色"
                    value={agent.role}
                    onChange={(event) => updateAgent(agent.id, { role: event.target.value })}
                  />
                </label>
              </div>
              <label>
                <span>用途说明</span>
                <input
                  aria-label="用途说明"
                  value={agent.description}
                  onChange={(event) => updateAgent(agent.id, { description: event.target.value })}
                />
              </label>
              <section className="grid min-w-0 gap-[5px] border-t border-[var(--app-border)] pt-3" aria-labelledby={`agent-instructions-${agent.id}`}>
                <div className="flex min-w-0 items-center justify-between gap-2">
                  <h3 id={`agent-instructions-${agent.id}`} className="m-0 text-[length:var(--app-font-size-control)] font-semibold text-[var(--app-foreground)]">
                    详细提示词
                  </h3>
                  <button
                    aria-label={`查看 ${agent.name} 的提示词文档`}
                    className="settings-secondary-button h-7 shrink-0"
                    type="button"
                    onClick={() => openAgentPromptWorkspace({
                      agentId: agent.id,
                      title: `${agent.name.trim() || "未命名 Agent"} 提示词`,
                    })}
                  >
                    <Eye aria-hidden="true" size={14} />
                    查看
                  </button>
                </div>
                <p className="m-0 text-[length:var(--app-font-size-auxiliary)] leading-[1.45] text-[var(--app-muted-foreground)]">
                  在右侧标签中查看和编辑完整 Markdown 提示词及其文档属性。
                </p>
              </section>
            </div>
          </div>
        </SettingsConfigurationGroup>

        <SettingsConfigurationGroup icon={Boxes} title="模型策略">
          <div className="management-choice-row management-choice-row--three">
            {(["inherit", "auto", "fixed"] as const).map((strategy) => (
              <button
                key={strategy}
                aria-pressed={agent.modelStrategy === strategy}
                type="button"
                onClick={() => updateAgent(agent.id, {
                  model: strategy === "auto" ? "团队自动选择" : agent.model,
                  modelStrategy: strategy,
                })}
              >
                <Check aria-hidden="true" size={13} />
                {MODEL_STRATEGY_LABEL[strategy]}
              </button>
            ))}
          </div>
        </SettingsConfigurationGroup>

        <AgentCapabilityEditor agent={agent} agentClient={agentClient} onUpdate={(patch) => updateAgent(agent.id, patch)} />

        <PermissionEditor agent={agent} onUpdate={(patch) => updateAgent(agent.id, patch)} />

        <SettingsConfigurationGroup icon={UsersRound} title="所在团队">
          <div className="management-tag-list">
            {memberships.length === 0 ? <span>未加入团队</span> : memberships.map((team) => (
              <span key={team.id}><UsersRound aria-hidden="true" size={12} />{team.name}</span>
            ))}
          </div>
        </SettingsConfigurationGroup>
      </div>
    </aside>
  );
}
