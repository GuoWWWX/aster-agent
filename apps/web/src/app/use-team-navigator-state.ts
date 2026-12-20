import { useCallback, useEffect, useRef, useState } from "react";
import type {
  AgentTeam,
  CreateTeamInstanceInput,
  TeamInstanceView,
  TeamNavigationWorkItem,
} from "@agent/protocol";
import { getUserErrorMessage, type AgentClient } from "@agent/client";
import type { ActivityView } from "../stores/workbench-ui-store.js";

import { createTeamRefreshQueue } from "../features/team/team-refresh-queue.js";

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
  const [navigationLoaded, setNavigationLoaded] = useState(false);
  const [teamInstances, setTeamInstances] = useState<TeamInstanceView[]>([]);
  const [teamNavigatorWorkItems, setTeamNavigatorWorkItems] = useState<TeamNavigationWorkItem[]>([]);
  const queueRef = useRef<ReturnType<typeof createTeamRefreshQueue> | null>(null);
  const [teamInstanceError, setTeamInstanceError] = useState<string | null>(null);

  useEffect(() => {
    let disposed = false;
    const queue = createTeamRefreshQueue(async () => {
      const { instances, workItems } = await agentClient.listTeamNavigation();
      if (!disposed) {
        setTeamInstances(instances);
        setTeamNavigatorWorkItems(workItems);
      }
    });
    queueRef.current = queue;
    const ignoreNavigationError = (): void => {
      // Conversation navigation remains usable if Team data is unavailable.
    };
    void queue.request(true).catch(ignoreNavigationError).finally(() => { if (!disposed) setNavigationLoaded(true); });
    const unsubscribe = agentClient.onConversationRunEvent((event) => {
      if (event.type === "conversation.open_requested") {
        setActiveActivity("conversations");
        selectProject(event.conversation.projectId);
        return;
      }
      const teamUpdated = event.type === "conversation.updated" && (
        event.conversation.teamId != null
        || event.conversation.teamWorkItemId != null
        || event.conversation.coordinationTeamInstanceId !== undefined
      );
      const teamCollaborationChanged = event.type === "collaboration.changed"
        && event.teamInstanceId !== undefined && event.reason !== "read";
      if (teamUpdated || teamCollaborationChanged) void queue.request().catch(ignoreNavigationError);
    });
    return () => {
      disposed = true;
      unsubscribe();
      queue.dispose();
      queueRef.current = null;
    };
  }, [agentClient, teams, selectProject, setActiveActivity]);

  const refreshTeamState = useCallback(async (): Promise<void> => {
    await queueRef.current?.request(true);
    await refreshSessions();
  }, [refreshSessions]);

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
    navigationLoaded,
    teamInstances,
    teamNavigatorWorkItems,
    teamInstanceError,
    clearTeamInstanceError,
    refreshTeamState,
    createTeamInstance,
    renameTeamInstance,
    reorderTeamInstances,
    setTeamInstanceArchived,
    deleteTeamInstance,
  };
}
