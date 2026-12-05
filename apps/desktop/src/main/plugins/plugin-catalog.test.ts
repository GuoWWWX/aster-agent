import { mkdir, mkdtemp, realpath, rm, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { DatabaseSync } from "node:sqlite";
import { afterEach, describe, expect, it } from "vitest";

import { SettingsJsoncFile } from "../settings/settings-jsonc-file.js";
import { PluginCatalog, migrateLegacyPluginSettings } from "./plugin-catalog.js";
import { uninstallLocalPlugin } from "./plugin-installer.js";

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
      id: "aster.office",
      mcpCount: 1,
      skillCount: 1,
      templateCount: 1,
      trustTier: "builtin",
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
      "builtin.browser",
      "builtin.computer-use",
      "builtin.app-manual",
    ]);
    expect(catalog.list()).toEqual([]);
    expect(catalog.listAll()).toHaveLength(4);
    expect(catalog.isBuiltinEnabled("builtin.office")).toBe(true);

    const disabled = catalog.setEnabled("builtin.office", false);
    expect(disabled.enabled).toBe(false);
    expect(catalog.isBuiltinEnabled("builtin.office")).toBe(false);
    expect(catalog.list()).toEqual([]);

    await expect(uninstallLocalPlugin(rootPath, "builtin.office", catalog)).rejects.toThrow("不支持卸载");
  });
});
