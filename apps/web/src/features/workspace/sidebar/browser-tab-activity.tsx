import { createContext, useContext, useEffect, useState, type ReactNode } from "react";
import type { AgentClient } from "@agent/client";

const OperatingTab = createContext<string | null>(null);

// Keep activity local to the tab strip. Consecutive input refreshes the timer
// without publishing another render for the same tab.
export function WorkspaceTabStrip({ agentClient, children }: { agentClient: AgentClient; children: ReactNode }) {
  const [sessionId, setSessionId] = useState<string | null>(null);
  useEffect(() => {
    let timer: ReturnType<typeof setTimeout> | undefined;
    const unsubscribe = agentClient.onManagedBrowserEvent(event => {
      if (event.type !== "agentInteraction") return;
      clearTimeout(timer);
      setSessionId(event.sessionId);
      timer = setTimeout(() => setSessionId(null), 2800);
    });
    return () => {
      clearTimeout(timer);
      unsubscribe();
    };
  }, [agentClient]);

  return <OperatingTab.Provider value={sessionId}>
    <div className="right-sidebar-workspace__tabs-row">{children}</div>
  </OperatingTab.Provider>;
}

export function useOperatingBrowserTab() {
  return useContext(OperatingTab);
}

export function BrowserControlPointer({ size = 14 }: { size?: number }) {
  return <svg width={size} height={size} viewBox="0 0 24 24" className="shrink-0" role="img" aria-label="AI 正在操作">
    <path d="M4 2 20 13.8 13.3 14l3.1 6.2-3.8 1.9-3.1-6.3L4 21Z" fill="#000" stroke="#fff" strokeWidth="2" strokeLinejoin="round" />
  </svg>;
}
