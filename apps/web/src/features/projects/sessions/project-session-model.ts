import type {
  AgentProfile,
  AgentTeam,
  ConversationSummary,
  ConversationRunEvent,
  ConversationRunStatus,
  ConversationThreadKind,
  TeamInstanceView,
  TeamWorkItemView,
} from "@agent/protocol";
import {
  classifyConversationMode,
  isDirectTeamMemberSession,
  isManagedTeamWorkItemSession,
  isRootUserConversation,
  resolveConversationRootId,
} from "./conversation-mode.js";

export type ProjectSession = {
  coordinationTeamInstanceId?: string | undefined;
  activeSideConversationCount?: number;
  activeSubagentCount?: number;
  activeRunId: string | null;
  agentId: string | null;
  avatarIcon?: ConversationSummary["avatarIcon"];
  hasFailedUnreadSideConversationResult?: boolean;
  hasUnreadResult: boolean;
  hasUnreadSideConversationResult?: boolean;
  id: string;
  isArchived: boolean;
  isPinned: boolean;
  lastRunStatus: ConversationRunStatus | null;
  modelSelection: ConversationSummary["modelSelection"];
  parentConversationId: string | null;
  permissionMode?: ConversationSummary["permissionMode"];
  coordinationMode?: ConversationSummary["coordinationMode"];
  pinOrder?: number | null;
  projectId: string | null;
  subagentTaskStatus?: ConversationSummary["subagentTaskStatus"];
  teamId: string | null;
  teamWorkItemId?: ConversationSummary["teamWorkItemId"];
  threadKind: ConversationThreadKind;
  title: string;
  updatedAt?: string;
  workspaceRootPath: string | null;
};

export type TeamNavigatorUsage = {
  lead: ProjectSession;
  members: ProjectSession[];
  sourceSession: ProjectSession | null;
};

export type TeamNavigatorGroup = {
  configuredMembers: AgentProfile[];
  dedicatedUsages: TeamNavigatorUsage[];
  sharedUsages: TeamNavigatorUsage[];
  team: AgentTeam;
};

export type TeamInstanceNavigatorMember = {
  profile: AgentProfile;
  session: ProjectSession | null;
};

export type TeamInstanceNavigatorGroup = {
  instance: TeamInstanceView;
  members: TeamInstanceNavigatorMember[];
  team: AgentTeam;
};

type SessionRunEvent = Extract<
  ConversationRunEvent,
  { type: "run.finished" | "run.started" }
>;

function hasActiveRun(session: ProjectSession): boolean {
  return session.activeRunId !== null;
}

export function isProjectSessionRunning(session: ProjectSession): boolean {
  return (session.activeSideConversationCount ?? 0) > 0
    || (session.activeSubagentCount ?? 0) > 0
    || session.activeRunId !== null;
}

const standaloneRows = new WeakMap<ProjectSession, ProjectSession>();
const EMPTY_SIDE_STATE = {
  activeSideConversationCount: 0,
  hasUnreadSideConversationResult: false,
  hasFailedUnreadSideConversationResult: false,
};

export function aggregateSideConversationState(
  sessions: readonly ProjectSession[],
): ProjectSession[] {
  const sideConversationsByParent = new Map<string, ProjectSession[]>();
  const sessionsById = new Map(sessions.map((session) => [session.id, session]));
  for (const session of sessions) {
    if (
      !isManagedTeamWorkItemSession(session)
      && isDirectTeamMemberSession(session, { sessionsById })
    ) continue;
    const rootId = isManagedTeamWorkItemSession(session)
      ? resolveConversationRootId(session, sessionsById)
      : session.parentConversationId;
    if (
      rootId === null
      || (session.threadKind !== "agent" && !isManagedTeamWorkItemSession(session))
    ) continue;
    const siblings = sideConversationsByParent.get(rootId) ?? [];
    siblings.push(session);
    sideConversationsByParent.set(rootId, siblings);
  }

  return sessions.map((session) => {
    if (session.parentConversationId !== null) return session;
    const sideConversations = sideConversationsByParent.get(session.id);
    // Reading one result should not invalidate the objects for unrelated rows.
    if (sideConversations === undefined) {
      const existing = standaloneRows.get(session);
      if (existing !== undefined) return existing;
      const row = { ...session, ...EMPTY_SIDE_STATE };
      standaloneRows.set(session, row);
      return row;
    }
    return {
      ...session,
      activeSideConversationCount: sideConversations.filter(hasActiveRun).length,
      hasFailedUnreadSideConversationResult: sideConversations.some(
        (sideConversation) => sideConversation.hasUnreadResult
          && sideConversation.lastRunStatus === "failed",
      ),
      hasUnreadSideConversationResult: sideConversations.some(
        (sideConversation) => sideConversation.hasUnreadResult,
      ),
    };
  });
}

export function getSessionFamilyResultIds(
  sessions: readonly ProjectSession[],
  sessionId: string,
): string[] {
  const selected = sessions.find((session) => session.id === sessionId);
  const sessionsById = new Map(sessions.map((session) => [session.id, session]));
  if (
    selected === undefined
    || selected.threadKind === "subagent"
    || selected.threadKind === "team_lead"
    || isDirectTeamMemberSession(selected, { sessionsById })
    || isManagedTeamWorkItemSession(selected)
  ) return [sessionId];
  const parentId = selected.parentConversationId ?? selected.id;
  return sessions.flatMap((session) => {
    const isOrdinaryResultGroupMember = session.id === parentId
      || (
        session.parentConversationId === parentId
        && session.threadKind === "agent"
        && !isManagedTeamWorkItemSession(session)
      );
    const isManagedTeamConversation = selected.id === parentId
      && isManagedTeamWorkItemSession(session)
      && resolveConversationRootId(session, sessionsById) === parentId;
    return isOrdinaryResultGroupMember || isManagedTeamConversation ? [session.id] : [];
  });
}

export function updateSessionRunState(
  sessions: ProjectSession[],
  event: SessionRunEvent,
  now = new Date().toISOString(),
): ProjectSession[] {
  const target = sessions.find(session => session.id === event.conversationId);
  if (!target) return sessions;
  // The authoritative conversation update may arrive first. Do not replace
  // its timestamp, revive an acknowledged badge, or finish a newer run.
  if (event.type === "run.started") {
    if (target.activeRunId === event.runId && target.lastRunStatus === "running") return sessions;
  } else if (target.activeRunId !== null
    ? target.activeRunId !== event.runId
    : target.lastRunStatus === event.status) {
    return sessions;
  }
  return sessions.map((session) => {
    if (session.id !== event.conversationId) return session;
    if (event.type === "run.started") {
      return {
        ...session,
        activeRunId: event.runId,
        hasUnreadResult: false,
        lastRunStatus: "running",
        updatedAt: now,
      };
    }
    return {
      ...session,
      activeRunId: null,
      hasUnreadResult: event.status === "completed" || event.status === "failed",
      lastRunStatus: event.status,
      updatedAt: now,
    };
  });
}

export function getProjectSessions(
  sessions: readonly ProjectSession[],
  projectId: string,
): ProjectSession[] {
  return sortPinnedSessions(
    sessions.filter(
      (session) =>
        !session.isArchived
        && isRootUserConversation(session)
        && session.projectId === projectId,
    ),
  );
}

export function getTemporarySessions(
  sessions: readonly ProjectSession[],
): ProjectSession[] {
  return sortPinnedSessions(
    sessions.filter(
      (session) =>
        !session.isArchived
        && isRootUserConversation(session)
        && session.projectId === null,
    ),
  );
}

export function getPinnedSessions(
  sessions: readonly ProjectSession[],
): ProjectSession[] {
  return sortPinnedSessions(
    sessions.filter(
      (session) =>
        !session.isArchived
        && isRootUserConversation(session)
        && session.isPinned,
    ),
  );
}

export function getSubagentSessions(
  sessions: readonly ProjectSession[],
  parentConversationId: string,
): ProjectSession[] {
  return sessions.filter(
    (session) =>
      !session.isArchived
      && session.parentConversationId === parentConversationId
      && session.threadKind === "subagent",
  );
}

/** Groups ordinary non-archived side conversations under their owning parent conversation. */
export function groupSideConversationsByParent(
  sessions: readonly ProjectSession[],
): Map<string, ProjectSession[]> {
  const grouped = new Map<string, ProjectSession[]>();
  const sessionsById = new Map(sessions.map((session) => [session.id, session]));
  for (const session of sessions) {
    if (
      session.isArchived
      || session.parentConversationId === null
      || classifyConversationMode(session, { sessionsById }) !== "side"
    ) {
      continue;
    }
    const children = grouped.get(session.parentConversationId) ?? [];
    children.push(session);
    grouped.set(session.parentConversationId, children);
  }
  return grouped;
}

export function groupSubagentSessionsByParent(
  sessions: readonly ProjectSession[],
  teamWorkItems: readonly Pick<
    TeamWorkItemView,
    "executionScope" | "participantConversationIds" | "sourceConversationId"
  >[] = [],
): Map<string, ProjectSession[]> {
  const grouped = new Map<string, ProjectSession[]>();
  const sessionsById = new Map(sessions.map((session) => [session.id, session]));
  const conversationParticipantsBySource = new Map<string, Set<string>>();
  for (const workItem of teamWorkItems) {
    if (
      workItem.executionScope !== "conversation"
      || workItem.sourceConversationId === null
    ) continue;
    const participants = conversationParticipantsBySource.get(
      workItem.sourceConversationId,
    ) ?? new Set<string>();
    for (const conversationId of workItem.participantConversationIds ?? []) {
      participants.add(conversationId);
    }
    conversationParticipantsBySource.set(workItem.sourceConversationId, participants);
  }
  for (const session of sessions) {
    if (session.parentConversationId === null || session.isArchived) continue;
    if (isManagedTeamWorkItemSession(session)) {
      const rootId = resolveConversationRootId(session, sessionsById);
      if (rootId === null) continue;
      const visibleParticipants = conversationParticipantsBySource.get(rootId);
      if (visibleParticipants !== undefined && !visibleParticipants.has(session.id)) {
        continue;
      }
      const members = grouped.get(rootId) ?? [];
      members.push(session);
      grouped.set(rootId, members);
      continue;
    }
    if (session.threadKind !== "subagent") continue;
    const subagents = grouped.get(session.parentConversationId) ?? [];
    subagents.push(session);
    grouped.set(session.parentConversationId, subagents);
  }
  return grouped;
}

export function getTeamNavigatorGroups(
  teams: readonly AgentTeam[],
  sessions: readonly ProjectSession[],
  agents: readonly AgentProfile[],
): TeamNavigatorGroup[] {
  const sessionsById = new Map(sessions.map((session) => [session.id, session]));
  const agentsById = new Map(agents.map((agent) => [agent.id, agent]));
  const leadsByTeam = new Map<string, ProjectSession[]>();
  for (const session of sessions) {
    if (
      session.isArchived
      || session.threadKind !== "team_lead"
      || session.teamId === null
    ) continue;
    const leads = leadsByTeam.get(session.teamId) ?? [];
    leads.push(session);
    leadsByTeam.set(session.teamId, leads);
  }

  return teams.map((team) => {
    const usages = (leadsByTeam.get(team.id) ?? []).map((lead) => ({
      lead,
      members: sessions.filter(
        (session) =>
          !session.isArchived
          && session.parentConversationId === lead.id
          && session.teamId === team.id,
      ),
      sourceSession: lead.parentConversationId === null
        ? null
        : sessionsById.get(lead.parentConversationId) ?? null,
    }));
    const sharedUsages = usages.filter((usage) =>
      usage.lead.parentConversationId === null
      && usage.lead.projectId === null
      && (
        usage.lead.teamWorkItemId === null
        || usage.lead.teamWorkItemId === undefined
      ),
    );
    return {
      configuredMembers: team.memberIds.flatMap((memberId) => {
        const member = agentsById.get(memberId);
        return member === undefined ? [] : [member];
      }),
      dedicatedUsages: usages.filter((usage) => !sharedUsages.includes(usage)),
      sharedUsages,
      team,
    };
  });
}

export function getTeamInstanceNavigatorGroups(
  instances: readonly TeamInstanceView[],
  teams: readonly AgentTeam[],
  sessions: readonly ProjectSession[],
  agents: readonly AgentProfile[],
  workItems: readonly Pick<
    TeamWorkItemView,
    "participantConversationIds" | "teamInstanceId"
  >[],
): TeamInstanceNavigatorGroup[] {
  const teamsById = new Map(teams.map((team) => [team.id, team]));
  const agentsById = new Map(agents.map((agent) => [agent.id, agent]));
  const sessionsById = new Map(sessions.map((session) => [session.id, session]));

  return instances.flatMap((instance) => {
    const team = teamsById.get(instance.teamId);
    if (team === undefined) return [];
    const root = instance.rootConversationId === null
      ? null
      : sessionsById.get(instance.rootConversationId) ?? null;
    const participantIds = instance.scope !== "conversation" ? null
      : new Set(workItems.flatMap((workItem) =>
        workItem.teamInstanceId === instance.id
          ? workItem.participantConversationIds ?? []
          : [],
      ));

    return [{
      instance,
      members: team.memberIds.flatMap<TeamInstanceNavigatorGroup["members"][number]>((agentId) => {
        const profile = agentsById.get(agentId);
        if (profile === undefined) return [];
        const workers = sessions.filter(session => !session.isArchived && session.agentId === agentId
          && (session.id === root?.id || session.parentConversationId === root?.id)
          && (participantIds === null || participantIds.has(session.id)));
        if (workers.length === 0) return participantIds === null ? [{ profile, session: null }] : [];
        return workers.map(session => ({ profile: workers.length === 1 ? profile : {
          ...profile, name: session.title.endsWith(` · ${instance.name}`)
            ? session.title.slice(0, -(` · ${instance.name}`.length)) : session.title,
        }, session }));
      }),
      team,
    }];
  });
}

export function getTeamSharedMemberSession(
  group: TeamNavigatorGroup,
  agentId: string,
  activeProjectId: string | null = null,
): ProjectSession | null {
  const projectUsage = activeProjectId === null
    ? []
    : group.dedicatedUsages.filter((usage) =>
        usage.lead.projectId === activeProjectId
        && usage.lead.parentConversationId === null,
      );
  for (const usage of [...projectUsage, ...group.sharedUsages]) {
    if (agentId === group.team.leadAgentId) return usage.lead;
    const member = usage.members.find((session) => session.agentId === agentId);
    if (member !== undefined) return member;
  }
  return null;
}

export function getArchivedSessions(
  sessions: readonly ProjectSession[],
): ProjectSession[] {
  return sortPinnedSessions(
    sessions.filter(
      (session) => session.isArchived && isRootUserConversation(session),
    ),
  );
}

function sortPinnedSessions(sessions: readonly ProjectSession[]): ProjectSession[] {
  return [...sessions].sort(
    (left, right) => Number(right.isPinned) - Number(left.isPinned),
  );
}

export function createProjectSession(
  projectId: string | null,
  sessions: readonly ProjectSession[],
  id: string,
): ProjectSession {
  const nextSessionNumber =
    (projectId === null
      ? getTemporarySessions(sessions)
      : getProjectSessions(sessions, projectId)
    ).length + 1;

  return {
    activeSubagentCount: 0,
    activeRunId: null,
    agentId: null,
    avatarIcon: null,
    hasUnreadResult: false,
    id,
    isArchived: false,
    isPinned: false,
    lastRunStatus: null,
    modelSelection: null,
    parentConversationId: null,
    permissionMode: "ask_before_changes",
    pinOrder: null,
    projectId,
    teamId: null,
    teamWorkItemId: null,
    threadKind: "agent",
    title: nextSessionNumber === 1 ? "新会话" : `新会话 ${nextSessionNumber}`,
    workspaceRootPath: null,
  };
}

/** Projects a protocol ConversationSummary into the UI's ProjectSession view model. */
export function toProjectSession(conversation: ConversationSummary): ProjectSession {
  return {
    ...(conversation.coordinationTeamInstanceId === undefined
      ? {}
      : { coordinationTeamInstanceId: conversation.coordinationTeamInstanceId }),
    ...(conversation.permissionMode === undefined
      ? {}
      : { permissionMode: conversation.permissionMode }),
    ...(conversation.coordinationMode === undefined
      ? {}
      : { coordinationMode: conversation.coordinationMode }),
    ...(conversation.subagentTaskStatus === undefined
      ? {}
      : { subagentTaskStatus: conversation.subagentTaskStatus }),
    activeSubagentCount: conversation.activeSubagentCount,
    activeRunId: conversation.activeRunId,
    agentId: conversation.agentId,
    avatarIcon: conversation.avatarIcon ?? null,
    hasUnreadResult: conversation.hasUnreadResult,
    id: conversation.id,
    isArchived: conversation.isArchived,
    isPinned: conversation.isPinned,
    lastRunStatus: conversation.lastRunStatus,
    modelSelection: conversation.modelSelection,
    parentConversationId: conversation.parentConversationId,
    pinOrder: conversation.pinOrder ?? null,
    projectId: conversation.projectId,
    teamId: conversation.teamId,
    teamWorkItemId: conversation.teamWorkItemId,
    threadKind: conversation.threadKind,
    title: conversation.title,
    updatedAt: conversation.updatedAt,
    workspaceRootPath: conversation.workspaceRootPath,
  };
}
