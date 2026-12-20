import { EventEmitter } from "node:events";
import { mkdtempSync, mkdirSync, rmSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { randomUUID } from "node:crypto";
import { afterEach, describe, expect, it, vi } from "vitest";
import type {
  ConversationSummary,
  ModelRuntimeStatus,
  ProjectSummary,
} from "@agent/protocol";
import type { RuntimeToolContext } from "../agent/runtime-tool-context.js";
import { ScheduledTaskStore } from "../schedules/scheduled-task-store.js";
import { ScheduledTaskController } from "../schedules/scheduled-task-controller.js";
import { CompanionController } from "./companion-controller.js";
import { CompanionStore } from "./companion-store.js";
import { createCompanionToolPlugin } from "./companion-tool-plugin.js";

const tempDirs: string[] = [];

afterEach(() => {
  while (tempDirs.length > 0) {
    const dir = tempDirs.pop();
    if (dir !== undefined) rmSync(dir, { recursive: true, force: true });
  }
});

function createTempDir(): string {
  const dir = mkdtempSync(path.join(os.tmpdir(), "companion-test-"));
  tempDirs.push(dir);
  return dir;
}

function makeConversation(id: string): ConversationSummary {
  const now = "2026-12-06T10:00:00.000Z";
  return {
    activeRunId: null,
    activeSubagentCount: 0,
    agentId: null,
    archivedAt: null,
    avatarIcon: null,
    coordinationMode: "direct",
    createdAt: now,
    hasUnreadResult: false,
    id,
    isArchived: false,
    isPinned: false,
    lastRunStatus: null,
    modelSelection: { modelId: "gpt-5", providerId: "11111111-1111-4111-8111-111111111111", reasoning: null },
    parentConversationId: null,
    permissionMode: "full_access",
    pinOrder: null,
    projectId: null,
    subagentTaskStatus: null,
    teamId: null,
    teamWorkItemId: null,
    threadKind: "agent",
    title: "新对话",
    updatedAt: now,
    workspaceRootPath: null,
  };
}

function createHarness(options?: {
  fetchFn?: typeof fetch;
  modelStatus?: () => ModelRuntimeStatus;
  sendImpl?: () => void;
  watchFn?: typeof import("node:fs").watch;
}) {
  const dir = createTempDir();
  const conversations = new Map<string, ConversationSummary>();
  const projectA: ProjectSummary = {
    id: "22222222-2222-4222-8222-222222222222",
    isPinned: false,
    name: "ProjectA",
    rootPath: path.join(dir, "projA"),
  };
  const projectB: ProjectSummary = {
    id: "33333333-3333-4333-8333-333333333333",
    isPinned: false,
    name: "ProjectB",
    rootPath: path.join(dir, "projB"),
  };
  mkdirSync(projectA.rootPath, { recursive: true });
  mkdirSync(projectB.rootPath, { recursive: true });

  const defaultStatus: ModelRuntimeStatus = {
    baseUrl: "https://example.com",
    configured: true,
    modelId: "gpt-5",
    models: [
      {
        connectionStatus: "healthy",
        connectionStatusUpdatedAt: null,
        contextWindow: 128_000,
        displayName: "GPT-5",
        lastSuccessfulAt: null,
        modelId: "gpt-5",
        providerApiFormat: "openai-responses",
        providerBaseUrl: "https://example.com",
        providerId: "11111111-1111-4111-8111-111111111111",
        providerName: "OpenAI",
        reasoningOptions: [],
      },
    ],
    providerId: "11111111-1111-4111-8111-111111111111",
    recentSelection: null,
    supportsStreaming: true,
    supportsTools: true,
  };

  const sendMessage = vi.fn((
    input: { conversationId: string },
    _emit: unknown,
    opts?: { beforeRunScheduled?: (accepted: { conversationId: string; runId: string; userMessage: unknown }) => void },
  ) => {
    options?.sendImpl?.();
    const runId = randomUUID();
    opts?.beforeRunScheduled?.({ conversationId: input.conversationId, runId, userMessage: {} });
    return { kind: "started" as const, runId, userMessage: {} as never };
  });

  const controller = new CompanionController({
    store: new CompanionStore(path.join(dir, "companions.json")),
    ...(options?.fetchFn === undefined ? {} : { fetchFn: options.fetchFn }),
    ...(options?.watchFn === undefined ? {} : { watchFn: options.watchFn }),
    database: {
      getConversation: (id) => conversations.get(id)!,
      hasConversation: (id) => conversations.has(id),
    },
    lifecycle: {
      bindConversationAgent: (id) => conversations.get(id)!,
      createConversation: () => {
        const conv = makeConversation(randomUUID());
        conversations.set(conv.id, conv);
        return conv;
      },
      renameConversation: (id, title) => {
        const next = { ...conversations.get(id)!, title };
        conversations.set(id, next);
        return next;
      },
      setConversationPermissionMode: (id, permissionMode, coordinationMode) => {
        const next = {
          ...conversations.get(id)!,
          coordinationMode: coordinationMode ?? "direct",
          permissionMode,
        };
        conversations.set(id, next);
        return next;
      },
    },
    runtime: { sendMessage: sendMessage as never },
    projects: { listProjects: () => [projectA, projectB] },
    credentials: { getStatus: options?.modelStatus ?? (() => defaultStatus) },
    emitConversationRunEvent: vi.fn(),
    reportError: vi.fn(),
  });

  return { controller, conversations, dir, projectA, projectB, sendMessage };
}

describe("CompanionController", () => {
  it("reports a failed HTTP poll, recovers and does not dispatch the first successful baseline", async () => {
    vi.useFakeTimers();
    const fetchFn = vi.fn().mockResolvedValueOnce(new Response("unavailable", { status: 503 }))
      .mockResolvedValue(new Response("baseline"));
    const { controller, sendMessage } = createHarness({ fetchFn });
    try {
      controller.start();
      controller.saveWatcher({ companionId: controller.getState().companions[0]!.id, enabled: true,
        name: "巡检", projectId: null, promptTemplate: "检查变化",
        trigger: { kind: "http_poll", intervalSeconds: 60, url: "https://example.com" } });
      await vi.advanceTimersByTimeAsync(0);
      expect(controller.getState().watchers[0]?.status).toBe("error");
      expect(controller.getState().watchers[0]?.lastError).toContain("503");
      await vi.advanceTimersByTimeAsync(60_000);
      expect(controller.getState().watchers[0]).toMatchObject({ status: "listening", lastError: null, triggerCount: 0 });
      expect(sendMessage).not.toHaveBeenCalled();
    } finally {
      controller.dispose();
      vi.useRealTimers();
    }
  });

  it("seeds one default global companion bound to a parallel_queue conversation", () => {
    const { controller, conversations } = createHarness();
    controller.start();

    const state = controller.getState();
    expect(state.companions).toHaveLength(1);
    const defaultComp = state.companions[0]!;
    expect(defaultComp.isDefault).toBe(true);
    expect(defaultComp.projectScope).toEqual({ mode: "all" });
    expect(defaultComp.conversationId).not.toBeNull();
    expect(conversations.get(defaultComp.conversationId!)?.coordinationMode).toBe("parallel_queue");
    controller.dispose();
  });

  it("supports creating specialized companions with scoped project access", () => {
    const { controller, projectA, projectB } = createHarness();
    controller.start();

    const created = controller.saveCompanion({
      avatar: { kind: "preset", preset: "fox" },
      enabled: true,
      instructions: "只关注 ProjectA 与消息通知",
      name: "研发助手",
      permissionMode: "full_access",
      projectScope: { mode: "selected", projectIds: [projectA.id] },
      role: "单项目专家",
      skillIds: [],
    });
    const conv = controller.ensureConversation({ id: created.id });

    expect(controller.canAccessProject(conv.id, projectA.id)).toBe(true);
    expect(controller.canAccessProject(conv.id, projectB.id)).toBe(false);
    expect(controller.canAccessProject(controller.getState().companions[0]!.conversationId!, projectB.id)).toBe(true);
    controller.dispose();
  });

  it("dispatches webhook events to the companion and opens quota circuit breaker when exhausted", () => {
    let exhausted = false;
    const { controller, dir, sendMessage } = createHarness({
      modelStatus: () => ({
        baseUrl: null,
        configured: !exhausted,
        modelId: exhausted ? null : "gpt-5",
        models: exhausted
          ? []
          : [
              {
                connectionStatus: "healthy",
                connectionStatusUpdatedAt: null,
                contextWindow: 128_000,
                displayName: "GPT-5",
                lastSuccessfulAt: null,
                modelId: "gpt-5",
                providerApiFormat: "openai-responses",
                providerBaseUrl: "https://example.com",
                providerId: "11111111-1111-4111-8111-111111111111",
                providerName: "OpenAI",
                reasoningOptions: [],
              },
            ],
        providerId: exhausted ? null : "11111111-1111-4111-8111-111111111111",
        recentSelection: null,
        supportsStreaming: true,
        supportsTools: true,
      }),
    });
    controller.start();

    const companionId = controller.getState().companions[0]!.id;
    const watcher = controller.saveWatcher({
      companionId,
      enabled: true,
      name: "微信消息监听",
      projectId: null,
      promptTemplate: "识别用户微信消息并简洁回复",
      trigger: { channel: "wechat", kind: "channel_webhook" },
    });

    controller.triggerWatcher({ payload: "帮我看看今晚发版状态", sender: "产品经理", watcherId: watcher.id });
    expect(sendMessage).toHaveBeenCalledTimes(1);

    // Simulate quota exhaustion across all configured models -> watcher must not call sendMessage
    exhausted = true;
    controller.triggerWatcher({ payload: "再来一条新微信消息", sender: "测试", watcherId: watcher.id });
    expect(sendMessage).toHaveBeenCalledTimes(1);

    const pausedState = controller.getState();
    expect(pausedState.companions[0]?.quotaCircuitOpen).toBe(true);
    expect(pausedState.watchers[0]?.status).toBe("paused_quota");

    // Resume after quota restoration
    exhausted = false;
    const resumed = controller.resumeQuota({ id: companionId });
    expect(resumed.quotaCircuitOpen).toBe(false);
    expect(controller.getState().watchers[0]?.status).toBe("listening");

    // Also verify file_watch handles existing paths cleanly
    const watchedFile = path.join(dir, "inbox.txt");
    writeFileSync(watchedFile, "initial", "utf8");
    const fileWatcher = controller.saveWatcher({
      companionId,
      enabled: true,
      name: "收件箱文件监听",
      projectId: null,
      promptTemplate: "读取新邮件摘要",
      trigger: { debounceMs: 200, kind: "file_watch", path: watchedFile },
    });
    expect(fileWatcher.status).toBe("listening");
    controller.dispose();
  });

  it("reads single-file file_watch without duplicating filename and survives watcher error events", async () => {
    const emittedListeners: Array<(eventType: string, filename: string | null) => void> = [];
    const emitter = new EventEmitter();
    const watchFn = vi.fn((_path: unknown, _options: unknown, listener?: unknown) => {
      if (typeof listener === "function") {
        emittedListeners.push(listener as (eventType: string, filename: string | null) => void);
      }
      return Object.assign(emitter, { close: vi.fn(), ref: vi.fn(), unref: vi.fn() });
    });
    const sendPayloads: string[] = [];
    const { controller, dir, sendMessage } = createHarness({
      watchFn: watchFn as unknown as typeof import("node:fs").watch,
    });
    sendMessage.mockImplementation((input: { content?: string; conversationId: string }) => {
      if (typeof input.content === "string") sendPayloads.push(input.content);
      return { kind: "started" as const, runId: randomUUID(), userMessage: {} as never };
    });
    controller.start();

    const companionId = controller.getState().companions[0]!.id;
    const watchedFile = path.join(dir, "single.log");
    writeFileSync(watchedFile, "hello single file", "utf8");
    controller.saveWatcher({
      companionId,
      enabled: true,
      name: "单文件监听",
      projectId: null,
      promptTemplate: "检查单文件变更",
      trigger: { debounceMs: 200, kind: "file_watch", path: watchedFile },
    });

    // Must handle error events without throwing an uncaught exception.
    emitter.emit("error", new Error("simulated watch error"));

    for (const listener of emittedListeners) {
      listener("change", "single.log");
    }
    await vi.waitFor(() => expect(sendPayloads).toHaveLength(1));
    expect(sendPayloads[0]).toContain("hello single file");
    expect(sendPayloads[0]).not.toContain(`single.log${path.sep}single.log`);

    controller.dispose();
  });

  it("aborts in-flight http_poll on dispose without late dispatch or error noise", async () => {
    let requestSignal: AbortSignal | undefined;
    const fetchFn = vi.fn((_input: string | URL | Request, init?: RequestInit) => {
      requestSignal = init?.signal ?? undefined;
      return new Promise<Response>((_resolve, reject) => {
        init?.signal?.addEventListener("abort", () => {
          reject(new DOMException("Aborted", "AbortError"));
        });
      });
    }) as unknown as typeof fetch;

    const { controller, sendMessage } = createHarness({ fetchFn });
    controller.start();
    const companionId = controller.getState().companions[0]!.id;
    controller.saveWatcher({
      companionId,
      enabled: true,
      name: "轮询监听",
      projectId: null,
      promptTemplate: "检查变更",
      trigger: { intervalSeconds: 15, kind: "http_poll", url: "https://example.test/status" },
    });
    await vi.waitFor(() => expect(fetchFn).toHaveBeenCalledTimes(1));
    controller.dispose();
    expect(requestSignal?.aborted).toBe(true);
    await new Promise<void>((resolve) => setImmediate(resolve));
    expect(sendMessage).not.toHaveBeenCalled();
  });

  it("enforces read_only, cross-companion delete, and projectScope guards in manage_companion_watchers", async () => {
    const { controller, projectA, projectB } = createHarness();
    controller.start();
    const companionA = controller.saveCompanion({
      avatar: { kind: "preset", preset: "fox" },
      enabled: true,
      instructions: "A",
      name: "助手 A",
      permissionMode: "full_access",
      projectScope: { mode: "selected", projectIds: [projectA.id] },
      role: "A",
      skillIds: [],
    });
    const convA = controller.ensureConversation({ id: companionA.id });
    const companionB = controller.getState().companions[0]!;
    const foreignWatcher = controller.saveWatcher({
      companionId: companionB.id,
      enabled: true,
      name: "全局监听器",
      projectId: null,
      promptTemplate: "prompt",
      trigger: { channel: "custom", kind: "channel_webhook" },
    });

    const scheduled = new ScheduledTaskController(new ScheduledTaskStore(path.join(createTempDir(), "schedules.json")),
      { validate: vi.fn(), createConversation: vi.fn(), start: vi.fn(), outcome: vi.fn() }, vi.fn(), vi.fn());
    const foreignPlan = scheduled.save({
      name: "Private schedule B", prompt: "report", agentId: null, projectId: null, enabled: false,
      permissionMode: "read_only", recurrence: { kind: "daily", time: "12:00", timezone: "UTC" },
    }, companionB.id);
    const plugin = createCompanionToolPlugin({
      getController: () => controller,
      getScheduledTasks: () => scheduled,
      projects: { listProjects: () => [projectA, projectB] },
    });

    const baseCtx: RuntimeToolContext = {
      configuration: {
        apiFormat: "openai-responses",
        apiKey: "secret",
        baseUrl: "https://example.test/v1",
        modelId: "gpt-5",
        reasoningOptions: [],
      },
      contextCompressionConfiguration: { mode: "percentage", percentageThreshold: 80, tokenThreshold: 80_000 },
      conversationId: convA.id,
      emit: () => undefined,
      onTaskListChanged: () => undefined,
      operationOwner: { conversationId: convA.id, conversationTitle: companionA.name, runId: "r1" },
      permissionMode: "full_access",
      projectId: undefined,
      providerId: "test",
      reasoning: undefined,
      runId: "r1",
      signal: new AbortController().signal,
    };

    const list = await plugin.execute({ context: baseCtx, rawArguments: JSON.stringify({ action: "list" }),
      toolName: "manage_companion_watchers" });
    expect(list.isError).toBe(false);
    expect(list.content).not.toContain(foreignPlan.name);
    const otherSchedule = await plugin.execute({ context: baseCtx,
      rawArguments: JSON.stringify({ action: "delete_schedule", scheduleId: foreignPlan.id }),
      toolName: "manage_companion_watchers" });
    expect(otherSchedule.isError).toBe(true);
    expect(scheduled.list()).toEqual([foreignPlan]);

    const readOnlyBlocked = await plugin.execute({
      context: { ...baseCtx, permissionMode: "read_only" },
      rawArguments: JSON.stringify({
        action: "create_watcher",
        channel: "custom",
        name: "read only test",
        prompt: "p",
      }),
      toolName: "manage_companion_watchers",
    });
    expect(readOnlyBlocked.isError).toBe(true);

    const outOfScopeBlocked = await plugin.execute({
      context: baseCtx,
      rawArguments: JSON.stringify({
        action: "create_watcher",
        channel: "custom",
        name: "wrong project",
        projectId: projectB.id,
        prompt: "p",
      }),
      toolName: "manage_companion_watchers",
    });
    expect(outOfScopeBlocked.isError).toBe(true);

    const crossCompanionBlocked = await plugin.execute({
      context: baseCtx,
      rawArguments: JSON.stringify({
        action: "delete_watcher",
        watcherId: foreignWatcher.id,
      }),
      toolName: "manage_companion_watchers",
    });
    expect(crossCompanionBlocked.isError).toBe(true);
    expect(controller.getState().watchers.some((w) => w.id === foreignWatcher.id)).toBe(true);

    controller.dispose();
  });
});
