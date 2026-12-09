import { mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";
import {
  DEFAULT_COMPUTER_USE_CONFIGURATION,
  type ConversationRunEvent,
} from "@agent/protocol";
import {
  ProjectRegistry,
  type CompleteTurnInput,
  type ModelProviderAdapter,
  type ModelToolDefinition,
  type ModelTurnResult,
} from "@agent/core";
import { AgentRuntime } from "../agent/agent-runtime.js";
import { SYSTEM_SKILLS } from "../agent/prompts/prompt-assets.js";
import { SkillRuntime } from "../agent/skill-runtime.js";
import { ComputerUseTool } from "../computer-use/computer-use-tool.js";
import type { ComputerControlPort } from "../computer-use/windows-computer-controller.js";
import { createMemoryToolPlugin } from "../memory/memory-tool-plugin.js";
import type { MemoryController } from "../memory/memory-controller.js";
import { createImageAnnotationToolPlugin } from "../plugins/annotations/image-annotation-tool-plugin.js";
import type { BrowserToolPlugin } from "../plugins/browser-tool-plugin.js";
import { createBuiltinToolPlugins } from "../plugins/builtin-tool-plugins.js";
import type { ExternalCodePluginRuntime, RegisteredCodeTool } from "../plugins/code-plugin-runtime.js";
import { createExternalCodeToolPlugin } from "../plugins/code-plugin-tool.js";
import { createAppManualToolPlugin } from "../plugins/manual/app-manual-tool-plugin.js";
import { createMcpToolPlugin } from "../plugins/mcp-tool-plugin.js";
import type { McpToolRuntime } from "../plugins/mcp-tool-runtime.js";
import { createOfficeToolPlugin } from "../plugins/office/office-tool-plugin.js";
import type { OfficeDocumentService } from "../plugins/office/office-document-service.js";
import { IntegrationConfigurationStore } from "../settings/integration-configuration-store.js";
import { SkillDocumentStore } from "../settings/skill-document-store.js";
import { AgentDatabase } from "../storage/agent-database.js";
import { createVoiceCallToolPlugin } from "../voice/voice-call-tool.js";
import type { VoiceRuntimeController } from "../voice/voice-runtime-controller.js";
import { ProjectToolRegistry } from "./project-tool-registry.js";
import {
  HARD_ACTIVE_TOOL_LIMIT,
  SOFT_ACTIVE_TOOL_LIMIT,
  summarizeActivatedToolkitTools,
  ToolDisclosureManager,
} from "./tool-disclosure-manager.js";
import type { WorkspaceTerminalTool } from "./workspace-terminal-tool.js";

const disposals: Array<() => Promise<void>> = [];

afterEach(async () => {
  await Promise.all(
    disposals.splice(0).map((dispose) => dispose()),
  );
});

function toolCallResult(...toolCalls: ModelTurnResult["toolCalls"]): ModelTurnResult {
  return { content: "", finishReason: "tool_calls", toolCalls };
}

const finalStopResult: ModelTurnResult = { content: "已完成", finishReason: "stop", toolCalls: [] };

async function sendAndWait(
  runtime: AgentRuntime,
  conversationId: string,
  content: string,
): Promise<Extract<ConversationRunEvent, { type: "run.finished" }>> {
  return new Promise((resolve) => {
    runtime.sendMessage({ conversationId, content, permissionMode: "full_access" }, (event) => {
      if (event.type === "run.finished") resolve(event);
    });
  });
}

function buildFullMockPlugins(options?: {
  mcpToolCount?: number;
  unwarmedMcp?: boolean;
  onCodeToolCall?: (args: Record<string, unknown>) => Record<string, unknown>;
  onMcpCall?: (serverId: string, toolName: string, args: Record<string, unknown>) => unknown;
  onOfficeRead?: (pathArg: string) => unknown;
}) {
  const mcpCount = options?.mcpToolCount ?? 8;
  let mcpWarmed = options?.unwarmedMcp !== true;
  const cachedMcpTools = Array.from({ length: mcpCount }, (_, index) => ({
    serverId: "github",
    tool: {
      description: `GitHub tool ${index + 1}`,
      inputSchema: {
        additionalProperties: false,
        properties: {
          query: { type: "string", description: "Search query" },
          limit: { type: "integer", minimum: 1, maximum: 50 },
        },
        required: ["query"],
        type: "object",
      },
      name: index === 0 ? "search_code" : `repo_op_${index + 1}`,
    },
  }));

  const mcpRuntime = {
    callTool: vi.fn((serverId: string, toolName: string, args: Record<string, unknown>) => {
      const custom = options?.onMcpCall?.(serverId, toolName, args);
      return Promise.resolve({
        content: [{ text: JSON.stringify(custom ?? { serverId, toolName, args }), type: "text" as const }],
        isError: false,
      });
    }),
    getCachedTools: () => (mcpWarmed ? cachedMcpTools : []),
    getServer: (id: string) => (id === "github"
      ? { id: "github", name: "GitHub MCP", transport: "streamable-http" as const }
      : undefined),
    listEnabledServers: () => [{ id: "github", name: "GitHub MCP", transport: "streamable-http" as const }],
    listTools: vi.fn((serverId: string) => {
      mcpWarmed = true;
      return Promise.resolve(
        cachedMcpTools.filter((item) => item.serverId === serverId).map((item) => item.tool),
      );
    }),
  } as unknown as McpToolRuntime;

  const codeTools: RegisteredCodeTool[] = [
    {
      description: "Query project metrics",
      execute: (args) => Promise.resolve(options?.onCodeToolCall?.(args) ?? { received: args }),
      localName: "query_metrics",
      parameters: {
        additionalProperties: false,
        properties: {
          metric: { type: "string", description: "Metric name" },
          days: { type: "integer", minimum: 1 },
        },
        required: ["metric"],
        type: "object",
      },
      permissionCategory: "read",
      pluginId: "demo.pack",
      pluginName: "Demo Analytics",
      qualifiedName: "ext__demo_pack__query_metrics",
    },
    {
      description: "Export metrics",
      execute: () => Promise.resolve({ exported: true }),
      localName: "export_metrics",
      parameters: { properties: { target: { type: "string" } }, type: "object" },
      permissionCategory: "read",
      pluginId: "demo.pack",
      pluginName: "Demo Analytics",
      qualifiedName: "ext__demo_pack__export_metrics",
    },
    {
      description: "Summarize alerts",
      execute: () => Promise.resolve({ count: 0 }),
      localName: "list_alerts",
      parameters: { properties: {}, type: "object" },
      permissionCategory: "read",
      pluginId: "demo.pack",
      pluginName: "Demo Analytics",
      qualifiedName: "ext__demo_pack__list_alerts",
    },
    {
      description: "Inspect schema",
      execute: () => Promise.resolve({ ok: true }),
      localName: "inspect_schema",
      parameters: { properties: {}, type: "object" },
      permissionCategory: "read",
      pluginId: "demo.pack",
      pluginName: "Demo Analytics",
      qualifiedName: "ext__demo_pack__inspect_schema",
    },
  ];
  const codePluginRuntime = {
    disposeConversation: vi.fn(),
    getPromptSummary: () => null,
    getTool: (name: string) => codeTools.find((tool) => tool.qualifiedName === name),
    hasRunFinishedHandlers: () => false,
    hasTool: (name: string) => codeTools.some((tool) => tool.qualifiedName === name),
    listTools: () => codeTools,
    onRunFinished: vi.fn(),
  } as unknown as ExternalCodePluginRuntime;

  const computerExecute = vi.fn<ComputerControlPort["execute"]>().mockResolvedValue({
    ok: true,
    value: { started: true },
  });
  const computerUseTool = new ComputerUseTool(
    {
      execute: computerExecute,
      getStatus: () => ({ elevated: false, running: true, supported: true }),
      releaseRun: vi.fn(),
      start: vi.fn(),
      stop: vi.fn(),
    },
    { getConfiguration: () => ({ ...DEFAULT_COMPUTER_USE_CONFIGURATION, enabled: true }) },
  );

  const browserToolPlugin = {
    closeBackground: vi.fn(),
    execute: vi.fn().mockResolvedValue({ content: '{"ok":true}', isError: false, kind: "completed" }),
    getDefinitions: (): ModelToolDefinition[] => [
      { description: "Control browser", name: "browser_control", parameters: { properties: { action: { type: "string" } }, required: ["action"], type: "object" } },
    ],
  } as unknown as BrowserToolPlugin;

  const workspaceTerminalTool = {
    execute: vi.fn().mockResolvedValue({ content: '{"ok":true}', isError: false, kind: "completed" }),
    getDefinitions: (): ModelToolDefinition[] => [
      { description: "Interactive PTY terminal", name: "terminal_control", parameters: { properties: { action: { type: "string" } }, required: ["action"], type: "object" } },
    ],
  } as unknown as WorkspaceTerminalTool;

  const officeService = {
    readDocument: vi.fn((input: { path: string }) => Promise.resolve(options?.onOfficeRead?.(input.path) ?? { format: "docx", path: input.path, text: "hello" })),
  } as unknown as OfficeDocumentService;

  const memoryController = {
    getConfiguration: () => ({ memory: { allowModelAutoSave: false, enabled: true } }),
    listEntries: () => [],
    recordCompletedRun: vi.fn(),
  } as unknown as MemoryController;

  const voiceController = {
    describeSelectedVoice: () => "default",
    getConfiguration: () => ({ activeSttModelId: "stt", activeTtsModelId: "tts", activeVoiceId: "v1", sttMode: "local", ttsMode: "local" }),
    getStatus: () => ({ sessionActive: false, sttReady: true, supported: true, ttsReady: true }),
    requestCall: vi.fn(),
    startSession: vi.fn(),
    stopSession: vi.fn(),
  } as unknown as VoiceRuntimeController;

  const toolPlugins = createBuiltinToolPlugins({
    appManualToolPlugin: createAppManualToolPlugin({ pluginCatalog: null }),
    browserToolPlugin,
    computerUseTool,
    extraPlugins: [
      createMemoryToolPlugin({
        getCompanionByConversationId: () => null,
        getController: () => memoryController,
      }),
      createImageAnnotationToolPlugin({
        annotate: vi.fn(() => Promise.reject(new Error("unused in test"))),
      }),
      createExternalCodeToolPlugin(codePluginRuntime),
    ],
    mcpToolPlugin: createMcpToolPlugin(mcpRuntime),
    officeToolPlugin: createOfficeToolPlugin(officeService),
    voiceToolPlugin: createVoiceCallToolPlugin(voiceController),
    workspaceTerminalTool,
  });

  return { computerExecute, officeService, toolPlugins };
}

async function setupRuntimeFixture(options: {
  model: ModelProviderAdapter;
  mcpToolCount?: number;
  unwarmedMcp?: boolean;
  onCodeToolCall?: (args: Record<string, unknown>) => Record<string, unknown>;
  onMcpCall?: (serverId: string, toolName: string, args: Record<string, unknown>) => unknown;
  onOfficeRead?: (pathArg: string) => unknown;
  progressiveToolDisclosure?: boolean;
}) {
  const root = await mkdtemp(path.join(os.tmpdir(), "aster-disclosure-test-"));
  const workspaceRoot = path.join(root, "workspace");
  await mkdir(path.join(workspaceRoot, "src"), { recursive: true });
  await writeFile(path.join(workspaceRoot, "src", "app.ts"), "export const a = 1;\nexport const b = 1;\n", "utf8");

  const database = new AgentDatabase(":memory:");
  const projects = new ProjectRegistry(database);
  const project = await projects.registerDirectory(workspaceRoot);
  const tools = new ProjectToolRegistry(projects);
  const integrations = new IntegrationConfigurationStore(path.join(root, "integrations.json"));
  const skillDocuments = new SkillDocumentStore(integrations, path.join(root, "skills"));
  for (const content of SYSTEM_SKILLS) {
    skillDocuments.ensureManagedDocument(content);
  }
  const skillRuntime = new SkillRuntime(skillDocuments, integrations);
  const plugins = buildFullMockPlugins({
    ...(options.mcpToolCount === undefined ? {} : { mcpToolCount: options.mcpToolCount }),
    ...(options.unwarmedMcp === undefined ? {} : { unwarmedMcp: options.unwarmedMcp }),
    ...(options.onCodeToolCall === undefined ? {} : { onCodeToolCall: options.onCodeToolCall }),
    ...(options.onMcpCall === undefined ? {} : { onMcpCall: options.onMcpCall }),
    ...(options.onOfficeRead === undefined ? {} : { onOfficeRead: options.onOfficeRead }),
  });

  const runtime = new AgentRuntime(
    database,
    {
      getConfiguration: () => ({
        apiFormat: "openai-chat-completions",
        apiKey: "fixture",
        baseUrl: "https://example.test/v1",
        modelId: "fixture-model",
        reasoningOptions: [],
      }),
    },
    projects,
    tools,
    options.model,
    undefined,
    undefined,
    null,
    null,
    null,
    skillRuntime,
    null,
    undefined,
    null,
    null,
    null,
    null,
    null,
    null,
    null,
    null,
    {
      progressiveToolDisclosure: options.progressiveToolDisclosure ?? true,
      toolPlugins: plugins.toolPlugins,
    },
  );

  disposals.push(async () => {
    await runtime.stopAllRuns();
    await tools.dispose();
    database.close();
    await rm(root, { force: true, maxRetries: 3, recursive: true, retryDelay: 100 });
  });

  const conversation = database.createConversation(project.id);
  return {
    ...plugins,
    conversation,
    database,
    project,
    runtime,
    skillRuntime,
    workspaceRoot,
  };
}

describe("ToolDisclosureManager & weak-model resilience", () => {
  it("keeps Turn 1 advertised tools <= 22 with Prompt Cache prefix stability and LRU eviction <= 32", () => {
    const manager = new ToolDisclosureManager();
    const coreNames = [
      "activate_toolkit",
      "apply_patch",
      "close_task_list",
      "delete_file",
      "find_files",
      "get_tool_manual",
      "load_skill",
      "read_command_output",
      "read_file",
      "read_skill_reference",
      "replace_in_file",
      "request_user_input",
      "run_command",
      "search_text",
      "stop_command",
      "update_task_list",
      "wait_for_user_input",
      "web_search",
      "write_file",
    ];
    const extraMcpA = Array.from({ length: 8 }, (_, idx) => `mcp__a__t${idx}`);
    const extraMcpB = Array.from({ length: 8 }, (_, idx) => `mcp__b__t${idx}`);
    const allDefinitions: ModelToolDefinition[] = [
      ...coreNames,
      ...extraMcpA,
      ...extraMcpB,
      "computer_use",
      "browser_control",
      "mcp_list_tools",
      "mcp_call_tool",
      "create_skill",
      "spawn_subagent",
    ].map((name) => ({ description: name, name, parameters: { properties: {}, type: "object" } }));

    const pluginDescriptors = [
      { summary: "Desktop", title: "Desktop", toolNames: ["computer_use"], toolkitId: "desktop-control" },
      { summary: "Browser", title: "Browser", toolNames: ["browser_control"], toolkitId: "browser-automation" },
      { summary: "MCP A", title: "MCP A", toolNames: ["mcp_list_tools", "mcp_call_tool", ...extraMcpA], toolkitId: "mcp:a" },
      { summary: "MCP B", title: "MCP B", toolNames: ["mcp_list_tools", "mcp_call_tool", ...extraMcpB], toolkitId: "mcp:b" },
    ];

    const turn1 = manager.selectAdvertisedTools({
      allDefinitions,
      conversationId: "conv-1",
      pluginDescriptors,
      role: "conversation",
    });
    expect(turn1.coreCount).toBe(coreNames.length);
    expect(turn1.advertised.length).toBeLessThanOrEqual(20);
    const tier0Order = turn1.advertised.map((item) => item.name);

    // Activate by tool-name alias ("computer_use" -> "desktop-control") and activate mcp:a -> > SOFT_ACTIVE_TOOL_LIMIT.
    const act1 = manager.activateToolkits({
      allDefinitions,
      conversationId: "conv-1",
      pluginDescriptors,
      role: "conversation",
      toolkitIds: ["computer_use", "mcp:a"],
    });
    expect(act1.activated).toEqual(["desktop-control", "mcp:a"]);
    expect(act1.totalActiveTools).toBe(coreNames.length + 1 + 2 + extraMcpA.length);
    expect(act1.softLimitExceeded).toBe(true);
    expect(act1.warning).toContain(String(SOFT_ACTIVE_TOOL_LIMIT));

    // Touching "desktop-control" updates LRU tick without shifting existing Tier 0 or activation prefix order!
    const actTouch = manager.activateToolkits({
      allDefinitions,
      conversationId: "conv-1",
      pluginDescriptors,
      role: "conversation",
      toolkitIds: ["desktop-control", "browser-automation"],
    });
    expect(actTouch.alreadyActive).toEqual(["desktop-control"]);
    const afterTouch = manager.selectAdvertisedTools({
      allDefinitions,
      conversationId: "conv-1",
      pluginDescriptors,
      role: "conversation",
    });
    expect(afterTouch.advertised.slice(0, coreNames.length).map((t) => t.name)).toEqual(tier0Order);
    expect(afterTouch.activeToolkits.map((k) => k.toolkitId)).toEqual(["desktop-control", "mcp:a", "browser-automation"]);

    // Activating mcp:b would push total > HARD_ACTIVE_TOOL_LIMIT (32), so least-recently-used "mcp:a" is evicted!
    const actEvict = manager.activateToolkits({
      allDefinitions,
      conversationId: "conv-1",
      pluginDescriptors,
      role: "conversation",
      toolkitIds: ["mcp:b"],
    });
    expect(actEvict.evicted).toContain("mcp:a");
    expect(actEvict.totalActiveTools).toBeLessThanOrEqual(HARD_ACTIVE_TOOL_LIMIT);
    const afterEvict = manager.selectAdvertisedTools({
      allDefinitions,
      conversationId: "conv-1",
      pluginDescriptors,
      role: "conversation",
    });
    expect(afterEvict.activeToolkits.map((k) => k.toolkitId)).toContain("desktop-control");
    expect(afterEvict.activeToolkits.map((k) => k.toolkitId)).toContain("mcp:b");
    expect(afterEvict.activeToolkits.map((k) => k.toolkitId)).not.toContain("mcp:a");
  });

  it("slashes Turn 1 advertised tool bloat from 45+ down to core set and auto-loads linked Skill on activate_toolkit", async () => {
    const requests: CompleteTurnInput[] = [];
    let turn = 0;
    const fixture = await setupRuntimeFixture({
      model: {
        completeTurn: (input) => {
          requests.push(input);
          turn += 1;
          if (turn === 1) {
            return Promise.resolve(toolCallResult(
              { id: "c_manual", name: "get_tool_manual", arguments: JSON.stringify({ action: "act_element", toolName: "computer_use" }) },
              { id: "c_act", name: "activate_toolkit", arguments: JSON.stringify({ toolkits: ["desktop-control"] }) },
            ));
          }
          if (turn === 2) {
            return Promise.resolve(toolCallResult(
              { id: "c_start", name: "computer_use", arguments: "{'action':'start'}" },
            ));
          }
          return Promise.resolve(finalStopResult);
        },
      },
    });

    const finished = await sendAndWait(fixture.runtime, fixture.conversation.id, "帮我启动桌面控制");
    expect(finished.status).toBe("completed");
    expect(turn).toBe(3);

    // Turn 1: full tools exist, but only core Tier 0 tools are advertised alongside compact deferred catalog!
    const turn1Names = requests[0]!.tools.map((t) => t.name);
    expect(turn1Names.length).toBeLessThanOrEqual(21);
    expect(turn1Names).toContain("read_file");
    expect(turn1Names).toContain("activate_toolkit");
    expect(turn1Names).toContain("get_tool_manual");
    expect(turn1Names).not.toContain("computer_use");
    expect(turn1Names).not.toContain("office_read_document");
    expect(turn1Names).not.toContain("mcp__github__search_code");
    expect(turn1Names).not.toContain("ext__demo_pack__query_metrics");

    const systemPrompt = requests[0]!.messages.find((m) => m.role === "system")?.content ?? "";
    expect(systemPrompt).toContain("## 可按需激活的能力包");
    expect(systemPrompt).toContain("desktop-control");
    expect(systemPrompt).toContain("office-documents");
    expect(systemPrompt).toContain("mcp:github");
    expect(systemPrompt).toContain("plugin:demo.pack");

    // Turn 1 get_tool_manual returned act_element guidance even before activation.
    const manualMsg = requests[1]!.messages.find((m) => m.role === "tool" && m.toolCallId === "c_manual");
    expect(manualMsg?.content).toContain("act_element");
    expect(manualMsg?.content).toContain("windowId");

    // Turn 2: desktop-control tools + linked computer-use Skill body BOTH appeared without extra load_skill turn!
    const turn2Names = requests[1]!.tools.map((t) => t.name);
    expect(turn2Names.slice(0, turn1Names.length)).toEqual(turn1Names);
    expect(turn2Names).toContain("computer_use");
    expect(requests[1]!.messages.some((m) => m.role === "user" && m.content.includes("<active-skill"))).toBe(true);
    expect(fixture.computerExecute).toHaveBeenCalledOnce();
  });

  it("bridges reverse linkage (load_skill -> desktop-control) and direct deferred calls (auto-bridge)", async () => {
    const requests: CompleteTurnInput[] = [];
    let turn = 0;
    const fixture = await setupRuntimeFixture({
      model: {
        completeTurn: (input) => {
          requests.push(input);
          turn += 1;
          if (turn === 1) {
            const cuSkillId = fixture.skillRuntime.getCatalog({ projectId: fixture.project.id }).find((s) => s.name === "computer-use")!.id;
            return Promise.resolve(toolCallResult(
              { id: "c_skill", name: "load_skill", arguments: JSON.stringify({ skillId: cuSkillId }) },
              { id: "c_office", name: "office_read_document", arguments: JSON.stringify({ path: "report.docx" }) },
            ));
          }
          return Promise.resolve(finalStopResult);
        },
      },
    });

    const finished = await sendAndWait(fixture.runtime, fixture.conversation.id, "加载桌面技能并读取报告");
    expect(finished.status).toBe("completed");
    expect(requests[0]!.tools.some((t) => t.name === "computer_use")).toBe(false);
    const turn2Names = requests[1]!.tools.map((t) => t.name);
    expect(turn2Names).toContain("computer_use");
    expect(turn2Names).toContain("office_read_document");
    expect(turn2Names).toContain("office_write_document");
  });

  it("normalizes weak-model inputs across core edits, MCP, code plugins, ENOENT hints, and trips circuit breaker on 3rd validation failure", async () => {
    const requests: CompleteTurnInput[] = [];
    let turn = 0;
    const onMcpCall = vi.fn(() => ({ hits: 1 }));
    const onCodeToolCall = vi.fn(() => ({ value: 42 }));

    const fixture = await setupRuntimeFixture({
      onCodeToolCall,
      onMcpCall,
      model: {
        completeTurn: (input) => {
          requests.push(input);
          turn += 1;
          if (turn === 1) {
            // Weak model aliases + malformed JSON + multi-edit replace_in_file + ENOENT nearby file lookup.
            return Promise.resolve(toolCallResult(
              {
                id: "c_multi_edit",
                name: "replace_in_file",
                arguments: JSON.stringify({
                  path: "src/app.ts",
                  edits: [
                    { newText: "export const a = 10;", oldText: "export const a = 1;" },
                    { newText: "export const b = 20;", oldText: "export const b = 1;" },
                  ],
                }),
              },
              {
                id: "c_enoent",
                name: "read_file",
                arguments: "{file_path: 'src/appp.ts', line_count: '10'}",
              },
              {
                id: "c_mcp",
                name: "mcp__github__search_code",
                arguments: JSON.stringify({ query: "router", limit: "5", extraNoise: null }),
              },
              {
                id: "c_ext",
                name: "ext__demo_pack__query_metrics",
                arguments: "{'metric':'latency','days':'7'}",
              },
              {
                id: "c_bad_1",
                name: "search_text",
                arguments: JSON.stringify({ wrongParam: 1 }),
              },
            ));
          }
          if (turn === 2) {
            return Promise.resolve(toolCallResult(
              { id: "c_bad_2", name: "search_text", arguments: JSON.stringify({ q: "   " }) },
            ));
          }
          if (turn === 3) {
            return Promise.resolve(toolCallResult(
              { id: "c_bad_3", name: "search_text", arguments: JSON.stringify({ bad: true }) },
            ));
          }
          if (turn === 4) {
            // Subsequent valid call succeeds and resets failure counter!
            return Promise.resolve(toolCallResult(
              { id: "c_ok", name: "search_text", arguments: JSON.stringify({ query: "export" }) },
            ));
          }
          return Promise.resolve(finalStopResult);
        },
      },
    });

    const finished = await sendAndWait(fixture.runtime, fixture.conversation.id, "验证容错和防死循环");
    expect(finished.status).toBe("completed");
    expect(turn).toBe(5);

    const editedContent = await readFile(path.join(fixture.workspaceRoot, "src", "app.ts"), "utf8");
    expect(editedContent).toBe("export const a = 10;\nexport const b = 20;\n");

    expect(onMcpCall).toHaveBeenCalledWith("github", "search_code", { limit: 5, query: "router" });
    expect(onCodeToolCall).toHaveBeenCalledWith({ days: 7, metric: "latency" });

    const enoentMsg = requests[1]!.messages.find((m) => m.role === "tool" && m.toolCallId === "c_enoent");
    expect(enoentMsg?.content).toContain("app.ts");

    const bad1 = JSON.parse(requests[1]!.messages.find((m) => m.role === "tool" && m.toolCallId === "c_bad_1")!.content) as Record<string, unknown>;
    expect((bad1.recovery as { retryable: boolean }).retryable).toBe(true);
    expect((bad1.guidance as { manual?: string })?.manual).toBeUndefined();

    const bad2 = JSON.parse(requests[2]!.messages.find((m) => m.role === "tool" && m.toolCallId === "c_bad_2")!.content) as Record<string, unknown>;
    expect((bad2.recovery as { retryable: boolean }).retryable).toBe(true);
    expect((bad2.guidance as { manual?: string }).manual).toContain("# 工具手册：search_text");

    const bad3 = JSON.parse(requests[3]!.messages.find((m) => m.role === "tool" && m.toolCallId === "c_bad_3")!.content) as Record<string, unknown>;
    expect((bad3.recovery as { retryable: boolean; suggestedAction?: string }).retryable).toBe(false);
    expect((bad3.recovery as { suggestedAction?: string }).suggestedAction).toContain("熔断");

    const recovered = JSON.parse(requests[4]!.messages.find((m) => m.role === "tool" && m.toolCallId === "c_ok")!.content) as Record<string, unknown>;
    expect(recovered.ok).toBe(true);
  });

  it("summarizes direct MCP tools during activate_toolkit while skipping redundant meta wrappers", () => {
    const pluginDescriptors = [
      {
        summary: "MCP stdio filesystem",
        title: "MCP: Demo",
        toolNames: ["mcp_list_tools", "mcp_call_tool", "mcp__demo__read_doc", "mcp__demo__search_docs"],
        toolkitId: "mcp:demo",
      },
    ];
    const definitions: ModelToolDefinition[] = [
      { description: "List tools", name: "mcp_list_tools", parameters: { properties: {}, type: "object" } },
      { description: "Call tool", name: "mcp_call_tool", parameters: { properties: {}, type: "object" } },
      { description: "Read full doc", name: "mcp__demo__read_doc", parameters: { properties: {}, type: "object" } },
      { description: "Search docs by keyword", name: "mcp__demo__search_docs", parameters: { properties: {}, type: "object" } },
    ];
    const previews = summarizeActivatedToolkitTools(definitions, pluginDescriptors, ["mcp:demo"]);
    expect(previews.map((item) => item.name)).toEqual(["mcp__demo__read_doc", "mcp__demo__search_docs"]);
  });

  it("auto-warms uncached MCP tools during activate_toolkit so Turn 2 advertises direct tools without mcp_list_tools", async () => {
    const requests: CompleteTurnInput[] = [];
    let turn = 0;
    const onMcpCall = vi.fn(() => ({ hits: 3 }));
    const fixture = await setupRuntimeFixture({
      mcpToolCount: 3,
      onMcpCall,
      unwarmedMcp: true,
      model: {
        completeTurn: (input) => {
          requests.push(input);
          turn += 1;
          if (turn === 1) {
            return Promise.resolve(toolCallResult({
              id: "act-github",
              name: "activate_toolkit",
              arguments: JSON.stringify({ toolkits: ["mcp:github"] }),
            }));
          }
          if (turn === 2) {
            return Promise.resolve(toolCallResult({
              id: "call-direct",
              name: "mcp__github__search_code",
              arguments: JSON.stringify({ query: "batch" }),
            }));
          }
          return Promise.resolve(finalStopResult);
        },
      },
    });

    const finished = await sendAndWait(fixture.runtime, fixture.conversation.id, "直接搜索 GitHub 代码");
    expect(finished.status).toBe("completed");
    expect(turn).toBe(3);
    const activateMsg = requests[1]!.messages.find((m) => m.role === "tool" && m.toolCallId === "act-github");
    const parsedAct = JSON.parse(activateMsg!.content) as { value: { activatedTools: Array<{ name: string }> } };
    expect(parsedAct.value.activatedTools.map((t) => t.name)).toContain("mcp__github__search_code");
    expect(requests[1]!.tools.map((t) => t.name)).toContain("mcp__github__search_code");
    expect(onMcpCall).toHaveBeenCalledWith("github", "search_code", { query: "batch" });
  });
});
