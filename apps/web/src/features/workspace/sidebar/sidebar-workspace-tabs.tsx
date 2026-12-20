import { X } from "lucide-react";
import { useEffect, useRef, type ReactElement, type MouseEvent } from "react";
import type { TeamInstanceView } from "@agent/protocol";
import { useWorkspaceTabExtensions } from "@/shared/extensions/index.js";
import { TooltipAnchor } from "@agent/ui";
import { beginWorkbenchDrag, clearActiveWorkbenchDrag } from "@/shared/ui/conversation-drag.js";
import { useTabReorder } from "@/shared/ui/use-tab-reorder.js";
import { useAgentDirectoryStore } from "../../../stores/agent-directory-store.js";
import { conversationIdentity } from "../../chat/session/conversation-identity.js";
import type { ProjectSession } from "../../projects/sessions/project-session-model.js";
import { buildSidebarTabRenderItems, type UiBrowserTabGroup } from "./browser-tab-groups.js";
import { scrollWorkspaceTabsOnWheel } from "./sidebar-tab-model.js";
import { BrowserControlPointer, useOperatingBrowserTab } from "./browser-tab-activity.js";
import "./browser-tab-groups.css";
import { SidebarTabIcon, sidebarTabTitle } from "./sidebar-tab-presentation.js";
import type { SidebarTab } from "./sidebar-workspace-types.js";

export function SidebarWorkspaceTabs({
  activeTabId,
  browserTabGroups = [],
  tabs,
  sessions,
  teamInstances,
  onActivate,
  onClose,
  onCloseGroup,
  onContextMenu,
  onMove,
  onToggleGroupCollapsed,
}: {
  activeTabId: string | null;
  browserTabGroups?: readonly UiBrowserTabGroup[];
  tabs: readonly SidebarTab[];
  sessions: readonly ProjectSession[];
  teamInstances: readonly TeamInstanceView[];
  onActivate: (tab: SidebarTab) => void;
  onClose: (tab: SidebarTab) => void;
  onCloseGroup?: (group: UiBrowserTabGroup, tabs: readonly SidebarTab[]) => void;
  onContextMenu: (tab: SidebarTab, event: MouseEvent<HTMLButtonElement>) => void;
  onMove: (source: string, target: string, side: "before" | "after") => void;
  onToggleGroupCollapsed?: (groupId: string) => void;
}): ReactElement {
  const agentProfiles = useAgentDirectoryStore(state => state.agents);
  const extensionTabs = useWorkspaceTabExtensions();
  const reorderTabProps = useTabReorder(onMove, {
    onDragEnd: clearActiveWorkbenchDrag,
    onDragStart: (id, event) => {
      const tab = tabs.find((candidate) => candidate.id === id);
      if (tab?.kind !== "chat") return;
      const identity = conversationIdentity(tab.session, agentProfiles, teamInstances, sessions);
      beginWorkbenchDrag(event.dataTransfer, {
        kind: "conversation",
        tabId: tab.session.id,
        title: identity.title,
        conversation: {
          id: tab.session.id,
          projectId: tab.session.projectId,
          teamId: tab.session.teamId,
          threadKind: tab.session.threadKind,
          title: identity.title,
        },
      });
    },
  });
  const workspaceTabsRef = useRef<HTMLDivElement | null>(null);
  useEffect(() => {
    const workspaceTabs = workspaceTabsRef.current;
    if (workspaceTabs === null) return;

    const handleWheel = (event: WheelEvent) => {
      scrollWorkspaceTabsOnWheel(workspaceTabs, event);
    };
    workspaceTabs.addEventListener("wheel", handleWheel, { passive: false });
    return () => workspaceTabs.removeEventListener("wheel", handleWheel);
  }, []);

  useEffect(() => {
    const workspaceTabs = workspaceTabsRef.current;
    if (workspaceTabs === null || activeTabId === null) return;
    const escapedId = typeof CSS !== "undefined" && typeof CSS.escape === "function"
      ? CSS.escape(activeTabId)
      : activeTabId.replace(/["\\]/g, "\\$&");
    const tabElement = workspaceTabs.querySelector<HTMLElement>(`[data-sidebar-tab-id="${escapedId}"]`);
    if (tabElement !== null && typeof tabElement.scrollIntoView === "function") {
      tabElement.scrollIntoView({ block: "nearest", inline: "nearest", behavior: "smooth" });
    }
  }, [activeTabId, tabs.length]);

  const operatingId = useOperatingBrowserTab();
  const renderItems = buildSidebarTabRenderItems(tabs, browserTabGroups);

  const renderTabShell = (tab: SidebarTab, group?: UiBrowserTabGroup): ReactElement => {
    const displayTitle = sidebarTabTitle(tab, agentProfiles, teamInstances, sessions);
    const label = tab.kind === "managed-browser" && tab.session?.sessionId === operatingId
      ? `${tab.name} · AI 正在操作` : tab.name;
    return (
      <div
        className="right-sidebar-workspace__tab-shell reorderable-tab"
        {...reorderTabProps.tabProps(tab.id)}
        data-active={String(activeTabId === tab.id)}
        data-group-color={group?.color}
        data-sidebar-tab-id={tab.id}
        key={tab.id}
      >
        <TooltipAnchor content={tab.kind === "file" || tab.kind === "configuration-file" ? tab.path : label} delay={300} interactive side="bottom">
          <button
            aria-label={label}
            aria-selected={activeTabId === tab.id}
            className="right-sidebar-workspace__tab"
            role="tab"
            type="button"
            onClick={(event) => {
              if (event.button !== 0) return;
              onActivate(tab);
            }}
            onContextMenu={(event) => {
              event.preventDefault();
              onContextMenu(tab, event);
            }}
          >
            <SidebarTabIcon
              agentProfiles={agentProfiles}
              extensionTabs={extensionTabs}
              size={14}
              tab={tab}
            />
            <span>{displayTitle}</span>
            {tab.kind === "managed-browser" && tab.background === true ? <small className="shrink-0 text-[length:var(--app-font-size-caption)] text-[var(--app-muted-foreground)]">后台</small> : null}
          </button>
        </TooltipAnchor>
        <TooltipAnchor content="关闭标签" delay={260} side="bottom">
          <button
            aria-label={`关闭 ${tab.name}`}
            className="right-sidebar-workspace__tab-close"
            type="button"
            onClick={(event) => {
              event.stopPropagation();
              onClose(tab);
            }}
          >
            <X aria-hidden="true" size={12} />
          </button>
        </TooltipAnchor>
      </div>
    );
  };

  return (
    <div
      aria-label="已打开文件和子对话"
      className="right-sidebar-workspace__tabs"
      {...reorderTabProps.listProps}
      ref={workspaceTabsRef}
      role="tablist"
    >
      {renderItems.map((item) => {
        if (item.kind === "tab") return renderTabShell(item.tab);
        const { group, tabs: groupTabs } = item;
        const groupLabel = group.title.trim() || "分组";
        const controlled = group.collapsed && groupTabs.find(tab => tab.kind === "managed-browser" && tab.session?.sessionId === operatingId);
        const summary = controlled ? `${groupLabel} · AI 正在操作 ${controlled.name}` : groupLabel;
        const hasActiveTab = groupTabs.some((candidate) => candidate.id === activeTabId);
        return (
          <div
            className="right-sidebar-workspace__tab-group"
            data-collapsed={String(group.collapsed)}
            data-group-color={group.color}
            data-has-active={String(hasActiveTab)}
            key={`group:${group.groupId}`}
          >
            <div className="right-sidebar-workspace__tab-group-header">
              <TooltipAnchor content={`${summary} (${groupTabs.length})`} delay={300} side="bottom">
                <button
                  aria-expanded={!group.collapsed}
                  aria-label={`${group.collapsed ? "展开" : "折叠"}标签组 ${summary}`}
                  className="right-sidebar-workspace__tab-group-pill"
                  type="button"
                  onClick={() => onToggleGroupCollapsed?.(group.groupId)}
                >
                  {group.collapsed ? (
                    <span className="inline-flex size-3.5 shrink-0 items-center justify-center">
                      {controlled ? <BrowserControlPointer /> : <span aria-hidden="true" className="right-sidebar-workspace__tab-group-dot" />}
                    </span>
                  ) : <span aria-hidden="true" className="right-sidebar-workspace__tab-group-dot" />}
                  <span className="right-sidebar-workspace__tab-group-title">{groupLabel}</span>
                  {group.collapsed ? <span className="right-sidebar-workspace__tab-group-count">{groupTabs.length}</span> : null}
                </button>
              </TooltipAnchor>
              {onCloseGroup === undefined ? null : (
                <TooltipAnchor content="关闭整组标签" delay={260} side="bottom">
                  <button
                    aria-label={`关闭标签组 ${groupLabel}`}
                    className="right-sidebar-workspace__tab-group-close"
                    type="button"
                    onClick={(event) => {
                      event.stopPropagation();
                      onCloseGroup(group, groupTabs);
                    }}
                  >
                    <X aria-hidden="true" size={12} />
                  </button>
                </TooltipAnchor>
              )}
            </div>
            {group.collapsed ? null : groupTabs.map((tab) => renderTabShell(tab, group))}
          </div>
        );
      })}
    </div>
  );
}
