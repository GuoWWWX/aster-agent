import { useCallback, useMemo, useState } from "react";
import type { AgentTeam, TeamInstanceView } from "@agent/protocol";
import { getUserErrorMessage, type AgentClient } from "@agent/client";
import type { ProjectSession } from "../../projects/sessions/project-session-model.js";

const STORAGE_PREFIX = "agent-workbench.conversation-team-collab.";

type PersistedTeamCollaboration = {
  enabled: boolean;
  teamInstanceId: string | null;
};

function readPersistedState(conversationId: string): PersistedTeamCollaboration {
  try {
    const raw = window.localStorage.getItem(`${STORAGE_PREFIX}${conversationId}`);
    if (raw === null) return { enabled: false, teamInstanceId: null };
    const parsed: unknown = JSON.parse(raw);
    if (typeof parsed !== "object" || parsed === null) {
      return { enabled: false, teamInstanceId: null };
    }
    const record = parsed as Record<string, unknown>;
    return {
      enabled: record.enabled === true,
      teamInstanceId: typeof record.teamInstanceId === "string" ? record.teamInstanceId : null,
    };
  } catch {
    return { enabled: false, teamInstanceId: null };
  }
}

function writePersistedState(
  conversationId: string,
  state: PersistedTeamCollaboration,
): void {
  try {
    if (!state.enabled && state.teamInstanceId === null) {
      window.localStorage.removeItem(`${STORAGE_PREFIX}${conversationId}`);
      return;
    }
    window.localStorage.setItem(`${STORAGE_PREFIX}${conversationId}`, JSON.stringify(state));
  } catch {
    // Ignore storage quota or sandbox restrictions.
  }
}

export function useConversationTeamCollaboration({
  agentClient,
  onRefreshSessions,
  session,
  setOperationError,
  teamInstances,
  teams,
}: {
  agentClient: AgentClient;
  onRefreshSessions: (() => Promise<void>) | undefined;
  session: ProjectSession;
  setOperationError: (error: string | null) => void;
  teamInstances: readonly TeamInstanceView[];
  teams: readonly AgentTeam[];
}) {
  const [overridesBySession, setOverridesBySession] = useState<
    Record<string, PersistedTeamCollaboration>
  >({});
  const [localInstances, setLocalInstances] = useState<TeamInstanceView[]>([]);
  const [isProvisioning, setIsProvisioning] = useState(false);

  const persisted = overridesBySession[session.id] ?? readPersistedState(session.id);

  const selectableTeams = useMemo(() => {
    const byId = new Map<string, TeamInstanceView>();
    for (const instance of teamInstances) byId.set(instance.id, instance);
    for (const instance of localInstances) {
      if (!byId.has(instance.id)) byId.set(instance.id, instance);
    }
    return [...byId.values()]
      .filter((instance) =>
        !instance.isArchived
        && (
          instance.scope === "global"
          || (instance.scope === "project" && instance.projectId === session.projectId)
        )
      )
      .sort((left, right) => {
        if (left.scope !== right.scope) {
          return left.scope === "project" ? -1 : 1;
        }
        return left.name.localeCompare(right.name, "zh-CN");
      });
  }, [localInstances, session.projectId, teamInstances]);

  const activeTeamInstance = useMemo(() => {
    if (!persisted.enabled) return null;
    if (persisted.teamInstanceId !== null) {
      const matched = selectableTeams.find((candidate) => candidate.id === persisted.teamInstanceId);
      if (matched !== undefined) return matched;
    }
    return selectableTeams[0] ?? null;
  }, [persisted.enabled, persisted.teamInstanceId, selectableTeams]);

  const updateState = useCallback((next: PersistedTeamCollaboration): void => {
    setOverridesBySession((current) => ({ ...current, [session.id]: next }));
    writePersistedState(session.id, next);
  }, [session.id]);

  const selectTeam = useCallback((teamInstanceId: string): void => {
    updateState({ enabled: true, teamInstanceId });
  }, [updateState]);

  const disable = useCallback((): void => {
    updateState({ enabled: false, teamInstanceId: persisted.teamInstanceId });
  }, [persisted.teamInstanceId, updateState]);

  const toggle = useCallback(async (): Promise<void> => {
    if (isProvisioning) return;
    if (persisted.enabled && activeTeamInstance !== null) {
      disable();
      return;
    }
    if (selectableTeams.length > 0) {
      const preferred = (
        persisted.teamInstanceId !== null
          ? selectableTeams.find((candidate) => candidate.id === persisted.teamInstanceId)
          : undefined
      ) ?? selectableTeams[0]!;
      updateState({ enabled: true, teamInstanceId: preferred.id });
      return;
    }

    const template = teams.find((team) => team.enabled && team.id === "default-team")
      ?? teams.find((team) => team.enabled);
    if (template === undefined) {
      setOperationError("请先在「设置 → Agent 与团队」中启用至少一个团队模板。");
      return;
    }

    setIsProvisioning(true);
    setOperationError(null);
    try {
      const created = await agentClient.createTeamInstance({
        ...(session.projectId === null ? {} : { projectId: session.projectId }),
        scope: session.projectId === null ? "global" : "project",
        teamId: template.id,
      });
      setLocalInstances((current) => [
        ...current.filter((item) => item.id !== created.id),
        created,
      ]);
      updateState({ enabled: true, teamInstanceId: created.id });
      void onRefreshSessions?.();
    } catch (error) {
      setOperationError(getUserErrorMessage(error, "无法开启团队协作模式"));
    } finally {
      setIsProvisioning(false);
    }
  }, [
    activeTeamInstance,
    agentClient,
    disable,
    isProvisioning,
    onRefreshSessions,
    persisted.enabled,
    persisted.teamInstanceId,
    selectableTeams,
    session.projectId,
    setOperationError,
    teams,
    updateState,
  ]);

  return {
    activeTeamInstance,
    disable,
    enabled: activeTeamInstance !== null,
    isProvisioning,
    selectableTeams,
    selectTeam,
    toggle,
  };
}
