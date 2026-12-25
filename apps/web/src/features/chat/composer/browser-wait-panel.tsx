import { ShieldAlert } from "lucide-react";
import { useEffect, useState } from "react";
import type { AgentClient } from "@agent/client";
import type { ConversationRunEvent } from "@agent/protocol";
import { observeRunEvent } from "../../../shared/conversation-events.js";

type Notice = Extract<ConversationRunEvent, { type: "browser.wait" }>;

export function BrowserWaitPanel({ agentClient, conversationId }: { agentClient: AgentClient; conversationId: string }) {
  const [notice, setNotice] = useState<Notice | null>(null);
  useEffect(() => {
    const dispose = observeRunEvent(agentClient, "browser.wait", event => {
      if (event.type !== "browser.wait" || event.conversationId !== conversationId) return;
      setNotice(current => {
        if (event.reason === "done") return current?.runId === event.runId ? null : current;
        if (current?.runId === event.runId && current.host === event.host && current.reason === event.reason) return current;
        return event;
      });
    });
    const finish = observeRunEvent(agentClient, "run.finished", event => {
      if (event.type !== "run.finished" || event.conversationId !== conversationId) return;
      setNotice(current => current?.runId === event.runId ? null : current);
    });
    return () => { dispose(); finish(); };
  }, [agentClient, conversationId]);

  if (!notice || notice.conversationId !== conversationId) return null;
  const blocked = notice.reason === "certificate";
  return (
    <div role="status" className="mb-2 flex min-w-0 items-center gap-3 rounded-xl border border-[var(--app-border)] bg-[var(--app-panel)] px-4 py-3 text-[length:var(--app-font-size-control)]">
      <ShieldAlert aria-hidden size={18} className="shrink-0 text-[var(--app-destructive)]" />
      <div className="min-w-0 leading-relaxed">
        <div className="font-medium [overflow-wrap:anywhere]">
          {blocked ? "等待你核对网站证书" : "正在等待本机浏览器"} · {notice.host}
        </div>
        <div className="text-[var(--app-muted-foreground)]">
          {blocked ? "请在原标签页核实网站身份。确认无误并进入网站后，任务会自动继续。无法核实时请停止任务。"
            : "如果浏览器弹出登录证书选择框，请在浏览器中选择并确认。"}
        </div>
      </div>
    </div>
  );
}
