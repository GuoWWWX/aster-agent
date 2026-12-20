import type { ProjectSummary } from "@agent/protocol";
import { ClipboardCopy, Copy, FolderOpen, X } from "lucide-react";
import type { ReactElement } from "react";
import { MenuItem, MenuSeparator, PointMenu } from "@agent/ui";
import type { AgentClient } from "@agent/client";
import {
  copyPathWithToast,
  joinProjectAbsolutePath,
  resolveProjectRootPath,
  revealProjectPathWithToast,
} from "../previews/project-path-actions.js";
import type { SidebarTab, TabContextMenuState } from "./sidebar-workspace-types.js";

export function SidebarTabContextMenu({
  activeProject = null,
  agentClient,
  projects = [],
  tabs,
  tabContextMenu,
  onClose,
  onDismiss,
}: {
  activeProject?: ProjectSummary | null | undefined;
  agentClient?: AgentClient | undefined;
  projects?: readonly ProjectSummary[] | undefined;
  tabs: readonly SidebarTab[];
  tabContextMenu: TabContextMenuState | null;
  onClose: (tabs: SidebarTab[]) => void;
  onDismiss: () => void;
}): ReactElement {
  return (
    <PointMenu
      point={tabContextMenu}
      aria-label="标签操作"
      className="right-sidebar-workspace__context-menu app-context-menu"
      onDismiss={onDismiss}
    >
      {(menu) => {
        const fileTab = menu.tab.kind === "file" ? menu.tab : null;
        const configTab = menu.tab.kind === "configuration-file" ? menu.tab : null;
        const rootPath = fileTab === null
          ? null
          : resolveProjectRootPath(fileTab.projectId, projects, activeProject);
        const absolutePath = fileTab === null
          ? null
          : joinProjectAbsolutePath(rootPath, fileTab.path);

        return (
          <>
            {fileTab !== null ? (
              <>
                <MenuItem
                  onClick={() => {
                    onDismiss();
                    void copyPathWithToast(agentClient, fileTab.path, "相对路径");
                  }}
                >
                  <Copy aria-hidden="true" size={15} />
                  <span>复制相对路径</span>
                </MenuItem>
                <MenuItem
                  disabled={absolutePath === null}
                  onClick={() => {
                    onDismiss();
                    if (absolutePath !== null) {
                      void copyPathWithToast(agentClient, absolutePath, "绝对路径");
                    }
                  }}
                >
                  <ClipboardCopy aria-hidden="true" size={15} />
                  <span>复制绝对路径</span>
                </MenuItem>
                <MenuItem
                  disabled={agentClient === undefined}
                  onClick={() => {
                    onDismiss();
                    void revealProjectPathWithToast(agentClient, fileTab.projectId, fileTab.path);
                  }}
                >
                  <FolderOpen aria-hidden="true" size={15} />
                  <span>在资源管理器中打开</span>
                </MenuItem>
                <MenuSeparator />
              </>
            ) : configTab !== null ? (
              <>
                <MenuItem
                  onClick={() => {
                    onDismiss();
                    void copyPathWithToast(agentClient, configTab.path, "相对路径");
                  }}
                >
                  <Copy aria-hidden="true" size={15} />
                  <span>复制相对路径</span>
                </MenuItem>
                <MenuSeparator />
              </>
            ) : null}
            <MenuItem onClick={() => onClose([menu.tab])}>
              <X aria-hidden="true" size={15} />
              关闭
            </MenuItem>
            <MenuItem
              disabled={tabs.length <= 1}
              onClick={() => onClose(tabs.filter((tab) => tab.id !== menu.tab.id))}
            >
              <X aria-hidden="true" size={15} />
              关闭其他
            </MenuItem>
            <MenuItem onClick={() => onClose([...tabs])}>
              <X aria-hidden="true" size={15} />
              关闭全部
            </MenuItem>
          </>
        );
      }}
    </PointMenu>
  );
}
