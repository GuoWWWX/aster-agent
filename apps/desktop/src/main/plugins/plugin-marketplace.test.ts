import { mkdtemp, rm } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { SettingsJsoncFile } from "../settings/settings-jsonc-file.js";
import { PluginCatalog } from "./plugin-catalog.js";
import { uninstallLocalPlugin } from "./plugin-installer.js";
import { installMarketplacePlugin, listMarketplacePlugins } from "./plugin-marketplace.js";

const temporaryDirectories: string[] = [];

afterEach(async () => {
  await Promise.all(
    temporaryDirectories.splice(0).map((directory) => rm(directory, { force: true, recursive: true })),
  );
});

describe("plugin-marketplace", () => {
  it("lists curated marketplace entries covering themes, skills, tools, and workflow", () => {
    const items = listMarketplacePlugins();
    expect(items.length).toBe(11);
    expect(new Set(items.map((item) => item.category))).toEqual(
      new Set(["theme", "skills", "tools", "workflow"]),
    );
  });

  it("installs every curated marketplace plugin cleanly into PluginCatalog with marketplace source", async () => {
    const rootPath = await mkdtemp(path.join(os.tmpdir(), "aster-plugin-market-"));
    temporaryDirectories.push(rootPath);
    const pluginsDir = path.join(rootPath, "plugins");
    const items = listMarketplacePlugins();

    for (const item of items) {
      const installed = await installMarketplacePlugin(pluginsDir, { catalogId: item.catalogId });
      expect(installed.pluginId).toBe(item.catalogId);
    }

    const catalog = new PluginCatalog(new SettingsJsoncFile(path.join(rootPath, "settings.jsonc")), pluginsDir);
    const synced = await catalog.synchronize();
    expect(synced.rejected).toEqual([]);
    expect(synced.plugins).toHaveLength(items.length);

    for (const item of items) {
      const entry = synced.plugins.find((plugin) => plugin.id === item.catalogId);
      expect(entry).toMatchObject({
        enabled: true,
        id: item.catalogId,
        mcpCount: item.mcpCount,
        skillCount: item.skillCount,
        source: {
          catalogId: item.catalogId,
          kind: "marketplace",
        },
        themeCount: item.themeCount,
        trustTier: "local",
      });
    }

    await expect(
      installMarketplacePlugin(pluginsDir, { catalogId: "aster.theme.nord-frost" }),
    ).rejects.toThrow("已安装");

    await uninstallLocalPlugin(pluginsDir, "aster.theme.nord-frost", catalog);
    expect(catalog.list().some((plugin) => plugin.id === "aster.theme.nord-frost")).toBe(false);
  });
});
