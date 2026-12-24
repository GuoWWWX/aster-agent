import { useCallback, type DragEvent } from "react";
import { useChatCallback } from "../../chat/session/use-chat-callback.js";
import type { ProjectSummary, TeamInstanceView } from "@agent/protocol";
import type { ProjectSession } from "../sessions/project-session-model.js";
import type { NavigatorDragItem, NavigatorDropIndicator, NavigatorSortOption } from "./navigator-types.js";
import { useNavigatorDrag } from "./use-navigator-drag.js";

export type ProjectNavigatorRowDragProps = {
  draggable: boolean;
  "data-dragging": boolean;
  "data-drop-project": true | undefined;
  "data-drop-position": "after" | "before" | undefined;
  onDragEnd: () => void;
  onDragOver: (event: DragEvent<HTMLElement>) => void;
  onDragStart: (event: DragEvent<HTMLElement>) => void;
  onDrop: (event: DragEvent<HTMLElement>) => void;
};

export type ProjectNavigatorItemDragProps = {
  draggable: boolean;
  dragging: boolean;
  dropPosition: "after" | "before" | null;
  onDragEnd: () => void;
  onDragOver: (event: DragEvent<HTMLDivElement>) => void;
  onDragStart: (event: DragEvent<HTMLDivElement>) => void;
  onDrop: (event: DragEvent<HTMLDivElement>) => void;
};

export type ProjectNavigatorTeamDragProps = {
  draggable: boolean;
  dragging: boolean;
  dropPosition: "after" | "before" | null;
  onDragEnd: () => void;
  onDragOver: (event: DragEvent<HTMLDivElement>) => void;
  onDragStart: (event: DragEvent<HTMLButtonElement>) => void;
  onDrop: (event: DragEvent<HTMLDivElement>) => void;
};

export type ProjectNavigatorDndController = {
  dragItem: NavigatorDragItem | null;
  dropIndicator: NavigatorDropIndicator | null;
  dropProjectId: string | null | undefined;
  getAllConversationsHeaderDropProps: () => {
    "data-drop-project": true | undefined;
    onDragOver: (event: DragEvent<HTMLElement>) => void;
    onDrop: (event: DragEvent<HTMLElement>) => void;
  };
  getProjectRowDragProps: (
    project: ProjectSummary,
    projectGroupIds: readonly string[],
  ) => ProjectNavigatorRowDragProps;
  getSessionDragProps: (
    session: ProjectSession,
    groupKey: string,
    groupIds: readonly string[],
    requireMultiple?: boolean,
  ) => ProjectNavigatorItemDragProps;
  getTeamDragProps: (
    instance: TeamInstanceView,
    groupIds: readonly string[],
  ) => ProjectNavigatorTeamDragProps;
};

/** Adapts low-level navigator drag state into typed drag/drop props for projects, conversations, and teams. */
export function useProjectNavigatorDnd({
  normalizedQuery,
  sortOption,
  sessions,
  onReorderProjects,
  onReorderSessions,
  onReorderTeamInstances,
  onSetSessionProject,
  onSessionMoved,
}: {
  normalizedQuery: string;
  sortOption: NavigatorSortOption;
  sessions: readonly ProjectSession[];
  onReorderProjects: (projectIds: string[]) => Promise<boolean>;
  onReorderSessions: (sessionIds: string[]) => Promise<boolean>;
  onReorderTeamInstances: (instanceIds: string[]) => Promise<boolean>;
  onSetSessionProject: (sessionId: string, projectId: string | null) => Promise<boolean>;
  onSessionMoved: (projectId: string | null) => void;
}): ProjectNavigatorDndController {
  const canReorder = sortOption === "custom" && normalizedQuery.length === 0;

  const {
    dragItem,
    dropIndicator,
    dropProjectId,
    startDrag,
    updateDropIndicator,
    finishDrag,
    updateProjectDrop,
    moveSessionToProject,
    dropItem,
  } = useNavigatorDrag({
    canReorder,
    normalizedQuery,
    sessions,
    onSetSessionProject,
    onReorderProjects,
    onReorderSessions,
    onReorderTeamInstances,
    onSessionMoved,
  });

  function getProjectRowDragProps(
    project: ProjectSummary,
    projectGroupIds: readonly string[],
  ): ProjectNavigatorRowDragProps {
    const projectGroupKey = `project:${project.isPinned === true ? "pinned" : "regular"}`;
    return {
      draggable: canReorder && projectGroupIds.length > 1,
      "data-dragging": dragItem?.kind === "project" && dragItem.id === project.id,
      "data-drop-project": dropProjectId === project.id || undefined,
      "data-drop-position":
        dropIndicator?.kind === "project" && dropIndicator.id === project.id
          ? dropIndicator.position
          : undefined,
      onDragEnd: finishDrag,
      onDragOver: (event) => {
        if (updateProjectDrop(event, project.id)) return;
        updateDropIndicator(event, {
          groupKey: projectGroupKey,
          id: project.id,
          kind: "project",
        });
      },
      onDragStart: (event) => startDrag(event, {
        groupKey: projectGroupKey,
        id: project.id,
        kind: "project",
      }, ".project-navigator__project-actions"),
      onDrop: (event) => {
        if (moveSessionToProject(event, project.id)) return;
        dropItem(event, {
          groupKey: projectGroupKey,
          id: project.id,
          kind: "project",
        }, projectGroupIds);
      },
    };
  }

  // Row presentation depends on drag state, while callbacks must see the
  // latest committed project, sort order and conversation list at drop time.
  const endSessionDrag = useChatCallback(finishDrag);
  const moveSessionDrag = useChatCallback(updateDropIndicator);
  const startSessionDrag = useChatCallback(startDrag);
  const dropSession = useChatCallback(dropItem);
  const getSessionDragProps = useCallback((
    session: ProjectSession,
    groupKey: string,
    groupIds: readonly string[],
  ): ProjectNavigatorItemDragProps => {
    return {
      draggable: !session.isArchived,
      dragging: dragItem?.kind === "session" && dragItem.id === session.id,
      dropPosition:
        dropIndicator?.kind === "session" && dropIndicator.id === session.id
          ? dropIndicator.position
          : null,
      onDragEnd: endSessionDrag,
      onDragOver: (event) => moveSessionDrag(event, {
        groupKey,
        id: session.id,
        kind: "session",
      }),
      onDragStart: (event) => startSessionDrag(event, {
        groupKey,
        id: session.id,
        kind: "session",
      }, ".project-navigator__session-actions"),
      onDrop: (event) => dropSession(event, {
        groupKey,
        id: session.id,
        kind: "session",
      }, groupIds),
    };
  }, [dragItem, dropIndicator, endSessionDrag, moveSessionDrag, startSessionDrag, dropSession]);

  function getTeamDragProps(
    instance: TeamInstanceView,
    groupIds: readonly string[],
  ): ProjectNavigatorTeamDragProps {
    return {
      draggable: !instance.isArchived,
      dragging: dragItem?.kind === "team-instance" && dragItem.id === instance.id,
      dropPosition:
        dropIndicator?.kind === "team-instance" && dropIndicator.id === instance.id
          ? dropIndicator.position
          : null,
      onDragEnd: finishDrag,
      onDragOver: (event) => updateDropIndicator(event, {
        groupKey: "team-instance:primary",
        id: instance.id,
        kind: "team-instance",
      }),
      onDragStart: (event) => startDrag(event, {
        groupKey: "team-instance:primary",
        id: instance.id,
        kind: "team-instance",
        label: `${instance.name} · 群聊`,
      }, ".project-navigator__session-actions"),
      onDrop: (event) => dropItem(event, {
        groupKey: "team-instance:primary",
        id: instance.id,
        kind: "team-instance",
      }, groupIds),
    };
  }

  function getAllConversationsHeaderDropProps(): {
    "data-drop-project": true | undefined;
    onDragOver: (event: DragEvent<HTMLElement>) => void;
    onDrop: (event: DragEvent<HTMLElement>) => void;
  } {
    return {
      "data-drop-project": dropProjectId === null || undefined,
      onDragOver: (event) => {
        updateProjectDrop(event, null);
      },
      onDrop: (event) => {
        moveSessionToProject(event, null);
      },
    };
  }

  return {
    dragItem,
    dropIndicator,
    dropProjectId,
    getAllConversationsHeaderDropProps,
    getProjectRowDragProps,
    getSessionDragProps,
    getTeamDragProps,
  };
}
