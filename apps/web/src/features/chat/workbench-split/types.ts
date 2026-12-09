import type { WorkbenchTabs } from "./workbench-tabs.js";

export const MAX_SPLIT_PANES = 12;
export const MIN_PANE_WEIGHT = 0.12;

export type SplitAxis = "horizontal" | "vertical";
export type SplitDirection = "left" | "right" | "top" | "bottom";
export type PaneDropZone = SplitDirection | "center";
export type SplitLayoutPreset = "single" | "cols-2" | "cols-3" | "rows-2" | "grid-2x2";

export type WorkbenchPane = {
  id: string;
  tabs: WorkbenchTabs;
  activeTabId: string | null;
  weight: number;
};

export type WorkbenchSplitLeaf = {
  kind: "pane";
  pane: WorkbenchPane;
};

export type WorkbenchSplitBranch = {
  kind: "split";
  id: string;
  direction: SplitAxis;
  weight: number;
  children: WorkbenchSplitNode[];
};

export type WorkbenchSplitNode = WorkbenchSplitLeaf | WorkbenchSplitBranch;

export type WorkbenchSplitLayout = {
  focusedPaneId: string;
  root: WorkbenchSplitNode;
};
