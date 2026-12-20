import { IconButton, LoadingState, MenuItem, PointMenu } from "@agent/ui";
import {
  ArrowRight,
  ArrowUpRight,
  ChevronDown,
  ChevronUp,
  Eye,
  GitBranch,
  LocateFixed,
  Maximize2,
  MessageSquareText,
  PanelRightOpen,
} from "lucide-react";
import {
  useEffect,
  useId,
  useMemo,
  useRef,
  useState,
  type KeyboardEvent,
  type MouseEvent as ReactMouseEvent,
  type PointerEvent as ReactPointerEvent,
  type ReactElement,
  type ReactNode,
  type WheelEvent as ReactWheelEvent,
} from "react";
import type {
  ConversationRunEvent,
  TeamCollaborationNodeView,
  TeamCollaborationProjection,
} from "@agent/protocol";

import type { AgentClient } from "@agent/client";
import { cn } from "@agent/ui";
import { CollaborationGraphCanvas } from "./collaboration-graph-canvas.js";
import { CollaborationGraphDialog } from "./collaboration-graph-dialog.js";
import { CollaborationGraphInspector } from "./collaboration-graph-inspector.js";
import {
  canvasPointer,
  clamp,
  collaborationOutputExcerpt,
  edgeKey,
  graphGeometry,
  isCanvasBackground,
  layoutGraphNodes,
  panForZoom,
  runStatusLabel,
  viewportViewBox,
  ZOOM_MAX,
  ZOOM_MIN,
  ZOOM_STEP,
  zoomedViewport,
  type CanvasPan,
  type CanvasPanStart,
} from "./collaboration-graph-layout.js";
import { CollaborationStatusChip } from "./collaboration-graph-summary.js";
import "./collaboration-graph.css";

export type CollaborationGraphVariant = "conversation" | "embedded" | "full" | "mini";

type NodeContextMenu = {
  conversationId: string | null;
  nodeId: string;
  x: number;
  y: number;
};

export function CollaborationGraph({
  agentClient,
  allowExpand,
  headerAction,
  hideHeader = false,
  onInspectNode,
  onNavigateToConversation,
  onOpenConversation,
  onSelectEdge,
  onSelectNode,
  projection,
  selectedEdgeId: controlledSelectedEdgeId,
  selectedNodeId: controlledSelectedNodeId,
  showInlineInspector,
  title,
  variant,
}: {
  agentClient?: AgentClient | undefined;
  allowExpand?: boolean | undefined;
  headerAction?: ReactNode;
  hideHeader?: boolean | undefined;
  onInspectNode?: ((nodeId: string) => void) | undefined;
  onNavigateToConversation?: ((conversationId: string) => void) | undefined;
  onOpenConversation?: ((conversationId: string) => void) | undefined;
  onSelectEdge?: ((edgeId: string | null) => void) | undefined;
  onSelectNode?: ((nodeId: string | null) => void) | undefined;
  projection: TeamCollaborationProjection;
  selectedEdgeId?: string | null | undefined;
  selectedNodeId?: string | null | undefined;
  showInlineInspector?: boolean | undefined;
  title?: string | undefined;
  variant: CollaborationGraphVariant;
}): ReactElement {
  const markerPrefix = useId().replaceAll(":", "");
  const isMini = variant === "mini";
  const canExpand = allowExpand ?? (variant === "conversation" || variant === "embedded");
  const canShowInlineInspector = showInlineInspector ?? (!isMini && variant !== "full");
  const hasConversationHandlers = onOpenConversation !== undefined || onNavigateToConversation !== undefined;

  const [contextMenu, setContextMenu] = useState<NodeContextMenu | null>(null);
  const [isPanning, setIsPanning] = useState(false);
  const [pan, setPan] = useState<CanvasPan>({ x: 0, y: 0 });
  const [zoom, setZoom] = useState(1);
  const [inspectorOpen, setInspectorOpen] = useState(false);
  const [dialogOpen, setDialogOpen] = useState(false);
  const [uncontrolledSelectedEdgeId, setUncontrolledSelectedEdgeId] = useState<string | null>(null);
  const [uncontrolledSelectedNodeId, setUncontrolledSelectedNodeId] = useState<string | null>(null);

  const selectedEdgeId = controlledSelectedEdgeId !== undefined
    ? controlledSelectedEdgeId
    : uncontrolledSelectedEdgeId;
  const selectedNodeId = controlledSelectedNodeId !== undefined
    ? controlledSelectedNodeId
    : uncontrolledSelectedNodeId;

  const setEdgeSelection = (edgeId: string | null): void => {
    if (onSelectEdge !== undefined) onSelectEdge(edgeId);
    else setUncontrolledSelectedEdgeId(edgeId);
  };
  const setNodeSelection = (nodeId: string | null): void => {
    if (onSelectNode !== undefined) onSelectNode(nodeId);
    else setUncontrolledSelectedNodeId(nodeId);
  };

  const panStartRef = useRef<CanvasPanStart | null>(null);
  const svgRef = useRef<SVGSVGElement>(null);

  const displayNodes = useMemo(
    () => layoutGraphNodes(projection.nodes, projection.edges, isMini),
    [isMini, projection.edges, projection.nodes],
  );
  const geometry = useMemo(
    () => graphGeometry(displayNodes, projection.edges, isMini),
    [displayNodes, isMini, projection.edges],
  );
  const viewport = useMemo(() => zoomedViewport(geometry, zoom, pan), [geometry, pan, zoom]);
  const viewBox = useMemo(() => viewportViewBox(viewport), [viewport]);
  const nodesById = useMemo(
    () => new Map(displayNodes.map((node) => [node.id, node])),
    [displayNodes],
  );
  const edgeKeys = useMemo(
    () => new Set(projection.edges.map((edge) => edgeKey(edge.fromNodeId, edge.toNodeId))),
    [projection.edges],
  );

  const openNodeConversation = (conversationId: string, navigate: boolean): void => {
    if (navigate && onNavigateToConversation !== undefined) {
      onNavigateToConversation(conversationId);
      return;
    }
    if (onOpenConversation !== undefined) {
      onOpenConversation(conversationId);
      return;
    }
    onNavigateToConversation?.(conversationId);
  };

  const handleNodeClick = (
    event: ReactMouseEvent<SVGGElement>,
    node: TeamCollaborationNodeView,
  ): void => {
    setContextMenu(null);
    if (onInspectNode !== undefined) {
      onInspectNode(node.id);
      return;
    }
    if (node.conversationId !== null && hasConversationHandlers) {
      openNodeConversation(node.conversationId, event.ctrlKey || event.metaKey);
      return;
    }
    if (canShowInlineInspector) {
      setEdgeSelection(null);
      setNodeSelection(node.id);
      setInspectorOpen(true);
    }
  };

  const handleNodeKeyDown = (
    event: KeyboardEvent<SVGGElement>,
    node: TeamCollaborationNodeView,
  ): void => {
    if (event.key !== "Enter" && event.key !== " ") return;
    if (onInspectNode !== undefined) {
      event.preventDefault();
      onInspectNode(node.id);
      return;
    }
    if (node.conversationId !== null && hasConversationHandlers) {
      event.preventDefault();
      openNodeConversation(node.conversationId, event.ctrlKey || event.metaKey);
      return;
    }
    if (canShowInlineInspector) {
      event.preventDefault();
      setEdgeSelection(null);
      setNodeSelection(node.id);
      setInspectorOpen(true);
    }
  };

  const handleEdgeClick = (edgeId: string): void => {
    const isSameEdge = selectedEdgeId === edgeId;
    setNodeSelection(null);
    if (canShowInlineInspector) {
      if (isSameEdge && inspectorOpen) {
        setEdgeSelection(null);
        setInspectorOpen(false);
      } else {
        setEdgeSelection(edgeId);
        setInspectorOpen(true);
      }
      return;
    }
    setEdgeSelection(isSameEdge && onSelectEdge === undefined ? null : edgeId);
  };

  const adjustZoom = (delta: number): void => {
    const nextZoom = clamp(Math.round((zoom + delta) * 10) / 10, ZOOM_MIN, ZOOM_MAX);
    if (nextZoom === zoom) return;
    setZoom(nextZoom);
    setPan(panForZoom(geometry, nextZoom, {
      relativeX: 0.5,
      relativeY: 0.5,
      x: viewport.x + viewport.width * 0.5,
      y: viewport.y + viewport.height * 0.5,
    }));
  };

  const handleCanvasWheel = (event: ReactWheelEvent<HTMLDivElement>): void => {
    if (isMini || !event.ctrlKey) return;
    event.preventDefault();
    const direction = event.deltaY < 0 ? 1 : -1;
    const nextZoom = clamp(Math.round((zoom + direction * ZOOM_STEP) * 10) / 10, ZOOM_MIN, ZOOM_MAX);
    if (nextZoom === zoom) return;
    const pointer = canvasPointer(event, event.currentTarget, svgRef.current, viewport);
    setZoom(nextZoom);
    setPan(panForZoom(geometry, nextZoom, pointer));
  };

  const handleCanvasPointerDown = (event: ReactPointerEvent<HTMLDivElement>): void => {
    if (isMini || event.button !== 0 || !isCanvasBackground(event.target)) return;
    event.preventDefault();
    panStartRef.current = {
      clientX: event.clientX,
      clientY: event.clientY,
      pan,
      pointerId: event.pointerId,
      viewport,
    };
    if (typeof event.currentTarget.setPointerCapture === "function") {
      event.currentTarget.setPointerCapture(event.pointerId);
    }
    setIsPanning(true);
  };

  const handleCanvasPointerMove = (event: ReactPointerEvent<HTMLDivElement>): void => {
    const start = panStartRef.current;
    if (start === null || start.pointerId !== event.pointerId) return;
    const bounds = event.currentTarget.getBoundingClientRect();
    if (bounds.width <= 0 || bounds.height <= 0) return;
    const canvasScale = Math.min(bounds.width / start.viewport.width, bounds.height / start.viewport.height);
    if (canvasScale <= 0) return;
    event.preventDefault();
    setPan({
      x: start.pan.x - (event.clientX - start.clientX) / canvasScale,
      y: start.pan.y - (event.clientY - start.clientY) / canvasScale,
    });
  };

  const endCanvasPan = (event: ReactPointerEvent<HTMLDivElement>): void => {
    const start = panStartRef.current;
    if (start === null || start.pointerId !== event.pointerId) return;
    panStartRef.current = null;
    if (
      typeof event.currentTarget.hasPointerCapture === "function"
      && event.currentTarget.hasPointerCapture(event.pointerId)
    ) {
      event.currentTarget.releasePointerCapture(event.pointerId);
    }
    setIsPanning(false);
  };

  const resetViewport = (): void => {
    panStartRef.current = null;
    setIsPanning(false);
    setPan({ x: 0, y: 0 });
    setZoom(1);
  };

  const openNodeContextMenu = (
    event: ReactMouseEvent<SVGGElement>,
    node: TeamCollaborationNodeView,
  ): void => {
    if (!(node.conversationId !== null && hasConversationHandlers) && !canShowInlineInspector) return;
    event.preventDefault();
    setContextMenu({ conversationId: node.conversationId, nodeId: node.id, x: event.clientX, y: event.clientY });
  };

  const runContextMenuAction = (navigate: boolean): void => {
    if (contextMenu === null || contextMenu.conversationId === null) return;
    const { conversationId } = contextMenu;
    setContextMenu(null);
    openNodeConversation(conversationId, navigate);
  };

  return (
    <>
      <section
        className={cn(
          "@container grid min-h-0 min-w-0 auto-rows-auto overflow-hidden bg-[var(--app-panel)]",
          isMini || hideHeader
            ? "grid-rows-[minmax(0,1fr)]"
            : "grid-rows-[auto_minmax(0,1fr)]",
          hideHeader
            ? "rounded-none border-0"
            : "rounded-[var(--app-radius-large,var(--app-radius))] border border-[var(--app-border)]",
          variant === "mini" && "h-[86px] rounded-[var(--app-radius)] border border-[color-mix(in_srgb,var(--app-border)_78%,transparent)] bg-[var(--app-panel-subtle)]",
          variant === "embedded" && "h-full min-h-[190px]",
          variant === "conversation" && "mx-auto mt-1 mb-3 shrink-0 min-h-[260px] w-[min(960px,calc(100%-12px))] grid-rows-[auto_minmax(220px,auto)] auto-rows-auto",
          variant === "full" && "h-full min-h-[420px]",
        )}
        data-empty={projection.nodes.length === 0}
        data-variant={variant}
        style={variant === "conversation" ? { gridTemplateRows: `auto ${Math.max(220, Math.min(420, geometry.height))}px` } : undefined}
        aria-label={title ?? "Agent 团队协作图"}
      >
        {isMini || hideHeader ? null : (
          <header className="flex min-h-[40px] min-w-0 items-center justify-between gap-2 border-b border-[var(--app-border)] px-3 text-[length:var(--app-font-size-auxiliary)] text-[var(--app-muted-foreground)]">
            <div className="flex min-w-0 items-center gap-[7px] text-[var(--app-foreground)]">
              <GitBranch aria-hidden="true" className="shrink-0 text-[var(--app-accent)]" size={14} />
              <strong className="overflow-hidden text-[length:var(--app-font-size-body)] text-ellipsis whitespace-nowrap">
                {title ?? "Agent 协作计划与实时通信"}
              </strong>
              {variant === "conversation" ? (
                <CollaborationStatusChip
                  isLive={projection.isLive}
                  workItemStatus={projection.workItemStatus}
                />
              ) : null}
            </div>
            <div className="flex shrink-0 items-center gap-1">
              {canShowInlineInspector ? (
                <button
                  aria-expanded={inspectorOpen}
                  aria-label="查看协作计划、路线与节点详情"
                  className={cn(
                    "inline-flex h-[24px] items-center gap-1 rounded-[var(--app-radius-small)] border px-2 text-[11px] font-medium transition-colors",
                    inspectorOpen
                      ? "border-[var(--app-accent)] bg-[var(--app-selection)] text-[var(--app-accent)]"
                      : "border-[var(--app-border)] bg-[var(--app-panel-subtle)] text-[var(--app-muted-foreground)] hover:text-[var(--app-foreground)]",
                  )}
                  data-collaboration-details-toggle="true"
                  type="button"
                  onClick={() => setInspectorOpen((current) => !current)}
                >
                  <span className="overflow-hidden text-ellipsis whitespace-nowrap">
                    {projection.plan === null ? "尚未发布计划" : `计划 v${projection.plan.revision}`}
                    {` · ${projection.summary.messageCount} 条消息`}
                  </span>
                  {inspectorOpen ? <ChevronUp aria-hidden="true" size={12} /> : <ChevronDown aria-hidden="true" size={12} />}
                </button>
              ) : (
                <span className="overflow-hidden px-1 text-[11px] text-ellipsis whitespace-nowrap">
                  {projection.plan === null ? "尚未发布计划" : `计划 v${projection.plan.revision}`}
                  {` · ${projection.summary.messageCount} 条消息`}
                </span>
              )}
              {headerAction}
              {canExpand ? (
                <IconButton label="放大查看协作画板" size="compact" onClick={() => setDialogOpen(true)}>
                  <Maximize2 aria-hidden="true" size={14} />
                </IconButton>
              ) : null}
              <IconButton className="-mr-[3px]" label="定位并适配协作图" size="compact" onClick={resetViewport}>
                <LocateFixed aria-hidden="true" size={14} />
              </IconButton>
            </div>
          </header>
        )}

        {displayNodes.length === 0 ? (
          <div className="flex min-h-[92px] items-center justify-center gap-[6px] p-3 text-center text-[length:var(--app-font-size-auxiliary)] text-[var(--app-muted-foreground)]">
            <MessageSquareText aria-hidden="true" size={16} />
            <span>Team Lead 领取任务后，这里会显示计划路线和真实通信。</span>
          </div>
        ) : (
          <CollaborationGraphCanvas
            canShowInlineInspector={canShowInlineInspector}
            displayNodes={displayNodes}
            edgeKeys={edgeKeys}
            edges={projection.edges}
            hasConversationHandlers={hasConversationHandlers}
            isMini={isMini}
            isPanning={isPanning}
            markerPrefix={markerPrefix}
            nodesById={nodesById}
            onAdjustZoom={adjustZoom}
            onCanvasPointerCancel={endCanvasPan}
            onCanvasPointerDown={handleCanvasPointerDown}
            onCanvasPointerMove={handleCanvasPointerMove}
            onCanvasPointerUp={endCanvasPan}
            onCanvasWheel={handleCanvasWheel}
            onEdgeClick={handleEdgeClick}
            onInspectNode={onInspectNode}
            onNodeClick={handleNodeClick}
            onNodeContextMenu={openNodeContextMenu}
            onNodeKeyDown={handleNodeKeyDown}
            onResetViewport={resetViewport}
            projectionIsLive={projection.isLive}
            selectedEdgeId={selectedEdgeId}
            selectedNodeId={selectedNodeId}
            showResetInControls={hideHeader}
            svgRef={svgRef}
            viewBox={viewBox}
            zoom={zoom}
          />
        )}

        {canShowInlineInspector && inspectorOpen ? (
          <CollaborationGraphInspector
            agentClient={agentClient}
            mode="inline"
            projection={projection}
            selectedEdgeId={selectedEdgeId}
            selectedNodeId={selectedNodeId}
            onClose={() => setInspectorOpen(false)}
            onNavigateToConversation={onNavigateToConversation}
            onOpenConversation={onOpenConversation}
            onSelectEdge={setEdgeSelection}
            onSelectNode={setNodeSelection}
          />
        ) : null}

        {variant === "conversation" && displayNodes.length > 0 && (
          <div className="flex flex-wrap items-center gap-x-3 gap-y-1 border-t border-[var(--app-border)] px-3 py-1.5 text-xs tabular-nums text-[var(--app-muted-foreground)]">
            <span>{displayNodes.length} 名成员</span>
            {(["running", "queued", "completed", "blocked", "failed"] as const).map(status => {
              const count = displayNodes.filter(node => node.runStatus === status).length;
              return count ? <span key={status} className={status === "failed" || status === "blocked"
                ? "text-[var(--app-status-danger-fg)]" : status === "running" ? "text-[var(--app-accent)]" : undefined}>
                {count} {runStatusLabel(status)}
              </span> : null;
            })}
          </div>
        )}
        <ul className="sr-only">
          {displayNodes.map((node) => (
            <li key={node.id}>
              {node.name}：{node.role}，{runStatusLabel(node.runStatus)}
              {node.latestOutput === null ? "" : `，最新输出：${node.latestOutput}`}
            </li>
          ))}
          {projection.edges.map((edge) => (
            <li key={edge.id}>
              {nodesById.get(edge.fromNodeId)?.name ?? "未知 Agent"}
              <ArrowRight aria-hidden="true" size={12} />
              {nodesById.get(edge.toNodeId)?.name ?? "未知 Agent"}：
              {edge.purposes.join("、")}，{edge.messageCount} 条消息
            </li>
          ))}
        </ul>
      </section>

      <PointMenu
        aria-label="Agent 对话操作"
        className="grid min-w-[156px] gap-[2px] rounded-[var(--app-radius)] border border-[var(--app-border)] bg-[var(--app-panel)] p-[3px] shadow-lg"
        point={contextMenu}
        onDismiss={() => setContextMenu(null)}
      >
        {() => (
          <>
            {canShowInlineInspector ? (
              <MenuItem
                className="flex h-[28px] items-center gap-[5px] rounded-[var(--app-radius-small)] px-[7px] text-left text-[length:var(--app-font-size-control)] text-[var(--app-foreground)] hover:bg-[var(--app-hover)] focus-visible:outline-2 focus-visible:outline-[var(--app-focus-ring)] focus-visible:outline-offset-1"
                onClick={() => {
                  if (contextMenu === null) return;
                  const targetNodeId = contextMenu.nodeId;
                  setContextMenu(null);
                  setEdgeSelection(null);
                  setNodeSelection(targetNodeId);
                  setInspectorOpen(true);
                }}
              >
                <Eye aria-hidden="true" size={14} />
                查看节点输出
              </MenuItem>
            ) : null}
            {contextMenu?.conversationId !== null && onOpenConversation !== undefined ? (
              <MenuItem
                className="flex h-[28px] items-center gap-[5px] rounded-[var(--app-radius-small)] px-[7px] text-left text-[length:var(--app-font-size-control)] text-[var(--app-foreground)] hover:bg-[var(--app-hover)] focus-visible:outline-2 focus-visible:outline-[var(--app-focus-ring)] focus-visible:outline-offset-1"
                onClick={() => runContextMenuAction(false)}
              >
                <PanelRightOpen aria-hidden="true" size={14} />
                在侧边打开
              </MenuItem>
            ) : null}
            {contextMenu?.conversationId !== null && onNavigateToConversation !== undefined ? (
              <MenuItem
                className="flex h-[28px] items-center gap-[5px] rounded-[var(--app-radius-small)] px-[7px] text-left text-[length:var(--app-font-size-control)] text-[var(--app-foreground)] hover:bg-[var(--app-hover)] focus-visible:outline-2 focus-visible:outline-[var(--app-focus-ring)] focus-visible:outline-offset-1"
                onClick={() => runContextMenuAction(true)}
              >
                <ArrowUpRight aria-hidden="true" size={14} />
                跳转到 Agent 对话
              </MenuItem>
            ) : null}
          </>
        )}
      </PointMenu>

      {canExpand && dialogOpen ? (
        <CollaborationGraphDialog
          agentClient={agentClient}
          graph={(
            <CollaborationGraph
              agentClient={agentClient}
              allowExpand={false}
              hideHeader
              projection={projection}
              selectedEdgeId={selectedEdgeId}
              selectedNodeId={selectedNodeId}
              showInlineInspector={false}
              {...(title === undefined ? {} : { title })}
              variant="full"
              onInspectNode={(nodeId) => {
                setEdgeSelection(null);
                setNodeSelection(nodeId);
              }}
              onNavigateToConversation={onNavigateToConversation}
              onOpenConversation={onOpenConversation}
              onSelectEdge={setEdgeSelection}
              onSelectNode={setNodeSelection}
            />
          )}
          open={dialogOpen}
          projection={projection}
          selectedEdgeId={selectedEdgeId}
          selectedNodeId={selectedNodeId}
          title={title}
          onNavigateToConversation={onNavigateToConversation}
          onOpenChange={setDialogOpen}
          onOpenConversation={onOpenConversation}
          onSelectEdge={setEdgeSelection}
          onSelectNode={setNodeSelection}
        />
      ) : null}
    </>
  );
}

export function CollaborationProjectionGraph({
  agentClient,
  onNavigateToConversation,
  onOpenConversation,
  title,
  variant,
  workItemId,
}: {
  agentClient: AgentClient;
  onNavigateToConversation?: (conversationId: string) => void;
  onOpenConversation?: (conversationId: string) => void;
  title?: string;
  variant: Exclude<CollaborationGraphVariant, "mini">;
  workItemId: string;
}): ReactElement {
  const [projection, setProjection] = useState<TeamCollaborationProjection | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    let active = true;
    let latestRequestId = 0;
    const knownConversationIds = new Set<string>();
    let followUpTimer: ReturnType<typeof setTimeout> | null = null;
    const load = async (): Promise<void> => {
      const requestId = ++latestRequestId;
      try {
        const next = await agentClient.getTeamCollaborationProjection(workItemId);
        if (!active || requestId !== latestRequestId) return;
        knownConversationIds.clear();
        for (const node of next.nodes) if (node.conversationId !== null) knownConversationIds.add(node.conversationId);
        setProjection(next);
        setError(null);
      } catch (reason) {
        if (!active || requestId !== latestRequestId) return;
        setError(reason instanceof Error ? reason.message : "协作图加载失败。");
      }
    };
    const scheduleFollowUpLoad = (): void => {
      if (followUpTimer !== null) clearTimeout(followUpTimer);
      followUpTimer = setTimeout(() => {
        followUpTimer = null;
        if (active) void load();
      }, 180);
    };
    void load();
    let immediateScheduled = false;
    const refreshVisibleGraph = (): void => {
      if (immediateScheduled) return;
      immediateScheduled = true;
      queueMicrotask(() => { immediateScheduled = false; if (active) void load(); });
    };
    const dispose = agentClient.onConversationRunEvent((event) => {
      if (event.type === "conversation.updated") {
        if (event.conversation.teamWorkItemId !== workItemId && !knownConversationIds.has(event.conversation.id)
          && (event.conversation.parentConversationId === null || !knownConversationIds.has(event.conversation.parentConversationId))) return;
        refreshVisibleGraph();
        scheduleFollowUpLoad();
        return;
      }
      if (!("conversationId" in event) || !knownConversationIds.has(event.conversationId)) return;
      if (event.type === "run.finished") { refreshVisibleGraph(); scheduleFollowUpLoad(); return; }
      if (event.type === "run.started" || event.type === "collaboration.changed"
        || event.type === "tool.completed" || (event.type === "tool.activity" && event.activity === "completed")) {
        scheduleFollowUpLoad();
      }
    });
    return () => {
      active = false;
      if (followUpTimer !== null) clearTimeout(followUpTimer);
      dispose();
    };
  }, [agentClient, workItemId]);

  if (error !== null && projection === null) {
    return (
      <div className="flex min-h-[92px] items-center justify-center p-3 text-center text-[length:var(--app-font-size-auxiliary)] text-[var(--app-destructive)]" role="alert">
        {error}
      </div>
    );
  }
  if (projection === null) {
    return <LoadingState className="min-h-[92px]" compact label="正在加载 Agent 协作图…" />;
  }
  return (
    <CollaborationGraph
      agentClient={agentClient}
      projection={projection}
      variant={variant}
      {...(onNavigateToConversation === undefined ? {} : { onNavigateToConversation })}
      {...(onOpenConversation === undefined ? {} : { onOpenConversation })}
      {...(title === undefined ? {} : { title })}
    />
  );
}

export function applyCollaborationAssistantDelta(
  projection: TeamCollaborationProjection,
  event: Extract<ConversationRunEvent, { type: "assistant.delta" }>,
  workItemId: string,
): TeamCollaborationProjection {
  if (event.teamWorkItemId !== workItemId) return projection;
  let changed = false;
  const nodes = projection.nodes.map((node) => {
    if (node.conversationId !== event.conversationId) return node;
    changed = true;
    const previous = node.latestOutputRunId === event.runId
      ? node.latestOutput ?? ""
      : "";
    return {
      ...node,
      latestOutput: collaborationOutputExcerpt(event.reset ? event.delta : `${previous}${event.delta}`),
      latestOutputRunId: event.runId,
    };
  });
  return changed ? { ...projection, nodes } : projection;
}
