import { useEffect, useState } from "react";
import type { AgentClient } from "@agent/client";
import type { ConversationToolItem } from "@agent/protocol";

type LoadedTool = { key: string; detail: ConversationToolItem | null };

export function useToolPayload(client: AgentClient, item: ConversationToolItem, mode: "raw" | "display" | null) {
  const [loaded, setLoaded] = useState<LoadedTool | null>(null);
  const { conversationId, runId, id } = item;
  // The eye opens a point-in-time snapshot. Timeline reconciliation, progress
  // updates and new props must not subscribe the dialog to subsequent calls.
  const key = mode && [conversationId, runId, id, mode, mode === "display" ? item.status : ""].join("/");
  useEffect(() => {
    if (!mode || !key) return;
    let current = true;
    void client.listConversationTimelinePage({
      conversationId, aroundItemId: id, limit: 20,
      ...(mode === "raw" ? { rawTool: true } : { displayTool: true }),
    }).then(page => {
      if (!current) return;
      const detail = page.items.find(entry => entry.id === id);
      setLoaded({ key, detail: detail?.kind === "tool" && !detail.deferredPayload
        && detail.conversationId === conversationId && detail.runId === runId ? detail : null });
    }).catch(() => {
      if (current) setLoaded({ key, detail: null });
    });
    return () => { current = false; };
  }, [client, conversationId, runId, id, key, mode]);

  // Closing releases the snapshot. Reopening explicitly reads the latest version.
  if (loaded && loaded.key !== key) setLoaded(null);
  if (!key) return item;
  return loaded?.key === key ? loaded.detail : undefined;
}
