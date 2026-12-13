import {
  MAX_TEAM_COLLABORATION_OUTPUT_LENGTH,
  type TeamCollaborationEdgeView,
  type TeamCollaborationNodeView,
} from "@agent/protocol";

export const NODE_WIDTH = 176;
export const NODE_HEIGHT = 108;
export const CANVAS_PADDING = 44;
export const HORIZONTAL_NODE_GAP = 64;
export const RETURN_ROUTE_BEND = 64;
export const ZOOM_MAX = 1.8;
export const ZOOM_MIN = 0.7;
export const ZOOM_STEP = 0.1;

export type CanvasPan = {
  x: number;
  y: number;
};

export type CanvasViewport = CanvasPan & {
  height: number;
  width: number;
};

export type CanvasPointer = {
  relativeX: number;
  relativeY: number;
  x: number;
  y: number;
};

export type CanvasPanStart = {
  clientX: number;
  clientY: number;
  pan: CanvasPan;
  pointerId: number;
  viewport: CanvasViewport;
};

export function edgeIsFlowing(
  state: TeamCollaborationEdgeView["state"],
  senderStatus: TeamCollaborationNodeView["runStatus"],
): boolean {
  return senderStatus === "running" && (state === "observed" || state === "ad_hoc");
}

export function edgeStateLabel(state: TeamCollaborationEdgeView["state"]): string {
  if (state === "observed") return "已通信";
  if (state === "planned") return "计划中";
  if (state === "ad_hoc") return "计划外";
  return "未触发";
}

export function graphGeometry(
  nodes: readonly TeamCollaborationNodeView[],
  edges: readonly TeamCollaborationEdgeView[],
  isMini: boolean,
): {
  height: number;
  minX: number;
  minY: number;
  width: number;
} {
  if (nodes.length === 0) return { height: 160, minX: 0, minY: 0, width: 480 };
  const xs = nodes.map((node) => node.position.x);
  const ys = nodes.map((node) => node.position.y);
  const nodeWidth = isMini ? 32 : NODE_WIDTH;
  const nodeHeight = isMini ? 32 : NODE_HEIGHT;
  const minX = Math.min(...xs) - nodeWidth / 2 - CANVAS_PADDING;
  const maxX = Math.max(...xs) + nodeWidth / 2 + CANVAS_PADDING;
  const minY = Math.min(...ys) - nodeHeight / 2 - CANVAS_PADDING;
  const nodesById = new Map(nodes.map((node) => [node.id, node]));
  const needsReturnLane = edges.some((edge) => {
    const from = nodesById.get(edge.fromNodeId);
    const to = nodesById.get(edge.toNodeId);
    return from !== undefined && to !== undefined && isLongReturnToLead(from, to, isMini);
  });
  const maxY = Math.max(...ys) + nodeHeight / 2 + CANVAS_PADDING
    + (needsReturnLane ? RETURN_ROUTE_BEND : 0);
  return {
    height: Math.max(168, maxY - minY),
    minX,
    minY,
    width: Math.max(440, maxX - minX),
  };
}

export function layoutGraphNodes(
  nodes: readonly TeamCollaborationNodeView[],
  edges: readonly TeamCollaborationEdgeView[],
  isMini: boolean,
): TeamCollaborationNodeView[] {
  if (isMini || nodes.length < 2) return [...nodes];
  const byId = new Map(nodes.map((node) => [node.id, node]));
  const lead = nodes.find((node) => node.kind === "team_lead") ?? nodes[0];
  if (lead === undefined) return [...nodes];

  const depthById = new Map<string, number>([[lead.id, 0]]);
  const pendingNodeIds = [lead.id];
  while (pendingNodeIds.length > 0) {
    const currentId = pendingNodeIds.shift();
    if (currentId === undefined) continue;
    const depth = depthById.get(currentId);
    if (depth === undefined) continue;
    for (const edge of edges) {
      if (edge.fromNodeId !== currentId || edge.toNodeId === lead.id) continue;
      if (!byId.has(edge.toNodeId) || depthById.has(edge.toNodeId)) continue;
      depthById.set(edge.toNodeId, depth + 1);
      pendingNodeIds.push(edge.toNodeId);
    }
  }

  const fallbackDepth = Math.max(...depthById.values(), 0) + 1;
  const nodesByDepth = new Map<number, TeamCollaborationNodeView[]>();
  for (const node of nodes) {
    const depth = depthById.get(node.id) ?? fallbackDepth;
    const group = nodesByDepth.get(depth) ?? [];
    group.push(node);
    nodesByDepth.set(depth, group);
  }

  const positionById = new Map<string, TeamCollaborationNodeView["position"]>();
  for (const [depth, group] of nodesByDepth) {
    const ordered = [...group].sort((left, right) => (
      left.position.y - right.position.y || left.position.x - right.position.x
    ));
    ordered.forEach((node, index) => {
      positionById.set(node.id, {
        x: depth * (NODE_WIDTH + HORIZONTAL_NODE_GAP),
        y: (index - (ordered.length - 1) / 2) * (NODE_HEIGHT + 28),
      });
    });
  }
  return nodes.map((node) => ({
    ...node,
    position: positionById.get(node.id) ?? node.position,
  }));
}

export function zoomedViewport(
  geometry: ReturnType<typeof graphGeometry>,
  zoom: number,
  pan: CanvasPan,
): CanvasViewport {
  const width = geometry.width / zoom;
  const height = geometry.height / zoom;
  return {
    height,
    width,
    x: geometry.minX + (geometry.width - width) / 2 + pan.x,
    y: geometry.minY + (geometry.height - height) / 2 + pan.y,
  };
}

export function viewportViewBox(viewport: CanvasViewport): string {
  return `${viewport.x} ${viewport.y} ${viewport.width} ${viewport.height}`;
}

export function panForZoom(
  geometry: ReturnType<typeof graphGeometry>,
  zoom: number,
  pointer: CanvasPointer,
): CanvasPan {
  const width = geometry.width / zoom;
  const height = geometry.height / zoom;
  const centeredX = geometry.minX + (geometry.width - width) / 2;
  const centeredY = geometry.minY + (geometry.height - height) / 2;
  return {
    x: pointer.x - pointer.relativeX * width - centeredX,
    y: pointer.y - pointer.relativeY * height - centeredY,
  };
}

export function canvasPointer(
  event: { clientX: number; clientY: number },
  canvas: HTMLDivElement,
  svg: SVGSVGElement | null,
  viewport: CanvasViewport,
): CanvasPointer {
  const svgPoint = svg === null || typeof svg.getScreenCTM !== "function"
    ? null
    : pointerInSvgCoordinates(event, svg);
  if (svgPoint !== null) {
    return {
      relativeX: clamp((svgPoint.x - viewport.x) / viewport.width, 0, 1),
      relativeY: clamp((svgPoint.y - viewport.y) / viewport.height, 0, 1),
      x: svgPoint.x,
      y: svgPoint.y,
    };
  }
  const bounds = canvas.getBoundingClientRect();
  const relativeX = bounds.width === 0
    ? 0.5
    : clamp((event.clientX - bounds.left) / bounds.width, 0, 1);
  const relativeY = bounds.height === 0
    ? 0.5
    : clamp((event.clientY - bounds.top) / bounds.height, 0, 1);
  return {
    relativeX,
    relativeY,
    x: viewport.x + viewport.width * relativeX,
    y: viewport.y + viewport.height * relativeY,
  };
}

function pointerInSvgCoordinates(
  event: { clientX: number; clientY: number },
  svg: SVGSVGElement,
): { x: number; y: number } | null {
  const matrix = svg.getScreenCTM();
  if (matrix === null || typeof svg.createSVGPoint !== "function") return null;
  const point = svg.createSVGPoint();
  point.x = event.clientX;
  point.y = event.clientY;
  const transformed = point.matrixTransform(matrix.inverse());
  return { x: transformed.x, y: transformed.y };
}

export function isCanvasBackground(target: EventTarget | null): boolean {
  return target instanceof Element
    && target.closest("[data-agent-node], [data-agent-edge], path[marker-end], [data-canvas-controls]") === null;
}

export function edgePath({
  from,
  hasReciprocal,
  isMini,
  to,
}: {
  from: TeamCollaborationNodeView;
  hasReciprocal: boolean;
  isMini: boolean;
  to: TeamCollaborationNodeView;
}): string {
  const deltaX = to.position.x - from.position.x;
  const deltaY = to.position.y - from.position.y;
  const distance = Math.hypot(deltaX, deltaY);
  if (distance === 0) return `M ${from.position.x} ${from.position.y}`;

  const unitX = deltaX / distance;
  const unitY = deltaY / distance;
  const perpendicularX = -unitY;
  const perpendicularY = unitX;
  const routeOffset = hasReciprocal ? -11 : 0;
  const halfWidth = isMini ? 16 : NODE_WIDTH / 2;
  const halfHeight = isMini ? 16 : NODE_HEIGHT / 2;
  const horizontalClip = Math.abs(unitX) < Number.EPSILON
    ? Number.POSITIVE_INFINITY
    : halfWidth / Math.abs(unitX);
  const verticalClip = Math.abs(unitY) < Number.EPSILON
    ? Number.POSITIVE_INFINITY
    : halfHeight / Math.abs(unitY);
  const clipDistance = Math.min(horizontalClip, verticalClip);
  const offsetX = perpendicularX * routeOffset;
  const offsetY = perpendicularY * routeOffset;
  const startX = from.position.x + offsetX + unitX * clipDistance;
  const startY = from.position.y + offsetY + unitY * clipDistance;
  const endX = to.position.x + offsetX - unitX * clipDistance;
  const endY = to.position.y + offsetY - unitY * clipDistance;
  if (isLongReturnToLead(from, to, isMini)) {
    const laneY = Math.max(from.position.y, to.position.y) + halfHeight + RETURN_ROUTE_BEND;
    return `M ${from.position.x} ${from.position.y + halfHeight}`
      + ` C ${from.position.x - HORIZONTAL_NODE_GAP / 4} ${laneY},`
      + ` ${to.position.x + HORIZONTAL_NODE_GAP / 4} ${laneY},`
      + ` ${to.position.x} ${to.position.y + halfHeight}`;
  }
  return `M ${startX} ${startY} L ${endX} ${endY}`;
}

function isLongReturnToLead(
  from: TeamCollaborationNodeView,
  to: TeamCollaborationNodeView,
  isMini: boolean,
): boolean {
  return !isMini
    && to.kind === "team_lead"
    && from.position.x - to.position.x > NODE_WIDTH + HORIZONTAL_NODE_GAP;
}

export function edgeKey(fromNodeId: string, toNodeId: string): string {
  return JSON.stringify([fromNodeId, toNodeId]);
}

export function nodeInitial(name: string): string {
  return Array.from(name.trim())[0]?.toLocaleUpperCase() ?? "A";
}

export function truncate(value: string, maxLength: number): string {
  const characters = Array.from(value);
  return characters.length <= maxLength
    ? value
    : `${characters.slice(0, maxLength - 1).join("")}…`;
}

export function clamp(value: number, minimum: number, maximum: number): number {
  return Math.min(Math.max(value, minimum), maximum);
}

export function collaborationOutputExcerpt(value: string): string {
  const normalized = value.replace(/\s+/gu, " ").trim();
  const characters = Array.from(normalized);
  return characters.length <= MAX_TEAM_COLLABORATION_OUTPUT_LENGTH
    ? normalized
    : `…${characters.slice(-(MAX_TEAM_COLLABORATION_OUTPUT_LENGTH - 1)).join("")}`;
}

export function collaborationOutputLines(node: TeamCollaborationNodeView): string[] {
  if (node.latestOutput === null) {
    return [node.runStatus === "running" || node.runStatus === "queued"
      ? "等待 Agent 输出…"
      : "暂无输出"];
  }
  const summary = node.latestOutput.replace(/\[([^\]]+)\]\([^)]+\)/gu, "$1")
    .replace(/\*\*|`{1,3}|^#{1,6}\s+/gu, "").replace(/\s+/gu, " ").trim();
  const visibleCharacters = Array.from(truncate(summary, 26));
  const firstLine = visibleCharacters.slice(0, 13).join("");
  const secondLine = visibleCharacters.slice(13).join("");
  return secondLine.length === 0 ? [firstLine] : [firstLine, secondLine];
}

export function runStatusLabel(status: TeamCollaborationNodeView["runStatus"]): string {
  if (status === "running") return "运行中";
  if (status === "queued") return "等待中";
  if (status === "completed") return "已完成";
  if (status === "failed") return "失败";
  if (status === "blocked") return "已阻塞";
  return "空闲";
}
