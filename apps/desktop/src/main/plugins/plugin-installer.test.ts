import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import JSZip from "jszip";
import { afterEach, describe, expect, it, vi } from "vitest";
import { SettingsJsoncFile } from "../settings/settings-jsonc-file.js";
import { PluginCatalog } from "./plugin-catalog.js";
import {
  createPluginTemplate,
  installPluginFromGithub,
  parseGithubPluginReference,
  uninstallLocalPlugin,
} from "./plugin-installer.js";

const temporaryDirectories: string[] = [];

afterEach(async () => {
  await Promise.all(
    temporaryDirectories.splice(0).map((directory) => rm(directory, { force: true, recursive: true })),
  );
});

describe("plugin-installer", () => {
  it("parses shorthand and HTTPS GitHub plugin references and rejects unsafe inputs", () => {
    expect(parseGithubPluginReference({ repository: "aster-dev/ocean-theme@v1.0" })).toEqual({
      owner: "aster-dev",
      ref: "v1.0",
      repo: "ocean-theme",
    });
    expect(parseGithubPluginReference({
      repository: "https://github.com/aster-dev/suite/tree/main/packages/theme-pack",
    })).toEqual({
      owner: "aster-dev",
      ref: "main",
      repo: "suite",
      subPath: "packages/theme-pack",
    });

    expect(() => parseGithubPluginReference({ repository: "https://evil.example/owner/repo" })).toThrow();
    expect(() => parseGithubPluginReference({ repository: "https://user:pass@github.com/owner/repo" })).toThrow();
    expect(() => parseGithubPluginReference({ repository: "owner/repo", subPath: "../outside" })).toThrow();
  });

  it("scaffolds a theme template plugin that PluginCatalog immediately catalogs", async () => {
    const rootPath = await mkdtemp(path.join(os.tmpdir(), "aster-plugin-tpl-"));
    temporaryDirectories.push(rootPath);
    const pluginsDir = path.join(rootPath, "plugins");

    await createPluginTemplate(pluginsDir, {
      id: "custom.aurora",
      name: "极光主题",
      template: "theme",
    });

    const catalog = new PluginCatalog(new SettingsJsoncFile(path.join(rootPath, "settings.jsonc")), pluginsDir);
    const synced = await catalog.synchronize();
    expect(synced.rejected).toEqual([]);
    expect(synced.plugins).toHaveLength(1);
    expect(synced.plugins[0]).toMatchObject({
      id: "custom.aurora",
      themeCount: 1,
      trustTier: "local",
    });
    expect(catalog.listEnabledThemes()).toHaveLength(1);
  });

  it("installs a plugin from GitHub zip, enforces community tier, and uninstalls cleanly", async () => {
    const rootPath = await mkdtemp(path.join(os.tmpdir(), "aster-plugin-gh-"));
    temporaryDirectories.push(rootPath);
    const pluginsDir = path.join(rootPath, "plugins");
    await mkdir(pluginsDir, { recursive: true });

    const archive = new JSZip();
    archive.file("demo-repo-main/plugin.json", JSON.stringify({
      contributions: {
        themes: [{
          baseAppearance: "dark",
          id: "gh-sky",
          name: "GitHub Sky",
          tokens: { "--app-accent": "#38bdf8" },
        }],
      },
      id: "community.gh-sky",
      manifestVersion: 2,
      name: "GH Sky",
      trustTier: "builtin", // Must be downgraded to community on install.
      version: "1.0.0",
    }));
    const zipBuffer = await archive.generateAsync({ type: "nodebuffer" });

    const mockFetch = vi.fn((url: string | URL | Request) => {
      const target = typeof url === "string" ? url : url instanceof URL ? url.href : url.url;
      if (target.startsWith("https://api.github.com/repos/")) {
        return Promise.resolve(new Response(JSON.stringify({ default_branch: "main" }), { status: 200 }));
      }
      return Promise.resolve(new Response(new Uint8Array(zipBuffer), { status: 200 }));
    }) as unknown as typeof fetch;

    const installed = await installPluginFromGithub(pluginsDir, { repository: "demo/repo" }, mockFetch);
    expect(installed.pluginId).toBe("community.gh-sky");

    const catalog = new PluginCatalog(new SettingsJsoncFile(path.join(rootPath, "settings.jsonc")), pluginsDir);
    const synced = await catalog.synchronize();
    expect(synced.rejected).toEqual([]);
    expect(synced.plugins[0]).toMatchObject({
      id: "community.gh-sky",
      source: { kind: "github", ref: "main", repository: "demo/repo" },
      themeCount: 1,
      trustTier: "community",
    });

    await uninstallLocalPlugin(pluginsDir, "community.gh-sky", catalog);
    expect(catalog.list()).toEqual([]);
  });

  it("loads inline and relative JSON themes inside PluginCatalog", async () => {
    const rootPath = await mkdtemp(path.join(os.tmpdir(), "aster-plugin-themes-"));
    temporaryDirectories.push(rootPath);
    const pluginDir = path.join(rootPath, "theme-pack");
    await mkdir(path.join(pluginDir, "themes"), { recursive: true });
    await writeFile(path.join(pluginDir, "themes", "extra.json"), JSON.stringify({
      baseAppearance: "light",
      id: "solar",
      name: "Solar",
      tokens: { "--app-accent": "#f59e0b" },
    }), "utf8");
    await writeFile(path.join(pluginDir, "plugin.json"), JSON.stringify({
      contributions: { themes: ["themes/extra.json"] },
      id: "demo.solar",
      manifestVersion: 2,
      name: "Solar Pack",
      version: "0.1.0",
    }), "utf8");

    const catalog = new PluginCatalog(new SettingsJsoncFile(path.join(rootPath, "settings.jsonc")), rootPath);
    const result = await catalog.synchronize();
    expect(result.rejected).toEqual([]);
    expect(catalog.listEnabledThemes().map((t) => t.id)).toEqual(["solar"]);
  });
});
