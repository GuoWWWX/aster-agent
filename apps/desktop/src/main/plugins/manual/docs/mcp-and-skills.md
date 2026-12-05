# MCP 服务与 Skill 渐进式使用规范

为了避免超长 Schema 和提示词占用上下文窗口，Aster 对 **MCP** 与 **Skill** 均采用 **「系统提示只放目录摘要，使用时按需拉取详情」** 的渐进式披露机制。

## 1. MCP 服务发现与调用流程

1. **系统提示词阶段**：如果当前工作区启用了 MCP 服务，系统消息里会附上简短的 `Available MCP servers` 列表（包含 `id | name | transport`）。
2. **发现工具 Schema**：在首次调用不熟悉的 MCP 工具前，先调用：
   - `mcp_list_tools({ serverId })`（或省略 `serverId` 查询所有已启用服务）获取每个远端工具的名称、描述与 JSON 输入 Schema。
3. **调用远端工具**：
   - 使用 `mcp_call_tool({ serverId, toolName, arguments })` 调用；
   - 已缓存发现过的工具也会同时暴露为快捷直调名 `mcp__<serverId>__<toolName>`，直接按参数结构调用即可。
4. **权限与作用域**：
   - `stdio` 本地进程工具默认对应 `run_command` 权限审批，`streamable-http` 远端请求对应 `web_search` 权限审批；`full_access` 模式下自动执行；
   - 外部插件目录里的 `mcp` / `mcpServers` 配置文件也会自动并入 `McpToolRuntime`，并与插件启停状态实时同步。

## 2. Skill 按需加载流程

1. **目录与范围**：Skill 可来自应用内置、用户级目录、当前项目目录，或已启用外部插件贡献的 `skills/` 目录；系统消息中的 Skill 目录仅展示每个匹配 Skill 的 `skillId` 与一句简述。
2. **激活正文**：当任务匹配某个 Skill（或工具前置要求如 `browser-use` / `computer-use` / `office-documents`）时，调用 `load_skill({ skillId })` 加载其 `SKILL.md` 正文到模型上下文中（不会污染聊天时间线 UI）。
3. **按需读参考资料**：若 `SKILL.md` 引用了附属脚本或参考文档，只对需要的具体文件调用 `read_skill_reference`，不要盲目读取整个目录。
4. **自建 Skill**：满足条件时可使用 `create_skill` 生成规范的 Skill 目录；注意 Skill 不能绕过权限策略或拓展文件访问边界。
