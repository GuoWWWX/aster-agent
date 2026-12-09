import { afterEach, describe, expect, it, vi } from "vitest";
import type { ConversationRunEvent } from "@agent/protocol";
import { ProjectRegistry } from "@agent/core";
import { AgentDatabase } from "../storage/agent-database.js";
import { ProjectToolRegistry } from "../tools/project-tool-registry.js";
import { AgentRuntime } from "./agent-runtime.js";

const cleanups: Array<() => Promise<void>> = [];

afterEach(async () => {
  for (const cleanup of cleanups.splice(0)) await cleanup();
  vi.restoreAllMocks();
});

function createRuntimeFixture() {
  const database = new AgentDatabase(":memory:");
  const projects = new ProjectRegistry(database);
  const tools = new ProjectToolRegistry(projects);
  const runtime = new AgentRuntime(
    database,
    {
      getConfiguration: () => ({
        apiFormat: "openai-chat-completions",
        apiKey: "fixture",
        baseUrl: "https://fixture.invalid/v1",
        modelId: "fixture-model",
        reasoningOptions: [],
      }),
    },
    projects,
    tools,
    {
      completeTurn: () => Promise.resolve({
        content: "unused",
        finishReason: "stop",
        toolCalls: [],
      }),
    },
  );
  cleanups.push(async () => {
    await runtime.stopAllRuns();
    await tools.dispose();
    database.close();
  });
  return { database, runtime };
}

describe("AgentRuntime cancellation reconciliation", () => {
  it("cancels an orphaned DB running run and emits both conversation.updated and run.finished", async () => {
    const { database, runtime } = createRuntimeFixture();
    const conversation = database.createConversation(null);
    const created = database.createRunWithUserMessage(conversation.id, "orphaned task", "fixture-model");
    database.markRunRunning(created.runId);
    expect(database.getConversation(conversation.id).activeRunId).toBe(created.runId);

    const events: ConversationRunEvent[] = [];
    await runtime.cancelConversation(conversation.id, (event) => events.push(event));

    expect(database.getConversation(conversation.id)).toMatchObject({
      activeRunId: null,
      lastRunStatus: "cancelled",
    });
    const finished = events.find((event) => event.type === "run.finished");
    expect(finished).toMatchObject({
      type: "run.finished",
      conversationId: conversation.id,
      runId: created.runId,
      status: "cancelled",
    });
    const updated = events.findLast(
      (event) => event.type === "conversation.updated" && event.conversation.id === conversation.id,
    );
    expect(updated?.type === "conversation.updated" ? updated.conversation : null).toMatchObject({
      id: conversation.id,
      activeRunId: null,
      lastRunStatus: "cancelled",
    });
  });

  it("emits conversation.updated reconciliation when DB activeRunId is already null", async () => {
    const { database, runtime } = createRuntimeFixture();
    const conversation = database.createConversation(null);

    const events: ConversationRunEvent[] = [];
    await runtime.cancelConversation(conversation.id, (event) => events.push(event));

    const updated = events.findLast(
      (event) => event.type === "conversation.updated" && event.conversation.id === conversation.id,
    );
    expect(updated?.type === "conversation.updated" ? updated.conversation : null).toMatchObject({
      id: conversation.id,
      activeRunId: null,
      activeSubagentCount: 0,
    });
  });

  it("cancels orphaned active subagent tasks when child runs have already ended", async () => {
    const { database, runtime } = createRuntimeFixture();
    const parent = database.createConversation(null);
    const parentRun = database.createRunWithUserMessage(parent.id, "delegate", "fixture-model");
    database.finishRun(parentRun.runId, "completed", null);

    const child = database.forkConversation(parent.id, "subagent");
    const childRun = database.createRunWithUserMessage(child.id, "subtask", "fixture-model");
    const task = database.createSubagentTask({
      childConversationId: child.id,
      parentConversationId: parent.id,
      sourceRunId: parentRun.runId,
      task: "work",
      title: "Worker",
    });
    database.assignSubagentTaskRun(task.id, childRun.runId);
    database.finishRun(childRun.runId, "failed", "ended earlier");
    expect(database.getConversation(parent.id).activeSubagentCount).toBe(1);

    const events: ConversationRunEvent[] = [];
    await runtime.cancelConversation(parent.id, (event) => events.push(event));

    expect(database.getSubagentTask(task.id).status).toBe("cancelled");
    expect(database.getConversation(parent.id)).toMatchObject({
      activeRunId: null,
      activeSubagentCount: 0,
    });
    const updated = events.findLast(
      (event) => event.type === "conversation.updated" && event.conversation.id === parent.id,
    );
    expect(updated?.type === "conversation.updated" ? updated.conversation : null).toMatchObject({
      id: parent.id,
      activeRunId: null,
      activeSubagentCount: 0,
    });
  });
});
