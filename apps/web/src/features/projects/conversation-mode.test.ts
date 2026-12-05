import { describe, expect, it } from "vitest";
import {
  classifyConversationMode,
  conversationModeLabel,
  getConversationCapabilities,
  resolveConversationRootId,
  type ConversationModeSession,
} from "./conversation-mode.js";

function makeSession(
  id: string,
  overrides: Partial<ConversationModeSession> = {},
): ConversationModeSession & { id: string } {
  return {
    id,
    agentId: null,
    parentConversationId: null,
    projectId: "project-1",
    teamId: null,
    teamWorkItemId: null,
    threadKind: "agent",
    ...overrides,
  };
}

describe("conversation-mode", () => {
  it("classifies all 7 canonical conversation modes cleanly", () => {
    const root = makeSession("root-1");
    const temp = makeSession("temp-1", { projectId: null });
    const side = makeSession("side-1", { parentConversationId: "root-1" });
    const subagent = makeSession("sub-1", {
      parentConversationId: "root-1",
      threadKind: "subagent",
    });
    const teamLead = makeSession("lead-1", {
      agentId: "lead-agent",
      teamId: "team-1",
      threadKind: "team_lead",
    });
    const teamMember = makeSession("member-1", {
      agentId: "dev-agent",
      parentConversationId: "lead-1",
      teamId: "team-1",
    });
    const leadSideChat = makeSession("lead-side-1", {
      agentId: "lead-agent",
      parentConversationId: "lead-1",
      teamId: "team-1",
    });
    const coordinator = makeSession("coord-1", {
      coordinationTeamInstanceId: "inst-1",
    });
    const group = makeSession("team-chat:inst-1", { teamId: "team-1" });

    const byId = new Map([
      root,
      temp,
      side,
      subagent,
      teamLead,
      teamMember,
      leadSideChat,
      coordinator,
      group,
    ].map((session) => [session.id, session]));

    expect(classifyConversationMode(root)).toBe("root");
    expect(conversationModeLabel(root)).toBe("对话");
    expect(conversationModeLabel(temp)).toBe("临时对话");

    expect(classifyConversationMode(side)).toBe("side");
    expect(conversationModeLabel(side)).toBe("侧边对话");

    expect(classifyConversationMode(subagent)).toBe("subagent");
    expect(conversationModeLabel(subagent)).toBe("Subagent");

    expect(classifyConversationMode(teamLead)).toBe("team_lead");
    expect(conversationModeLabel(teamLead)).toBe("团队负责人");

    expect(classifyConversationMode(teamMember, { sessionsById: byId })).toBe("team_member");
    expect(conversationModeLabel(teamMember, { sessionsById: byId })).toBe("团队成员");

    expect(classifyConversationMode(leadSideChat, { sessionsById: byId })).toBe("side");
    expect(classifyConversationMode(coordinator)).toBe("team_coordinator");
    expect(classifyConversationMode(group)).toBe("team_group");
    expect(conversationModeLabel(group)).toBe("群聊");
  });

  it("derives unified capabilities and safe deletion policy", () => {
    const lead = { id: "lead-1", teamId: "team-1", threadKind: "team_lead" as const };
    const team = { id: "team-1", leadAgentId: "lead-agent", memberIds: ["lead-agent", "dev-agent"] };
    const member = makeSession("member-1", {
      agentId: "dev-agent",
      parentConversationId: lead.id,
      teamId: team.id,
    });
    const side = makeSession("side-1", {
      agentId: "lead-agent",
      parentConversationId: lead.id,
      teamId: team.id,
    });
    const managed = makeSession("managed-1", {
      parentConversationId: "root-1",
      teamId: team.id,
      teamWorkItemId: "wi-1",
    });

    expect(getConversationCapabilities(member, { sourceConversation: lead, team })).toMatchObject({
      mode: "team_member",
      isTeamConversation: true,
      canDeleteOnSideTabClose: false,
      canLoadSideConversations: true,
    });
    expect(getConversationCapabilities(side, { sourceConversation: lead, team })).toMatchObject({
      mode: "side",
      isSideConversation: true,
      canDeleteOnSideTabClose: true,
    });
    expect(getConversationCapabilities(managed)).toMatchObject({
      mode: "team_member",
      isManagedTeamWorkItem: true,
      canLoadSideConversations: false,
      canCreateSideConversation: false,
    });
  });

  it("resolves owning root conversation IDs safely including cycles and orphaned team leads", () => {
    const root = makeSession("root-1");
    const lead = makeSession("lead-1", {
      parentConversationId: "root-1",
      teamId: "team-1",
      threadKind: "team_lead",
    });
    const member = makeSession("member-1", {
      parentConversationId: "lead-1",
      teamId: "team-1",
    });
    const orphanLead = makeSession("orphan-lead", {
      parentConversationId: "missing-root",
      teamId: "team-1",
      threadKind: "team_lead",
    });
    const cycleA = makeSession("cycle-a", { parentConversationId: "cycle-b" });
    const cycleB = makeSession("cycle-b", { parentConversationId: "cycle-a" });

    const byId = new Map([root, lead, member, orphanLead, cycleA, cycleB].map((s) => [s.id, s]));

    expect(resolveConversationRootId(member, byId)).toBe("root-1");
    expect(resolveConversationRootId(orphanLead, byId)).toBeNull();
    expect(resolveConversationRootId(orphanLead, byId, { fallbackTeamLeadParent: true })).toBe(
      "missing-root",
    );
    expect(resolveConversationRootId(cycleA, byId)).toBeNull();
  });
});
