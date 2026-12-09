# 自动化能力、多智能体与外部控制接口

## 1. 托管浏览器（`builtin.browser` / `browser_control`）

- 用于在独立隔离或受控浏览器标签页中打开网页、抓取 DOM 快照、点击输入、截屏与交互验证。
- 除 `list` / `close` / `close_tabs` / `stop` 等退出查询外，操作页面前需先通过 `load_skill({ skillId: "browser-use" })` 加载使用规范。

## 2. 桌面控制（`builtin.computer-use` / `computer_use`）

- 用于观察、屏幕演示标注与操控操作系统窗口、点击界面、键入文本等桌面自动化场景。
- **前置与安全**：执行前须加载 `computer-use` Skill；所有桌面操作与屏幕标注均要求先通过 `start` 开启桌面控制（屏幕四角显示蓝色边框标识），并受对话内软件访问授权卡片、系统窗口黑名单及配置策略约束。
- **两段式 Esc 与生命周期清理**：存在屏幕标记时，实体 `ESC` 优先清除当前屏幕标记并保持桌面控制；清空标记后再按 `ESC` 立即退出桌面控制。每次对话 Run 结束时，`AgentRuntime` 会触发 `onRunFinished` 仅释放占用权，显式 `stop` 会同步清理控制进程与屏幕标记。

## 3. 子代理、团队协作与定时任务

- **子代理（Subagent）**：主对话可在复杂或可并行调研场景下使用 `spawn_subagent` / `wait_for_subagents`；注意同一批尽量一次等待多个 ID。
- **团队（Agent Team）**：按角色拆分协调员、Team Lead 与执行成员；普通只读或工具受限角色只能调用所属角色允许的工具集。
- **定时任务（Scheduled Tasks）**：用户在应用内配置的定时任务可按 Cron 自动触发指定对话或项目任务。

## 4. 外部 Agent 控制接口（MCP Server / ACP / CLI）

- Aster 支持开放本地控制通道供第三方 Agent 或脚本（如外部 IDE、终端编排器或 CLI）驱动本应用创建会话、发消息、读状态与事件流。
- **开启方式**：前往 **「设置 → 插件」** 底部 **「外部 Agent 控制接口」** 卡片开启开关（或设置环境变量 `ASTER_CONTROL_ENABLED=1`），开启后会在应用数据目录生成 `local-control.json` 连接凭据文件。
- **接入方式**：插件页面内提供一键复制配置代码片段，支持：
  - **MCP Server**（`mcp-server` 子命令，供支持 MCP 的外部客户端直接接入）；
  - **ACP**（`acp-server` 标准输入输出协议，兼容支持 Agent Client Protocol 的宿主）；
  - **CLI**（通过本地命令行与控制通道脚本化发送任务与订阅输出）。
