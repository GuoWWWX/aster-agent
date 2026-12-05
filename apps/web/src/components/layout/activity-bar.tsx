import {
  ArrowDownToLine,
  CalendarClock,
  MessageSquareText,
  Moon,
  PanelsTopLeft,
  Puzzle,
  Search,
  Settings,
  Sun,
  type LucideIcon,
} from "lucide-react";
import type { ReactElement } from "react";

import { IconButton, type IconButtonMotion, TooltipSideContext, cn } from "@agent/ui";
import { useAppUpdate } from "../../features/updates/use-app-update.js";
import type { AgentClient } from "../../runtime/index.js";
import { useActiveThemeExtension } from "../../shared/extensions/index.js";
import { useWorkbenchUiStore, type ActivityView } from "../../stores/workbench-ui-store.js";

type ActivityItem = {
  icon: LucideIcon;
  iconMotion: IconButtonMotion;
  id: ActivityView;
  label: string;
};

const ACTIVITY_ITEMS: readonly ActivityItem[] = [
  { id: "conversations", label: "对话", icon: MessageSquareText, iconMotion: "pulse" },
  { id: "team", label: "任务看板", icon: PanelsTopLeft, iconMotion: "pulse" },
  { id: "schedules", label: "定时任务", icon: CalendarClock, iconMotion: "wiggle" },
];

export function ActivityBar({
  agentClient,
  layout = "footer",
  onOpenGlobalSearch,
  onConversationHoverChange,
}: {
  agentClient?: AgentClient;
  layout?: "footer" | "titlebar";
  onOpenGlobalSearch?: () => void;
  onConversationHoverChange?: (isHovered: boolean) => void;
}): ReactElement {
  const activeActivity = useWorkbenchUiStore((state) => state.activeActivity);
  const settingsSection = useWorkbenchUiStore((state) => state.settingsSection);
  const setActiveActivity = useWorkbenchUiStore(
    (state) => state.setActiveActivity,
  );
  const themeId = useWorkbenchUiStore((state) => state.themeId);
  const themeMode = useWorkbenchUiStore((state) => state.themeMode);
  const activeTheme = useActiveThemeExtension(themeId);
  const effectiveThemeMode = activeTheme?.baseAppearance ?? themeMode;
  const toggleThemeMode = useWorkbenchUiStore(
    (state) => state.toggleThemeMode,
  );
  const setSettings = useWorkbenchUiStore((state) => state.setSettings);
  const setSettingsSection = useWorkbenchUiStore((state) => state.setSettingsSection);
  const { state: update } = useAppUpdate(agentClient);
  const ThemeIcon = effectiveThemeMode === "dark" ? Sun : Moon;
  const themeLabel = effectiveThemeMode === "dark" ? "切换为浅色主题" : "切换为深色主题";
  const isPluginsActive = activeActivity === "settings" && settingsSection === "plugins";
  const isSettingsActive = activeActivity === "settings" && settingsSection !== "plugins";
  const buttonSize = layout === "titlebar" ? "titlebar" : "toolbar";
  const selectedClassName = layout === "titlebar"
    ? "bg-[var(--app-chrome-selection)] text-[var(--app-selection-foreground)]"
    : "bg-[var(--app-chrome-selection)] ring-[var(--app-chrome-selection-border)]";

  return (
    <TooltipSideContext.Provider value={layout === "footer" ? "top" : "bottom"}>
      <aside
        className={cn(
          "activity-bar",
          layout === "footer" ? "activity-bar--footer" : "activity-bar--titlebar",
        )}
        aria-label="主导航"
        data-app-drag-region="false"
        data-layout={layout}
        data-slot="activity-bar"
      >
        <nav className="activity-bar__navigation" aria-label="工作区视图">
          {ACTIVITY_ITEMS.map((item) => {
            const ItemIcon = item.icon;
            const isActive = activeActivity === item.id || (item.id === "team" && activeActivity === "tasks");

            return (
              <IconButton
                key={item.id}
                aria-pressed={isActive}
                className={isActive ? selectedClassName : "hover:bg-[var(--app-navigation-hover)]"}
                iconMotion={item.iconMotion}
                label={item.label}
                size={buttonSize}
                variant={isActive ? "selected" : layout === "titlebar" ? "titlebar" : "quiet"}
                onClick={() => setActiveActivity(item.id)}
                onMouseEnter={item.id === "conversations" ? () => onConversationHoverChange?.(true) : undefined}
                onMouseLeave={item.id === "conversations" ? () => onConversationHoverChange?.(false) : undefined}
              >
                <ItemIcon aria-hidden="true" size={16} strokeWidth={1.8} />
              </IconButton>
            );
          })}
          <IconButton
            className="hover:bg-[var(--app-navigation-hover)]"
            iconMotion="pulse"
            label="搜索所有对话"
            size={buttonSize}
            variant={layout === "titlebar" ? "titlebar" : "quiet"}
            onClick={onOpenGlobalSearch}
          >
            <Search aria-hidden="true" size={16} strokeWidth={1.8} />
          </IconButton>
        </nav>

        <div className="activity-bar__footer">
          {update?.availableVersion !== null && update?.availableVersion !== undefined ? (
            <IconButton
              className="relative hover:bg-[var(--app-navigation-hover)]"
              iconMotion="none"
              label={`更新至 ${update.availableVersion}`}
              size={buttonSize}
              variant={layout === "titlebar" ? "titlebar" : "quiet"}
              onClick={() => { setSettingsSection("about"); setSettings(); }}
            >
              <ArrowDownToLine
                aria-hidden="true"
                className="transition-transform duration-200 ease-[cubic-bezier(0.22,1,0.36,1)] group-hover:translate-y-0.5 motion-reduce:transition-none"
                size={16}
                strokeWidth={1.8}
              />
              <span aria-hidden="true" className="pointer-events-none absolute right-1 top-1 flex size-1.5">
                <span className="app-update-dot-ring" />
                <span className="relative size-full rounded-full bg-[var(--app-accent)]" />
              </span>
            </IconButton>
          ) : null}
          <IconButton
            className="hover:bg-[var(--app-navigation-hover)]"
            iconMotion="tilt"
            label={themeLabel}
            size={buttonSize}
            variant={layout === "titlebar" ? "titlebar" : "quiet"}
            onClick={toggleThemeMode}
          >
            <ThemeIcon
              aria-hidden="true"
              size={16}
              strokeWidth={1.8}
            />
          </IconButton>
          <IconButton
            aria-pressed={isPluginsActive}
            className={isPluginsActive ? selectedClassName : "hover:bg-[var(--app-navigation-hover)]"}
            iconMotion="wiggle"
            label="插件"
            size={buttonSize}
            variant={isPluginsActive ? "selected" : layout === "titlebar" ? "titlebar" : "quiet"}
            onClick={() => {
              setSettingsSection("plugins");
              setSettings();
            }}
          >
            <Puzzle aria-hidden="true" size={16} strokeWidth={1.8} />
          </IconButton>
          <IconButton
            aria-pressed={isSettingsActive}
            className={isSettingsActive ? selectedClassName : "hover:bg-[var(--app-navigation-hover)]"}
            iconMotion="spin-cw"
            label="设置"
            size={buttonSize}
            variant={isSettingsActive ? "selected" : layout === "titlebar" ? "titlebar" : "quiet"}
            onClick={() => {
              if (settingsSection === "plugins") {
                setSettingsSection("general");
              }
              setSettings();
            }}
          >
            <Settings
              aria-hidden="true"
              size={16}
              strokeWidth={1.8}
            />
          </IconButton>
        </div>
      </aside>
    </TooltipSideContext.Provider>
  );
}
