import { BrainCircuit, UsersRound } from "lucide-react";
import { useState, type ReactElement } from "react";
import type { AgentClient } from "@agent/client";
import { useAgentDirectoryStore } from "../../../stores/agent-directory-store.js";
import { useWorkbenchUiStore } from "../../../stores/workbench-ui-store.js";
import { AgentManagementView } from "./agent-configuration-pane.js";
import { DIRECTORY_PAGE_SIZE } from "./shared-controls.js";
import { TeamManagementView } from "./team-configuration-pane.js";
import "../agent-team-settings.css";

type ManagementView = "agents" | "teams";

export function AgentTeamSettings({
  agentClient,
  searchTarget,
}: {
  agentClient: AgentClient;
  searchTarget?: { agentView?: ManagementView } | null;
}): ReactElement {
  const [activeView, setActiveView] = useState<ManagementView>(searchTarget?.agentView ?? "agents");
  const [previousSearchTarget, setPreviousSearchTarget] = useState(searchTarget);
  if (previousSearchTarget !== searchTarget) {
    setPreviousSearchTarget(searchTarget);
    if (searchTarget?.agentView !== undefined) setActiveView(searchTarget.agentView);
  }
  const agents = useAgentDirectoryStore((state) => state.agents);
  const teams = useAgentDirectoryStore((state) => state.teams);
  const addAgent = useAgentDirectoryStore((state) => state.addAgent);
  const addTeam = useAgentDirectoryStore((state) => state.addTeam);
  const removeAgent = useAgentDirectoryStore((state) => state.removeAgent);
  const removeTeam = useAgentDirectoryStore((state) => state.removeTeam);
  const [selectedAgentId, setSelectedAgentId] = useState(
    agents.find((agent) => agent.isDefault)?.id ?? agents[0]?.id ?? "",
  );
  const [selectedTeamId, setSelectedTeamId] = useState(teams[0]?.id ?? "");
  const [teamPage, setTeamPage] = useState(0);

  function createTeam(): void {
    setSelectedTeamId(addTeam());
    setTeamPage(Math.floor(teams.length / DIRECTORY_PAGE_SIZE));
  }

  return (
    <section className="settings-section agent-team-settings" aria-labelledby="settings-agent-team-heading">
      <header className="settings-section__header">
        <div className="settings-section__title-row">
          <div className="settings-section__heading">
            <UsersRound aria-hidden="true" className="settings-section__title-icon" size={19} strokeWidth={2} />
            <h2 id="settings-agent-team-heading">Agent 与团队</h2>
          </div>
          <p className="settings-section__description">执行角色与协作编排</p>
        </div>
        <div className="settings-section-actions team-management-toolbar">
          <div className="team-management-tabs" role="tablist" aria-label="管理对象">
            <button
              aria-selected={activeView === "agents"}
              role="tab"
              type="button"
              onClick={() => setActiveView("agents")}
            >
              <BrainCircuit aria-hidden="true" size={14} />
              Agent
              <span>{agents.length}</span>
            </button>
            <button
              aria-selected={activeView === "teams"}
              role="tab"
              type="button"
              onClick={() => setActiveView("teams")}
            >
              <UsersRound aria-hidden="true" size={14} />
              团队
              <span>{teams.length}</span>
            </button>
          </div>
        </div>
      </header>

      <div key={activeView} className="agent-team-settings__body settings-content-reveal">
        {activeView === "teams" ? (
          <TeamManagementView
            agents={agents}
            onCreateTeam={createTeam}
            onDeleteTeam={(id) => {
              removeTeam(id);
              if (selectedTeamId === id) {
                setSelectedTeamId(useAgentDirectoryStore.getState().teams[0]?.id ?? "");
                setTeamPage(0);
              }
            }}
            selectedAgentId={selectedAgentId}
            selectedTeamId={selectedTeamId}
            teamPage={teamPage}
            teams={teams}
            onOpenAgent={(agentId) => {
              setSelectedAgentId(agentId);
              setActiveView("agents");
            }}
            onSelectMember={setSelectedAgentId}
            onSelectPage={setTeamPage}
            onSelectTeam={(teamId) => {
              const team = teams.find((candidate) => candidate.id === teamId);
              setSelectedTeamId(teamId);
              setSelectedAgentId(team?.leadAgentId ?? "");
            }}
          />
        ) : (
          <AgentManagementView
            agentClient={agentClient}
            agents={agents}
            onCreateAgent={() => setSelectedAgentId(addAgent())}
            onDeleteAgent={(id) => {
              removeAgent(id);
              useWorkbenchUiStore.getState().closeAgentPromptWorkspace(id);
              if (selectedAgentId === id) {
                const remaining = useAgentDirectoryStore.getState().agents;
                setSelectedAgentId(remaining[Math.min(agents.findIndex((agent) => agent.id === id), remaining.length - 1)]?.id ?? "");
              }
            }}
            selectedAgentId={selectedAgentId}
            teams={teams}
            onSelectAgent={setSelectedAgentId}
          />
        )}
      </div>
    </section>
  );
}
