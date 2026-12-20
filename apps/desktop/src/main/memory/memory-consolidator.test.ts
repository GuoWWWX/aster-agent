import { mkdtempSync, rmSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { DEFAULT_MEMORY_PERSONALIZATION_CONFIGURATION, type CompanionProfile, type ConversationSummary } from "@agent/protocol";
import type { RuntimeToolContext } from "../agent/runtime-tool-context.js";
import { MemoryConsolidator } from "./memory-consolidator.js";
import { MemoryController } from "./memory-controller.js";
import { MemoryStore } from "./memory-store.js";
import { createMemoryToolPlugin } from "./memory-tool-plugin.js";

let tempDir: string;

const companionProfile: CompanionProfile = {
  avatar: { kind: "preset", preset: "cloud" },
  conversationId: "00000000-0000-4000-8000-000000000088",
  createdAt: "2026-12-06T00:00:00.000Z",
  enabled: true,
  id: "global-companion",
  instructions: "全项目智能助手",
  isDefault: true,
  name: "云朵管家",
  permissionMode: "full_access",
  projectScope: { mode: "all" },
  quotaCircuitOpen: false,
  quotaPausedReason: null,
  role: "智能管家",
  skillIds: [],
  updatedAt: "2026-12-06T00:00:00.000Z",
};

const companionConversation: ConversationSummary = {
  activeRunId: null,
  activeSubagentCount: 0,
  agentId: "global-companion",
  archivedAt: null,
  createdAt: "2026-12-06T00:00:00.000Z",
  hasUnreadResult: false,
  id: "00000000-0000-4000-8000-000000000088",
  isArchived: false,
  isPinned: false,
  lastRunStatus: "completed",
  modelSelection: null,
  parentConversationId: null,
  pinOrder: null,
  projectId: null,
  teamId: null,
  teamWorkItemId: null,
  threadKind: "agent",
  title: "云朵管家",
  updatedAt: "2026-12-06T01:00:00.000Z",
  workspaceRootPath: null,
};

beforeEach(() => {
  tempDir = mkdtempSync(path.join(os.tmpdir(), "aster-consolidate-test-"));
});

afterEach(() => {
  rmSync(tempDir, { force: true, recursive: true });
});

function createToolContext(
  conversationId: string,
  overrides: Partial<RuntimeToolContext> = {},
): RuntimeToolContext {
  return {
    configuration: {
      apiFormat: "openai-responses",
      apiKey: "secret",
      baseUrl: "https://example.test/v1",
      modelId: "gpt-5",
      reasoningOptions: [],
    },
    contextCompressionConfiguration: {
      mode: "percentage",
      percentageThreshold: 80,
      tokenThreshold: 80_000,
    },
    conversationId,
    emit: () => undefined,
    onTaskListChanged: () => undefined,
    operationOwner: {
      conversationId,
      conversationTitle: companionProfile.name,
      runId: "run-1",
    },
    permissionMode: "full_access",
    projectId: undefined,
    providerId: "test-provider",
    reasoning: undefined,
    runId: "run-1",
    signal: new AbortController().signal,
    ...overrides,
  };
}

describe("MemoryConsolidator & manage_memory plugin", () => {
  it("applies structured JSON delta while protecting pinned memories", async () => {
    const store = new MemoryStore(tempDir, () => new Date("2026-12-06T12:00:00.000Z"));
    const pinned = store.upsertEntry({
      category: "rule",
      companionId: "global-companion",
      content: "不可自动覆盖的置顶约定",
      pinned: true,
      scope: "companion",
    });
    const stale = store.upsertEntry({
      category: "fact",
      companionId: "global-companion",
      content: "旧的测试环境地址 http://old.local",
      pinned: false,
      scope: "companion",
    });

    const completeBackgroundTurn = vi.fn(() =>
      Promise.resolve({
        content: JSON.stringify({
          add: [{ category: "preference", content: "早报总结不超过 3 条" }],
          removeIds: [pinned.id, stale.id],
          summary: "新增了早报偏好的记忆，清理了旧环境地址。",
          update: [],
        }),
        finishReason: "stop" as const,
        toolCalls: [],
      }),
    );

    const consolidator = new MemoryConsolidator({
      companions: {
        findCompanionByConversationId: (id) => (id === companionConversation.id ? companionProfile : null),
        getState: () => ({ companions: [companionProfile] }),
      },
      credentials: {
        getConfiguration: () => ({
          apiFormat: "openai-responses",
          apiKey: "sk-test",
          authentication: { type: "api-key" },
          baseUrl: "https://example.invalid/v1",
          contextWindow: 128_000,
          modelId: "gpt-test",
          reasoningOptions: [],
        }),
        getStatus: () => ({
          baseUrl: "https://example.invalid/v1",
          configured: true,
          modelId: "gpt-test",
          models: [],
          providerId: "openai",
          recentSelection: null,
          supportsStreaming: true,
          supportsTools: true,
        }),
      },
      database: {
        getConversation: () => companionConversation,
        hasConversation: (id) => id === companionConversation.id,
        listContextMessagesPage: () => [
          {
            attachmentIds: [],
            content: "以后每日早报总结不要超过 3 条，环境地址已经不用 old.local 了",
            role: "user",
            runId: "run-1",
            sequence: 10,
            toolCallId: null,
            toolCalls: [],
          },
        ],
        listConversations: () => [companionConversation],
      },
      modelGateway: { completeBackgroundTurn },
      now: () => new Date("2026-12-06T12:00:00.000Z"),
      store,
    });

    const result = await consolidator.consolidate({ companionId: "global-companion", scope: "companion" });
    expect(completeBackgroundTurn).toHaveBeenCalledTimes(1);
    expect(result.added).toBe(1);
    expect(result.removed).toBe(1);
    const remaining = store.listEntries({ companionId: "global-companion", scope: "companion" });
    expect(remaining.some((item) => item.id === pinned.id)).toBe(true);
    expect(remaining.some((item) => item.id === stale.id)).toBe(false);
    expect(remaining.some((item) => item.content === "早报总结不超过 3 条")).toBe(true);
  });

  it("skips model calls when there are no new messages and gates manage_memory writes", async () => {
    const store = new MemoryStore(tempDir, () => new Date("2026-12-06T12:00:00.000Z"));
    const completeBackgroundTurn = vi.fn();
    const consolidator = new MemoryConsolidator({
      companions: {
        findCompanionByConversationId: () => null,
        getState: () => ({ companions: [companionProfile] }),
      },
      credentials: {
        getConfiguration: () => {
          throw new Error("should not resolve model when transcript is empty");
        },
        getStatus: () => ({
          baseUrl: null,
          configured: false,
          modelId: null,
          models: [],
          providerId: null,
          recentSelection: null,
          supportsStreaming: true,
          supportsTools: true,
        }),
      },
      database: {
        getConversation: () => companionConversation,
        hasConversation: () => false,
        listContextMessagesPage: () => [],
        listConversations: () => [],
      },
      modelGateway: { completeBackgroundTurn },
      store,
    });

    const controller = new MemoryController(store, consolidator, () => [companionProfile]);
    const emptyResult = await controller.consolidate({ scope: "global" });
    expect(emptyResult.added).toBe(0);
    expect(completeBackgroundTurn).not.toHaveBeenCalled();

    const plugin = createMemoryToolPlugin({
      getCompanionByConversationId: (id) => (id === companionConversation.id ? companionProfile : null),
      getController: () => controller,
    });
    expect(plugin.isAvailable?.({ projectId: undefined })).toBe(false);

    controller.saveConfiguration({
      ...DEFAULT_MEMORY_PERSONALIZATION_CONFIGURATION,
      memory: {
        allowModelAutoSave: false,
        autoConsolidateOnIdle: false,
        enabled: true,
        referenceHistoryEnabled: true,
      },
    });
    expect(plugin.isAvailable?.({ projectId: undefined })).toBe(true);

    const blockedWrite = await plugin.execute({
      context: createToolContext(companionConversation.id),
      rawArguments: JSON.stringify({ action: "upsert", category: "fact", content: "测试写入" }),
      toolName: "manage_memory",
    });
    expect(blockedWrite.kind).toBe("completed");
    expect((blockedWrite as { isError: boolean }).isError).toBe(true);
  });

  it("enforces read_only and scope isolation in manage_memory and aborts consolidation on dispose", async () => {
    const store = new MemoryStore(tempDir, () => new Date("2026-12-06T12:00:00.000Z"));
    const globalEntry = store.upsertEntry({
      category: "fact",
      companionId: null,
      content: "全局记忆条目",
      scope: "global",
    });

    let capturedSignal: AbortSignal | undefined;
    let resolveTurn: ((value: { content: string; finishReason: "stop"; toolCalls: never[] }) => void) | undefined;
    const consolidator = new MemoryConsolidator({
      companions: {
        findCompanionByConversationId: (id) => (id === companionConversation.id ? companionProfile : null),
        getState: () => ({ companions: [companionProfile] }),
      },
      credentials: {
        getConfiguration: () => ({
          apiFormat: "openai-responses",
          apiKey: "sk-test",
          authentication: { type: "api-key" },
          baseUrl: "https://example.invalid/v1",
          contextWindow: 128_000,
          modelId: "gpt-test",
          reasoningOptions: [],
        }),
        getStatus: () => ({
          baseUrl: "https://example.invalid/v1",
          configured: true,
          modelId: "gpt-test",
          models: [],
          providerId: "openai",
          recentSelection: null,
          supportsStreaming: true,
          supportsTools: true,
        }),
      },
      database: {
        getConversation: () => companionConversation,
        hasConversation: (id) => id === companionConversation.id,
        listContextMessagesPage: () => [
          {
            attachmentIds: [],
            content: "需要整理的一条对话内容",
            role: "user",
            runId: "run-1",
            sequence: 1,
            toolCallId: null,
            toolCalls: [],
          },
        ],
        listConversations: () => [companionConversation],
      },
      modelGateway: {
        completeBackgroundTurn: (input) => {
          capturedSignal = input.signal;
          return new Promise((resolve) => {
            resolveTurn = resolve;
          });
        },
      },
      store,
    });
    const controller = new MemoryController(store, consolidator, () => [companionProfile]);
    controller.saveConfiguration({
      ...DEFAULT_MEMORY_PERSONALIZATION_CONFIGURATION,
      memory: {
        allowModelAutoSave: true,
        autoConsolidateOnIdle: false,
        enabled: true,
        referenceHistoryEnabled: true,
      },
    });

    const plugin = createMemoryToolPlugin({
      getCompanionByConversationId: (id) => (id === companionConversation.id ? companionProfile : null),
      getController: () => controller,
    });

    const readOnlyBlocked = await plugin.execute({
      context: createToolContext(companionConversation.id, { permissionMode: "read_only" }),
      rawArguments: JSON.stringify({ action: "upsert", category: "fact", content: "只读模式写入" }),
      toolName: "manage_memory",
    });
    expect((readOnlyBlocked as { isError: boolean }).isError).toBe(true);

    // Companion-scoped delete must reject deleting a global entry unless scope="global" is requested.
    const crossScopeDelete = await plugin.execute({
      context: createToolContext(companionConversation.id),
      rawArguments: JSON.stringify({ action: "delete", entryId: globalEntry.id, scope: "companion" }),
      toolName: "manage_memory",
    });
    expect((crossScopeDelete as { isError: boolean }).isError).toBe(true);
    expect(store.listEntries({ scope: "global" }).some((item) => item.id === globalEntry.id)).toBe(true);

    const consolidationPromise = controller.consolidate({ companionId: "global-companion", scope: "companion" });
    await vi.waitFor(() => expect(capturedSignal).toBeDefined());
    const disposePromise = controller.dispose();
    expect(capturedSignal?.aborted).toBe(true);
    resolveTurn?.({
      content: JSON.stringify({ add: [{ category: "fact", content: "不应该落盘的记忆" }], removeIds: [], summary: "aborted", update: [] }),
      finishReason: "stop",
      toolCalls: [],
    });
    await expect(consolidationPromise).rejects.toThrow();
    await disposePromise;
    expect(store.listEntries({ companionId: "global-companion", scope: "companion" })).toHaveLength(0);
  });
});
