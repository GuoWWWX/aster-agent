// @vitest-environment jsdom
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { ConversationSummary } from "@agent/protocol";
import { TooltipProvider } from "@agent/ui";
import { MockAgentClient } from "@agent/client";
import type { ProjectSession } from "../projects/sessions/project-session-model.js";
import { ProjectNavigatorCompanionsSection } from "./project-navigator-companions-section.js";
import { useCompanionsStore } from "./use-companions-store.js";

let root: Root | null = null;

beforeEach(() => {
  Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });
});

afterEach(() => {
  act(() => root?.unmount());
  root = null;
  document.body.replaceChildren();
  useCompanionsStore.setState({ companions: [], isLoaded: false, watchers: [] });
});

describe("ProjectNavigatorCompanionsSection", () => {
  it("renders compact ordinary-conversation-sized static rows and opens persistent parallel conversation", async () => {
    const client = new MockAgentClient();
    const initial = await client.getCompanionState();
    const wechatWatcher = await client.saveCompanionWatcher({
      companionId: initial.companions[0]!.id,
      enabled: true,
      name: "微信通知",
      projectId: null,
      promptTemplate: "识别消息并回答",
      trigger: { channel: "wechat", kind: "channel_webhook" },
    });
    const extraCompanion = await client.saveCompanion({
      avatar: { kind: "preset", preset: "fox" },
      enabled: true,
      instructions: "辅助代码排查",
      name: "小狐巡检",
      permissionMode: "full_access",
      projectScope: { mode: "selected", projectIds: ["00000000-0000-4000-8000-000000000001"] },
      role: "研发巡检",
      skillIds: [],
    });
    const snapshot = await client.getCompanionState();
    useCompanionsStore.setState({
      companions: snapshot.companions.map((c) =>
        c.id === extraCompanion.id
          ? { ...c, quotaCircuitOpen: true, quotaPausedReason: "所有模型额度已耗尽" }
          : c,
      ),
      isLoaded: true,
      watchers: snapshot.watchers,
    });

    const onSelectSession = vi.fn<(sessionId: string) => void>();
    const onUpsertSession = vi.fn<(conversation: ConversationSummary) => void>();
    const container = document.createElement("div");
    document.body.append(container);
    root = createRoot(container);

    act(() => {
      root?.render(
        <TooltipProvider>
          <ProjectNavigatorCompanionsSection
            activeSessionId={null}
            agentClient={client}
            normalizedQuery=""
            projects={[]}
            sessionsById={new Map<string, ProjectSession>()}
            onSelectSession={onSelectSession}
            onUpsertSession={onUpsertSession}
          />
        </TooltipProvider>,
      );
    });

    // Sidebar list rows must match ordinary conversation rows with static toolbar-size avatar (never animated AgentPresenceCompanion)
    expect(container.querySelector("[data-agent-presence]")).toBeNull();
    const section = container.querySelector('section[aria-label="智能助手"]');
    expect(section).not.toBeNull();
    expect(section?.textContent).toContain("智能助手");
    expect(section?.querySelector('button[aria-label="新建智能助手"]')).not.toBeNull();
    const defaultRow = container.querySelector('[data-companion-id="global-companion"]')!;
    const defaultBtn = defaultRow.querySelector<HTMLButtonElement>(".project-navigator__session")!;
    expect(defaultBtn.textContent).toContain("云朵管家");
    expect(defaultRow.querySelector('[data-size="toolbar"][data-avatar-preset="cloud"]')).not.toBeNull();
    expect(defaultRow.querySelector('[aria-label="监听中 1"]')).not.toBeNull();

    const pausedRow = container.querySelector(`[data-companion-id="${extraCompanion.id}"]`)!;
    expect(pausedRow.querySelector<HTMLButtonElement>(".project-navigator__session")?.textContent).toContain("小狐巡检");
    expect(pausedRow.querySelector('[aria-label="无额度已暂停"]')).not.toBeNull();

    await act(async () => {
      defaultBtn.click();
      await Promise.resolve();
    });
    expect(onUpsertSession).toHaveBeenCalledTimes(1);
    expect(onSelectSession).toHaveBeenCalledTimes(1);
    const createdSession = onUpsertSession.mock.calls[0]?.[0];
    expect(createdSession?.coordinationMode).toBe("parallel_queue");

    const ensure = vi.spyOn(client, "ensureCompanionConversation");
    const snapshotRead = vi.spyOn(client, "getCompanionState");
    const bound: ProjectSession = { ...createdSession!, agentId: "global-companion", pinOrder: null };
    const renderBound = (session: ProjectSession) => act(() => {
      root?.render(<TooltipProvider>
        <ProjectNavigatorCompanionsSection activeSessionId={null} agentClient={client} normalizedQuery=""
          sessionsById={new Map([[session.id, session]])} onSelectSession={onSelectSession}
          onUpsertSession={onUpsertSession} />
      </TooltipProvider>);
    });
    renderBound(bound);
    act(() => defaultBtn.click());
    expect(onSelectSession).toHaveBeenCalledTimes(2);
    expect(onSelectSession).toHaveBeenLastCalledWith(bound.id);
    expect(ensure).not.toHaveBeenCalled();
    expect(snapshotRead).not.toHaveBeenCalled();
    renderBound({ ...bound, isArchived: true });
    await act(async () => { defaultBtn.click(); await Promise.resolve(); });
    expect(ensure).toHaveBeenCalledOnce();

    await act(async () => {
      await useCompanionsStore.getState().triggerWatcher(client, {
        payload: "请帮我检查最新邮箱通知",
        sender: "微信联系人",
        watcherId: wechatWatcher.id,
      });
    });
    expect(useCompanionsStore.getState().watchers.find((w) => w.id === wechatWatcher.id)?.triggerCount).toBe(1);
  });
});
