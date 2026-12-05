import { useCallback, useEffect, useMemo, useState, type ReactElement } from "react";
import type { AgentAvatar as AgentAvatarValue, AgentProfile, ConversationSummary, TeamChatMember } from "@agent/protocol";
import type { AgentClient } from "../../runtime/agent-client.js";
import { getUserErrorMessage } from "../../runtime/index.js";
import { useAgentDirectoryStore } from "../../stores/agent-directory-store.js";
import { AgentAvatar, SubagentAvatar } from "./agent-avatar.js";

const inFlightHierarchies = new WeakMap<AgentClient, Promise<ConversationSummary[]>>();
const inFlightRosters = new WeakMap<AgentClient, Map<string, Promise<TeamChatMember[]>>>();

/** Deduplicates concurrent `listConversationHierarchy` requests sharing the same client. */
export function loadSharedConversationHierarchy(
  agentClient: AgentClient,
): Promise<ConversationSummary[]> {
  const existing = inFlightHierarchies.get(agentClient);
  if (existing !== undefined) return existing;

  const request = agentClient.listConversationHierarchy().finally(() => {
    inFlightHierarchies.delete(agentClient);
  });
  inFlightHierarchies.set(agentClient, request);
  return request;
}

/** Deduplicates concurrent `getTeamChatMembers` requests per client and group instance. */
export function loadSharedTeamChatMembers(
  agentClient: AgentClient,
  teamInstanceId: string,
): Promise<TeamChatMember[]> {
  let byInstance = inFlightRosters.get(agentClient);
  if (byInstance === undefined) {
    byInstance = new Map<string, Promise<TeamChatMember[]>>();
    inFlightRosters.set(agentClient, byInstance);
  }
  const existing = byInstance.get(teamInstanceId);
  if (existing !== undefined) return existing;

  const request = agentClient.getTeamChatMembers({ teamInstanceId }).finally(() => {
    byInstance?.delete(teamInstanceId);
  });
  byInstance.set(teamInstanceId, request);
  return request;
}

/** Coalesces concurrent member roster + conversation hierarchy loads for one group instance. */
export function loadSharedTeamChatDirectory(
  agentClient: AgentClient,
  teamInstanceId: string,
): Promise<[TeamChatMember[], ConversationSummary[]]> {
  return Promise.all([
    loadSharedTeamChatMembers(agentClient, teamInstanceId),
    loadSharedConversationHierarchy(agentClient),
  ]);
}

/** Resolves the visual avatar for a group chat participant from its agent profile or conversation icon. */
export function resolveTeamParticipantAvatar(
  agent: AgentProfile | undefined,
  conversation: ConversationSummary | undefined,
): AgentAvatarValue | null {
  return agent?.avatar
    ?? (conversation?.avatarIcon ? { kind: "icon", icon: conversation.avatarIcon } : null);
}

/** Shared avatar component for group chat senders, @mentions, coordination recipients, and details. */
export function TeamParticipantAvatar({
  agent,
  conversation,
  seed,
  size = "compact",
}: {
  agent: AgentProfile | undefined;
  conversation: ConversationSummary | undefined;
  seed: string;
  size?: "compact" | "large" | "regular";
}): ReactElement {
  const avatar = resolveTeamParticipantAvatar(agent, conversation);
  if (avatar !== null) {
    return <AgentAvatar avatar={avatar} size={size} />;
  }
  return <SubagentAvatar icon={null} seed={seed} size={size} />;
}

/** Loads and indexes group members, conversations, and agent profiles for O(1) rendering lookups. */
export function useTeamChatDirectory({
  agentClient,
  teamInstanceId,
  active = true,
  refreshKey = 0,
  fallbackError = "群成员信息读取失败",
}: {
  agentClient: AgentClient;
  teamInstanceId: string;
  active?: boolean;
  refreshKey?: number;
  fallbackError?: string;
}) {
  const agents = useAgentDirectoryStore((state) => state.agents);
  const [members, setMembers] = useState<TeamChatMember[]>([]);
  const [conversations, setConversations] = useState<ConversationSummary[]>([]);
  const [error, setError] = useState<string | null>(null);
  const [localRefresh, setLocalRefresh] = useState(0);

  useEffect(() => {
    if (!active) return;
    let disposed = false;
    void loadSharedTeamChatDirectory(agentClient, teamInstanceId)
      .then(([roster, hierarchy]) => {
        if (!disposed) {
          setMembers(roster);
          setConversations(hierarchy);
          setError(null);
        }
      })
      .catch((reason) => {
        if (!disposed) setError(getUserErrorMessage(reason, fallbackError));
      });
    return () => {
      disposed = true;
    };
  }, [active, agentClient, fallbackError, localRefresh, refreshKey, teamInstanceId]);

  const membersByConversationId = useMemo(
    () => new Map(members.map((member) => [member.conversationId, member])),
    [members],
  );
  const conversationsById = useMemo(
    () => new Map(conversations.map((conversation) => [conversation.id, conversation])),
    [conversations],
  );
  const agentsById = useMemo(
    () => new Map(agents.map((agent) => [agent.id, agent])),
    [agents],
  );

  const reload = useCallback(() => {
    setLocalRefresh((value) => value + 1);
  }, []);

  return {
    agents,
    agentsById,
    conversations,
    conversationsById,
    error,
    members,
    membersByConversationId,
    reload,
  };
}
