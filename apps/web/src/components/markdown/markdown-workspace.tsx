import type { AgentClient } from "@agent/client";
import { createContext, useContext, useMemo, type ReactElement, type ReactNode } from "react";
import type { WorkspaceFileRevealTarget } from "./workspace-file-link.js";

export type AgentMarkdownWorkspaceContextValue = {
  conversationId?: string | undefined;
  onOpenFile?: ((path: string, reveal?: WorkspaceFileRevealTarget) => void) | undefined;
  projectId?: string | null | undefined;
  projectRootPath?: string | null | undefined;
  agentClient?: AgentClient | undefined;
};

const WorkspaceFileContext = createContext<AgentMarkdownWorkspaceContextValue>({});

export function AgentMarkdownWorkspaceScope({
  conversationId,
  onOpenFile,
  projectId,
  projectRootPath,
  agentClient,
  children,
}: AgentMarkdownWorkspaceContextValue & { children: ReactNode }): ReactElement {
  const value = useMemo<AgentMarkdownWorkspaceContextValue>(
    () => ({ onOpenFile, projectId, projectRootPath, agentClient, conversationId }),
    [onOpenFile, projectId, projectRootPath, agentClient, conversationId],
  );
  return <WorkspaceFileContext.Provider value={value}>{children}</WorkspaceFileContext.Provider>;
}

/** Reads workspace file actions and context provided by the nearest `AgentMarkdownWorkspaceScope`. */
export function useAgentMarkdownWorkspace(): AgentMarkdownWorkspaceContextValue {
  return useContext(WorkspaceFileContext);
}
