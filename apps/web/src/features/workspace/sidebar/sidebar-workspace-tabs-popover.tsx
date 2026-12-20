import { Popover, PopoverContent, PopoverTrigger, TooltipAnchor } from "@agent/ui";
import type { TeamInstanceView } from "@agent/protocol";
import { ChevronLeft, X } from "lucide-react";
import { useState, type ReactElement } from "react";
import { useWorkspaceTabExtensions } from "@/shared/extensions/index.js";
import { cn } from "@agent/ui";
import { useAgentDirectoryStore } from "../../../stores/agent-directory-store.js";
import type { ProjectSession } from "../../projects/sessions/project-session-model.js";
import {
  SidebarTabIcon,
  sidebarTabCategoryTag,
  sidebarTabSubtitle,
  sidebarTabTitle,
} from "./sidebar-tab-presentation.js";
import type { SidebarTab } from "./sidebar-workspace-types.js";

/** Renders the right-aligned chevron trigger and animated card dropdown for locating open sidebar tabs. */
export function SidebarWorkspaceTabsPopover({
  activeTabId,
  tabs,
  sessions,
  teamInstances,
  onActivate,
  onClose,
}: {
  activeTabId: string | null;
  tabs: readonly SidebarTab[];
  sessions: readonly ProjectSession[];
  teamInstances: readonly TeamInstanceView[];
  onActivate: (tab: SidebarTab) => void;
  onClose: (tab: SidebarTab) => void;
}): ReactElement {
  const [open, setOpen] = useState(false);
  const isOpen = open && tabs.length > 0;
  const agentProfiles = useAgentDirectoryStore((state) => state.agents);
  const extensionTabs = useWorkspaceTabExtensions();

  return (
    <Popover open={isOpen} onOpenChange={(nextOpen) => setOpen(nextOpen && tabs.length > 0)}>
      <TooltipAnchor
        content={tabs.length === 0 ? "暂无侧边标签" : "已打开标签"}
        delay={260}
        disabled={tabs.length === 0}
        open={isOpen ? false : undefined}
        side="bottom"
      >
        <PopoverTrigger
          render={
            <button
              aria-expanded={isOpen}
              aria-haspopup="dialog"
              aria-label="查看已打开侧边标签"
              className="right-sidebar-workspace__tabs-trigger"
              data-open={String(isOpen)}
              disabled={tabs.length === 0}
              type="button"
            >
              <ChevronLeft
                aria-hidden="true"
                className={cn(
                  "transition-transform duration-200 ease-[cubic-bezier(0.22,1,0.36,1)] motion-reduce:transition-none",
                  isOpen && "-rotate-90",
                )}
                size={16}
              />
            </button>
          }
        />
      </TooltipAnchor>
      <PopoverContent
        align="end"
        aria-label="已打开侧边标签"
        className="right-sidebar-workspace__tabs-popover"
        side="bottom"
        sideOffset={5}
      >
        <div className="right-sidebar-workspace__tabs-popover-header">
          <span>已打开标签</span>
          <span className="right-sidebar-workspace__tabs-popover-count">{tabs.length}</span>
        </div>
        <div className="right-sidebar-workspace__tabs-popover-list" role="list">
          {tabs.map((tab) => {
            const isActive = activeTabId === tab.id;
            const title = sidebarTabTitle(tab, agentProfiles, teamInstances, sessions);
            const categoryTag = sidebarTabCategoryTag(tab);
            const subtitle = sidebarTabSubtitle(tab);
            const tooltip = subtitle !== title && subtitle !== categoryTag
              ? `${title} · ${subtitle}`
              : title;
            return (
              <div
                className="right-sidebar-workspace__tab-card"
                data-active={String(isActive)}
                key={tab.id}
                role="listitem"
              >
                <button
                  className="right-sidebar-workspace__tab-card-select"
                  title={tooltip}
                  type="button"
                  onClick={() => {
                    onActivate(tab);
                    setOpen(false);
                  }}
                >
                  <span className="right-sidebar-workspace__tab-card-icon">
                    <SidebarTabIcon
                      agentProfiles={agentProfiles}
                      extensionTabs={extensionTabs}
                      size={14}
                      tab={tab}
                    />
                  </span>
                  <span className="right-sidebar-workspace__tab-card-title">{title}</span>
                  {categoryTag !== title ? (
                    <span className="right-sidebar-workspace__tab-card-tag">{categoryTag}</span>
                  ) : null}
                  {isActive ? <span aria-hidden="true" className="right-sidebar-workspace__tab-card-active-dot" /> : null}
                </button>
                <TooltipAnchor content="关闭标签" delay={260} side="bottom">
                  <button
                    aria-label={`关闭 ${title}`}
                    className="right-sidebar-workspace__tab-card-close"
                    type="button"
                    onClick={(event) => {
                      event.stopPropagation();
                      onClose(tab);
                      if (tabs.length <= 1) setOpen(false);
                    }}
                  >
                    <X aria-hidden="true" size={13} />
                  </button>
                </TooltipAnchor>
              </div>
            );
          })}
        </div>
      </PopoverContent>
    </Popover>
  );
}
