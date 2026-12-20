// @vitest-environment jsdom
import { act } from "react";
import { createRoot } from "react-dom/client";
import { afterEach, expect, it, vi } from "vitest";
import { MockAgentClient } from "@agent/client";
import { conversationRunEventSchema, DEFAULT_AGENT_DIRECTORY_CONFIGURATION, type ConversationRunEvent } from "@agent/protocol";
import { useTeamNavigatorState } from "./use-team-navigator-state.js";

afterEach(() => { vi.useRealTimers(); vi.unstubAllGlobals(); });

it("skips ordinary creation and tools but coalesces a real team event burst into one summary request", async () => {
  vi.useFakeTimers();
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  const client = new MockAgentClient();
  const conversation = await client.createConversation({ projectId: null });
  const listNavigation = vi.spyOn(client, "listTeamNavigation").mockResolvedValue({ instances: [], workItems: [] });
  const listItems = vi.spyOn(client, "listTeamWorkItems");
  let receive: (event: ConversationRunEvent) => void = () => undefined;
  vi.spyOn(client, "onConversationRunEvent").mockImplementation(listener => { receive = listener; return () => undefined; });
  const roots = document.createElement("div");
  document.body.append(roots);
  const root = createRoot(roots);
  const teams = DEFAULT_AGENT_DIRECTORY_CONFIGURATION.teams;
  const noop = (): void => {};
  function Mounted() {
    useTeamNavigatorState({ agentClient: client, teams, refreshSessions: () => Promise.resolve(),
      selectProject: noop, setActiveActivity: noop, setProjectTeamsInNavigator: () => Promise.resolve(true) });
    return null;
  }
  try {
    await act(() => { root.render(<Mounted />); return Promise.resolve(); });
    expect(listNavigation).toHaveBeenCalledOnce();
    listNavigation.mockClear();
    const runId = crypto.randomUUID();
    await act(async () => {
      receive({ type: "conversation.updated", conversation });
      receive(conversationRunEventSchema.parse({ type: "tool.completed", runId, conversationId: conversation.id, fileChange: null,
        tool: { id: crypto.randomUUID(), kind: "tool", runId, conversationId: conversation.id,
          createdAt: conversation.createdAt, name: "read_file", arguments: "{}", result: "ok", status: "completed", diff: null } }));
      await vi.advanceTimersByTimeAsync(160);
    });
    expect(listNavigation).not.toHaveBeenCalled();
    expect(listItems).not.toHaveBeenCalled();
    await act(async () => {
      receive({ type: "conversation.updated", conversation: { ...conversation, teamId: teams[0]!.id } });
      receive({ type: "collaboration.changed", conversationId: conversation.id, teamInstanceId: crypto.randomUUID() });
      await vi.advanceTimersByTimeAsync(160);
    });
    expect(listNavigation).toHaveBeenCalledOnce();
    expect(listItems).not.toHaveBeenCalled();
  } finally { act(() => root.unmount()); roots.remove(); }
});
