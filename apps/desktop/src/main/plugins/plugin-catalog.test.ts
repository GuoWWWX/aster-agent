import { mkdir, mkdtemp, realpath, rm, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { DatabaseSync } from "node:sqlite";
import { afterEach, describe, expect, it } from "vitest";

import { LOCAL_BROWSER_CDP_PLUGIN_ID, TASK_BOARD_PLUGIN_ID } from "@agent/protocol";
import { SettingsJsoncFile } from "../settings/settings-jsonc-file.js";
import { WorkspaceTerminalTabController } from "../tools/workspace-terminal-tab-controller.js";
import { WorkspaceTerminalTool } from "../tools/workspace-terminal-tool.js";
import { createBuiltinToolPlugins } from "./builtin-tool-plugins.js";
import { PluginCatalog, migrateLegacyPluginSettings } from "./plugin-catalog.js";
import { uninstallLocalPlugin } from "./plugin-installer.js";
import { installMarketplacePlugin, listMarketplacePlugins } from "./plugin-marketplace.js";
import { createToolPluginIndex } from "./tool-plugin.js";

const temporaryDirectories: string[] = [];

afterEach(async () => {
  await Promise.all(
    temporaryDirectories.splice(0).map((directory) => rm(directory, { force: true, recursive: true })),
  );
});

async function writePlugin(rootPath: string, input: {
  id?: string;
  name?: string;
  skillContent?: string;
  version?: string;
} = {}): Promise<string> {
  const pluginPath = path.join(rootPath, "example-plugin");
  await mkdir(path.join(pluginPath, "skills"), { recursive: true });
  await writeFile(path.join(pluginPath, "plugin.json"), JSON.stringify({
    id: input.id ?? "example.plugin",
    manifestVersion: 1,
    mcp: [],
    name: input.name ?? "Example Plugin",
    skills: ["skills"],
    templates: [],
    version: input.version ?? "1.0.0",
  }), "utf8");
  await writeFile(path.join(pluginPath, "skills", "SKILL.md"), input.skillContent ?? "# Example\n", "utf8");
  return pluginPath;
}

describe("PluginCatalog", () => {
  it("indexes only declarative packages and preserves the enabled choice when contents change", async () => {
    const rootPath = await mkdtemp(path.join(os.tmpdir(), "agent-plugin-"));
    temporaryDirectories.push(rootPath);
    const pluginPath = await writePlugin(rootPath);
    const settings = new SettingsJsoncFile(path.join(rootPath, "settings.jsonc"));
    const catalog = new PluginCatalog(settings, rootPath);

    const first = await catalog.synchronize();
    expect(first.rejected).toEqual([]);
    expect(first.plugins).toEqual([
      expect.objectContaining({
        enabled: true,
        id: "example.plugin",
        name: "Example Plugin",
        rootPath: path.resolve(await realpath(pluginPath)),
        version: "1.0.0",
      }),
    ]);
    expect(first.plugins[0]?.contentHash).toMatch(/^[a-f0-9]{64}$/u);

    catalog.setEnabled("example.plugin", false);
    await writeFile(path.join(pluginPath, "skills", "SKILL.md"), "# Changed\n", "utf8");
    const second = await catalog.synchronize();
    expect(second.plugins[0]).toMatchObject({ enabled: false, id: "example.plugin" });
    expect(second.plugins[0]?.contentHash).not.toBe(first.plugins[0]?.contentHash);
    expect(settings.readValue("plugins")).toEqual([
      { enabled: false, id: "example.plugin" },
    ]);
  });

  it("rejects invalid or unsafe manifests without preventing other packages from being cataloged", async () => {
    const rootPath = await mkdtemp(path.join(os.tmpdir(), "agent-plugin-"));
    temporaryDirectories.push(rootPath);
    await writePlugin(rootPath);
    const invalidPath = path.join(rootPath, "unsafe-plugin");
    await mkdir(invalidPath, { recursive: true });
    await writeFile(path.join(invalidPath, "plugin.json"), JSON.stringify({
      id: "unsafe.plugin",
      manifestVersion: 1,
      mcp: [],
      name: "Unsafe Plugin",
      skills: ["../outside"],
      templates: [],
      version: "1.0.0",
    }), "utf8");
    const catalog = new PluginCatalog(
      new SettingsJsoncFile(path.join(rootPath, "settings.jsonc")),
      rootPath,
    );

    const result = await catalog.synchronize();
    expect(result.plugins.map((plugin) => plugin.id)).toEqual(["example.plugin"]);
    expect(result.rejected).toEqual([
      expect.objectContaining({ directoryName: "unsafe-plugin" }),
    ]);
  });

  it("imports legacy Plugin enable flags before the SQL catalog is removed", async () => {
    const rootPath = await mkdtemp(path.join(os.tmpdir(), "agent-plugin-migration-"));
    temporaryDirectories.push(rootPath);
    const databasePath = path.join(rootPath, "db.sqlite");
    const database = new DatabaseSync(databasePath);
    database.exec(`
      CREATE TABLE plugin_catalog (
        id TEXT PRIMARY KEY,
        enabled INTEGER NOT NULL
      );
      INSERT INTO plugin_catalog (id, enabled) VALUES ('example.plugin', 0);
    `);
    database.close();
    const settings = new SettingsJsoncFile(path.join(rootPath, "settings.jsonc"));

    migrateLegacyPluginSettings(settings, databasePath);

    expect(settings.readValue("plugins")).toEqual([
      { enabled: false, id: "example.plugin" },
    ]);
  });

  it("supports v2 contributions manifests, JSON MCP contributions, enabled directory filters, and change listeners", async () => {
    const rootPath = await mkdtemp(path.join(os.tmpdir(), "agent-plugin-v2-"));
    temporaryDirectories.push(rootPath);
    const pluginPath = path.join(rootPath, "office-pack");
    await mkdir(path.join(pluginPath, "skills", "office-guide"), { recursive: true });
    await mkdir(path.join(pluginPath, "mcp"), { recursive: true });
    await mkdir(path.join(pluginPath, "templates"), { recursive: true });
    await writeFile(path.join(pluginPath, "skills", "office-guide", "SKILL.md"), "---\nname: office-guide\ndescription: Format office docs.\n---\n\nKeep styles.\n", "utf8");
    await writeFile(path.join(pluginPath, "mcp", "office-mcp.json"), JSON.stringify({
      args: [],
      command: "node",
      id: "office-mcp",
      name: "Office MCP",
      transport: "stdio",
    }), "utf8");
    await writeFile(path.join(pluginPath, "plugin.json"), JSON.stringify({
      contributions: {
        fileViewers: [{ editable: true, extensions: [".docx"], id: "aster.office.viewer", title: "Word 预览" }],
        mcp: ["mcp/office-mcp.json"],
        skills: ["skills"],
        templates: ["templates"],
      },
      description: "Office full-stack plugin",
      id: "aster.office",
      manifestVersion: 2,
      name: "Office 套件",
      targets: ["desktop", "web"],
      trustTier: "builtin",
      version: "0.2.0",
    }), "utf8");

    const catalog = new PluginCatalog(
      new SettingsJsoncFile(path.join(rootPath, "settings.jsonc")),
      rootPath,
    );
    let changeEvents = 0;
    const dispose = catalog.onChanged(() => {
      changeEvents += 1;
    });

    const synced = await catalog.synchronize();
    expect(synced.rejected).toEqual([]);
    expect(synced.plugins[0]).toMatchObject({
      description: "Office full-stack plugin",
      grantedPermissions: ["skills", "templates", "mcp:stdio", "ui:file-viewer"],
      id: "aster.office",
      mcpCount: 1,
      requestedPermissions: ["skills", "templates", "mcp:stdio", "ui:file-viewer"],
      skillCount: 1,
      templateCount: 1,
      trustTier: "local",
    });
    expect(catalog.listEnabledSkillDirectories()).toHaveLength(1);
    expect(catalog.listEnabledMcpPaths()).toHaveLength(1);
    expect(changeEvents).toBe(1);

    catalog.setEnabled("aster.office", false);
    expect(catalog.listEnabledSkillDirectories()).toEqual([]);
    expect(catalog.listEnabledMcpPaths()).toEqual([]);
    expect(changeEvents).toBe(2);
    dispose();
  });

  it("exposes builtin capability plugins, persists toggle state, and blocks uninstallation", async () => {
    const rootPath = await mkdtemp(path.join(os.tmpdir(), "agent-plugin-builtin-"));
    temporaryDirectories.push(rootPath);
    const catalog = new PluginCatalog(
      new SettingsJsoncFile(path.join(rootPath, "settings.jsonc")),
      rootPath,
    );

    const builtins = catalog.listBuiltinPlugins();
    expect(builtins.map((plugin) => plugin.id)).toEqual([
      "builtin.office",
      "builtin.preview-libraries",
      "builtin.browser",
      "builtin.computer-use",
      "builtin.terminal",
      "builtin.app-manual",
      "builtin.usage-telemetry",
    ]);
    expect(catalog.list()).toEqual([]);
    expect(catalog.listAll()).toHaveLength(7);
    expect(catalog.isBuiltinEnabled("builtin.preview-libraries")).toBe(false);
    expect(catalog.setEnabled("builtin.preview-libraries", true).enabled).toBe(true);
    expect(catalog.setEnabled("builtin.preview-libraries", false).enabled).toBe(false);
    expect(catalog.isBuiltinEnabled("builtin.office")).toBe(true);

    const disabled = catalog.setEnabled("builtin.office", false);
    expect(disabled.enabled).toBe(false);
    expect(catalog.isBuiltinEnabled("builtin.office")).toBe(false);
    expect(catalog.list()).toEqual([]);

    await expect(uninstallLocalPlugin(rootPath, "builtin.office", catalog)).rejects.toThrow("不支持卸载");
  });

  it("wires builtin.terminal into createBuiltinToolPlugins and toggles availability cleanly", () => {
    let terminalEnabled = true;
    const terminalTool = new WorkspaceTerminalTool(
      new WorkspaceTerminalTabController(),
      {} as unknown as ConstructorParameters<typeof WorkspaceTerminalTool>[1],
      {} as unknown as ConstructorParameters<typeof WorkspaceTerminalTool>[2],
    );
    const plugins = createBuiltinToolPlugins({
      isPluginEnabled: (pluginId) => (pluginId === "builtin.terminal" ? terminalEnabled : true),
      workspaceTerminalTool: terminalTool,
    });
    const index = createToolPluginIndex(plugins);
    expect(index.hasPlugin("builtin.terminal")).toBe(true);
    expect(plugins[0]?.isAvailable?.({ projectId: "project-1" })).toBe(true);
    expect(plugins[0]?.isAvailable?.({ projectId: undefined })).toBe(false);

    terminalEnabled = false;
    expect(plugins[0]?.isAvailable?.({ projectId: "project-1" })).toBe(false);
  });

  it("resolves enabled disk plugin themes by qualified or bare id and resolves builtin themes", async () => {
    const rootPath = await mkdtemp(path.join(os.tmpdir(), "agent-plugin-theme-"));
    temporaryDirectories.push(rootPath);
    const pluginPath = path.join(rootPath, "custom-theme");
    await mkdir(pluginPath, { recursive: true });
    await writeFile(path.join(pluginPath, "plugin.json"), JSON.stringify({
      contributions: {
        themes: [
          {
            baseAppearance: "dark",
            id: "nord-night",
            name: "Nord Night",
            tokens: {
              "--app-accent": "#88c0d0",
              "--app-panel": "#2e3440",
            },
          },
        ],
      },
      id: "custom.theme",
      manifestVersion: 2,
      name: "Custom Theme",
      version: "1.0.0",
    }), "utf8");

    const catalog = new PluginCatalog(
      new SettingsJsoncFile(path.join(rootPath, "settings.jsonc")),
      rootPath,
    );
    await catalog.synchronize();

    expect(catalog.resolveEnabledTheme("builtin.themes:midnight-ocean")?.tokens["--app-panel"]).toBe("#0f192d");
    expect(catalog.resolveEnabledTheme("midnight-ocean")?.tokens["--app-panel"]).toBe("#0f192d");
    expect(catalog.resolveEnabledTheme("custom.theme:nord-night")?.tokens["--app-panel"]).toBe("#2e3440");
    expect(catalog.resolveEnabledTheme("nord-night")?.tokens["--app-panel"]).toBe("#2e3440");
    expect(catalog.listEnabledThemes().map((theme) => theme.id)).toEqual(["nord-night"]);

    catalog.setEnabled("custom.theme", false);
    expect(catalog.resolveEnabledTheme("custom.theme:nord-night")).toBeNull();
    expect(catalog.resolveEnabledTheme("   ")).toBeNull();
  });

  it("enforces community default permission gates, prevents newly added privilege escalation, and persists setPermissions", async () => {
    const rootPath = await mkdtemp(path.join(os.tmpdir(), "agent-plugin-perms-"));
    temporaryDirectories.push(rootPath);
    const pluginDir = path.join(rootPath, "community-suite");
    await mkdir(path.join(pluginDir, "skills", "guide"), { recursive: true });
    await mkdir(path.join(pluginDir, "mcp"), { recursive: true });
    await writeFile(
      path.join(pluginDir, "skills", "guide", "SKILL.md"),
      "---\nname: guide\ndescription: Community guide.\n---\n\nFollow rules.\n",
      "utf8",
    );
    await writeFile(
      path.join(pluginDir, "mcp", "servers.json"),
      JSON.stringify({
        mcpServers: [
          {
            args: ["server.js"],
            command: process.execPath,
            id: "comm-stdio",
            name: "Community Stdio",
            transport: "stdio",
          },
          {
            args: [],
            command: null,
            id: "comm-http",
            name: "Community HTTP",
            transport: "streamable-http",
            url: "https://example.test/mcp",
          },
        ],
      }),
      "utf8",
    );
    await writeFile(
      path.join(pluginDir, "plugin.json"),
      JSON.stringify({
        contributions: {
          mcp: ["mcp/servers.json"],
          skills: ["skills"],
          themes: [{
            baseAppearance: "dark",
            id: "dawn",
            name: "Dawn",
            tokens: { "--app-accent": "#f59e0b" },
          }],
        },
        id: "community.suite",
        manifestVersion: 2,
        name: "Community Suite",
        trustTier: "community",
        version: "1.0.0",
      }),
      "utf8",
    );

    const settings = new SettingsJsoncFile(path.join(rootPath, "settings.jsonc"));
    const catalog = new PluginCatalog(settings, rootPath);
    const initial = await catalog.synchronize();

    expect(initial.plugins[0]).toMatchObject({
      grantedPermissions: ["themes", "skills"],
      id: "community.suite",
      requestedPermissions: ["themes", "skills", "mcp:http", "mcp:stdio"],
      trustTier: "community",
    });
    expect(catalog.listEnabledSkillDirectories()).toHaveLength(1);
    expect(catalog.listEnabledThemes()).toHaveLength(1);
    expect(catalog.listEnabledMcpPaths()).toEqual([]);
    expect(catalog.listEnabledMcpServerEntries()).toEqual([]);

    // Built-in capability plugins cannot override permissions via setPermissions.
    expect(() => catalog.setPermissions("builtin.office", [])).toThrow("系统内置插件权限");

    // Granting mcp:http exposes ONLY the HTTP server, still blocking stdio.
    const withHttp = catalog.setPermissions("community.suite", ["themes", "skills", "mcp:http"]);
    expect(withHttp.grantedPermissions).toEqual(["themes", "skills", "mcp:http"]);
    expect(catalog.listEnabledMcpServerEntries().map((entry) => entry.server.id)).toEqual(["comm-http"]);

    // Revoking themes immediately hides theme without disabling skills or HTTP MCP.
    catalog.setPermissions("community.suite", ["skills", "mcp:http"]);
    expect(catalog.listEnabledThemes()).toEqual([]);
    expect(catalog.resolveEnabledTheme("community.suite:dawn")).toBeNull();
    expect(catalog.listEnabledSkillDirectories()).toHaveLength(1);

    // Persisted grants reload across synchronize() and intersect safely with requestedPermissions.
    const reloaded = new PluginCatalog(settings, rootPath);
    const reSynced = await reloaded.synchronize();
    expect(reSynced.plugins[0]?.grantedPermissions).toEqual(["skills", "mcp:http"]);
  });

  it("validates and persists configuration for builtin.usage-telemetry across reloads", async () => {
    const rootPath = await mkdtemp(path.join(os.tmpdir(), "agent-plugin-usage-cfg-"));
    temporaryDirectories.push(rootPath);
    const settingsFile = path.join(rootPath, "settings.jsonc");
    const catalog = new PluginCatalog(new SettingsJsoncFile(settingsFile), rootPath);

    const defaults = catalog.getConfig("builtin.usage-telemetry");
    expect(defaults).toEqual({
      hideZeroContextItems: true,
      showCacheHitRate: true,
      showContextRing: true,
      showFirstTokenLatency: false,
      showSpeed: true,
      showTokenCount: false,
      telemetryPlacement: "header",
    });

    const updated = catalog.setConfig("builtin.usage-telemetry", {
      showFirstTokenLatency: true,
      telemetryPlacement: "composer",
    });
    expect(updated.showFirstTokenLatency).toBe(true);
    expect(updated.telemetryPlacement).toBe("composer");
    expect(updated.showSpeed).toBe(true);

    expect(() =>
      catalog.setConfig("builtin.usage-telemetry", { unknownKey: true }),
    ).toThrow("未知插件配置项");
    expect(() =>
      catalog.setConfig("builtin.usage-telemetry", { telemetryPlacement: "invalid" }),
    ).toThrow("取值不在允许选项内");

    const reloaded = new PluginCatalog(new SettingsJsoncFile(settingsFile), rootPath);
    const detail = await reloaded.getPluginDetail("builtin.usage-telemetry");
    expect(detail.configSchema.length).toBeGreaterThan(0);
    expect(detail.configValues).toMatchObject({
      showFirstTokenLatency: true,
      telemetryPlacement: "composer",
    });
    expect(detail.readmeMarkdown).toContain("单胶囊遥测入口");
  });

  it("installs, toggles, and uninstalls the optional task board marketplace plugin", async () => {
    const rootPath = await mkdtemp(path.join(os.tmpdir(), "agent-plugin-task-board-"));
    temporaryDirectories.push(rootPath);
    const pluginsRoot = path.join(rootPath, "plugins");
    const settings = new SettingsJsoncFile(path.join(rootPath, "settings.jsonc"));
    const catalog = new PluginCatalog(settings, pluginsRoot);

    const marketplace = listMarketplacePlugins();
    const taskBoardItem = marketplace.find((item) => item.catalogId === TASK_BOARD_PLUGIN_ID);
    expect(taskBoardItem).toMatchObject({
      catalogId: TASK_BOARD_PLUGIN_ID,
      category: "workflow",
      name: "任务看板",
    });

    await catalog.synchronize();
    expect(catalog.list().some((plugin) => plugin.id === TASK_BOARD_PLUGIN_ID)).toBe(false);

    const installed = await installMarketplacePlugin(pluginsRoot, {
      catalogId: TASK_BOARD_PLUGIN_ID,
    });
    expect(installed.pluginId).toBe(TASK_BOARD_PLUGIN_ID);
    await catalog.synchronize();
    expect(catalog.list().find((plugin) => plugin.id === TASK_BOARD_PLUGIN_ID)?.enabled).toBe(true);

    catalog.setEnabled(TASK_BOARD_PLUGIN_ID, false);
    expect(catalog.list().find((plugin) => plugin.id === TASK_BOARD_PLUGIN_ID)?.enabled).toBe(false);

    await uninstallLocalPlugin(pluginsRoot, TASK_BOARD_PLUGIN_ID, catalog);
    await catalog.synchronize();
    expect(catalog.list().some((plugin) => plugin.id === TASK_BOARD_PLUGIN_ID)).toBe(false);
  });

  it("installs, configures, toggles, and uninstalls the optional local browser CDP marketplace plugin", async () => {
    const rootPath = await mkdtemp(path.join(os.tmpdir(), "agent-plugin-local-browser-"));
    temporaryDirectories.push(rootPath);
    const pluginsRoot = path.join(rootPath, "plugins");
    const settings = new SettingsJsoncFile(path.join(rootPath, "settings.jsonc"));
    const catalog = new PluginCatalog(settings, pluginsRoot);

    await catalog.synchronize();
    expect(catalog.isInstalledEnabled(LOCAL_BROWSER_CDP_PLUGIN_ID)).toBe(false);

    const installed = await installMarketplacePlugin(pluginsRoot, {
      catalogId: LOCAL_BROWSER_CDP_PLUGIN_ID,
    });
    expect(installed.pluginId).toBe(LOCAL_BROWSER_CDP_PLUGIN_ID);
    await catalog.synchronize();
    expect(catalog.isInstalledEnabled(LOCAL_BROWSER_CDP_PLUGIN_ID)).toBe(true);

    const record = catalog.list().find((plugin) => plugin.id === LOCAL_BROWSER_CDP_PLUGIN_ID);
    expect(record).toMatchObject({
      enabled: true,
      hasConfigSchema: true,
      skillCount: 1,
    });
    const detail = await catalog.getPluginDetail(LOCAL_BROWSER_CDP_PLUGIN_ID);
    expect(detail.configSchema.length).toBeGreaterThanOrEqual(7);
    expect(detail.configValues).toMatchObject({
      browserTarget: "auto",
      connectionMode: "managed",
      ignoreCertificateErrors: true,
      keepOpenOnFinish: true,
    });

    catalog.setEnabled(LOCAL_BROWSER_CDP_PLUGIN_ID, false);
    expect(catalog.isInstalledEnabled(LOCAL_BROWSER_CDP_PLUGIN_ID)).toBe(false);

    await uninstallLocalPlugin(pluginsRoot, LOCAL_BROWSER_CDP_PLUGIN_ID, catalog);
    await catalog.synchronize();
    expect(catalog.isInstalledEnabled(LOCAL_BROWSER_CDP_PLUGIN_ID)).toBe(false);
  });
});
