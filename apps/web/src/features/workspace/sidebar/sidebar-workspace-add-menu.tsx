import { IconButton, Menu, MenuContent, MenuItem, MenuSeparator, MenuTrigger, Spinner } from "@agent/ui";
import { FolderOpen, Globe2, MessageSquareText, Plus, Puzzle, SquareCheckBig, Terminal } from "lucide-react";
import type { MouseEvent, ReactElement } from "react";
import type { WorkspaceTabExtension } from "@/shared/extensions/index.js";

export function SidebarWorkspaceAddMenu({
  hasActiveBrowser,
  hasProject,
  canOpenGitReview,
  canOpenTerminal,
  canOpenBrowser,
  canCreateSideChat,
  extensionTabs,
  isCreatingChat,
  menuOpen,
  onMenuOpenChange,
  onNativeAddMenu,
  onOpenExtensionTab,
  onOpenGitReview,
  onOpenTerminal,
  onOpenBrowser,
  onOpenFiles,
  onCreateSideChat,
}: {
  hasActiveBrowser: boolean;
  hasProject: boolean;
  canOpenGitReview: boolean;
  canOpenTerminal: boolean;
  canOpenBrowser: boolean;
  canCreateSideChat: boolean;
  extensionTabs?: readonly WorkspaceTabExtension[] | undefined;
  isCreatingChat: boolean;
  menuOpen: boolean;
  onMenuOpenChange: (open: boolean) => void;
  onNativeAddMenu: (event: MouseEvent<HTMLButtonElement>) => void;
  onOpenExtensionTab?: ((tab: WorkspaceTabExtension) => void) | undefined;
  onOpenGitReview: () => void;
  onOpenTerminal: () => void;
  onOpenBrowser: () => void;
  onOpenFiles: () => void;
  onCreateSideChat: () => void;
}): ReactElement {
  return (
    <>
      {hasActiveBrowser ? (
        <IconButton
          className="right-sidebar-workspace__add"
          iconMotion="spin-cw"
          label="打开项目"
          size="toolbar"
          tooltip="新建标签"
          tooltipSide="bottom"
          variant="quiet"
          onClick={(event) => onNativeAddMenu(event)}
        >
          <Plus aria-hidden="true" size={16} />
        </IconButton>
      ) : (
        <Menu open={menuOpen} onOpenChange={onMenuOpenChange}>
          <MenuTrigger
            render={
              <IconButton
                className="right-sidebar-workspace__add"
                iconMotion="spin-cw"
                label="打开项目"
                size="toolbar"
                tooltip="新建标签"
                tooltipSide="bottom"
                variant="quiet"
              >
                <Plus aria-hidden="true" size={16} />
              </IconButton>
            }
          />
          <MenuContent
            align="start"
            className="right-sidebar-workspace__menu"
            side="bottom"
            sideOffset={5}
          >
          <MenuItem
            disabled={!canOpenGitReview}
            title={!hasProject ? "请先打开项目" : undefined}
            onClick={onOpenGitReview}
          >
            <SquareCheckBig aria-hidden="true" size={15} />
            审阅
          </MenuItem>
          <MenuItem
            disabled={!canOpenTerminal}
            title={!canOpenTerminal ? "请先打开可用的会话或项目" : undefined}
            onClick={() => {
              onOpenTerminal();
            }}
          >
            <Terminal aria-hidden="true" size={15} />
            终端
          </MenuItem>
          <MenuItem
            disabled={!canOpenBrowser}
            onClick={onOpenBrowser}
          >
            <Globe2 aria-hidden="true" size={15} />
            浏览器
          </MenuItem>
          <MenuItem
            onClick={onOpenFiles}
          >
            <FolderOpen aria-hidden="true" size={15} />
            文件
          </MenuItem>
          <MenuItem
            disabled={!canCreateSideChat || isCreatingChat}
            onClick={() => onCreateSideChat()}
          >
            {isCreatingChat ? (
              <Spinner aria-hidden="true" size={15} />
            ) : (
              <MessageSquareText aria-hidden="true" size={15} />
            )}
            子对话
          </MenuItem>
          {extensionTabs !== undefined && extensionTabs.length > 0 && onOpenExtensionTab !== undefined ? (
            <>
              <MenuSeparator />
              {extensionTabs.map((extensionTab) => (
                <MenuItem
                  key={extensionTab.id}
                  onClick={() => onOpenExtensionTab(extensionTab)}
                >
                  {extensionTab.icon ?? <Puzzle aria-hidden="true" size={15} />}
                  {extensionTab.title}
                </MenuItem>
              ))}
            </>
          ) : null}
          </MenuContent>
        </Menu>
      )}
    </>
  );
}
