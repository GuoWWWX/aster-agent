import { Columns2, LayoutPanelTop, Rows2 } from "lucide-react";
import {
  Fragment,
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
  type DragEvent,
  type PointerEvent as ReactPointerEvent,
  type ReactElement,
} from "react";
import {
  clearActiveWorkbenchDrag,
  getActiveWorkbenchDrag,
  readWorkbenchDragData,
  subscribeWorkbenchDrag,
  type WorkbenchDragPayload,
} from "@/shared/ui/conversation-drag.js";
import type { AppTitlebarConversationTab } from "../../../components/layout/app-titlebar.js";
import {
  LIVE_PANEL_RESIZE_EVENT,
  SIDEBAR_TRANSITION_EVENT,
  subscribeWorkbenchPanelResizeEnd,
  type LivePanelResizeDetail,
} from "../../../components/layout/live-panel-resize.js";
import {
  isTargetInsideDroppableComposer,
  isTargetInsidePaneBar,
  resolveBranchSpanDropTarget,
  resolveEffectivePaneDropZone,
  resolveTargetPaneElement,
} from "./workbench-split-drop-zone.js";
import {
  allPanes,
  canSplitMore,
  collectTopEdgePanes,
  findPane,
  splitNodeId,
  splitNodeWeight,
  topEdgePanes,
  type PaneDropZone,
  type SplitDirection,
  type WorkbenchPane,
  type WorkbenchSplitBranch,
  type WorkbenchSplitLayout,
  type WorkbenchSplitNode,
} from "./workbench-split-model.js";
import { SplitPaneBody, type SplitWorkspaceSharedProps } from "./workbench-split-pane-body.js";
import { WorkbenchSplitPaneBar } from "./workbench-split-pane-bar.js";
import {
  clearRowOneTitlebarSplitGroupAlignment,
  startSplitChildrenResizeSession,
  type FoldSide,
  syncTopEdgeTitlebarSplitGroups,
} from "./workbench-split-resize.js";
import { WorkspaceContent } from "../workspace-content.js";
import "./workbench-split-grid.css";

type FoldedPair = {
  layoutKey: string;
  firstId: string;
  secondId: string;
  side: FoldSide;
  hiddenPanes: string[];
  combinedWeight: number;
};

type DropPreview =
  | {
    kind: "pane";
    paneId: string;
    title: string;
    zone: PaneDropZone;
  }
  | {
    kind: "branch";
    branchId: string;
    title: string;
    zone: SplitDirection;
  };

function dropPreviewLabel(zone: PaneDropZone, title: string): string {
  switch (zone) {
    case "left": return `左侧分屏 · 「${title}」`;
    case "right": return `右侧分屏 · 「${title}」`;
    case "top": return `上方分屏 · 「${title}」`;
    case "bottom": return `下方分屏 · 「${title}」`;
    case "center": return `在此分屏打开 · 「${title}」`;
  }
}

function branchDropPreviewLabel(zone: SplitDirection, title: string): string {
  switch (zone) {
    case "left": return `通栏左侧分屏 · 「${title}」`;
    case "right": return `通栏右侧分屏 · 「${title}」`;
    case "top": return `通栏上方分屏 · 「${title}」`;
    case "bottom": return `通栏下方分屏 · 「${title}」`;
  }
}

function BranchDropPreviewOverlay({
  preview,
}: {
  preview: Extract<DropPreview, { kind: "branch" }>;
}): ReactElement {
  return (
    <div
      aria-hidden="true"
      className="workbench-split-branch-drop-preview"
      data-edge={preview.zone}
    >
      <span className="workbench-split-branch-drop-badge">
        {branchDropPreviewLabel(preview.zone, preview.title)}
      </span>
    </div>
  );
}

function DropPreviewOverlay({
  preview,
}: {
  preview: Extract<DropPreview, { kind: "pane" }>;
}): ReactElement {
  const Icon = preview.zone === "left" || preview.zone === "right"
    ? Columns2
    : preview.zone === "top" || preview.zone === "bottom"
      ? Rows2
      : LayoutPanelTop;
  return (
    <div
      aria-hidden="true"
      className="workbench-split-drop-preview"
      data-drop-zone={preview.zone}
    >
      <span className="workbench-split-drop-preview__pill">
        <Icon size={15} />
        <span>{dropPreviewLabel(preview.zone, preview.title)}</span>
      </span>
    </div>
  );
}

function serializeSplitStructureKey(node: WorkbenchSplitNode): string {
  if (node.kind === "pane") return `P:${node.pane.id}:${node.pane.weight}`;
  const childrenKey = node.children.map(serializeSplitStructureKey).join(",");
  return `S:${node.id}:${node.direction}:${node.weight}(${childrenKey})`;
}

function willDragCloseAnySourcePane(
  layout: WorkbenchSplitLayout,
  payload: WorkbenchDragPayload,
): boolean {
  if (payload.sourcePaneId === undefined) return false;
  const sourcePane = findPane(layout, payload.sourcePaneId);
  return sourcePane !== null && sourcePane.tabs.ids.length <= 1;
}

function willDragCloseSourcePane(
  layout: WorkbenchSplitLayout,
  payload: WorkbenchDragPayload,
  targetPaneId: string,
): boolean {
  if (payload.sourcePaneId === undefined || payload.sourcePaneId === targetPaneId) return false;
  const sourcePane = findPane(layout, payload.sourcePaneId);
  return sourcePane !== null && sourcePane.tabs.ids.length <= 1;
}

export function WorkbenchSplitGrid({
  buildPaneTabs,
  isSplitMode,
  layout,
  onCloseOtherTabsInPane,
  onClosePane,
  onCloseTabInPane,
  onDropTabOnPane,
  onFocusPane,
  onKeepTabInPane,
  onMoveTabInPane,
  onOpenTabInPane,
  onResizeSplitChildren,
  onSelectTabInPane,
  onSplitPane,
  ...sharedProps
}: SplitWorkspaceSharedProps & {
  buildPaneTabs: (pane: WorkbenchPane) => AppTitlebarConversationTab[];
  isSplitMode: boolean;
  layout: WorkbenchSplitLayout;
  onCloseOtherTabsInPane: (paneId: string, tabId: string) => void;
  onClosePane: (paneId: string) => void;
  onCloseTabInPane: (paneId: string, tabId: string) => void;
  onDropTabOnPane: (targetPaneId: string, zone: PaneDropZone, tabId: string, sourcePaneId?: string) => void;
  onFocusPane: (paneId: string) => void;
  onKeepTabInPane: (paneId: string, tabId: string) => void;
  onMoveTabInPane: (paneId: string, source: string, target: string, side: "before" | "after") => void;
  onOpenTabInPane: (paneId: string, tabId: string) => void;
  onResizeSplitChildren: (
    splitId: string,
    firstChildId: string,
    secondChildId: string,
    deltaRatio: number,
  ) => void;
  onSelectTabInPane: (paneId: string, tabId: string) => void;
  onSplitPane: (paneId: string, direction: "right" | "bottom", tabId?: string) => void;
}): ReactElement {
  const rootRef = useRef<HTMLDivElement>(null);
  const resizeCleanupRef = useRef<(() => void) | null>(null);
  const [dropPreview, setDropPreview] = useState<DropPreview | null>(null);

  useEffect(() => () => resizeCleanupRef.current?.(), []);

  useEffect(
    () => subscribeWorkbenchDrag(() => {
      if (getActiveWorkbenchDrag() === null) setDropPreview(null);
    }),
    [],
  );

  const topPanes = topEdgePanes(layout);
  const topEdgePaneIdSet = new Set(topPanes.map((pane) => pane.id));
  const layoutSyncKey = serializeSplitStructureKey(layout.root);
  // Preserve the mounted workspaces and original ratio so drafts survive both
  // directions. Selecting a hidden tab or changing the layout reveals it again.
  const [fold, setFold] = useState<FoldedPair | null>(null);
  const hiddenId = fold?.side === "first" ? fold.firstId : fold?.secondId;
  const expandedId = fold?.side === "first" ? fold.secondId : fold?.firstId;
  const visualWeight = (id: string, weight: number) => {
    if (id === hiddenId) return 0;
    return fold && id === expandedId ? fold.combinedWeight : weight;
  };
  if (fold && (fold.layoutKey !== layoutSyncKey || fold.hiddenPanes.includes(layout.focusedPaneId))) {
    setFold(null);
  }

  useLayoutEffect(() => {
    const rootElement = rootRef.current;
    if (!isSplitMode || rootElement === null) {
      clearRowOneTitlebarSplitGroupAlignment();
      return undefined;
    }

    syncTopEdgeTitlebarSplitGroups(rootElement);

    let rafId: number | null = null;
    const scheduleSync = (): void => {
      if (rafId !== null) return;
      rafId = window.requestAnimationFrame(() => {
        rafId = null;
        if (rootRef.current?.dataset.splitResizing === "true") return;
        syncTopEdgeTitlebarSplitGroups(rootRef.current);
      });
    };

    const observer = typeof ResizeObserver === "function"
      ? new ResizeObserver(() => {
          if (rootRef.current?.dataset.splitResizing === "true") return;
          scheduleSync();
        })
      : null;
    observer?.observe(rootElement);
    const groupsEl = document.querySelector<HTMLElement>(".app-titlebar__split-groups");
    if (groupsEl !== null) observer?.observe(groupsEl);

    const handleLiveResize = (event: Event): void => {
      const detail = (event as CustomEvent<LivePanelResizeDetail>).detail;
      if (detail.id === "left-workspace" || detail.id === "right-workspace") {
        if (detail.phase === "move") scheduleSync();
        else if (detail.phase === "end") syncTopEdgeTitlebarSplitGroups(rootRef.current);
      }
    };
    const handleSidebarTransition = (): void => {
      scheduleSync();
    };
    window.addEventListener(LIVE_PANEL_RESIZE_EVENT, handleLiveResize);
    window.addEventListener(SIDEBAR_TRANSITION_EVENT, handleSidebarTransition);
    const unsubscribeEnd = subscribeWorkbenchPanelResizeEnd(() => {
      syncTopEdgeTitlebarSplitGroups(rootRef.current);
    });

    return () => {
      if (rafId !== null) window.cancelAnimationFrame(rafId);
      observer?.disconnect();
      window.removeEventListener(LIVE_PANEL_RESIZE_EVENT, handleLiveResize);
      window.removeEventListener(SIDEBAR_TRANSITION_EVENT, handleSidebarTransition);
      unsubscribeEnd();
      clearRowOneTitlebarSplitGroupAlignment();
    };
  }, [isSplitMode, layoutSyncKey, hiddenId]);

  const orderedPanes = allPanes(layout);
  const totalPanes = orderedPanes.length;
  const canSplitLayout = canSplitMore(layout);
  const paneOrderById = new Map(orderedPanes.map((pane, index) => [pane.id, index + 1]));

  const resolvePaneForElement = (paneElement: HTMLElement): WorkbenchPane | null => {
    if (!isSplitMode) return orderedPanes[0] ?? null;
    const paneId = paneElement.dataset.paneId;
    return paneId === undefined ? null : findPane(layout, paneId);
  };

  const handleRootDragCapture = (event: DragEvent<HTMLElement>): void => {
    const payload = getActiveWorkbenchDrag() ?? readWorkbenchDragData(event.dataTransfer);
    if (isTargetInsideDroppableComposer(event.target, payload) || isTargetInsidePaneBar(event.target)) {
      setDropPreview((current) => (current === null ? null : null));
    }
  };

  const handleRootDragLeave = (event: DragEvent<HTMLElement>): void => {
    if (event.relatedTarget instanceof Node && event.currentTarget.contains(event.relatedTarget)) {
      return;
    }
    if (event.relatedTarget === null && (event.clientX !== 0 || event.clientY !== 0)) {
      const rect = event.currentTarget.getBoundingClientRect();
      if (
        rect.width > 0
        && rect.height > 0
        && event.clientX > rect.left
        && event.clientX < rect.right
        && event.clientY > rect.top
        && event.clientY < rect.bottom
      ) {
        return;
      }
    }
    setDropPreview(null);
  };

  const handleRootDragOver = (event: DragEvent<HTMLElement>): void => {
    if (event.defaultPrevented) return;
    const payload = getActiveWorkbenchDrag() ?? readWorkbenchDragData(event.dataTransfer);
    if (
      payload === null
      || isTargetInsideDroppableComposer(event.target, payload)
      || isTargetInsidePaneBar(event.target)
    ) {
      return;
    }
    const rootElement = rootRef.current ?? event.currentTarget;
    const branchTarget = resolveBranchSpanDropTarget({
      rootElement,
      clientX: event.clientX,
      clientY: event.clientY,
      canSplit: canSplitLayout || willDragCloseAnySourcePane(layout, payload),
    });
    if (branchTarget !== null) {
      event.preventDefault();
      event.stopPropagation();
      event.dataTransfer.dropEffect = payload.sourcePaneId === undefined ? "copy" : "move";
      setDropPreview((current) => (
        current?.kind === "branch"
        && current.branchId === branchTarget.branchId
        && current.zone === branchTarget.zone
        && current.title === payload.title
          ? current
          : {
              kind: "branch",
              branchId: branchTarget.branchId,
              zone: branchTarget.zone,
              title: payload.title,
            }
      ));
      return;
    }

    const paneElement = resolveTargetPaneElement(rootElement, event.target, event.clientX, event.clientY);
    const pane = paneElement === null ? null : resolvePaneForElement(paneElement);
    if (paneElement === null || pane === null) return;

    const canSplit = canSplitLayout || willDragCloseSourcePane(layout, payload, pane.id);
    const zone = resolveEffectivePaneDropZone({
      paneElement,
      pane,
      payload,
      clientX: event.clientX,
      clientY: event.clientY,
      canSplitHorizontal: canSplit,
      canSplitVertical: canSplit,
    });
    if (zone === null) {
      setDropPreview((current) => (current?.kind === "pane" && current.paneId === pane.id ? null : current));
      return;
    }
    event.preventDefault();
    event.stopPropagation();
    event.dataTransfer.dropEffect = payload.sourcePaneId === undefined ? "copy" : "move";
    setDropPreview((current) => (
      current?.kind === "pane"
      && current.paneId === pane.id
      && current.zone === zone
      && current.title === payload.title
        ? current
        : { kind: "pane", paneId: pane.id, zone, title: payload.title }
    ));
  };

  const handleRootDrop = (event: DragEvent<HTMLElement>): void => {
    if (event.defaultPrevented) return;
    const payload = getActiveWorkbenchDrag() ?? readWorkbenchDragData(event.dataTransfer);
    if (
      payload === null
      || isTargetInsideDroppableComposer(event.target, payload)
      || isTargetInsidePaneBar(event.target)
    ) {
      setDropPreview(null);
      return;
    }
    setDropPreview(null);
    const rootElement = rootRef.current ?? event.currentTarget;
    const branchTarget = resolveBranchSpanDropTarget({
      rootElement,
      clientX: event.clientX,
      clientY: event.clientY,
      canSplit: canSplitLayout || willDragCloseAnySourcePane(layout, payload),
    });
    if (branchTarget !== null) {
      event.preventDefault();
      event.stopPropagation();
      clearActiveWorkbenchDrag();
      onDropTabOnPane(branchTarget.branchId, branchTarget.zone, payload.tabId, payload.sourcePaneId);
      return;
    }

    const paneElement = resolveTargetPaneElement(rootElement, event.target, event.clientX, event.clientY);
    const pane = paneElement === null ? null : resolvePaneForElement(paneElement);
    if (paneElement === null || pane === null) return;

    const canSplit = canSplitLayout || willDragCloseSourcePane(layout, payload, pane.id);
    const zone = resolveEffectivePaneDropZone({
      paneElement,
      pane,
      payload,
      clientX: event.clientX,
      clientY: event.clientY,
      canSplitHorizontal: canSplit,
      canSplitVertical: canSplit,
    });
    if (zone === null) return;
    event.preventDefault();
    event.stopPropagation();
    clearActiveWorkbenchDrag();
    onDropTabOnPane(pane.id, zone, payload.tabId, payload.sourcePaneId);
  };

  const startBranchDividerDrag = (
    event: ReactPointerEvent<HTMLDivElement>,
    branch: WorkbenchSplitBranch,
    firstChild: WorkbenchSplitNode,
    secondChild: WorkbenchSplitNode,
  ): void => {
    if (event.button !== 0 || rootRef.current === null) return;
    const branchElement = event.currentTarget.parentElement;
    if (branchElement === null) return;
    event.preventDefault();

    const siblingWeights = branch.children.map(splitNodeWeight);
    const branchWeightSum = siblingWeights.reduce((sum, w) => sum + (w > 0 ? w : 0), 0) || 1;
    const firstChildId = splitNodeId(firstChild);
    const secondChildId = splitNodeId(secondChild);
    const firstChildIndex = branch.children.findIndex((item) => splitNodeId(item) === firstChildId);
    const secondChildIndex = branch.children.findIndex((item) => splitNodeId(item) === secondChildId);
    if (firstChildIndex < 0 || secondChildIndex < 0) return;

    const childTopPanes = branch.children.map(collectTopEdgePanes);
    const allChildrenSingleTopPane =
      branch.direction === "horizontal" && childTopPanes.every((panes) => panes.length === 1);
    const branchTopIds = childTopPanes.flatMap((panes) => panes.map((pane) => pane.id));
    const isFullTopEdgeHorizontalSplit =
      allChildrenSingleTopPane
      && branchTopIds.length === topPanes.length
      && branchTopIds.every((id, index) => id === topPanes[index]?.id);
    const hasAnyTopEdgePane = childTopPanes.some((panes) =>
      panes.some((pane) => topEdgePaneIdSet.has(pane.id)),
    );

    resizeCleanupRef.current?.();
    resizeCleanupRef.current = startSplitChildrenResizeSession({
      axis: branch.direction,
      branchElement,
      branchWeightSum,
      divider: event.currentTarget,
      event: event.nativeEvent,
      firstChildId,
      firstChildIndex,
      firstChildWeight: splitNodeWeight(firstChild),
      hasAnyTopEdgePane,
      rootElement: rootRef.current,
      secondChildId,
      secondChildIndex,
      secondChildWeight: splitNodeWeight(secondChild),
      siblingWeights,
      topEdgePaneIdsForChildren: isFullTopEdgeHorizontalSplit ? branchTopIds : undefined,
      folded: fold?.firstId === firstChildId && fold.secondId === secondChildId ? fold.side : null,
      onCommit: (deltaRatio, side) => {
        resizeCleanupRef.current = null;
        if (side === null) {
          setFold(null);
          if (deltaRatio !== 0) onResizeSplitChildren(branch.id, firstChildId, secondChildId, deltaRatio);
          return;
        }
        const hidden = side === "first" ? firstChild : secondChild;
        const kept = side === "first" ? secondChild : firstChild;
        const hiddenPanes = allPanes({ ...layout, root: hidden }).map(pane => pane.id);
        setFold({
          layoutKey: layoutSyncKey, firstId: firstChildId, secondId: secondChildId, side, hiddenPanes,
          combinedWeight: splitNodeWeight(firstChild) + splitNodeWeight(secondChild),
        });
        const next = collectTopEdgePanes(kept)[0];
        if (next && hiddenPanes.includes(layout.focusedPaneId)) onFocusPane(next.id);
      },
    });
  };

  if (!isSplitMode) {
    const singlePane = orderedPanes[0]!;
    return (
      <div
        className="workbench-split-root"
        data-split-mode="false"
        ref={rootRef}
        onDragLeave={handleRootDragLeave}
        onDragOverCapture={handleRootDragCapture}
        onDragOver={handleRootDragOver}
        onDropCapture={handleRootDragCapture}
        onDrop={handleRootDrop}
      >
        <WorkspaceContent
          activeProject={sharedProps.activeProject}
          activeSession={sharedProps.activeSession}
          agentClient={sharedProps.agentClient}
          canAddProjects={sharedProps.canAddProjects}
          isAddingProject={sharedProps.isAddingProject}
          isCreatingSession={sharedProps.isCreatingSession}
          locateTimelineItem={sharedProps.locateTimelineItem}
          openTeamChatInstanceIds={sharedProps.openTeamChatInstanceIds}
          projects={sharedProps.projects}
          protectedSessionIds={sharedProps.protectedSessionIds}
          sessions={sharedProps.sessions}
          teamInstances={sharedProps.teamInstances}
          onAddProject={sharedProps.onAddProject}
          onCreateProjectSession={(projectId) => sharedProps.onCreateProjectSession(projectId)}
          onCreateTemporarySession={() => sharedProps.onCreateTemporarySession()}
          onForkConversation={sharedProps.onForkConversation}
          onLocateConversationItem={sharedProps.onLocateConversationItem}
          onLocateProject={sharedProps.onLocateProject}
          onLocateSession={sharedProps.onLocateSession}
          onNavigateToTeamConversation={sharedProps.onNavigateToTeamConversation}
          onOpenGitReview={sharedProps.onOpenGitReview}
          onOpenProjectFile={sharedProps.onOpenProjectFile}
          onOpenTeamConversation={sharedProps.onOpenTeamConversation}
          onProjectSelected={sharedProps.onProjectSelected}
          onRefreshSessions={sharedProps.onRefreshSessions}
          onSessionSelected={sharedProps.onSessionSelected}
          onSessionUpdated={sharedProps.onSessionUpdated}
          onSessionViewed={sharedProps.onSessionViewed}
        />
        {dropPreview?.kind === "pane" && dropPreview.paneId === singlePane.id ? (
          <DropPreviewOverlay preview={dropPreview} />
        ) : null}
      </div>
    );
  }

  const renderSplitNode = (node: WorkbenchSplitNode): ReactElement => {
    if (node.kind === "pane") {
      const { pane } = node;
      const paneOrder = paneOrderById.get(pane.id) ?? 1;
      const isFocused = pane.id === layout.focusedPaneId;
      const isTopEdge = topEdgePaneIdSet.has(pane.id);
      return (
        <section
          aria-label={`分屏 ${paneOrder}`}
          className="workbench-split-pane"
          data-focused={String(isFocused)}
          data-pane-id={pane.id}
          data-split-node-id={pane.id}
          data-top-edge={String(isTopEdge)}
          key={pane.id}
          inert={pane.id === hiddenId}
          style={{ flex: `${visualWeight(pane.id, pane.weight)} 1 0px` }}
          onPointerDownCapture={() => {
            if (!isFocused) onFocusPane(pane.id);
          }}
        >
          {!isTopEdge ? (
            <WorkbenchSplitPaneBar
              activeTabId={pane.activeTabId}
              canClosePane={totalPanes > 1}
              canSplitDown={canSplitLayout}
              canSplitRight={canSplitLayout}
              isFocused={isFocused}
              paneId={pane.id}
              paneIndexLabel={`分屏 ${paneOrder}`}
              tabs={buildPaneTabs(pane)}
              variant="pane"
              onCloseOtherTabs={onCloseOtherTabsInPane}
              onClosePane={onClosePane}
              onCloseTab={onCloseTabInPane}
              onDropTabOnBar={(targetPaneId, tabId, sourcePaneId) =>
                onDropTabOnPane(targetPaneId, "center", tabId, sourcePaneId)}
              onFocusPane={onFocusPane}
              onKeepTab={onKeepTabInPane}
              onMoveTab={onMoveTabInPane}
              onSelectTab={onSelectTabInPane}
              onSplitPane={onSplitPane}
            />
          ) : null}
          <SplitPaneBody
            {...sharedProps}
            isFocused={isFocused}
            pane={pane}
            onOpenTabInPane={onOpenTabInPane}
            onSelectSession={onSelectTabInPane}
          />
          {dropPreview?.kind === "pane" && dropPreview.paneId === pane.id ? (
            <DropPreviewOverlay preview={dropPreview} />
          ) : null}
        </section>
      );
    }

    const isHorizontal = node.direction === "horizontal";
    return (
      <div
        className={`workbench-split-branch workbench-split-branch--${node.direction}`}
        data-split-direction={node.direction}
        data-split-id={node.id}
        data-split-node-id={node.id}
        key={node.id}
        inert={node.id === hiddenId}
        style={{ flex: `${visualWeight(node.id, node.weight)} 1 0px` }}
      >
        {node.children.map((child, childIndex) => {
          const previousChild = childIndex > 0 ? node.children[childIndex - 1]! : null;
          const folded = previousChild && fold?.firstId === splitNodeId(previousChild) && fold.secondId === splitNodeId(child)
            ? fold.side : undefined;
          return (
            <Fragment key={splitNodeId(child)}>
              {previousChild !== null ? (
                <div
                  aria-label={folded ? "展开收起的分屏" : isHorizontal ? "调整左右分屏宽度" : "调整上下分屏高度"}
                  data-folded={folded}
                  title={folded ? "点击恢复原比例，或拖动展开" : undefined}
                  aria-orientation={isHorizontal ? "vertical" : "horizontal"}
                  className={`workbench-split-divider ${
                    isHorizontal
                      ? "workbench-split-divider--vertical"
                      : "workbench-split-divider--horizontal"
                  }`}
                  role="separator"
                  tabIndex={0}
                  onDoubleClick={() => {
                    const prevWeight = splitNodeWeight(previousChild);
                    const currWeight = splitNodeWeight(child);
                    const equalDelta = (prevWeight + currWeight) / 2 - prevWeight;
                    if (equalDelta !== 0) {
                      onResizeSplitChildren(
                        node.id,
                        splitNodeId(previousChild),
                        splitNodeId(child),
                        equalDelta,
                      );
                    }
                  }}
                  onKeyDown={(event) => {
                    if (folded && (event.key === "Enter" || event.key === " ")) {
                      event.preventDefault();
                      setFold(null);
                      return;
                    }
                    const decKey = isHorizontal ? "ArrowLeft" : "ArrowUp";
                    const incKey = isHorizontal ? "ArrowRight" : "ArrowDown";
                    if (event.key === decKey) {
                      event.preventDefault();
                      onResizeSplitChildren(
                        node.id,
                        splitNodeId(previousChild),
                        splitNodeId(child),
                        -0.05,
                      );
                    } else if (event.key === incKey) {
                      event.preventDefault();
                      onResizeSplitChildren(
                        node.id,
                        splitNodeId(previousChild),
                        splitNodeId(child),
                        0.05,
                      );
                    }
                  }}
                  onPointerDown={(event) =>
                    startBranchDividerDrag(event, node, previousChild, child)}
                />
              ) : null}
              {renderSplitNode(child)}
            </Fragment>
          );
        })}
        {dropPreview?.kind === "branch" && dropPreview.branchId === node.id ? (
          <BranchDropPreviewOverlay preview={dropPreview} />
        ) : null}
      </div>
    );
  };

  return (
    <div
      className="workbench-split-root"
      data-split-mode="true"
      ref={rootRef}
      onDragLeave={handleRootDragLeave}
      onDragOverCapture={handleRootDragCapture}
      onDragOver={handleRootDragOver}
      onDropCapture={handleRootDragCapture}
      onDrop={handleRootDrop}
    >
      {renderSplitNode(layout.root)}
    </div>
  );
}
