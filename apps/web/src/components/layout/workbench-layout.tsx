import type { CSSProperties, ReactElement, ReactNode } from "react";

import type { ActivityView, ThemeMode } from "../../stores/workbench-ui-store.js";

type WorkbenchLayoutProps = {
  activeActivity: ActivityView;
  children: ReactNode;
  hasProjectAccent: boolean;
  isConversationWorkspace: boolean;
  leftDivider?: ReactNode;
  leftSidebar?: ReactNode;
  projectAccentStyle: CSSProperties | undefined;
  themeMode: ThemeMode;
  titlebar: ReactNode;
};

/** Shared outer frame for every workbench page; interactions stay in AppShell. */
export function WorkbenchLayout({
  activeActivity,
  children,
  hasProjectAccent,
  isConversationWorkspace,
  leftDivider,
  leftSidebar,
  projectAccentStyle,
  themeMode,
  titlebar,
}: WorkbenchLayoutProps): ReactElement {
  return (
    <div
      className="app-shell"
      data-project-accent={hasProjectAccent || undefined}
      data-theme={themeMode}
      style={projectAccentStyle}
    >
      {leftSidebar}
      {leftDivider}
      <div className="workbench-column">
        {titlebar}
        <div
          className="workbench-grid relative"
          data-active-activity={activeActivity}
          data-full-page={String(!isConversationWorkspace)}
        >
          {children}
        </div>
      </div>
    </div>
  );
}
