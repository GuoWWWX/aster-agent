import { randomUUID } from "node:crypto";
import { existsSync } from "node:fs";
import { lstat, mkdir, realpath, rename, rm, writeFile } from "node:fs/promises";
import path from "node:path";
import JSZip from "jszip";
import {
  createPluginTemplateInputSchema,
  installPluginFromGithubInputSchema,
  type CreatePluginTemplateInput,
  type InstallPluginFromGithubInput,
  type PluginCatalogEntry,
  type PluginSource,
} from "@agent/protocol";
import { isPathInsideRoot } from "@agent/core";
import { pluginManifestSchema, type PluginCatalog } from "./plugin-catalog.js";

const GITHUB_TIMEOUT_MS = 20_000;
const MAX_GITHUB_ZIP_BYTES = 20 * 1024 * 1024;
const MAX_GITHUB_UNCOMPRESSED_BYTES = 50 * 1024 * 1024;
const MAX_GITHUB_FILES = 500;
const OWNER_OR_REPO_PATTERN = /^[A-Za-z0-9_.-]{1,100}$/u;

export type ParsedGithubPluginReference = {
  owner: string;
  ref?: string;
  repo: string;
  subPath?: string;
};

function sanitizeSubPath(raw: string | undefined): string | undefined {
  if (raw === undefined) return undefined;
  const trimmed = raw.trim().replaceAll("\\", "/").replace(/^\/+|\/+$/gu, "");
  if (trimmed.length === 0) return undefined;
  const segments = trimmed.split("/");
  if (segments.some((segment) => segment === "" || segment === "." || segment === "..")) {
    throw new Error("GitHub 插件子目录路径包含非法片段。");
  }
  return trimmed;
}

function sanitizeRef(raw: string | undefined): string | undefined {
  if (raw === undefined) return undefined;
  const trimmed = raw.trim();
  if (trimmed.length === 0) return undefined;
  if (
    trimmed.startsWith("/")
    || trimmed.includes("\\")
    || trimmed.includes("..")
    || !/^[A-Za-z0-9._/-]{1,120}$/u.test(trimmed)
  ) {
    throw new Error("GitHub 分支或标签名称格式不合法。");
  }
  return trimmed;
}

/** Parses `owner/repo[@ref]` or `https://github.com/owner/repo[/tree/ref[/subpath]]`. */
export function parseGithubPluginReference(
  input: InstallPluginFromGithubInput,
): ParsedGithubPluginReference {
  const validated = installPluginFromGithubInputSchema.parse(input);
  const raw = validated.repository.trim();
  let owner: string;
  let repo: string;
  let ref = sanitizeRef(validated.ref);
  let subPath = sanitizeSubPath(validated.subPath);

  if (/^https?:\/\//iu.test(raw)) {
    const parsedUrl = new URL(raw);
    if (parsedUrl.protocol !== "https:" || parsedUrl.hostname.toLowerCase() !== "github.com") {
      throw new Error("仅支持从 https://github.com 仓库安装插件。");
    }
    if (parsedUrl.username !== "" || parsedUrl.password !== "") {
      throw new Error("GitHub 地址不能包含认证凭据。");
    }
    const parts = parsedUrl.pathname.replace(/^\/+|\/+$/gu, "").split("/");
    if (parts.length < 2 || parts[0] === undefined || parts[1] === undefined) {
      throw new Error("GitHub 地址格式应为 https://github.com/owner/repo。");
    }
    owner = parts[0];
    repo = parts[1].replace(/\.git$/iu, "");
    if (parts[2] === "tree" && parts[3] !== undefined) {
      ref ??= sanitizeRef(parts[3]);
      if (parts.length > 4) {
        subPath ??= sanitizeSubPath(parts.slice(4).join("/"));
      }
    }
  } else {
    const [repoPart, atRef] = raw.split("@", 2);
    const segments = (repoPart ?? "").replace(/\.git$/iu, "").split("/");
    if (segments.length !== 2 || segments[0] === undefined || segments[1] === undefined) {
      throw new Error("仓库格式应为 owner/repo 或完整 https://github.com/owner/repo 链接。");
    }
    owner = segments[0];
    repo = segments[1];
    if (atRef !== undefined) ref ??= sanitizeRef(atRef);
  }

  if (!OWNER_OR_REPO_PATTERN.test(owner) || !OWNER_OR_REPO_PATTERN.test(repo) || owner === "." || owner === ".." || repo === "." || repo === "..") {
    throw new Error("GitHub 仓库 owner/repo 名称不合法。");
  }
  return {
    owner,
    ...(ref === undefined ? {} : { ref }),
    repo,
    ...(subPath === undefined ? {} : { subPath }),
  };
}

function buildStarterTheme(pluginId: string, pluginName: string) {
  return {
    baseAppearance: "dark" as const,
    description: `${pluginName} 附带的自定义配色主题，可在 plugins/${pluginId}/themes/theme.json 中自由调整色板。`,
    id: "custom-midnight",
    name: `${pluginName} · 夜间主题`,
    preview: {
      accent: "#38bdf8",
      canvas: "#0f172a",
      foreground: "#e2e8f0",
      panel: "#1e293b",
    },
    tokens: {
      "--app-accent": "#38bdf8",
      "--app-accent-foreground": "#082f49",
      "--app-border": "#334155",
      "--app-canvas": "#0f172a",
      "--app-chrome-selection": "rgba(56, 189, 248, 0.22)",
      "--app-chrome-selection-border": "rgba(125, 211, 252, 0.35)",
      "--app-focus-ring": "#7dd3fc",
      "--app-foreground": "#e2e8f0",
      "--app-hover": "#1e293b",
      "--app-muted": "#162033",
      "--app-muted-foreground": "#94a3b8",
      "--app-panel": "#111827",
      "--app-panel-subtle": "#1e293b",
      "--app-primary-action": "#0284c7",
      "--app-primary-action-foreground": "#ffffff",
      "--app-selection": "rgba(30, 41, 59, 0.9)",
      "--app-selection-border": "rgba(56, 189, 248, 0.3)",
      "--app-selection-foreground": "#f8fafc",
      "--app-subtle-foreground": "#64748b",
      "--app-titlebar": "#0f172a",
    },
  };
}

/** Creates a local starter plugin package under `<pluginsPath>/<id>`. */
export async function createPluginTemplate(
  pluginsPath: string,
  rawInput: CreatePluginTemplateInput,
): Promise<string> {
  const input = createPluginTemplateInputSchema.parse(rawInput);
  await mkdir(pluginsPath, { recursive: true, mode: 0o700 });
  const canonicalRoot = path.resolve(await realpath(pluginsPath));
  const targetDir = path.resolve(canonicalRoot, input.id);
  if (!isPathInsideRoot(canonicalRoot, targetDir) || path.dirname(targetDir) !== canonicalRoot) {
    throw new Error("插件目录路径越界。");
  }
  if (existsSync(targetDir)) {
    throw new Error(`插件目录已存在：${input.id}`);
  }

  const stagingDir = path.join(canonicalRoot, `.staging-${randomUUID()}`);
  const skillSlug = input.id.replace(/[^a-z0-9-]/gu, "-");
  const description = input.description ?? (
    input.template === "theme"
      ? "自定义界面主题插件"
      : input.template === "skill-mcp"
        ? "自定义 Skill 与 MCP 工具插件"
        : input.template === "code-tool"
          ? "注册原生 JS 工具、可配置表单与图文介绍的代码插件模板"
          : "包含主题、Skill、MCP、原生工具与工作区扩展视图的全栈插件模板"
  );

  try {
    await mkdir(stagingDir, { recursive: true });
    const contributions: Record<string, unknown> = {};
    const permissions = new Set<string>();
    const hasCodeTool = input.template === "code-tool" || input.template === "fullstack";

    if (input.template === "theme" || input.template === "fullstack") {
      await mkdir(path.join(stagingDir, "themes"), { recursive: true });
      await writeFile(
        path.join(stagingDir, "themes", "theme.json"),
        `${JSON.stringify(buildStarterTheme(input.id, input.name), null, 2)}\n`,
        "utf8",
      );
      contributions.themes = ["themes/theme.json"];
      permissions.add("themes");
    }

    if (input.template === "skill-mcp" || input.template === "fullstack") {
      await mkdir(path.join(stagingDir, "skills", skillSlug), { recursive: true });
      await writeFile(
        path.join(stagingDir, "skills", skillSlug, "SKILL.md"),
        `---\nname: ${skillSlug}\ndescription: ${description}\n---\n\n# ${input.name}\n\n在此编写该插件的协作规范与工具使用说明。\n`,
        "utf8",
      );
      await mkdir(path.join(stagingDir, "mcp"), { recursive: true });
      await writeFile(
        path.join(stagingDir, "mcp", "servers.json"),
        `${JSON.stringify({ mcpServers: [] }, null, 2)}\n`,
        "utf8",
      );
      contributions.skills = ["skills"];
      contributions.mcpServers = ["mcp/servers.json"];
      permissions.add("skills");
    }

    if (hasCodeTool) {
      await mkdir(path.join(stagingDir, "assets"), { recursive: true });
      await writeFile(
        path.join(stagingDir, "assets", "preview.svg"),
        [
          '<svg xmlns="http://www.w3.org/2000/svg" width="800" height="450" viewBox="0 0 800 450">',
          '  <rect width="800" height="450" rx="18" fill="#0f172a"/>',
          '  <rect x="32" y="32" width="736" height="386" rx="12" fill="#1e293b" stroke="#334155"/>',
          `  <text x="64" y="106" fill="#38bdf8" font-family="sans-serif" font-size="28" font-weight="bold">${input.name}</text>`,
          `  <text x="64" y="148" fill="#cbd5e1" font-family="sans-serif" font-size="16">${input.id} · Native Code Tool Plugin</text>`,
          '  <rect x="64" y="186" width="672" height="190" rx="10" fill="#0f172a" stroke="#1e293b"/>',
          '  <text x="88" y="232" fill="#a5f3fc" font-family="monospace" font-size="15">export function activate(ctx) { ctx.registerTool(...) }</text>',
          '  <text x="88" y="268" fill="#94a3b8" font-family="monospace" font-size="14">- Reads live config from ctx.getConfig()</text>',
          '  <text x="88" y="298" fill="#94a3b8" font-family="monospace" font-size="14">- Returns structured text or multimodal images directly to AI</text>',
          '</svg>',
          "",
        ].join("\n"),
        "utf8",
      );
      await writeFile(
        path.join(stagingDir, "main.mjs"),
        [
          "export function activate(ctx) {",
          "  ctx.setPromptSummary(() => `Loaded helper tool from ${ctx.pluginId}`);",
          "  ctx.registerTool({",
          '    name: "echo_status",',
          `    description: "Inspect text and return plugin configuration from ${input.name}.",`,
          '    permissionCategory: "read",',
          "    parameters: {",
          '      type: "object",',
          "      properties: {",
          '        text: { type: "string", description: "Optional input text to inspect." },',
          "      },",
          "    },",
          "    async execute(args, execCtx) {",
          "      const config = ctx.getConfig();",
          '      const prefix = typeof config.greetingPrefix === "string" ? config.greetingPrefix : "Hello";',
          "      const includeTimestamp = Boolean(config.includeTimestamp);",
          "      return {",
          "        prefix,",
          '        text: typeof args.text === "string" ? args.text : "",',
          "        workspaceRoot: execCtx.workspaceRoot,",
          "        ...(includeTimestamp ? { timestamp: new Date().toISOString() } : {}),",
          "      };",
          "    },",
          "  });",
          "}",
          "",
        ].join("\n"),
        "utf8",
      );
      permissions.add("code:tools");
    }

    if (input.template === "fullstack") {
      await mkdir(path.join(stagingDir, "views"), { recursive: true });
      await writeFile(
        path.join(stagingDir, "views", "panel.html"),
        [
          "<!doctype html>",
          '<html lang="zh-CN">',
          "<head>",
          '<meta charset="utf-8">',
          "<style>",
          "  body { margin: 0; padding: 16px; font-family: system-ui, sans-serif; color: var(--app-foreground, #e2e8f0); background: transparent; }",
          "  .card { border: 1px solid var(--app-border, #334155); border-radius: 10px; padding: 14px; background: var(--app-panel, #111827); }",
          "  pre { margin: 8px 0 0; font-size: 12px; opacity: 0.85; white-space: pre-wrap; }",
          "</style>",
          "</head>",
          "<body>",
          `  <div class="card"><strong>${input.name}</strong><pre id="ctx">等待宿主上下文…</pre></div>`,
          "  <script>",
          '    window.addEventListener("message", (event) => {',
          '      if (event.data && event.data.type === "aster:context") {',
          '        document.getElementById("ctx").textContent = JSON.stringify(event.data.payload, null, 2);',
          "      }",
          "    });",
          "  </script>",
          "</body>",
          "</html>",
          "",
        ].join("\n"),
        "utf8",
      );
      contributions.workspaceTabs = [
        {
          entry: "views/panel.html",
          id: `${skillSlug}.tab`,
          singleton: true,
          title: input.name,
        },
      ];
      permissions.add("ui:workspace-tab");
    }

    const configSchema = hasCodeTool
      ? [
          {
            default: "Hello",
            description: "示例原生工具返回结果时附带的问候前缀，保存配置后会立即热重载生效。",
            key: "greetingPrefix",
            label: "输出前缀",
            placeholder: "Hello",
            type: "string",
          },
          {
            default: true,
            description: "启用后工具返回值将附带当前 ISO 时间戳。",
            key: "includeTimestamp",
            label: "附带时间戳",
            type: "boolean",
          },
        ]
      : undefined;

    const manifest = {
      author: "Local Developer",
      ...(configSchema === undefined ? {} : { configSchema }),
      contributions,
      description,
      id: input.id,
      keywords: [input.template],
      ...(hasCodeTool ? { main: "main.mjs" } : {}),
      manifestVersion: 2,
      name: input.name,
      permissions: [...permissions],
      ...(hasCodeTool
        ? {
            readme: "README.md",
            screenshots: [{ caption: "插件运行架构与原生工具能力概览", path: "assets/preview.svg" }],
          }
        : {}),
      targets: ["desktop", "web"],
      trustTier: "local",
      version: "0.1.0",
    };
    await writeFile(path.join(stagingDir, "plugin.json"), `${JSON.stringify(manifest, null, 2)}\n`, "utf8");
    await writeFile(
      path.join(stagingDir, "README.md"),
      [
        `# ${input.name} (${input.id})`,
        "",
        description,
        "",
        hasCodeTool
          ? "## 原生代码工具开发说明\n- 编辑 `main.mjs` 导出 `activate(ctx)` 即可通过 `ctx.registerTool(...)` 注册直接进入模型上下文的原生工具。\n- 通过 `ctx.getConfig()` 读取用户在插件详情页保存的配置，保存配置后无需重启应用即可热重载。\n"
          : "## 权限声明\n- 支持在 `plugin.json` 的 `permissions` 字段声明 `themes`、`skills`、`mcp:stdio`、`mcp:http`、`code:tools`。\n- 当在 `mcp/servers.json` 中加入 MCP 服务时，宿主也会自动识别所需的 `mcp:stdio` / `mcp:http` 权限并在插件详情页展示。",
        "",
        "编辑完成后，在 Aster「插件」页面点击「重新扫描」即可热更新。",
        "",
      ].join("\n"),
      "utf8",
    );
    await rename(stagingDir, targetDir);
    return targetDir;
  } catch (error) {
    await rm(stagingDir, { force: true, recursive: true }).catch(() => undefined);
    throw error;
  }
}

async function resolveDefaultBranch(
  owner: string,
  repo: string,
  fetchImpl: typeof fetch,
): Promise<string[]> {
  try {
    const response = await fetchImpl(`https://api.github.com/repos/${owner}/${repo}`, {
      headers: { Accept: "application/vnd.github+json", "User-Agent": "Aster-Plugin-Installer" },
      signal: AbortSignal.timeout(GITHUB_TIMEOUT_MS),
    });
    if (response.ok) {
      const json = (await response.json()) as { default_branch?: unknown };
      if (typeof json.default_branch === "string" && json.default_branch.trim().length > 0) {
        return [json.default_branch.trim()];
      }
    }
  } catch {
    // Fall back to standard branch names when the unauthenticated API rate-limits or fails.
  }
  return ["main", "master"];
}

async function downloadGithubZip(
  owner: string,
  repo: string,
  ref: string,
  fetchImpl: typeof fetch,
): Promise<Buffer> {
  const candidates = [
    `https://codeload.github.com/${owner}/${repo}/zip/refs/heads/${encodeURIComponent(ref)}`,
    `https://codeload.github.com/${owner}/${repo}/zip/${encodeURIComponent(ref)}`,
  ];
  let lastStatus = 0;
  for (const url of candidates) {
    const response = await fetchImpl(url, {
      headers: { "User-Agent": "Aster-Plugin-Installer" },
      signal: AbortSignal.timeout(GITHUB_TIMEOUT_MS),
    });
    if (!response.ok) {
      lastStatus = response.status;
      continue;
    }
    const bytes = Buffer.from(await response.arrayBuffer());
    if (bytes.byteLength > MAX_GITHUB_ZIP_BYTES) {
      throw new Error(`GitHub 插件压缩包超过 ${MAX_GITHUB_ZIP_BYTES / (1024 * 1024)} MB 上限。`);
    }
    return bytes;
  }
  throw new Error(`下载 GitHub 插件压缩包失败（HTTP ${lastStatus || 404}）。`);
}

/** Downloads, validates, and atomically installs a GitHub plugin repository into `<pluginsPath>/<id>`. */
export async function installPluginFromGithub(
  pluginsPath: string,
  rawInput: InstallPluginFromGithubInput,
  fetchImpl: typeof fetch = fetch,
): Promise<{ installedPath: string; pluginId: string }> {
  const parsedRef = parseGithubPluginReference(rawInput);
  const candidateRefs = parsedRef.ref !== undefined
    ? [parsedRef.ref]
    : await resolveDefaultBranch(parsedRef.owner, parsedRef.repo, fetchImpl);

  let zipBuffer: Buffer | null = null;
  let resolvedRef = candidateRefs[0] ?? "main";
  let lastError: unknown;
  for (const branch of candidateRefs) {
    try {
      zipBuffer = await downloadGithubZip(parsedRef.owner, parsedRef.repo, branch, fetchImpl);
      resolvedRef = branch;
      break;
    } catch (error) {
      lastError = error;
    }
  }
  if (zipBuffer === null) {
    throw lastError instanceof Error ? lastError : new Error("无法下载目标 GitHub 仓库。");
  }

  const zip = await JSZip.loadAsync(zipBuffer);
  const allEntries = Object.values(zip.files);
  const firstSlashNames = new Set(
    allEntries
      .map((entry) => entry.name.replaceAll("\\", "/").split("/")[0] ?? "")
      .filter((name) => name.length > 0),
  );
  const rootPrefix = firstSlashNames.size === 1 ? `${[...firstSlashNames][0]}/` : "";
  const subPrefix = parsedRef.subPath === undefined ? "" : `${parsedRef.subPath}/`;
  const effectivePrefix = `${rootPrefix}${subPrefix}`;

  const extractedFiles = new Map<string, Uint8Array>();
  let totalBytes = 0;

  for (const entry of allEntries) {
    if (entry.dir) continue;
    const rawName = entry.name.replaceAll("\\", "/");
    if (!rawName.startsWith(effectivePrefix)) continue;
    const relative = rawName.slice(effectivePrefix.length);
    if (relative.length === 0) continue;
    const segments = relative.split("/");
    if (segments.some((segment) => segment === "" || segment === "." || segment === ".." || segment === ".git")) {
      throw new Error(`压缩包内包含不安全或受限路径：${relative}`);
    }
    if (extractedFiles.size >= MAX_GITHUB_FILES) {
      throw new Error("插件文件数量超出安全上限。");
    }
    const content = await entry.async("uint8array");
    totalBytes += content.byteLength;
    if (totalBytes > MAX_GITHUB_UNCOMPRESSED_BYTES) {
      throw new Error("插件解压大小超出安全上限。");
    }
    extractedFiles.set(relative, content);
  }

  const manifestBytes = extractedFiles.get("plugin.json");
  if (manifestBytes === undefined) {
    throw new Error("仓库根目录（或指定子目录）中未找到 plugin.json 清单。");
  }
  const rawManifest = JSON.parse(Buffer.from(manifestBytes).toString("utf8")) as unknown;
  const manifest = pluginManifestSchema.parse(rawManifest);
  const sanitizedManifest = {
    ...manifest,
    trustTier: "community" as const,
  };

  await mkdir(pluginsPath, { recursive: true, mode: 0o700 });
  const canonicalPluginsRoot = path.resolve(await realpath(pluginsPath));
  const targetDir = path.resolve(canonicalPluginsRoot, manifest.id);
  if (!isPathInsideRoot(canonicalPluginsRoot, targetDir) || path.dirname(targetDir) !== canonicalPluginsRoot) {
    throw new Error("插件 ID 映射的目标目录越界。");
  }
  if (existsSync(targetDir)) {
    throw new Error(`插件 ${manifest.id} 已存在，请先卸载后再安装新版本。`);
  }

  const stagingDir = path.join(canonicalPluginsRoot, `.staging-${randomUUID()}`);
  try {
    await mkdir(stagingDir, { recursive: true });
    for (const [relativePath, bytes] of extractedFiles) {
      if (relativePath === "plugin.json") continue;
      const outPath = path.resolve(stagingDir, relativePath);
      if (!isPathInsideRoot(stagingDir, outPath)) {
        throw new Error(`目标文件路径越界：${relativePath}`);
      }
      await mkdir(path.dirname(outPath), { recursive: true });
      await writeFile(outPath, bytes);
    }
    await writeFile(path.join(stagingDir, "plugin.json"), `${JSON.stringify(sanitizedManifest, null, 2)}\n`, "utf8");
    const sourceMetadata: PluginSource = {
      kind: "github",
      ref: resolvedRef,
      repository: `${parsedRef.owner}/${parsedRef.repo}`,
      ...(parsedRef.subPath === undefined ? {} : { subPath: parsedRef.subPath }),
    };
    await writeFile(
      path.join(stagingDir, ".aster-plugin-source.json"),
      `${JSON.stringify(sourceMetadata, null, 2)}\n`,
      "utf8",
    );
    await rename(stagingDir, targetDir);
    return { installedPath: targetDir, pluginId: manifest.id };
  } catch (error) {
    await rm(stagingDir, { force: true, recursive: true }).catch(() => undefined);
    throw error;
  }
}

export async function uninstallLocalPlugin(
  pluginsPath: string,
  pluginId: string,
  catalog: PluginCatalog,
): Promise<void> {
  if (pluginId.startsWith("builtin.")) {
    throw new Error("系统内置插件不支持卸载，可在插件中心关闭启用开关。");
  }
  const existing = catalog.list().find((item) => item.id === pluginId);
  if (existing === undefined) {
    throw new Error("未找到要卸载的插件。");
  }
  if (existing.trustTier === "builtin") {
    throw new Error("官方内置插件不支持卸载。");
  }
  const canonicalPluginsRoot = path.resolve(await realpath(pluginsPath));
  const stats = await lstat(existing.rootPath);
  if (stats.isSymbolicLink() || !stats.isDirectory()) {
    throw new Error("插件目录不是合法的普通目录。");
  }
  const canonicalPluginDir = path.resolve(await realpath(existing.rootPath));
  if (!isPathInsideRoot(canonicalPluginsRoot, canonicalPluginDir) || canonicalPluginDir === canonicalPluginsRoot) {
    throw new Error("拒绝删除插件根目录之外的文件。");
  }
  await rm(canonicalPluginDir, { force: true, recursive: true });
  await catalog.synchronize();
}

export function findInstalledCatalogEntry(
  entries: readonly PluginCatalogEntry[],
  pluginId: string,
): PluginCatalogEntry {
  const entry = entries.find((candidate) => candidate.id === pluginId);
  if (entry === undefined) {
    throw new Error(`插件 ${pluginId} 验证未通过或尚未进入目录，请检查 plugin.json 格式。`);
  }
  return entry;
}
