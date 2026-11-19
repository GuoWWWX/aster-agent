import { Menu, MenuContent, MenuItem, MenuTrigger } from "@/shared/ui/menu.js";
import { FolderOpen, Globe2, Plus, SquareCheckBig, SquarePen, Terminal } from "lucide-react";
import type { MouseEvent, ReactElement } from "react";
import { IconButton } from "@/shared/ui/icon-button.js";
import { Spinner } from "@/shared/ui/loading.js";

export function SidebarWorkspaceAddMenu({
  hasActiveBrowser,
  hasProject,
  canOpenGitReview,
  canOpenTerminal,
  canOpenBrowser,
  canCreateSideChat,
  isCreatingChat,
  menuOpen,
  onMenuOpenChange,
  onNativeAddMenu,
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
  isCreatingChat: boolean;
  menuOpen: boolean;
  onMenuOpenChange: (open: boolean) => void;
  onNativeAddMenu: (event: MouseEvent<HTMLButtonElement>) => void;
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
          label="打开项目"
          size="compact"
          onClick={(event) => onNativeAddMenu(event)}
        >
          <Plus aria-hidden="true" size={16} />
        </IconButton>
      ) : (
        <Menu open={menuOpen} onOpenChange={onMenuOpenChange}>
          <MenuTrigger render={<IconButton className="right-sidebar-workspace__add" label="打开项目" size="compact">
              <Plus aria-hidden="true" size={16} />
            </IconButton>} />
          <MenuContent
            align="end"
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
            title={!hasProject ? "请先打开项目" : undefined}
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
              <SquarePen aria-hidden="true" size={15} />
            )}
            侧边聊天
          </MenuItem>
          </MenuContent>
        </Menu>
      )}
    </>
  );
}
