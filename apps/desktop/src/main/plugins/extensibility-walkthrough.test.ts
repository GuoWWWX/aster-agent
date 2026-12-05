import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import type { ConversationRunEvent } from "@agent/protocol";
import { afterEach, describe, expect, it, vi } from "vitest";
import { z } from "zod";
import { AgentRuntime } from "../agent/agent-runtime.js";
import { resolveAllowedToolsForRole } from "../agent/agent-tool-scope.js";
import { SkillRuntime } from "../agent/skill-runtime.js";
import type { CompleteTurnInput, ModelProviderAdapter, ModelTurnResult } from "../model/model-contracts.js";
import { ProjectRegistry } from "../projects/project-registry.js";
import { IntegrationConfigurationStore } from "../settings/integration-configuration-store.js";
import { SettingsJsoncFile } from "../settings/settings-jsonc-file.js";
import { SkillDocumentStore } from "../settings/skill-document-store.js";
import { AgentDatabase } from "../storage/agent-database.js";
import { ProjectToolRegistry } from "../tools/project-tool-registry.js";
import { createBuiltinToolPlugins } from "./builtin-tool-plugins.js";
import { createMcpToolPlugin } from "./mcp-tool-plugin.js";
import { createDefaultMcpTransport, McpToolRuntime, type McpTransportFactory } from "./mcp-tool-runtime.js";
import { PluginCatalog } from "./plugin-catalog.js";
import { PluginSkillSource } from "./plugin-skill-source.js";
import { createToolPluginIndex, defineToolPlugin, toToolHandler } from "./tool-plugin.js";

const temporaryDirectories: string[] = [];

afterEach(async () => {
  await Promise.all(
    temporaryDirectories.splice(0).map((directory) => rm(directory, { force: true, recursive: true })),
  );
});

class BuiltinPluginWalkthroughModel implements ModelProviderAdapter {
  private turn = 0;

  public completeTurn(input: CompleteTurnInput): Promise<ModelTurnResult> {
    this.turn += 1;
    if (this.turn === 1) {
      const hasTool = input.tools.some((tool) => tool.name === "demo_calc");
      if (!hasTool) return Promise.reject(new Error("demo_calc was not advertised to model."));
      return Promise.resolve({
        content: "",
        finishReason: "tool_calls",
        toolCalls: [{
          arguments: JSON.stringify({ a: 17, b: 25 }),
          id: "call_demo_calc",
          name: "demo_calc",
        }],
      });
    }
    const toolMessage = input.messages.find((message) => message.role === "tool");
    if (toolMessage === undefined || !toolMessage.content.includes("42")) {
      return Promise.reject(new Error("demo_calc tool result missing from follow-up turn."));
    }
    input.onTextDelta("计算结果是 42");
    return Promise.resolve({ content: "计算结果是 42", finishReason: "stop", toolCalls: [] });
  }
}

describe("extensibility walkthrough", () => {
  it("registers and runs a custom built-in tool end-to-end inside AgentRuntime in one step", async () => {
    const onDispose = vi.fn();
    const demoCalcPlugin = defineToolPlugin({
      id: "demo.calc",
      name: "demo_calc",
      description: "Add two numbers deterministically.",
      parameters: z.object({
        a: z.number(),
        b: z.number(),
      }).strict(),
      allowedRoles: ["conversation", "team_member", "subagent"],
      executionPolicy: { group: "read", kind: "parallel" },
      disposeConversation: onDispose,
      execute: ({ args }) => ({ sum: args.a + args.b }),
    });

    const toolPlugins = createBuiltinToolPlugins({
      browserToolPlugin: null,
      mcpToolPlugin: null,
      extraPlugins: [demoCalcPlugin],
    });
    const index = createToolPluginIndex(toolPlugins);
    expect(resolveAllowedToolsForRole("subagent", index.allowedToolNamesForRole("subagent", { projectId: undefined }))?.has("demo_calc")).toBe(true);
    expect(resolveAllowedToolsForRole("team_coordinator", index.allowedToolNamesForRole("team_coordinator", { projectId: undefined }))?.has("demo_calc")).toBe(false);

    // Invalid input produces a structured error rather than crashing the turn.
    const handler = toToolHandler(demoCalcPlugin);
    const badResult = await handler.execute({
      context: {
        configuration: { apiFormat: "openai-chat-completions", apiKey: "k", baseUrl: "https://example.test/v1", modelId: "m", reasoningOptions: [] },
        contextCompressionConfiguration: { mode: "percentage", percentageThreshold: 80, tokenThreshold: 0 },
        conversationId: "conv-1",
        emit: () => {},
        onTaskListChanged: () => {},
        operationOwner: { conversationId: "conv-1", conversationTitle: "Test", runId: "run-1" },
        permissionMode: "full_access",
        projectId: undefined,
        providerId: undefined,
        reasoning: undefined,
        runId: "run-1",
        signal: new AbortController().signal,
      },
      rawArguments: JSON.stringify({ a: "not-a-number", b: 2 }),
      toolName: "demo_calc",
    });
    expect(badResult.isError).toBe(true);

    const database = new AgentDatabase(":memory:");
    const projects = new ProjectRegistry(database);
    const conversation = database.createConversation(null);
    const runtime = new AgentRuntime(
      database,
      {
        getConfiguration: () => ({
          apiFormat: "openai-chat-completions",
          apiKey: "secret",
          baseUrl: "https://example.test/v1",
          modelId: "test-model",
          reasoningOptions: [],
        }),
      },
      projects,
      new ProjectToolRegistry(projects),
      new BuiltinPluginWalkthroughModel(),
      undefined, // waitForRetry
      undefined, // contextCompression
      null, // contextCompactor
      null, // attachments
      null, // agentDirectory
      null, // skillRuntime
      undefined, // graphCheckpointer
      undefined, // webSearchTool
      null, // applicationSettings
      null, // threadLog
      null, // eventProjector
      null, // threadLogLegacyImporter
      null, // pluginCatalog
      null, // workspaceTerminalTabs
      null, // terminalSessions
      null, // browserToolPlugin
      { toolPlugins },
    );

    const finished = new Promise<Extract<ConversationRunEvent, { type: "run.finished" }>>((resolve) => {
      runtime.sendMessage(
        { content: "算一下 17 + 25", conversationId: conversation.id, permissionMode: "full_access" },
        (event) => {
          if (event.type === "run.finished") resolve(event);
        },
      );
    });

    await expect(finished).resolves.toMatchObject({ status: "completed" });
    expect(database.listTimeline(conversation.id)).toContainEqual(
      expect.objectContaining({ kind: "tool", name: "demo_calc", status: "completed" }),
    );
    expect(onDispose).toHaveBeenCalledWith(conversation.id);
    database.close();
  });

  it("loads drop-in plugin Skills and MCP configs live and unloads both cleanly when disabled", async () => {
    const root = await mkdtemp(path.join(os.tmpdir(), "agent-plugin-walkthrough-"));
    temporaryDirectories.push(root);

    const settings = new SettingsJsoncFile(path.join(root, "settings.jsonc"));
    const integrations = new IntegrationConfigurationStore(settings);
    const pluginCatalog = new PluginCatalog(settings, path.join(root, "plugins"));
    const skillDocuments = new SkillDocumentStore(integrations, path.join(root, "managed-skills"));
    const pluginSkillSource = new PluginSkillSource(pluginCatalog);
    const mcpRuntime = new McpToolRuntime(integrations, pluginCatalog);
    pluginCatalog.onChanged(() => {
      pluginSkillSource.invalidate();
      mcpRuntime.invalidate();
    });
    const skillRuntime = new SkillRuntime(skillDocuments, integrations, mcpRuntime, pluginSkillSource);

    // Add a user skill depending on the plugin's MCP server to verify McpRuntimeAvailability.
    const dependentSkillDir = path.join(root, "managed-skills", "needs-demo-mcp");
    await mkdir(dependentSkillDir, { recursive: true });
    const dependentEntryPath = path.join(dependentSkillDir, "SKILL.md");
    await writeFile(dependentEntryPath, "---\nname: needs-demo-mcp\ndescription: Uses demo MCP.\n---\n\nRun demo MCP.\n", "utf8");
    integrations.saveConfiguration({
      mcpServers: [],
      skillDirectories: [],
      skills: [{
        description: "Uses demo MCP.",
        enabled: true,
        entryPath: dependentEntryPath,
        id: "needs-demo-mcp",
        mcpDependencies: ["demo-server"],
        name: "needs-demo-mcp",
        scope: "user",
        version: "1.0.0",
      }],
      version: 1,
    });

    // Drop a v2 plugin package with one Skill (plus reference) and one MCP definition.
    const packDir = path.join(root, "plugins", "demo-pack");
    await mkdir(path.join(packDir, "skills", "demo-skill", "references"), { recursive: true });
    await mkdir(path.join(packDir, "mcp"), { recursive: true });
    await writeFile(
      path.join(packDir, "skills", "demo-skill", "SKILL.md"),
      "---\nname: demo-skill\ndescription: Plugin supplied workflow.\n---\n\nFollow the plugin guide.\n",
      "utf8",
    );
    await writeFile(
      path.join(packDir, "skills", "demo-skill", "references", "guide.md"),
      "# Reference Guide\nPlugin details.\n",
      "utf8",
    );
    await writeFile(
      path.join(packDir, "mcp", "demo-server.json"),
      JSON.stringify({
        args: [],
        command: process.execPath,
        id: "demo-server",
        name: "Demo Server",
        transport: "stdio",
      }),
      "utf8",
    );
    await writeFile(
      path.join(packDir, "plugin.json"),
      JSON.stringify({
        contributions: {
          mcp: ["mcp/demo-server.json"],
          skills: ["skills"],
        },
        description: "Walkthrough skill + MCP bundle",
        id: "demo.pack",
        manifestVersion: 2,
        name: "Demo Pack",
        version: "1.0.0",
      }),
      "utf8",
    );

    await pluginCatalog.synchronize();

    expect(mcpRuntime.isAvailable("demo-server")).toBe(true);
    expect(mcpRuntime.listEnabledServers().map((server) => server.id)).toEqual(["demo-server"]);
    expect(skillRuntime.getCatalog().map((skill) => skill.id)).toEqual(
      expect.arrayContaining(["demo-skill", "needs-demo-mcp"]),
    );
    // settings.jsonc integration list stays clean (plugin skills are not persisted into user skills).
    expect(integrations.getConfiguration().skills.map((skill) => skill.id)).toEqual(["needs-demo-mcp"]);

    const loaded = skillRuntime.execute({
      arguments: JSON.stringify({ skillId: "demo-skill" }),
      context: { projectId: undefined },
      toolName: "load_skill",
    });
    expect(loaded.isError).toBe(false);
    expect(loaded.content).toContain("references/guide.md");

    const refResult = skillRuntime.execute({
      arguments: JSON.stringify({ path: "references/guide.md", skillId: "demo-skill" }),
      context: { activeSkillIds: ["demo-skill"], projectId: undefined },
      toolName: "read_skill_reference",
    });
    expect(refResult.isError).toBe(false);
    expect(refResult.content).toContain("Plugin details.");

    // Disabling the plugin removes both its Skill, its MCP server, and MCP-dependent skills immediately.
    pluginCatalog.setEnabled("demo.pack", false);
    expect(mcpRuntime.isAvailable("demo-server")).toBe(false);
    expect(skillRuntime.getCatalog().map((skill) => skill.id)).toEqual([]);

    pluginCatalog.setEnabled("demo.pack", true);
    expect(mcpRuntime.isAvailable("demo-server")).toBe(true);
    expect(skillRuntime.getCatalog().map((skill) => skill.id)).toEqual(
      expect.arrayContaining(["demo-skill", "needs-demo-mcp"]),
    );
  });

  it("executes MCP tools via both mock transport (approval + direct tool) and real Node stdio JSON-RPC", async () => {
    const root = await mkdtemp(path.join(os.tmpdir(), "agent-mcp-walkthrough-"));
    temporaryDirectories.push(root);
    const integrations = new IntegrationConfigurationStore(path.join(root, "integrations.json"));
    integrations.saveConfiguration({
      mcpServers: [{
        args: [],
        command: "mock-cmd",
        enabled: true,
        env: {},
        headers: {},
        id: "alpha-srv",
        name: "Alpha Mock MCP",
        scope: "user",
        transport: "stdio",
        url: null,
      }],
      skillDirectories: [],
      skills: [],
      version: 1,
    });

    const mockFactory: McpTransportFactory = () => Promise.resolve({
      callTool: (toolName, args) => Promise.resolve({
        content: [{ text: `called:${toolName}:${JSON.stringify(args)}`, type: "text" }],
        isError: false,
      }),
      close: () => Promise.resolve(),
      listTools: () => Promise.resolve([{
        description: "Echo input text",
        inputSchema: {
          properties: { text: { type: "string" } },
          required: ["text"],
          type: "object",
        },
        name: "echo",
      }]),
    });

    const runtime = new McpToolRuntime(integrations, null, mockFactory);
    const plugin = createMcpToolPlugin(runtime);
    const baseContext = {
      configuration: { apiFormat: "openai-chat-completions" as const, apiKey: "k", baseUrl: "https://example.test/v1", modelId: "m", reasoningOptions: [] },
      contextCompressionConfiguration: { mode: "percentage" as const, percentageThreshold: 80, tokenThreshold: 0 },
      conversationId: "conv-mcp",
      emit: () => {},
      onTaskListChanged: () => {},
      operationOwner: { conversationId: "conv-mcp", conversationTitle: "MCP", runId: "run-mcp" },
      permissionMode: "full_access" as const,
      projectId: undefined,
      providerId: undefined,
      reasoning: undefined,
      runId: "run-mcp",
      signal: new AbortController().signal,
    };

    const listResult = await plugin.execute({
      context: baseContext,
      rawArguments: "{}",
      toolName: "mcp_list_tools",
    });
    expect(listResult.isError).toBe(false);
    expect(listResult.content).toContain("echo");

    // Once cached via mcp_list_tools, the direct mcp__alpha-srv__echo tool definition is exposed.
    const definitions = plugin.getDefinitions({ projectId: undefined });
    expect(definitions.map((definition) => definition.name)).toContain("mcp__alpha-srv__echo");

    const directResult = await plugin.execute({
      context: baseContext,
      rawArguments: JSON.stringify({ text: "hello" }),
      toolName: "mcp__alpha-srv__echo",
    });
    expect(directResult.isError).toBe(false);
    expect(directResult.content).toContain("called:echo");

    const approvalRequired = await plugin.execute({
      context: { ...baseContext, permissionMode: "ask_before_changes" },
      rawArguments: JSON.stringify({ arguments: { text: "hi" }, serverId: "alpha-srv", toolName: "echo" }),
      toolName: "mcp_call_tool",
    });
    expect(approvalRequired.kind).toBe("approved_action");
    await runtime.dispose();

    // Verify real child-process stdio JSON-RPC framing end-to-end.
    const serverScript = [
      'const readline = require("node:readline");',
      'const rl = readline.createInterface({ input: process.stdin });',
      'rl.on("line", (line) => {',
      '  if (!line.trim()) return;',
      '  const req = JSON.parse(line);',
      '  if (req.id === undefined) return;',
      '  if (req.method === "initialize") process.stdout.write(JSON.stringify({ jsonrpc: "2.0", id: req.id, result: { protocolVersion: "2024-11-05", capabilities: {} } }) + "\\n");',
      '  else if (req.method === "tools/list") process.stdout.write(JSON.stringify({ jsonrpc: "2.0", id: req.id, result: { tools: [{ name: "ping", description: "Ping" }] } }) + "\\n");',
      '  else if (req.method === "tools/call") process.stdout.write(JSON.stringify({ jsonrpc: "2.0", id: req.id, result: { content: [{ type: "text", text: "pong:" + (req.params?.arguments?.msg ?? "") }] } }) + "\\n");',
      '});',
    ].join("\n");
    const stdioScriptPath = path.join(root, "echo-mcp-server.cjs");
    await writeFile(stdioScriptPath, serverScript, "utf8");

    integrations.saveConfiguration({
      mcpServers: [{
        args: [stdioScriptPath],
        command: process.execPath,
        enabled: true,
        env: {},
        headers: {},
        id: "real-stdio",
        name: "Real Stdio MCP",
        scope: "user",
        transport: "stdio",
        url: null,
      }],
      skillDirectories: [],
      skills: [],
      version: 1,
    });

    const realRuntime = new McpToolRuntime(integrations, null, (server) =>
      Promise.resolve(createDefaultMcpTransport(server)));
    const tools = await realRuntime.listTools("real-stdio");
    expect(tools.map((tool) => tool.name)).toEqual(["ping"]);
    const callOutcome = await realRuntime.callTool("real-stdio", "ping", { msg: "aster" });
    expect(callOutcome.isError).toBe(false);
    expect(JSON.stringify(callOutcome.content)).toContain("pong:aster");
    await realRuntime.dispose();
  });
});
