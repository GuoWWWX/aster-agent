import type { ReactElement } from "react";
import type { AgentTeam, ProjectSummary } from "@agent/protocol";
import type { ProjectSession } from "../sessions/project-session-model.js";
import { NavigatorContextMenuView } from "./navigator-context-menu.js";
import { NavigatorManagementDialog } from "./navigator-management-dialog.js";
import type { useProjectNavigatorActions } from "./use-project-navigator-actions.js";

type NavigatorActionsController = ReturnType<typeof useProjectNavigatorActions>;

/** Hosts the navigator context menu and rename/create/edit/delete management dialogs. */
export function ProjectNavigatorDialogs({
  actions,
  canOpenDirectory,
  canSplitDown,
  canSplitRight,
  isCreatingSession = false,
  onCreateSideSession,
  onEditProject,
  onMoveSessionToProject,
  onOpenSessionInSplit,
  projects,
  teams,
}: {
  actions: NavigatorActionsController;
  canOpenDirectory: boolean;
  canSplitDown?: boolean | undefined;
  canSplitRight?: boolean | undefined;
  isCreatingSession?: boolean | undefined;
  onCreateSideSession?: ((parentSessionId: string) => Promise<void> | void) | undefined;
  onEditProject?: ((project: ProjectSummary) => void) | undefined;
  onMoveSessionToProject?: ((session: ProjectSession, projectId: string | null) => void) | undefined;
  onOpenSessionInSplit?: ((sessionId: string, direction: "right" | "bottom") => void) | undefined;
  projects: readonly ProjectSummary[];
  teams: readonly AgentTeam[];
}): ReactElement {
  return (
    <>
      <NavigatorContextMenuView
        menu={actions.contextMenu}
        canCreateTeam={teams.length > 0}
        canOpenDirectory={canOpenDirectory}
        isCreatingSession={isCreatingSession}
        {...(canSplitDown === undefined ? {} : { canSplitDown })}
        {...(canSplitRight === undefined ? {} : { canSplitRight })}
        projects={projects}
        onCreateSideSession={onCreateSideSession}
        onOpenSessionInSplit={onOpenSessionInSplit}
        projectHasRunningSession={actions.contextMenuProjectHasRunningSession}
        onClose={actions.closeContextMenu}
        onCreateTeam={actions.handleCreateTeamFromMenu}
        onDeleteSession={actions.openDeleteSessionDialog}
        onDeleteTeamInstance={actions.openDeleteTeamDialog}
        onEditProject={onEditProject}
        onEditTeamInstance={actions.openEditTeamDialog}
        onMoveSessionToProject={onMoveSessionToProject}
        onProjectPathAction={actions.handleProjectPathAction}
        onRemoveProject={actions.openRemoveProjectDialog}
        onRename={actions.openRenameDialog}
        onSetArchived={actions.handleSetSessionArchived}
        onSetPinned={actions.handleSetSessionPinned}
        onSetProjectPinned={actions.handleSetProjectPinned}
        onSetProjectTeamsInNavigator={actions.handleSetProjectTeamsInNavigator}
        onSetTeamInstanceArchived={actions.handleSetTeamInstanceArchived}
      />
      <NavigatorManagementDialog
        dialog={actions.dialog}
        draftName={actions.draftName}
        draftProjectId={actions.draftProjectId}
        draftTeamId={actions.draftTeamId}
        isSubmitting={actions.isSubmitting}
        projects={projects}
        teams={teams}
        onCancel={actions.closeDialog}
        onDraftNameChange={actions.setDraftName}
        onDraftProjectIdChange={actions.setDraftProjectId}
        onDraftTeamIdChange={actions.setDraftTeamId}
        onSubmit={() => void actions.submitDialog()}
      />
    </>
  );
}
