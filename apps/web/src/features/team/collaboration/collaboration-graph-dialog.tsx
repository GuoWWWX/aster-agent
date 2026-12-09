import type { ReactElement, ReactNode } from "react";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogTitle,
} from "@agent/ui";
import type { TeamCollaborationProjection } from "@agent/protocol";
import { GitBranch } from "lucide-react";
import type { AgentClient } from "@agent/client";
import { CollaborationGraphInspector } from "./collaboration-graph-inspector.js";
import { CollaborationStatusChip } from "./collaboration-graph-summary.js";

/** Fullscreen lightbox dialog hosting an enlarged interactive graph alongside the detail inspector. */
export function CollaborationGraphDialog({
  agentClient,
  graph,
  onNavigateToConversation,
  onOpenChange,
  onOpenConversation,
  onSelectEdge,
  onSelectNode,
  open,
  projection,
  selectedEdgeId,
  selectedNodeId,
  title,
}: {
  agentClient?: AgentClient | undefined;
  graph: ReactNode;
  onNavigateToConversation?: ((conversationId: string) => void) | undefined;
  onOpenChange: (open: boolean) => void;
  onOpenConversation?: ((conversationId: string) => void) | undefined;
  onSelectEdge: (edgeId: string | null) => void;
  onSelectNode: (nodeId: string | null) => void;
  open: boolean;
  projection: TeamCollaborationProjection;
  selectedEdgeId: string | null;
  selectedNodeId: string | null;
  title?: string | undefined;
}): ReactElement {
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent
        aria-label={title ?? "Agent 团队协作画板"}
        className="flex h-[min(780px,88vh)] w-[min(1160px,94vw)] max-w-none flex-col overflow-hidden p-0"
      >
        <div className="flex h-12 shrink-0 items-center justify-between gap-2 border-b border-[var(--app-border)] px-4 pr-12">
          <div className="flex min-w-0 items-center gap-2">
            <GitBranch aria-hidden="true" className="shrink-0 text-[var(--app-accent)]" size={16} />
            <DialogTitle className="m-0 truncate text-[length:var(--app-font-size-subtitle)] font-semibold text-[var(--app-foreground)]">
              {title ?? "Agent 协作计划与实时通信"}
            </DialogTitle>
            <CollaborationStatusChip
              isLive={projection.isLive}
              workItemStatus={projection.workItemStatus}
            />
          </div>
          <span className="shrink-0 text-[length:var(--app-font-size-auxiliary)] text-[var(--app-muted-foreground)]">
            {projection.plan === null ? "尚未发布计划" : `计划 v${projection.plan.revision}`}
            {` · ${projection.summary.messageCount} 条消息`}
          </span>
        </div>
        <DialogDescription className="sr-only">
          查看团队协作图节点输出、计划说明与通信路线详情。
        </DialogDescription>

        <div className="@container grid min-h-0 flex-1 grid-cols-[minmax(0,1fr)_400px] @max-[780px]:grid-cols-1 @max-[780px]:grid-rows-[minmax(260px,1fr)_minmax(220px,320px)]">
          <div className="min-h-0 min-w-0 overflow-hidden">
            {graph}
          </div>
          <CollaborationGraphInspector
            agentClient={agentClient}
            mode="side"
            projection={projection}
            selectedEdgeId={selectedEdgeId}
            selectedNodeId={selectedNodeId}
            onSelectEdge={onSelectEdge}
            onSelectNode={onSelectNode}
            {...(onNavigateToConversation === undefined ? {} : {
              onNavigateToConversation: (conversationId: string) => {
                onOpenChange(false);
                onNavigateToConversation(conversationId);
              },
            })}
            {...(onOpenConversation === undefined ? {} : {
              onOpenConversation: (conversationId: string) => {
                onOpenChange(false);
                onOpenConversation(conversationId);
              },
            })}
          />
        </div>
      </DialogContent>
    </Dialog>
  );
}
