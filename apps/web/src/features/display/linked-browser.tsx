import { ExternalLink, Globe, X } from "lucide-react";
import { useState } from "react";
import { create } from "zustand";
import { Button, IconButton } from "@agent/ui";
import type { AgentClient } from "@agent/client";
import type { ControlPreview } from "@agent/protocol";
import { useWorkbenchUiStore } from "../../stores/workbench-ui-store.js";

type Link = { conversationId: string; preview: ControlPreview };
const useLink = create<{ current: Link | null }>(() => ({ current: null }));

export async function revealBrowser(client: AgentClient, link: Link) {
  if (link.preview.source === "local_browser_control") {
    useLink.setState({ current: link });
    useWorkbenchUiStore.getState().setFilePanelOpenForConversation(link.conversationId, true);
    return;
  }
  useLink.setState({ current: null });
  await client.controlPreview({ action: "locate", conversationId: link.conversationId, toolId: link.preview.toolId });
}

export function LinkedBrowserCard({ client, conversationId }: { client: AgentClient; conversationId?: string | undefined }) {
  const link = useLink(state => state.current);
  const [failed, setFailed] = useState<string | null>(null);
  if (!link || link.conversationId !== conversationId) return null;
  const { preview } = link;
  return <section className="flex shrink-0 flex-wrap items-center gap-2 border-b border-[var(--app-border)] p-2">
    <Globe size={16} className="shrink-0" />
    <span className="min-w-0 flex-1 truncate" title={preview.domain}>本机浏览器 · {preview.domain || "外部标签"}</span>
    <Button size="sm" variant="outline" onClick={() => {
      setFailed(null);
      void client.controlPreview({ action: "locate", conversationId, toolId: preview.toolId }).catch(() => setFailed(preview.toolId));
    }}><ExternalLink size={16} />定位到原标签</Button>
    <IconButton label="关闭标签信息" size="compact" onClick={() => useLink.setState({ current: null })}><X size={16} /></IconButton>
    {failed === preview.toolId && <span role="alert" className="w-full">原标签已关闭或连接已断开。</span>}
  </section>;
}
