import {
  Archive,
  ArchiveRestore,
  Copy,
  Eye,
  EyeOff,
  FolderOpen,
  Pencil,
  Pin,
  PinOff,
  Settings2,
  Trash2,
  UsersRound,
} from "lucide-react";
import type { ReactElement } from "react";
import { MenuCheckboxItem, MenuItem, MenuSeparator, PointMenu } from "@agent/ui";
import type { ProjectSummary, TeamInstanceView } from "@agent/protocol";
import { isManagedTeamWorkItemSession } from "./conversation-mode.js";
import { isProjectSessionRunning as isSessionRunning, type ProjectSession } from "./project-session-model.js";
import type { NavigatorContextMenu, NavigatorMenuTarget } from "./navigator-types.js";

export function NavigatorContextMenuView({
  menu,
  canCreateTeam,
  canOpenDirectory,
  onCreateTeam,
  onProjectPathAction,
  projectHasRunningSession,
  onClose,
  onDeleteSession,
  onDeleteTeamInstance,
  onEditTeamInstance,
  onRemoveProject,
  onRename,
  onSetArchived,
  onSetPinned,
  onSetProjectPinned,
  onSetProjectTeamsInNavigator,
  onSetTeamInstanceArchived,
}: {
  menu: NavigatorContextMenu | null;
  canCreateTeam: boolean;
  canOpenDirectory: boolean;
  onCreateTeam: (target: NavigatorMenuTarget) => void;
  onProjectPathAction: (project: ProjectSummary, action: "copy" | "open") => void;
  projectHasRunningSession: boolean;
  onClose: () => void;
  onDeleteSession: (session: ProjectSession) => void;
  onDeleteTeamInstance: (instance: TeamInstanceView) => void;
  onEditTeamInstance: (instance: TeamInstanceView) => void;
  onRemoveProject: (project: ProjectSummary) => void;
  onRename: (target: NavigatorMenuTarget) => void;
  onSetArchived: (session: ProjectSession, archived: boolean) => void;
  onSetPinned: (session: ProjectSession, pinned: boolean) => void;
  onSetProjectPinned: (project: ProjectSummary, pinned: boolean) => void;
  onSetProjectTeamsInNavigator: (
    project: ProjectSummary,
    showTeamsInNavigator: boolean,
  ) => void;
  onSetTeamInstanceArchived: (instance: TeamInstanceView, archived: boolean) => void;
}): ReactElement {
  return (
    <PointMenu point={menu} aria-label="导航操作" className="project-navigator__context-menu overflow-y-auto" onDismiss={onClose}>
      {({ target }) => {
  const sessionIsRunning = target.kind === "session" && (
    isSessionRunning(target.session)
  );
  const sessionIsManagedTeamWorkItem = target.kind === "session"
    && isManagedTeamWorkItemSession(target.session)
    && !target.session.isArchived;

        return <>
        {target.kind !== "team-instance" && (target.kind === "project" || (target.session.parentConversationId === null && !target.session.isArchived && !isManagedTeamWorkItemSession(target.session))) ? (
          <MenuItem disabled={!canCreateTeam}
            title={!canCreateTeam ? "请先在设置中配置团队模板" : undefined}
            onClick={() => onCreateTeam(target)}>
            <UsersRound aria-hidden="true" size={15} />创建团队
          </MenuItem>
        ) : null}
        {target.kind === "team-instance" ? (
          <>
            <MenuItem onClick={() => onRename(target)}>
              <Pencil aria-hidden="true" size={15} />
              重命名团队
            </MenuItem>
            <MenuItem
              disabled={target.instance.scope === "conversation"}
              title={target.instance.scope === "conversation"
                ? "对话团队保留原对话的项目归属"
                : undefined}
              onClick={() => onEditTeamInstance(target.instance)}
            >
              <Settings2 aria-hidden="true" size={15} />
              编辑团队
            </MenuItem>
            <MenuItem
              onClick={() => onSetTeamInstanceArchived(target.instance, true)}
            >
              <Archive aria-hidden="true" size={15} />
              归档团队
            </MenuItem>
            <MenuSeparator className="project-navigator__context-menu-separator" />
            <MenuItem
              className="project-navigator__context-menu-danger"
              onClick={() => onDeleteTeamInstance(target.instance)}
            >
              <Trash2 aria-hidden="true" size={15} />
              删除团队
            </MenuItem>
          </>
        ) : target.kind === "session" ? (
          <>
            <MenuItem onClick={() => onRename(target)}>
              <Pencil aria-hidden="true" size={15} />
              重命名
            </MenuItem>
            {target.session.parentConversationId === null ? (
              <MenuItem
                onClick={() => onSetPinned(target.session, !target.session.isPinned)}
              >
                {target.session.isPinned ? (
                  <PinOff aria-hidden="true" size={15} />
                ) : (
                  <Pin aria-hidden="true" size={15} />
                )}
                {target.session.isPinned ? "取消置顶" : "置顶"}
              </MenuItem>
            ) : null}
            <MenuItem
              disabled={sessionIsRunning || sessionIsManagedTeamWorkItem}
              title={sessionIsManagedTeamWorkItem
                ? "团队执行对话由 WorkItem 生命周期保留"
                : sessionIsRunning ? "运行中的对话不能归档" : undefined}
              onClick={() =>
                onSetArchived(target.session, !target.session.isArchived)
              }
            >
              {target.session.isArchived ? (
                <ArchiveRestore aria-hidden="true" size={15} />
              ) : (
                <Archive aria-hidden="true" size={15} />
              )}
              {target.session.isArchived ? "取消归档" : "归档"}
            </MenuItem>
            <MenuSeparator className="project-navigator__context-menu-separator" />
            <MenuItem
              className="project-navigator__context-menu-danger"
              disabled={sessionIsRunning || sessionIsManagedTeamWorkItem}
              title={sessionIsManagedTeamWorkItem
                ? "团队执行对话由 WorkItem 生命周期保留"
                : sessionIsRunning ? "运行中的对话不能删除" : undefined}
              onClick={() => onDeleteSession(target.session)}
            >
              <Trash2 aria-hidden="true" size={15} />
              删除对话
            </MenuItem>
          </>
        ) : (
          <>
            <MenuItem
              onClick={() => onSetProjectPinned(target.project, target.project.isPinned !== true)}
            >
              {target.project.isPinned === true ? (
                <PinOff aria-hidden="true" size={15} />
              ) : (
                <Pin aria-hidden="true" size={15} />
              )}
              {target.project.isPinned === true ? "取消置顶项目" : "置顶项目"}
            </MenuItem>
            <MenuItem onClick={() => onRename(target)}>
              <Pencil aria-hidden="true" size={15} />
              重命名
            </MenuItem>
            <MenuCheckboxItem
              checked={target.project.showTeamsInNavigator === true}
              onClick={() => onSetProjectTeamsInNavigator(
                target.project,
                target.project.showTeamsInNavigator !== true,
              )}
            >
              {target.project.showTeamsInNavigator === true ? (
                <Eye aria-hidden="true" size={15} />
              ) : (
                <EyeOff aria-hidden="true" size={15} />
              )}
              在项目中显示团队
            </MenuCheckboxItem>
            <MenuSeparator className="project-navigator__context-menu-separator" />
            <MenuItem onClick={() => onProjectPathAction(target.project, "copy")}>
              <Copy aria-hidden="true" size={15} />复制项目路径
            </MenuItem>
            <MenuItem disabled={!canOpenDirectory} onClick={() => onProjectPathAction(target.project, "open")}>
              <FolderOpen aria-hidden="true" size={15} />在资源管理器打开
            </MenuItem>
            <MenuSeparator className="project-navigator__context-menu-separator" />
            <MenuItem
              className="project-navigator__context-menu-danger"
              disabled={projectHasRunningSession}
              title={projectHasRunningSession ? "项目中有正在运行的对话" : undefined}
              onClick={() => onRemoveProject(target.project)}
            >
              <Trash2 aria-hidden="true" size={15} />
              移除项目
            </MenuItem>
          </>
        )}
        </>;
      }}
    </PointMenu>
  );
}
