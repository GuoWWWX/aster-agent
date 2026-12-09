import type {
  AgentTeam,
  ConversationToolItem,
  TeamInstanceView,
} from "@agent/protocol";
import type { AgentProfile } from "../../../stores/agent-directory-store.js";
import type { TimelineDisplayItem } from "../timeline/conversation-timeline-projection.js";
import { isRecord } from "../tools/tool-result-payload.js";

export type SubmittedTeamWorkItem = {
  id: string;
  teamId: string | null;
  teamInstanceId: string | null;
  title: string;
};

export function submittedTeamWorkItems(
  item: TimelineDisplayItem,
): SubmittedTeamWorkItem[] {
  const tools = item.kind === "tool_batch"
    ? item.tools
    : item.kind === "run_activity"
      ? item.items.filter((entry): entry is ConversationToolItem => entry.kind === "tool")
      : item.kind === "tool" ? [item] : [];
  return tools.flatMap((tool) => {
    if (
      tool.name !== "submit_team_work_item"
      || tool.status !== "completed"
      || tool.result === null
    ) return [];
    try {
      const parsed: unknown = JSON.parse(tool.result);
      if (!isRecord(parsed) || parsed.ok !== true || !isRecord(parsed.value)) return [];
      const id = parsed.value.id;
      const teamId = parsed.value.teamId;
      const teamInstanceId = parsed.value.teamInstanceId;
      const title = parsed.value.title;
      return typeof id === "string" && typeof title === "string"
        ? [{
            id,
            teamId: typeof teamId === "string" ? teamId : null,
            teamInstanceId: typeof teamInstanceId === "string" ? teamInstanceId : null,
            title,
          }]
        : [];
    } catch {
      return [];
    }
  });
}

export function resolveSubmittedTeamGraphTitle(
  workItem: Pick<SubmittedTeamWorkItem, "teamId" | "teamInstanceId">,
  teamInstances: readonly Pick<TeamInstanceView, "id" | "name">[],
  teams: readonly Pick<AgentTeam, "id" | "name">[],
): string {
  const instanceName = workItem.teamInstanceId === null
    ? undefined
    : teamInstances.find((instance) => instance.id === workItem.teamInstanceId)?.name;
  const templateName = workItem.teamId === null
    ? undefined
    : teams.find((team) => team.id === workItem.teamId)?.name;
  return `${instanceName ?? templateName ?? "Agent 团队"} · Agent 协作图`;
}

export const CONVERSATION_AGENT_STORAGE_PREFIX = "agent-workbench.conversation-agent.";

export function toConversationAgentBinding(agent: AgentProfile) {
  return {
    avatarIcon: agent.avatar.kind === "icon" ? agent.avatar.icon : null,
    id: agent.id,
    instructions: agent.instructions,
    isDefault: agent.isDefault,
    name: agent.name,
    role: agent.role,
  };
}

export function readConversationAgentSelection(
  conversationId: string,
  fallbackAgentId: string,
): string {
  try {
    return window.localStorage.getItem(
      `${CONVERSATION_AGENT_STORAGE_PREFIX}${conversationId}`,
    ) ?? fallbackAgentId;
  } catch {
    return fallbackAgentId;
  }
}

export function saveConversationAgentSelection(
  conversationId: string,
  agentId: string,
): void {
  try {
    window.localStorage.setItem(
      `${CONVERSATION_AGENT_STORAGE_PREFIX}${conversationId}`,
      agentId,
    );
  } catch {
    // The prototype still works for the active view when storage is unavailable.
  }
}
