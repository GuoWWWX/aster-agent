import { useState, type MouseEvent } from "react";
import type {
  AgentTeam,
  CreateTeamInstanceInput,
  ProjectSummary,
  TeamInstanceScope,
  TeamInstanceView,
} from "@agent/protocol";
import {
  isProjectSessionRunning as isSessionRunning,
  type ProjectSession,
} from "../sessions/project-session-model.js";
import type {
  NavigatorContextMenu,
  NavigatorDialog,
  NavigatorMenuTarget,
} from "./navigator-types.js";

/** Owns project navigator context menu, management dialogs, and async mutation handlers. */
export function useProjectNavigatorActions({
  sessions,
  teams,
  onCopyText,
  onCreateTeamInstance,
  onDeleteSession,
  onDeleteTeamInstance,
  onOpenProjectDirectory,
  onRemoveProject,
  onRenameProject,
  onRenameSession,
  onRenameTeamInstance,
  onSetProjectPinned,
  onSetProjectTeamsInNavigator,
  onSetSessionArchived,
  onSetSessionPinned,
  onSetTeamInstanceArchived,
}: {
  sessions: readonly ProjectSession[];
  teams: readonly AgentTeam[];
  onCopyText: (text: string) => Promise<void>;
  onCreateTeamInstance: (input: CreateTeamInstanceInput) => Promise<boolean>;
  onDeleteSession: (sessionId: string) => Promise<boolean>;
  onDeleteTeamInstance: (teamInstanceId: string) => Promise<boolean>;
  onOpenProjectDirectory?: ((projectId: string) => Promise<void>) | undefined;
  onRemoveProject: (projectId: string) => Promise<boolean>;
  onRenameProject: (projectId: string, name: string) => Promise<boolean>;
  onRenameSession: (sessionId: string, title: string) => Promise<boolean>;
  onRenameTeamInstance: (
    teamInstanceId: string,
    name: string,
    projectId?: string | null,
  ) => Promise<boolean>;
  onSetProjectPinned: (projectId: string, pinned: boolean) => Promise<boolean>;
  onSetProjectTeamsInNavigator: (
    projectId: string,
    showTeamsInNavigator: boolean,
  ) => Promise<boolean>;
  onSetSessionArchived: (sessionId: string, archived: boolean) => Promise<boolean>;
  onSetSessionPinned: (sessionId: string, pinned: boolean) => Promise<boolean>;
  onSetTeamInstanceArchived: (
    teamInstanceId: string,
    archived: boolean,
  ) => Promise<boolean>;
}) {
  const [contextMenu, setContextMenu] = useState<NavigatorContextMenu | null>(null);
  const [menuError, setMenuError] = useState<string | null>(null);
  const [dialog, setDialog] = useState<NavigatorDialog | null>(null);
  const [draftName, setDraftName] = useState("");
  const [draftProjectId, setDraftProjectId] = useState("");
  const [draftTeamId, setDraftTeamId] = useState(teams[0]?.id ?? "");
  const [isSubmitting, setIsSubmitting] = useState(false);

  const contextMenuProjectId = contextMenu?.target.kind === "project"
    ? contextMenu.target.project.id
    : null;
  const contextMenuProjectHasRunningSession = contextMenuProjectId !== null &&
    sessions.some((session) =>
      session.projectId === contextMenuProjectId && isSessionRunning(session),
    );

  function openContextMenu(
    event: MouseEvent,
    target: NavigatorMenuTarget,
  ): void {
    event.preventDefault();
    const bounds = event.type === "click" ? event.currentTarget.getBoundingClientRect() : null;
    setContextMenu({
      target,
      trigger: event.currentTarget,
      x: bounds?.left ?? event.clientX,
      y: bounds ? bounds.bottom + 4 : event.clientY,
    });
  }

  function openProjectActionsMenu(
    event: MouseEvent<HTMLButtonElement>,
    project: ProjectSummary,
  ): void {
    event.stopPropagation();
    const bounds = event.currentTarget.getBoundingClientRect();
    setContextMenu({
      target: { kind: "project", project },
      trigger: event.currentTarget,
      x: bounds.left,
      y: bounds.bottom + 4,
    });
  }

  function openRenameDialog(target: NavigatorMenuTarget): void {
    setContextMenu(null);
    setDraftName(target.kind === "project"
      ? target.project.name
      : target.kind === "session"
        ? target.session.title
        : target.instance.name);
    setDialog(
      target.kind === "project"
        ? { kind: "rename-project", project: target.project }
        : target.kind === "session"
          ? { kind: "rename-session", session: target.session }
          : { kind: "rename-team-instance", instance: target.instance },
    );
  }

  function openEditTeamDialog(instance: TeamInstanceView): void {
    setContextMenu(null);
    setDraftName(instance.name);
    setDraftProjectId(instance.projectId ?? "");
    setDialog({ instance, kind: "edit-team-instance" });
  }

  function openCreateTeamDialog(
    scope: TeamInstanceScope,
    projectId: string | null,
    sourceConversationId: string | null,
  ): void {
    const defaultTeam = teams.find((team) => team.enabled) ?? teams[0];
    if (defaultTeam === undefined) return;
    setDraftTeamId(defaultTeam.id);
    setDraftName("");
    setDraftProjectId(projectId ?? "");
    setDialog({
      kind: "create-team-instance",
      projectId,
      scope,
      sourceConversationId,
    });
  }

  function handleProjectPathAction(
    project: ProjectSummary,
    action: "copy" | "open",
  ): void {
    setContextMenu(null);
    setMenuError(null);
    void Promise.resolve().then(() => action === "copy"
      ? onCopyText(project.rootPath)
      : onOpenProjectDirectory?.(project.id),
    ).catch(() => setMenuError(
      action === "copy"
        ? "复制项目路径失败"
        : "无法打开项目目录，请确认目录存在并在桌面应用中重试",
    ));
  }

  async function submitDialog(): Promise<void> {
    if (dialog === null || isSubmitting) return;
    setIsSubmitting(true);
    let succeeded: boolean;
    if (dialog.kind === "rename-project") {
      succeeded = await onRenameProject(dialog.project.id, draftName.trim());
    } else if (dialog.kind === "rename-session") {
      succeeded = await onRenameSession(dialog.session.id, draftName.trim());
    } else if (dialog.kind === "rename-team-instance") {
      succeeded = await onRenameTeamInstance(
        dialog.instance.id,
        draftName.trim(),
      );
    } else if (dialog.kind === "edit-team-instance") {
      succeeded = await onRenameTeamInstance(
        dialog.instance.id,
        dialog.instance.name,
        draftProjectId.length === 0 ? null : draftProjectId,
      );
    } else if (dialog.kind === "create-team-instance") {
      const selectedProjectId = dialog.scope === "conversation"
        ? dialog.projectId
        : draftProjectId.length === 0 ? null : draftProjectId;
      const selectedScope = dialog.scope === "conversation"
        ? "conversation"
        : selectedProjectId === null ? "global" : "project";
      const input: CreateTeamInstanceInput = {
        scope: selectedScope,
        teamId: draftTeamId,
        ...(draftName.trim().length === 0 ? {} : { name: draftName.trim() }),
        ...(selectedProjectId === null ? {} : { projectId: selectedProjectId }),
        ...(dialog.sourceConversationId === null
          ? {}
          : { sourceConversationId: dialog.sourceConversationId }),
      };
      succeeded = await onCreateTeamInstance(input);
    } else if (dialog.kind === "remove-project") {
      succeeded = await onRemoveProject(dialog.project.id);
    } else if (dialog.kind === "delete-team-instance") {
      succeeded = await onDeleteTeamInstance(dialog.instance.id);
    } else {
      succeeded = await onDeleteSession(dialog.session.id);
    }
    setIsSubmitting(false);
    if (succeeded) setDialog(null);
  }

  return {
    contextMenu,
    contextMenuProjectHasRunningSession,
    dialog,
    draftName,
    draftProjectId,
    draftTeamId,
    isSubmitting,
    menuError,
    clearMenuError: () => setMenuError(null),
    closeContextMenu: () => setContextMenu(null),
    closeDialog: () => setDialog(null),
    openContextMenu,
    openCreateTeamDialog,
    openDeleteSessionDialog: (session: ProjectSession) => {
      setContextMenu(null);
      setDialog({ kind: "delete-session", session });
    },
    openDeleteTeamDialog: (instance: TeamInstanceView) => {
      setContextMenu(null);
      setDialog({ instance, kind: "delete-team-instance" });
    },
    openEditTeamDialog,
    openProjectActionsMenu,
    openRemoveProjectDialog: (project: ProjectSummary) => {
      setContextMenu(null);
      setDialog({ kind: "remove-project", project });
    },
    openRenameDialog,
    setDraftName,
    setDraftProjectId,
    setDraftTeamId,
    handleCreateTeamFromMenu: (target: NavigatorMenuTarget) => {
      setContextMenu(null);
      if (target.kind === "project") openCreateTeamDialog("project", target.project.id, null);
      if (target.kind === "session") {
        openCreateTeamDialog("conversation", target.session.projectId, target.session.id);
      }
    },
    handleProjectPathAction,
    handleSetProjectPinned: (project: ProjectSummary, pinned: boolean) => {
      setContextMenu(null);
      void onSetProjectPinned(project.id, pinned);
    },
    handleSetProjectTeamsInNavigator: (
      project: ProjectSummary,
      showTeamsInNavigator: boolean,
    ) => {
      setContextMenu(null);
      void onSetProjectTeamsInNavigator(project.id, showTeamsInNavigator);
    },
    handleSetSessionArchived: (session: ProjectSession, archived: boolean) => {
      setContextMenu(null);
      void onSetSessionArchived(session.id, archived);
    },
    handleSetSessionPinned: (session: ProjectSession, pinned: boolean) => {
      setContextMenu(null);
      void onSetSessionPinned(session.id, pinned);
    },
    handleSetTeamInstanceArchived: (instance: TeamInstanceView, archived: boolean) => {
      setContextMenu(null);
      void onSetTeamInstanceArchived(instance.id, archived);
    },
    submitDialog,
  };
}
