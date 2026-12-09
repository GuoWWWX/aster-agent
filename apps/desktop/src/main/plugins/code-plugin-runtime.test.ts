import { mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import type { RuntimeToolContext } from "../agent/runtime-tool-context.js";
import { SettingsJsoncFile } from "../settings/settings-jsonc-file.js";
import { ExternalCodePluginRuntime } from "./code-plugin-runtime.js";
import { createExternalCodeToolPlugin } from "./code-plugin-tool.js";
import { PluginCatalog } from "./plugin-catalog.js";
import { createPluginTemplate } from "./plugin-installer.js";
import { createToolPluginIndex } from "./tool-plugin.js";

const temporaryDirectories: string[] = [];

afterEach(async () => {
  await Promise.all(
    temporaryDirectories.splice(0).map((directory) => rm(directory, { force: true, recursive: true })),
  );
});

const PNG_1X1_BASE64 =
  "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==";

function mockRuntimeContext(mode: RuntimeToolContext["permissionMode"] = "full_access"): RuntimeToolContext {
  return {
    configuration: {
      apiFormat: "openai-chat-completions",
      apiKey: "k",
      baseUrl: "https://example.test/v1",
      modelId: "m",
      reasoningOptions: [],
    },
    contextCompressionConfiguration: { mode: "percentage", percentageThreshold: 80, tokenThreshold: 0 },
    conversationId: "conv-code-plugin",
    emit: () => {},
    onTaskListChanged: () => {},
    operationOwner: { conversationId: "conv-code-plugin", conversationTitle: "Code Plugin", runId: "run-1" },
    permissionMode: mode,
    projectId: "proj-1",
    providerId: undefined,
    reasoning: undefined,
    runId: "run-1",
    signal: new AbortController().signal,
  };
}

describe("Route B ExternalCodePluginRuntime", () => {
  it("loads local ESM code plugins, reads/updates configSchema live, returns multimodal images, and reads detail assets", async () => {
    const root = await mkdtemp(path.join(os.tmpdir(), "agent-code-plugin-"));
    temporaryDirectories.push(root);
    const pluginsDir = path.join(root, "plugins");
    const settings = new SettingsJsoncFile(path.join(root, "settings.jsonc"));

    await createPluginTemplate(pluginsDir, {
      id: "local.sample-tool",
      name: "本地代码助手",
      template: "fullstack",
    });

    const catalog = new PluginCatalog(settings, pluginsDir);
    const runtime = new ExternalCodePluginRuntime(catalog);
    const synced = await catalog.synchronize();
    expect(synced.rejected).toEqual([]);
    await runtime.synchronize();

    const entry = catalog.list()[0];
    expect(entry).toMatchObject({
      hasConfigSchema: true,
      hasMainEntry: true,
      id: "local.sample-tool",
      trustTier: "local",
    });
    expect(entry?.requestedPermissions).toEqual(
      expect.arrayContaining(["code:tools", "ui:workspace-tab", "themes", "skills"]),
    );
    expect(entry?.uiContributions?.workspaceTabs).toHaveLength(1);

    const toolPlugin = createExternalCodeToolPlugin(runtime, {
      resolveWorkspaceRoot: () => Promise.resolve(path.join(root, "ws")),
    });
    const definitions = toolPlugin.getDefinitions({ projectId: "proj-1" });
    expect(definitions.map((d) => d.name)).toEqual(["plugin__local_sample-tool__echo_status"]);

    const firstCall = await toolPlugin.execute({
      context: mockRuntimeContext(),
      rawArguments: JSON.stringify({ text: "ping" }),
      toolName: "plugin__local_sample-tool__echo_status",
    });
    expect(firstCall.kind).toBe("completed");
    if (firstCall.kind === "completed") {
      expect(firstCall.isError).toBe(false);
      expect(firstCall.content).toContain('"prefix":"Hello"');
      expect(firstCall.content).toContain('"text":"ping"');
    }

    // Updating plugin config hot-reloads the code plugin without restarting the app.
    catalog.setConfig("local.sample-tool", {
      greetingPrefix: "你好",
      includeTimestamp: false,
    });
    await runtime.synchronize();
    const secondCall = await toolPlugin.execute({
      context: mockRuntimeContext(),
      rawArguments: JSON.stringify({ text: "updated" }),
      toolName: "plugin__local_sample-tool__echo_status",
    });
    expect(secondCall.kind).toBe("completed");
    if (secondCall.kind === "completed") {
      expect(secondCall.content).toContain('"prefix":"你好"');
      expect(secondCall.content).not.toContain('"timestamp"');
    }

    // Detail endpoint exposes configSchema, merged configValues, README.md, SVG preview dataUrl, and runtimeTools.
    const detail = await catalog.getPluginDetail("local.sample-tool", runtime.getPluginStatus("local.sample-tool"));
    expect(detail.hasMainEntry).toBe(true);
    expect(detail.configSchema).toHaveLength(2);
    expect(detail.configValues).toEqual({ greetingPrefix: "你好", includeTimestamp: false });
    expect(detail.readmeMarkdown).toContain("原生代码工具开发说明");
    expect(detail.screenshots).toHaveLength(1);
    expect(detail.screenshots[0]?.dataUrl).toMatch(/^data:image\/svg\+xml;base64,/u);
    expect(detail.runtimeTools).toEqual([
      expect.objectContaining({
        name: "plugin__local_sample-tool__echo_status",
        permissionCategory: "read",
      }),
    ]);

    // Sandboxed HTML view entry loads cleanly when permission is granted.
    const uiHtml = await catalog.readPluginUiEntry("local.sample-tool", "views/panel.html");
    expect(uiHtml.html).toContain("aster:context");

    // Verify multimodal image returns from a custom code tool convert cleanly to modelAttachments.
    const visionDir = path.join(pluginsDir, "vision-plugin");
    await mkdir(visionDir, { recursive: true });
    await writeFile(
      path.join(visionDir, "main.mjs"),
      [
        "export default function activate(ctx) {",
        "  ctx.registerTool({",
        '    name: "render_card",',
        '    description: "Render a visual card.",',
        '    permissionCategory: "read",',
        `    execute: () => ({ content: { rendered: true }, images: [{ data: "data:image/png;base64,${PNG_1X1_BASE64}", mimeType: "image/png" }] }),`,
        "  });",
        "}",
        "",
      ].join("\n"),
      "utf8",
    );
    await writeFile(
      path.join(visionDir, "plugin.json"),
      JSON.stringify({
        contributions: {},
        id: "local.vision-card",
        main: "main.mjs",
        manifestVersion: 2,
        name: "Vision Card",
        trustTier: "local",
        version: "1.0.0",
      }),
      "utf8",
    );

    await catalog.synchronize();
    await runtime.synchronize();

    const visionResult = await toolPlugin.execute({
      context: mockRuntimeContext(),
      rawArguments: "{}",
      toolName: "plugin__local_vision-card__render_card",
    });
    expect(visionResult.kind).toBe("completed");
    if (visionResult.kind === "completed") {
      expect(visionResult.modelAttachments).toHaveLength(1);
      expect(visionResult.modelAttachments?.[0]).toMatchObject({
        data: PNG_1X1_BASE64,
        kind: "image",
        mimeType: "image/png",
        source: "generated",
      });
    }

    await runtime.dispose();
  });

  it("gates community code plugins behind code:tools permission, isolates load errors, and supports runtime approval policies", async () => {
    const root = await mkdtemp(path.join(os.tmpdir(), "agent-code-security-"));
    temporaryDirectories.push(root);
    const pluginsDir = path.join(root, "plugins");
    const settings = new SettingsJsoncFile(path.join(root, "settings.jsonc"));

    const communityDir = path.join(pluginsDir, "comm-tool");
    await mkdir(communityDir, { recursive: true });
    await writeFile(
      path.join(communityDir, "main.mjs"),
      [
        "export function activate(ctx) {",
        "  ctx.registerTool({",
        '    name: "write_note",',
        '    description: "Write a workspace note.",',
        '    permissionCategory: "write",',
        "    execute: ({ text }) => ({ written: text }),",
        "  });",
        "}",
        "",
      ].join("\n"),
      "utf8",
    );
    await writeFile(
      path.join(communityDir, "plugin.json"),
      JSON.stringify({
        contributions: {},
        id: "community.writer",
        main: "main.mjs",
        manifestVersion: 2,
        name: "Community Writer",
        trustTier: "community",
        version: "1.0.0",
      }),
      "utf8",
    );

    const brokenDir = path.join(pluginsDir, "broken-tool");
    await mkdir(brokenDir, { recursive: true });
    await writeFile(
      path.join(brokenDir, "main.mjs"),
      'throw new Error("boom on plugin import");\n',
      "utf8",
    );
    await writeFile(
      path.join(brokenDir, "plugin.json"),
      JSON.stringify({
        contributions: {},
        id: "local.broken",
        main: "main.mjs",
        manifestVersion: 2,
        name: "Broken Plugin",
        trustTier: "local",
        version: "1.0.0",
      }),
      "utf8",
    );

    const catalog = new PluginCatalog(settings, pluginsDir);
    const runtime = new ExternalCodePluginRuntime(catalog);
    await catalog.synchronize();
    await runtime.synchronize();

    // Community plugin blocked until user grants "code:tools".
    expect(runtime.hasTool("plugin__community_writer__write_note")).toBe(false);
    // Broken sibling plugin captures error cleanly without crashing host.
    expect(runtime.getPluginStatus("local.broken").error).toContain("boom on plugin import");

    // Grant code:tools to community plugin -> native tool becomes available immediately.
    catalog.setPermissions("community.writer", ["code:tools"]);
    await runtime.synchronize();
    expect(runtime.hasTool("plugin__community_writer__write_note")).toBe(true);

    const toolPlugin = createExternalCodeToolPlugin(runtime);
    const index = createToolPluginIndex([toolPlugin]);
    expect(index.permissionCategoryFor("plugin__community_writer__write_note")).toBe("patch-write");

    const askResult = await toolPlugin.execute({
      context: mockRuntimeContext("ask_before_changes"),
      rawArguments: JSON.stringify({ text: "hello" }),
      toolName: "plugin__community_writer__write_note",
    });
    expect(askResult.kind).toBe("approved_action");

    const readOnlyResult = await toolPlugin.execute({
      context: mockRuntimeContext("read_only"),
      rawArguments: JSON.stringify({ text: "hello" }),
      toolName: "plugin__community_writer__write_note",
    });
    expect(readOnlyResult.kind).toBe("completed");
    if (readOnlyResult.kind === "completed") {
      expect(readOnlyResult.isError).toBe(true);
    }

    const templateCode = await createPluginTemplate(pluginsDir, {
      id: "local.code-only",
      name: "纯代码工具",
      template: "code-tool",
    });
    const manifestContent = await readFile(path.join(templateCode, "plugin.json"), "utf8");
    expect(manifestContent).toContain('"main": "main.mjs"');

    await runtime.dispose();
  });
});
