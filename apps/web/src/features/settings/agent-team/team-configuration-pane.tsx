import {
  BrainCircuit,
  Check,
  ChevronLeft,
  ChevronRight,
  CirclePlus,
  FolderOpen,
  Plus,
  Settings2,
  Trash2,
  UsersRound,
} from "lucide-react";
import { useState, type ReactElement } from "react";
import {
  IconButton,
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@agent/ui";
import {
  useAgentDirectoryStore,
  type AgentProfile,
  type AgentTeam,
} from "../../../stores/agent-directory-store.js";
import { AgentAvatar } from "../../team/avatar/agent-avatar.js";
import { SettingsConfigurationGroup } from "../components/settings-configuration-card.js";
import { SettingsDirectoryDeleteButton } from "../components/settings-directory-delete-button.js";
import { SettingsDirectoryList } from "../components/settings-directory-list.js";
import {
  DIRECTORY_PAGE_SIZE,
  ManagementEmpty,
  PaneHeading,
} from "./shared-controls.js";
import "../agent-team-settings.css";

export function TeamManagementView({
  agents,
  onCreateTeam,
  onDeleteTeam,
  onOpenAgent,
  onSelectMember,
  onSelectTeam,
  selectedAgentId,
  selectedTeamId,
  teamPage,
  teams,
  onSelectPage,
}: {
  agents: AgentProfile[];
  onCreateTeam: () => void;
  onDeleteTeam: (id: string) => void;
  onOpenAgent: (agentId: string) => void;
  onSelectMember: (agentId: string) => void;
  onSelectTeam: (teamId: string) => void;
  selectedAgentId: string;
  selectedTeamId: string;
  teamPage: number;
  teams: AgentTeam[];
  onSelectPage: (page: number) => void;
}): ReactElement {
  const selectedTeam = teams.find((team) => team.id === selectedTeamId) ?? teams[0];
  const teamPageCount = Math.max(1, Math.ceil(teams.length / DIRECTORY_PAGE_SIZE));
  const currentTeamPage = Math.min(teamPage, teamPageCount - 1);
  const pagedTeams = teams.slice(
    currentTeamPage * DIRECTORY_PAGE_SIZE,
    (currentTeamPage + 1) * DIRECTORY_PAGE_SIZE,
  );

  const members = (selectedTeam?.memberIds ?? [])
    .map((memberId) => agents.find((agent) => agent.id === memberId))
    .filter((agent): agent is AgentProfile => agent !== undefined);
  const selectedMember = members.find((agent) => agent.id === selectedAgentId)
    ?? members.find((agent) => agent.id === selectedTeam?.leadAgentId)
    ?? members[0];

  return (
    <div className="team-management-layout">
      <section className="team-directory-pane" aria-label="团队列表">
        <PaneHeading
          label="团队目录"
          action={<IconButton label="创建团队" size="compact" onClick={onCreateTeam}><CirclePlus aria-hidden="true" size={18} /></IconButton>}
        />
        <SettingsDirectoryList className="team-directory-list" selectedId={selectedTeam?.id ?? null}>
          {pagedTeams.map((team) => (
            <div key={team.id} className="group/directory relative" data-active={team.id === selectedTeam?.id}>
              <button
                aria-pressed={team.id === selectedTeam?.id}
                className="team-directory-row w-full"
                data-selected={team.id === selectedTeam?.id}
                type="button"
                onClick={() => onSelectTeam(team.id)}
              >
                <span className="team-directory-row__icon">
                  <UsersRound aria-hidden="true" size={15} />
                </span>
                <span>
                  <strong>{team.name}</strong>
                  <small>{team.memberIds.length} 名成员 · 全部项目</small>
                </span>
                <ChevronRight aria-hidden="true" size={14} />
              </button>
              <SettingsDirectoryDeleteButton label={`删除团队 ${team.name}`} onDelete={() => onDeleteTeam(team.id)} />
            </div>
          ))}
        </SettingsDirectoryList>
        <footer className="team-directory-footer">
          <span>共 {teams.length} 个团队</span>
          <div className="team-directory-pagination-controls" aria-label="团队分页">
            <button
              aria-label="上一页"
              disabled={currentTeamPage === 0}
              title="上一页"
              type="button"
              onClick={() => onSelectPage(Math.max(0, currentTeamPage - 1))}
            >
              <ChevronLeft aria-hidden="true" size={14} />
            </button>
            <span aria-label={`第 ${currentTeamPage + 1} 页，共 ${teamPageCount} 页`}>
              {currentTeamPage + 1} / {teamPageCount}
            </span>
            <button
              aria-label="下一页"
              disabled={currentTeamPage >= teamPageCount - 1}
              title="下一页"
              type="button"
              onClick={() => onSelectPage(Math.min(teamPageCount - 1, currentTeamPage + 1))}
            >
              <ChevronRight aria-hidden="true" size={14} />
            </button>
          </div>
        </footer>
      </section>

      {selectedTeam === undefined ? (
        <ManagementEmpty icon={UsersRound} label="还没有团队" />
      ) : (
        <TeamConfigurationPane
          agent={selectedMember}
          agents={agents}
          onOpenAgent={onOpenAgent}
          onSelectMember={onSelectMember}
          team={selectedTeam}
        />
      )}
    </div>
  );
}

export function TeamConfigurationPane({
  compact = false,
  agent,
  agents,
  onOpenAgent,
  onSelectMember,
  team,
}: {
  compact?: boolean;
  agent: AgentProfile | undefined;
  agents: AgentProfile[];
  onOpenAgent: (agentId: string) => void;
  onSelectMember: (agentId: string) => void;
  team: AgentTeam;
}): ReactElement {
  const updateTeam = useAgentDirectoryStore((state) => state.updateTeam);
  const updateTeamMemberConfiguration = useAgentDirectoryStore(
    (state) => state.updateTeamMemberConfiguration,
  );
  const members = team.memberIds
    .map((id) => agents.find((candidate) => candidate.id === id))
    .filter((candidate): candidate is AgentProfile => candidate !== undefined);
  const leadCandidates = members;
  const memberConfiguration = agent === undefined
    ? undefined
    : team.memberConfigurations[agent.id];

  return (
    <aside className={`team-configuration-pane${compact ? " px-0!" : ""}`} aria-label={`${team.name} 配置`}>
      <div className="management-detail-body">
        <SettingsConfigurationGroup cardAriaLabel="团队基本配置" cardClassName="management-profile-card p-0" icon={Settings2} title="基本配置">
          <div className="management-detail-heading">
            <span className="management-detail-heading__icon">
              <Settings2 aria-hidden="true" size={16} />
            </span>
            <div>
              <h2>{team.name}</h2>
            </div>
            <button
              aria-pressed={team.enabled}
              className="management-toggle"
              data-enabled={team.enabled}
              type="button"
              onClick={() => updateTeam(team.id, { enabled: !team.enabled })}
            >
              {team.enabled ? "已启用" : "已停用"}
            </button>
          </div>

          <div className="management-form">
            <label>
              <span>团队名称</span>
              <input
                aria-label="团队名称"
                value={team.name}
                onChange={(event) => updateTeam(team.id, { name: event.target.value })}
              />
            </label>
            <label>
              <span>团队说明</span>
              <textarea
                aria-label="团队说明"
                rows={3}
                value={team.description}
                onChange={(event) => updateTeam(team.id, { description: event.target.value })}
              />
            </label>
            <label>
              <span className="management-field-label">
                团队指令
                <small>协调 Agent 与所有成员共用</small>
              </span>
              <textarea
                aria-label="团队指令"
                placeholder="留空时仅注入团队结构、项目和当前任务上下文"
                rows={4}
                value={team.instructions}
                onChange={(event) => updateTeam(team.id, { instructions: event.target.value })}
              />
              <small className="management-field-hint">
                可在这里编辑群聊分流、委派和交付规则。默认未点名的新工作交给负责人，负责人委派、验收并在群里交付；明确 @ 或引用成员消息优先。团队结构和当前任务由系统自动注入。
              </small>
            </label>
          </div>
        </SettingsConfigurationGroup>

        <SettingsConfigurationGroup cardAriaLabel={`${team.name} 成员编排`} cardClassName="team-members-section" icon={UsersRound} title="成员与职责">
          <header className="team-members-section__heading">
            <div>
              <p>{members.length} 名成员 · 职责与额外要求仅在当前团队生效。</p>
            </div>
            <TeamMemberAdd team={team} agents={agents} />
          </header>
          <div className="management-form team-members-section__controls">
            <div className="management-form__row">
              <label>
                <span>Team Lead</span>
                <Select
                  value={team.leadAgentId}
                  onValueChange={(leadAgentId) => updateTeam(team.id, { leadAgentId })}
                >
                  <SelectTrigger><SelectValue /></SelectTrigger>
                  <SelectContent>
                    {leadCandidates.map((candidate) => (
                      <SelectItem key={candidate.id} value={candidate.id}>{candidate.name}</SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              </label>
              <label>
                <span>最大 Worker</span>
                <Select
                  value={String(team.maxWorkers)}
                  onValueChange={(value) => updateTeam(team.id, { maxWorkers: Number(value) })}
                >
                  <SelectTrigger><SelectValue /></SelectTrigger>
                  <SelectContent>
                    {[1, 2, 3, 4, 5].map((count) => (
                      <SelectItem key={count} value={String(count)}>{count}</SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              </label>
            </div>
          </div>

          <div className="team-member-editor">
            <div className="team-member-management">
              <div className="team-member-list team-member-list--embedded">
                {members.map((member) => (
                  <TeamMemberRow
                    key={member.id}
                    agent={member}
                    isLead={team.leadAgentId === member.id}
                    isSelected={agent?.id === member.id}
                    team={team}
                    onSelect={() => onSelectMember(member.id)}
                  />
                ))}
              </div>
            </div>

            {agent === undefined ? (
              <div className="team-member-configuration team-member-configuration--empty">
                <BrainCircuit aria-hidden="true" size={18} />
                <p>选择成员，配置其在当前团队中的职责与额外要求。</p>
              </div>
            ) : (
              <section className="team-member-configuration" aria-label={`${agent.name} 团队内配置`}>
                <div className="team-member-configuration__heading">
                  <AgentAvatar avatar={agent.avatar} status={agent.status} />
                  <h3>{agent.name}</h3>
                  <button
                    aria-label={`打开 ${agent.name} 的基础配置`}
                    title="打开 Agent 基础配置"
                    type="button"
                    onClick={() => onOpenAgent(agent.id)}
                  >
                    <Settings2 aria-hidden="true" size={14} />
                  </button>
                </div>
                <div className="management-form team-member-configuration__form">
                  <label>
                    <span className="management-field-label">
                      在本团队中的职责
                      <small>可选</small>
                    </span>
                    <input
                      placeholder={`留空则沿用：${agent.role}`}
                      value={memberConfiguration?.role ?? ""}
                      onChange={(event) => updateTeamMemberConfiguration(
                        team.id,
                        agent.id,
                        { role: event.target.value },
                      )}
                    />
                  </label>
                  <label>
                    <span className="management-field-label">
                      给该成员的额外要求
                      <small>可选</small>
                    </span>
                    <textarea
                      placeholder="只在当前团队生效；留空则不增加额外要求"
                      rows={4}
                      value={memberConfiguration?.instructions ?? ""}
                      onChange={(event) => updateTeamMemberConfiguration(
                        team.id,
                        agent.id,
                        { instructions: event.target.value },
                      )}
                    />
                  </label>
                </div>
              </section>
            )}
          </div>
        </SettingsConfigurationGroup>

        <SettingsConfigurationGroup cardAriaLabel="团队项目范围" icon={FolderOpen} title="项目范围">
          <div className="management-choice-row">
            <button
              aria-pressed={team.projectScope === "all"}
              type="button"
              onClick={() => updateTeam(team.id, { projectScope: "all" })}
            >
              <Check aria-hidden="true" size={13} />
              全部项目
            </button>
            <button
              aria-pressed={team.projectScope === "selected"}
              type="button"
              onClick={() => updateTeam(team.id, { projectScope: "selected" })}
            >
              <Check aria-hidden="true" size={13} />
              指定项目
            </button>
          </div>
        </SettingsConfigurationGroup>
      </div>
    </aside>
  );
}

function TeamMemberAdd({
  agents,
  team,
}: {
  agents: AgentProfile[];
  team: AgentTeam;
}): ReactElement {
  const addAgentToTeam = useAgentDirectoryStore((state) => state.addAgentToTeam);
  const availableAgents = agents.filter((agent) => !team.memberIds.includes(agent.id));
  const [agentId, setAgentId] = useState(availableAgents[0]?.id ?? "");
  const effectiveAgentId = availableAgents.some((agent) => agent.id === agentId)
    ? agentId
    : availableAgents[0]?.id ?? "";

  if (availableAgents.length === 0) {
    return <div className="team-member-add team-member-add--complete">全部 Agent 已加入</div>;
  }

  return (
    <div className="team-member-add">
      <Select value={effectiveAgentId} onValueChange={setAgentId}>
        <SelectTrigger aria-label="选择要加入的 Agent"><SelectValue /></SelectTrigger>
        <SelectContent>
          {availableAgents.map((agent) => (
            <SelectItem key={agent.id} value={agent.id}>{agent.name}</SelectItem>
          ))}
        </SelectContent>
      </Select>
      <button
        aria-label="添加团队成员"
        className="team-member-add__button"
        title="添加团队成员"
        type="button"
        onClick={() => addAgentToTeam(team.id, effectiveAgentId)}
      >
        <Plus aria-hidden="true" size={14} />
      </button>
    </div>
  );
}

function TeamMemberRow({
  agent,
  isLead,
  isSelected,
  onSelect,
  team,
}: {
  agent: AgentProfile;
  isLead: boolean;
  isSelected: boolean;
  onSelect: () => void;
  team: AgentTeam;
}): ReactElement {
  const removeAgentFromTeam = useAgentDirectoryStore((state) => state.removeAgentFromTeam);
  const memberRole = team.memberConfigurations[agent.id]?.role.trim() || agent.role;

  return (
    <div className="team-member-row" data-selected={isSelected}>
      <button
        aria-pressed={isSelected}
        className="team-member-row__main"
        type="button"
        onClick={onSelect}
      >
        <AgentAvatar avatar={agent.avatar} status={agent.status} />
        <span>
          <span className="team-member-row__title">
            <strong>{agent.name}</strong>
            {isLead ? <small>Lead</small> : null}
          </span>
          <small>{memberRole}</small>
        </span>
        <ChevronRight aria-hidden="true" size={14} />
      </button>
      <button
        aria-label={`从团队移除 ${agent.name}`}
        className="team-member-row__remove"
        disabled={isLead}
        title={isLead ? "请先更换 Team Lead" : `从团队移除 ${agent.name}`}
        type="button"
        onClick={() => removeAgentFromTeam(team.id, agent.id)}
      >
        <Trash2 aria-hidden="true" size={13} />
      </button>
    </div>
  );
}
