import {
  ArrowDownToLine,
  CalendarClock,
  MessageSquareText,
  MonitorPlay,
  Moon,
  Puzzle,
  Settings,
  Sun,
  type LucideIcon,
} from "lucide-react";
import { useMemo, useRef, type ReactElement } from "react";

import { IconButton, type IconButtonMotion, SlidingActiveIndicator, TooltipSideContext } from "@agent/ui";
import { useAppUpdate } from "../../features/updates/use-app-update.js";
import type { AgentClient } from "@agent/client";
import { useActivityPageExtensions } from "../../shared/extensions/index.js";
import { useResolvedThemeMode } from "../../shared/theme/use-resolved-theme.js";
import { useWorkbenchUiStore, type ActivityView } from "../../stores/workbench-ui-store.js";

type ActivityItem = {
  icon: LucideIcon;
  iconMotion: IconButtonMotion;
  id: ActivityView;
  label: string;
};

const CORE_TOP_ACTIVITY_ITEMS: readonly ActivityItem[] = [
  { id: "conversations", label: "对话", icon: MessageSquareText, iconMotion: "pulse" },
];

const CORE_BOTTOM_ACTIVITY_ITEMS: readonly ActivityItem[] = [
  { id: "display", label: "副屏桌面", icon: MonitorPlay, iconMotion: "pulse" },
  { id: "schedules", label: "定时任务", icon: CalendarClock, iconMotion: "wiggle" },
];

export function ActivityBar({
  agentClient,
  onConversationHoverChange,
}: {
  agentClient?: AgentClient;
  onConversationHoverChange?: (isHovered: boolean) => void;
}): ReactElement {
  const activeActivity = useWorkbenchUiStore((state) => state.activeActivity);
  const settingsSection = useWorkbenchUiStore((state) => state.settingsSection);
  const setActiveActivity = useWorkbenchUiStore(
    (state) => state.setActiveActivity,
  );
  const effectiveThemeMode = useResolvedThemeMode();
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
  const activeNavKey = isPluginsActive
    ? "plugins"
    : isSettingsActive
      ? "settings"
      : activeActivity === "tasks"
        ? "team"
        : activeActivity;
  const activityPageExtensions = useActivityPageExtensions();
  const activityItems = useMemo<readonly ActivityItem[]>(
    () => [
      ...CORE_TOP_ACTIVITY_ITEMS,
      ...activityPageExtensions.map((page) => ({
        icon: page.icon,
        iconMotion: page.iconMotion ?? "pulse",
        id: page.activity,
        label: page.label,
      })),
      ...CORE_BOTTOM_ACTIVITY_ITEMS,
    ],
    [activityPageExtensions],
  );
  const activityLayoutSignature = activityItems.map((item) => item.id).join(",");
  const barRef = useRef<HTMLElement>(null);
  const selectedClassName = "bg-[var(--app-chrome-selection-surface)] ring-[var(--app-chrome-selection-surface-border)]";

  return (
    <TooltipSideContext.Provider value="top">
      <aside
        ref={barRef}
        className="activity-bar activity-bar--footer"
        aria-label="主导航"
        data-app-drag-region="false"
        data-layout="footer"
        data-slot="activity-bar"
      >
        <SlidingActiveIndicator
          activeKey={activeNavKey}
          className="activity-bar__active-indicator"
          containerRef={barRef}
          layoutKey={`${update?.availableVersion ?? ""}|${activityLayoutSignature}`}
          targetSelector='button[aria-pressed="true"]'
        />
        <nav className="activity-bar__navigation" aria-label="工作区视图">
          {activityItems.map((item) => {
            const ItemIcon = item.icon;
            const isActive = activeActivity === item.id || (item.id === "team" && activeActivity === "tasks");

            return (
              <IconButton
                key={item.id}
                aria-pressed={isActive}
                className={isActive ? selectedClassName : "hover:bg-[var(--app-navigation-hover)]"}
                iconMotion={item.iconMotion}
                label={item.label}
                size="toolbar"
                variant={isActive ? "selected" : "quiet"}
                onClick={() => setActiveActivity(item.id)}
                onMouseEnter={item.id === "conversations" ? () => onConversationHoverChange?.(true) : undefined}
                onMouseLeave={item.id === "conversations" ? () => onConversationHoverChange?.(false) : undefined}
              >
                <ItemIcon aria-hidden="true" size={16} strokeWidth={1.8} />
              </IconButton>
            );
          })}
        </nav>

        <div className="activity-bar__footer">
          {update?.availableVersion !== null && update?.availableVersion !== undefined ? (
            <IconButton
              className="relative hover:bg-[var(--app-navigation-hover)]"
              iconMotion="none"
              label={`更新至 ${update.availableVersion}`}
              size="toolbar"
              variant="quiet"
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
            size="toolbar"
            variant="quiet"
            onClick={() => toggleThemeMode(effectiveThemeMode)}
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
            size="toolbar"
            variant={isPluginsActive ? "selected" : "quiet"}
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
            size="toolbar"
            variant={isSettingsActive ? "selected" : "quiet"}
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
