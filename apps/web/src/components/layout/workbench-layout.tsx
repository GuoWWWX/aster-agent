import type { CSSProperties, ReactElement, ReactNode } from "react";

import type { ActivityView } from "../../stores/workbench-ui-store.js";

type WorkbenchLayoutProps = {
  activeActivity: ActivityView;
  children: ReactNode;
  hasProjectAccent: boolean;
  hasWallpaper?: boolean;
  isConversationWorkspace: boolean;
  isRightSidebarMaximized?: boolean;
  leftDivider?: ReactNode;
  leftSidebar?: ReactNode;
  projectAccentStyle: CSSProperties | undefined;
  themeMode: "light" | "dark";
  titlebar: ReactNode;
  wallpaperLayer?: ReactNode;
};

/** Shared outer frame for every workbench page; interactions stay in AppShell. */
export function WorkbenchLayout({
  activeActivity,
  children,
  hasProjectAccent,
  hasWallpaper = false,
  isConversationWorkspace,
  isRightSidebarMaximized = false,
  leftDivider,
  leftSidebar,
  projectAccentStyle,
  themeMode,
  titlebar,
  wallpaperLayer,
}: WorkbenchLayoutProps): ReactElement {
  return (
    <div
      className="app-shell"
      data-has-wallpaper={hasWallpaper ? "true" : undefined}
      data-project-accent={hasProjectAccent || undefined}
      data-theme={themeMode}
      style={projectAccentStyle}
    >
      {wallpaperLayer}
      {leftSidebar}
      {leftDivider}
      <div className="workbench-column">
        {titlebar}
        <div
          className="workbench-grid relative"
          data-active-activity={activeActivity}
          data-full-page={String(!isConversationWorkspace)}
          data-right-maximized={isRightSidebarMaximized ? "true" : undefined}
        >
          {children}
        </div>
      </div>
    </div>
  );
}
