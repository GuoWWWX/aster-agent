import { describe, expect, it } from "vitest";
import { applicationAppearanceConfigurationSchema } from "./application-settings.js";
import {
  createPluginTemplateInputSchema,
  installMarketplacePluginInputSchema,
  installPluginFromGithubInputSchema,
  pluginManifestSchema,
  pluginMarketplaceItemSchema,
  pluginSourceSchema,
  pluginThemeContributionSchema,
} from "./plugin.js";
import { officeDocumentPreviewSchema } from "./project.js";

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
      themeMode: "light",
    });
    expect(appearance.themeId).toBeNull();
  });
});
