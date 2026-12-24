import { startupSession } from "../../../stores/workbench-session.js";
import { startTransition, useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useUndoStore } from "../../../stores/undo-store.js";

import type { ConversationSummary } from "@agent/protocol";

import { getUserErrorMessage, type AgentClient } from "@agent/client";
import {
  aggregateSideConversationState,
  getSessionFamilyResultIds,
  getProjectSessions,
  getTemporarySessions,
  toProjectSession,
  updateSessionRunState,
  type ProjectSession,
} from "./project-session-model.js";

export type ProjectSessionsController = {
  activeSession: ProjectSession | null;
  activeSessionId: string | null;
  createProjectSession(projectId?: string): Promise<void>;
  createSideSession(parentSessionId: string): Promise<ProjectSession | null>;
  createTemporarySession(): Promise<void>;
  deleteSession(sessionId: string): Promise<boolean>;
  discardProjectSessions(projectId: string): void;
  ensureTeamInstanceMemberSession(
    teamInstanceId: string,
    agentId: string,
  ): Promise<ProjectSession | null>;
  isCreatingSession: boolean;
  isLoadingSessions: boolean;
  operationError: string | null;
  refreshSessions(): Promise<void>;
  markSessionResultViewed(sessionId: string, onlySelected?: boolean): void;
  removeDeletedSessions(sessionIds: readonly string[]): void;
  renameSession(sessionId: string, title: string): Promise<boolean>;
  reorderSessions(sessionIds: string[]): Promise<boolean>;
  setSessionProject(sessionId: string, projectId: string | null): Promise<boolean>;
  sessions: ProjectSession[];
  clearOperationError(): void;
  clearSessionSelection(): void;
  selectProject(projectId: string): void;
  selectSession(sessionId: string): void;
  setSessionArchived(sessionId: string, archived: boolean): Promise<boolean>;
  setSessionPinned(sessionId: string, pinned: boolean): Promise<boolean>;
  updateSession(conversation: ConversationSummary): void;
};

async function listSessionHierarchy(agentClient: AgentClient): Promise<ProjectSession[]> {
  return (await agentClient.listConversationHierarchy()).filter(conversation => conversation.coordinationTeamInstanceId === undefined).map(toProjectSession);
}

function isSameModelSelection(
  left: ProjectSession["modelSelection"],
  right: ProjectSession["modelSelection"],
): boolean {
  if (left === right) return true;
  if (left === null || right === null) return false;
  if (left.providerId !== right.providerId || left.modelId !== right.modelId) return false;
  if (left.reasoning === right.reasoning) return true;
  if (left.reasoning === null || right.reasoning === null) return false;
  return left.reasoning.kind === right.reasoning.kind && left.reasoning.value === right.reasoning.value;
}

function isSameProjectSession(left: ProjectSession, right: ProjectSession, liveUpdate = false): boolean {
  if (left === right) return true;
  return (
    left.id === right.id
    && left.title === right.title
    && left.projectId === right.projectId
    && left.parentConversationId === right.parentConversationId
    && left.agentId === right.agentId
    && left.avatarIcon === right.avatarIcon
    && left.threadKind === right.threadKind
    && left.isArchived === right.isArchived
    && left.isPinned === right.isPinned
    && left.pinOrder === right.pinOrder
    && left.activeRunId === right.activeRunId
    && left.lastRunStatus === right.lastRunStatus
    && left.hasUnreadResult === right.hasUnreadResult
    && left.activeSubagentCount === right.activeSubagentCount
    // A running thread can emit a new timestamp without changing anything the
    // navigator displays. Publish the time with the next real change or run end.
    && (left.updatedAt === right.updatedAt || (liveUpdate && right.activeRunId !== null))
    && left.workspaceRootPath === right.workspaceRootPath
    && left.teamId === right.teamId
    && left.teamWorkItemId === right.teamWorkItemId
    && left.coordinationTeamInstanceId === right.coordinationTeamInstanceId
    && left.permissionMode === right.permissionMode
    && left.coordinationMode === right.coordinationMode
    && left.subagentTaskStatus === right.subagentTaskStatus
    && isSameModelSelection(left.modelSelection, right.modelSelection)
  );
}

function mergeSessionLists(
  current: ProjectSession[],
  nextList: ProjectSession[],
): ProjectSession[] {
  const currentById = new Map(current.map((item) => [item.id, item]));
  let changed = current.length !== nextList.length;
  const reused = nextList.map((nextItem, index) => {
    const existing = currentById.get(nextItem.id);
    if (existing !== undefined && isSameProjectSession(existing, nextItem)) {
      if (current[index]?.id !== nextItem.id) changed = true;
      return existing;
    }
    changed = true;
    return nextItem;
  });
  return changed ? reused : current;
}

export function useProjectSessions(
  agentClient: AgentClient,
  activeProjectId: string | null,
): ProjectSessionsController {
  const [activeSessionId, setActiveSessionId] = useState<string | null | undefined>(startupSession?.conversationId);
  const [isCreatingSession, setIsCreatingSession] = useState(false);
  // Guard the IPC immediately, even before the non-blocking spinner render commits.
  const creatingSession = useRef(false);
  const [isLoadingSessions, setIsLoadingSessions] = useState(true);
  const [operationError, setOperationError] = useState<string | null>(null);
  const [sessions, setSessions] = useState<ProjectSession[]>([]);
  const sessionsRef = useRef<ProjectSession[]>([]);
  const sessionsWithSideConversationState = useMemo(
    () => aggregateSideConversationState(sessions),
    [sessions],
  );

  const activeProjectSessions = useMemo(
    () =>
      activeProjectId === null
        ? []
        : getProjectSessions(sessionsWithSideConversationState, activeProjectId),
    [activeProjectId, sessionsWithSideConversationState],
  );
  const temporarySessions = useMemo(
    () => getTemporarySessions(sessionsWithSideConversationState),
    [sessionsWithSideConversationState],
  );
  const currentSessions = activeProjectId === null ? temporarySessions : activeProjectSessions;
  const activeSession = useMemo(
    () =>
      activeSessionId === null ? null : sessionsWithSideConversationState.find(
        (session) => !session.isArchived && session.id === activeSessionId,
      ) ??
      currentSessions[0] ??
      null,
    [activeSessionId, currentSessions, sessionsWithSideConversationState],
  );
  const activeSessionIdRef = useRef<string | null>(null);

  useEffect(() => {
    activeSessionIdRef.current = activeSession?.id ?? null;
  }, [activeSession?.id]);

  useEffect(() => {
    sessionsRef.current = sessions;
  }, [sessions]);

  // Selection and the first visible frame can acknowledge the same result.
  // Key by snapshot so a newer unread run can still be acknowledged.
  const acknowledgedResults = useRef(new WeakSet<ProjectSession>());
  const markSessionResultViewed = useCallback(
    async (sessionId: string, onlySelected = false): Promise<void> => {
      const familyIds = onlySelected ? [sessionId] : getSessionFamilyResultIds(sessionsRef.current, sessionId);
      const familyIdSet = new Set(familyIds);
      const targets = sessionsRef.current.filter((session) =>
        familyIdSet.has(session.id) && session.hasUnreadResult && !acknowledgedResults.current.has(session));
      if (targets.length === 0) return;
      const viewed = new Set<ProjectSession>();
      await Promise.all(targets.map(async (session) => {
        acknowledgedResults.current.add(session);
        try {
          const result = await agentClient.markConversationResultViewed({ conversationId: session.id });
          if (!result.hasUnreadResult) viewed.add(session);
          else acknowledgedResults.current.delete(session);
        } catch {
          // A later visibility change can retry the acknowledgement.
          acknowledgedResults.current.delete(session);
        }
      }));
      if (viewed.size === 0) return;
      startTransition(() => {
        setSessions((current) => {
          if (!current.some((session) => viewed.has(session))) return current;
          return current.map((session) => viewed.has(session) ? { ...session, hasUnreadResult: false } : session);
        });
      });
    },
    [agentClient],
  );

  const loadSessions = useCallback(async (): Promise<void> => {
    try {
      const nextList = await listSessionHierarchy(agentClient);
      setSessions((current) => mergeSessionLists(current, nextList));
    } catch {
      setOperationError("无法加载会话列表");
    } finally {
      setIsLoadingSessions(false);
    }
  }, [agentClient]);

  useEffect(() => {
    void Promise.resolve().then(loadSessions);
  }, [loadSessions]);

  const lastFocusRefreshAtRef = useRef(0);
  useEffect(() => {
    const refreshOnFocus = (): void => {
      const now = Date.now();
      if (now - lastFocusRefreshAtRef.current < 2_000) return;
      lastFocusRefreshAtRef.current = now;
      void loadSessions();
    };
    window.addEventListener("focus", refreshOnFocus);
    return () => window.removeEventListener("focus", refreshOnFocus);
  }, [loadSessions]);

  useEffect(() => {
    return agentClient.onConversationRunEvent((event) => {
      if (event.type === "run.started" || event.type === "run.finished") {
        if (!sessionsRef.current.some((session) => session.id === event.conversationId)) {
          void loadSessions();
          return;
        }
        startTransition(() => setSessions(current => updateSessionRunState(current, event)));
        return;
      }
      if (event.type !== "conversation.updated" && event.type !== "conversation.open_requested") return;
      if (event.conversation.coordinationTeamInstanceId !== undefined) {
        setSessions(current => current.filter(session => session.id !== event.conversation.id));
        return;
      }

      if (event.type === "conversation.open_requested") {
        activeSessionIdRef.current = event.conversation.id;
        setActiveSessionId(event.conversation.id);
      }

      const session = toProjectSession(event.conversation);
      const update = (current: ProjectSession[]) => {
        const existingIndex = current.findIndex(
          (candidate) => candidate.id === session.id,
        );
        if (existingIndex < 0) {
          return session.parentConversationId === null
            ? [session, ...current]
            : [...current, session];
        }
        const existing = current[existingIndex];
        if (existing !== undefined && isSameProjectSession(existing, session, event.type === "conversation.updated")) return current;

        return current.map((candidate) =>
          candidate.id === session.id ? session : candidate,
        );
      };
      if (event.type === "conversation.updated") startTransition(() => setSessions(update));
      else setSessions(update);
    });
  }, [agentClient, loadSessions]);

  const createSession = useCallback(async (projectId: string | null): Promise<void> => {
    if (creatingSession.current) {
      return;
    }

    creatingSession.current = true;
    startTransition(() => setIsCreatingSession(true));
    setOperationError(null);
    try {
      const conversation = await agentClient.createConversation({
        projectId,
      });
      const session = toProjectSession(conversation);
      activeSessionIdRef.current = session.id;
      startTransition(() => {
        setSessions((current) => [
          session,
          ...current.filter((candidate) => candidate.id !== session.id),
        ]);
        setActiveSessionId(session.id);
      });
    } catch {
      setOperationError("无法创建会话");
    } finally {
      creatingSession.current = false;
      startTransition(() => setIsCreatingSession(false));
    }
  }, [agentClient]);

  const createSideSession = useCallback(async (
    parentSessionId: string,
  ): Promise<ProjectSession | null> => {
    if (creatingSession.current) {
      return null;
    }

    creatingSession.current = true;
    startTransition(() => setIsCreatingSession(true));
    setOperationError(null);
    try {
      const conversation = await agentClient.forkConversation({
        conversationId: parentSessionId,
      });
      const session = toProjectSession(conversation);
      setSessions((current) => [
        ...current.filter((candidate) => candidate.id !== session.id),
        session,
      ]);
      return session;
    } catch {
      setOperationError("无法创建子对话");
      return null;
    } finally {
      creatingSession.current = false;
      startTransition(() => setIsCreatingSession(false));
    }
  }, [agentClient]);

  const updateSession = useCallback((conversation: ConversationSummary): void => {
    if (conversation.coordinationTeamInstanceId !== undefined) {
      setSessions(current => current.filter(session => session.id !== conversation.id));
      return;
    }
    const session = toProjectSession(conversation);
    setSessions((current) => {
      const existingIndex = current.findIndex((candidate) => candidate.id === session.id);
      if (existingIndex < 0) {
        return session.parentConversationId === null
          ? [session, ...current]
          : [...current, session];
      }
      const existing = current[existingIndex];
      if (existing !== undefined && isSameProjectSession(existing, session)) return current;
      return current.map((candidate) => candidate.id === session.id ? session : candidate);
    });
  }, []);

  const ensureTeamInstanceMemberSession = useCallback(async (
    teamInstanceId: string,
    agentId: string,
  ): Promise<ProjectSession | null> => {
    setOperationError(null);
    try {
      const result = await agentClient.ensureTeamInstanceMemberConversation({
        agentId,
        teamInstanceId,
      });
      const lead = toProjectSession(result.lead);
      const member = toProjectSession(result.member);
      const updates = new Map([lead, member].map((session) => [session.id, session]));
      setSessions((current) => {
        const next = current.map((session) => updates.get(session.id) ?? session);
        for (const session of updates.values()) {
          if (!next.some((candidate) => candidate.id === session.id)) next.push(session);
        }
        return next;
      });
      return member;
    } catch {
      setOperationError("无法打开团队成员对话");
      return null;
    }
  }, [agentClient]);

  const renameSession = useCallback(async (
    sessionId: string,
    title: string,
  ): Promise<boolean> => {
    setOperationError(null);
    try {
      updateSession(await agentClient.renameConversation({ conversationId: sessionId, title }));
      return true;
    } catch {
      setOperationError("无法重命名对话");
      return false;
    }
  }, [agentClient, updateSession]);

  const reorderSessions = useCallback(async (conversationIds: string[]): Promise<boolean> => {
    setOperationError(null);
    try {
      await agentClient.reorderConversations({ conversationIds });
      setSessions(await listSessionHierarchy(agentClient));
      return true;
    } catch {
      setOperationError("无法调整对话顺序");
      return false;
    }
  }, [agentClient]);

  const setSessionProject = useCallback(async (
    sessionId: string,
    projectId: string | null,
  ): Promise<boolean> => {
    setOperationError(null);
    try {
      updateSession(await agentClient.setConversationProject({ conversationId: sessionId, projectId }));
      return true;
    } catch (error) {
      setOperationError(getUserErrorMessage(error, "无法修改对话所属项目"));
      return false;
    }
  }, [agentClient, updateSession]);

  const setSessionPinned = useCallback(async (
    sessionId: string,
    pinned: boolean,
  ): Promise<boolean> => {
    setOperationError(null);
    try {
      await agentClient.setConversationPinned({
        conversationId: sessionId,
        pinned,
      });
      setSessions(await listSessionHierarchy(agentClient));
      return true;
    } catch {
      setOperationError(pinned ? "无法置顶对话" : "无法取消置顶");
      return false;
    }
  }, [agentClient]);

  const setSessionArchived = useCallback(async (
    sessionId: string,
    archived: boolean,
  ): Promise<boolean> => {
    setOperationError(null);
    try {
      const previous = sessions.find((session) => session.id === sessionId);
      updateSession(await agentClient.setConversationArchived({
        archived,
        conversationId: sessionId,
      }));
      if (previous !== undefined && previous.isArchived !== archived) {
        useUndoStore.getState().push({ label: archived ? "归档对话" : "恢复对话",
          undo: async () => { updateSession(await agentClient.setConversationArchived({ conversationId: sessionId, archived: previous.isArchived })); },
          redo: async () => { updateSession(await agentClient.setConversationArchived({ conversationId: sessionId, archived })); },
        });
      }
      if (archived && activeSessionIdRef.current === sessionId) {
        activeSessionIdRef.current = null;
        setActiveSessionId(null);
      }
      return true;
    } catch {
      setOperationError(archived ? "无法归档对话" : "无法恢复对话");
      return false;
    }
  }, [agentClient, updateSession, sessions]);

  const removeDeletedSessions = useCallback((sessionIds: readonly string[]): void => {
    if (sessionIds.length === 0) return;
    const removed = new Set(sessionIds);
    setSessions((current) => current.filter(
      (session) => !removed.has(session.id)
        && (session.parentConversationId === null || !removed.has(session.parentConversationId)),
    ));
    if (activeSessionIdRef.current !== null && removed.has(activeSessionIdRef.current)) {
      activeSessionIdRef.current = null;
      setActiveSessionId(null);
    }
  }, []);

  const deleteSession = useCallback(async (sessionId: string): Promise<boolean> => {
    setOperationError(null);
    try {
      await agentClient.deleteConversationUndoable({ conversationId: sessionId });
      useUndoStore.getState().push({ label: "删除对话",
        undo: async () => { await agentClient.restoreDeletedConversation({ conversationId: sessionId }); await loadSessions(); },
        redo: async () => { await agentClient.deleteConversationUndoable({ conversationId: sessionId }); await loadSessions(); },
      });
      setSessions((current) => current.filter(
        (session) =>
          session.id !== sessionId && session.parentConversationId !== sessionId,
      ));
      if (activeSessionIdRef.current === sessionId) {
        activeSessionIdRef.current = null;
        setActiveSessionId(null);
      }
      return true;
    } catch {
      setOperationError("无法删除对话");
      return false;
    }
  }, [agentClient, loadSessions]);

  const selectSession = useCallback(
    (sessionId: string): void => {
      activeSessionIdRef.current = sessionId;
      setActiveSessionId(sessionId);
      void markSessionResultViewed(sessionId);
    },
    [markSessionResultViewed],
  );

  const selectProject = useCallback(
    (projectId: string): void => {
      const nextSessionId =
        getProjectSessions(sessions, projectId)[0]?.id ?? null;
      activeSessionIdRef.current = nextSessionId;
      setActiveSessionId(nextSessionId);
      if (nextSessionId !== null) {
        void markSessionResultViewed(nextSessionId);
      }
    },
    [markSessionResultViewed, sessions],
  );

  return {
    activeSession,
    activeSessionId: activeSession?.id ?? null,
    clearOperationError: () => setOperationError(null),
    clearSessionSelection: () => {
      activeSessionIdRef.current = null;
      setActiveSessionId(null);
    },
    createProjectSession: (projectId = activeProjectId ?? undefined) =>
      projectId === undefined
        ? Promise.resolve()
        : createSession(projectId),
    createSideSession,
    createTemporarySession: () => createSession(null),
    deleteSession,
    discardProjectSessions: (projectId) => {
      setSessions((current) => current.filter((session) => session.projectId !== projectId));
    },
    ensureTeamInstanceMemberSession,
    isCreatingSession,
    isLoadingSessions,
    markSessionResultViewed: (sessionId, onlySelected) => void markSessionResultViewed(sessionId, onlySelected),
    operationError,
    refreshSessions: loadSessions,
    removeDeletedSessions,
    renameSession,
    reorderSessions,
    setSessionProject,
    selectProject,
    selectSession,
    setSessionArchived,
    setSessionPinned,
    sessions: sessionsWithSideConversationState,
    updateSession,
  };
}
