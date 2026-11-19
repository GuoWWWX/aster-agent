import { X } from "lucide-react";
import type { ReactElement } from "react";
import { MenuItem, PointMenu } from "@/shared/ui/menu.js";
import type { SidebarTab, TabContextMenuState } from "./sidebar-workspace-types.js";

export function SidebarTabContextMenu({
  tabs,
  tabContextMenu,
  onClose,
  onDismiss,
}: {
  tabs: readonly SidebarTab[];
  tabContextMenu: TabContextMenuState | null;
  onClose: (tabs: SidebarTab[]) => void;
  onDismiss: () => void;
}): ReactElement {
  return (
    <PointMenu point={tabContextMenu} aria-label="标签操作" className="right-sidebar-workspace__context-menu" onDismiss={onDismiss}>
      {(menu) => <>
        <MenuItem onClick={() => onClose([menu.tab])}>
          <X aria-hidden="true" size={16} />
          关闭
        </MenuItem>
        <MenuItem
          disabled={tabs.length <= 1}
          onClick={() => onClose(tabs.filter((tab) => tab.id !== menu.tab.id))}
        >
          <X aria-hidden="true" size={16} />
          关闭其他
        </MenuItem>
        <MenuItem onClick={() => onClose([...tabs])}>
          <X aria-hidden="true" size={16} />
          关闭全部
        </MenuItem>
      </>}
    </PointMenu>
  );
}
