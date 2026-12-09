import { mkdtemp, rm } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";
import {
  DEFAULT_AGENT_DIRECTORY_CONFIGURATION,
  type ConversationModelSelection,
  type ModelReasoningOption,
} from "@agent/protocol";
import type { CompleteTurnInput, ModelConfiguration, ModelProviderAdapter } from "@agent/core";
import type { ModelCredentialStore } from "../model/model-credential-store.js";
import { ProjectRegistry } from "@agent/core";
import { AgentDatabase } from "../storage/agent-database.js";
import type { ConversationLifecycleService } from "../storage/conversation-lifecycle-service.js";
import { TeamWorkItemRuntime } from "../teams/team-work-item-runtime.js";
import { ProjectToolRegistry } from "../tools/project-tool-registry.js";
import { AgentRuntime } from "./agent-runtime.js";
import {
  resolveDelegationModelSelection,
  resolveInheritedConversationModelSelection,
  sameConversationModelSelection,
} from "./delegation-model-selection.js";

const disposers: Array<() => Promise<void> | void> = [];

afterEach(async () => {
  for (const dispose of disposers.splice(0).reverse()) {
    await dispose();
  }
});

function createModelConfig(
  modelId: string,
  reasoningOptions: readonly ModelReasoningOption[],
): ModelConfiguration {
  return {
    apiKey: "fixture",
    apiFormat: "openai-responses",
    baseUrl: "https://fixture.invalid/v1",
    modelId,
    reasoningOptions: [...reasoningOptions],
  };
}

describe("delegation-model-selection helpers", () => {
  it("inherits base model/reasoning, supports reasoning-only overrides, and resets reasoning on model switches", () => {
    const providerA = crypto.randomUUID();
    const providerB = crypto.randomUUID();
    const low: ModelReasoningOption = { kind: "effort", value: "low" };
    const high: ModelReasoningOption = { kind: "effort", value: "high" };
    const medium: ModelReasoningOption = { kind: "effort", value: "medium" };
    const configA = createModelConfig("model-a", [low, high]);
    const configB = createModelConfig("model-b", [medium, high]);
    const getConfiguration = (providerId?: string, modelId?: string) =>
      providerId === providerB && modelId === "model-b" ? configB : configA;

    expect(resolveDelegationModelSelection({
      baseConfiguration: configA,
      baseProviderId: providerA,
      baseReasoning: high,
      getConfiguration,
      override: undefined,
    }).selection).toEqual({ modelId: "model-a", providerId: providerA, reasoning: high });

    expect(resolveDelegationModelSelection({
      baseConfiguration: configA,
      baseProviderId: providerA,
      baseReasoning: high,
      getConfiguration,
      override: { hasReasoningOverride: true, reasoning: low },
    }).selection).toEqual({ modelId: "model-a", providerId: providerA, reasoning: low });

    expect(resolveDelegationModelSelection({
      baseConfiguration: configA,
      baseProviderId: providerA,
      baseReasoning: high,
      getConfiguration,
      override: { hasReasoningOverride: true, reasoning: null },
    }).selection).toEqual({ modelId: "model-a", providerId: providerA, reasoning: null });

    expect(resolveDelegationModelSelection({
      baseConfiguration: configA,
      baseProviderId: providerA,
      baseReasoning: high,
      getConfiguration,
      override: { hasReasoningOverride: false, modelId: "model-b", providerId: providerB },
    }).selection).toEqual({ modelId: "model-b", providerId: providerB, reasoning: null });

    expect(resolveDelegationModelSelection({
      baseConfiguration: configA,
      baseProviderId: providerA,
      baseReasoning: low,
      getConfiguration,
      override: {
        hasReasoningOverride: true,
        modelId: "model-b",
        providerId: providerB,
        reasoning: medium,
      },
    }).selection).toEqual({ modelId: "model-b", providerId: providerB, reasoning: medium });

    expect(() => resolveDelegationModelSelection({
      baseConfiguration: configA,
      baseProviderId: providerA,
      baseReasoning: low,
      getConfiguration,
      override: { hasReasoningOverride: true, reasoning: medium },
    })).toThrow("not configured");
  });

  it("resolves inherited conversation model selection from persisted selection, snapshot, or fallback", () => {
    const database = new AgentDatabase(":memory:");
    disposers.push(() => database.close());
    const providerId = crypto.randomUUID();
    const fallback: ConversationModelSelection = {
      modelId: "fallback-model",
      providerId,
      reasoning: { kind: "effort", value: "medium" },
    };
    const conversation = database.createConversation(null);
    expect(resolveInheritedConversationModelSelection(database, conversation.id, fallback))
      .toEqual(fallback);
    const explicit: ConversationModelSelection = {
      modelId: "main-model",
      providerId,
      reasoning: { kind: "effort", value: "high" },
    };
    database.setConversationModelSelection(conversation.id, explicit);
    expect(resolveInheritedConversationModelSelection(database, conversation.id, fallback))
      .toEqual(explicit);
    expect(sameConversationModelSelection(explicit, { ...explicit })).toBe(true);
    expect(sameConversationModelSelection(explicit, fallback)).toBe(false);
  });
});

describe("AgentRuntime & Team model inheritance and overrides", () => {
  it("inherits parent model/reasoning in Subagents by default and supports reasoning-only overrides on spawn and follow-up", async () => {
    const root = await mkdtemp(path.join(os.tmpdir(), "agent-delegation-model-"));
    const database = new AgentDatabase(":memory:");
    const projects = new ProjectRegistry(database);
    const project = await projects.registerDirectory(root);
    const providerId = crypto.randomUUID();
    const low: ModelReasoningOption = { kind: "effort", value: "low" };
    const high: ModelReasoningOption = { kind: "effort", value: "high" };
    const parentSelection: ConversationModelSelection = {
      modelId: "primary-model",
      providerId,
      reasoning: high,
    };
    const requests: CompleteTurnInput[] = [];
    let parentTurn = 0;
    const model: ModelProviderAdapter = {
      completeTurn: (input) => {
        requests.push(input);
        const system = input.messages[0]?.content ?? "";
        if (system.includes("reusable Subagent")) {
          return Promise.resolve({ content: "子任务已完成", finishReason: "stop", toolCalls: [] });
        }
        parentTurn += 1;
        if (parentTurn === 1) {
          return Promise.resolve({
            content: "",
            finishReason: "tool_calls",
            toolCalls: [
              {
                id: "spawn-inherit",
                name: "spawn_subagent",
                arguments: JSON.stringify({ name: "默认继承助手", task: "沿用主对话模型和推理程度" }),
              },
              {
                id: "spawn-reasoning",
                name: "spawn_subagent",
                arguments: JSON.stringify({
                  name: "低推理助手",
                  reasoning: low,
                  task: "沿用主对话模型但改用低推理",
                }),
              },
            ],
          });
        }
        return Promise.resolve({ content: "已启动两个子代理", finishReason: "stop", toolCalls: [] });
      },
    };
    const tools = new ProjectToolRegistry(projects);
    const runtime = new AgentRuntime(
      database,
      {
        getConfiguration: (_providerId?: string, modelId?: string) =>
          createModelConfig(modelId ?? "primary-model", [low, high]),
      },
      projects,
      tools,
      model,
    );
    disposers.push(async () => {
      await runtime.stopAllRuns();
      database.close();
      await rm(root, { recursive: true, force: true });
    });

    const parent = database.createConversation(project.id, { modelSelection: parentSelection });
    runtime.sendMessage(
      {
        conversationId: parent.id,
        content: "启动子代理",
        modelId: parentSelection.modelId,
        permissionMode: "full_access",
        providerId: parentSelection.providerId,
        reasoning: high,
      },
      () => undefined,
    );

    await vi.waitFor(() => {
      const tasks = database.listSubagentTasks(parent.id);
      expect(tasks).toHaveLength(2);
      expect(tasks.every((task) => task.status === "completed")).toBe(true);
    });

    const tasks = database.listSubagentTasks(parent.id);
    const inheritedTask = tasks.find((task) => task.title === "默认继承助手")!;
    const lowReasoningTask = tasks.find((task) => task.title === "低推理助手")!;
    expect(database.getConversation(inheritedTask.childConversationId).modelSelection).toEqual({
      modelId: "primary-model",
      providerId,
      reasoning: high,
    });
    expect(database.getConversation(lowReasoningTask.childConversationId).modelSelection).toEqual({
      modelId: "primary-model",
      providerId,
      reasoning: low,
    });
    const childRequests = requests.filter((request) =>
      request.messages[0]?.content.includes("reusable Subagent"),
    );
    expect(childRequests.map((request) => request.reasoning)).toEqual(
      expect.arrayContaining([high, low]),
    );
  });

  it("lets Team Lead specify a member's model and reasoning via post_team_message while rejecting non-lead overrides", async () => {
    const root = await mkdtemp(path.join(os.tmpdir(), "agent-team-model-override-"));
    const database = new AgentDatabase(":memory:");
    const projects = new ProjectRegistry(database);
    const project = await projects.registerDirectory(root);
    const directory = structuredClone(DEFAULT_AGENT_DIRECTORY_CONFIGURATION);
    database.syncTeamDirectory(directory);
    const providerA = crypto.randomUUID();
    const providerB = crypto.randomUUID();
    const low: ModelReasoningOption = { kind: "effort", value: "low" };
    const high: ModelReasoningOption = { kind: "effort", value: "high" };
    const teamRequests: Array<{ modelId: string; reasoning: ModelReasoningOption | undefined }> = [];
    let leadDelegated = false;

    const instance = database.createTeamInstance({
      projectId: project.id,
      scope: "project",
      teamId: "default-team",
    });
    const lead = database.createConversation(project.id, {
      modelSelection: { modelId: "lead-model", providerId: providerA, reasoning: low },
      teamId: instance.teamId,
      threadKind: "team_lead",
    });
    database.bindTeamExecutionConversation({
      conversationId: lead.id,
      projectId: project.id,
      sourceConversationId: null,
      teamId: instance.teamId,
      teamInstanceId: instance.id,
    });
    database.setTeamInstanceRoot(instance.id, lead.id);
    const memberAgentId = directory.teams[0]!.memberIds.find(
      (id) => id !== directory.teams[0]!.leadAgentId,
    )!;
    const memberAgent = directory.agents.find((agent) => agent.id === memberAgentId)!;
    const member = database.createConversation(project.id, {
      agent: {
        avatarIcon: "bot",
        id: memberAgent.id,
        instructions: memberAgent.instructions,
        isDefault: memberAgent.isDefault,
        name: memberAgent.name,
        role: memberAgent.role,
      },
      modelSelection: { modelId: "lead-model", providerId: providerA, reasoning: low },
      parentConversationId: lead.id,
      teamId: instance.teamId,
      threadKind: "agent",
    });
    database.bindTeamMemberConversation({
      agentId: memberAgent.id,
      conversationId: member.id,
      teamExecutionConversationId: lead.id,
    });

    const model: ModelProviderAdapter = {
      completeTurn: (input) => {
        const system = input.messages[0]?.content ?? "";
        if (system.includes("[Current tool role: team_lead]") && !leadDelegated) {
          leadDelegated = true;
          return Promise.resolve({
            content: "",
            finishReason: "tool_calls",
            toolCalls: [{
              id: "delegate-with-model",
              name: "post_team_message",
              arguments: JSON.stringify({
                content: "请用深度推理模型核查这个架构方案。",
                intent: "request",
                modelId: "deep-model",
                providerId: providerB,
                reasoning: high,
                recipientConversationIds: [member.id],
              }),
            }],
          });
        }
        if (system.includes("[Current tool role: team_member]")) {
          teamRequests.push({ modelId: input.configuration.modelId, reasoning: input.reasoning });
        }
        return Promise.resolve({ content: "收到，已完成核查。", finishReason: "stop", toolCalls: [] });
      },
    };

    const tools = new ProjectToolRegistry(projects);
    const runtime = new AgentRuntime(
      database,
      {
        getConfiguration: (providerId?: string, modelId?: string) =>
          providerId === providerB && modelId === "deep-model"
            ? createModelConfig("deep-model", [low, high])
            : createModelConfig(modelId ?? "lead-model", [low, high]),
      },
      projects,
      tools,
      model,
      undefined,
      undefined,
      null,
      null,
      { getConfiguration: () => directory },
    );
    disposers.push(async () => {
      await runtime.stopAllRuns();
      database.close();
      await rm(root, { recursive: true, force: true });
    });

    runtime.sendMessage(
      {
        conversationId: lead.id,
        content: "委派成员用深度模型核查",
        modelId: "lead-model",
        permissionMode: "full_access",
        providerId: providerA,
        reasoning: low,
      },
      () => undefined,
    );

    await vi.waitFor(() => {
      expect(teamRequests).toEqual([{ modelId: "deep-model", reasoning: high }]);
    });
    expect(database.getConversation(member.id).modelSelection).toEqual({
      modelId: "deep-model",
      providerId: providerB,
      reasoning: high,
    });
  });

  it("inherits source conversation model and reasoning when provisioning a conversation-scoped Team", () => {
    const database = new AgentDatabase(":memory:");
    disposers.push(() => database.close());
    const directory = structuredClone(DEFAULT_AGENT_DIRECTORY_CONFIGURATION);
    database.syncTeamDirectory(directory);
    const project = {
      id: crypto.randomUUID(),
      isPinned: false,
      name: "Team inherit fixture",
      rootPath: "D:\\workspace\\team-inherit",
    };
    database.saveProject(project);
    const providerId = crypto.randomUUID();
    const sourceSelection: ConversationModelSelection = {
      modelId: "source-chat-model",
      providerId,
      reasoning: { kind: "effort", value: "high" },
    };
    const preferredSelection: ConversationModelSelection = {
      modelId: "global-default-model",
      providerId,
      reasoning: null,
    };
    const source = database.createConversation(project.id, { modelSelection: sourceSelection });
    const lifecycle = {
      createConversation: (
        projectId: string | null,
        options: Parameters<AgentDatabase["createConversation"]>[1],
      ) => database.createConversation(projectId, options),
    } as unknown as ConversationLifecycleService;
    const runtime = new TeamWorkItemRuntime(
      database,
      lifecycle,
      {} as unknown as AgentRuntime,
      { getPreferredSelection: () => preferredSelection } as unknown as ModelCredentialStore,
      { getProject: () => project } as unknown as ProjectRegistry,
      { getConfiguration: () => directory },
    );

    const instance = runtime.createInstance({
      projectId: project.id,
      scope: "conversation",
      sourceConversationId: source.id,
      teamId: "default-team",
    });

    expect(database.getConversation(instance.rootConversationId!).modelSelection)
      .toEqual(sourceSelection);
    const members = database.listTeamMemberConversations(instance.rootConversationId!);
    expect(members.length).toBeGreaterThan(0);
    for (const member of members) {
      expect(member.modelSelection).toEqual(sourceSelection);
    }
  });

  it("allows parent follow-up reasoning override on reusable Subagents and rejects member-initiated model overrides", async () => {
    const root = await mkdtemp(path.join(os.tmpdir(), "agent-override-auth-"));
    const database = new AgentDatabase(":memory:");
    const projects = new ProjectRegistry(database);
    const project = await projects.registerDirectory(root);
    const directory = structuredClone(DEFAULT_AGENT_DIRECTORY_CONFIGURATION);
    database.syncTeamDirectory(directory);
    const providerId = crypto.randomUUID();
    const low: ModelReasoningOption = { kind: "effort", value: "low" };
    const high: ModelReasoningOption = { kind: "effort", value: "high" };

    const instance = database.createTeamInstance({
      projectId: project.id,
      scope: "project",
      teamId: "default-team",
    });
    const lead = database.createConversation(project.id, {
      modelSelection: { modelId: "base-model", providerId, reasoning: low },
      teamId: instance.teamId,
      threadKind: "team_lead",
    });
    database.bindTeamExecutionConversation({
      conversationId: lead.id,
      projectId: project.id,
      sourceConversationId: null,
      teamId: instance.teamId,
      teamInstanceId: instance.id,
    });
    database.setTeamInstanceRoot(instance.id, lead.id);
    const memberIds = directory.teams[0]!.memberIds.filter(
      (id) => id !== directory.teams[0]!.leadAgentId,
    );
    const [agentOne, agentTwo] = memberIds.map((id) =>
      directory.agents.find((agent) => agent.id === id)!,
    );
    const memberOne = database.createConversation(project.id, {
      agent: {
        avatarIcon: "bot",
        id: agentOne!.id,
        instructions: agentOne!.instructions,
        isDefault: agentOne!.isDefault,
        name: agentOne!.name,
        role: agentOne!.role,
      },
      modelSelection: { modelId: "base-model", providerId, reasoning: low },
      parentConversationId: lead.id,
      teamId: instance.teamId,
      threadKind: "agent",
    });
    database.bindTeamMemberConversation({
      agentId: agentOne!.id,
      conversationId: memberOne.id,
      teamExecutionConversationId: lead.id,
    });
    const memberTwo = database.createConversation(project.id, {
      agent: {
        avatarIcon: "bot",
        id: agentTwo!.id,
        instructions: agentTwo!.instructions,
        isDefault: agentTwo!.isDefault,
        name: agentTwo!.name,
        role: agentTwo!.role,
      },
      modelSelection: { modelId: "base-model", providerId, reasoning: low },
      parentConversationId: lead.id,
      teamId: instance.teamId,
      threadKind: "agent",
    });
    database.bindTeamMemberConversation({
      agentId: agentTwo!.id,
      conversationId: memberTwo.id,
      teamExecutionConversationId: lead.id,
    });

    const parent = database.createConversation(project.id, {
      modelSelection: { modelId: "base-model", providerId, reasoning: low },
    });
    const child = database.forkConversation(parent.id, "subagent");
    database.setConversationModelSelection(child.id, {
      modelId: "base-model",
      providerId,
      reasoning: low,
    });
    const childFollowUpReasonings: Array<ModelReasoningOption | undefined> = [];
    let parentCalled = false;
    let memberOneCalled = false;

    const model: ModelProviderAdapter = {
      completeTurn: (input) => {
        const system = input.messages[0]?.content ?? "";
        if (system.includes("[Current tool role: conversation]") && !parentCalled) {
          parentCalled = true;
          return Promise.resolve({
            content: "",
            finishReason: "tool_calls",
            toolCalls: [{
              id: "subagent-followup-reasoning",
              name: "send_agent_message",
              arguments: JSON.stringify({
                content: "请提高推理档位再检查一次边界条件",
                conversationIds: [child.id],
                expectReply: true,
                reasoning: high,
              }),
            }],
          });
        }
        if (system.includes("reusable Subagent")) {
          childFollowUpReasonings.push(input.reasoning);
          return Promise.resolve({ content: "已按高推理完成复核", finishReason: "stop", toolCalls: [] });
        }
        if (system.includes("[Current tool role: team_member]") && !memberOneCalled) {
          memberOneCalled = true;
          return Promise.resolve({
            content: "",
            finishReason: "tool_calls",
            toolCalls: [{
              id: "member-forbidden-override",
              name: "send_agent_message",
              arguments: JSON.stringify({
                content: "尝试改同事模型",
                conversationIds: [memberTwo.id],
                expectReply: true,
                reasoning: high,
              }),
            }],
          });
        }
        return Promise.resolve({ content: "已结束", finishReason: "stop", toolCalls: [] });
      },
    };

    const tools = new ProjectToolRegistry(projects);
    const runtime = new AgentRuntime(
      database,
      {
        getConfiguration: (_providerId?: string, modelId?: string) =>
          createModelConfig(modelId ?? "base-model", [low, high]),
      },
      projects,
      tools,
      model,
      undefined,
      undefined,
      null,
      null,
      { getConfiguration: () => directory },
    );
    disposers.push(async () => {
      await runtime.stopAllRuns();
      database.close();
      await rm(root, { recursive: true, force: true });
    });

    runtime.sendMessage(
      {
        conversationId: parent.id,
        content: "给子代理发续派任务并改高推理",
        modelId: "base-model",
        permissionMode: "full_access",
        providerId,
        reasoning: low,
      },
      () => undefined,
    );
    await vi.waitFor(() => {
      expect(childFollowUpReasonings).toEqual([high]);
    });
    expect(database.getConversation(child.id).modelSelection).toEqual({
      modelId: "base-model",
      providerId,
      reasoning: high,
    });

    runtime.sendMessage(
      {
        conversationId: memberOne.id,
        content: "尝试给同事指定高推理",
        modelId: "base-model",
        permissionMode: "full_access",
        providerId,
        reasoning: low,
      },
      () => undefined,
    );
    await vi.waitFor(() => {
      expect(database.getConversation(memberOne.id).activeRunId).toBeNull();
    });
    const failedTool = database.listTimeline(memberOne.id).find(
      (item) => item.kind === "tool" && item.name === "send_agent_message",
    );
    expect(failedTool).toMatchObject({ status: "failed" });
    expect(database.getConversation(memberTwo.id).modelSelection).toEqual({
      modelId: "base-model",
      providerId,
      reasoning: low,
    });
  });
});
