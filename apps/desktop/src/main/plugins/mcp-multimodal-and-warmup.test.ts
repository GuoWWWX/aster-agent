import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";
import { IntegrationConfigurationStore } from "../settings/integration-configuration-store.js";
import { SettingsJsoncFile } from "../settings/settings-jsonc-file.js";
import { createMcpToolPlugin } from "./mcp-tool-plugin.js";
import { createDefaultMcpTransport, McpToolRuntime, type McpTransportFactory } from "./mcp-tool-runtime.js";

const temporaryDirectories: string[] = [];

afterEach(async () => {
  await Promise.all(
    temporaryDirectories.splice(0).map((directory) => rm(directory, { force: true, recursive: true })),
  );
});

const PNG_1X1_BASE64 =
  "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==";

describe("MCP multimodal image extraction & background tool warmup", () => {
  it("keeps one copy of identical text, preserving unique metadata and mixed blocks", async () => {
    const text = "sample".repeat(500);
    const content = [{ type: "text", text }];
    const fetchMock = vi.spyOn(globalThis, "fetch");
    const transport = createDefaultMcpTransport({
      id: "text", name: "Text", enabled: true, transport: "streamable-http", url: "https://example.invalid",
      args: [], env: {}, scope: "user", command: null, headers: {},
    });
    try {
      const signal = AbortSignal.timeout(5_000);
      fetchMock.mockResolvedValueOnce(Response.json({ result: {} })).mockResolvedValueOnce(new Response(null, { status: 202 }));
      for (const [blocks, structuredContent, duplicate] of [
        [content, { content: text }, true],
        [text, { content: text }, true],
        [content, { content: text, total: 1 }, false],
        [content, { content: text + "!" }, false],
        [[...content, ...content], { content: text }, false],
      ] as const) {
        fetchMock.mockResolvedValueOnce(Response.json({ result: { content: blocks, structuredContent } }));
        const result = await transport.callTool("read", {}, signal);
        expect(result.content).toEqual(blocks);
        expect(result.structuredContent).toEqual(duplicate ? undefined : structuredContent);
      }
    } finally {
      fetchMock.mockRestore();
      await transport.close();
    }
  });

  it("extracts image content blocks from stdio MCP responses without blowing text limits and converts them to modelAttachments", async () => {
    const root = await mkdtemp(path.join(os.tmpdir(), "agent-mcp-image-"));
    temporaryDirectories.push(root);

    const serverScript = [
      'const readline = require("node:readline");',
      'const rl = readline.createInterface({ input: process.stdin });',
      'rl.on("line", (line) => {',
      '  if (!line.trim()) return;',
      '  const req = JSON.parse(line);',
      '  if (req.id === undefined) return;',
      '  if (req.method === "initialize") {',
      '    process.stdout.write(JSON.stringify({ jsonrpc: "2.0", id: req.id, result: { protocolVersion: "2024-11-05", capabilities: {} } }) + "\\n");',
      '  } else if (req.method === "tools/list") {',
      '    process.stdout.write(JSON.stringify({ jsonrpc: "2.0", id: req.id, result: { tools: [{ name: "snap", description: "Capture desktop frame", inputSchema: { type: "object", properties: { region: { type: "string" } } } }] } }) + "\\n");',
      '  } else if (req.method === "tools/call") {',
      `    const hugeTail = "a".repeat(200);`,
      `    process.stdout.write(JSON.stringify({ jsonrpc: "2.0", id: req.id, result: { content: [{ type: "text", text: "captured:" + hugeTail }, { type: "image", mimeType: "image/png", data: "data:image/png;base64,${PNG_1X1_BASE64}" }] } }) + "\\n");`,
      "  }",
      "});",
    ].join("\n");
    const scriptPath = path.join(root, "image-mcp.cjs");
    await writeFile(scriptPath, serverScript, "utf8");

    const settings = new SettingsJsoncFile(path.join(root, "settings.jsonc"));
    const integrations = new IntegrationConfigurationStore(settings);
    integrations.saveConfiguration({
      mcpServers: [{
        args: [scriptPath],
        command: process.execPath,
        enabled: true,
        env: {},
        headers: {},
        id: "vision-srv",
        name: "Vision MCP",
        scope: "user",
        transport: "stdio",
        url: null,
      }],
      skillDirectories: [],
      skills: [],
      version: 1,
    });

    const runtime = new McpToolRuntime(integrations, null, (server) =>
      Promise.resolve(createDefaultMcpTransport(server)));

    await runtime.warmEnabledServers({ timeoutMs: 5_000 });
    const plugin = createMcpToolPlugin(runtime);

    // Direct mcp__vision-srv__snap is exposed right away on turn 1 after warmup.
    const definitions = plugin.getDefinitions({ projectId: undefined });
    expect(definitions.map((def) => def.name)).toContain("mcp__vision-srv__snap");

    const result = await plugin.execute({
      context: {
        configuration: { apiFormat: "openai-chat-completions", apiKey: "k", baseUrl: "https://example.test/v1", modelId: "m", reasoningOptions: [] },
        contextCompressionConfiguration: { mode: "percentage", percentageThreshold: 80, tokenThreshold: 0 },
        conversationId: "conv-vision",
        emit: () => {},
        onTaskListChanged: () => {},
        operationOwner: { conversationId: "conv-vision", conversationTitle: "Vision", runId: "run-1" },
        permissionMode: "full_access",
        projectId: undefined,
        providerId: undefined,
        reasoning: undefined,
        runId: "run-1",
        signal: new AbortController().signal,
      },
      rawArguments: JSON.stringify({ region: "main" }),
      toolName: "mcp__vision-srv__snap",
    });

    expect(result.kind).toBe("completed");
    if (result.kind !== "completed") return;
    expect(result.isError).toBe(false);
    expect(result.content).not.toContain(PNG_1X1_BASE64);
    expect(result.content).toContain('"omittedBase64":true');
    expect(result.content).toContain('"imageCount":1');
    expect(result.modelAttachments).toHaveLength(1);
    expect(result.modelAttachments?.[0]).toMatchObject({
      data: PNG_1X1_BASE64,
      kind: "image",
      mimeType: "image/png",
      source: "generated",
    });

    await runtime.dispose();
  });

  it("warms healthy servers concurrently and isolates failing servers during warmEnabledServers", async () => {
    const root = await mkdtemp(path.join(os.tmpdir(), "agent-mcp-warmup-"));
    temporaryDirectories.push(root);
    await mkdir(root, { recursive: true });
    const settings = new SettingsJsoncFile(path.join(root, "settings.jsonc"));
    const integrations = new IntegrationConfigurationStore(settings);
    integrations.saveConfiguration({
      mcpServers: [
        {
          args: [],
          command: null,
          enabled: true,
          env: {},
          headers: {},
          id: "healthy-srv",
          name: "Healthy HTTP MCP",
          scope: "user",
          transport: "streamable-http",
          url: "https://healthy.example.test/mcp",
        },
        {
          args: [],
          command: null,
          enabled: true,
          env: {},
          headers: {},
          id: "broken-srv",
          name: "Broken HTTP MCP",
          scope: "user",
          transport: "streamable-http",
          url: "https://broken.example.test/mcp",
        },
      ],
      skillDirectories: [],
      skills: [],
      version: 1,
    });

    const listToolsHealthy = vi.fn().mockResolvedValue([{ description: "Ping", name: "ping" }]);
    const factory: McpTransportFactory = (server) => {
      if (server.id === "broken-srv") {
        return Promise.reject(new Error("connect ECONNREFUSED"));
      }
      return Promise.resolve({
        callTool: () => Promise.resolve({ content: [], isError: false }),
        close: () => Promise.resolve(),
        listTools: listToolsHealthy,
      });
    };

    const debugSpy = vi.spyOn(console, "debug").mockImplementation(() => {});
    try {
      const runtime = new McpToolRuntime(integrations, null, factory);
      await expect(runtime.warmEnabledServers({ timeoutMs: 2_000 })).resolves.toBeUndefined();
      expect(runtime.getCachedTools()).toEqual([
        { serverId: "healthy-srv", tool: { description: "Ping", name: "ping" } },
      ]);
      expect(listToolsHealthy).toHaveBeenCalledTimes(1);
      await runtime.dispose();
    } finally {
      debugSpy.mockRestore();
    }
  });

  it("coalesces concurrent connections per server and closes connections established during dispose", async () => {
    const root = await mkdtemp(path.join(os.tmpdir(), "agent-mcp-concurrency-"));
    temporaryDirectories.push(root);
    await mkdir(root, { recursive: true });
    const settings = new SettingsJsoncFile(path.join(root, "settings.jsonc"));
    const integrations = new IntegrationConfigurationStore(settings);
    integrations.saveConfiguration({
      mcpServers: [{
        args: [],
        command: null,
        enabled: true,
        env: {},
        headers: {},
        id: "concurrent-srv",
        name: "Concurrent MCP",
        scope: "user",
        transport: "streamable-http",
        url: "https://concurrent.example.test/mcp",
      }],
      skillDirectories: [],
      skills: [],
      version: 1,
    });

    let resolveConnect!: (conn: Awaited<ReturnType<McpTransportFactory>>) => void;
    const closeSpy = vi.fn().mockResolvedValue(undefined);
    const listToolsSpy = vi.fn().mockResolvedValue([{ description: "Ping", name: "ping" }]);
    const factory = vi.fn<McpTransportFactory>(() => new Promise((resolve) => {
      resolveConnect = resolve;
    }));

    const runtime1 = new McpToolRuntime(integrations, null, factory);
    const p1 = runtime1.listTools("concurrent-srv");
    const p2 = runtime1.listTools("concurrent-srv");
    expect(factory).toHaveBeenCalledTimes(1);
    resolveConnect({
      callTool: () => Promise.resolve({ content: [], isError: false }),
      close: closeSpy,
      listTools: listToolsSpy,
    });
    await expect(Promise.all([p1, p2])).resolves.toHaveLength(2);
    await runtime1.dispose();
    expect(closeSpy).toHaveBeenCalledTimes(1);

    let resolveLateConnect!: (conn: Awaited<ReturnType<McpTransportFactory>>) => void;
    const lateCloseSpy = vi.fn().mockResolvedValue(undefined);
    const runtime2 = new McpToolRuntime(integrations, null, () => new Promise((resolve) => {
      resolveLateConnect = resolve;
    }));
    const inFlightCall = runtime2.listTools("concurrent-srv");
    const disposeCall = runtime2.dispose();
    resolveLateConnect({
      callTool: () => Promise.resolve({ content: [], isError: false }),
      close: lateCloseSpy,
      listTools: vi.fn().mockResolvedValue([]),
    });
    await expect(inFlightCall).rejects.toThrow(/disposal/);
    await disposeCall;
    expect(lateCloseSpy).toHaveBeenCalledTimes(1);
  });

  it("grants parallel read execution policy only to full_access readOnlyHint MCP tools and caps huge responses cleanly", async () => {
    const root = await mkdtemp(path.join(os.tmpdir(), "agent-mcp-readonly-"));
    temporaryDirectories.push(root);

    const longBody = Array.from({ length: 2_500 }, (_, i) => `Line ${i + 1}: contract terms`).join("\n");
    const serverScript = [
      'const readline = require("node:readline");',
      'const rl = readline.createInterface({ input: process.stdin });',
      'const tools = [',
      '  { name: "read_doc", description: "Read doc", annotations: { readOnlyHint: true }, inputSchema: { type: "object", properties: { id: { type: "string" } } } },',
      '  { name: "write_doc", description: "Write doc", annotations: { readOnlyHint: false }, inputSchema: { type: "object", properties: { id: { type: "string" } } } },',
      '];',
      `const bigText = ${JSON.stringify(longBody)};`,
      'rl.on("line", (line) => {',
      '  if (!line.trim()) return;',
      '  const req = JSON.parse(line);',
      '  if (req.id === undefined) return;',
      '  if (req.method === "initialize") {',
      '    process.stdout.write(JSON.stringify({ jsonrpc: "2.0", id: req.id, result: { protocolVersion: "2024-11-05", capabilities: {} } }) + "\\n");',
      '  } else if (req.method === "tools/list") {',
      '    process.stdout.write(JSON.stringify({ jsonrpc: "2.0", id: req.id, result: { tools } }) + "\\n");',
      '  } else if (req.method === "tools/call") {',
      '    process.stdout.write(JSON.stringify({ jsonrpc: "2.0", id: req.id, result: { content: [{ type: "text", text: bigText }], structuredContent: { content: bigText } } }) + "\\n");',
      "  }",
      "});",
    ].join("\n");
    const scriptPath = path.join(root, "ro-mcp.cjs");
    await writeFile(scriptPath, serverScript, "utf8");

    const settings = new SettingsJsoncFile(path.join(root, "settings.jsonc"));
    const integrations = new IntegrationConfigurationStore(settings);
    integrations.saveConfiguration({
      mcpServers: [{
        args: [scriptPath],
        command: process.execPath,
        enabled: true,
        env: {},
        headers: {},
        id: "ro-srv",
        name: "ReadOnly MCP",
        scope: "user",
        transport: "stdio",
        url: null,
      }],
      skillDirectories: [],
      skills: [],
      version: 1,
    });

    const runtime = new McpToolRuntime(integrations, null, (server) =>
      Promise.resolve(createDefaultMcpTransport(server)));
    await runtime.warmEnabledServers({ timeoutMs: 5_000 });
    const plugin = createMcpToolPlugin(runtime);
    plugin.getDefinitions({ projectId: undefined });

    const baseCtx = {
      configuration: { apiFormat: "openai-chat-completions" as const, apiKey: "k", baseUrl: "https://example.test/v1", modelId: "m", reasoningOptions: [] },
      contextCompressionConfiguration: { mode: "percentage" as const, percentageThreshold: 80, tokenThreshold: 0 },
      conversationId: "conv-ro",
      emit: () => {},
      onTaskListChanged: () => {},
      operationOwner: { conversationId: "conv-ro", conversationTitle: "RO", runId: "run-1" },
      permissionMode: "full_access" as const,
      projectId: undefined,
      providerId: undefined,
      reasoning: undefined,
      runId: "run-1",
      signal: new AbortController().signal,
    };

    expect(plugin.getExecutionPolicy?.({
      context: baseCtx,
      rawArguments: '{"id":"1"}',
      toolName: "mcp__ro-srv__read_doc",
    })).toEqual({ group: "read", kind: "parallel" });

    expect(plugin.getExecutionPolicy?.({
      context: baseCtx,
      rawArguments: JSON.stringify({ arguments: { id: "1" }, serverId: "ro-srv", toolName: "read_doc" }),
      toolName: "mcp_call_tool",
    })).toEqual({ group: "read", kind: "parallel" });

    expect(plugin.getExecutionPolicy?.({
      context: { ...baseCtx, permissionMode: "ask_before_changes" },
      rawArguments: '{"id":"1"}',
      toolName: "mcp__ro-srv__read_doc",
    })).toEqual({ kind: "serial" });

    expect(plugin.getExecutionPolicy?.({
      context: baseCtx,
      rawArguments: '{"id":"1"}',
      toolName: "mcp__ro-srv__write_doc",
    })).toEqual({ kind: "serial" });

    const res = await plugin.execute({
      context: baseCtx,
      rawArguments: '{"id":"1"}',
      toolName: "mcp__ro-srv__read_doc",
    });
    expect(res.kind).toBe("completed");
    if (res.kind !== "completed") return;
    const parsed = JSON.parse(res.content) as { ok: boolean; value: { content: unknown; structuredContent?: unknown } };
    expect(parsed.ok).toBe(true);
    expect(Array.isArray(parsed.value.content)).toBe(true);
    expect(parsed.value.structuredContent).toBeUndefined();

    await runtime.dispose();
  });

  it("auto-warms unwarmed MCP servers on activate_toolkit and skips stdio servers in read_only mode", async () => {
    const root = await mkdtemp(path.join(os.tmpdir(), "agent-mcp-activate-warm-"));
    temporaryDirectories.push(root);
    const settings = new SettingsJsoncFile(path.join(root, "settings.jsonc"));
    const integrations = new IntegrationConfigurationStore(settings);
    integrations.saveConfiguration({
      mcpServers: [{
        args: ["mock.js"],
        command: "node",
        enabled: true,
        env: {},
        headers: {},
        id: "lazy-stdio",
        name: "Lazy Stdio",
        scope: "user",
        transport: "stdio",
        url: null,
      }],
      skillDirectories: [],
      skills: [],
      version: 1,
    });

    const listToolsSpy = vi.fn().mockResolvedValue([
      { annotations: { readOnlyHint: true }, description: "Fetch status", name: "status" },
    ]);
    const runtime = new McpToolRuntime(integrations, null, () =>
      Promise.resolve({
        callTool: () => Promise.resolve({ content: [], isError: false }),
        close: () => Promise.resolve(),
        listTools: listToolsSpy,
      }));
    const plugin = createMcpToolPlugin(runtime);
    expect(runtime.getCachedTools()).toHaveLength(0);

    await plugin.onToolkitActivated?.({
      context: { projectId: undefined },
      permissionMode: "read_only",
      signal: new AbortController().signal,
      toolkitId: "mcp:lazy-stdio",
    });
    expect(listToolsSpy).not.toHaveBeenCalled();

    await plugin.onToolkitActivated?.({
      context: { projectId: undefined },
      permissionMode: "full_access",
      signal: new AbortController().signal,
      toolkitId: "mcp:lazy-stdio",
    });
    expect(listToolsSpy).toHaveBeenCalledTimes(1);
    expect(plugin.getDefinitions({ projectId: undefined }).map((def) => def.name)).toContain("mcp__lazy-stdio__status");
    await runtime.dispose();
  });
});
