import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import {
  groupSideConversationsByParent,
  type ProjectSession,
  type TeamInstanceNavigatorGroup,
} from "../sessions/project-session-model.js";
import type { NavigatorExpansionState, ProjectNavigatorLocateRequest } from "./navigator-types.js";
import { loadNavigatorExpansionState, saveNavigatorExpansionState } from "./navigator-expansion-storage.js";

const NAVIGATOR_EXPANSION_SAVE_DEBOUNCE_MS = 200;

type ProjectExpansionState = {
  expanded: ReadonlySet<string>;
  collapsed: ReadonlySet<string>;
  sessionLimits: Record<string, number>;
};

function computeIsProjectExpanded(
  state: ProjectExpansionState,
  projectId: string,
  activeProjectId: string | null,
): boolean {
  return state.expanded.has(projectId)
    || (projectId === activeProjectId && !state.collapsed.has(projectId));
}

/** Owns navigation expansion, persistence and the locate request's reveal/scroll lifecycle. */
export function useNavigatorExpansion({
  activeProjectId,
  isLoadingSessions = false,
  locateRequest,
  sessions,
}: {
  activeProjectId: string | null;
  isLoadingSessions?: boolean;
  locateRequest: ProjectNavigatorLocateRequest | null;
  sessions: readonly ProjectSession[];
}) {
  const bodyRef = useRef<HTMLDivElement | null>(null);
  const activeProjectIdRef = useRef(activeProjectId);
  const sessionsRef = useRef(sessions);
  const handledLocateRequestIdRef = useRef<number | null>(null);
  useLayoutEffect(() => {
    activeProjectIdRef.current = activeProjectId;
    sessionsRef.current = sessions;
  }, [activeProjectId, sessions]);

  const [initialExpansionState] = useState(loadNavigatorExpansionState);
  const [projectExpansion, setProjectExpansion] = useState<ProjectExpansionState>(() => ({
    expanded: new Set(initialExpansionState.expandedProjectIds),
    collapsed: new Set(initialExpansionState.collapsedProjectIds),
    sessionLimits: {},
  }));
  const [expandedSessionIds, setExpandedSessionIds] = useState<ReadonlySet<string>>(
    () => new Set(initialExpansionState.expandedSessionIds),
  );
  const [isProjectsGroupExpanded, setIsProjectsGroupExpanded] = useState(
    initialExpansionState.projectsGroupExpanded,
  );
  const [isTeamsGroupExpanded, setIsTeamsGroupExpanded] = useState(
    initialExpansionState.teamsGroupExpanded,
  );
  const [isPinnedGroupExpanded, setIsPinnedGroupExpanded] = useState(
    initialExpansionState.pinnedGroupExpanded,
  );
  const [isAllConversationsGroupExpanded, setIsAllConversationsGroupExpanded] = useState(
    initialExpansionState.allConversationsGroupExpanded,
  );
  const [expandedTeamIds, setExpandedTeamIds] = useState<ReadonlySet<string>>(
    () => new Set(initialExpansionState.expandedTeamIds),
  );
  const sideConversationsByParent = useMemo(
    () => groupSideConversationsByParent(sessions),
    [sessions],
  );
  const seenSideIdsRef = useRef<Set<string> | null>(null);
  useEffect(() => {
    if (isLoadingSessions) {
      seenSideIdsRef.current = null;
      return undefined;
    }
    const currentSideIds = new Set<string>();
    const parentsToExpand: string[] = [];
    for (const [parentId, children] of sideConversationsByParent) {
      for (const child of children) {
        currentSideIds.add(child.id);
        if (seenSideIdsRef.current !== null && !seenSideIdsRef.current.has(child.id)) {
          parentsToExpand.push(parentId);
        }
      }
    }
    seenSideIdsRef.current = currentSideIds;
    if (parentsToExpand.length === 0) return undefined;
    let cancelled = false;
    queueMicrotask(() => {
      if (cancelled) return;
      setExpandedSessionIds((current) => {
        let next: Set<string> | null = null;
        for (const parentId of parentsToExpand) {
          if (current.has(parentId)) continue;
          next ??= new Set(current);
          next.add(parentId);
        }
        return next ?? current;
      });
    });
    return () => {
      cancelled = true;
    };
  }, [isLoadingSessions, sideConversationsByParent]);

  const lastExpansionInputsRef = useRef<{
    allConversations: boolean;
    collapsed: ReadonlySet<string>;
    expanded: ReadonlySet<string>;
    expandedSessionIds: ReadonlySet<string>;
    expandedTeamIds: ReadonlySet<string>;
    pinned: boolean;
    projects: boolean;
    teams: boolean;
  } | null>(null);
  const pendingStateRef = useRef<NavigatorExpansionState | null>(null);
  const hasPendingSaveRef = useRef(false);
  const saveTimerRef = useRef<number | null>(null);

  const flushPendingExpansionSave = useCallback((): void => {
    if (saveTimerRef.current !== null) {
      window.clearTimeout(saveTimerRef.current);
      saveTimerRef.current = null;
    }
    if (!hasPendingSaveRef.current || pendingStateRef.current === null) return;
    saveNavigatorExpansionState(pendingStateRef.current);
    hasPendingSaveRef.current = false;
  }, []);

  useEffect(() => {
    const previous = lastExpansionInputsRef.current;
    if (
      previous !== null
      && previous.allConversations === isAllConversationsGroupExpanded
      && previous.collapsed === projectExpansion.collapsed
      && previous.expanded === projectExpansion.expanded
      && previous.expandedSessionIds === expandedSessionIds
      && previous.expandedTeamIds === expandedTeamIds
      && previous.pinned === isPinnedGroupExpanded
      && previous.projects === isProjectsGroupExpanded
      && previous.teams === isTeamsGroupExpanded
    ) {
      return undefined;
    }

    lastExpansionInputsRef.current = {
      allConversations: isAllConversationsGroupExpanded,
      collapsed: projectExpansion.collapsed,
      expanded: projectExpansion.expanded,
      expandedSessionIds,
      expandedTeamIds,
      pinned: isPinnedGroupExpanded,
      projects: isProjectsGroupExpanded,
      teams: isTeamsGroupExpanded,
    };

    const nextState: NavigatorExpansionState = {
      allConversationsGroupExpanded: isAllConversationsGroupExpanded,
      collapsedProjectIds: [...projectExpansion.collapsed],
      expandedProjectIds: [...projectExpansion.expanded],
      expandedSessionIds: [...expandedSessionIds],
      expandedTeamIds: [...expandedTeamIds],
      pinnedGroupExpanded: isPinnedGroupExpanded,
      projectsGroupExpanded: isProjectsGroupExpanded,
      teamsGroupExpanded: isTeamsGroupExpanded,
    };
    pendingStateRef.current = nextState;

    if (previous === null) {
      return undefined;
    }

    hasPendingSaveRef.current = true;
    if (saveTimerRef.current !== null) {
      window.clearTimeout(saveTimerRef.current);
    }
    saveTimerRef.current = window.setTimeout(() => {
      saveTimerRef.current = null;
      flushPendingExpansionSave();
    }, NAVIGATOR_EXPANSION_SAVE_DEBOUNCE_MS);
    return undefined;
  }, [
    expandedSessionIds,
    expandedTeamIds,
    flushPendingExpansionSave,
    isAllConversationsGroupExpanded,
    isPinnedGroupExpanded,
    isProjectsGroupExpanded,
    isTeamsGroupExpanded,
    projectExpansion.collapsed,
    projectExpansion.expanded,
  ]);

  useEffect(() => {
    const handlePageHide = (): void => {
      flushPendingExpansionSave();
    };
    window.addEventListener("pagehide", handlePageHide);
    return () => {
      window.removeEventListener("pagehide", handlePageHide);
      flushPendingExpansionSave();
    };
  }, [flushPendingExpansionSave]);

  useEffect(() => {
    if (locateRequest === null || isLoadingSessions) return undefined;
    if (handledLocateRequestIdRef.current === locateRequest.requestId) return undefined;

    const currentSessions = sessionsRef.current;
    const locatedSession = locateRequest.kind === "session"
      ? currentSessions.find((session) => session.id === locateRequest.id)
      : undefined;
    if (locateRequest.kind === "session" && locatedSession === undefined) return undefined;
    handledLocateRequestIdRef.current = locateRequest.requestId;
    const locatedProjectId =
      locateRequest.kind === "project"
        ? locateRequest.id
        : locatedSession?.projectId ?? null;

    const targetKey = `${locateRequest.kind}:${locateRequest.id}`;
    let secondFrame = 0;
    let cancelled = false;
    queueMicrotask(() => {
      if (cancelled) return;
      if (locatedSession?.isPinned === true) {
        setIsPinnedGroupExpanded(true);
      } else if (locatedSession?.projectId === null) {
        setIsAllConversationsGroupExpanded(true);
      } else if (locatedProjectId !== null) {
        setIsProjectsGroupExpanded(true);
        setProjectExpansion((current) => {
          if (current.expanded.has(locatedProjectId) && !current.collapsed.has(locatedProjectId)) {
            return current;
          }
          const nextExpanded = new Set(current.expanded);
          nextExpanded.add(locatedProjectId);
          const nextCollapsed = new Set(current.collapsed);
          nextCollapsed.delete(locatedProjectId);
          return { ...current, expanded: nextExpanded, collapsed: nextCollapsed };
        });
      }
      const locatedParentId = locatedSession?.parentConversationId ?? null;
      if (locatedParentId !== null) {
        setExpandedSessionIds((current) =>
          new Set(current).add(locatedParentId),
        );
      } else if (locatedSession?.threadKind === "team_lead") {
        setExpandedSessionIds((current) =>
          new Set(current).add(locatedSession.id),
        );
      }
    });
    const firstFrame = window.requestAnimationFrame(() => {
      secondFrame = window.requestAnimationFrame(() => {
        const target = Array.from(
          bodyRef.current?.querySelectorAll<HTMLElement>("[data-navigator-key]") ?? [],
        ).find((element) => element.dataset.navigatorKey === targetKey);
        target?.scrollIntoView({ behavior: "smooth", block: "center" });
      });
    });

    return () => {
      cancelled = true;
      window.cancelAnimationFrame(firstFrame);
      window.cancelAnimationFrame(secondFrame);
    };
  }, [isLoadingSessions, locateRequest]);

  const toggleProjectExpansion = useCallback((projectId: string): void => {
    setProjectExpansion((current) => {
      const currentlyExpanded = computeIsProjectExpanded(
        current,
        projectId,
        activeProjectIdRef.current,
      );
      const nextExpanded = new Set(current.expanded);
      const nextCollapsed = new Set(current.collapsed);
      let nextSessionLimits = current.sessionLimits;
      if (currentlyExpanded) {
        nextExpanded.delete(projectId);
        nextCollapsed.add(projectId);
        if (current.sessionLimits[projectId] !== undefined && current.sessionLimits[projectId] !== 5) {
          nextSessionLimits = { ...current.sessionLimits, [projectId]: 5 };
        }
      } else {
        nextExpanded.add(projectId);
        nextCollapsed.delete(projectId);
      }
      return {
        expanded: nextExpanded,
        collapsed: nextCollapsed,
        sessionLimits: nextSessionLimits,
      };
    });
  }, []);

  const isProjectExpanded = useCallback((projectId: string): boolean => {
    return computeIsProjectExpanded(projectExpansion, projectId, activeProjectId);
  }, [activeProjectId, projectExpansion]);

  const toggleSessionExpansion = useCallback((sessionId: string): void => {
    setExpandedSessionIds((current) => {
      const next = new Set(current);
      if (next.has(sessionId)) next.delete(sessionId);
      else next.add(sessionId);
      return next;
    });
  }, []);

  const revealProject = useCallback((projectId: string | null): void => {
    if (projectId === null) {
      setIsAllConversationsGroupExpanded(true);
      return;
    }
    setIsProjectsGroupExpanded(true);
    setProjectExpansion((current) => {
      if (current.expanded.has(projectId) && !current.collapsed.has(projectId)) {
        return current;
      }
      const nextExpanded = new Set(current.expanded);
      nextExpanded.add(projectId);
      const nextCollapsed = new Set(current.collapsed);
      nextCollapsed.delete(projectId);
      return { ...current, expanded: nextExpanded, collapsed: nextCollapsed };
    });
  }, []);

  const toggleTeamExpansion = useCallback((instanceId: string): void => {
    setExpandedTeamIds((current) => {
      const next = new Set(current);
      if (next.has(instanceId)) next.delete(instanceId);
      else next.add(instanceId);
      return next;
    });
  }, []);

  const toggleGroup = useCallback((group: "projects" | "teams" | "pinned" | "all"): void => {
    if (group === "projects") setIsProjectsGroupExpanded((current) => !current);
    else if (group === "teams") setIsTeamsGroupExpanded((current) => !current);
    else if (group === "pinned") setIsPinnedGroupExpanded((current) => !current);
    else setIsAllConversationsGroupExpanded((current) => !current);
  }, []);

  const setAllExpanded = useCallback((
    expanded: boolean,
    projectIds: readonly string[],
    teamGroups: readonly TeamInstanceNavigatorGroup[],
  ): void => {
    setIsProjectsGroupExpanded(expanded);
    setIsTeamsGroupExpanded(expanded);
    setIsPinnedGroupExpanded(expanded);
    setIsAllConversationsGroupExpanded(expanded);
    setProjectExpansion((current) => ({
      expanded: new Set(expanded ? projectIds : []),
      collapsed: new Set(expanded ? [] : projectIds),
      sessionLimits: expanded ? current.sessionLimits : {},
    }));
    setExpandedSessionIds(new Set(expanded ? [
      ...sideConversationsByParent.keys(),
      ...teamGroups.flatMap((group) =>
        group.instance.scope === "conversation" && group.instance.sourceConversationId !== null
          ? [group.instance.sourceConversationId]
          : []),
    ] : []));
    setExpandedTeamIds(new Set(expanded ? teamGroups.map((group) => group.instance.id) : []));
  }, [sideConversationsByParent]);

  const showMoreProjectSessions = useCallback((projectId: string, limit: number): void => {
    setProjectExpansion((current) => ({
      ...current,
      sessionLimits: { ...current.sessionLimits, [projectId]: limit },
    }));
  }, []);

  return {
    bodyRef,
    projectSessionLimits: projectExpansion.sessionLimits,
    expandedSessionIds,
    expandedTeamIds,
    isProjectsGroupExpanded,
    isTeamsGroupExpanded,
    isPinnedGroupExpanded,
    isAllConversationsGroupExpanded,
    isProjectExpanded,
    toggleProjectExpansion,
    toggleSessionExpansion,
    toggleTeamExpansion,
    toggleGroup,
    setAllExpanded,
    revealProject,
    showMoreProjectSessions,
  };
}
