import { describe, expect, it } from "vitest";
import {
  agentToolRoleInstructions,
  capabilitiesForAgentRole,
  resolveAllowedToolsForRole,
  toolsForAgentRole,
  type AgentToolRole,
} from "./agent-tool-scope.js";

const ALL_ROLES: readonly AgentToolRole[] = [
  "conversation",
  "quick_coordinator",
  "subagent",
  "team_coordinator",
  "team_lead",
  "team_member",
];

describe("agent-tool-scope", () => {
  it("defines distinct capability flags for every agent role", () => {
    expect(capabilitiesForAgentRole("conversation")).toEqual({
      canInspectHtmlInline: true,
      canManageSubagents: true,
      canUseAgentCommunication: true,
      canManageTeamPlan: false,
      canResizeTeamWorkers: false,
      isQuickCoordinator: false,
      isTeamWorker: false,
    });
    expect(capabilitiesForAgentRole("quick_coordinator").isQuickCoordinator).toBe(true);
    expect(capabilitiesForAgentRole("subagent")).toMatchObject({
      canInspectHtmlInline: true,
      canManageSubagents: false,
      canUseAgentCommunication: false,
    });
    expect(capabilitiesForAgentRole("team_coordinator")).toMatchObject({
      canManageSubagents: false,
      canUseAgentCommunication: false,
      canManageTeamPlan: false,
    });
    expect(capabilitiesForAgentRole("team_lead")).toMatchObject({
      canManageTeamPlan: true,
      canResizeTeamWorkers: true,
      canUseAgentCommunication: true,
    });
    expect(capabilitiesForAgentRole("team_member").isTeamWorker).toBe(true);
  });

  it("merges plugin-contributed tools only for bounded allow-list roles", () => {
    const extra = new Set(["mcp_list_tools", "demo_tool"]);
    expect(toolsForAgentRole("conversation")).toBeNull();
    expect(resolveAllowedToolsForRole("conversation", extra)).toBeNull();
    expect(resolveAllowedToolsForRole("team_member", extra)).toBeNull();

    const subagentTools = resolveAllowedToolsForRole("subagent", extra);
    expect(subagentTools?.has("demo_tool")).toBe(true);
    expect(subagentTools?.has("mcp_list_tools")).toBe(true);
    expect(subagentTools?.has("read_file")).toBe(true);
    expect(toolsForAgentRole("subagent")?.has("demo_tool")).toBe(false);
  });

  it("provides instructions for every role", () => {
    for (const role of ALL_ROLES) {
      expect(agentToolRoleInstructions(role)).toContain(`[Current tool role: ${role}]`);
    }
  });
});
