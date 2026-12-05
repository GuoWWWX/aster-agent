import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import type { ConversationRunEvent } from "@agent/protocol";
import { afterEach, describe, expect, it, vi } from "vitest";
import { AgentRuntime } from "../../agent/agent-runtime.js";
import type { CompleteTurnInput, ModelProviderAdapter, ModelTurnResult } from "../../model/model-contracts.js";
import { ProjectRegistry } from "../../projects/project-registry.js";
import { IntegrationConfigurationStore } from "../../settings/integration-configuration-store.js";
import { SettingsJsoncFile } from "../../settings/settings-jsonc-file.js";
import { AgentDatabase } from "../../storage/agent-database.js";
import { ProjectToolRegistry } from "../../tools/project-tool-registry.js";
import { createBuiltinToolPlugins } from "../builtin-tool-plugins.js";
import { createMcpToolPlugin } from "../mcp-tool-plugin.js";
import { McpToolRuntime } from "../mcp-tool-runtime.js";
import { PluginCatalog } from "../plugin-catalog.js";
import { createToolPluginIndex, toToolHandler } from "../tool-plugin.js";
import { createAppManualToolPlugin } from "./app-manual-tool-plugin.js";
import { APP_MANUAL_TOPICS } from "./manual-catalog.js";

const temporaryDirectories: string[] = [];

afterEach(async () => {
  await Promise.all(
    temporaryDirectories.splice(0).map((dir) => rm(dir, { force: true, recursive: true })),
  );
});

function createRuntimeToolContext() {
  return {
    configuration: {
      apiFormat: "openai-chat-completions" as const,
      apiKey: "test-key",
      baseUrl: "https://example.test/v1",
      modelId: "test-model",
      reasoningOptions: [],
    },
    contextCompressionConfiguration: { mode: "percentage" as const, percentageThreshold: 80, tokenThreshold: 0 },
    conversationId: "conv-manual",
    emit: () => {},
    onTaskListChanged: () => {},
    operationOwner: { conversationId: "conv-manual", conversationTitle: "Manual Test", runId: "run-1" },
    permissionMode: "read_only" as const,
    projectId: undefined,
    providerId: undefined,
    reasoning: undefined,
    runId: "run-1",
    signal: new AbortController().signal,
  };
}

async function createSamplePluginCatalog(): Promise<PluginCatalog> {
  const root = await mkdtemp(path.join(os.tmpdir(), "aster-manual-catalog-"));
  temporaryDirectories.push(root);
  const settings = new SettingsJsoncFile(path.join(root, "settings.jsonc"));
  const pluginsRoot = path.join(root, "plugins");
  await mkdir(path.join(pluginsRoot, "nord-theme"), { recursive: true });
  await mkdir(path.join(pluginsRoot, "disabled-pack"), { recursive: true });

  await writeFile(
    path.join(pluginsRoot, "nord-theme", "plugin.json"),
    JSON.stringify({
      contributions: {
        themes: [
          {
            baseAppearance: "dark",
            id: "nord.dark",
            name: "Nord Dark",
            tokens: {
              "--app-background": "#2e3440",
            },
          },
        ],
      },
      description: "Clean Arctic north-bluish color palette theme for Aster.",
      id: "community.nord-theme",
      manifestVersion: 2,
      name: "Nord Theme Pack",
      trustTier: "community",
      version: "1.0.0",
    }),
    "utf8",
  );

  await writeFile(
    path.join(pluginsRoot, "disabled-pack", "plugin.json"),
    JSON.stringify({
      contributions: { skills: [] },
      description: "Should stay hidden when disabled.",
      id: "community.disabled-pack",
      manifestVersion: 2,
      name: "Disabled Secret Pack",
      version: "0.2.0",
    }),
    "utf8",
  );

  const catalog = new PluginCatalog(settings, pluginsRoot);
  await catalog.synchronize();
  catalog.setEnabled("community.disabled-pack", false);
  return catalog;
}

describe("Built-in software manual & progressive prompt summary", () => {
  it("loads all 6 manual topics, filters disabled plugins, supports topic/search/errors, and keeps summary compact", async () => {
    expect(APP_MANUAL_TOPICS).toHaveLength(6);
    for (const topic of APP_MANUAL_TOPICS) {
      expect(topic.content.trim().length).toBeGreaterThan(100);
    }

    const catalog = await createSamplePluginCatalog();
    const plugin = createAppManualToolPlugin({ pluginCatalog: catalog });
    const summary = plugin.getPromptSummary?.({ projectId: undefined });
    expect(summary).toBeTruthy();
    expect(summary).toContain("themes");
    expect(summary).toContain("office-documents");
    expect(summary).toContain("community.nord-theme");
    expect(summary).not.toContain("community.disabled-pack");
    expect(summary).not.toContain("<f>"); // full manual content stays out of system summary

    const handler = toToolHandler(plugin);
    const context = createRuntimeToolContext();

    // 1. Index mode
    const indexRes = await handler.execute({
      context,
      rawArguments: JSON.stringify({}),
      toolName: "read_app_manual",
    });
    expect(indexRes.isError).toBe(false);
    const indexPayload = JSON.parse(indexRes.content) as {
      value: { enabledPlugins: Array<{ id: string }>; topics: Array<{ id: string }> };
    };
    expect(indexPayload.value.topics).toHaveLength(6);
    expect(indexPayload.value.enabledPlugins.map((p) => p.id)).toEqual(["community.nord-theme"]);

    // 2. Exact topic lookup
    const themesRes = await handler.execute({
      context,
      rawArguments: JSON.stringify({ topic: "themes" }),
      toolName: "read_app_manual",
    });
    expect(themesRes.isError).toBe(false);
    expect(themesRes.content).toContain("--app-background");
    expect(themesRes.content).toContain("contributions.themes");

    // 3. Installed plugins topic
    const installedRes = await handler.execute({
      context,
      rawArguments: JSON.stringify({ topic: "installed-plugins" }),
      toolName: "read_app_manual",
    });
    expect(installedRes.isError).toBe(false);
    expect(installedRes.content).toContain("Nord Dark");
    expect(installedRes.content).not.toContain("Disabled Secret Pack");

    // 4. Keyword queries
    for (const keyword of ["GitHub", "--app-", "xlsx", "Arctic"]) {
      const searchRes = await handler.execute({
        context,
        rawArguments: JSON.stringify({ query: keyword }),
        toolName: "read_app_manual",
      });
      expect(searchRes.isError).toBe(false);
      const parsed = JSON.parse(searchRes.content) as { value: { totalHits: number } };
      expect(parsed.value.totalHits).toBeGreaterThan(0);
    }

    // 5. Unknown topic returns structured error listing valid IDs
    const unknownRes = await handler.execute({
      context,
      rawArguments: JSON.stringify({ topic: "nonexistent-chapter" }),
      toolName: "read_app_manual",
    });
    expect(unknownRes.isError).toBe(true);
    expect(unknownRes.content).toContain("installed-plugins");
    expect(unknownRes.content).toContain("overview");

    // 6. Role exclusion check for team_coordinator
    const pluginIndex = createToolPluginIndex([plugin]);
    expect(
      pluginIndex.promptSummariesFor("team_coordinator", { projectId: undefined }, new Set(["read_app_manual"])),
    ).toEqual([]);
    expect(
      pluginIndex.promptSummariesFor("conversation", { projectId: undefined }, new Set(["read_app_manual"])),
    ).toHaveLength(1);
  });

  it("summarizes enabled MCP server titles without schemas and respects project scope", async () => {
    const root = await mkdtemp(path.join(os.tmpdir(), "aster-mcp-summary-"));
    temporaryDirectories.push(root);
    const settings = new SettingsJsoncFile(path.join(root, "settings.jsonc"));
    const integrationConfig = new IntegrationConfigurationStore(settings);
    integrationConfig.saveConfiguration({
      mcpServers: [
        {
          args: ["docs-mcp"],
          command: "npx",
          enabled: true,
          env: {},
          headers: {},
          id: "user-docs",
          name: "User Docs",
          scope: "user",
          transport: "stdio",
          url: null,
        },
        {
          args: [],
          command: null,
          enabled: true,
          env: {},
          headers: {},
          id: "project-api",
          name: "Project API",
          scope: "project",
          transport: "streamable-http",
          url: "https://example.test/mcp",
        },
        {
          args: ["off"],
          command: "node",
          enabled: false,
          env: {},
          headers: {},
          id: "disabled-srv",
          name: "Disabled",
          scope: "user",
          transport: "stdio",
          url: null,
        },
      ],
      skillDirectories: [],
      skills: [],
      version: 1,
    });

    const mcpRuntime = new McpToolRuntime(integrationConfig);
    const mcpPlugin = createMcpToolPlugin(mcpRuntime);

    const projectSummary = mcpPlugin.getPromptSummary?.({ projectId: "proj-1" });
    expect(projectSummary).toContain("user-docs | User Docs | transport=stdio");
    expect(projectSummary).toContain("project-api | Project API | transport=streamable-http");
    expect(projectSummary).not.toContain("disabled-srv");

    const temporarySummary = mcpPlugin.getPromptSummary?.({ projectId: undefined });
    expect(temporarySummary).toContain("user-docs");
    expect(temporarySummary).not.toContain("project-api");

    integrationConfig.saveConfiguration({
      mcpServers: [],
      skillDirectories: [],
      skills: [],
      version: 1,
    });
    expect(mcpPlugin.getPromptSummary?.({ projectId: "proj-1" })).toBeNull();
  });

  it("injects manual & plugin catalog summary into AgentRuntime system prompt and executes read_app_manual in read_only mode", async () => {
    const catalog = await createSamplePluginCatalog();
    const manualPlugin = createAppManualToolPlugin({ pluginCatalog: catalog });
    const database = new AgentDatabase(":memory:");
    const projects = new ProjectRegistry(database);
    const tools = new ProjectToolRegistry(projects);

    let turn = 0;
    const modelAdapter: ModelProviderAdapter = {
      completeTurn: vi.fn((input: CompleteTurnInput): Promise<ModelTurnResult> => {
        turn += 1;
        if (turn === 1) {
          const systemText = input.messages.find((m) => m.role === "system")?.content ?? "";
          expect(systemText).toContain("Aster built-in software manual");
          expect(systemText).toContain("community.nord-theme");
          expect(systemText).not.toContain("community.disabled-pack");
          expect(input.tools.some((tool) => tool.name === "read_app_manual")).toBe(true);
          return Promise.resolve({
            content: "",
            finishReason: "tool_calls",
            toolCalls: [{
              arguments: JSON.stringify({ topic: "themes" }),
              id: "call_manual_themes",
              name: "read_app_manual",
            }],
          });
        }
        const toolOutput = input.messages.find((m) => m.role === "tool")?.content ?? "";
        expect(toolOutput).toContain("contributions.themes");
        expect(toolOutput).toContain("--app-background");
        input.onTextDelta("已查阅主题开发手册。");
        return Promise.resolve({ content: "已查阅主题开发手册。", finishReason: "stop", toolCalls: [] });
      }),
    };

    const runtime = new AgentRuntime(
      database,
      {
        getConfiguration: () => ({
          apiFormat: "openai-chat-completions",
          apiKey: "k",
          baseUrl: "https://example.test/v1",
          modelId: "m",
          reasoningOptions: [],
        }),
      },
      projects,
      tools,
      modelAdapter,
      undefined,
      undefined,
      null,
      null,
      null,
      null,
      undefined,
      undefined,
      null,
      null,
      null,
      null,
      catalog,
      null,
      null,
      null,
      {
        toolPlugins: createBuiltinToolPlugins({ appManualToolPlugin: manualPlugin }),
      },
    );

    const conversation = database.createConversation(null);
    const finished = new Promise<Extract<ConversationRunEvent, { type: "run.finished" }>>((resolve) => {
      runtime.sendMessage(
        { content: "如何编写主题插件？", conversationId: conversation.id, permissionMode: "read_only" },
        (event) => {
          if (event.type === "run.finished") resolve(event);
        },
      );
    });
    await expect(finished).resolves.toMatchObject({ status: "completed" });
    expect(turn).toBe(2);
    database.close();
  });
});
