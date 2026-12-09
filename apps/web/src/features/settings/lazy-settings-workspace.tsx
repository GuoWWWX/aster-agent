import { lazy, Suspense, type ReactElement } from "react";
import { LoadingState } from "@agent/ui";
import type { AgentClient } from "@agent/client";

const SettingsWorkspaceChunk = lazy(async () => {
  const module = await import("./settings-workspace.js");
  return { default: module.SettingsWorkspace };
});

export function LazySettingsWorkspace({
  active = true,
  agentClient,
}: {
  active?: boolean;
  agentClient: AgentClient;
}): ReactElement {
  return (
    <Suspense fallback={<LoadingState label="正在加载设置" className="flex-1 self-stretch" />}>
      <SettingsWorkspaceChunk active={active} agentClient={agentClient} />
    </Suspense>
  );
}
