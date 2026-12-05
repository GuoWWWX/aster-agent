import type {
  AgentTeam,
  ConversationSummary,
  ConversationThreadKind,
} from "@agent/protocol";

export type ConversationMode =
  | "root"
  | "side"
  | "subagent"
  | "team_lead"
  | "team_member"
  | "team_coordinator"
  | "team_group";

export type ConversationModeSession = {
  id?: string;
  agentId?: string | null;
  coordinationTeamInstanceId?: string | undefined;
  parentConversationId: string | null;
  projectId?: string | null;
  teamId: string | null;
  teamWorkItemId?: string | null;
  threadKind: ConversationThreadKind;
};

export type TeamMembership = Pick<AgentTeam, "id" | "leadAgentId" | "memberIds">;

export type ConversationModeContext = {
  sessionsById?: ReadonlyMap<string, ConversationModeSession>;
  sourceConversation?: Pick<ConversationSummary, "id" | "teamId" | "threadKind"> | null;
  team?: TeamMembership | null;
};

export type ConversationCapabilities = {
  mode: ConversationMode;
  label: string;
  isRootUserConversation: boolean;
  isSideConversation: boolean;
  isSubagent: boolean;
  isTeamConversation: boolean;
  isManagedTeamWorkItem: boolean;
  isHiddenCoordinator: boolean;
  canOpenInSidePanel: boolean;
  canCreateSideConversation: boolean;
  canDeleteOnSideTabClose: boolean;
  canLoadSideConversations: boolean;
};

/** Checks whether a conversation is managed by a Team WorkItem lifecycle. */
export function isManagedTeamWorkItemSession(
  session: { teamWorkItemId?: string | null },
): boolean {
  return session.teamWorkItemId !== null && session.teamWorkItemId !== undefined;
}

/** Checks whether a conversation is the hidden backend group-chat router. */
export function isHiddenCoordinatorSession(
  session: { coordinationTeamInstanceId?: string | undefined },
): boolean {
  return session.coordinationTeamInstanceId !== undefined;
}

/** Checks whether a conversation is a top-level user conversation in the sidebar. */
export function isRootUserConversation(
  session: Pick<
    ConversationModeSession,
    "coordinationTeamInstanceId" | "parentConversationId" | "threadKind"
  >,
): boolean {
  return (
    session.coordinationTeamInstanceId === undefined
    && session.parentConversationId === null
    && session.threadKind === "agent"
  );
}

/** Checks whether a conversation is a persistent Team member thread under a lead. */
export function isDirectTeamMemberSession(
  session: ConversationModeSession,
  context: ConversationModeContext = {},
): boolean {
  if (context.sourceConversation !== undefined || context.team !== undefined) {
    const { sourceConversation, team } = context;
    if (
      sourceConversation === null
      || sourceConversation === undefined
      || sourceConversation.threadKind !== "team_lead"
      || sourceConversation.teamId === null
      || team?.id !== sourceConversation.teamId
      || session.threadKind !== "agent"
      || session.parentConversationId !== sourceConversation.id
      || session.teamId !== team.id
      || session.agentId === null
      || session.agentId === undefined
    ) {
      return false;
    }
    return session.agentId !== team.leadAgentId && team.memberIds.includes(session.agentId);
  }

  if (
    context.sessionsById !== undefined
    && session.threadKind === "agent"
    && session.teamId !== null
    && !isManagedTeamWorkItemSession(session)
    && session.parentConversationId !== null
  ) {
    const parent = context.sessionsById.get(session.parentConversationId);
    return (
      parent?.threadKind === "team_lead"
      && (session.agentId === null || session.agentId === undefined || session.agentId !== parent.agentId)
    );
  }

  return false;
}

/** Classifies any session into one canonical UI mode across navigation, sidebar, and timeline. */
export function classifyConversationMode(
  session: ConversationModeSession,
  context: ConversationModeContext = {},
): ConversationMode {
  if (session.id?.startsWith("team-chat:")) return "team_group";
  if (isHiddenCoordinatorSession(session)) return "team_coordinator";
  if (session.threadKind === "subagent") return "subagent";
  if (session.threadKind === "team_lead") return "team_lead";
  if (isManagedTeamWorkItemSession(session)) return "team_member";
  if (session.teamId !== null) {
    if (context.sourceConversation !== undefined || context.team !== undefined) {
      return isDirectTeamMemberSession(session, context)
        ? "team_member"
        : session.parentConversationId !== null
          ? "side"
          : "team_member";
    }
    if (context.sessionsById !== undefined && session.parentConversationId !== null) {
      return isDirectTeamMemberSession(session, context) ? "team_member" : "side";
    }
    return "team_member";
  }
  if (session.parentConversationId !== null) return "side";
  return "root";
}

/** Returns the localized user-facing label for the classified conversation mode. */
export function conversationModeLabel(
  session: ConversationModeSession,
  context: ConversationModeContext = {},
): string {
  switch (classifyConversationMode(session, context)) {
    case "team_group":
      return "群聊";
    case "team_coordinator":
      return "群聊协调器";
    case "subagent":
      return "Subagent";
    case "team_lead":
      return "团队负责人";
    case "team_member":
      return "团队成员";
    case "side":
      return "侧边对话";
    case "root":
      return session.projectId === null ? "临时对话" : "对话";
  }
}

/** Derives shared UI permissions and behaviors from the canonical conversation mode. */
export function getConversationCapabilities(
  session: ConversationModeSession,
  context: ConversationModeContext = {},
): ConversationCapabilities {
  const mode = classifyConversationMode(session, context);
  const isManagedTeamWorkItem = isManagedTeamWorkItemSession(session);
  const isHiddenCoordinator = isHiddenCoordinatorSession(session);
  const isTeamConversation =
    mode === "team_lead"
    || mode === "team_member"
    || mode === "team_coordinator"
    || mode === "team_group";

  const hasMismatchedTeamOwner =
    session.teamId !== null
    && context.sourceConversation !== undefined
    && (
      context.sourceConversation?.id !== session.parentConversationId
      || context.team?.id !== session.teamId
    );
  const canDeleteOnSideTabClose = !hasMismatchedTeamOwner
    && session.threadKind !== "subagent"
    && !isManagedTeamWorkItem
    && !isDirectTeamMemberSession(session, context);

  return {
    mode,
    label: conversationModeLabel(session, context),
    isRootUserConversation: mode === "root",
    isSideConversation: mode === "side",
    isSubagent: mode === "subagent",
    isTeamConversation,
    isManagedTeamWorkItem,
    isHiddenCoordinator,
    canOpenInSidePanel: mode === "side" || mode === "subagent" || mode === "team_lead" || mode === "team_member",
    canCreateSideConversation: !isManagedTeamWorkItem && !isHiddenCoordinator && mode !== "team_group",
    canDeleteOnSideTabClose,
    canLoadSideConversations: !isManagedTeamWorkItem,
  };
}

/** Walks parentConversationId links (cycle-safe) to find the owning root user conversation ID. */
export function resolveConversationRootId<
  T extends Pick<ConversationModeSession, "id" | "parentConversationId" | "threadKind"> & { id: string },
>(
  session: T,
  sessionsById: ReadonlyMap<string, T>,
  options: { fallbackTeamLeadParent?: boolean } = {},
): string | null {
  let current = session;
  const visited = new Set<string>();
  while (current.parentConversationId !== null) {
    if (visited.has(current.id)) return null;
    visited.add(current.id);
    const parent = sessionsById.get(current.parentConversationId);
    if (parent === undefined) {
      return options.fallbackTeamLeadParent && current.threadKind === "team_lead"
        ? current.parentConversationId
        : null;
    }
    current = parent;
  }
  return current.threadKind === "agent" ? current.id : null;
}
