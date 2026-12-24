import {
  Archive,
  ArchiveRestore,
  Check,
  ChevronRight,
  Columns2,
  Copy,
  Eye,
  EyeOff,
  Folder,
  FolderInput,
  FolderOpen,
  MessageSquarePlus,
  MessageSquareText,
  Palette,
  Pencil,
  Pin,
  PinOff,
  Rows2,
  Settings2,
  Trash2,
  UsersRound,
} from "lucide-react";
import { useRef, useState, type ReactElement } from "react";
import {
  MenuCheckboxItem,
  MenuContent,
  MenuItem,
  MenuSeparator,
  MenuSubmenu,
  MenuSubmenuTrigger,
  PointMenu,
} from "@agent/ui";
import type { ProjectSummary, TeamInstanceView } from "@agent/protocol";
import { projectAccent } from "../../../components/layout/project-accent.js";
import { ProjectAccentMark } from "../../../components/layout/project-accent-mark.js";
import { useProjectAccentStore } from "../../../components/layout/project-accent-store.js";
import { isManagedTeamWorkItemSession } from "../sessions/conversation-mode.js";
import { isProjectSessionRunning as isSessionRunning, type ProjectSession } from "../sessions/project-session-model.js";
import type { NavigatorContextMenu, NavigatorMenuTarget } from "./navigator-types.js";
import { ProjectAccentColorPicker } from "../tree/project-accent-color-picker.js";

function ProjectColorSubmenu({
  activeAccent,
  customColor,
  onSelectColor,
}: {
  activeAccent: readonly [string, string] | null;
  customColor: string | undefined;
  onSelectColor: (color: string | null) => void;
}): ReactElement {
  const [open, setOpen] = useState(false);
  const interactionLockRef = useRef(false);

  return (
    <MenuSubmenu
      open={open}
      onOpenChange={(nextOpen, details) => {
        if (
          !nextOpen
          && interactionLockRef.current
          && details.reason !== "escape-key"
          && details.reason !== "outside-press"
        ) {
          details.cancel();
          return;
        }
        setOpen(nextOpen);
      }}
    >
      <MenuSubmenuTrigger
        className="project-navigator__color-submenu-trigger"
        closeDelay={180}
        delay={70}
      >
        <Palette aria-hidden="true" size={15} />
        <span>项目颜色</span>
        <span className="project-navigator__color-submenu-meta">
          {activeAccent === null ? null : (
            <ProjectAccentMark
              end={activeAccent[1]}
              size={11}
              start={activeAccent[0]}
            />
          )}
          <ChevronRight
            aria-hidden="true"
            className="project-navigator__color-submenu-chevron"
            size={13}
          />
        </span>
      </MenuSubmenuTrigger>
      <MenuContent
        align="start"
        alignOffset={-6}
        className="project-navigator__color-popover"
        side="right"
        sideOffset={6}
      >
        <ProjectAccentColorPicker
          activeAccent={activeAccent}
          customColor={customColor}
          onInteractionLockChange={(locked) => {
            interactionLockRef.current = locked;
          }}
          onSelectColor={onSelectColor}
        />
      </MenuContent>
    </MenuSubmenu>
  );
}

export function NavigatorContextMenuView({
  menu,
  canCreateTeam,
  canOpenDirectory,
  canSplitDown = true,
  canSplitRight = true,
  isCreatingSession = false,
  projects = [],
  onCreateSideSession,
  onCreateTeam,
  onOpenSessionInSplit,
  onProjectPathAction,
  projectHasRunningSession,
  onClose,
  onDeleteSession,
  onDeleteTeamInstance,
  onEditProject,
  onEditTeamInstance,
  onMoveSessionToProject,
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
  canSplitDown?: boolean;
  canSplitRight?: boolean;
  isCreatingSession?: boolean | undefined;
  projects?: readonly ProjectSummary[] | undefined;
  onCreateSideSession?: ((parentSessionId: string) => Promise<void> | void) | undefined;
  onCreateTeam: (target: NavigatorMenuTarget) => void;
  onOpenSessionInSplit?: ((sessionId: string, direction: "right" | "bottom") => void) | undefined;
  onProjectPathAction: (project: ProjectSummary, action: "copy" | "open") => void;
  projectHasRunningSession: boolean;
  onClose: () => void;
  onDeleteSession: (session: ProjectSession) => void;
  onDeleteTeamInstance: (instance: TeamInstanceView) => void;
  onEditProject?: ((project: ProjectSummary) => void) | undefined;
  onEditTeamInstance: (instance: TeamInstanceView) => void;
  onMoveSessionToProject?: ((session: ProjectSession, projectId: string | null) => void) | undefined;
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
  const accentOverrides = useProjectAccentStore((state) => state.overrides);
  const setProjectAccentColor = useProjectAccentStore((state) => state.setProjectAccentColor);

  return (
    <PointMenu point={menu} aria-label="导航操作" className="project-navigator__context-menu overflow-y-auto" onDismiss={onClose}>
      {({ target }) => {
  const sessionIsRunning = target.kind === "session" && (
    isSessionRunning(target.session)
  );
  const sessionIsManagedTeamWorkItem = target.kind === "session"
    && isManagedTeamWorkItemSession(target.session)
    && !target.session.isArchived;
  const projectCustomColor = target.kind === "project"
    ? accentOverrides[target.project.id]
    : undefined;
  const projectCurrentAccent = target.kind === "project"
    ? projectAccent(target.project, projects, projectCustomColor)
    : null;

        return <>
        {target.kind === "project" ? (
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
            {!target.session.isArchived
              && target.session.parentConversationId === null
              && !sessionIsManagedTeamWorkItem
              && onCreateSideSession !== undefined ? (
              <MenuItem
                disabled={isCreatingSession}
                onClick={() => {
                  onClose();
                  void onCreateSideSession(target.session.id);
                }}
              >
                <MessageSquarePlus aria-hidden="true" size={15} />
                创建子对话
              </MenuItem>
            ) : null}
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
            {onMoveSessionToProject !== undefined && target.session.parentConversationId === null ? (
              <MenuSubmenu>
                <MenuSubmenuTrigger
                  className="project-navigator__color-submenu-trigger"
                  closeDelay={180}
                  delay={70}
                  disabled={sessionIsRunning || sessionIsManagedTeamWorkItem || target.session.teamId !== null}
                  title={
                    sessionIsManagedTeamWorkItem
                      ? "团队执行对话保留所属项目的归属"
                      : target.session.teamId !== null
                        ? "团队对话不能直接移动项目"
                        : sessionIsRunning
                          ? "运行中的对话不能移动项目"
                          : undefined
                  }
                >
                  <FolderInput aria-hidden="true" size={15} />
                  <span>移动到项目</span>
                  <span className="project-navigator__color-submenu-meta">
                    <ChevronRight
                      aria-hidden="true"
                      className="project-navigator__color-submenu-chevron"
                      size={13}
                    />
                  </span>
                </MenuSubmenuTrigger>
                <MenuContent
                  align="start"
                  alignOffset={-6}
                  className="project-navigator__context-menu max-h-[280px] overflow-y-auto"
                  side="right"
                  sideOffset={6}
                >
                  {projects.map((project) => (
                    <MenuItem
                      key={project.id}
                      disabled={target.session.projectId === project.id}
                      onClick={() => {
                        onClose();
                        onMoveSessionToProject(target.session, project.id);
                      }}
                    >
                      <Folder aria-hidden="true" size={15} />
                      <span className="truncate">{project.name}</span>
                      {target.session.projectId === project.id ? (
                        <Check aria-hidden="true" className="ml-auto shrink-0" size={14} />
                      ) : null}
                    </MenuItem>
                  ))}
                  {projects.length > 0 ? (
                    <MenuSeparator className="project-navigator__context-menu-separator" />
                  ) : null}
                  <MenuItem
                    disabled={target.session.projectId === null}
                    onClick={() => {
                      onClose();
                      onMoveSessionToProject(target.session, null);
                    }}
                  >
                    <MessageSquareText aria-hidden="true" size={15} />
                    <span>移出项目（独立对话）</span>
                    {target.session.projectId === null ? (
                      <Check aria-hidden="true" className="ml-auto shrink-0" size={14} />
                    ) : null}
                  </MenuItem>
                </MenuContent>
              </MenuSubmenu>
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
            {!target.session.isArchived && onOpenSessionInSplit !== undefined ? (
              <>
                <MenuSeparator className="project-navigator__context-menu-separator" />
                <MenuItem
                  disabled={!canSplitRight}
                  onClick={() => {
                    onClose();
                    onOpenSessionInSplit(target.session.id, "right");
                  }}
                >
                  <Columns2 aria-hidden="true" size={15} />
                  向右分屏打开
                </MenuItem>
                <MenuItem
                  disabled={!canSplitDown}
                  onClick={() => {
                    onClose();
                    onOpenSessionInSplit(target.session.id, "bottom");
                  }}
                >
                  <Rows2 aria-hidden="true" size={15} />
                  向下分屏打开
                </MenuItem>
              </>
            ) : null}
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
            {onEditProject !== undefined ? (
              <MenuItem
                onClick={() => {
                  onClose();
                  onEditProject(target.project);
                }}
              >
                <Settings2 aria-hidden="true" size={15} />
                编辑项目
              </MenuItem>
            ) : null}
            <ProjectColorSubmenu
              activeAccent={projectCurrentAccent}
              customColor={projectCustomColor}
              key={target.project.id}
              onSelectColor={(color) => setProjectAccentColor(target.project.id, color)}
            />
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
