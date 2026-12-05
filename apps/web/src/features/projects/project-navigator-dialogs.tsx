import type { ReactElement } from "react";
import type { AgentTeam, ProjectSummary } from "@agent/protocol";
import { NavigatorContextMenuView } from "./navigator-context-menu.js";
import { NavigatorManagementDialog } from "./navigator-management-dialog.js";
import type { useProjectNavigatorActions } from "./use-project-navigator-actions.js";

type NavigatorActionsController = ReturnType<typeof useProjectNavigatorActions>;

/** Hosts the navigator context menu and rename/create/edit/delete management dialogs. */
export function ProjectNavigatorDialogs({
  actions,
  canOpenDirectory,
  projects,
  teams,
}: {
  actions: NavigatorActionsController;
  canOpenDirectory: boolean;
  projects: readonly ProjectSummary[];
  teams: readonly AgentTeam[];
}): ReactElement {
  return (
    <>
      <NavigatorContextMenuView
        menu={actions.contextMenu}
        canCreateTeam={teams.length > 0}
        canOpenDirectory={canOpenDirectory}
        projectHasRunningSession={actions.contextMenuProjectHasRunningSession}
        onClose={actions.closeContextMenu}
        onCreateTeam={actions.handleCreateTeamFromMenu}
        onDeleteSession={actions.openDeleteSessionDialog}
        onDeleteTeamInstance={actions.openDeleteTeamDialog}
        onEditTeamInstance={actions.openEditTeamDialog}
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
