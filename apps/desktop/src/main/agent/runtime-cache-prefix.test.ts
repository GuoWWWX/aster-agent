import { changedRuntimeContexts } from "./runtime-context-snapshots.js";
import { buildWebSocketCreatePayload, type ChatGptWsContinuationState } from "../model/chatgpt-plan-websocket-continuation.js";
import { randomUUID } from "node:crypto";
import { mkdtemp, rm } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { expect, it, vi } from "vitest";
import { z } from "zod";
import { DEFAULT_AGENT_DIRECTORY_CONFIGURATION } from "@agent/protocol";
import { AgentRuntime } from "./agent-runtime.js";
import type { CompleteTurnInput, ModelConfiguration } from "@agent/core";
import { toLangChainMessages } from "../model/langchain-model-messages.js";
import { AgentDatabase } from "../storage/agent-database.js";
import { ConversationLifecycleService } from "../storage/conversation-lifecycle-service.js";
import { EventProjector } from "../storage/event-projector.js";
import { ThreadLog } from "../storage/thread-log.js";
import { ThreadLogLegacyImporter } from "../storage/thread-log-legacy-importer.js";
import { ProjectRegistry } from "@agent/core";
import { ProjectToolRegistry } from "../tools/project-tool-registry.js";

async function fixture(features: NonNullable<ConstructorParameters<typeof AgentRuntime>[21]> = {}) {
  const root = await mkdtemp(path.join(os.tmpdir(), "agent-cache-prefix-"));
  const db = new AgentDatabase(":memory:");
  const projects = new ProjectRegistry(db);
  const project = await projects.registerDirectory(root);
  const log = new ThreadLog(path.join(root, "conversations"));
  const lifecycle = new ConversationLifecycleService(db, log, new EventProjector(db, log));
  const directory = structuredClone(DEFAULT_AGENT_DIRECTORY_CONFIGURATION);
  db.syncTeamDirectory(directory);
  const instance = db.createTeamInstance({ teamId: "default-team", scope: "project", projectId: project.id });
  const lead = lifecycle.createConversation(project.id, { teamId: "default-team", threadKind: "team_lead",
    agent: { id: "team-lead", name: "Lead", role: "lead", instructions: "", isDefault: false } });
  db.bindTeamExecutionConversation({ conversationId: lead.id, teamId: "default-team", teamInstanceId: instance.id, projectId: project.id, sourceConversationId: null });
  db.setTeamInstanceRoot(instance.id, lead.id);
  const createMember = (name: string, agentId = "requirements-analyst") => {
    const member = lifecycle.createConversation(project.id, { teamId: "default-team", threadKind: "agent", parentConversationId: lead.id,
      agent: { id: agentId, name, role: "requirements", instructions: "", isDefault: false } });
    db.bindTeamMemberConversation({ conversationId: member.id, agentId, teamExecutionConversationId: lead.id });
    return member;
  };
  const member = createMember("Analyst one");
  const requests: CompleteTurnInput[] = [];
  const model = { completeTurn(input: CompleteTurnInput) {
    requests.push(input);
    if (features.progressiveToolDisclosure && input.messages.some(message => message.content === "activate audit tools")
      && !input.messages.some(message => message.toolCallId === "activate-audit")) {
      return Promise.resolve({ content: "", finishReason: "tool_calls", toolCalls: [{
        name: "activate_toolkit", id: "activate-audit", arguments: JSON.stringify({ toolkits: ["workspace-ops"] }),
      }] });
    }
    if (input.tools.some(tool => tool.name === "select_team_chat_members")) {
      const reference = input.messages.findLast(message => message.content.startsWith("[群聊协调参考上下文"));
      const context = z.object({ message: z.object({ id: z.string() }).nullable() }).parse(JSON.parse(reference?.content.split("\n")[1] ?? "null"));
      if (context.message !== null) {
        const id = `route-${context.message.id}`;
        if (!input.messages.some(message => message.toolCallId === id)) return Promise.resolve({ content: "", finishReason: "tool_calls",
          toolCalls: [{ id, name: "select_team_chat_members", arguments: JSON.stringify({ messageId: context.message.id, recipientConversationIds: [member.id], audience: "replace", decisionSummary: "Member reply" }) }] });
      }
    }
    return Promise.resolve({ content: "ok", finishReason: "stop", toolCalls: [] });
  } };
  const tools = new ProjectToolRegistry(projects);
  const runtime = new AgentRuntime(db, { getConfiguration: (): ModelConfiguration => ({ apiFormat: "openai-responses", apiKey: "fixture", baseUrl: "https://fixture.invalid/v1", modelId: "fixture", reasoningOptions: [] }) },
    projects, tools, model, undefined, undefined, null, null, { getConfiguration: () => directory }, null, null, undefined, null, log,
    new EventProjector(db, log), null, null, null, null, null, features);
  runtime.setTeamWorkItemDispatcher({ submit() { throw new Error("No dispatch is expected in a cache test."); } });
  const send = async (id: string, content: string) => {
    await new Promise<void>(resolve => runtime.sendMessage({ conversationId: id, content, permissionMode: "full_access" }, event => {
      if (event.type === "run.finished" && event.conversationId === id) resolve();
    }));
    await vi.waitFor(() => expect(db.getConversation(id).activeRunId).toBeNull());
    return requests.findLast(input => input.cacheKey === `aster:${id}`)!;
  };
  return { db, log, instance, lead, member, createMember, requests, runtime, lifecycle, send,
    createConversation: () => lifecycle.createConversation(project.id), async dispose() {
    await runtime.stopAllRuns(); await tools.dispose(); db.close(); await rm(root, { recursive: true, force: true });
  } };
}

it("keeps the tool catalog ahead of per-workspace context", async () => {
  const f = await fixture({ progressiveToolDisclosure: true });
  try {
    const request = await f.send(f.createConversation().id, "hello");
    const system = request.messages[0]!.content;
    expect(system).toContain("## 按需工具");
    expect(system.indexOf("Authorized root:")).toBeGreaterThan(system.indexOf("## 按需工具"));
  } finally {
    await f.dispose();
  }
});

it("keeps the system prompt through activation and sends topic-specific memory at the tail", async () => {
  const f = await fixture({
    progressiveToolDisclosure: true,
    memoryPromptFor: ({ latestUserContent }) => ({
      instructions: "Use memories as background facts.",
      references: latestUserContent.includes("activate") ? "Memory on topic one" : "Memory on topic two",
    }),
  });
  try {
    const id = f.createConversation().id;
    const activated = await f.send(id, "activate audit tools");
    const followUp = await f.send(id, "review the second topic");
    const beforeActivation = f.requests.find(request => request.cacheKey === activated.cacheKey)!;
    expect(activated.tools).toEqual(beforeActivation.tools);
    expect(activated.tools.map(tool => tool.name)).toContain("call_tool");
    expect(activated.messages.find(message => message.toolCallId === "activate-audit")?.content)
      .toContain("list_background_commands");
    expect(beforeActivation.tools.map(tool => tool.name)).not.toContain("list_background_commands");
    expect(followUp.tools).toEqual(activated.tools);
    expect(followUp.messages[0]).toEqual(activated.messages[0]);
    expect(followUp.messages[0]).toEqual(beforeActivation.messages[0]);
    expect(followUp.messages[0]?.content).toContain("Use memories as background facts.");
    expect(followUp.messages[0]?.content).not.toContain("Memory on topic");
    expect(toLangChainMessages(activated.messages, activated).at(-1)?.content).toBe("Memory on topic one");
    expect(toLangChainMessages(followUp.messages, followUp).at(-1)?.content).toBe("Memory on topic two");
  } finally {
    await f.dispose();
  }
});

it("reuses the group's own coordinator history and cache scope while its discussion reference changes", async () => {
  const f = await fixture();
  try {
    const coordinator = f.runtime.getTeamChatCoordinationConversation({ teamInstanceId: f.instance.id });
    const firstGroup = f.runtime.postTeamChat({ teamInstanceId: f.instance.id, content: "route first", requestId: randomUUID() }, () => {});
    await vi.waitFor(() => expect(f.db.collaboration.message(firstGroup.id).coordinator?.status).toBe("completed"));
    const first = f.requests.findLast(input => input.cacheKey === `aster:${coordinator.id}`)!;
    const nextGroup = f.runtime.postTeamChat({ teamInstanceId: f.instance.id, content: "route second", requestId: randomUUID() }, () => {});
    await vi.waitFor(() => expect(f.db.collaboration.message(nextGroup.id).coordinator?.status).toBe("completed"));
    const second = f.requests.findLast(input => input.cacheKey === first.cacheKey)!;
    expect(second.messages[0]).toEqual(first.messages[0]);
    expect(second.tools).toEqual(first.tools);
    const stable = first.messages.filter(message => message.runtimeContext === undefined);
    const firstUser = stable.findIndex(message => message.role === "user" && message.content === "route first");
    expect(firstUser).toBeGreaterThan(0);
    expect(second.messages.filter(message => message.runtimeContext === undefined).slice(0, firstUser + 1)).toEqual(stable.slice(0, firstUser + 1));
    expect(second.messages.findLast(message => message.runtimeContext === "directory")?.content).toContain("route second");
    expect(second.cacheKey).not.toBe(`aster:${f.member.id}`);
  } finally { await f.dispose(); }
});

it.each(["lead", "member"] as const)("keeps the %s system and tool prefix stable when switching group and private work", async role => {
  const f = await fixture();
  const target = f[role];
  try {
    const first = await f.send(target.id, "private first");
    const group = f.runtime.postTeamChat({ teamInstanceId: f.instance.id, content: "group follow-up", recipientConversationIds: [target.id], requestId: randomUUID() }, () => {});
    await vi.waitFor(() => expect(f.db.collaboration.message(group.id).deliveries[0]?.status).toBe("completed"));
    const grouped = f.requests.findLast(input => input.cacheKey === `aster:${target.id}`)!;
    expect(grouped.messages[0]).toEqual(first.messages[0]);
    expect(grouped.tools).toEqual(first.tools);
    expect(grouped.messages.findLast(message => message.runtimeContext === "directory")?.content).toContain('"channel":"group"');
    const last = await f.send(target.id, "private again");
    expect(last.messages[0]).toEqual(first.messages[0]);
    expect(last.messages.findLast(message => message.runtimeContext === "directory")?.content).toContain('"channel":"private"');
    expect(last.messages.some(message => message.content === "private first")).toBe(true);
  } finally { await f.dispose(); }
});

it("moves changed member rosters to directory snapshots without invalidating the Team Lead system", async () => {
  const f = await fixture();
  try {
    const first = await f.send(f.lead.id, "first");
    const member = f.createMember("Architect", "solution-architect");
    const second = await f.send(f.lead.id, "follow-up");
    expect(second.messages[0]).toEqual(first.messages[0]);
    expect(second.messages[0]?.content).not.toContain(member.id);
    expect(second.messages.findLast(message => message.runtimeContext === "directory")?.content).toContain(member.id);
    expect(second.messages[0]?.content).toContain("must delegate to at least one durable member");
  } finally { await f.dispose(); }
});

it("keeps the main conversation prefix stable when visible Team instances are renamed", async () => {
  const f = await fixture();
  try {
    const main = f.lifecycle.createConversation(f.lead.projectId);
    const first = await f.send(main.id, "first");
    f.db.renameTeamInstance({ teamInstanceId: f.instance.id, name: "Renamed catalog entry" });
    const second = await f.send(main.id, "follow-up");
    expect(second.messages[0]).toEqual(first.messages[0]);
    expect(second.messages[0]?.content).not.toContain("Renamed catalog entry");
    expect(second.messages.findLast(message => message.runtimeContext === "directory")?.content).toContain("Renamed catalog entry");
    expect(second.messages[0]?.content).toContain("Only call submit_team_work_item when the user explicitly");
  } finally { await f.dispose(); }
});

it("keeps system and conversation prefix immutable when switching permission modes between runs", async () => {
  const f = await fixture();
  try {
    const main = f.lifecycle.createConversation(f.lead.projectId);
    await new Promise<void>(resolve => f.runtime.sendMessage({ conversationId: main.id, content: "turn approval", permissionMode: "request_approval" }, event => {
      if (event.type === "run.finished" && event.conversationId === main.id) resolve();
    }));
    await vi.waitFor(() => expect(f.db.getConversation(main.id).activeRunId).toBeNull());
    const first = f.requests.findLast(input => input.cacheKey === `aster:${main.id}`)!;

    await new Promise<void>(resolve => f.runtime.sendMessage({ conversationId: main.id, content: "turn full", permissionMode: "full_access" }, event => {
      if (event.type === "run.finished" && event.conversationId === main.id) resolve();
    }));
    await vi.waitFor(() => expect(f.db.getConversation(main.id).activeRunId).toBeNull());
    const second = f.requests.findLast(input => input.cacheKey === `aster:${main.id}`)!;

    expect(second.messages[0]).toEqual(first.messages[0]);
    expect(first.permissionMode).toBe("request_approval");
    expect(second.permissionMode).toBe("full_access");
    const firstStable = first.messages.filter(message => message.runtimeContext === undefined);
    const secondStable = second.messages.filter(message => message.runtimeContext === undefined);
    expect(secondStable.slice(0, firstStable.length)).toEqual(firstStable);

    const firstWire = toLangChainMessages(first.messages, first);
    const secondWire = toLangChainMessages(second.messages, second);
    const textOf = (content: unknown): string =>
      typeof content === "string" ? content : JSON.stringify(content);
    expect(secondWire[0]).toEqual(firstWire[0]);
    expect(firstWire.some(msg => textOf(msg.content).includes("request_approval"))).toBe(true);
    expect(secondWire.some(msg => textOf(msg.content).includes("full_access"))).toBe(true);
  } finally { await f.dispose(); }
});

it("keeps reusable Subagent history and cache scope isolated from changes in its parent", async () => {
  const f = await fixture();
  try {
    const parent = f.lifecycle.createConversation(f.lead.projectId);
    const child = f.db.forkConversation(parent.id, "subagent");
    new ThreadLogLegacyImporter(f.db, f.log, new EventProjector(f.db, f.log)).importConversationIfMissing(child.id);
    const first = await f.send(child.id, "child first");
    await f.send(parent.id, "parent-only request");
    const second = await f.send(child.id, "child follow-up");
    expect(first.cacheKey).toBe(`aster:${child.id}`);
    expect(second.cacheKey).toBe(first.cacheKey);
    expect(second.messages[0]).toEqual(first.messages[0]);
    expect(second.tools).toEqual(first.tools);
    expect(second.messages.some(message => message.content === "child first")).toBe(true);
    expect(second.messages.some(message => message.content === "parent-only request")).toBe(false);
    expect(second.tools.some(tool => tool.name === "send_agent_message")).toBe(false);
  } finally { await f.dispose(); }
});

it("reuses only forward status changes after the checklist tool, never stale task details", () => {
  const initial = [{ role: "user", content: "request" }];
  const permission = "permission: ask";
  const assistant = (content: string) => ({ role: "assistant", content });
  const build = (history: unknown[], tail: string[], previous: ChatGptWsContinuationState | null = null) =>
    buildWebSocketCreatePayload(previous, { store: false, model: "fixture", input: [...history, ...tail.map(assistant)] }, tail);
  const header = "[Current task list | live state]\nRules\n";
  const empty = { queue: null, directory: null, skills: null, checklist: null };
  const snapshot = (rows: string) => changedRuntimeContexts([], { ...empty, checklist: {
    role: "user", content: header + rows, attachments: [], toolCalls: [], toolCallId: null,
  } })[0]!;
  const list = snapshot("1. [running] build\n2. [pending] test").content;
  const latest = snapshot("1. [completed] build\n2. [running] test");
  const next = latest.content;
  const closed = changedRuntimeContexts([latest], empty)[0]!.content;
  const call = { type: "function_call", name: "update_task_list", arguments: "{}", call_id: "step" };
  const output = { type: "function_call_output", call_id: "step", output: "ok" };
  const first = build(initial, [permission, list]);
  const previous = { ...first.input, nonInputKey: first.nonInputKey, responseId: "a", outputItems: [call] };
  const history = [...initial, call, output];
  const continuation = build(history, [permission, next], previous);
  expect(continuation.usedPreviousResponseId).toBe(true);
  expect(continuation.input.progressUpdates).toBe(1);
  const reminder = { type: "message", role: "user", content: [{ type: "input_text", text: "[Progress reminder] Report the next step." }] };
  const milestone = build([...history, reminder], [permission, next], previous);
  expect(milestone.usedPreviousResponseId).toBe(true);
  expect(milestone.body.input).toEqual([output, reminder, assistant(
    "[Current task list | latest progress replaces all prior rows; same rules]\n1. [completed] build\n2. [running] test",
  )]);
  const closing = build(history, [permission, closed], previous);
  expect(closing.body.input).toEqual([output, assistant(closed)]);
  const finished = { ...closing.input, nonInputKey: closing.nonInputKey, responseId: "done",
    outputItems: [{ type: "message", role: "assistant", content: "verified" }] };
  const question = { role: "user", content: "What was the result?" };
  const follow = [...history, assistant("verified"), question];
  expect(build(follow, [permission], finished).body).toMatchObject({ previous_response_id: "done", input: [question] });
  expect(build(follow, ["permission: full"], finished).usedPreviousResponseId).toBe(false);
  expect(build(follow, [permission], { ...finished, runtimeTail: [assistant(permission), assistant(next)] })
    .usedPreviousResponseId).toBe(false);
  expect(build(follow, [permission], { ...finished, runtimeTail: [assistant(permission), assistant(closed + " extra")] })
    .usedPreviousResponseId).toBe(false);
  expect(build([...history, assistant("verified"), output], [permission], finished).usedPreviousResponseId).toBe(false);
  expect(build(history, [permission], previous).usedPreviousResponseId).toBe(false);
  expect(JSON.stringify(continuation.body.input)).toContain("[running] test");
  expect(JSON.stringify(continuation.body.input)).not.toContain("[pending] test");
  for (const changed of [next.replace("test", "other"), next + "\n   Notes: keep", next.replace("Rules", "other"),
    next.replace("completed", "pending"), next.replace("running", "blocked")]) {
    expect(build(history, [permission, changed], previous).usedPreviousResponseId).toBe(false);
  }
  expect(build(history, [permission, next], { ...previous, progressUpdates: 4 }).usedPreviousResponseId).toBe(false);
  expect(build([...history, { role: "user", content: "stop" }], [permission, next], previous).usedPreviousResponseId).toBe(false);
});
