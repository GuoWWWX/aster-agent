import { conversationDisplayTitle, isHandoffReceipt } from "../../projects/sessions/conversation-display.js";
import { useEffect, useState, type ReactElement } from "react";
import { IconButton } from "@agent/ui";
import {
  ArrowRight,
  ArrowUpRight,
  PanelRightOpen,
  Route,
  Users,
  X,
} from "lucide-react";
import type {
  ConversationAgentMessageItem,
  ConversationTimelineItem,
  TeamCollaborationEdgeView,
  TeamCollaborationNodeView,
  TeamCollaborationProjection,
} from "@agent/protocol";
import type { AgentClient } from "@agent/client";
import { cn } from "@agent/ui";
import { AgentAvatar } from "../avatar/agent-avatar.js";
import { edgeStateLabel, runStatusLabel } from "./collaboration-graph-layout.js";

type InspectorTab = "routes" | "members";

function formatShortTime(iso: string | null): string {
  if (iso === null) return "";
  const timestamp = Date.parse(iso);
  if (Number.isNaN(timestamp)) return "";
  return new Date(timestamp).toLocaleTimeString([], {
    hour: "2-digit",
    minute: "2-digit",
    second: "2-digit",
  });
}

function agentMessageTypeLabel(messageType: ConversationAgentMessageItem["messageType"]): string {
  if (messageType === "agent_result") return "成员回执";
  if (messageType === "task_result") return "任务结果";
  if (messageType === "notification") return "通知";
  return "委派消息";
}

function nodeStatusBadgeClass(status: TeamCollaborationNodeView["runStatus"]): string {
  if (status === "running" || status === "queued") {
    return "bg-[var(--app-selection)] text-[var(--app-accent)]";
  }
  if (status === "completed") {
    return "bg-[var(--app-status-success-bg)] text-[var(--app-status-success-fg)]";
  }
  if (status === "failed" || status === "blocked") {
    return "bg-[var(--app-status-danger-bg)] text-[var(--app-status-danger-fg)]";
  }
  return "bg-[var(--app-panel-subtle)] text-[var(--app-muted-foreground)]";
}

function edgeStateBadgeClass(state: TeamCollaborationEdgeView["state"]): string {
  if (state === "observed") {
    return "bg-[var(--app-status-success-bg)] text-[var(--app-status-success-fg)]";
  }
  if (state === "ad_hoc") {
    return "bg-[var(--app-selection)] text-[var(--app-accent)]";
  }
  return "bg-[var(--app-panel-subtle)] text-[var(--app-muted-foreground)]";
}

function EdgeMessagePreviewList({
  edge,
  fromConversationId,
  items,
  toConversationId,
}: {
  edge: TeamCollaborationEdgeView;
  fromConversationId: string | null;
  items: readonly ConversationTimelineItem[];
  toConversationId: string | null;
}): ReactElement {
  if (edge.messageCount === 0) {
    return (
      <p className="m-0 py-1 text-[11px] text-[var(--app-muted-foreground)]">
        该路线当前暂无通信记录。
      </p>
    );
  }

  const startMs = edge.firstActivityAt === null ? Number.NaN : Date.parse(edge.firstActivityAt);
  const endMs = edge.lastActivityAt === null ? Number.NaN : Date.parse(edge.lastActivityAt);
  const matched = items.filter((item): item is ConversationAgentMessageItem => {
    if (item.kind !== "agent_message" || isHandoffReceipt(item)) return false;
    if (fromConversationId !== null && item.senderConversationId !== fromConversationId) return false;
    if (toConversationId !== null && item.conversationId !== toConversationId) return false;
    const msgMs = Date.parse(item.createdAt);
    if (!Number.isNaN(msgMs)) {
      if (!Number.isNaN(startMs) && msgMs < startMs - 1000) return false;
      if (!Number.isNaN(endMs) && msgMs > endMs + 1000) return false;
    }
    return true;
  });

  const visible = matched.slice(-Math.min(Math.max(edge.messageCount, 1), 10));
  if (visible.length === 0) {
    return (
      <p className="m-0 py-1 text-[11px] text-[var(--app-muted-foreground)]">
        当前会话窗口暂无可展示的通信记录。
      </p>
    );
  }

  return (
    <div className="space-y-1.5">
      <div className="text-[11px] font-medium text-[var(--app-muted-foreground)]">
        最近通信记录（{visible.length}）
      </div>
      <div className="divide-y divide-[var(--app-border)] rounded-[var(--app-radius-small)] border border-[var(--app-border)] bg-[var(--app-panel)]">
        {visible.map((message) => (
          <div className="space-y-1 px-2.5 py-2" key={message.id}>
            <div className="flex items-center justify-between gap-2 text-[11px] text-[var(--app-muted-foreground)]">
              <span className="truncate font-medium text-[var(--app-foreground)]">
                {conversationDisplayTitle(message.senderConversationId, message.senderTitle)} · {agentMessageTypeLabel(message.messageType)}
              </span>
              <span className="shrink-0 tabular-nums">{formatShortTime(message.createdAt)}</span>
            </div>
            <p className="m-0 whitespace-pre-wrap break-words text-[12px] leading-relaxed text-[var(--app-foreground)]">
              {message.content}
            </p>
          </div>
        ))}
      </div>
    </div>
  );
}

/** In-board inspector showing plan rationale, communication routes, recent messages, and node outputs. */
export function CollaborationGraphInspector({
  agentClient,
  mode,
  onClose,
  onNavigateToConversation,
  onOpenConversation,
  onSelectEdge,
  onSelectNode,
  projection,
  selectedEdgeId,
  selectedNodeId,
}: {
  agentClient?: AgentClient | undefined;
  mode: "inline" | "side";
  onClose?: (() => void) | undefined;
  onNavigateToConversation?: ((conversationId: string) => void) | undefined;
  onOpenConversation?: ((conversationId: string) => void) | undefined;
  onSelectEdge: (edgeId: string | null) => void;
  onSelectNode: (nodeId: string | null) => void;
  projection: TeamCollaborationProjection;
  selectedEdgeId: string | null;
  selectedNodeId: string | null;
}): ReactElement {
  const nodesById = new Map(projection.nodes.map((node) => [node.id, node]));

  const selectionKey = `${selectedEdgeId ?? ""}:${selectedNodeId ?? ""}`;
  const defaultTab: InspectorTab = selectedEdgeId !== null
    ? "routes"
    : selectedNodeId !== null
      ? "members"
      : projection.edges.length > 0
        ? "routes"
        : "members";
  const [tabChoice, setTabChoice] = useState<{ selectionKey: string; tab: InspectorTab } | null>(null);
  const activeTab: InspectorTab = tabChoice !== null && tabChoice.selectionKey === selectionKey
    ? tabChoice.tab
    : defaultTab;

  const activeEdge = projection.edges.find((edge) => edge.id === selectedEdgeId)
    ?? (activeTab === "routes" ? projection.edges[0] ?? null : null);
  const activeEdgeFrom = activeEdge === null ? undefined : nodesById.get(activeEdge.fromNodeId);
  const activeEdgeTo = activeEdge === null ? undefined : nodesById.get(activeEdge.toNodeId);
  const inspectedConversationId = activeTab === "routes"
    ? (activeEdgeTo?.conversationId ?? activeEdgeFrom?.conversationId ?? null)
    : null;

  const [timelineState, setTimelineState] = useState<{
    conversationId: string;
    items: ConversationTimelineItem[];
  } | null>(null);

  useEffect(() => {
    if (agentClient === undefined || inspectedConversationId === null) return undefined;
    if (typeof agentClient.listConversationTimelinePage !== "function") return undefined;
    let active = true;
    void agentClient.listConversationTimelinePage({
      conversationId: inspectedConversationId,
      limit: 40,
    }).then((page) => {
      if (!active) return;
      setTimelineState({ conversationId: inspectedConversationId, items: page.items });
    }).catch(() => undefined);
    return () => {
      active = false;
    };
  }, [agentClient, inspectedConversationId, projection.summary.messageCount]);

  const loadedTimelineItems = timelineState !== null && timelineState.conversationId === inspectedConversationId
    ? timelineState.items
    : [];

  return (
    <section
      aria-label="协作过程详情"
      className={cn(
        "flex min-h-0 flex-col bg-[var(--app-panel-subtle)]",
        mode === "inline"
          ? "max-h-[300px] border-t border-[var(--app-border)]"
          : "h-full border-l border-[var(--app-border)] @max-[780px]:border-l-0 @max-[780px]:border-t",
      )}
      data-collaboration-inspector="true"
    >
      <div className="flex shrink-0 items-center justify-between gap-2 border-b border-[var(--app-border)] px-3 py-2">
        <div
          aria-label="详情视图"
          className="grid min-w-0 flex-1 grid-cols-2 gap-0.5 rounded-[var(--app-radius-small)] bg-[color-mix(in_srgb,var(--app-foreground)_5%,transparent)] p-0.5"
          role="tablist"
        >
          <button
            aria-selected={activeTab === "routes"}
            className={cn(
              "inline-flex h-[28px] min-w-0 items-center justify-center gap-1.5 whitespace-nowrap rounded-[var(--app-radius-small)] px-2 text-[length:var(--app-font-size-caption)] leading-none font-medium transition-colors",
              activeTab === "routes"
                ? "bg-[var(--app-panel)] text-[var(--app-foreground)] shadow-xs"
                : "text-[var(--app-muted-foreground)] hover:text-[var(--app-foreground)]",
            )}
            role="tab"
            type="button"
            onClick={() => setTabChoice({ selectionKey, tab: "routes" })}
          >
            <Route aria-hidden="true" className="shrink-0" size={14} />
            <span>通信路线</span>
            <span className="inline-flex h-[16px] min-w-[16px] shrink-0 items-center justify-center rounded-full bg-[color-mix(in_srgb,var(--app-foreground)_8%,transparent)] px-1 text-[11px] leading-none tabular-nums text-[var(--app-muted-foreground)]">
              {projection.edges.length}
            </span>
          </button>
          <button
            aria-selected={activeTab === "members"}
            className={cn(
              "inline-flex h-[28px] min-w-0 items-center justify-center gap-1.5 whitespace-nowrap rounded-[var(--app-radius-small)] px-2 text-[length:var(--app-font-size-caption)] leading-none font-medium transition-colors",
              activeTab === "members"
                ? "bg-[var(--app-panel)] text-[var(--app-foreground)] shadow-xs"
                : "text-[var(--app-muted-foreground)] hover:text-[var(--app-foreground)]",
            )}
            role="tab"
            type="button"
            onClick={() => setTabChoice({ selectionKey, tab: "members" })}
          >
            <Users aria-hidden="true" className="shrink-0" size={14} />
            <span>成员输出</span>
            <span className="inline-flex h-[16px] min-w-[16px] shrink-0 items-center justify-center rounded-full bg-[color-mix(in_srgb,var(--app-foreground)_8%,transparent)] px-1 text-[11px] leading-none tabular-nums text-[var(--app-muted-foreground)]">
              {projection.nodes.length}
            </span>
          </button>
        </div>
        {onClose === undefined ? null : (
          <IconButton label="收起协作详情" size="compact" onClick={onClose}>
            <X aria-hidden="true" className="shrink-0" size={14} />
          </IconButton>
        )}
      </div>

      <div className="min-h-0 flex-1 space-y-3 overflow-y-auto px-3 py-3">
        {projection.plan === null ? null : (
          <div className="border-l-2 border-[var(--app-accent)] py-0.5 pl-2.5 text-[length:var(--app-font-size-caption)]">
            <div className="font-medium text-[var(--app-foreground)]">
              协作计划
            </div>
            <p className="m-0 mt-1 break-words text-[12px] leading-relaxed text-[var(--app-muted-foreground)]">
              {projection.plan.reason}
            </p>
          </div>
        )}

        {activeTab === "routes" ? (
          projection.edges.length === 0 ? (
            <div className="rounded-[var(--app-radius-small)] border border-dashed border-[var(--app-border)] px-3 py-4 text-center text-[length:var(--app-font-size-auxiliary)] text-[var(--app-muted-foreground)]">
              暂无成员间通信路线记录。
            </div>
          ) : (
            <div className="space-y-3">
              <div className="grid gap-1.5">
                {projection.edges.map((edge) => {
                  const from = nodesById.get(edge.fromNodeId);
                  const to = nodesById.get(edge.toNodeId);
                  const isSelected = activeEdge?.id === edge.id;
                  return (
                    <button
                      className={cn(
                        "grid w-full gap-1 rounded-[var(--app-radius-small)] border bg-[var(--app-panel)] px-2.5 py-2 text-left transition-colors",
                        isSelected
                          ? "border-[var(--app-accent)] shadow-xs"
                          : "border-[var(--app-border)] hover:border-[color-mix(in_srgb,var(--app-accent)_45%,var(--app-border))]",
                      )}
                      data-inspector-edge={edge.id}
                      key={edge.id}
                      type="button"
                      onClick={() => onSelectEdge(edge.id)}
                    >
                      <div className="flex min-w-0 items-center justify-between gap-2">
                        <span className="inline-flex min-w-0 items-center gap-1.5 text-[length:var(--app-font-size-control)] font-medium text-[var(--app-foreground)]">
                          <span className="truncate">{from?.name ?? "未知 Agent"}</span>
                          <ArrowRight aria-hidden="true" className="shrink-0 text-[var(--app-muted-foreground)]" size={12} />
                          <span className="truncate">{to?.name ?? "未知 Agent"}</span>
                        </span>
                        <span className="flex shrink-0 items-center gap-1.5">
                          <span className={cn("rounded-[var(--app-radius-small)] px-1.5 py-0.5 text-[11px] font-medium", edgeStateBadgeClass(edge.state))}>
                            {edgeStateLabel(edge.state)}
                          </span>
                          <span className="tabular-nums text-[11px] text-[var(--app-muted-foreground)]">
                            {edge.messageCount} 条
                          </span>
                        </span>
                      </div>
                      {edge.purposes.length > 0 ? (
                        <div className="truncate text-[11px] text-[var(--app-muted-foreground)]">
                          {edge.purposes.join(" · ")}
                        </div>
                      ) : null}
                    </button>
                  );
                })}
              </div>

              {activeEdge !== null ? (
                <div className="border-t border-[var(--app-border)] pt-3">
                  <EdgeMessagePreviewList
                    edge={activeEdge}
                    fromConversationId={activeEdgeFrom?.conversationId ?? null}
                    items={loadedTimelineItems}
                    toConversationId={activeEdgeTo?.conversationId ?? null}
                  />
                </div>
              ) : null}
            </div>
          )
        ) : null}

        {activeTab === "members" ? (
          <div className="grid gap-2">
            {projection.nodes.map((node) => {
              const isSelected = selectedNodeId === node.id;
              return (
                <div
                  className={cn(
                    "grid gap-2 rounded-[var(--app-radius-small)] border bg-[var(--app-panel)] p-3 transition-colors",
                    isSelected
                      ? "border-[var(--app-accent)] shadow-xs"
                      : "border-[var(--app-border)]",
                  )}
                  data-inspector-node={node.id}
                  key={node.id}
                >
                  <div className="flex min-w-0 items-center justify-between gap-2">
                    <button
                      className="flex min-w-0 flex-1 items-center gap-2 text-left"
                      type="button"
                      onClick={() => onSelectNode(node.id)}
                    >
                      <AgentAvatar
                        avatar={{ icon: node.avatarIcon ?? "bot", kind: "icon" }}
                        size="compact"
                        {...(node.runStatus === "running" ? { status: "running" as const } : {})}
                      />
                      <span className="min-w-0">
                        <span className="block truncate text-[length:var(--app-font-size-control)] font-semibold text-[var(--app-foreground)]">
                          {node.name}
                        </span>
                        <span className="block truncate text-[11px] text-[var(--app-muted-foreground)]">
                          {node.role}
                        </span>
                      </span>
                    </button>
                    <span className={cn("shrink-0 rounded-[var(--app-radius-small)] px-1.5 py-0.5 text-[11px] font-medium", nodeStatusBadgeClass(node.runStatus))}>
                      {runStatusLabel(node.runStatus)}
                    </span>
                  </div>
                  <p className="m-0 whitespace-pre-wrap break-words text-[12px] leading-relaxed text-[var(--app-foreground)]">
                    {node.latestOutput ?? (node.runStatus === "running" || node.runStatus === "queued" ? "等待 Agent 输出…" : "暂无输出记录")}
                  </p>
                  {node.conversationId !== null && (onOpenConversation !== undefined || onNavigateToConversation !== undefined) ? (
                    <div className="flex flex-wrap items-center gap-3 pt-0.5 text-[11px]">
                      {onOpenConversation === undefined ? null : (
                        <button
                          className="inline-flex items-center gap-1 text-[var(--app-accent)] hover:underline"
                          type="button"
                          onClick={() => onOpenConversation(node.conversationId!)}
                        >
                          <PanelRightOpen aria-hidden="true" size={12} />
                          在侧边打开
                        </button>
                      )}
                      {onNavigateToConversation === undefined ? null : (
                        <button
                          className="inline-flex items-center gap-1 text-[var(--app-muted-foreground)] hover:text-[var(--app-foreground)]"
                          type="button"
                          onClick={() => onNavigateToConversation(node.conversationId!)}
                        >
                          <ArrowUpRight aria-hidden="true" size={12} />
                          跳转对话
                        </button>
                      )}
                    </div>
                  ) : null}
                </div>
              );
            })}
          </div>
        ) : null}
      </div>
    </section>
  );
}
