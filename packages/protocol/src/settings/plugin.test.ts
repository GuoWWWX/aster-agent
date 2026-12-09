import { describe, expect, it } from "vitest";
import { applicationAppearanceConfigurationSchema } from "./application-settings.js";
import {
  AIR_DEFAULT_DARK_TOKENS,
  AIR_DEFAULT_LIGHT_TOKENS,
  BUILTIN_THEMES_PLUGIN_ID,
  BUILTIN_THEME_CONTRIBUTIONS,
  findBuiltinThemeContribution,
  isAdaptiveTheme,
  resolveThemeTokensForAppearance,
} from "./builtin-themes.js";
import {
  appearanceWallpaperConfigurationSchema,
  BUILTIN_ICON_THEMES,
  BUILTIN_WALLPAPER_PRESETS,
  DEFAULT_APPEARANCE_WALLPAPER,
  DEFAULT_ICON_THEME_ID,
} from "./wallpaper.js";
import {
  createPluginTemplateInputSchema,
  getPluginDetailInputSchema,
  installMarketplacePluginInputSchema,
  installPluginFromGithubInputSchema,
  PLUGIN_HIGH_RISK_PERMISSIONS,
  PLUGIN_PERMISSION_RISK_LEVEL,
  PLUGIN_SAFE_DEFAULT_PERMISSIONS,
  pluginCatalogEntrySchema,
  pluginDetailSchema,
  pluginManifestSchema,
  pluginMarketplaceItemSchema,
  pluginPermissionSchema,
  pluginSourceSchema,
  pluginThemeContributionSchema,
  readPluginUiEntryInputSchema,
  setPluginConfigInputSchema,
  setPluginPermissionsInputSchema,
} from "./plugin.js";
import { officeDocumentPreviewSchema } from "../workspace/project.js";

describe("pluginManifestSchema", () => {
  it("accepts a full-stack Office plugin manifest declaring file viewers, tools, and skills", () => {
    const parsed = pluginManifestSchema.parse({
      id: "aster.office",
      name: "Office 文档查看与编辑",
      version: "0.1.0",
      description: "支持 Word / Excel / PPT 预览与结构化编辑",
      trustTier: "builtin",
      targets: ["desktop", "web", "cli"],
      contributions: {
        tools: ["office_read_doc", "office_patch_doc", "office_edit_sheet"],
        skills: ["office-formatting-guide"],
        fileViewers: [
          {
            id: "aster.office.viewer",
            title: "Office 文档预览与编辑",
            extensions: [".docx", ".xlsx", ".pptx"],
            editable: true,
            priority: 100,
          },
        ],
        workspaceTabs: [
          {
            id: "aster.office.outline",
            title: "文档大纲",
            icon: "FileSpreadsheet",
            singleton: false,
          },
        ],
        commands: [
          {
            id: "aster.office.export-pdf",
            title: "导出为 PDF",
            slot: "toolbar",
          },
        ],
      },
    });

    expect(parsed.id).toBe("aster.office");
    expect(parsed.contributions.fileViewers?.[0]?.extensions).toEqual([".docx", ".xlsx", ".pptx"]);
  });

  it("rejects invalid plugin IDs and malformed file extension filters", () => {
    expect(() => pluginManifestSchema.parse({
      id: "Invalid Plugin ID!",
      name: "Bad",
      version: "1.0.0",
      trustTier: "community",
      contributions: {},
    })).toThrow();

    expect(() => pluginManifestSchema.parse({
      id: "aster.bad-viewer",
      name: "Bad Viewer",
      version: "1.0.0",
      trustTier: "local",
      contributions: {
        fileViewers: [
          {
            id: "aster.bad-viewer.view",
            title: "Broken",
            extensions: ["docx"],
            editable: false,
          },
        ],
      },
    })).toThrow();
  });

  it("validates theme plugin tokens strictly against CSS injection", () => {
    const valid = pluginThemeContributionSchema.parse({
      baseAppearance: "dark",
      id: "ocean",
      name: "Ocean",
      tokens: {
        "--app-accent": "#38bdf8",
        "--app-canvas": "#0f172a",
      },
    });
    expect(valid.tokens["--app-accent"]).toBe("#38bdf8");

    expect(() => pluginThemeContributionSchema.parse({
      baseAppearance: "dark",
      id: "bad-key",
      name: "Bad",
      tokens: {
        "--other-var": "#000",
      },
    })).toThrow();

    expect(() => pluginThemeContributionSchema.parse({
      baseAppearance: "light",
      id: "bad-val",
      name: "Injected",
      tokens: {
        "--app-canvas": "url(https://evil.test/x.png)",
      },
    })).toThrow();

    expect(() => pluginThemeContributionSchema.parse({
      baseAppearance: "light",
      id: "bad-semi",
      name: "Semi",
      tokens: {
        "--app-canvas": "#fff; body { display: none; }",
      },
    })).toThrow();
  });

  it("validates plugin template, GitHub install inputs, Office previews, and themeId default", () => {
    expect(createPluginTemplateInputSchema.parse({
      id: "custom.nord",
      name: "Nord Theme",
      template: "theme",
    }).template).toBe("theme");

    expect(installPluginFromGithubInputSchema.parse({
      repository: "owner/repo",
    }).repository).toBe("owner/repo");

    expect(pluginSourceSchema.parse({
      kind: "marketplace",
      catalogId: "aster.theme.nord",
    })).toEqual({
      kind: "marketplace",
      catalogId: "aster.theme.nord",
    });

    expect(installMarketplacePluginInputSchema.parse({
      catalogId: "aster.theme.nord",
    }).catalogId).toBe("aster.theme.nord");

    expect(pluginMarketplaceItemSchema.parse({
      author: "Aster 团队",
      catalogId: "aster.theme.nord",
      category: "theme",
      description: "北欧蓝灰暗色主题",
      featured: true,
      highlights: ["1 套桌面配色主题"],
      keywords: ["nord", "主题"],
      mcpCount: 0,
      name: "Nord Frost 极地蓝主题",
      skillCount: 0,
      themeCount: 1,
      themes: [
        {
          baseAppearance: "dark",
          id: "nord-frost",
          name: "Nord Frost",
          tokens: {
            "--app-accent": "#88c0d0",
            "--app-canvas": "#2e3440",
          },
        },
      ],
      version: "1.0.0",
    }).catalogId).toBe("aster.theme.nord");

    expect(officeDocumentPreviewSchema.parse({
      byteLength: 120,
      headings: ["H1"],
      html: "<h1>H1</h1>",
      kind: "docx",
      name: "report.docx",
      path: "docs/report.docx",
      plainTextPreview: "H1",
      projectId: "11111111-1111-4111-8111-111111111111",
      stats: { paragraphs: 1, tables: 0, words: 1 },
      warnings: [],
    }).kind).toBe("docx");

    const appearance = applicationAppearanceConfigurationSchema.parse({
      filePanelOpen: true,
      filePanelWidth: 560,
      projectNavigatorOpen: true,
      projectNavigatorWidth: 320,
      themeMode: "system",
    });
    expect(appearance.themeId).toBeNull();
    expect(appearance.themeMode).toBe("system");
    expect(appearance.iconThemeId).toBe(DEFAULT_ICON_THEME_ID);
    expect(appearance.wallpaper).toEqual(DEFAULT_APPEARANCE_WALLPAPER);

    const legacyAppearance = applicationAppearanceConfigurationSchema.parse({
      filePanelOpen: true,
      filePanelWidth: 560,
      projectNavigatorOpen: true,
      projectNavigatorWidth: 320,
      themeMode: "dark",
    });
    expect(legacyAppearance.themeMode).toBe("dark");
    expect(legacyAppearance.iconThemeId).toBe("default");
    expect(legacyAppearance.wallpaper.kind).toBe("none");
  });

  it("validates shared adaptive builtin themes, Air defaults, icon themes, and wallpaper presets", () => {
    expect(BUILTIN_THEMES_PLUGIN_ID).toBe("builtin.themes");
    expect(BUILTIN_THEME_CONTRIBUTIONS).toHaveLength(6);
    expect(AIR_DEFAULT_LIGHT_TOKENS["--app-panel"]).toBe("#f3f5f9");
    expect(AIR_DEFAULT_LIGHT_TOKENS["--app-canvas"]).toBe("#ffffff");
    expect(AIR_DEFAULT_LIGHT_TOKENS["--app-titlebar"]).toBe("#ffffff");
    expect(AIR_DEFAULT_DARK_TOKENS["--app-panel"]).toBe("#161618");
    expect(AIR_DEFAULT_DARK_TOKENS["--app-right-panel"]).toBe("#161618");
    expect(AIR_DEFAULT_DARK_TOKENS["--app-canvas"]).toBe("#121214");

    for (const theme of BUILTIN_THEME_CONTRIBUTIONS) {
      expect(pluginThemeContributionSchema.parse(theme)).toEqual(theme);
      expect(isAdaptiveTheme(theme)).toBe(true);
      const light = resolveThemeTokensForAppearance(theme, "light");
      const dark = resolveThemeTokensForAppearance(theme, "dark");
      expect(light.appearance).toBe("light");
      expect(dark.appearance).toBe("dark");
      expect(light.tokens["--app-panel"]).not.toBe(dark.tokens["--app-panel"]);
      expect(light.tokens["--app-titlebar"]).toBeDefined();
      expect(dark.tokens["--app-right-panel"]).toBeDefined();
    }

    const ocean = findBuiltinThemeContribution("builtin.themes:midnight-ocean");
    expect(ocean?.id).toBe("midnight-ocean");
    expect(ocean?.tokens["--app-panel"]).toBe("#0f192d");
    expect(findBuiltinThemeContribution("   ")).toBeNull();
    expect(findBuiltinThemeContribution("unknown:theme")).toBeNull();
    expect(BUILTIN_ICON_THEMES.length).toBeGreaterThanOrEqual(5);
    expect(BUILTIN_WALLPAPER_PRESETS.length).toBeGreaterThanOrEqual(5);

    expect(appearanceWallpaperConfigurationSchema.parse({})).toEqual(DEFAULT_APPEARANCE_WALLPAPER);
    expect(
      pluginManifestSchema.parse({
        author: "Aster Dev",
        contributions: { themes: [] },
        id: "demo.permissions",
        name: "Permission Demo",
        permissions: ["themes", "skills", "mcp:stdio"],
        trustTier: "community",
        version: "1.0.0",
      }).permissions,
    ).toEqual(["themes", "skills", "mcp:stdio"]);

    expect(pluginPermissionSchema.parse("mcp:stdio")).toBe("mcp:stdio");
    expect(pluginPermissionSchema.parse("code:tools")).toBe("code:tools");
    expect(() => pluginPermissionSchema.parse("arbitrary:exec")).toThrow();
    expect(PLUGIN_SAFE_DEFAULT_PERMISSIONS).toEqual(["themes", "skills", "templates"]);
    expect(PLUGIN_HIGH_RISK_PERMISSIONS).toEqual(["mcp:stdio", "mcp:http", "code:tools"]);
    expect(PLUGIN_PERMISSION_RISK_LEVEL["mcp:stdio"]).toBe("high");
    expect(PLUGIN_PERMISSION_RISK_LEVEL["mcp:http"]).toBe("medium");
    expect(PLUGIN_PERMISSION_RISK_LEVEL["code:tools"]).toBe("high");

    expect(
      createPluginTemplateInputSchema.parse({
        id: "demo.code-helper",
        name: "代码工具模板",
        template: "code-tool",
      }).template,
    ).toBe("code-tool");

    expect(
      getPluginDetailInputSchema.parse({ pluginId: "demo.code-helper" }).pluginId,
    ).toBe("demo.code-helper");
    expect(
      readPluginUiEntryInputSchema.parse({
        entryPath: "views/panel.html",
        pluginId: "demo.code-helper",
      }),
    ).toEqual({ entryPath: "views/panel.html", pluginId: "demo.code-helper" });
    expect(
      setPluginConfigInputSchema.parse({
        config: { enabledFeature: true, greeting: "hi", retries: 2 },
        pluginId: "demo.code-helper",
      }),
    ).toEqual({
      config: { enabledFeature: true, greeting: "hi", retries: 2 },
      pluginId: "demo.code-helper",
    });
    expect(
      pluginDetailSchema.parse({
        configSchema: [
          {
            default: "hello",
            key: "greeting",
            label: "问候语",
            type: "string",
          },
        ],
        configValues: { greeting: "hello" },
        hasMainEntry: true,
        mainEntry: "main.mjs",
        pluginId: "demo.code-helper",
        readmeMarkdown: "# Demo",
        runtimeTools: [
          {
            description: "Inspect text",
            name: "plugin__demo_code_helper__inspect",
            permissionCategory: "read",
          },
        ],
        screenshots: [
          {
            caption: "预览图",
            dataUrl: "data:image/svg+xml;base64,PHN2Zz48L3N2Zz4=",
            path: "assets/preview.svg",
          },
        ],
      }).hasMainEntry,
    ).toBe(true);

    expect(
      pluginCatalogEntrySchema.parse({
        contentHash: "a".repeat(64),
        enabled: true,
        grantedPermissions: ["themes"],
        id: "demo.permissions",
        name: "Permission Demo",
        requestedPermissions: ["themes", "mcp:stdio"],
        trustTier: "community",
        updatedAt: "2026-04-12T00:00:00.000Z",
        version: "1.0.0",
      }),
    ).toMatchObject({
      grantedPermissions: ["themes"],
      requestedPermissions: ["themes", "mcp:stdio"],
    });

    expect(
      setPluginPermissionsInputSchema.parse({
        grantedPermissions: ["themes", "skills"],
        pluginId: "demo.permissions",
      }),
    ).toEqual({
      grantedPermissions: ["themes", "skills"],
      pluginId: "demo.permissions",
    });

    expect(
      appearanceWallpaperConfigurationSchema.parse({
        kind: "preset",
        presetId: "dynamic:aurora",
        surfaceOpacity: 0,
      }).surfaceOpacity,
    ).toBe(0);
    expect(() =>
      appearanceWallpaperConfigurationSchema.parse({ surfaceOpacity: -0.01 }),
    ).toThrow();
    expect(() =>
      appearanceWallpaperConfigurationSchema.parse({ surfaceOpacity: 0.96 }),
    ).toThrow();
  });
});
