import { TooltipAnchor } from "@agent/ui";
import { useEffect, useState, type ReactElement } from "react";
import type { AgentClient } from "@agent/client";
import { formatConversationTime } from "../../chat/timeline/chat-message-meta.js";
import {
  fetchConversationPreview,
  getCachedConversationPreview,
  type ConversationPreviewSnippet,
} from "../sessions/conversation-preview-cache.js";
import { sessionStatusLabel } from "./navigator-session-status.js";
import type { ProjectSession } from "../sessions/project-session-model.js";

/** Renders a right-opening hover preview card showing a conversation's title and latest snippet. */
export function SessionPreviewTooltip({
  agentClient,
  children,
  session,
}: {
  agentClient?: AgentClient | undefined;
  children: ReactElement;
  session: ProjectSession;
}): ReactElement {
  const cacheKey = `${session.id}:${session.updatedAt ?? ""}`;
  const [open, setOpen] = useState(false);
  const [hasOpened, setHasOpened] = useState(false);
  if (open && !hasOpened) {
    setHasOpened(true);
  }
  const [loaded, setLoaded] = useState<{
    key: string;
    preview: ConversationPreviewSnippet;
  } | null>(null);
  const cachedPreview = hasOpened ? getCachedConversationPreview(session) : null;

  useEffect(() => {
    if (!open || agentClient === undefined || cachedPreview !== null) return;
    let disposed = false;
    void fetchConversationPreview(agentClient, session).then((result) => {
      if (!disposed) {
        setLoaded({ key: cacheKey, preview: result });
      }
    });
    return () => {
      disposed = true;
    };
  }, [agentClient, cacheKey, cachedPreview, open, session]);

  let content: ReactElement | null = null;
  if (hasOpened) {
    const preview = cachedPreview ?? (loaded?.key === cacheKey ? loaded.preview : null);
    const statusLabel = sessionStatusLabel(session);
    const rawTimestamp = preview?.createdAt ?? session.updatedAt;
    const timestampLabel = rawTimestamp === undefined ? "" : formatConversationTime(rawTimestamp);
    const isLoadingPreview = open && agentClient !== undefined && preview === null;
    content = (
      <div className="min-w-0">
        <div className="line-clamp-2 break-words text-[length:var(--app-font-size-control)] font-semibold leading-snug text-[var(--app-foreground)]">
          {session.title}
        </div>
        {statusLabel !== null || timestampLabel.length > 0 ? (
          <div className="mt-1 flex items-center gap-1.5 text-[length:var(--app-font-size-caption)] text-[var(--app-subtle-foreground)]">
            {statusLabel !== null ? (
              <span className="truncate font-medium text-[var(--app-muted-foreground)]">
                {statusLabel}
              </span>
            ) : null}
            {statusLabel !== null && timestampLabel.length > 0 ? (
              <span aria-hidden="true">·</span>
            ) : null}
            {timestampLabel.length > 0 ? (
              <span className="shrink-0">{timestampLabel}</span>
            ) : null}
          </div>
        ) : null}
        {isLoadingPreview || preview !== null ? (
          <p className="mt-1.5 mb-0 line-clamp-3 break-words text-[length:var(--app-font-size-auxiliary)] font-normal leading-[1.45] text-[var(--app-muted-foreground)]">
            {isLoadingPreview ? "正在加载最近内容…" : preview?.text}
          </p>
        ) : null}
      </div>
    );
  }

  return (
    <TooltipAnchor
      side="right"
      sideOffset={10}
      interactive={false}
      delay={280}
      hideArrow
      onOpenChange={setOpen}
      contentClassName="w-[264px] max-w-[264px] rounded-[10px] border border-[var(--app-popover-border)] bg-[var(--app-popover)] px-3 py-2.5 text-[var(--app-foreground)] shadow-[var(--app-shadow-popup)]"
      content={content}
    >
      {children}
    </TooltipAnchor>
  );
}
