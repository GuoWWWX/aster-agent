// @vitest-environment jsdom
import { act, type ComponentProps } from "react";
import { createRoot } from "react-dom/client";
import { afterEach, expect, it, vi } from "vitest";
import { MockAgentClient, type AgentClient } from "@agent/client";
import type { ProjectSummary, WorkspaceTerminalTabCloseRequest, WorkspaceTerminalTabOpenRequest } from "@agent/protocol";
import { TooltipProvider } from "@agent/ui";
import { useWorkbenchUiStore } from "../../stores/workbench-ui-store.js";
import { useProjectTree } from "../projects/tree/use-project-tree.js";
import { toProjectSession } from "../projects/sessions/project-session-model.js";
import { RightSidebarWorkspace } from "./right-sidebar-workspace.js";
import type { TerminalWorkspace } from "./tools/terminal-workspace.js";

vi.mock("./tools/terminal-workspace.js", () => ({
  TerminalWorkspace: ({ projectId, session }: ComponentProps<typeof TerminalWorkspace>) =>
    <div data-terminal-project={projectId} data-terminal-session={session?.sessionId ?? "manual"} />,
}));

afterEach(() => { vi.restoreAllMocks(); vi.unstubAllGlobals(); document.body.replaceChildren(); });

it("routes independent and project conversations, rejects mismatches, and closes after a conversation switch", async () => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  vi.stubGlobal("ResizeObserver", class { observe() {} unobserve() {} disconnect() {} });
  const client: AgentClient = new MockAgentClient();
  const independent = toProjectSession(await client.createConversation({}));
  const other = toProjectSession(await client.createConversation({}));
  const project: ProjectSummary = { id: crypto.randomUUID(), name: "other project", rootPath: "C:/fixture", isPinned: false };
  const projectSession = { ...other, projectId: project.id };
  const prior = client.getCapabilities.bind(client);
  vi.spyOn(client, "getCapabilities").mockImplementation(async () => ({ ...await prior(), pty: true }));
  let receive: (request: WorkspaceTerminalTabOpenRequest) => void = () => {};
  let close: (request: WorkspaceTerminalTabCloseRequest) => void = () => {};
  vi.spyOn(client, "onWorkspaceTerminalTabOpenRequested").mockImplementation(listener => { receive = listener; return () => {}; });
  vi.spyOn(client, "onWorkspaceTerminalTabCloseRequested").mockImplementation(listener => { close = listener; return () => {}; });
  const ack = vi.spyOn(client, "confirmWorkspaceTerminalTabOpened");
  const container = document.createElement("div");
  document.body.append(container);
  const root = createRoot(container);
  useWorkbenchUiStore.setState({ activeActivity: "conversations", filePanelOpenByConversationId: {}, isFilePanelOpen: true });
  function Harness({ selected, activeProject }: { selected: typeof independent; activeProject: ProjectSummary | null }) {
    const tree = useProjectTree(client);
    return <TooltipProvider><RightSidebarWorkspace activeProject={activeProject} activeSession={selected} agentClient={client}
      fileOpenRequest={null} teamMemberOpenRequest={null} onLocateProject={() => {}}
      onLocateSession={() => {}} onSessionViewed={() => {}} onSessionUpdated={() => {}} tree={tree} /></TooltipProvider>;
  }
  const show = async (selected: typeof independent, activeProject: ProjectSummary | null) => {
    await act(async () => { root.render(<Harness selected={selected} activeProject={activeProject} />); for (let i = 0; i < 10; i++) await Promise.resolve(); });
  };
  const request = (conversationId: string, projectId: string, sessionId = crypto.randomUUID()): WorkspaceTerminalTabOpenRequest =>
    ({ conversationId, projectId, requestedName: "SSH fixture", requestId: crypto.randomUUID(), session: { projectId, sessionId, shellLabel: "PowerShell" } });
  try {
    await show(independent, project);
    const valid = request(independent.id, independent.id);
    await act(async () => { receive(valid); await Promise.resolve(); });
    expect(ack).toHaveBeenLastCalledWith({ requestId: valid.requestId, resolvedName: "SSH fixture" });
    expect(container.querySelector('[data-terminal-project="' + independent.id + '"]')).not.toBeNull();
    const repeated = { ...valid, requestId: crypto.randomUUID() };
    await act(async () => { receive(repeated); await Promise.resolve(); });
    expect(ack).toHaveBeenLastCalledWith({ requestId: repeated.requestId, resolvedName: "SSH fixture" });
    expect(container.querySelectorAll('[data-terminal-session="' + valid.session.sessionId + '"]')).toHaveLength(1);
    const wrong = request(independent.id, project.id);
    await act(async () => { receive(wrong); await Promise.resolve(); });
    expect(ack).toHaveBeenLastCalledWith({ requestId: wrong.requestId, reason: "workspace_mismatch" });
    const foreign = request(other.id, other.id);
    await act(async () => { receive(foreign); await Promise.resolve(); });
    expect(ack).toHaveBeenLastCalledWith({ requestId: foreign.requestId, reason: "conversation_not_visible" });
    await show(projectSession, project);
    await act(async () => { close({ conversationId: independent.id, sessionId: valid.session.sessionId }); await Promise.resolve(); });
    expect(container.querySelector('[data-terminal-session="' + valid.session.sessionId + '"]')).toBeNull();
    const bound = request(projectSession.id, project.id);
    await act(async () => { receive(bound); await Promise.resolve(); });
    expect(ack).toHaveBeenLastCalledWith({ requestId: bound.requestId, resolvedName: "SSH fixture" });
    expect(container.querySelector('[data-terminal-project="' + project.id + '"]')).not.toBeNull();
  } finally {
    act(() => root.unmount());
  }
});
