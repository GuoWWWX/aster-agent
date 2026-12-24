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
import { adaptChatGptPlanRequest } from "../model/chatgpt-plan-fetch.js";
import { requestFingerprint } from "../model/request-fingerprint.js";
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
import { ThreadLog } from "../storage/thread-log.js";
import { createVoiceCallToolPlugin } from "../voice/voice-call-tool.js";
import type { VoiceRuntimeController } from "../voice/voice-runtime-controller.js";
import { activationInput } from "./deferred-tool-catalog.js";
import { ProjectToolRegistry } from "./project-tool-registry.js";
import {
  compareDeferredTools,
  MAX_CATALOG_PROMPT_CHARS,
  resolveDeferredToolCall,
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

  const exportMetrics = vi.fn(() => Promise.resolve({ exported: true }));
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
      execute: exportMetrics,
      localName: "export_metrics",
      parameters: { properties: { target: { type: "string" } }, type: "object" },
      permissionCategory: "write",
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
      supported: true,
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
    isCallToolAvailable: () => true,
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

  return { computerExecute, exportMetrics, officeService, toolPlugins };
}

async function setupRuntimeFixture(options: {
  model: ModelProviderAdapter;
  recordLog?: boolean;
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

  const historyRoot = path.join(root, "conversations");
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
    options.recordLog ? new ThreadLog(historyRoot) : null,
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
    historyRoot,
    conversation,
    database,
    project,
    runtime,
    skillRuntime,
    workspaceRoot,
  };
}

describe("ToolDisclosureManager & weak-model resilience", () => {
  it("only links skills for the tools that need them, even on reuse or direct execution", () => {
    const manager = new ToolDisclosureManager();
    const independent = ["list_background_commands", "read_external_file", "present_html"];
    const options = {
      allDefinitions: ["activate_toolkit", "get_tool_manual", ...independent, "generate_images", "create_skill"]
        .map(name => ({ name, description: name, parameters: { type: "object" } })),
      conversationId: "mixed", pluginDescriptors: [], role: "conversation" as const,
    };
    const select = () => manager.selectAdvertisedTools(options);
    const activeSkills = () => select().activeToolkits.flatMap(kit => kit.linkedSkillIds ?? []);
    const activate = (...toolkitIds: string[]) => manager.activateToolkits({ ...options, toolkitIds });
    const initial = select();
    expect(activate(...independent).linkedSkillIds).toEqual([]);
    expect(select().activeToolkits.map(kit => kit.toolkitId)).toEqual(["workspace-ops", "headless-browser"]);
    for (const toolName of independent) manager.recordToolUse({ ...options, rawArguments: "{}", toolName });
    expect(activeSkills()).toEqual([]);
    expect(activate("create_skill", "generate_images").linkedSkillIds).toEqual(["skill-creator", "imagegen"]);
    expect(activate("PRESENT_HTML").linkedSkillIds).toEqual([]);
    expect(activeSkills()).toEqual(["skill-creator", "imagegen"]);
    expect(select().advertised).toEqual(initial.advertised);
    manager.deactivateToolkits(options.conversationId, ["workspace-ops", "headless-browser", "media-visual"]);
    manager.recordToolUse({ ...options, rawArguments: "{}", toolName: "list_background_commands" });
    expect(activeSkills()).toEqual([]);
    expect(activate("workspace-ops").linkedSkillIds).toEqual(["skill-creator"]);
  });

  it("keeps native definitions identical across activation, reuse, deactivation and the former 32-tool threshold", () => {
    const manager = new ToolDisclosureManager();
    const originalNames = [
      "activate_toolkit", "apply_patch", "close_task_list", "delete_file", "find_files", "get_tool_manual", "load_skill",
      "read_command_output", "read_file", "read_skill_reference", "replace_in_file", "request_user_input", "run_command",
      "search_text", "stop_command", "update_task_list", "wait_for_user_input", "web_search", "write_file",
    ];
    const extraMcpA = Array.from({ length: 8 }, (_, idx) => `mcp__a__t${idx}`);
    const extraMcpB = Array.from({ length: 8 }, (_, idx) => `mcp__b__t${idx}`);
    const allDefinitions: ModelToolDefinition[] = [
      ...originalNames,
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
    const coreNames = ["activate_toolkit", "apply_patch", "find_files", "get_tool_manual", "load_skill",
      "read_command_output", "read_file", "request_user_input", "run_command", "search_text", "update_task_list", "write_file"];
    expect(turn1.coreCount).toBe(coreNames.length);
    expect(turn1.advertised.length).toBeLessThanOrEqual(20);
    const options = { allDefinitions, conversationId: "conv-1", pluginDescriptors, role: "conversation" as const };
    const catalog = manager.buildCatalogPrompt(turn1);
    const names = [...coreNames].sort((a, b) => a.localeCompare(b));
    expect(turn1.advertised.map(t => t.name)).toEqual([...names, "call_tool"]);
    const activate = (toolkitIds: string[]) => manager.activateToolkits({ ...options, toolkitIds });
    expect(activate(["computer_use", "mcp:a"]).activated).toEqual(["desktop-control", "mcp:a"]);
    expect(activate(["desktop-control", "browser-automation"]).alreadyActive).toEqual(["desktop-control"]);
    activate(["mcp:b"]);
    manager.recordToolUse({ ...options, toolName: "computer_use", rawArguments: "{}" });
    const active = manager.selectAdvertisedTools(options);
    expect(active.activeToolkits.map(kit => kit.toolkitId)).toEqual(["desktop-control", "mcp:a", "browser-automation", "mcp:b"]);
    expect(active.advertised).toEqual(turn1.advertised);
    expect(manager.buildCatalogPrompt(active)).toEqual(catalog);
    expect(manager.deactivateToolkits("conv-1", ["mcp:a"])).toEqual(["mcp:a"]);
    const after = manager.selectAdvertisedTools(options);
    expect(after.advertised).toEqual(turn1.advertised);
    expect(manager.buildCatalogPrompt(after)).toEqual(catalog);
    expect(manager.selectAdvertisedTools({ ...options, conversationId: "conv-2" }).activeToolkits).toEqual([]);
  });

  it("accepts legacy calls but never combines two lists or exceeds the activation limit", () => {
    const names = ["office_read_document"];
    expect(activationInput.parse({ toolNames: names })).toEqual(activationInput.parse({ toolkits: names }));
    expect(activationInput.parse({ deactivate: ["office-documents"] }).toolkits).toEqual([]);
    expect(activationInput.safeParse({ toolNames: names, toolkits: names }).success).toBe(false);
    expect(activationInput.safeParse({ toolNames: [] }).success).toBe(false);
    expect(activationInput.safeParse({ toolNames: Array(9).fill("read_app_manual") }).success).toBe(false);
  });

  it("keeps discovery IDs only for omitted tools in ordinary groups", () => {
    const manager = new ToolDisclosureManager();
    const names = Array.from({ length: 150 }, (_, i) => `ext__demo__query_${i}`);
    const catalog = manager.buildCatalogPrompt(manager.selectAdvertisedTools({
      conversationId: "truncated", role: "conversation",
      allDefinitions: ["get_tool_manual", "activate_toolkit", ...names]
        .map(name => ({ name, description: "Query", parameters: { type: "object" } })),
      pluginDescriptors: [{ toolkitId: "plugin:demo", title: "Demo", summary: "tools", toolNames: names }],
    }))!;
    expect(catalog.length).toBeLessThanOrEqual(MAX_CATALOG_PROMPT_CHARS);
    expect(catalog).toContain("[plugin:demo] …");
    expect(catalog).toContain(names[0]);
    expect(catalog).not.toContain(names.at(-1));
  });

  it("keeps the catalog bounded, filters unavailable tools and freezes newly discovered MCP names per conversation", () => {
    const manager = new ToolDisclosureManager();
    const render = (conversationId: string, names: string[]) => {
      const allDefinitions = ["activate_toolkit", "get_tool_manual", "mcp_list_tools", ...names]
        .map(name => ({ name, description: "search records\nby keyword", parameters: { type: "object" } }));
      return manager.buildCatalogPrompt(manager.selectAdvertisedTools({
        conversationId, role: "conversation", allDefinitions,
        pluginDescriptors: [{ toolkitId: "mcp:one", title: "Demo", summary: "tools",
          toolNames: ["mcp_list_tools", "mcp__one__unavailable", ...names] }],
      }))!;
    };
    const first = render("one", ["mcp__one__search"]);
    expect(first).toContain("mcp__one__search search records by keyword");
    expect(first).not.toContain("mcp__one__unavailable");
    expect(render("one", ["mcp__one__search", "mcp__one__later"])).toBe(first);
    expect(render("one", [])).not.toContain("mcp__one__search");
    expect(render("two", ["mcp__one__later"])).toContain("mcp__one__later");
    const many = Array.from({ length: 300 }, (_, i) => `mcp__one__item_${i}`);
    const bounded = render("many", many);
    expect(bounded.length).toBeLessThanOrEqual(MAX_CATALOG_PROMPT_CHARS);
    expect(bounded).toContain("[mcp:one]");
    expect(bounded).toContain("mcp__one__item_0");
    expect(bounded).not.toContain("mcp__one__item_299");
    expect(render("many", [...many, "mcp__one__later"])).toBe(bounded);
  });

  it("keeps the first turn within the native budget and loads linked skills on activation", async () => {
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
              { id: "c_start", name: "call_tool", arguments: '{"tool":"computer_use","arguments":{"action":"start"}}' },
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
    expect(turn1Names.length).toBeLessThanOrEqual(20);
    expect(turn1Names).toContain("call_tool");
    expect(turn1Names).toContain("run_command");
    expect(turn1Names).not.toContain("terminal_control");
    expect(turn1Names).not.toContain("list_project_operations");
    expect(turn1Names).not.toContain("wait_for_project_operation");
    expect(turn1Names).toContain("read_file");
    expect(turn1Names).toContain("activate_toolkit");
    expect(turn1Names).toContain("get_tool_manual");
    expect(turn1Names).not.toContain("computer_use");
    expect(turn1Names).not.toContain("office_read_document");
    expect(turn1Names).not.toContain("mcp__github__search_code");
    expect(turn1Names).not.toContain("ext__demo_pack__query_metrics");

    const systemPrompt = requests[0]!.messages.find((m) => m.role === "system")?.content ?? "";
    expect(systemPrompt).toContain("## 按需工具");
    expect(systemPrompt).toContain("read_app_manual 查阅 Aster");
    expect(systemPrompt).toContain("terminal_control 交互 SSH、REPL、持久终端");
    expect(systemPrompt).toContain("computer_use");
    expect(systemPrompt).toContain("mcp:github");
    expect(systemPrompt).not.toMatch(/\[(?:desktop-control|office-documents|app-manual|plugin:demo\.pack)\]/u);

    // Turn 1 get_tool_manual returned act_element guidance even before activation.
    const manualMsg = requests[1]!.messages.find((m) => m.role === "tool" && m.toolCallId === "c_manual");
    expect(manualMsg?.content).toContain("act_element");
    expect(manualMsg?.content).toContain("windowId");

    expect(requests[1]!.tools).toEqual(requests[0]!.tools);
    expect(requests[1]!.messages.find(m => m.toolCallId === "c_act")?.content).toContain("computer_use");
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
    expect(requests[1]!.tools).toEqual(requests[0]!.tools);
    expect(fixture.database.listTimeline(fixture.conversation.id)).toContainEqual(expect.objectContaining({
      kind: "tool", name: "office_read_document", status: "completed",
    }));
  });

  it("rejects ambiguous comparison inputs and incompatible activation operations", () => {
    const toolNames = ["office_write_document", "office_edit_document"];
    for (const input of [
      { toolNames: ["office_write_document"] },
      { toolNames: ["read_app_manual", " read_app_manual "] },
      { toolNames: Array.from({ length: 9 }, (_, i) => `tool_${i}`) },
      { toolNames, deactivate: ["office-documents"] },
      { toolkits: toolNames },
    ]) {
      expect(activationInput.safeParse({ ...input, compareOnly: true }).success).toBe(false);
    }
  });

  it("compares full descriptions without activating tools or skills, then permits a direct first use", async () => {
    const requests: CompleteTurnInput[] = [];
    const toolNames = ["office_write_document", "office_edit_document"];
    const sequence = [
      toolCallResult({ id: "compare", name: "activate_toolkit",
        arguments: JSON.stringify({ toolNames, compareOnly: true }) }),
      finalStopResult,
      toolCallResult({ id: "direct", name: "call_tool",
        arguments: JSON.stringify({ tool: "read_app_manual", arguments: { topic: "themes" } }) }),
    ];
    const f = await setupRuntimeFixture({ model: {
      completeTurn: input => {
        requests.push(input);
        return Promise.resolve(sequence.shift() ?? finalStopResult);
      },
    } });
    expect((await sendAndWait(f.runtime, f.conversation.id, "比较写入和局部编辑的用途")).status).toBe("completed");
    const result = requests[1]!.messages.find(item => item.toolCallId === "compare")!;
    expect(result.role).toBe("tool");
    const definitions = createOfficeToolPlugin(f.officeService).getDefinitions({ projectId: f.project.id });
    const candidates = toolNames.map(name => ({
      name, description: definitions.find(tool => tool.name === name)!.description,
    }));
    expect(JSON.parse(result.content)).toEqual({ ok: true, value: { candidates } });
    expect((await sendAndWait(f.runtime, f.conversation.id, "直接查手册")).status).toBe("completed");
    expect(requests).toHaveLength(4);
    expect(requests[3]!.messages.find(m => m.toolCallId === "direct")?.content).toContain("contributions.themes");
    for (const request of requests) {
      expect(request.tools).toEqual(requests[0]!.tools);
      expect(request.messages[0]).toEqual(requests[0]!.messages[0]);
      expect(request.messages.some(m => m.content.includes("<active-skill"))).toBe(false);
    }
  });

  it("loads the named tools and linked skill in one turn, then uses their original handlers", async () => {
    const requests: CompleteTurnInput[] = [];
    const onOfficeRead = vi.fn(() => ({ format: "docx", path: "report.docx", text: "hello" }));
    const office = "office_read_document";
    const plugin = "ext__demo_pack__query_metrics";
    const sequence = [
      toolCallResult({ id: "load", name: "activate_toolkit",
        arguments: JSON.stringify({ toolNames: [office, plugin, office] }) }),
      toolCallResult({ id: "read", name: "call_tool",
        arguments: JSON.stringify({ tool: office, arguments: { path: "report.docx" } }) }),
    ];
    const f = await setupRuntimeFixture({ onOfficeRead, recordLog: true, model: {
      completeTurn: input => {
        requests.push(input);
        return Promise.resolve(sequence.shift() ?? finalStopResult);
      },
    } });
    expect((await sendAndWait(f.runtime, f.conversation.id, "读取文档并准备查询指标")).status).toBe("completed");
    expect(requests).toHaveLength(3);
    const first = requests[0]!;
    const activation = first.tools.find(t => t.name === "activate_toolkit")!;
    expect(activation.parameters).toHaveProperty("properties.toolNames.maxItems", 8);
    expect(activation.parameters).not.toHaveProperty("properties.toolkits");
    const catalog = first.messages[0]!.content.split("## 按需工具").at(-1)!;
    expect(catalog).toContain("activate_toolkit({toolNames:");
    expect(catalog).toMatch(/office_read_document[^\n]*读取/u);
    expect(catalog).toMatch(/ext__demo_pack__query_metrics[^\n]*Query project metrics/u);
    expect(catalog).toMatch(/mcp__github__search_code[^\n]*GitHub tool 1/u);
    expect(catalog).not.toContain("Metric name");
    const loaded = requests[1]!.messages.find(m => m.toolCallId === "load")!;
    const result = JSON.parse(loaded.content) as { value: { activatedTools: ModelToolDefinition[] } };
    expect(result.value.activatedTools.map(t => t.name)).toEqual([office, plugin]);
    expect(result.value.activatedTools[0]!.parameters).toHaveProperty("properties.path");
    expect(result.value.activatedTools[1]!.parameters).toMatchObject({ required: ["metric"] });
    expect(requests[1]!.messages.some(m => m.content.includes("<active-skill"))).toBe(true);
    expect(onOfficeRead).toHaveBeenCalledOnce();
    expect(requests[2]!.tools).toEqual(first.tools);
    expect(requests[2]!.messages[0]).toEqual(first.messages[0]);

    sequence.push(toolCallResult({ id: "reuse", name: "call_tool",
      arguments: JSON.stringify({ tool: office, arguments: { path: "next.docx" } }) }));
    expect((await sendAndWait(f.runtime, f.conversation.id, "再读取另一份文档")).status).toBe("completed");
    expect(requests).toHaveLength(5);
    expect(requests[3]!.messages.filter(m => m.toolCallId === "load")).toMatchObject([
      { role: "tool", content: loaded.content },
    ]);
    expect(requests[3]!.tools).toEqual(first.tools);
    expect(onOfficeRead).toHaveBeenCalledTimes(2);
    const refs = new ThreadLog(f.historyRoot).readSkillSnapshots(f.conversation.id);
    expect(refs).toHaveLength(1);
    expect(loaded.content).not.toContain(refs[0]!.contentHash);
    expect(f.skillRuntime.restoreActiveSkills(refs, { projectId: f.project.id }, 12_000)).toEqual(refs);
  });

  it("keeps native schemas fixed and routes a deferred plugin with its real name and original call ID", async () => {
    const requests: CompleteTurnInput[] = [];
    const onCodeToolCall = vi.fn(() => ({ value: 42 }));
    const name = "ext__demo_pack__query_metrics";
    const sequence = [
      toolCallResult({ id: "activate", name: "activate_toolkit", arguments: '{"toolkits":["plugin:demo.pack"]}' }),
      toolCallResult({ id: "manual", name: "get_tool_manual", arguments: JSON.stringify({ toolName: name }) }),
      toolCallResult({ id: "metrics", name: "call_tool",
        arguments: JSON.stringify({ tool: name, arguments: { metric: "latency", days: "7" } }) }),
      toolCallResult({ id: "deactivate", name: "activate_toolkit", arguments: '{"deactivate":["plugin:demo.pack"]}' }),
    ];
    const f = await setupRuntimeFixture({
      onCodeToolCall,
      model: {
        completeTurn: input => {
          requests.push(input);
          return Promise.resolve(sequence.shift() ?? finalStopResult);
        },
      },
    });
    expect((await sendAndWait(f.runtime, f.conversation.id, "查询指标")).status).toBe("completed");
    expect(requests).toHaveLength(5);
    const first = requests[0]!;
    expect(first.tools.map(t => t.name)).toContain("call_tool");
    expect(first.tools.map(t => t.name)).not.toContain(name);
    const fingerprints = requests.map(request => {
      expect(request.tools).toEqual(first.tools);
      expect(request.messages[0]).toEqual(first.messages[0]);
      const wire = adaptChatGptPlanRequest(JSON.stringify({
        input: request.messages.map(({ role, content }) => ({ role, content })),
        tools: request.tools.map(t => ({ ...t, type: "function" })),
        prompt_cache_key: request.cacheKey,
      }));
      const fp = requestFingerprint(JSON.stringify(wire))!;
      return [fp.toolsHash, fp.systemHash, fp.settingsHash, fp.messageHashes[0]];
    });
    expect(new Set(fingerprints.map(fp => fp.join("/"))).size).toBe(1);
    const messages = requests.at(-1)!.messages;
    const manual = messages.find(item => item.toolCallId === "manual")!;
    expect(JSON.parse(manual.content)).toMatchObject({ value: {
      toolName: name, parameters: { required: ["metric"], properties: { days: { minimum: 1 } } },
    } });
    expect(onCodeToolCall).toHaveBeenCalledExactlyOnceWith({ metric: "latency", days: 7 });
    expect(messages.flatMap(item => item.toolCalls).find(call => call.id === "metrics")?.name).toBe("call_tool");
    expect(messages.filter(item => item.toolCallId === "metrics")).toHaveLength(1);
    expect(f.database.listTimeline(f.conversation.id)).toContainEqual(expect.objectContaining({
      kind: "tool", name, status: "completed",
    }));
  });

  it("limits call_tool to authorized deferred names and leaves native calls and provider arguments intact", () => {
    const available = ["get_tool_manual", "read_file", "create_skill"].map(name => ({
      name, description: name, parameters: { type: "object" },
    }));
    const selection = new ToolDisclosureManager().selectAdvertisedTools({
      allDefinitions: available, conversationId: "test", role: "conversation", pluginDescriptors: [],
    });
    const tools = { available, advertised: selection.advertised };
    const request = (tool: string) => ({ id: "original", name: "call_tool",
      arguments: JSON.stringify({ tool, arguments: { nested: { items: ["a", 2, true, null] } } }) });
    const call = request("create_skill");
    expect(resolveDeferredToolCall(call, tools)).toEqual({ id: "original", name: "create_skill",
      arguments: '{"nested":{"items":["a",2,true,null]}}' });
    expect(call).toEqual(request("create_skill"));
    for (const target of ["call_tool", "get_tool_manual", "read_file", "run_command", "unregistered"]) {
      expect(() => resolveDeferredToolCall(request(target), tools)).toThrow();
      expect(() => compareDeferredTools(["create_skill", target], tools)).toThrow();
    }
    expect(() => resolveDeferredToolCall(call, { advertised: [], available })).toThrow();
    expect(() => resolveDeferredToolCall(call, { ...tools, available: available.slice(0, 2) })).toThrow();
    expect(() => resolveDeferredToolCall({ ...call, arguments: '{"tool":"create_skill","arguments":[]}' }, tools)).toThrow();
  });

  it.each(["allow", "deny", "read_only"] as const)("applies the real plugin permission for call_tool (%s)", async decision => {
    const target = "ext__demo_pack__export_metrics";
    let turn = 0;
    const fixture = await setupRuntimeFixture({
      model: { completeTurn: () => Promise.resolve(++turn === 1 ? toolCallResult({
        id: "export", name: "call_tool", arguments: JSON.stringify({ tool: target, arguments: { target: "report" } }),
      }) : finalStopResult) },
    });
    const approvals: string[] = [];
    const finished = await new Promise<string>(resolve => {
      fixture.runtime.sendMessage({
        content: "导出指标", conversationId: fixture.conversation.id,
        permissionMode: decision === "read_only" ? "read_only" : "request_approval",
      }, event => {
        if (event.type === "tool.approval_requested") {
          approvals.push(event.tool.name);
          fixture.runtime.approveToolChange({ approved: decision === "allow", runId: event.runId, toolId: event.tool.id });
        }
        if (event.type === "run.finished") resolve(event.status);
      });
    });
    expect(finished).toBe("completed");
    expect(approvals).toEqual(decision === "read_only" ? [] : [target]);
    expect(fixture.exportMetrics).toHaveBeenCalledTimes(decision === "allow" ? 1 : 0);
    expect(fixture.database.listTimeline(fixture.conversation.id)).toContainEqual(expect.objectContaining({
      kind: "tool", name: target, arguments: '{"target":"report"}',
    }));
  });

  it.each(["allow", "deny", "read_only"] as const)("checks permissions for direct deferred edits (%s)", async decision => {
    const requests: CompleteTurnInput[] = [];
    const args = { path: "src/app.ts", oldText: "a = 1", newText: "a = 7" };
    const f = await setupRuntimeFixture({ model: { completeTurn: input => {
      requests.push(input);
      return Promise.resolve(requests.length === 1 ? toolCallResult({
        id: "edit", name: "call_tool", arguments: JSON.stringify({ tool: "replace_in_file", arguments: args }),
      }) : finalStopResult);
    } } });
    const approvals: string[] = [];
    const status = await new Promise<string>(resolve => {
      f.runtime.sendMessage({ content: "调整变量", conversationId: f.conversation.id,
        permissionMode: decision === "read_only" ? "read_only" : "request_approval" }, event => {
        if (event.type === "tool.approval_requested") {
          approvals.push(event.tool.name);
          f.runtime.approveToolChange({ approved: decision === "allow", runId: event.runId, toolId: event.tool.id });
        }
        if (event.type === "run.finished") resolve(event.status);
      });
    });
    expect(status).toBe("completed");
    expect(approvals).toEqual(decision === "read_only" ? [] : ["replace_in_file"]);
    expect(await readFile(path.join(f.workspaceRoot, args.path), "utf8")).toContain(decision === "allow" ? "a = 7" : "a = 1");
    expect(requests[0]?.tools.map(tool => tool.name)).not.toContain("replace_in_file");
    expect(requests[1]?.messages.some(item => item.toolCallId === "edit")).toBe(true);
    expect(requests[1]?.messages.flatMap(item => item.toolCalls)).toContainEqual(expect.objectContaining({ id: "edit", name: "call_tool" }));
  });

  it("reports invalid dispatches per call without blocking other calls in a batch", async () => {
    const requests: CompleteTurnInput[] = [];
    const onCodeToolCall = vi.fn(() => ({ value: 42 }));
    const target = "ext__demo_pack__query_metrics";
    const f = await setupRuntimeFixture({ onCodeToolCall, model: {
      completeTurn: input => {
        requests.push(input);
        if (requests.length > 1) return Promise.resolve(finalStopResult);
        return Promise.resolve(toolCallResult(
          { id: "missing", name: "call_tool", arguments: '{"tool":"no_such_tool","arguments":{}}' },
          { id: "bad", name: "call_tool", arguments: JSON.stringify({ tool: target, arguments: { days: -1 } }) },
          { id: "valid", name: "call_tool", arguments: JSON.stringify({ tool: target, arguments: { metric: "valid" } }) },
        ));
      },
    } });
    expect((await sendAndWait(f.runtime, f.conversation.id, "校验指标")).status).toBe("completed");
    const replies = requests[1]!.messages.filter(m => m.role === "tool");
    expect(replies.map(m => m.toolCallId)).toEqual(["missing", "bad", "valid"]);
    expect(replies.map(m => (JSON.parse(m.content) as { ok: boolean }).ok)).toEqual([false, false, true]);
    expect(onCodeToolCall).toHaveBeenCalledExactlyOnceWith({ metric: "valid" });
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
    expect(previews.some(item => "parameters" in item)).toBe(false);
    const picked = summarizeActivatedToolkitTools(definitions, pluginDescriptors, ["mcp__demo__search_docs"]);
    expect(picked).toEqual([definitions[3]]);
    expect(summarizeActivatedToolkitTools(definitions, pluginDescriptors, ["read_file", "unknown"])).toEqual([]);
  });

  it.each([
    { toolkits: ["mcp:github"] },
    { toolNames: ["[mcp:github]"] },
  ])("warms MCP tools from %j without changing the native prefix or needing mcp_list_tools", async inputArgs => {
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
              arguments: JSON.stringify(inputArgs),
            }));
          }
          if (turn === 2) {
            return Promise.resolve(toolCallResult({
              id: "call-direct",
              name: "call_tool",
              arguments: JSON.stringify({ tool: "mcp__github__search_code", arguments: { query: "batch" } }),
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
    expect(requests[1]!.tools).toEqual(requests[0]!.tools);
    expect(requests[2]!.tools).toEqual(requests[0]!.tools);
    expect(requests[1]!.messages[0]).toEqual(requests[0]!.messages[0]);
    await sendAndWait(fixture.runtime, fixture.conversation.id, "继续使用已发现的工具");
    expect(requests[3]!.tools).toEqual(requests[0]!.tools);
    expect(requests[3]!.messages[0]).toEqual(requests[0]!.messages[0]);
    expect(requests[3]!.messages.some(m => m.toolCallId === "act-github" && m.content.includes("mcp__github__search_code"))).toBe(true);
    expect(onMcpCall).toHaveBeenCalledWith("github", "search_code", { query: "batch" });
  });
});
