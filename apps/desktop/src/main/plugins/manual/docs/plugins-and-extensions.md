# 插件体系、开发规范与 GitHub 安装

Aster 将工具能力按定位拆分为 **Skill**、**MCP** 与 **Plugin（全栈插件）** 三层：

| 维度 | Skill | MCP | Plugin（软件插件） |
| --- | --- | --- | --- |
| 定位 | 提示词 SOP 与流程规范 | 外部无头工具/资源服务 | **前后端一体化扩展包** |
| 载体 | `SKILL.md` + `references/` | Stdio / HTTP JSON-RPC | `plugin.json` 清单 + Tools / MCP / Skill / Themes / UI 扩展点 |
| 界面扩展 | 无 | 无 | 支持注册文件查看器、工具卡片、工作区标签页、命令与主题包 |

## 1. 第一方内置插件清单

- **`builtin.browser`**（`browser_control`）：内置受控浏览器交互，需配合 `browser-use` Skill。
- **`builtin.computer-use`**（`computer_use`）：桌面控制能力插件，受应用权限与进程黑名单保护，Run 结束自动通过 `onRunFinished` 释放控制权，需配合 `computer-use` Skill。
- **`builtin.office`**（`office_read_document`、`office_write_document`）：Word/Excel/PPT 结构化读写、表格读取和 PDF 文字提取，支持侧边栏预览与工具卡片联动。
- **`builtin.themes`**：官方内置浅色/深色主题包（可在「设置 → 外观与主题」一键切换）。
- **`builtin.mcp`**（`mcp_list_tools`、`mcp_call_tool`、`mcp__<server>__<tool>`）：动态挂载已启用的用户/项目/插件 MCP 服务。
- **`builtin.app-manual`**（`read_app_manual`）：提供本软件内置手册按需查阅与已启用外部插件清单查询。

## 2. 外部插件目录与 `plugin.json` v2 规范

- 外部插件存放在应用数据目录下的 `plugins/<plugin-id>/` 目录中。
- 每个插件目录必须包含正则校验通过的 `plugin.json`（禁止符号链接与目录越界 `..` 路径）。
- `manifestVersion: 2` 支持的核心结构：
  - 基本元数据：`id`、`name`、`version`、`description`、`author`、`repository`、`keywords`、`trustTier`（`"builtin" | "local" | "community"`，磁盘外部插件不可自称 `"builtin"`，来自 GitHub 的插件强制归为 `"community"`）
  - `permissions`：声明所需能力权限（`themes`、`skills`、`templates`、`mcp:http`、`mcp:stdio`、`ui:file-viewer`、`ui:workspace-tab`、`ui:tool-renderer`、`ui:command`）；宿主同时会自动扫描扩展点与 MCP 配置推导 `requestedPermissions`。
  - `contributions`：
    - `skills`：相对目录数组（目录内含 `<skill-id>/SKILL.md`）
    - `mcp` / `mcpServers`：相对 JSON 配置文件或目录数组
    - `themes`：内联主题对象或相对 `.json` 主题文件路径数组
    - `templates`、`fileViewers`、`workspaceTabs`、`toolRenderers`、`commands`、`tools`

## 3. 插件分级授权与运行时隔离

- **分级默认授权**：
  - `builtin`：官方内置插件，由「设置 → 权限」中的应用权限矩阵与对话审批模式统一管控。
  - `local`：本地与官方市场安装的声明式插件，默认授予清单已声明权限，并支持在插件详情页随时单独关闭其中任意单项权限。
  - `community`：从 GitHub 等第三方安装，默认仅启用低风险权限（`themes`、`skills`、`templates`）；涉及联网或本机子进程的 `mcp:http` / `mcp:stdio` 默认拦截，必须用户在「设置 → 插件 → 插件详情」手动开启后才会挂载。
- **插件子进程与工具执行隔离**：
  - 外部插件永远只解析声明清单，不向 Electron 主进程或渲染进程加载任意 JS/Node 代码。
  - 插件声明的 `stdio` MCP 子进程运行在受限环境变量下（剥离宿主 `OPENAI_API_KEY`、`ANTHROPIC_API_KEY` 等敏感凭据），受应用权限策略约束，且在 `read_only` 只读对话模式下禁止拉起 `stdio` 进程。
  - 插件声明新版本若新增高危权限，不会静默继承，仍需用户重新授权。

## 4. 自建模板与 GitHub 社区安装

1. **快速打开插件中心**：点击左侧栏导航底部的 **「插件」** 按钮（或进入「设置 → 插件」）。
2. **开发自建插件**：在插件中心「开发者工具与社区安装」卡片中：
   - 点击 **打开插件目录** 直接定位本地 `plugins/` 根目录；
   - 选择 **主题插件**、**Skill + MCP** 或 **全栈插件模板**，输入插件 ID 与名称即可一键生成可直接生效的完整目录结构。
3. **从 GitHub 安装与卸载**：
   - 输入 `owner/repo`、`owner/repo@branch` 或 `https://github.com/owner/repo`；
   - 宿主会下载仓库 ZIP 压缩包、限定压缩包体积与路径安全，解压至插件目录后自动写入 `.aster-plugin-source.json` 并将信任等级标为 `community`（不可越权提升为 `builtin`/`local`）；
   - 安装或卸载后自动重新同步插件目录、MCP 运行时与主题列表。

## 同类查看器的选择

在插件清单的 `contributions.fileViewers` 中提供唯一的 `id`、`title`、`entry` 和小写 `extensions` 数组，例如 `[".pdf"]`。启用插件并获授 `ui:file-viewer` 后，在设置的插件页进入“默认打开方式”按扩展名选择。Word、Excel、PowerPoint、CSV 和 PDF 优先内置查看器，第三方优先级不会自动接管这五类文档。失去权限、停用或卸载后会回退。选择“自动”可清除偏好。

沙盒页面监听 `message`，核对 `event.source === parent`、`event.data.type === "aster:context"`、`event.data.kind === "file-viewer"`。从 `event.data.payload` 读取 `filePath`，文本使用 `content` 和 `truncated`，PDF 及上述 Office 文件使用 `bytes`（Uint8Array，最大 24 MiB）。查看器只读，脚本和样式须内嵌。查看器选择不会修改 AI 工具、写入权限或系统文件关联。
