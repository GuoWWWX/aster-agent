import { IconButton } from "@agent/ui";
import { LocateFixed, Minus, Plus } from "lucide-react";
import type {
  KeyboardEvent,
  MouseEvent as ReactMouseEvent,
  PointerEvent as ReactPointerEvent,
  ReactElement,
  RefObject,
  WheelEvent as ReactWheelEvent,
} from "react";
import type {
  TeamCollaborationEdgeView,
  TeamCollaborationNodeView,
} from "@agent/protocol";
import { cn } from "@agent/ui";
import { resolveAgentAvatarIcon, resolveAgentAvatarTone } from "../avatar/agent-avatar.js";
import {
  collaborationOutputLines,
  edgeIsFlowing,
  edgeKey,
  edgePath,
  NODE_HEIGHT,
  NODE_WIDTH,
  nodeInitial,
  runStatusLabel,
  truncate,
  ZOOM_MAX,
  ZOOM_MIN,
  ZOOM_STEP,
} from "./collaboration-graph-layout.js";

function edgePathClassName(
  flowing: boolean,
  selected: boolean,
  hasMessages: boolean,
): string {
  return cn(
    "fill-none [stroke-width:1.65] [vector-effect:non-scaling-stroke]",
    flowing
      ? "stroke-[var(--app-accent)] [stroke-dasharray:8_4] [animation:team-collaboration-flow_1.1s_linear_infinite] motion-reduce:animate-none"
      : selected
        ? "stroke-[var(--app-accent)] [stroke-width:2.2]"
        : hasMessages
          ? "stroke-[var(--app-muted-foreground)] [stroke-width:1.75]"
          : "stroke-[var(--app-muted-foreground)] opacity-55 [stroke-dasharray:5_4]",
  );
}

function edgeMarkerClassName(flowing: boolean): string {
  return flowing ? "fill-[var(--app-accent)]" : "fill-[var(--app-muted-foreground)]";
}

function nodeSurfaceClassName(
  kind: TeamCollaborationNodeView["kind"],
  clickable: boolean,
  selected: boolean,
): string {
  return cn(
    "fill-[var(--app-panel)] stroke-[var(--app-border)] [stroke-width:1.25] transition-[stroke,stroke-width]",
    kind === "team_lead" && "stroke-[color-mix(in_srgb,var(--app-accent)_48%,var(--app-border))]",
    selected && "stroke-[var(--app-accent)] [stroke-width:2]",
    clickable && "group-hover:stroke-[var(--app-accent)] group-hover:[stroke-width:2] group-focus-visible:stroke-[var(--app-accent)] group-focus-visible:[stroke-width:2]",
  );
}

function nodeStatusClassName(status: TeamCollaborationNodeView["runStatus"]): string {
  return cn(
    "fill-[var(--app-muted-foreground)] stroke-[var(--app-panel)] [stroke-width:2]",
    status === "running" && "fill-[var(--app-accent)]",
    status === "completed" && "fill-[color-mix(in_srgb,var(--app-accent)_55%,#22c55e)]",
    (status === "failed" || status === "blocked") && "fill-[var(--app-destructive)]",
  );
}

/** Interactive SVG canvas for team collaboration nodes, edges, zoom controls, and tooltips. */
export function CollaborationGraphCanvas({
  canShowInlineInspector,
  displayNodes,
  edgeKeys,
  edges,
  hasConversationHandlers,
  isMini,
  isPanning,
  markerPrefix,
  nodesById,
  onAdjustZoom,
  onCanvasPointerCancel,
  onCanvasPointerDown,
  onCanvasPointerMove,
  onCanvasPointerUp,
  onCanvasWheel,
  onEdgeClick,
  onInspectNode,
  onNodeClick,
  onNodeContextMenu,
  onNodeKeyDown,
  onResetViewport,
  projectionIsLive,
  selectedEdgeId,
  selectedNodeId,
  showResetInControls = false,
  svgRef,
  viewBox,
  zoom,
}: {
  canShowInlineInspector: boolean;
  displayNodes: readonly TeamCollaborationNodeView[];
  edgeKeys: ReadonlySet<string>;
  edges: readonly TeamCollaborationEdgeView[];
  hasConversationHandlers: boolean;
  isMini: boolean;
  isPanning: boolean;
  markerPrefix: string;
  nodesById: ReadonlyMap<string, TeamCollaborationNodeView>;
  onAdjustZoom: (delta: number) => void;
  onCanvasPointerCancel: (event: ReactPointerEvent<HTMLDivElement>) => void;
  onCanvasPointerDown: (event: ReactPointerEvent<HTMLDivElement>) => void;
  onCanvasPointerMove: (event: ReactPointerEvent<HTMLDivElement>) => void;
  onCanvasPointerUp: (event: ReactPointerEvent<HTMLDivElement>) => void;
  onCanvasWheel: (event: ReactWheelEvent<HTMLDivElement>) => void;
  onEdgeClick: (edgeId: string) => void;
  onInspectNode: ((nodeId: string) => void) | undefined;
  onNodeClick: (event: ReactMouseEvent<SVGGElement>, node: TeamCollaborationNodeView) => void;
  onNodeContextMenu: (event: ReactMouseEvent<SVGGElement>, node: TeamCollaborationNodeView) => void;
  onNodeKeyDown: (event: KeyboardEvent<SVGGElement>, node: TeamCollaborationNodeView) => void;
  onResetViewport: () => void;
  projectionIsLive: boolean;
  selectedEdgeId: string | null;
  selectedNodeId: string | null;
  showResetInControls?: boolean | undefined;
  svgRef: RefObject<SVGSVGElement | null>;
  viewBox: string;
  zoom: number;
}): ReactElement {
  return (
    <div
      className={cn(
        "collaboration-graph__canvas relative min-h-0 overflow-hidden bg-[var(--app-panel)]",
        !isMini && "touch-none select-none",
        !isMini && (isPanning ? "cursor-grabbing" : "cursor-grab"),
      )}
      data-collaboration-canvas
      data-zoom={zoom.toFixed(2)}
      title={isMini ? undefined : "空白处按住鼠标左键可拖动画布；点击连线查看通信详情；Ctrl+滚轮可缩放"}
      onPointerCancel={onCanvasPointerCancel}
      onPointerDown={onCanvasPointerDown}
      onPointerMove={onCanvasPointerMove}
      onPointerUp={onCanvasPointerUp}
      onWheel={onCanvasWheel}
    >
      <svg
        aria-hidden="true"
        className={cn("block h-full w-full", isMini ? "min-h-[84px]" : "min-h-[168px]")}
        preserveAspectRatio="xMidYMid meet"
        ref={svgRef}
        viewBox={viewBox}
      >
        <defs>
          {(["normal", "active"] as const).map((state) => (
            <marker
              id={`${markerPrefix}-${state}`}
              key={state}
              markerHeight="6"
              markerUnits="strokeWidth"
              markerWidth="6"
              orient="auto"
              refX="5.5"
              refY="3"
              viewBox="0 0 6 6"
            >
              <path
                className={edgeMarkerClassName(state === "active")}
                d="M0.5,0.6 L5.6,3 L0.5,5.4 L1.8,3 Z"
              />
            </marker>
          ))}
          <filter height="130%" id={`${markerPrefix}-card-shadow`} width="120%" x="-10%" y="-10%">
            <feDropShadow dx="0" dy="3" floodColor="#000000" floodOpacity="0.16" stdDeviation="4" />
          </filter>
          <linearGradient id={`${markerPrefix}-lead-bg`} x1="0" x2="0" y1="0" y2="1">
            <stop offset="0%" stopColor="var(--app-accent)" stopOpacity="0.12" />
            <stop offset="100%" stopColor="var(--app-accent)" stopOpacity="0" />
          </linearGradient>
          <clipPath id={`${markerPrefix}-node-clip`}>
            <rect
              height={NODE_HEIGHT - 14}
              rx="10"
              width={NODE_WIDTH - 20}
              x={-NODE_WIDTH / 2 + 10}
              y={-NODE_HEIGHT / 2 + 8}
            />
          </clipPath>
        </defs>

        <g>
          {edges.map((edge) => {
            const from = nodesById.get(edge.fromNodeId);
            const to = nodesById.get(edge.toNodeId);
            if (from === undefined || to === undefined) return null;
            const path = edgePath({
              from,
              hasReciprocal: edgeKeys.has(edgeKey(edge.toNodeId, edge.fromNodeId)),
              isMini,
              to,
            });
            const flowing = projectionIsLive && edgeIsFlowing(edge.state, from.runStatus);
            const selected = selectedEdgeId === edge.id;
            return (
              <g key={edge.id}>
                <path
                  className={edgePathClassName(flowing, selected, edge.messageCount > 0)}
                  d={path}
                  markerEnd={`url(#${markerPrefix}-${flowing || selected ? "active" : "normal"})`}
                  vectorEffect="non-scaling-stroke"
                />
                {isMini ? null : (
                  <path
                    className="cursor-pointer fill-none stroke-transparent [stroke-width:14]"
                    d={path}
                    data-agent-edge={edge.id}
                    vectorEffect="non-scaling-stroke"
                    onClick={(event) => {
                      event.stopPropagation();
                      onEdgeClick(edge.id);
                    }}
                  >
                    <title>
                      {`${from.name} → ${to.name} · ${edge.purposes.join("、")}（${edge.messageCount} 条消息）· 点击查看详情`}
                    </title>
                  </path>
                )}
              </g>
            );
          })}
        </g>

        <g>
          {displayNodes.map((node) => {
            const canOpenConversation = node.conversationId !== null && hasConversationHandlers;
            const clickable = canOpenConversation || onInspectNode !== undefined;
            const selected = selectedNodeId === node.id;
            const AvatarIcon = node.avatarIcon === null
              ? null
              : resolveAgentAvatarIcon(node.avatarIcon);
            const tone = resolveAgentAvatarTone(node.avatarIcon);
            const outputLines = collaborationOutputLines(node);
            return (
              <g
                aria-label={`${node.name}，${node.role}，${runStatusLabel(node.runStatus)}${node.latestOutput === null ? "" : `，最新输出：${node.latestOutput}`}`}
                className={cn("group focus:outline-none", (clickable || canShowInlineInspector) && "cursor-pointer")}
                data-agent-node={node.id}
                data-clickable={clickable}
                data-kind={node.kind}
                data-status={node.runStatus}
                key={node.id}
                role={clickable ? "button" : "img"}
                tabIndex={clickable ? 0 : undefined}
                transform={`translate(${node.position.x} ${node.position.y})`}
                onClick={(event) => onNodeClick(event, node)}
                onContextMenu={(event) => onNodeContextMenu(event, node)}
                onKeyDown={(event) => onNodeKeyDown(event, node)}
              >
                {isMini ? (
                  <>
                    <circle className={nodeSurfaceClassName(node.kind, clickable, selected)} r="16" />
                    {AvatarIcon === null ? (
                      <text className="fill-[var(--app-foreground)] text-[11px] font-bold" dominantBaseline="middle" textAnchor="middle">
                        {nodeInitial(node.name)}
                      </text>
                    ) : (
                      <AvatarIcon
                        aria-hidden="true"
                        className="text-[var(--app-accent)]"
                        data-agent-icon={node.avatarIcon}
                        height={15}
                        strokeWidth={1.8}
                        width={15}
                        x={-7.5}
                        y={-7.5}
                      />
                    )}
                    <circle className={nodeStatusClassName(node.runStatus)} cx="12" cy="-12" r="4" />
                  </>
                ) : (
                  <>
                    <rect
                      className={nodeSurfaceClassName(node.kind, clickable, selected)}
                      filter={`url(#${markerPrefix}-card-shadow)`}
                      height={NODE_HEIGHT}
                      rx="12"
                      width={NODE_WIDTH}
                      x={-NODE_WIDTH / 2}
                      y={-NODE_HEIGHT / 2}
                    />
                    {node.kind === "team_lead" ? (
                      <rect
                        fill={`url(#${markerPrefix}-lead-bg)`}
                        height={NODE_HEIGHT - 2}
                        pointerEvents="none"
                        rx="11"
                        width={NODE_WIDTH - 2}
                        x={-NODE_WIDTH / 2 + 1}
                        y={-NODE_HEIGHT / 2 + 1}
                      />
                    ) : null}
                    <g clipPath={`url(#${markerPrefix}-node-clip)`}>
                      <g className="collaboration-node-avatar" data-tone={tone}>
                        <rect
                          className="collaboration-node-avatar__bg"
                          height="28"
                          rx="8"
                          width="28"
                          x={-NODE_WIDTH / 2 + 12}
                          y={-NODE_HEIGHT / 2 + 12}
                        />
                        {AvatarIcon === null ? (
                          <text
                            className="fill-current text-[11px] font-bold"
                            dominantBaseline="middle"
                            textAnchor="middle"
                            x={-NODE_WIDTH / 2 + 26}
                            y={-NODE_HEIGHT / 2 + 26}
                          >
                            {nodeInitial(node.name)}
                          </text>
                        ) : (
                          <AvatarIcon
                            aria-hidden="true"
                            data-agent-icon={node.avatarIcon}
                            height={15}
                            strokeWidth={1.8}
                            width={15}
                            x={-NODE_WIDTH / 2 + 18.5}
                            y={-NODE_HEIGHT / 2 + 18.5}
                          />
                        )}
                      </g>
                      <text
                        className="fill-[var(--app-foreground)] text-[12px] font-semibold"
                        x={-NODE_WIDTH / 2 + 48}
                        y={-NODE_HEIGHT / 2 + 24}
                      >
                        {truncate(node.name, 14)}
                      </text>
                      <text
                        className="fill-[var(--app-muted-foreground)] text-[10px]"
                        x={-NODE_WIDTH / 2 + 48}
                        y={-NODE_HEIGHT / 2 + 39}
                      >
                        {truncate(node.role, 16)}
                      </text>
                      <line
                        className="stroke-[var(--app-border)] opacity-75 [stroke-width:1]"
                        x1={-NODE_WIDTH / 2 + 12}
                        x2={NODE_WIDTH / 2 - 12}
                        y1={-NODE_HEIGHT / 2 + 52}
                        y2={-NODE_HEIGHT / 2 + 52}
                      />
                      <text
                        className={cn(
                          "text-[9.5px]",
                          node.latestOutput === null
                            ? "fill-[var(--app-muted-foreground)]"
                            : "fill-[var(--app-foreground)]",
                        )}
                        x={-NODE_WIDTH / 2 + 12}
                        y={-NODE_HEIGHT / 2 + 70}
                      >
                        {outputLines.map((line, index) => (
                          <tspan
                            dy={index === 0 ? 0 : 14}
                            key={`${node.id}-output-${index}`}
                            x={-NODE_WIDTH / 2 + 12}
                          >
                            {line}
                          </tspan>
                        ))}
                      </text>
                    </g>
                    {node.runStatus === "running" ? (
                      <circle
                        className="collaboration-status-halo fill-[var(--app-accent)]"
                        cx={NODE_WIDTH / 2 - 13}
                        cy={-NODE_HEIGHT / 2 + 14}
                        r="7"
                      />
                    ) : null}
                    <circle
                      className={nodeStatusClassName(node.runStatus)}
                      cx={NODE_WIDTH / 2 - 13}
                      cy={-NODE_HEIGHT / 2 + 14}
                      r="4"
                    />
                  </>
                )}
              </g>
            );
          })}
        </g>
      </svg>

      {isMini ? null : (
        <div
          className="absolute bottom-2 right-2.5 flex items-center gap-0.5 rounded-[var(--app-radius-small)] border border-[var(--app-border)] bg-[color-mix(in_srgb,var(--app-panel)_90%,transparent)] p-0.5 shadow-xs backdrop-blur-xs"
          data-canvas-controls="true"
        >
            <IconButton
              disabled={zoom <= ZOOM_MIN}
              label="缩小画布"
              size="compact"
              onClick={() => onAdjustZoom(-ZOOM_STEP)}
            >
              <Minus aria-hidden="true" size={12} />
            </IconButton>
            <button
              aria-label="重置画布缩放"
              className="h-[22px] min-w-[40px] rounded-[var(--app-radius-small)] px-1 text-[10.5px] font-medium tabular-nums text-[var(--app-muted-foreground)] hover:bg-[var(--app-hover)] hover:text-[var(--app-foreground)]"
              type="button"
              onClick={onResetViewport}
            >
              {`${Math.round(zoom * 100)}%`}
            </button>
            <IconButton
              disabled={zoom >= ZOOM_MAX}
              label="放大画布"
              size="compact"
              onClick={() => onAdjustZoom(ZOOM_STEP)}
            >
              <Plus aria-hidden="true" size={12} />
            </IconButton>
            {showResetInControls ? (
              <>
                <span aria-hidden="true" className="mx-0.5 h-3.5 w-px bg-[var(--app-border)]" />
                <IconButton
                  label="定位并适配协作图"
                  size="compact"
                  onClick={onResetViewport}
                >
                  <LocateFixed aria-hidden="true" size={12} />
                </IconButton>
              </>
            ) : null}
        </div>
      )}
    </div>
  );
}
