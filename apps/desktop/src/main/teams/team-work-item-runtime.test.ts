import {
  DEFAULT_AGENT_DIRECTORY_CONFIGURATION,
  type ConversationModelSelection,
  type ConversationRunEvent,
  type SendConversationMessageInput,
} from "@agent/protocol";
import { afterEach, describe, expect, it, vi } from "vitest";

import type { AgentRuntime } from "../agent/agent-runtime.js";
import type { ModelCredentialStore } from "../model/model-credential-store.js";
import type { ProjectRegistry } from "@agent/core";
import { AgentDatabase } from "../storage/agent-database.js";
import type { ConversationLifecycleService } from "../storage/conversation-lifecycle-service.js";
import { TeamWorkItemRuntime } from "./team-work-item-runtime.js";

const databases: AgentDatabase[] = [];

afterEach(() => {
  databases.splice(0).forEach((database) => database.close());
});

describe("TeamWorkItemRuntime", () => {
  it("executes an independent Team task with its persistent members and no project lookup", () => {
    const database = new AgentDatabase(":memory:"); databases.push(database);
    const directory = structuredClone(DEFAULT_AGENT_DIRECTORY_CONFIGURATION);
    database.syncTeamDirectory(directory);
    const selection = { providerId: crypto.randomUUID(), modelId: "fixture-model", reasoning: null };
    const getProject = vi.fn();
    const sendMessage = vi.fn((input: SendConversationMessageInput, _emit: unknown, options?: { beforeRunScheduled?: (accepted: { runId: string }) => void }) => {
      const run = database.createRunWithUserMessage(input.conversationId, input.content, selection.modelId);
      options?.beforeRunScheduled?.({ runId: run.runId });
      return { kind: "started" as const, runId: run.runId, userMessage: run.userMessage };
    });
    const lifecycle = { createConversation: (projectId: string | null, options: Parameters<AgentDatabase["createConversation"]>[1]) => database.createConversation(projectId, options) } as unknown as ConversationLifecycleService;
    const runtime = new TeamWorkItemRuntime(database, lifecycle, { sendMessage } as unknown as AgentRuntime,
      { getPreferredSelection: () => selection } as ModelCredentialStore, { getProject } as unknown as ProjectRegistry, { getConfiguration: () => directory });
    const instance = runtime.createInstance({ teamId: "default-team", scope: "global" });
    expect(database.getConversation(instance.rootConversationId!).permissionMode).toBe("full_access");
    expect(database.listTeamMemberConversations(instance.rootConversationId!).every(member => member.permissionMode === "full_access")).toBe(true);
    const roleId = directory.teams[0]!.memberIds.find(id => id !== directory.teams[0]!.leadAgentId)!;
    const workers = runtime.resizeWorkers({ conversationId: instance.rootConversationId!, agentId: roleId, count: 2 });
    expect(workers).toHaveLength(2);
    expect(workers[0]?.id).not.toBe(workers[1]?.id);
    const busy = database.createRunWithUserMessage(workers[1]!.id, "仍在执行的任务", selection.modelId);
    expect(() => runtime.resizeWorkers({ conversationId: instance.rootConversationId!, agentId: roleId, count: 1 })).toThrow("仍有执行");
    database.finishRun(busy.runId, "completed", null);
    expect(runtime.resizeWorkers({ conversationId: instance.rootConversationId!, agentId: roleId, count: 1 })).toHaveLength(1);
    expect(database.getConversation(workers[1]!.id).isArchived).toBe(true);
    const submitted = runtime.submit({ teamId: instance.teamId, teamInstanceId: instance.id, projectId: null,
      title: "独立调研", requirement: "检查资料并交付结论", acceptanceCriteria: [], priority: "normal", permissionMode: "full_access" }, () => undefined);
    expect(database.getTeamWorkItem(submitted.id)).toMatchObject({ projectId: null, permissionMode: "full_access", status: "running", executionConversationId: instance.rootConversationId });
    expect(getProject).not.toHaveBeenCalled();
    expect(sendMessage.mock.calls[0]?.[0]).toMatchObject({ conversationId: instance.rootConversationId, permissionMode: "full_access" });
    expect(database.listTeamMemberConversations(instance.rootConversationId!).every(member => member.projectId === null)).toBe(true);
    expect(database.getTeamTaskContext(instance.rootConversationId!, { limit: 10 }).tasks).toMatchObject([{ id: submitted.id, title: "独立调研" }]);
    database.addTeamWorkItemComment({ workItemId: submitted.id, content: "同一个任务的新一轮沟通" });
    expect(database.getTeamTaskContext(workers[0]!.id, { limit: 10 }).tasks).toHaveLength(1);
    const stranger = database.createConversation(null);
    expect(() => database.getTeamTaskContext(stranger.id, { limit: 10 })).toThrow("不属于");
    for (let index = 0; index < 24; index += 1) {
      database.createTeamWorkItem({ teamId: instance.teamId, teamInstanceId: instance.id, projectId: null,
        title: "独立任务 " + index, requirement: "详细需求".repeat(500), acceptanceCriteria: [], priority: "normal", permissionMode: "full_access" }, selection);
    }
    const context = database.getTeamTaskContext(workers[0]!.id, { limit: 20 });
    expect(JSON.stringify(context).length).toBeLessThan(17_000);
    expect(context.nextBeforeWorkItemId).not.toBeNull();
    const older = database.getTeamTaskContext(workers[0]!.id, { limit: 20, beforeWorkItemId: context.nextBeforeWorkItemId! });
    expect(new Set([...context.tasks, ...older.tasks].map(task => task.id)).size).toBe(25);
    expect(database.getTeamTaskContext(workers[0]!.id, { limit: 20, memberConversationId: workers[0]!.id }).tasks).toHaveLength(0);
    expect(() => database.getTeamTaskContext(workers[0]!.id, { limit: 21 })).toThrow("最多");
    const other = runtime.createInstance({ teamId: "default-team", scope: "global" });
    const otherTask = database.createTeamWorkItem({ teamId: other.teamId, teamInstanceId: other.id, projectId: null,
      title: "其他团队任务", requirement: "不得跨团队读取", acceptanceCriteria: [], priority: "normal", permissionMode: "full_access" }, selection);
    expect(() => database.getTeamTaskContext(workers[0]!.id, { limit: 10, beforeWorkItemId: otherTask.id })).toThrow("不属于");
    expect(() => database.getTeamTaskContext(workers[0]!.id, { limit: 10, memberConversationId: other.rootConversationId! })).toThrow("不属于");
  });
  it("continues an answered Team question through the WorkItem lifecycle and frozen model policy", () => {
    const database = new AgentDatabase(":memory:"); databases.push(database);
    database.syncTeamDirectory(structuredClone(DEFAULT_AGENT_DIRECTORY_CONFIGURATION));
    const project = { id: crypto.randomUUID(), name: "Question fixture", rootPath: "D:\\workspace\\question-fixture", isPinned: false };
    database.saveProject(project);
    const source = database.createConversation(project.id);
    const instance = database.createTeamInstance({ teamId: "default-team", projectId: project.id, scope: "project" });
    const selection = { providerId: crypto.randomUUID(), modelId: "fixture-model", reasoning: null };
    const workItem = database.createTeamWorkItem({ teamId: "default-team", teamInstanceId: instance.id, projectId: project.id, sourceConversationId: source.id,
      title: "范围确认", requirement: "检查页面", acceptanceCriteria: [], priority: "normal", permissionMode: "read_only" }, selection);
    const lead = database.createConversation(project.id, { threadKind: "team_lead", teamId: "default-team", parentConversationId: source.id });
    const first = database.createRunWithUserMessage(lead.id, "ask", selection.modelId);
    database.startTeamWorkItem(workItem.id, lead.id, first.runId); database.finishRun(first.runId, "completed", null);
    database.finishTeamWorkItemRun({ workItemId: workItem.id, conversationId: lead.id, runId: first.runId, status: "completed", error: null, resultSummary: "等待范围" });
    const send = vi.fn((input: SendConversationMessageInput, _emit: (event: ConversationRunEvent) => void, options?: { beforeRunScheduled?: (value: { runId: string }) => void }) => {
      const run = database.createRunWithUserMessage(input.conversationId, input.content, input.modelId ?? selection.modelId);
      options?.beforeRunScheduled?.({ runId: run.runId });
      return { kind: "started" as const, runId: run.runId, userMessage: run.userMessage };
    });
    const runtime = new TeamWorkItemRuntime(database, {} as ConversationLifecycleService, { sendMessage: send } as unknown as AgentRuntime,
      {} as ModelCredentialStore, {} as ProjectRegistry, { getConfiguration: () => structuredClone(DEFAULT_AGENT_DIRECTORY_CONFIGURATION) });
    const questionId = crypto.randomUUID();
    runtime.deliverQuestionAnswer({ conversationId: lead.id, content: "用户回答：设置页面", permissionMode: "full_access", modelId: "wrong", reasoning: { kind: "effort", value: "high" } }, questionId, () => undefined);
    expect(send.mock.calls[0]?.[0]).toMatchObject({ modelId: selection.modelId, providerId: selection.providerId, permissionMode: "read_only", deliveryMode: "steer" });
    expect(send.mock.calls[0]?.[0]).not.toHaveProperty("reasoning");
    expect(send.mock.calls[0]?.[2]).toMatchObject({ questionAnswerId: questionId, allowManagedTeamWorkItemExecution: true });
    expect(database.getTeamWorkItem(workItem.id)).toMatchObject({ status: "running", revision: 2 });
  });
  it("provisions manually created project and conversation Team instances with every configured member", () => {
    const database = new AgentDatabase(":memory:");
    databases.push(database);
    const directory = structuredClone(DEFAULT_AGENT_DIRECTORY_CONFIGURATION);
    database.syncTeamDirectory(directory);
    const project = {
      id: "00000000-0000-4000-8000-000000000071",
      isPinned: false,
      name: "Scoped Team fixture",
      rootPath: "D:\\workspace\\scoped-team",
    };
    database.saveProject(project);
    const source = database.createConversation(project.id);
    const lifecycle = {
      createConversation(
        projectId: string | null,
        options: Parameters<AgentDatabase["createConversation"]>[1],
      ) {
        return database.createConversation(projectId, options);
      },
    } as unknown as ConversationLifecycleService;
    const runtime = new TeamWorkItemRuntime(
      database,
      lifecycle,
      {} as AgentRuntime,
      {} as ModelCredentialStore,
      {} as ProjectRegistry,
      { getConfiguration: () => structuredClone(directory) },
    );

    const projectInstance = runtime.createInstance({
      projectId: project.id,
      scope: "project",
      teamId: "default-team",
    });
    const conversationInstance = runtime.createInstance({
      projectId: project.id,
      scope: "conversation",
      sourceConversationId: source.id,
      teamId: "default-team",
    });
    const team = directory.teams[0]!;
    const projectRoot = database.getConversation(projectInstance.rootConversationId!);
    const conversationRoot = database.getConversation(conversationInstance.rootConversationId!);

    expect(projectRoot).toMatchObject({
      parentConversationId: null,
      projectId: project.id,
      threadKind: "team_lead",
    });
    expect(conversationRoot).toMatchObject({
      parentConversationId: source.id,
      projectId: project.id,
      threadKind: "team_lead",
    });
    expect(database.listTeamMemberConversations(projectRoot.id)).toHaveLength(
      team.memberIds.length - 1,
    );
    expect(database.listTeamMemberConversations(conversationRoot.id)).toHaveLength(
      team.memberIds.length - 1,
    );
  });

  it("moves a reusable Team between global and project scope with all participant conversations", () => {
    const database = new AgentDatabase(":memory:");
    databases.push(database);
    const directory = structuredClone(DEFAULT_AGENT_DIRECTORY_CONFIGURATION);
    database.syncTeamDirectory(directory);
    const project = {
      id: "00000000-0000-4000-8000-000000000091",
      isPinned: false,
      name: "Editable Team fixture",
      rootPath: "D:\\workspace\\editable-team",
    };
    database.saveProject(project);
    const lifecycle = {
      createConversation(
        projectId: string | null,
        options: Parameters<AgentDatabase["createConversation"]>[1],
      ) {
        return database.createConversation(projectId, options);
      },
    } as unknown as ConversationLifecycleService;
    const runtime = new TeamWorkItemRuntime(
      database,
      lifecycle,
      {} as AgentRuntime,
      {} as ModelCredentialStore,
      {} as ProjectRegistry,
      { getConfiguration: () => structuredClone(directory) },
    );
    const globalInstance = runtime.createInstance({
      name: "共享交付组",
      scope: "global",
      teamId: "default-team",
    });
    const rootId = globalInstance.rootConversationId!;

    const projectInstance = runtime.renameInstance({
      name: "项目交付组",
      projectId: project.id,
      teamInstanceId: globalInstance.id,
    });

    expect(projectInstance).toMatchObject({
      name: "项目交付组",
      projectId: project.id,
      scope: "project",
    });
    expect(database.getConversation(rootId)).toMatchObject({
      projectId: project.id,
      title: "Team Lead · 项目交付组",
    });
    expect(database.listTeamMemberConversations(rootId).every(
      (conversation) => conversation.projectId === project.id,
    )).toBe(true);
    expect(database.getTeamExecutionConversation({
      projectId: project.id,
      sourceConversationId: null,
      teamId: globalInstance.teamId,
      teamInstanceId: globalInstance.id,
    })?.id).toBe(rootId);

    const sharedAgain = runtime.renameInstance({
      name: "共享交付组",
      projectId: null,
      teamInstanceId: globalInstance.id,
    });
    expect(sharedAgain).toMatchObject({ projectId: null, scope: "global" });
    expect(database.getConversation(rootId).projectId).toBeNull();
    expect(database.listTeamMemberConversations(rootId).every(
      (conversation) => conversation.projectId === null,
    )).toBe(true);
    expect(database.getTeamExecutionConversation({
      projectId: project.id,
      sourceConversationId: null,
      teamId: globalInstance.teamId,
      teamInstanceId: globalInstance.id,
    })).toBeNull();

    const source = database.createConversation(project.id);
    const conversationInstance = runtime.createInstance({
      projectId: project.id,
      scope: "conversation",
      sourceConversationId: source.id,
      teamId: "default-team",
    });
    expect(() => runtime.renameInstance({
      name: conversationInstance.name,
      projectId: null,
      teamInstanceId: conversationInstance.id,
    })).toThrow("retains its source conversation project");
  });

  it("never derives a conversation Team implicitly from another instance", () => {
    const database = new AgentDatabase(":memory:");
    databases.push(database);
    const directory = structuredClone(DEFAULT_AGENT_DIRECTORY_CONFIGURATION);
    database.syncTeamDirectory(directory);
    const project = {
      id: "00000000-0000-4000-8000-000000000081",
      isPinned: false,
      name: "Explicit Team fixture",
      rootPath: "D:\\workspace\\explicit-team",
    };
    database.saveProject(project);
    const source = database.createConversation(project.id);
    const selection = {
      modelId: "deepseek-v4-flash",
      providerId: "00000000-0000-4000-8000-000000000082",
      reasoning: null,
    };
    const runtime = new TeamWorkItemRuntime(
      database,
      {
        createConversation(
          projectId: string | null,
          options: Parameters<AgentDatabase["createConversation"]>[1],
        ) {
          return database.createConversation(projectId, options);
        },
      } as unknown as ConversationLifecycleService,
      {} as AgentRuntime,
      {
        getPreferredSelection: () => selection,
        resolveSelection: () => selection,
      } as unknown as ModelCredentialStore,
      { getProject: () => project } as unknown as ProjectRegistry,
      { getConfiguration: () => structuredClone(directory) },
    );
    const projectInstance = runtime.createInstance({
      projectId: project.id,
      scope: "project",
      teamId: "default-team",
    });

    expect(() => runtime.submit({
      acceptanceCriteria: [],
      executionScope: "conversation",
      permissionMode: "ask_before_changes",
      priority: "normal",
      projectId: project.id,
      requirement: "不得隐式创建团队。",
      sourceConversationId: source.id,
      teamId: "default-team",
      teamInstanceId: projectInstance.id,
      title: "显式团队约束",
    }, () => undefined)).toThrow(
      "Create and select a conversation Team instance before isolated work.",
    );
    expect(database.listTeamInstances({ includeArchived: false })).toHaveLength(1);
    expect(database.listTeamWorkItems({ teamId: "default-team" })).toEqual([]);
  });

  it("creates one durable shared Team conversation per configured member and reuses it", () => {
    const database = new AgentDatabase(":memory:");
    databases.push(database);
    const directory = structuredClone(DEFAULT_AGENT_DIRECTORY_CONFIGURATION);
    database.syncTeamDirectory(directory);
    const lifecycle = {
      createConversation(
        projectId: string | null,
        options: Parameters<AgentDatabase["createConversation"]>[1],
      ) {
        return database.createConversation(projectId, options);
      },
    } as unknown as ConversationLifecycleService;
    const runtime = new TeamWorkItemRuntime(
      database,
      lifecycle,
      {} as AgentRuntime,
      {} as ModelCredentialStore,
      {} as ProjectRegistry,
      { getConfiguration: () => structuredClone(directory) },
    );

    const first = runtime.ensureSharedMemberConversation({
      agentId: "frontend-engineer",
      teamId: "default-team",
    });
    const second = runtime.ensureSharedMemberConversation({
      agentId: "frontend-engineer",
      teamId: "default-team",
    });
    const lead = runtime.ensureSharedMemberConversation({
      agentId: "team-lead",
      teamId: "default-team",
    });

    expect(first.lead).toMatchObject({
      agentId: "team-lead",
      parentConversationId: null,
      projectId: null,
      teamId: "default-team",
      threadKind: "team_lead",
    });
    expect(first.member).toMatchObject({
      agentId: "frontend-engineer",
      parentConversationId: first.lead.id,
      projectId: null,
      teamId: "default-team",
      threadKind: "agent",
    });
    expect(second.member.id).toBe(first.member.id);
    expect(second.lead.id).toBe(first.lead.id);
    expect(lead.member.id).toBe(first.lead.id);
    expect(database.listTeamMemberConversations(first.lead.id)).toHaveLength(1);
    expect(database.listTeamWorkItems({ teamId: "default-team" })).toEqual([]);
  });

  it("runs a WorkItem through AgentRuntime and stops for user acceptance", () => {
    const database = new AgentDatabase(":memory:");
    databases.push(database);
    database.syncTeamDirectory(structuredClone(DEFAULT_AGENT_DIRECTORY_CONFIGURATION));
    const project = {
      id: "00000000-0000-4000-8000-000000000001",
      isPinned: false,
      name: "Runtime fixture",
      rootPath: "D:\\workspace\\runtime-fixture",
    };
    database.saveProject(project);
    const sourceConversation = database.createConversation(project.id);
    const selection = {
      modelId: "deepseek-v4-flash",
      providerId: "00000000-0000-4000-8000-000000000002",
      reasoning: { kind: "effort" as const, value: "high" as const },
    };
    const finish = { current: null as ((event: ConversationRunEvent) => void) | null };
    const sendInputs: SendConversationMessageInput[] = [];
    let executionConversationId: string | null = null;
    const executionConversationOptions: Parameters<AgentDatabase["createConversation"]>[1][] = [];
    const lifecycle = {
      createConversation(projectId: string | null, options: Parameters<AgentDatabase["createConversation"]>[1]) {
        executionConversationOptions.push(options ?? {});
        const conversation = database.createConversation(projectId, options);
        if (options?.threadKind === "team_lead") executionConversationId = conversation.id;
        return conversation;
      },
    } as unknown as ConversationLifecycleService;
    const agentRuntime = {
      sendMessage(
        input: SendConversationMessageInput,
        emit: (event: ConversationRunEvent) => void,
        options?: { beforeRunScheduled?: (accepted: { runId: string; userMessage: unknown }) => void },
      ) {
        sendInputs.push(input);
        if (input.deliveryMode === "steer") {
          return { kind: "pending" as const, pendingMessage: {} };
        }
        const run = database.createRunWithUserMessage(
          input.conversationId,
          input.content,
          input.modelId ?? selection.modelId,
        );
        options?.beforeRunScheduled?.({ runId: run.runId, userMessage: run.userMessage });
        finish.current = emit;
        return { kind: "started" as const, runId: run.runId, userMessage: run.userMessage };
      },
    } as unknown as AgentRuntime;
    const runtime = new TeamWorkItemRuntime(
      database,
      lifecycle,
      agentRuntime,
      {
        getPreferredSelection: () => selection,
        resolveSelection: (rawSelection: ConversationModelSelection) => rawSelection,
      } as unknown as ModelCredentialStore,
      { getProject: () => project } as unknown as ProjectRegistry,
      { getConfiguration: () => structuredClone(DEFAULT_AGENT_DIRECTORY_CONFIGURATION) },
    );
    const instance = runtime.createInstance({
      projectId: project.id,
      scope: "conversation",
      sourceConversationId: sourceConversation.id,
      teamId: "default-team",
    });
    const emitted: ConversationRunEvent[] = [];

    const submitted = runtime.submit({
      acceptanceCriteria: ["自动化测试通过"],
      executionScope: "conversation",
      modelSelection: selection,
      permissionMode: "full_access",
      priority: "high",
      projectId: project.id,
      requirement: "实现一个简单函数并补测试。",
      sourceConversationId: sourceConversation.id,
      teamId: "default-team",
      teamInstanceId: instance.id,
      title: "实现简单函数",
    }, (event) => emitted.push(event));
    const running = runtime.list({ teamId: "default-team" })[0];

    expect(submitted.status).toBe("queued");
    expect(running).toMatchObject({
      modelSelection: selection,
      status: "running",
    });
    expect(typeof running?.executionConversationId).toBe("string");
    expect(executionConversationOptions.find((options) => options?.threadKind === "team_lead")).toMatchObject({
      parentConversationId: sourceConversation.id,
      threadKind: "team_lead",
    });
    if (running === undefined || running.activeRunId === null || executionConversationId === null) {
      throw new Error("Runtime fixture did not start a Team WorkItem Run.");
    }
    expect(database.getConversation(executionConversationId)).toMatchObject({
      parentConversationId: sourceConversation.id,
      teamWorkItemId: submitted.id,
    });
    expect(emitted.some((event) => event.type === "conversation.updated")).toBe(true);
    expect(sendInputs[0]?.content).toContain(
      "每个工作项都必须至少通过 send_agent_message 委派一位持久团队成员",
    );
    expect(sendInputs[0]?.content).toContain("简单任务走短路径");
    expect(sendInputs[0]?.content).toContain(`本次 Run 只允许执行团队工作项 ${submitted.id}`);
    expect(sendInputs[0]?.content).toContain("不得执行、重试、补做或总结任何其他工作项");
    expect(sendInputs[0]?.content).toContain("可复用历史中已经确认的项目事实、架构决定和验证结论");
    const execution = runtime.getExecution({ workItemId: submitted.id });
    expect(execution.workItemId).toBe(submitted.id);
    expect(execution.agents[0]).toMatchObject({
      agent: { id: DEFAULT_AGENT_DIRECTORY_CONFIGURATION.teams[0]?.leadAgentId },
      conversation: { id: executionConversationId },
      delegation: null,
      depth: 0,
    });
    expect(execution.agents.some((agent) => agent.depth === 1)).toBe(true);
    const updatedSelection: ConversationModelSelection = {
      modelId: "deepseek-v4-flash-fast",
      providerId: selection.providerId,
      reasoning: null,
    };
    expect(runtime.updateModelSelection(executionConversationId, updatedSelection)).toMatchObject({
      id: executionConversationId,
      modelSelection: updatedSelection,
    });
    expect(database.getTeamWorkItem(submitted.id)).toMatchObject({
      modelSelection: updatedSelection,
    });
    expect(runtime.update({
      requirement: "实现函数，并补充零值与负数边界测试。",
      title: "实现函数和边界测试",
      workItemId: submitted.id,
    }, (event) => emitted.push(event))).toMatchObject({
      requirement: "实现函数，并补充零值与负数边界测试。",
      status: "running",
    });
    expect(sendInputs.at(-1)).toMatchObject({
      conversationId: executionConversationId,
      deliveryMode: "steer",
    });
    expect(sendInputs.at(-1)?.content).toContain("修改后的完整需求");
    expect(sendInputs.at(-1)?.content).toContain("零值与负数边界测试");
    expect(runtime.sendExecutionGuidance({
      agent: {
        avatarIcon: null,
        id: "unmanaged-agent",
        instructions: "不要使用这个 Agent。",
        isDefault: false,
        name: "Unmanaged Agent",
        role: "unmanaged",
      },
      content: "停止文件修改，只汇报当前进度。",
      conversationId: executionConversationId,
      deliveryMode: "queue",
      modelId: "unmanaged-model",
      permissionMode: "read_only",
      providerId: "00000000-0000-4000-8000-000000000099",
    }, () => undefined)).toMatchObject({ kind: "pending" });
    expect(sendInputs.at(-1)).toMatchObject({
      content: "停止文件修改，只汇报当前进度。",
      conversationId: executionConversationId,
      deliveryMode: "steer",
      modelId: updatedSelection.modelId,
      permissionMode: "full_access",
      providerId: updatedSelection.providerId,
    });
    expect(sendInputs.at(-1)).not.toHaveProperty("agent");
    const finishRun = finish.current;
    if (finishRun === null) throw new Error("Runtime fixture did not retain its event callback.");
    database.appendAssistantTurn({
      content: "实现完成，测试通过。",
      conversationId: executionConversationId,
      messageId: crypto.randomUUID(),
      modelId: selection.modelId,
      runId: running.activeRunId,
      toolCalls: [],
    });
    database.finishRun(running.activeRunId, "completed", null);
    finishRun({
      agentError: null,
      conversationId: executionConversationId,
      error: null,
      runId: running.activeRunId,
      status: "completed",
      type: "run.finished",
    });

    expect(runtime.list({ teamId: "default-team" })[0]).toMatchObject({
      activeRunId: null,
      resultSummary: "实现完成，测试通过。",
      status: "waiting_user",
    });
    const reworked = runtime.requestRework({
      feedback: "只回复返工已收到。",
      workItemId: submitted.id,
    }, (event) => emitted.push(event));
    expect(reworked).toMatchObject({ status: "running" });
    expect(sendInputs.at(-1)?.content).toContain(`本次 Run 只允许执行团队工作项 ${submitted.id}`);
    expect(sendInputs.at(-1)?.content).toContain("原始需求：\n实现函数，并补充零值与负数边界测试。");
    expect(sendInputs.at(-1)?.content).toContain("若历史中的未完成工作与当前工作项冲突，忽略历史工作");
    expect(emitted.at(-1)?.type).toBe("run.finished");
  });

  it("rejects an invalid rework before creating an unowned Run", () => {
    const database = new AgentDatabase(":memory:");
    databases.push(database);
    database.syncTeamDirectory(structuredClone(DEFAULT_AGENT_DIRECTORY_CONFIGURATION));
    const project = {
      id: "00000000-0000-4000-8000-000000000011",
      isPinned: false,
      name: "Rework fixture",
      rootPath: "D:\\workspace\\rework-fixture",
    };
    database.saveProject(project);
    const selection = {
      modelId: "deepseek-v4-flash",
      providerId: "00000000-0000-4000-8000-000000000012",
      reasoning: null,
    };
    const workItem = database.createTeamWorkItem({
      acceptanceCriteria: [],
      modelSelection: selection,
      permissionMode: "full_access",
      priority: "normal",
      projectId: project.id,
      requirement: "等待执行。",
      teamId: "default-team",
      title: "等待执行",
    }, selection);
    let sendCalls = 0;
    const runtime = new TeamWorkItemRuntime(
      database,
      {} as ConversationLifecycleService,
      {
        sendMessage() {
          sendCalls += 1;
          throw new Error("must not run");
        },
      } as unknown as AgentRuntime,
      {
        getPreferredSelection: () => selection,
        resolveSelection: () => selection,
      } as unknown as ModelCredentialStore,
      { getProject: () => project } as unknown as ProjectRegistry,
      { getConfiguration: () => structuredClone(DEFAULT_AGENT_DIRECTORY_CONFIGURATION) },
    );

    expect(() => runtime.requestRework({ feedback: "不应启动", workItemId: workItem.id }, () => undefined))
      .toThrow("Only a WorkItem waiting for acceptance or already completed");
    expect(sendCalls).toBe(0);
  });

  it("keeps work in the queue for a paused Team without starting a Team Lead Run", () => {
    const database = new AgentDatabase(":memory:");
    databases.push(database);
    database.syncTeamDirectory(structuredClone(DEFAULT_AGENT_DIRECTORY_CONFIGURATION));
    const project = {
      id: "00000000-0000-4000-8000-000000000021",
      isPinned: false,
      name: "Paused team fixture",
      rootPath: "D:\\workspace\\paused-team",
    };
    database.saveProject(project);
    const configuration = structuredClone(DEFAULT_AGENT_DIRECTORY_CONFIGURATION);
    configuration.teams[0] = { ...configuration.teams[0]!, enabled: false };
    let sendCalls = 0;
    const selection = {
      modelId: "deepseek-v4-flash",
      providerId: "00000000-0000-4000-8000-000000000022",
      reasoning: null,
    };
    const runtime = new TeamWorkItemRuntime(
      database,
      {} as ConversationLifecycleService,
      {
        sendMessage() {
          sendCalls += 1;
          throw new Error("A paused Team must not start a Run.");
        },
      } as unknown as AgentRuntime,
      {
        getPreferredSelection: () => selection,
        resolveSelection: () => selection,
      } as unknown as ModelCredentialStore,
      { getProject: () => project } as unknown as ProjectRegistry,
      { getConfiguration: () => configuration },
    );
    const instance = database.createTeamInstance({
      projectId: project.id,
      scope: "project",
      teamId: "default-team",
    });

    const submitted = runtime.submit({
      acceptanceCriteria: [],
      permissionMode: "ask_before_changes",
      priority: "normal",
      projectId: project.id,
      requirement: "团队暂停期间仍应接收需求。",
      teamId: "default-team",
      teamInstanceId: instance.id,
      title: "暂停团队入箱",
    }, () => undefined);

    expect(submitted.status).toBe("queued");
    expect(runtime.list({ teamId: "default-team" })[0]).toMatchObject({
      activeRunId: null,
      status: "queued",
    });
    expect(sendCalls).toBe(0);
  });

  it("reuses one project-scoped Team execution across source conversations", () => {
    const database = new AgentDatabase(":memory:");
    databases.push(database);
    const configuration = structuredClone(DEFAULT_AGENT_DIRECTORY_CONFIGURATION);
    configuration.teams[0] = { ...configuration.teams[0]!, maxWorkers: 1 };
    database.syncTeamDirectory(configuration);
    const project = {
      id: "00000000-0000-4000-8000-000000000031",
      isPinned: false,
      name: "Capacity fixture",
      rootPath: "D:\\workspace\\team-capacity",
    };
    database.saveProject(project);
    const selection = {
      modelId: "deepseek-v4-flash",
      providerId: "00000000-0000-4000-8000-000000000032",
      reasoning: null,
    };
    const finishCallbacks = new Map<string, (event: ConversationRunEvent) => void>();
    const lifecycle = {
      createConversation(projectId: string | null, options: Parameters<AgentDatabase["createConversation"]>[1]) {
        return database.createConversation(projectId, options);
      },
    } as unknown as ConversationLifecycleService;
    const runtime = new TeamWorkItemRuntime(
      database,
      lifecycle,
      {
        sendMessage(
          input: { content: string; conversationId: string; modelId?: string },
          emit: (event: ConversationRunEvent) => void,
          options?: { beforeRunScheduled?: (accepted: { runId: string; userMessage: unknown }) => void },
        ) {
          const run = database.createRunWithUserMessage(
            input.conversationId,
            input.content,
            input.modelId ?? selection.modelId,
          );
          options?.beforeRunScheduled?.({ runId: run.runId, userMessage: run.userMessage });
          finishCallbacks.set(input.conversationId, emit);
          return { kind: "started" as const, runId: run.runId, userMessage: run.userMessage };
        },
      } as unknown as AgentRuntime,
      {
        getPreferredSelection: () => selection,
        resolveSelection: () => selection,
      } as unknown as ModelCredentialStore,
      { getProject: () => project } as unknown as ProjectRegistry,
      { getConfiguration: () => configuration },
    );
    const sourceOne = database.createConversation(project.id);
    const sourceTwo = database.createConversation(project.id);
    const instance = runtime.createInstance({
      projectId: project.id,
      scope: "project",
      teamId: "default-team",
    });
    const submit = (title: string, sourceConversationId: string) => runtime.submit({
      acceptanceCriteria: [],
      permissionMode: "ask_before_changes",
      priority: "normal",
      projectId: project.id,
      requirement: `${title} 的需求。`,
      sourceConversationId,
      teamId: "default-team",
      teamInstanceId: instance.id,
      title,
    }, () => undefined);

    submit("第一个任务", sourceOne.id);
    submit("第二个任务", sourceTwo.id);
    submit("第三个任务", sourceOne.id);
    const initial = runtime.list({ teamId: "default-team" });
    const running = initial.filter((item) => item.status === "running");
    const queued = initial.find((item) => item.title === "第三个任务");

    expect(running).toHaveLength(1);
    expect(running[0]?.executionScope).toBe("project");
    expect(queued).toMatchObject({ executionConversationId: null, status: "queued" });
    expect(initial.find((item) => item.title === "第二个任务")).toMatchObject({
      executionConversationId: null,
      status: "queued",
    });
    const first = running[0];
    if (first?.activeRunId === null || first?.activeRunId === undefined || first.executionConversationId === null) {
      throw new Error("The first Team Lead Run was not created.");
    }
    database.appendAssistantTurn({
      content: "第一个任务已完成。",
      conversationId: first.executionConversationId,
      messageId: crypto.randomUUID(),
      modelId: selection.modelId,
      runId: first.activeRunId,
      toolCalls: [],
    });
    database.finishRun(first.activeRunId, "completed", null);
    const finish = finishCallbacks.get(first.executionConversationId);
    if (finish === undefined) throw new Error("The first Team Lead callback was not retained.");
    finish({
      agentError: null,
      conversationId: first.executionConversationId,
      error: null,
      runId: first.activeRunId,
      status: "completed",
      type: "run.finished",
    });

    const afterCompletion = runtime.list({ teamId: "default-team" });
    const dispatched = afterCompletion.find((item) => item.title === "第二个任务");
    expect(afterCompletion.filter((item) => item.status === "running")).toHaveLength(1);
    expect(dispatched).toMatchObject({ status: "running" });
    expect(dispatched?.executionConversationId).toBe(first.executionConversationId);
    expect(afterCompletion.find((item) => item.title === "第三个任务")).toMatchObject({
      executionConversationId: null,
      status: "queued",
    });
    expect(database.getConversation(dispatched?.executionConversationId ?? "").threadKind).toBe("team_lead");
    expect(database.getConversation(dispatched?.executionConversationId ?? "").parentConversationId).toBeNull();
  });

  it("starts a continuation or rework Run when messaging an idle Team Lead and rejects idle members cleanly", () => {
    const database = new AgentDatabase(":memory:");
    databases.push(database);
    const directory = structuredClone(DEFAULT_AGENT_DIRECTORY_CONFIGURATION);
    database.syncTeamDirectory(directory);
    const project = {
      id: "00000000-0000-4000-8000-000000000041",
      isPinned: false,
      name: "Guidance continuation fixture",
      rootPath: "D:\\workspace\\guidance-continuation",
    };
    database.saveProject(project);
    const sourceConversation = database.createConversation(project.id);
    const selection = {
      modelId: "deepseek-v4-flash",
      providerId: "00000000-0000-4000-8000-000000000042",
      reasoning: null,
    };
    const sendInputs: SendConversationMessageInput[] = [];
    const finishByConversation = new Map<string, (event: ConversationRunEvent) => void>();
    const runtime = new TeamWorkItemRuntime(
      database,
      {
        createConversation(
          projectId: string | null,
          options: Parameters<AgentDatabase["createConversation"]>[1],
        ) {
          return database.createConversation(projectId, options);
        },
      } as unknown as ConversationLifecycleService,
      {
        sendMessage(
          input: SendConversationMessageInput,
          emit: (event: ConversationRunEvent) => void,
          options?: { beforeRunScheduled?: (accepted: { runId: string; userMessage: unknown }) => void },
        ) {
          sendInputs.push(input);
          const conversation = database.getConversation(input.conversationId);
          if (conversation.activeRunId !== null && input.deliveryMode === "steer") {
            return { kind: "pending" as const, pendingMessage: {} };
          }
          const run = database.createRunWithUserMessage(
            input.conversationId,
            input.content,
            input.modelId ?? selection.modelId,
          );
          options?.beforeRunScheduled?.({ runId: run.runId, userMessage: run.userMessage });
          finishByConversation.set(input.conversationId, emit);
          return { kind: "started" as const, runId: run.runId, userMessage: run.userMessage };
        },
      } as unknown as AgentRuntime,
      {
        getPreferredSelection: () => selection,
        resolveSelection: (rawSelection: ConversationModelSelection) => rawSelection,
      } as unknown as ModelCredentialStore,
      { getProject: () => project } as unknown as ProjectRegistry,
      { getConfiguration: () => directory },
    );

    const instance = runtime.createInstance({
      projectId: project.id,
      scope: "project",
      teamId: "default-team",
    });
    const emitted: ConversationRunEvent[] = [];
    const submitted = runtime.submit({
      acceptanceCriteria: ["完成算法核验"],
      permissionMode: "full_access",
      priority: "normal",
      projectId: project.id,
      requirement: "检查快速排序实现。",
      sourceConversationId: sourceConversation.id,
      teamId: "default-team",
      teamInstanceId: instance.id,
      title: "检查快速排序",
    }, (event) => emitted.push(event));

    const first = database.getTeamWorkItem(submitted.id);
    if (first.executionConversationId === null || first.activeRunId === null) {
      throw new Error("Expected initial Team Lead Run to start.");
    }
    const leadId = first.executionConversationId;
    const members = database.listTeamMemberConversations(leadId);
    const idleMember = members[0];
    if (idleMember === undefined) throw new Error("Expected at least one configured member.");

    expect(() => runtime.sendExecutionGuidance({
      content: "直接让你做",
      conversationId: idleMember.id,
      deliveryMode: "queue",
      permissionMode: "ask_before_changes",
    }, () => undefined)).toThrow("该团队成员当前未在运行");

    database.appendAssistantTurn({
      content: "首轮审查结论已完成。",
      conversationId: leadId,
      messageId: crypto.randomUUID(),
      modelId: selection.modelId,
      runId: first.activeRunId,
      toolCalls: [],
    });
    database.finishRun(first.activeRunId, "completed", null);
    finishByConversation.get(leadId)?.({
      agentError: null,
      conversationId: leadId,
      error: null,
      runId: first.activeRunId,
      status: "completed",
      type: "run.finished",
    });
    expect(database.getTeamWorkItem(submitted.id).status).toBe("waiting_user");

    const reworkSubmission = runtime.sendExecutionGuidance({
      content: "继续",
      conversationId: leadId,
      deliveryMode: "queue",
      modelId: "unmanaged-model",
      permissionMode: "read_only",
      providerId: crypto.randomUUID(),
    }, (event) => emitted.push(event));
    expect(reworkSubmission.kind).toBe("started");
    expect(sendInputs.at(-1)).toMatchObject({
      content: "继续",
      conversationId: leadId,
      deliveryMode: "steer",
      modelId: selection.modelId,
      permissionMode: "full_access",
      providerId: selection.providerId,
    });
    const afterFollowUp = database.getTeamWorkItem(submitted.id);
    expect(afterFollowUp).toMatchObject({ revision: 2, status: "running" });
    if (afterFollowUp.activeRunId === null) throw new Error("Expected rework runId.");

    database.appendAssistantTurn({
      content: "已继续核验补充结果。",
      conversationId: leadId,
      messageId: crypto.randomUUID(),
      modelId: selection.modelId,
      runId: afterFollowUp.activeRunId,
      toolCalls: [],
    });
    database.finishRun(afterFollowUp.activeRunId, "completed", null);
    finishByConversation.get(leadId)?.({
      agentError: null,
      conversationId: leadId,
      error: null,
      runId: afterFollowUp.activeRunId,
      status: "completed",
      type: "run.finished",
    });
    expect(database.getTeamWorkItem(submitted.id)).toMatchObject({
      activeRunId: null,
      resultSummary: "已继续核验补充结果。",
      status: "waiting_user",
    });

    runtime.accept({ acceptedCriteria: ["完成算法核验"], workItemId: submitted.id });
    const postAcceptSubmission = runtime.sendExecutionGuidance({
      content: "再检查一遍边界条件",
      conversationId: leadId,
      deliveryMode: "queue",
      permissionMode: "ask_before_changes",
    }, (event) => emitted.push(event));
    expect(postAcceptSubmission.kind).toBe("started");
    const afterPostAccept = database.getTeamWorkItem(submitted.id);
    expect(afterPostAccept).toMatchObject({ revision: 3, status: "running" });
    if (afterPostAccept.activeRunId === null) throw new Error("Expected third runId.");

    const memberRun = database.createRunWithUserMessage(idleMember.id, "运行中成员测试", selection.modelId);
    database.finishRun(afterPostAccept.activeRunId, "completed", null);
    finishByConversation.get(leadId)?.({
      agentError: null,
      conversationId: leadId,
      error: null,
      runId: afterPostAccept.activeRunId,
      status: "completed",
      type: "run.finished",
    });
    expect(database.getTeamWorkItem(submitted.id)).toMatchObject({
      activeRunId: null,
      status: "running",
    });
    const guidanceSubmission = runtime.sendExecutionGuidance({
      content: "不等成员完先补充一句",
      conversationId: leadId,
      deliveryMode: "queue",
      permissionMode: "ask_before_changes",
    }, (event) => emitted.push(event));
    expect(guidanceSubmission.kind).toBe("started");
    const betweenTurnRunId = database.getTeamWorkItem(submitted.id).activeRunId;
    expect(betweenTurnRunId).not.toBeNull();
    database.finishRun(memberRun.runId, "completed", null);
    if (betweenTurnRunId !== null) {
      database.finishRun(betweenTurnRunId, "cancelled", "已取消");
      finishByConversation.get(leadId)?.({
        agentError: null,
        conversationId: leadId,
        error: "已取消",
        runId: betweenTurnRunId,
        status: "cancelled",
        type: "run.finished",
      });
    }
    expect(() => runtime.sendExecutionGuidance({
      content: "已取消后再发",
      conversationId: leadId,
      deliveryMode: "queue",
      permissionMode: "ask_before_changes",
    }, () => undefined)).toThrow("当前团队任务已中止或阻塞");
  });

  it("delivers completion or failure receipts back to sourceConversationId only on terminal review_ready or failed transitions", () => {
    const database = new AgentDatabase(":memory:"); databases.push(database);
    const directory = structuredClone(DEFAULT_AGENT_DIRECTORY_CONFIGURATION);
    database.syncTeamDirectory(directory);
    const project = {
      id: crypto.randomUUID(), isPinned: false,
      name: "Result delivery fixture", rootPath: "D:\\workspace\\result-delivery",
    };
    database.saveProject(project);
    const sourceConversation = database.createConversation(project.id);
    const selection = {
      modelId: "deepseek-v4-flash", providerId: "00000000-0000-4000-8000-000000000042", reasoning: null,
    };
    const finishByConversation = new Map<string, (event: ConversationRunEvent) => void>();
    const deliverTeamWorkItemResult = vi.fn();
    const runtime = new TeamWorkItemRuntime(
      database,
      {
        createConversation: (projectId: string | null, options: Parameters<AgentDatabase["createConversation"]>[1]) =>
          database.createConversation(projectId, options),
      } as unknown as ConversationLifecycleService,
      {
        deliverTeamWorkItemResult,
        sendMessage(
          input: SendConversationMessageInput,
          emit: (event: ConversationRunEvent) => void,
          options?: { beforeRunScheduled?: (accepted: { runId: string; userMessage: unknown }) => void },
        ) {
          const run = database.createRunWithUserMessage(input.conversationId, input.content, input.modelId ?? selection.modelId);
          options?.beforeRunScheduled?.({ runId: run.runId, userMessage: run.userMessage });
          finishByConversation.set(input.conversationId, emit);
          return { kind: "started" as const, runId: run.runId, userMessage: run.userMessage };
        },
      } as unknown as AgentRuntime,
      {
        getPreferredSelection: () => selection,
        resolveSelection: (rawSelection: ConversationModelSelection) => rawSelection,
      } as unknown as ModelCredentialStore,
      { getProject: () => project } as unknown as ProjectRegistry,
      { getConfiguration: () => directory },
    );

    const instance = runtime.createInstance({ projectId: project.id, scope: "project", teamId: "default-team" });
    const submitted = runtime.submit({
      acceptanceCriteria: ["验证回传"], permissionMode: "full_access", priority: "normal",
      projectId: project.id, requirement: "检查逻辑并交付结论。", sourceConversationId: sourceConversation.id,
      teamId: "default-team", teamInstanceId: instance.id, title: "检查逻辑",
    }, () => undefined);
    const first = database.getTeamWorkItem(submitted.id);
    const leadId = first.executionConversationId!;
    const member = database.listTeamMemberConversations(leadId)[0]!;

    // While a member run is still active, Lead pausing must NOT notify sourceConversationId.
    const memberRun = database.createRunWithUserMessage(member.id, "成员执行中", selection.modelId);
    database.finishRun(first.activeRunId!, "completed", null);
    finishByConversation.get(leadId)?.({
      agentError: null, conversationId: leadId, error: null, runId: first.activeRunId!, status: "completed", type: "run.finished",
    });
    expect(database.getTeamWorkItem(submitted.id).status).toBe("running");
    expect(deliverTeamWorkItemResult).not.toHaveBeenCalled();

    // Once member finishes and Lead delivers completion -> waiting_user, sourceConversationId must be notified.
    database.finishRun(memberRun.runId, "completed", null);
    const guidance = runtime.sendExecutionGuidance({
      content: "继续汇总", conversationId: leadId, deliveryMode: "queue", permissionMode: "full_access",
    }, () => undefined);
    if (guidance.kind !== "started") throw new Error("Expected Lead summary run to start.");
    database.appendAssistantTurn({
      content: "所有检查完成。", conversationId: leadId, messageId: crypto.randomUUID(),
      modelId: selection.modelId, runId: guidance.runId, toolCalls: [],
    });
    database.finishRun(guidance.runId, "completed", null);
    finishByConversation.get(leadId)?.({
      agentError: null, conversationId: leadId, error: null, runId: guidance.runId, status: "completed", type: "run.finished",
    });
    expect(deliverTeamWorkItemResult).toHaveBeenCalledTimes(1);
    expect(deliverTeamWorkItemResult).toHaveBeenLastCalledWith({
      error: null, executionConversationId: leadId, resultSummary: "所有检查完成。",
      runId: guidance.runId, sourceConversationId: sourceConversation.id,
      status: "completed", title: "检查逻辑", workItemId: submitted.id,
    }, expect.any(Function));

    // Rework that fails notifies sourceConversationId with status: "failed".
    const rework = runtime.requestRework({ feedback: "补测失败", workItemId: submitted.id }, () => undefined);
    database.finishRun(rework.activeRunId!, "failed", "模型超时");
    finishByConversation.get(leadId)?.({
      agentError: null, conversationId: leadId, error: "模型超时", runId: rework.activeRunId!, status: "failed", type: "run.finished",
    });
    expect(deliverTeamWorkItemResult).toHaveBeenCalledTimes(2);
    expect(deliverTeamWorkItemResult).toHaveBeenLastCalledWith({
      error: "模型超时", executionConversationId: leadId, resultSummary: null,
      runId: rework.activeRunId!, sourceConversationId: sourceConversation.id,
      status: "failed", title: "检查逻辑", workItemId: submitted.id,
    }, expect.any(Function));

    // Cancelled runs and items without sourceConversationId do not notify any main conversation.
    const cancelledWork = runtime.submit({
      acceptanceCriteria: [], permissionMode: "full_access", priority: "normal",
      projectId: project.id, requirement: "取消的任务", sourceConversationId: sourceConversation.id,
      teamId: "default-team", teamInstanceId: instance.id, title: "取消项",
    }, () => undefined);
    const cancelledRunning = database.getTeamWorkItem(cancelledWork.id);
    database.finishRun(cancelledRunning.activeRunId!, "cancelled", "用户中止");
    finishByConversation.get(leadId)?.({
      agentError: null, conversationId: leadId, error: "用户中止", runId: cancelledRunning.activeRunId!, status: "cancelled", type: "run.finished",
    });
    expect(database.getTeamWorkItem(cancelledWork.id).status).toBe("cancelled");

    const unlinked = runtime.submit({
      acceptanceCriteria: [], permissionMode: "full_access", priority: "normal",
      projectId: project.id, requirement: "无主对话任务", teamId: "default-team", teamInstanceId: instance.id, title: "独立项",
    }, () => undefined);
    const unlinkedRunning = database.getTeamWorkItem(unlinked.id);
    database.finishRun(unlinkedRunning.activeRunId!, "completed", null);
    finishByConversation.get(leadId)?.({
      agentError: null, conversationId: leadId, error: null, runId: unlinkedRunning.activeRunId!, status: "completed", type: "run.finished",
    });
    expect(deliverTeamWorkItemResult).toHaveBeenCalledTimes(2);
  });
});
