# 2026-12-09 Aster Agent 多工具并发与深层工具优化评测报告

- **评测日期**：2026-12-09
- **目标分支 / Worktree**：`feature/workbench-polish`
- **评测方法**：[并发基准运行器](./../scripts/run-concurrency-bench-aster.mjs) + [并发/大文本 MCP 夹具](./../scripts/fixtures/concurrency-mcp-server.mjs) + MCPMark `standard/legal_document/dispute_review` 实机回测 + Vitest/TypeScript/ESLint 门禁

---

## 一、总体结论

1. **多工具真并发与外部 MCP 并行读闭环打通**：
   - 并发专项 6 题实机通过率从 **83.3%（5/6）提升至 100.0%（6/6）**，真并发达成率从 **66.7%（4/6）提升至 83.3%（5/6）**，并发批调用回合率由 **19.2%（5/26）升至 28.6%（6/21）**，全套总耗时由 **313.7 秒降至 241.6 秒（-23.0%）**。
   - 外部只读 MCP 工具（`annotations.readOnlyHint: true`）在 `full_access` 模式下由原先强制 `serial`（`maxConcurrentOverlap=1`，耗时 `10,425ms`）升级为 **`parallel` 4 路并发**（`maxConcurrentOverlap=4`，耗时 **`2,067ms`**，提速 **5.0x**）。
2. **超大输出落盘与 `read_tool_output` 分页/检索失效故障根治**：
   - 解决了单行 JSON 包裹输出导致 `ToolOutputStore` 仅能识别出 **`totalLines: 1`** 而触发截断的 P0 硬伤：
     - `mcp_oversized_spill_read` 从 **FAIL（连调 9 次全为 `totalLines: 1 / truncated: true`，3 个深层条码 0 命中，耗时 123.3s）** 反转为 **PASS（`totalLines: 1201 / truncated: false`，6 次检索全部命中，耗时 56.7s）**。
     - MCPMark 此前超时的 `standard/legal_document/dispute_review` 从 **302.0s 超时失败（13 次 MCP 调用，2 次 `VALIDATION_FAILED`）** 反转为 **125.5s 一次通过（4 次 MCP 调用，0 失败 / 0 绕过）**，`read_tool_output` 准确读取到 `746` 行文本（原为 400KB 单行）。
   - 叠加此前 MCPMark 成果，Windows 兼容 **8 题全集综合通过率由 62.5%（5/8）提升至 75.0%（6/8）**（Easy `3/3`，Standard `3/5`）。
3. **工程与配置稳健性同步增强**：
   - `activate_toolkit` 激活即返回已加载工具预览（`activatedTools`），省略无必要时的冷启动枚举回合；
   - `IntegrationConfigurationStore` 为手动编辑 `settings.jsonc` 遗漏的 `env` / `headers` / `scope` / `url` 等可选字段自动兜底默认值（本轮实机测试刻意使用最小字段配置通过）。

---

## 二、6 项并发与大文本卸载专项对照（同模型 `gpt-6.1-sol`）

- **BEFORE 原始 JSON**：[2026-12-09-concurrency-before-report.json](./2026-12-09-concurrency-before-report.json)
- **AFTER 原始 JSON**：[2026-12-09-concurrency-after-report.json](./2026-12-09-concurrency-after-report.json)

| 用例 ID | 考察维度 | BEFORE（优化前） | AFTER（优化后） | 关键变化 |
| :--- | :--- | :--- | :--- | :--- |
| `builtin_read_fanout` | 内置高扇出只读（10 文件） | **PASS**，`parallel=true`，10 路全并行（最大批 `8`），`3` 回合，`39.8s` | **PASS**，`parallel=true`，10 路全并行（最大批 `8`），`2` 回合，`35.8s` | 稳定顶格 `MAX_PARALLEL_READ=8` 满负载并发 |
| `parallel_commands` | 内置命令真并发（4x 1.8s Node） | **PASS**，`parallel=true`，`4/4` 并发，重叠 `4`，批跨度 **`1,818ms`**，`28.0s` | **PASS**，`parallel=true`，`4/4` 并行，`3` 路批内重叠 `3`，批跨度 **`1,824ms`**，`35.3s` | 稳定真并发且耗时贴近单次命令 |
| `mixed_read_write_safety` | 混合并发读 + 安全更新 | **PASS**，`parallel=true`，`6` 调用（`0` 错），`40.6s` | **PASS**，`parallel=true`，`5` 调用（`0` 错），`29.7s` | 并发读与文件变更校验零冲突 |
| `mcp_readonly_parallel` | 外部 MCP 只读并发（4x 1.2s） | **准确 PASS / 真并发 FAIL**：`executionMode=["serial"]`，重叠 **`1`**，跨度 **`10,425ms`**，`34.7s` | **PASS / 真并发 PASS**：`executionMode=["parallel"]`，重叠 **`4`**，跨度 **`2,067ms`**，`37.5s` | **排队 10.4s → 并发 2.07s（提速 5.0x）** |
| `mcp_oversized_spill_read` | 超大单行 MCP 输出卸载与召回 | **FAIL**：连调 `9` 次 `read_tool_output` 全为 `totalLines=1 / truncated=true`，**3 码全丢**，`123.3s` | **PASS**：`6` 次 `read_tool_output` 全为 **`totalLines=1201 / truncated=false`**，**3 码全中**，`56.7s` | 从彻底失效到 100% 召回，耗时 **-54%** |
| `multi_subagent_fanout` | 多子代理扇出与协同 | **准确 PASS / 同轮派发 FAIL**：`2` 次 `spawn_subagent` 分两轮发出（重叠 `1`），`47.3s` | **准确 PASS / 同轮派发 FAIL**：`2` 次 `spawn_subagent` 仍分两轮发出（重叠 `1`），`46.6s` | 确认 `spawn_subagent` 跨轮派发为模型倾向（留作后续提示观察项） |

---

## 三、MCPMark `standard/legal_document/dispute_review` 实机回测（`gpt-6-luna`）

- **复测原始 JSON**：[2026-12-09-mcpmark-dispute-retest-report.json](./2026-12-09-mcpmark-dispute-retest-report.json)

| 对比维度 | 优化前（2026-12-08） | 优化后（2026-12-09） | 关键根因变化 |
| :--- | :---: | :---: | :--- |
| **最终结果** | **FAIL（302.0s 超时中止）** | **PASS（`strictMcp=true`，`125.5s`）** | 消除大文档落盘失效死循环 |
| **MCP 工具调用** | 13 次（**2 次失败 / 2 次 `VALIDATION_FAILED`**） | **4 次（0 失败 / 0 校验错 / 0 绕过）** | 未再向 `read_text_file` 猜测行范围 |
| **卸载后文档视图** | 单行 JSON 字符串 `totalLines=1`（`400,270` 字符，因 `structuredContent` 重复翻倍） | **`totalLines=746`**（`278,062` 字符多行文本） | 丢弃冗余超大 `structuredContent` 并解包多行正文 |
| **`read_tool_output` 使用** | 未完成提取 | 同批并发调用检索 + 分页提取批注作者计数 | 正则/分页精准命中 |

---

## 四、本轮落地优化与自动化验证清单

1. **P0｜单行 JSON 输出卸载解包与超长行窗口检索**：
   - [mcp-transports.ts](file:///D:/Code/Project/202608/Agent-feature-workbench-polish/apps/desktop/src/main/plugins/mcp-transports.ts)：保留数组块结构（上限升至 `500_000`）并对已有文本内容去重冗余超大 `structuredContent`（`> 32,000` 字符）。
   - [tool-output-offload.ts](file:///D:/Code/Project/202608/Agent-feature-workbench-polish/apps/desktop/src/main/agent/tool-output-offload.ts)：新增 `unwrapSpillableToolText`，在落盘与错误行提取前自动将 MCP / 文件 / 命令单行 JSON 信封还原为真实多行文本，且不破坏前缀缓存幂等性。
   - [tool-output-store.ts](file:///D:/Code/Project/202608/Agent-feature-workbench-polish/apps/desktop/src/main/storage/tool-output-store.ts) 与 [tool-output-tool.ts](file:///D:/Code/Project/202608/Agent-feature-workbench-polish/apps/desktop/src/main/tools/tool-output-tool.ts)：为超长单行增加居中匹配窗口摘录（`extractLongLineMatchExcerpts`）与 `charOffset` 字符偏移分页能力。
2. **P1｜外部只读 MCP 工具并发执行**：
   - [mcp-transports.ts](file:///D:/Code/Project/202608/Agent-feature-workbench-polish/apps/desktop/src/main/plugins/mcp-transports.ts) 与 [mcp-tool-plugin.ts](file:///D:/Code/Project/202608/Agent-feature-workbench-polish/apps/desktop/src/main/plugins/mcp-tool-plugin.ts)：透传 MCP `annotations.readOnlyHint`；在 `full_access` 权限下对 `readOnlyHint: true` 的直调 `mcp__*` 与 `mcp_call_tool` 开放 `{ group: "read", kind: "parallel" }`。
3. **P2a｜`activate_toolkit` 激活即返工具摘要**：
   - [tool-disclosure-manager.ts](file:///D:/Code/Project/202608/Agent-feature-workbench-polish/apps/desktop/src/main/tools/tool-disclosure-manager.ts) 与 [agent-runtime.ts](file:///D:/Code/Project/202608/Agent-feature-workbench-polish/apps/desktop/src/main/agent/agent-runtime.ts)：激活返回增加 `activatedTools` 清单（有直调 MCP 工具时省略冗余元工具提示）。
4. **P2b｜手动配置 `mcpServers` 缺省字段自动兜底**：
   - [integration-configuration-store.ts](file:///D:/Code/Project/202608/Agent-feature-workbench-polish/apps/desktop/src/main/settings/integration-configuration-store.ts)：`normalizeIntegrationConfigurationInput` 为手工写入 `settings.jsonc` 时缺省的 `args` / `env` / `headers` / `scope` / `url` / `enabled` 补齐默认值。
5. **门禁验证结果**：
   - `pnpm --filter @agent/desktop exec tsc --noEmit`：**通过（0 错误）**
   - `eslint --max-warnings 0`（全部 13 个改动源码与测试文件）：**通过（0 警告）**
   - `vitest run`（7 个相关测试文件）：**7/7 文件、38/38 用例全部通过**

---

## 五、二次深度优化（Round 3）前后三阶段对照

针对上一轮剩余优化点，继续实施了 **3 项深化改进**，并在重启后的全新未预热进程上执行了 Round 3 实机复测（[2026-12-09-concurrency-round3-report.json](./2026-12-09-concurrency-round3-report.json)）：

### 1. 本轮新增优化与门禁结果
1. **Opt A｜多子代理同轮并发派发引导**（[subagent-tool.ts](file:///D:/Code/Project/202608/Agent-feature-workbench-polish/apps/desktop/src/main/agent/subagent-tool.ts)、[base-system.md](file:///D:/Code/Project/202608/Agent-feature-workbench-polish/apps/desktop/src/main/agent/prompts/base-system.md)）：明确引导将互不依赖的子代理在同一轮次中一起 `spawn_subagent`，再单次 `wait_for_subagents`。
2. **Opt B｜`activate_toolkit` 激活未预热 MCP 自动拉表**（[tool-plugin.ts](file:///D:/Code/Project/202608/Agent-feature-workbench-polish/apps/desktop/src/main/plugins/tool-plugin.ts)、[mcp-tool-plugin.ts](file:///D:/Code/Project/202608/Agent-feature-workbench-polish/apps/desktop/src/main/plugins/mcp-tool-plugin.ts)、[agent-runtime.ts](file:///D:/Code/Project/202608/Agent-feature-workbench-polish/apps/desktop/src/main/agent/agent-runtime.ts)）：新增 `onToolkitActivated` 生命周期钩子；激活 `mcp:<id>` 时若无缓存则同步带 5s 超时预拉取（遵守 `read_only` 不拉本地 `stdio` 护栏），随后直接返回包含直调工具在内的 `activatedTools` 列表。
3. **Opt C｜混合批同组并发调用聚拢**（[runtime-tool-batch-executor.ts](file:///D:/Code/Project/202608/Agent-feature-workbench-polish/apps/desktop/src/main/agent/runtime-tool-batch-executor.ts)）：在连续无 `serial` 边界区间内按首次出现顺序聚拢 `read` / `command` 并发窗口并原序回写结果。
4. **门禁校验**：`tsc --noEmit` 0 错误、`eslint --max-warnings 0` 0 警告、`vitest run` 4 组关键回归集 **39/39 用例全通过**（含交错聚拢、[AgentRuntime](file:///D:/Code/Project/202608/Agent-feature-workbench-polish/apps/desktop/src/main/agent/agent-runtime.ts) 端到端未预热 MCP 直调省略 `mcp_list_tools` 验证）。

### 2. 三阶段实机关键指标演进（`gpt-6.1-sol`）

| 测试用例 | BEFORE（原始） | Round 2（首轮优化后） | Round 3（二次优化后） | 演进结论 |
| :--- | :--- | :--- | :--- | :--- |
| `mcp_readonly_parallel` | 5 调用 / **3 回合**（含 `activate`→4x 排队），重叠 `1`，跨度 **`10,425ms`**，`34.7s` | 6 调用 / 3 回合（多 1 次 `mcp_list_tools`），重叠 `4`，跨度 **`2,067ms`**，`37.5s` | **5 调用 / 2 回合**（冷启动直接跳过 `mcp_list_tools`），重叠 **`4`**，跨度 **`1,216ms`**，**`30.3s`** | **耗时比单次 1.2s 仅多 16ms；冷启动直省 1 轮调用** |
| `mcp_oversized_spill_read` | **FAIL**：`13` 调用，9 次 `read_tool_output` 全为 `totalLines=1` 截断，**0 命中**，`123.3s` | **PASS**：`8` 调用，6 次 `read_tool_output` 全为 `totalLines=1201`，3 码全中，`56.7s` | **PASS**：**`5` 调用**（省掉 `mcp_list_tools`），`3` 次 `read_tool_output` 精准召回，**`47.4s`** | **总工具数 `13→8→5`（-62%），耗时 `123.3s→47.4s`（-61.6%）** |
| `builtin_read_fanout` | **PASS**（10 路全并行，批上限 `8`，`39.8s`） | **PASS**（10 路全并行，批上限 `8`，`35.8s`） | **PASS**（10 路全并行，批上限 `8`，`43.6s`） | 稳定 8 路并发上限满跑 |
| `parallel_commands` | **PASS**（`4` 路并行，跨度 `1,818ms`，`28.0s`） | **PASS**（批内 `3` 路并行，跨度 `1,824ms`，`35.3s`） | **实证 PASS***（批内 **`4` 路齐跑**，跨度 **`1,819ms`**，`29.9s`） | 4 路同时起止，真并发稳定 |
| `mixed_read_write_safety` | **PASS**（`6` 调用，0 错，`40.6s`） | **PASS**（`5` 调用，0 错，`29.7s`） | **PASS**（`5` 调用，0 错，`33.1s`） | 并发读+文件变更护栏稳定 |
| `multi_subagent_fanout` | **PASS**（2 码全对；模型分两轮 `spawn`，重叠 `1`） | **PASS**（2 码全对；模型分两轮 `spawn`，重叠 `1`） | **PASS**（2 码全对；模型仍分两轮 `spawn`，重叠 `1`，`51.2s`） | **模型层面习惯分步派发状态变更型子代理** |
| `interleaved_read_command`（Round 3 新增） | 未测 | 未测 | 结果正确（`4/4` 0 错），但模型按 4 轮顺发未混发 | 聚拢逻辑由 `runtime-tool-batch-executor.test.ts` 单测确定性担保 |

> *注：`2026-12-09-concurrency-round3-report.json` 中 `parallel_commands` 因原脚本外层正则未反转义 `tool_result.content` 内的 `stdout` 引号而错记 `missingWorkers`；已核对 `bestBatchWallSpanMs: 1819` 及会话 `cb2db519-8176-4ca7-b8b2-c74bdf30a9b5` JSONL 证实 `W1–W4` 全在同批 `4ddc45e1` 内 1.819s 并行完成，并已在 [run-concurrency-bench-aster.mjs](./../scripts/run-concurrency-bench-aster.mjs) 同步修复外层解析逻辑。
