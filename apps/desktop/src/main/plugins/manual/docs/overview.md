# Aster 软件总览与工作区规范

Aster 是一个多端协同的 AI 智能体工作台（支持桌面端与 Web 工作台、无头 Server 与外部协议控制），采用「微内核 + 插件扩展体系」架构。

## 1. 三栏工作区结构

- **左侧栏（导航与会话）**：切换项目工作区与对话、管理定时任务与记忆、查看团队消息；左下角及折叠标题栏提供直达 **「插件」** 中心的独立入口图标。
- **中间栏（对话与运行时间线）**：展示多轮对话、思考过程、工具调用卡片（含 Office 文件跳转预览）、人类权限审批卡片、待办清单进度与多模态附件。
- **右侧栏（工作台与实时预览）**：
  - **文件树与预览**：支持代码高亮、Markdown 预览、图片及 **Office 文档（`.docx` / `.xlsx` / `.pptx`）富文本/表格/幻灯片预览**；文件变更时自动同步刷新。
  - **终端 / 浏览器 / HTML 预览 / Git 审阅**：集中承载命令终端、受控浏览器画面、可视化 HTML 作品与工作区变更 diff。

## 2. 权限模式与安全边界

- **`read_only`**：只读检索与分析，不允许写入工作区文件或执行副作用命令；内置只读工具（如 `read_file`、`search_text`、`find_files`、`read_app_manual`）可直接运行。
- **`standard`（或需确认模式）**：写入文件、修改配置、执行外部命令或调用副作用 MCP 工具时，会通过审批流暂停等待用户批准。
- **`full_access`**：在当前授权目录内自动放行工具执行，仍受工作区路径边界与桌面控制黑名单约束。
- **路径规则**：工作区工具的路径均使用相对于当前授权根目录（Authorized Root）的 POSIX 相对路径（如 `src/app.ts`），不得通过绝对路径或 `..` 越权读写。

## 3. 核心基础工具速查

- **读写检索**：`read_file`、`search_text`、`find_files`、`write_file`、`replace_in_file`、`apply_patch`、`delete_file`
- **命令与后台进程**：`run_command`（非 `read_only` 模式下独立命令默认可并行；若返回 `running` 与 `commandId`，用 `read_command_output` 增量读取输出并等待确认退出码）、`list_background_commands`、`stop_command`
- **系统渐进式查询**：遇到插件规范、主题制作、Office 格式参数、MCP/Skill 流程或软件内外部控制细节时，随时调用 `read_app_manual` 按章节或关键词检索完整文档。
