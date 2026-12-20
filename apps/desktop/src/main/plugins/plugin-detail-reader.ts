import { lstat, readFile, realpath } from "node:fs/promises";
import path from "node:path";
import {
  pluginDetailSchema,
  pluginUiEntryContentSchema,
  type PluginConfigField,
  type PluginConfigValues,
  type PluginDetail,
  type PluginPermission,
  type PluginRuntimeToolSummary,
  type PluginScreenshotAsset,
  type PluginScreenshotContribution,
  type PluginUiContributions,
  type PluginUiEntryContent,
} from "@agent/protocol";
import { isPathInsideRoot } from "@agent/core";
import { BUILTIN_PLUGIN_MARKDOWN_DOCS } from "./builtin-plugin-docs.js";

const MAX_README_BYTES = 256 * 1024;
const MAX_SCREENSHOT_BYTES = 2 * 1024 * 1024;
const MAX_UI_ENTRY_BYTES = 512 * 1024;

const SCREENSHOT_MIME_TYPES: Readonly<Record<string, string>> = {
  ".gif": "image/gif",
  ".jpeg": "image/jpeg",
  ".jpg": "image/jpeg",
  ".png": "image/png",
  ".svg": "image/svg+xml",
  ".webp": "image/webp",
};

async function resolveSafeRegularFile(
  rootPath: string,
  relativePath: string,
  maxBytes: number,
  allowedExtensions?: readonly string[],
): Promise<string | null> {
  if (rootPath.length === 0 || path.isAbsolute(relativePath)) return null;
  const segments = relativePath.split(/[\\/]/u);
  if (segments.some((segment) => segment === "" || segment === "." || segment === "..")) {
    return null;
  }
  const candidate = path.resolve(rootPath, relativePath);
  if (!isPathInsideRoot(rootPath, candidate)) return null;
  try {
    const stats = await lstat(candidate);
    if (stats.isSymbolicLink() || !stats.isFile() || stats.size > maxBytes) return null;
    const canonical = path.resolve(await realpath(candidate));
    if (!isPathInsideRoot(rootPath, canonical)) return null;
    if (allowedExtensions !== undefined) {
      const ext = path.extname(canonical).toLowerCase();
      if (!allowedExtensions.includes(ext)) return null;
    }
    return canonical;
  } catch {
    return null;
  }
}

/** Applies schema defaults first, then persisted per-plugin values. */
export function resolveMergedPluginConfig(
  schema: readonly PluginConfigField[],
  savedConfig: PluginConfigValues | undefined,
): PluginConfigValues {
  const merged: PluginConfigValues = {};
  for (const field of schema) {
    if (field.default !== undefined) {
      merged[field.key] = field.default;
    }
  }
  if (savedConfig !== undefined) {
    const allowedKeys = new Set(schema.map((field) => field.key));
    for (const [key, value] of Object.entries(savedConfig)) {
      if (schema.length === 0 || allowedKeys.has(key)) {
        merged[key] = value;
      }
    }
  }
  return merged;
}

/** Validates user-submitted config values against the plugin's declarative configSchema. */
export function validatePluginConfigUpdate(
  schema: readonly PluginConfigField[],
  rawConfig: PluginConfigValues,
): PluginConfigValues {
  if (schema.length === 0) {
    throw new Error("该插件未声明可配置参数（configSchema）。");
  }
  const fieldsByKey = new Map(schema.map((field) => [field.key, field]));
  const normalized: PluginConfigValues = {};

  for (const [key, value] of Object.entries(rawConfig)) {
    const field = fieldsByKey.get(key);
    if (field === undefined) {
      throw new Error(`未知插件配置项：${key}`);
    }
    if (field.type === "boolean") {
      if (typeof value !== "boolean") {
        throw new Error(`配置项「${field.label}」必须为布尔值。`);
      }
      normalized[key] = value;
      continue;
    }
    if (field.type === "number") {
      if (typeof value !== "number" || !Number.isFinite(value)) {
        throw new Error(`配置项「${field.label}」必须为有效数字。`);
      }
      normalized[key] = value;
      continue;
    }
    if (typeof value !== "string") {
      throw new Error(`配置项「${field.label}」必须为文本字符串。`);
    }
    if (field.type === "select" && field.options !== undefined && field.options.length > 0) {
      const allowed = new Set(field.options.map((option) => option.value));
      if (!allowed.has(value)) {
        throw new Error(`配置项「${field.label}」取值不在允许选项内。`);
      }
    }
    normalized[key] = value;
  }

  for (const field of schema) {
    if (!field.required) continue;
    const value = normalized[field.key];
    const missing = value === undefined || (typeof value === "string" && value.trim().length === 0);
    if (missing) {
      throw new Error(`请填写必填配置项「${field.label}」。`);
    }
  }
  return normalized;
}

/** Reads optional README Markdown and effect screenshots safely from disk for detail view. */
export async function readPluginDetailAssets(input: {
  configSchema: readonly PluginConfigField[];
  configValues: PluginConfigValues;
  hasMainEntry: boolean;
  mainEntry?: string;
  pluginId: string;
  readmeRelativePath?: string;
  rootPath: string;
  runtimeError?: string;
  runtimeTools: readonly PluginRuntimeToolSummary[];
  screenshots: readonly PluginScreenshotContribution[];
}): Promise<PluginDetail> {
  let readmeMarkdown = BUILTIN_PLUGIN_MARKDOWN_DOCS[input.pluginId];
  if (input.rootPath.length > 0) {
    const readmeCandidates = input.readmeRelativePath !== undefined
      ? [input.readmeRelativePath]
      : ["README.md", "readme.md"];
    for (const candidate of readmeCandidates) {
      const resolved = await resolveSafeRegularFile(input.rootPath, candidate, MAX_README_BYTES, [".md", ".markdown"]);
      if (resolved === null) continue;
      const text = await readFile(resolved, "utf8");
      if (!text.includes("\0") && text.trim().length > 0) {
        readmeMarkdown = text;
        break;
      }
    }
  }

  const loadedScreenshots: PluginScreenshotAsset[] = [];
  if (input.rootPath.length > 0) {
    for (const item of input.screenshots.slice(0, 6)) {
      const ext = path.extname(item.path).toLowerCase();
      const mimeType = SCREENSHOT_MIME_TYPES[ext];
      if (mimeType === undefined) continue;
      const resolved = await resolveSafeRegularFile(input.rootPath, item.path, MAX_SCREENSHOT_BYTES, [ext]);
      if (resolved === null) continue;
      const bytes = await readFile(resolved);
      loadedScreenshots.push({
        ...(item.caption === undefined ? {} : { caption: item.caption }),
        dataUrl: `data:${mimeType};base64,${bytes.toString("base64")}`,
        path: item.path,
      });
    }
  }

  return pluginDetailSchema.parse({
    configSchema: [...input.configSchema],
    configValues: input.configValues,
    hasMainEntry: input.hasMainEntry,
    ...(input.mainEntry === undefined ? {} : { mainEntry: input.mainEntry }),
    pluginId: input.pluginId,
    ...(readmeMarkdown === undefined ? {} : { readmeMarkdown }),
    ...(input.runtimeError === undefined ? {} : { runtimeError: input.runtimeError }),
    runtimeTools: [...input.runtimeTools],
    screenshots: loadedScreenshots,
  });
}

function requiredPermissionForUiEntry(
  uiContributions: PluginUiContributions | undefined,
  entryPath: string,
): PluginPermission | null {
  if (uiContributions === undefined) return null;
  if (uiContributions.fileViewers.some((item) => item.entry === entryPath)) return "ui:file-viewer";
  if (uiContributions.toolRenderers.some((item) => item.entry === entryPath)) return "ui:tool-renderer";
  if (uiContributions.workspaceTabs.some((item) => item.entry === entryPath)) return "ui:workspace-tab";
  return null;
}

/** Reads an HTML entry declared by a plugin's UI contributions after verifying permission & boundaries. */
export async function readPluginUiEntryHtml(input: {
  enabled: boolean;
  entryPath: string;
  grantedPermissions: readonly PluginPermission[];
  rootPath: string;
  uiContributions?: PluginUiContributions;
}): Promise<PluginUiEntryContent> {
  if (!input.enabled) {
    throw new Error("插件尚未启用，无法加载扩展视图。");
  }
  const requiredPermission = requiredPermissionForUiEntry(input.uiContributions, input.entryPath);
  if (requiredPermission === null) {
    throw new Error(`未在插件清单中声明视图入口：${input.entryPath}`);
  }
  if (!input.grantedPermissions.includes(requiredPermission)) {
    throw new Error(`插件缺少 ${requiredPermission} 权限，已拦截加载扩展视图。`);
  }
  const resolved = await resolveSafeRegularFile(
    input.rootPath,
    input.entryPath,
    MAX_UI_ENTRY_BYTES,
    [".html", ".htm"],
  );
  if (resolved === null) {
    throw new Error(`扩展视图文件不存在或超出安全限制：${input.entryPath}`);
  }
  const html = await readFile(resolved, "utf8");
  if (html.includes("\0")) {
    throw new Error("扩展视图文件必须是有效 UTF-8 HTML 文本。");
  }
  return pluginUiEntryContentSchema.parse({ html });
}
