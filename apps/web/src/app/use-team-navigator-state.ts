import { useCallback, useEffect, useState } from "react";
import type {
  AgentTeam,
  CreateTeamInstanceInput,
  TeamInstanceView,
  TeamWorkItemView,
} from "@agent/protocol";
import { getUserErrorMessage, type AgentClient } from "../runtime/index.js";
import type { ActivityView } from "../stores/workbench-ui-store.js";

/** Owns navigator team instances, team work-item badges, and live refresh/CRUD actions. */
export function useTeamNavigatorState({
  agentClient,
  teams,
  refreshSessions,
  selectProject,
  setActiveActivity,
  setProjectTeamsInNavigator,
}: {
  agentClient: AgentClient;
  teams: readonly AgentTeam[];
  refreshSessions: () => Promise<void>;
  selectProject: (projectId: string | null) => void;
  setActiveActivity: (activity: ActivityView) => void;
  setProjectTeamsInNavigator: (projectId: string, showTeamsInNavigator: boolean) => Promise<boolean>;
}) {
  const [teamInstances, setTeamInstances] = useState<TeamInstanceView[]>([]);
  const [teamNavigatorWorkItems, setTeamNavigatorWorkItems] = useState<TeamWorkItemView[]>([]);
  const [teamInstanceError, setTeamInstanceError] = useState<string | null>(null);

  useEffect(() => {
    let disposed = false;
    let refreshTimer: number | undefined;

    async function refreshTeamNavigation(): Promise<void> {
      try {
        const [instances, items] = await Promise.all([
          agentClient.listTeamInstances({ includeArchived: false }),
          Promise.all(
            teams.map((team) => agentClient.listTeamWorkItems({ teamId: team.id })),
          ).then((groups) => groups.flat()),
        ]);
        if (!disposed) {
          setTeamInstances(instances);
          setTeamNavigatorWorkItems(items);
        }
      } catch {
        // The conversation tree remains usable when Team history is unavailable.
      }
    }

    void refreshTeamNavigation();
    const unsubscribe = agentClient.onConversationRunEvent((event) => {
      if (event.type === "conversation.open_requested") {
        setActiveActivity("conversations");
        selectProject(event.conversation.projectId);
        return;
      }
      if (
        event.type !== "conversation.updated"
        && event.type !== "run.started"
        && event.type !== "run.finished"
        && event.type !== "task_list.updated"
        && event.type !== "tool.completed"
      ) return;
      if (refreshTimer !== undefined) window.clearTimeout(refreshTimer);
      refreshTimer = window.setTimeout(() => void refreshTeamNavigation(), 120);
    });

    return () => {
      disposed = true;
      unsubscribe();
      if (refreshTimer !== undefined) window.clearTimeout(refreshTimer);
    };
  }, [agentClient, teams, selectProject, setActiveActivity]);

  const refreshTeamState = useCallback(async (): Promise<void> => {
    const [instances, items] = await Promise.all([
      agentClient.listTeamInstances({ includeArchived: false }),
      Promise.all(
        teams.map((team) => agentClient.listTeamWorkItems({ teamId: team.id })),
      ).then((groups) => groups.flat()),
    ]);
    setTeamInstances(instances);
    setTeamNavigatorWorkItems(items);
    await refreshSessions();
  }, [agentClient, refreshSessions, teams]);

  const createTeamInstance = useCallback(async (
    input: CreateTeamInstanceInput,
  ): Promise<boolean> => {
    setTeamInstanceError(null);
    try {
      await agentClient.createTeamInstance(input);
      if (input.projectId !== undefined) {
        await setProjectTeamsInNavigator(input.projectId, true);
      }
      await refreshTeamState();
      return true;
    } catch (error) {
      setTeamInstanceError(getUserErrorMessage(error, "无法创建团队"));
      return false;
    }
  }, [agentClient, refreshTeamState, setProjectTeamsInNavigator]);

  const renameTeamInstance = useCallback(async (
    teamInstanceId: string,
    name: string,
    projectId?: string | null,
  ): Promise<boolean> => {
    setTeamInstanceError(null);
    try {
      const previousProjectId = teamInstances.find(
        (instance) => instance.id === teamInstanceId,
      )?.projectId;
      const renamed = await agentClient.renameTeamInstance({
        name,
        teamInstanceId,
        ...(projectId === undefined ? {} : { projectId }),
      });
      if (renamed.projectId !== null && renamed.projectId !== previousProjectId) {
        await setProjectTeamsInNavigator(renamed.projectId, true);
      }
      await refreshTeamState();
      return true;
    } catch (error) {
      setTeamInstanceError(getUserErrorMessage(error, "无法编辑团队"));
      return false;
    }
  }, [agentClient, refreshTeamState, setProjectTeamsInNavigator, teamInstances]);

  const reorderTeamInstances = useCallback(async (
    teamInstanceIds: string[],
  ): Promise<boolean> => {
    setTeamInstanceError(null);
    try {
      setTeamInstances(await agentClient.reorderTeamInstances({ teamInstanceIds }));
      return true;
    } catch (error) {
      setTeamInstanceError(getUserErrorMessage(error, "无法调整团队顺序"));
      return false;
    }
  }, [agentClient]);

  const setTeamInstanceArchived = useCallback(async (
    teamInstanceId: string,
    archived: boolean,
  ): Promise<boolean> => {
    setTeamInstanceError(null);
    try {
      await agentClient.setTeamInstanceArchived({ archived, teamInstanceId });
      await refreshTeamState();
      return true;
    } catch (error) {
      setTeamInstanceError(getUserErrorMessage(
        error,
        archived ? "无法归档团队" : "无法恢复团队",
      ));
      return false;
    }
  }, [agentClient, refreshTeamState]);

  const deleteTeamInstance = useCallback(async (
    teamInstanceId: string,
  ): Promise<boolean> => {
    setTeamInstanceError(null);
    try {
      await agentClient.deleteTeamInstance({ teamInstanceId });
      await refreshTeamState();
      return true;
    } catch (error) {
      setTeamInstanceError(getUserErrorMessage(error, "无法删除团队"));
      return false;
    }
  }, [agentClient, refreshTeamState]);

  const clearTeamInstanceError = useCallback((): void => {
    setTeamInstanceError(null);
  }, []);

  return {
    teamInstances,
    teamNavigatorWorkItems,
    teamInstanceError,
    clearTeamInstanceError,
    createTeamInstance,
    renameTeamInstance,
    reorderTeamInstances,
    setTeamInstanceArchived,
    deleteTeamInstance,
  };
}
