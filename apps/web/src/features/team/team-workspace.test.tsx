// @vitest-environment jsdom

import { act, type ReactElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import type {
  ConversationRunEvent,
  ConversationSummary,
  ListTeamWorkItemsInput,
  PublishTeamWorkItemInput,
  SubmitTeamWorkItemInput,
  TeamWorkItemExecutionView,
  TeamWorkItemView,
  UpdateTeamWorkItemInput,
} from "@agent/protocol";
import { DEFAULT_AGENT_DIRECTORY_CONFIGURATION } from "@agent/protocol";
import { afterEach, beforeEach, describe, expect, it } from "vitest";

import { MockAgentClient } from "@agent/client";
import { TooltipProvider } from "@agent/ui";
import { useAgentDirectoryStore } from "../../stores/agent-directory-store.js";
import { TeamWorkspace } from "./team-workspace.js";

let root: Root | null = null;

beforeEach(() => {
  Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });
  useAgentDirectoryStore.getState().hydrate(structuredClone(DEFAULT_AGENT_DIRECTORY_CONFIGURATION));
});

afterEach(() => {
  act(() => root?.unmount());
  root = null;
  document.body.replaceChildren();
});

function renderTeamWorkspace(workspace: ReactElement): void {
  root?.render(<TooltipProvider>{workspace}</TooltipProvider>);
}

describe("TeamWorkspace", () => {
  it("renders a single-row toolbar with board/list switch and hides drawer until a card is clicked", () => {
    const container = document.createElement("div");
    document.body.append(container);
    root = createRoot(container);
    act(() => renderTeamWorkspace(
      <TeamWorkspace
        agentClient={new MockAgentClient()}
        onOpenConversation={() => undefined}
        projects={[{
          id: "00000000-0000-4000-8000-000000000001",
          name: "Mock Project",
          rootPath: "C:/mock-project",
        }]}
      />,
    ));

    const tabs = [...container.querySelectorAll<HTMLButtonElement>('.team-view-switcher [role="tab"]')];
    expect(tabs.map((tab) => tab.textContent)).toEqual(["看板", "列表"]);
    expect(tabs[0]?.getAttribute("aria-selected")).toBe("true");
    expect(container.querySelector('[data-team-detail-drawer="true"]')).toBeNull();
    expect(container.querySelector('[aria-label="新建团队任务"]')).not.toBeNull();
    expect(container.querySelector('[aria-label="按项目筛选"]')).not.toBeNull();
    expect(container.querySelector(".team-workspace__toolbar")).not.toBeNull();
    expect(container.querySelector('[aria-label="搜索看板任务"]')).not.toBeNull();

    act(() => tabs[1]?.click());
    expect(tabs[1]?.getAttribute("aria-selected")).toBe("true");
    expect(container.querySelector('[aria-label="任务列表视图"]')).not.toBeNull();
  });

  it("creates and publishes a project-linked task from the team page", async () => {
    const client = new TeamWorkspaceCreateClient();
    const team = DEFAULT_AGENT_DIRECTORY_CONFIGURATION.teams[0];
    if (team === undefined) throw new Error("Default team fixture is unavailable.");
    const project = {
      id: "00000000-0000-4000-8000-000000000001",
      name: "Mock Project",
      rootPath: "C:/mock-project",
    };
    const instance = await client.createTeamInstance({
      projectId: project.id,
      scope: "project",
      teamId: team.id,
    });
    const container = document.createElement("div");
    document.body.append(container);
    root = createRoot(container);
    await act(async () => {
      renderTeamWorkspace(
        <TeamWorkspace
          agentClient={client}
          onOpenConversation={() => undefined}
          projects={[project]}
        />,
      );
      await flushTeamWorkspace();
    });

    act(() => container.querySelector<HTMLButtonElement>('[aria-label="新建团队任务"]')?.click());
    const title = document.querySelector<HTMLInputElement>('[aria-label="任务标题"]');
    const requirement = document.querySelector<HTMLTextAreaElement>('[aria-label="任务需求"]');
    const acceptance = document.querySelector<HTMLTextAreaElement>('[aria-label="验收条件"]');
    act(() => {
      setNativeInputValue(title, "补齐项目任务评论");
      title?.dispatchEvent(new Event("input", { bubbles: true }));
      setNativeTextValue(requirement, "实现任务评论，并确保普通评论不会触发 Agent Run。");
      requirement?.dispatchEvent(new Event("input", { bubbles: true }));
      setNativeTextValue(acceptance, "评论刷新后仍存在\n只有明确返工才启动 Run");
      acceptance?.dispatchEvent(new Event("input", { bubbles: true }));
    });
    await act(async () => {
      document.querySelector<HTMLButtonElement>('[aria-label="创建并发布团队任务"]')?.click();
      await flushTeamWorkspace();
    });

    expect(client.submitRequests).toEqual([expect.objectContaining({
      acceptanceCriteria: ["评论刷新后仍存在", "只有明确返工才启动 Run"],
      executionScope: "project",
      projectId: project.id,
      requirement: "实现任务评论，并确保普通评论不会触发 Agent Run。",
      teamInstanceId: instance.id,
      title: "补齐项目任务评论",
    })]);
    expect(document.querySelector('[role="dialog"]')).toBeNull();
  });

  it("edits a queued requirement in place instead of creating a second WorkItem", async () => {
    const client = new TeamWorkspaceEditClient();
    const team = DEFAULT_AGENT_DIRECTORY_CONFIGURATION.teams[0];
    if (team === undefined) throw new Error("Default team fixture is unavailable.");
    const created = await client.submitTeamWorkItem({
      acceptanceCriteria: [],
      permissionMode: "ask_before_changes",
      priority: "normal",
      projectId: "00000000-0000-4000-8000-000000000001",
      requirement: "先投递的需求。",
      teamId: team.id,
      title: "先投递的需求",
    });

    const container = document.createElement("div");
    document.body.append(container);
    root = createRoot(container);
    await act(async () => {
      renderTeamWorkspace(
        <TeamWorkspace
          agentClient={client}
          onOpenConversation={() => undefined}
          projects={[{
            id: "00000000-0000-4000-8000-000000000001",
            name: "Mock Project",
            rootPath: "C:/mock-project",
          }]}
        />,
      );
      await flushTeamWorkspace();
    });
    expect(container.querySelector('[aria-label="向团队发送需求"]')).toBeNull();
    expect(container.querySelector('[data-team-detail-drawer="true"]')).toBeNull();

    const cardButton = container.querySelector<HTMLButtonElement>(".team-workitem-board__card-main");
    expect(cardButton).not.toBeNull();
    await act(async () => {
      cardButton?.click();
      await flushTeamWorkspace();
    });

    const editButton = container.querySelector<HTMLButtonElement>('[aria-label="修改任务"]');
    expect(editButton).not.toBeNull();
    act(() => editButton?.click());

    const titleInput = document.querySelector<HTMLInputElement>('[aria-label="修改任务标题"]');
    const textarea = document.querySelector<HTMLTextAreaElement>('[aria-label="修改任务需求"]');
    expect(titleInput?.value).toBe(created.title);
    expect(textarea?.value).toBe(created.requirement);
    act(() => {
      setNativeInputValue(titleInput, "修改后的需求，仍然使用同一个任务。");
      titleInput?.dispatchEvent(new Event("input", { bubbles: true }));
      setNativeTextValue(textarea, "修改后的需求，仍然使用同一个任务。");
      textarea?.dispatchEvent(new Event("input", { bubbles: true }));
    });
    const saveButton = [...document.querySelectorAll<HTMLButtonElement>("button")]
      .find((button) => button.textContent?.includes("保存修改"));
    expect(saveButton).not.toBeUndefined();
    await act(async () => {
      saveButton?.click();
      await flushTeamWorkspace();
    });

    expect(client.updateRequests).toEqual([{
      requirement: "修改后的需求，仍然使用同一个任务。",
      title: "修改后的需求，仍然使用同一个任务。",
      workItemId: created.id,
    }]);
    expect(await client.listTeamWorkItems({ teamId: team.id })).toEqual([
      expect.objectContaining({
        id: created.id,
        requirement: "修改后的需求，仍然使用同一个任务。",
        title: "修改后的需求，仍然使用同一个任务。",
      }),
    ]);
  });

  it("opens the detail drawer with on-demand collaboration graph and without a comment composer", async () => {
    const client = new MockAgentClient();
    const team = DEFAULT_AGENT_DIRECTORY_CONFIGURATION.teams[0];
    if (team === undefined) throw new Error("Default team fixture is unavailable.");
    const created = await client.submitTeamWorkItem({
      acceptanceCriteria: [],
      permissionMode: "ask_before_changes",
      priority: "normal",
      projectId: "00000000-0000-4000-8000-000000000001",
      requirement: "先完成任务，再通过任务详情查看结果与协作图。",
      teamId: team.id,
      title: "任务详情抽屉",
    });
    const container = document.createElement("div");
    document.body.append(container);
    root = createRoot(container);
    await act(async () => {
      renderTeamWorkspace(
        <TeamWorkspace
          agentClient={client}
          onOpenConversation={() => undefined}
          projects={[{
            id: "00000000-0000-4000-8000-000000000001",
            name: "Mock Project",
            rootPath: "C:/mock-project",
          }]}
        />,
      );
      await flushTeamWorkspace();
    });

    await act(async () => {
      container.querySelector<HTMLButtonElement>(".team-workitem-board__card-main")?.click();
      await flushTeamWorkspace();
    });
    expect(created.id).not.toHaveLength(0);
    const drawer = container.querySelector('[data-team-detail-drawer="true"]');
    expect(drawer).not.toBeNull();
    expect(drawer?.textContent).toContain("需求说明");
    expect(container.querySelector('[data-team-drawer-graph="true"]')).toBeNull();
    expect(container.querySelector('[aria-label="添加任务评论"]')).toBeNull();
    expect(container.querySelector('[aria-label="发表评论"]')).toBeNull();

    const graphToggle = [...(drawer?.querySelectorAll<HTMLButtonElement>("button") ?? [])]
      .find((button) => button.textContent?.includes("协作图"));
    expect(graphToggle).not.toBeUndefined();
    act(() => graphToggle?.click());
    expect(container.querySelector('[data-team-drawer-graph="true"]')).not.toBeNull();
  });

  it("refreshes the roster when a newly delegated member reports its Conversation", async () => {
    const client = new TeamWorkspaceEventClient({
      agents: [],
      workItemId: "00000000-0000-4000-8000-000000000000",
    });
    const team = DEFAULT_AGENT_DIRECTORY_CONFIGURATION.teams[0];
    if (team === undefined) throw new Error("Default team fixture is unavailable.");
    const workItem = await client.submitTeamWorkItem({
      acceptanceCriteria: [],
      permissionMode: "ask_before_changes",
      priority: "normal",
      projectId: "00000000-0000-4000-8000-000000000001",
      requirement: `让 Team Lead 委派一名开发成员。${"请保持任务概要紧凑展示，并把长需求默认收起。".repeat(12)}`,
      teamId: team.id,
      title: "委派开发成员",
    });
    const lead = createTeamConversation({
      id: "00000000-0000-4000-8000-000000000101",
      teamWorkItemId: workItem.id,
      threadKind: "team_lead",
      title: "Team Lead · 委派开发成员",
    });
    const member = createTeamConversation({
      id: "00000000-0000-4000-8000-000000000102",
      parentConversationId: lead.id,
      teamWorkItemId: workItem.id,
      threadKind: "subagent",
      title: "Implementer · 实现功能",
    });
    client.execution = {
      agents: [{
        agent: {
          id: "team-lead",
          instructions: "负责委派。",
          isDefault: true,
          name: "Team Lead",
          role: "负责人",
        },
        conversation: lead,
        delegation: null,
        depth: 0,
      }],
      workItemId: workItem.id,
    };

    const container = document.createElement("div");
    document.body.append(container);
    root = createRoot(container);
    await act(async () => {
      renderTeamWorkspace(
        <TeamWorkspace
          agentClient={client}
          onOpenConversation={() => undefined}
          projects={[{
            id: "00000000-0000-4000-8000-000000000001",
            name: "Mock Project",
            rootPath: "C:/mock-project",
          }]}
        />,
      );
      await flushTeamWorkspace();
    });
    await act(async () => {
      await flushTeamWorkspace();
    });

    await act(async () => {
      container.querySelector<HTMLButtonElement>(".team-workitem-board__card-main")?.click();
      await flushTeamWorkspace();
    });
    await act(async () => {
      await flushTeamWorkspace();
    });
    const drawer = container.querySelector('[data-team-detail-drawer="true"]');
    expect(drawer).not.toBeNull();
    expect(drawer?.querySelector('[aria-label="任务需求"]')?.textContent).toContain(workItem.requirement);
    expect(drawer?.textContent).toContain("展开全文");
    expect(drawer?.textContent).toContain("P2");
    expect(drawer?.textContent).toContain("打开主对话");
    expect(drawer?.textContent).toContain("Team Lead");
    expect(drawer?.textContent).not.toContain("Implementer");
    expect(client.executionRequests).toContain(workItem.id);

    client.execution = {
      agents: [
        ...client.execution.agents,
        {
          agent: {
            id: "implementer",
            instructions: "实现功能。",
            isDefault: false,
            name: "Implementer",
            role: "开发",
          },
          conversation: member,
          delegation: {
            id: "00000000-0000-4000-8000-000000000103",
            status: "running",
            title: "实现功能",
          },
          depth: 1,
        },
      ],
      workItemId: workItem.id,
    };
    await act(async () => {
      client.emit({ conversation: member, type: "conversation.updated" });
      await new Promise<void>((resolve) => window.setTimeout(resolve, 100));
      await flushTeamWorkspace();
    });
    await act(async () => {
      await flushTeamWorkspace();
    });

    expect(container.textContent).toContain("Implementer");
  });

  it("refreshes the selected team projection once after a related run but ignores other runs", async () => {
    const client = new TeamWorkspaceEventClient({
      agents: [],
      workItemId: "00000000-0000-4000-8000-000000000000",
    });
    const team = DEFAULT_AGENT_DIRECTORY_CONFIGURATION.teams[0];
    if (team === undefined) throw new Error("Default team fixture is unavailable.");
    const workItem = await client.submitTeamWorkItem({
      acceptanceCriteria: [],
      permissionMode: "ask_before_changes",
      priority: "normal",
      projectId: "00000000-0000-4000-8000-000000000001",
      requirement: "验证成员回执刷新。",
      teamId: team.id,
      title: "验证成员回执刷新",
    });
    const lead = createTeamConversation({
      id: "00000000-0000-4000-8000-000000000111",
      teamWorkItemId: workItem.id,
      threadKind: "team_lead",
      title: "Team Lead · 验证成员回执刷新",
    });
    client.execution = {
      agents: [{ agent: null, conversation: lead, delegation: null, depth: 0 }],
      workItemId: workItem.id,
    };

    const container = document.createElement("div");
    document.body.append(container);
    root = createRoot(container);
    await act(async () => {
      renderTeamWorkspace(
        <TeamWorkspace
          agentClient={client}
          onOpenConversation={() => undefined}
          projects={[{
            id: "00000000-0000-4000-8000-000000000001",
            name: "Mock Project",
            rootPath: "C:/mock-project",
          }]}
        />,
      );
      await flushTeamWorkspace();
    });
    await act(async () => {
      container.querySelector<HTMLButtonElement>(".team-workitem-board__card-main")?.click();
      await flushTeamWorkspace();
    });
    const requestCountBeforeFinish = client.projectionRequests.length;
    await act(async () => {
      client.emit({ agentError: null, conversationId: crypto.randomUUID(), error: null, runId: crypto.randomUUID(),
        status: "completed", type: "run.finished" });
      await new Promise<void>((resolve) => window.setTimeout(resolve, 120));
    });
    expect(client.projectionRequests).toHaveLength(requestCountBeforeFinish);

    await act(async () => {
      client.emit({
        agentError: null,
        conversationId: lead.id,
        error: null,
        runId: "00000000-0000-4000-8000-000000000112",
        status: "completed",
        type: "run.finished",
      });
      await new Promise<void>((resolve) => window.setTimeout(resolve, 150));
      await flushTeamWorkspace();
    });

    expect(client.projectionRequests).toHaveLength(requestCountBeforeFinish + 1);
  });

  it("publishes an unhandled blocked WorkItem from the detail drawer", async () => {
    const client = new TeamWorkspacePublishClient();
    const team = DEFAULT_AGENT_DIRECTORY_CONFIGURATION.teams[0];
    if (team === undefined) throw new Error("Default team fixture is unavailable.");
    const workItem = await client.submitTeamWorkItem({
      acceptanceCriteria: [],
      permissionMode: "ask_before_changes",
      priority: "normal",
      projectId: "00000000-0000-4000-8000-000000000001",
      requirement: "重新发布未形成执行计划的任务。",
      teamId: team.id,
      title: "重新发布未处理任务",
    });

    const container = document.createElement("div");
    document.body.append(container);
    root = createRoot(container);
    await act(async () => {
      renderTeamWorkspace(
        <TeamWorkspace
          agentClient={client}
          onOpenConversation={() => undefined}
          projects={[{
            id: "00000000-0000-4000-8000-000000000001",
            name: "Mock Project",
            rootPath: "C:/mock-project",
          }]}
        />,
      );
      await flushTeamWorkspace();
    });
    await act(async () => {
      container.querySelector<HTMLButtonElement>(".team-workitem-board__card-main")?.click();
      await flushTeamWorkspace();
    });

    const publishButton = [...container.querySelectorAll<HTMLButtonElement>(
      '[data-team-detail-drawer="true"] button',
    )].find((button) => button.textContent?.includes("重新发布"));
    expect(publishButton).not.toBeUndefined();

    await act(async () => {
      publishButton?.click();
      await flushTeamWorkspace();
    });

    expect(client.publishRequests).toEqual([{ workItemId: workItem.id }]);
    expect([...container.querySelectorAll<HTMLButtonElement>(
      '[data-team-detail-drawer="true"] button',
    )].some((button) => button.textContent?.includes("重新发布"))).toBe(false);
  });
});

class TeamWorkspaceEventClient extends MockAgentClient {
  public execution: TeamWorkItemExecutionView;

  public readonly executionRequests: string[] = [];

  public readonly projectionRequests: string[] = [];

  private readonly listeners = new Set<(event: ConversationRunEvent) => void>();

  public constructor(execution: TeamWorkItemExecutionView) {
    super();
    this.execution = execution;
  }

  public override getTeamWorkItemExecution(workItemId: string): Promise<TeamWorkItemExecutionView> {
    this.executionRequests.push(workItemId);
    return Promise.resolve({ ...structuredClone(this.execution), workItemId });
  }

  public override getTeamCollaborationProjection(workItemId: string) {
    this.projectionRequests.push(workItemId);
    return super.getTeamCollaborationProjection(workItemId);
  }

  public override onConversationRunEvent(
    listener: (event: ConversationRunEvent) => void,
  ): () => void {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  }

  public emit(event: ConversationRunEvent): void {
    this.listeners.forEach((listener) => listener(event));
  }
}

class TeamWorkspacePublishClient extends MockAgentClient {
  public readonly publishRequests: PublishTeamWorkItemInput[] = [];

  private isPublished = false;

  public override async listTeamWorkItems(
    input: ListTeamWorkItemsInput,
  ): Promise<TeamWorkItemView[]> {
    const items = await super.listTeamWorkItems(input);
    return items.map((item) => ({
      ...item,
      blockedReason: this.isPublished ? null : "应用退出后等待用户重新发布。",
      status: this.isPublished ? "running" : "blocked",
    }));
  }

  public override async publishTeamWorkItem(
    input: PublishTeamWorkItemInput,
  ): Promise<TeamWorkItemView> {
    this.publishRequests.push(input);
    this.isPublished = true;
    const [item] = await this.listTeamWorkItems({});
    if (item === undefined) throw new Error("Publish fixture WorkItem is unavailable.");
    return item;
  }
}

class TeamWorkspaceEditClient extends MockAgentClient {
  public readonly updateRequests: UpdateTeamWorkItemInput[] = [];

  public override updateTeamWorkItem(input: UpdateTeamWorkItemInput) {
    this.updateRequests.push(input);
    return super.updateTeamWorkItem(input);
  }
}

class TeamWorkspaceCreateClient extends MockAgentClient {
  public readonly submitRequests: SubmitTeamWorkItemInput[] = [];

  public override submitTeamWorkItem(input: SubmitTeamWorkItemInput) {
    this.submitRequests.push(input);
    return super.submitTeamWorkItem(input);
  }
}

function createTeamConversation({
  id,
  parentConversationId = null,
  teamWorkItemId,
  threadKind,
  title,
}: {
  id: string;
  parentConversationId?: string | null;
  teamWorkItemId: string;
  threadKind: ConversationSummary["threadKind"];
  title: string;
}): ConversationSummary {
  const timestamp = "2026-08-29T00:00:00.000Z";
  return {
    activeSubagentCount: 0,
    activeRunId: "00000000-0000-4000-8000-000000000104",
    agentId: null,
    archivedAt: null,
    avatarIcon: null,
    createdAt: timestamp,
    hasUnreadResult: false,
    id,
    isArchived: false,
    isPinned: false,
    lastRunStatus: "running",
    modelSelection: null,
    parentConversationId,
    pinOrder: null,
    projectId: "00000000-0000-4000-8000-000000000001",
    subagentTaskStatus: threadKind === "subagent" ? "running" : null,
    teamId: "default-team",
    teamWorkItemId,
    threadKind,
    title,
    updatedAt: timestamp,
    workspaceRootPath: "C:/mock-project",
  };
}

async function flushTeamWorkspace(): Promise<void> {
  for (let index = 0; index < 3; index += 1) {
    await new Promise<void>((resolve) => window.setTimeout(resolve, 0));
    await Promise.resolve();
  }
}

function setNativeTextValue(
  element: HTMLTextAreaElement | null,
  value: string,
): void {
  if (element === null) throw new Error("Expected a Team WorkItem textarea.");
  const descriptor = Object.getOwnPropertyDescriptor(
    HTMLTextAreaElement.prototype,
    "value",
  );
  if (descriptor === undefined) throw new Error("Textarea value setter is unavailable.");
  Reflect.set(HTMLTextAreaElement.prototype, "value", value, element);
}

function setNativeInputValue(
  element: HTMLInputElement | null,
  value: string,
): void {
  if (element === null) throw new Error("Expected a Team WorkItem input.");
  const descriptor = Object.getOwnPropertyDescriptor(
    HTMLInputElement.prototype,
    "value",
  );
  if (descriptor === undefined) throw new Error("Input value setter is unavailable.");
  Reflect.set(HTMLInputElement.prototype, "value", value, element);
}
