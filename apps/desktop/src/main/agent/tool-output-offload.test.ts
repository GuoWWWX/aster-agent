import { randomUUID } from "node:crypto";
import { mkdtemp, rm } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import {
  ModelRequestError,
  type ModelMessage,
  type ModelTurnResult,
} from "@agent/core";
import type { StoredContextMessage } from "../storage/agent-database.js";
import { ToolOutputStore } from "../storage/tool-output-store.js";
import { buildManagedContext, normalizeModelFacingToolOutputs } from "./context-manager.js";
import { LangGraphExecutor } from "./langgraph-executor.js";
import { isContextOverflowError } from "./runtime-model-retry.js";
import {
  emergencyShrinkMessagesForOverflow,
  enforceHardInputBudget,
} from "./tool-output-offload.js";

const temporaryDirectories: string[] = [];

afterEach(async () => {
  await Promise.all(
    temporaryDirectories.splice(0).map((dir) => rm(dir, { force: true, recursive: true })),
  );
});

async function createSpillContext() {
  const root = await mkdtemp(path.join(os.tmpdir(), "aster-offload-"));
  temporaryDirectories.push(root);
  const conversationId = randomUUID();
  const store = new ToolOutputStore(root);
  return { conversationId, root, spill: { conversationId, store }, store };
}

function storedMessage(
  sequence: number,
  role: StoredContextMessage["role"],
  content: string,
  overrides: Partial<StoredContextMessage> = {},
): StoredContextMessage {
  return {
    attachmentIds: [],
    content,
    role,
    runId: `run-${sequence}`,
    sequence,
    toolCallId: null,
    toolCalls: [],
    ...overrides,
  };
}

function modelMessage(
  role: ModelMessage["role"],
  content: string,
  overrides: Partial<ModelMessage> = {},
): ModelMessage {
  return {
    attachments: [],
    content,
    role,
    toolCallId: null,
    toolCalls: [],
    ...overrides,
  };
}

describe("tool output spill, batch offload, and context overflow self-healing", () => {
  it("Layer 1: spills >16k outputs to temp files with deterministic outputId (cache-safe)", async () => {
    const { spill } = await createSpillContext();
    const bigOutput = `HEADER\n${"noise line\n".repeat(2_000)}FATAL ERROR tail\nFOOTER`;
    const source = [
      modelMessage("assistant", "", { toolCalls: [{ arguments: "{}", id: "call-big", name: "run_command" }] }),
      modelMessage("tool", bigOutput, { toolCallId: "call-big" }),
    ];

    const first = normalizeModelFacingToolOutputs(source, spill);
    const second = normalizeModelFacingToolOutputs(source, spill);
    const third = normalizeModelFacingToolOutputs(first, spill);

    expect(first[1]?.content).toContain("Tool output pruned");
    expect(first[1]?.content).toContain("outputId:");
    expect(first[1]?.content).toContain("read_tool_output");
    expect(first).toEqual(second);
    expect(third).toEqual(first);
  });

  it("Layer 2: batch-offloads older outputs before triggering LLM compaction and keeps prefix stable", async () => {
    const { conversationId, spill, store } = await createSpillContext();
    const mediumOld = `OLD_START\n${"mid log line\n".repeat(400)}ERROR in old step\nOLD_END`;
    const recentSmall = "recent concise result";
    const source: StoredContextMessage[] = [
      storedMessage(1, "user", "第一步"),
      storedMessage(2, "assistant", "", { toolCalls: [{ arguments: "{}", id: "call-old-1", name: "run_command" }] }),
      storedMessage(3, "tool", mediumOld, { toolCallId: "call-old-1" }),
      storedMessage(4, "assistant", "", { toolCalls: [{ arguments: "{}", id: "call-old-2", name: "read_file" }] }),
      storedMessage(5, "tool", "x".repeat(4_000), { toolCallId: "call-old-2" }),
      storedMessage(6, "user", "第二步"),
      storedMessage(7, "assistant", "", { toolCalls: [{ arguments: "{}", id: "call-recent-1", name: "read_file" }] }),
      storedMessage(8, "tool", recentSmall, { toolCallId: "call-recent-1" }),
      storedMessage(9, "assistant", "", { toolCalls: [{ arguments: "{}", id: "call-recent-2", name: "read_file" }] }),
      storedMessage(10, "tool", recentSmall, { toolCallId: "call-recent-2" }),
    ];

    const plan1 = buildManagedContext({
      checkpoint: null,
      compressionMode: "tokens",
      compressionThresholdTokens: 1_500,
      estimatedSystemTokens: 50,
      estimatedToolDefinitionTokens: 50,
      outputReserveTokens: 200,
      sourceMessages: source,
      toolOutputSpill: spill,
    });

    expect(plan1.compactionCandidates).toEqual([]);
    const oldToolMsg1 = plan1.messages.find((item) => item.toolCallId === "call-old-1");
    expect(oldToolMsg1?.content).toContain("[Older tool output offloaded");
    expect(oldToolMsg1?.content).toContain("ERROR in old step");
    expect(store.isOffloaded(conversationId, "call-old-1")).toBe(true);
    expect(store.isOffloaded(conversationId, "call-recent-2")).toBe(false);

    // Next turn even below threshold keeps call-old-1 offloaded identically (preserves Prompt Cache).
    const plan2 = buildManagedContext({
      checkpoint: null,
      compressionMode: "tokens",
      compressionThresholdTokens: 100_000,
      estimatedSystemTokens: 50,
      estimatedToolDefinitionTokens: 50,
      outputReserveTokens: 200,
      sourceMessages: [...source, storedMessage(11, "user", "继续")],
      toolOutputSpill: spill,
    });
    expect(plan2.messages.find((item) => item.toolCallId === "call-old-1")?.content).toBe(oldToolMsg1?.content);
  });

  it("enforces hard pre-flight input budget without breaking assistant/tool pairing", async () => {
    const { spill } = await createSpillContext();
    const burst = [
      modelMessage("system", "system prompt"),
      modelMessage("user", "分析这批大日志"),
      modelMessage("assistant", "", { toolCalls: [
        { arguments: "{}", id: "c1", name: "read_file" },
        { arguments: "{}", id: "c2", name: "run_command" },
      ] }),
      modelMessage("tool", "a".repeat(12_000), { toolCallId: "c1" }),
      modelMessage("tool", "b".repeat(12_000), { toolCallId: "c2" }),
    ];

    const bounded = enforceHardInputBudget(burst, {
      fixedOverheadTokens: 100,
      hardInputTokenBudget: 1_600,
      spill,
    });

    const assistantCallIds = bounded.flatMap((m) => (m.role === "assistant" ? m.toolCalls.map((c) => c.id) : []));
    const toolResultIds = bounded.flatMap((m) => (m.role === "tool" && m.toolCallId ? [m.toolCallId] : []));
    expect(assistantCallIds).toEqual(toolResultIds);
    expect(JSON.stringify(bounded).length).toBeLessThan(8_000);
  });

  it("detects overflow errors accurately and recovers inside LangGraphExecutor", async () => {
    expect(isContextOverflowError(new ModelRequestError(400, "maximum context length exceeded (context_length_exceeded)"))).toBe(true);
    expect(isContextOverflowError(new ModelRequestError(413, "Payload too large"))).toBe(true);
    expect(isContextOverflowError(new Error("prompt is too long: 210000 tokens"))).toBe(true);
    expect(isContextOverflowError(new ModelRequestError(429, "tokens per minute limit exceeded"))).toBe(false);
    expect(isContextOverflowError(new ModelRequestError(401, "invalid auth token"))).toBe(false);
    expect(isContextOverflowError(new DOMException("aborted", "AbortError"))).toBe(false);

    const { spill } = await createSpillContext();
    const seenCounts: number[] = [];
    let attemptIndex = 0;
    const result: ModelTurnResult = { content: "recovered answer", finishReason: "stop", toolCalls: [] };

    const state = await new LangGraphExecutor().invoke({
      callbacks: {
        beforeModel: () => Promise.resolve({ hasFollowUpInput: false, messages: [] }),
        callModel: (messages) => {
          attemptIndex += 1;
          seenCounts.push(JSON.stringify(messages).length);
          if (attemptIndex === 1) {
            return Promise.reject(new ModelRequestError(400, "context_length_exceeded: input exceeds model context window"));
          }
          return Promise.resolve(result);
        },
        executeTools: () => Promise.resolve({ messages: [], successful: true }),
      },
      initialMessages: [
        modelMessage("system", "system prompt"),
        modelMessage("user", "老问题"),
        modelMessage("assistant", "", { toolCalls: [{ arguments: "{}", id: "old-call", name: "run_command" }] }),
        modelMessage("tool", "log-line\n".repeat(1_000), { toolCallId: "old-call" }),
        modelMessage("user", "最新问题"),
      ],
      maxSteps: 4,
      modelRetry: {
        getDelay: () => 0,
        maxRetries: 1,
        onContextOverflow: ({ attempt, messages }) =>
          Promise.resolve(emergencyShrinkMessagesForOverflow(messages, attempt, spill)),
        onRetry: () => undefined,
        shouldRetry: () => false,
        wait: () => Promise.resolve(),
      },
      signal: new AbortController().signal,
      threadId: "overflow-recovery-run",
    });

    expect(attemptIndex).toBe(2);
    expect(seenCounts[1]!).toBeLessThan(seenCounts[0]!);
    expect(state.lastResult?.content).toBe("recovered answer");
  });

  it("unwraps single-line MCP JSON envelopes into line-oriented spill files for pagination and search", async () => {
    const { conversationId, spill, store } = await createSpillContext();
    const lines = Array.from({ length: 1_200 }, (_, i) =>
      i === 699
        ? `Line 700: MARKER_BETA CLAUSE-700-SIGMA-3892`
        : i === 999
          ? `ERROR: delayed compliance warning on line 1000`
          : `Line ${i + 1}: standard boilerplate clause text`,
    );
    const singleLineEnvelope = JSON.stringify({
      ok: true,
      value: {
        content: [{ text: lines.join("\n"), type: "text" }],
        serverId: "mcpmark-fs",
        toolName: "read_text_file",
      },
    });
    expect(singleLineEnvelope.includes("\n")).toBe(false);

    const source = [
      modelMessage("assistant", "", { toolCalls: [{ arguments: "{}", id: "call-mcp-big", name: "mcp__mcpmark-fs__read_text_file" }] }),
      modelMessage("tool", singleLineEnvelope, { toolCallId: "call-mcp-big" }),
    ];
    const pruned = normalizeModelFacingToolOutputs(source, spill);
    const idMatch = /outputId:\s*"([a-zA-Z0-9_-]+)"/u.exec(pruned[1]!.content);
    expect(idMatch?.[1]).toBeTruthy();

    const searchRes = await store.readOutput({
      conversationId,
      outputId: idMatch![1]!,
      query: "MARKER_BETA",
    });
    expect(searchRes.totalLines).toBeGreaterThan(1_190);
    expect(searchRes.content).toContain("CLAUSE-700-SIGMA-3892");

    // Repeated normalization remains byte-identical (prompt cache stable).
    expect(normalizeModelFacingToolOutputs(pruned, spill)).toEqual(pruned);
  });
});
