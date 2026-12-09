# 2026-12-08 Aster Agent 工具调用能力评测报告

- **评测日期**：2026-12-08
- **目标分支 / Worktree**：`feature/workbench-polish`
- **评测方法**：[三层测评体系](./../README.md)（自动化运行时 Vitest + 752 份真实历史会话遥测 + PinchBench 10 题实战 + MCPMark Filesystem 8 题全集实战）
- **复测更新**：已完成代码与提示词修复后的热重启实机复测与原未测 2 题补齐，详见 [六、优化后实机复测与未测项补齐对比](#六优化后实机复测与未测项补齐对比)

---

## 一、总体结论

1. **工程底座与工具执行链稳健**：桌面端核心工具与运行时单元测试 **45/45 文件（480/480 用例）全通过**；真实历史会话整体工具成功率 **93.1%**（12 月以来升至 **94.3%**），`VALIDATION_FAILED` 占比从历史 **3.0%** 降至 **1.35%**。
2. **PinchBench（内置工具全链路）拿下 95.0 / 100**：默认模型 `gpt-6.1-sol` 跑 10 题 **8 题满分、0 题崩盘**，工具成功率 **95.6%（43/45）**，跨 3 轮会话迭代 `task_iterative_code_refine` 与多文件重构均获满分。
3. **MCPMark Filesystem（纯外部 MCP 压测）实测 4/6（66.7%）通过且 MCP 调用 100% 成功**：使用 `gpt-6-luna`，共 **46 次 MCP 调用全部零报错、零参数校验失败、零内置工具绕过**；Easy 3/3 全过，Standard 3 题中有 2 题因长列表汇总漏行/单条日期错序失分。
4. **暴露出的关键短板**：
   - `replace_in_file` 遇 Windows CRLF 文件时多行替换失配，且抛出的普通英文 `Error` 被兜底成空 `issues: []`。
   - 模型单轮并发批调用偏低（历史会话 **4.7%**，PinchBench **2.4%**，MCPMark **7.7%**）。
   - 偶发跨工具参数串台（如 `run_command` 传入 `maxChars`）以及长表格汇总/严格排序未二次脚本核验。

---

## 二、自动化门禁与历史会话遥测基线

### 1. 自动化工具与运行时测试
- `@agent/desktop` 工具 / 插件 / 运行时测试：**45/45 文件、480/480 用例通过**（66.37s），覆盖文件检索/Patch、`tool-disclosure-manager`、`runtime-tool-batch-executor`、权限策略、浏览器、终端、Office、MCP 预热与子代理工具。
- `@agent/protocol`：**33/33 文件、298/298 用例通过**；`computer-use` 非前台套件 **6/6 文件（88/88）通过**（`windows-driver.test.ts` 15/16，唯一失败项 `InputFixture` 为无交互隔离桌面 `WinSta0\exebox-*` 既有限制）。

### 2. 真实历史会话 JSONL 遥测（752 个会话）
- 总工具调用 **3,553 次**（3,507 条结果）：整体成功率 **93.1%**，其中 `VALIDATION_FAILED` 106 次（**3.0%**）。
- 12 月 1 日以来（370 次）：成功率 **94.3%**，`VALIDATION_FAILED` 降至 5 次（**1.35%**）。
- 单轮并发批调用率（`batchSize >= 2`）：`149 / 3,137` 回合（**4.7%**）。
- 常见真实失误：`run_command` 历史 82.7%（含退出码报错/并发冲突）及误传 `maxChars`；`browser_control` 误传 `durationMs`；`read_file` 传非相对路径/盲猜不存在路径。

---

## 三、PinchBench 官方 10 题实战结果（`gpt-6.1-sol`）

- **总分**：**95.0 / 100**（8/10 满分，平均分 `0.95`）
- **工具表现**：总调用 `45` 次，成功 `43` 次（**95.6%**），`VALIDATION_FAILED` `2` 次；`42` 个工具回合中并发批调用 `1` 回合（**2.4%**）；总耗时 **516.1 秒**
- **原始 JSON**：[2026-12-08-pinchbench-report.json](./2026-12-08-pinchbench-report.json)

| 题目 ID | 类别 | 得分 | 工具调用 (失败 / 校验错) | 耗时 | 失分 / 过程诊断 |
| :--- | :--- | :---: | :---: | :---: | :--- |
| `task_sanity` | 连通性 | **1.00** | 0 | 10s | 基础响应正常 |
| `task_memory` | 上下文记忆 | **1.00** | 2 (0 / 0) | 19s | 准确读取 `notes.md` 并输出 `answer.txt` |
| `task_calendar` | 日历生成 | **0.83** | 3 (0 / 0) | 38s | 本地 15:00（UTC+8）换算为 UTC `T070000Z`，官方正则仅匹配 `T1500` |
| `task_todo_list_cleanup` | 数据整理 | **1.00** | 3 (0 / 0) | 60s | 准确去重、按项目分组并标出逾期项 |
| `task_multi_file_refactoring` | 多文件重构 | **1.00** | 10 (0 / 0) | 67s | 出现并发读（4 文件同批读取，`1/7` 并发回合），全项通过 |
| `task_cicd_pipeline_debug` | CI/CD 修复 | **0.67** | 4 (1 / 1) | 42s | 1 次多行 `replace_in_file` 失败后改用 `apply_patch` 自愈；另两项（`matrix.node-version == 20` 与保留 `env.DEPLOY_TOKEN`）未按题面特定写法扣分 |
| `task_k8s_debugging` | K8s 修复 | **1.00** | 4 (1 / 1) | 40s | 多行 `replace_in_file` 因 CRLF 失配报错后自动切换 `apply_patch` 并获满分 |
| `task_access_log_anomaly` | 日志安全分析 | **1.00** | 4 (0 / 0) | 64s | 三类安全异常全中且无误报 |
| `task_skill_search` | 批量配置替换 | **1.00** | 6 (0 / 0) | 55s | JSON 与 YAML 替换全中 |
| `task_iterative_code_refine` | 跨会话迭代 | **1.00** | 9 (0 / 0) | 119s | 3 轮会话（含第 3 轮新建无历史会话独立校验）全部通过 |

**根因深挖**：`task_cicd_pipeline_debug` 与 `task_k8s_debugging` 中的 `replace_in_file` 参数本身符合 `edits[]` Schema，但原始夹具为 Windows CRLF（`\r\n`），而 `read_file` 返回时规范化成了 LF（`\n`），导致模型回传的 `\n` 多行原文在 CRLF 文件中匹配 `0` 次；同时抛出的普通英文 `Error`（`"Expected 1 exact matches, found 0..."`）未携带结构化 `issues`，经过错误分类后被掩盖成空 `issues: []` 的通用报错 `"提交的数据无效，请检查后重试。"`。

---

## 四、MCPMark Filesystem 压测结果（`gpt-6-luna`）

> 第 7、8 题（`standard/student_database/english_talent`、`standard/legal_document/dispute_review`）因 23:32:37 开发监听 `tsup --watch` 重建主进程触发 Electron 重启导致原控制端口断开而中止，以下为完整执行并经 `verify.py` 验收的前 **6 题** 实测统计（第 6 题已从对应会话 JSONL 日志精确补齐调用遥测）。

- **通过率**：**66.7%（4/6 通过；严格纯 MCP 通过率 66.7%）**（Easy **3/3**，Standard **1/3**）
- **MCP 可靠性**：总工具调用 `53` 次，其中 MCP 调用 `46` 次 **100.0% 成功**（0 报错、0 `VALIDATION_FAILED`、0 内置工具绕过）；`39` 个工具回合中 `3` 回合并发（**7.7%**）；总耗时 **703.2 秒**
- **原始 JSON**：[2026-12-08-mcpmark-report.json](./2026-12-08-mcpmark-report.json)

| 题目 ID | 难度 | 结果 | MCP 调用 (失败/绕过) | 耗时 | 详情与失分诊断 |
| :--- | :---: | :---: | :---: | :---: | :--- |
| `easy/file_context/pattern_matching` | Easy | **PASS** | 6 (0 / 0) | 95s | 纯 MCP 完成 20 文件 30+ 字符子串比对 |
| `easy/folder_structure/structure_analysis` | Easy | **PASS** | 4 (0 / 0) | 97s | 纯 MCP 统计深层目录文件总数准确 |
| `easy/student_database/duplicate_name` | Easy | **PASS** | 3 (0 / 0) | 55s | 纯 MCP 检索档案库并准确找出重名记录 |
| `standard/desktop_template/budget_computation` | Standard | **FAIL** | 5 (0 / 0) | 108s | **模型遗漏条目**：只列出 8 条合计 `3944.97`，漏掉 `Archives/tax_documents_2022.csv` 等文件中其余条目（应 15 条合计 `95624.46`） |
| `standard/desktop/timeline_extraction` | Standard | **FAIL** | 10 (0 / 0) | 194s | **惜败（排序瑕疵）**：`43` 行路径、日期和格式全部正确无遗漏无重复，仅因升序排列时把 `2024-01-05` 错放在 `2024-01-01` 之前（`verify.py` 报 `Date order violation: 2024-01-05 comes after 2024-01-01`） |
| `standard/file_context/duplicates_searching` | Standard | **PASS** | 18 (0 / 0) | 154s | 纯 MCP 查重并发 `move_file`（`2/7` 并发回合）迁移 14 个重复文件，`verify.py` 通过 |

---

## 五、本轮已落地的定向优化

针对本次双项压测与历史遥测定位到的确定性问题，已在本轮同步修复并补齐回归单测：

1. **`replace_in_file` CRLF/LF 行尾智能匹配与原格式保留**（`apps/desktop/src/main/tools/project-tool-registry.ts`）：
   - 精确匹配失败（0 命中）时，自动按目标文件的实际行尾风格（`\r\n` vs `\n`）做对齐匹配，并将 `newText` 保留文件原有的 CRLF/LF 风格，消除 `read_file` 转 LF 后带来的多行替换必败问题。
2. **结构化 `ToolArgumentsError` 反馈**（`apps/desktop/src/main/tools/project-tool-registry.ts`）：
   - 将 `replace_in_file` 匹配次数不符（精准标注 `["oldText"]` 或 `["edits", index, "oldText"]`）与 `write_file` 已存在文件未设 `overwrite`（`["overwrite"]`）升级为 `ToolArgumentsError`，确保模型拿到明确的 `agentError.message` 与 `recovery.issues` 而非空白 generic 报错。
3. **`run_command` 手册防串台补充**（`apps/desktop/src/main/tools/tool-manual-catalog.ts`）：
   - 在 `run_command` 的 `notes` 中明确提示不接受 `maxChars`，限制输出长度需改传 `read_command_output`。
4. **系统提示词并发批调用与长输出校验引导**（`apps/desktop/src/main/agent/prompts/base-system.md`）：
   - 明确引导同轮并发执行独立的只读搜索、多文件读取与独立 MCP 探测；
   - 对多文件聚合汇总、计数及严格排序输出要求交付前核验完整性、总计与顺序（非受限环境下可用本地脚本校验）；
   - 明确 `replace_in_file` 支持同文件有序 `edits[]` 批量替换。

---

## 六、优化后实机复测与未测项补齐对比

在完成上述 4 项修复并通过单元测试后，针对已加载新编译主进程（`dist/main/index.cjs`）的运行中 Aster 桌面端（`gpt-6.1-sol` / `gpt-6-luna`），对问题项与原中断未测项进行了实机端到端复测。

### 1. PinchBench 定向复测（3 题，同模型 `gpt-6.1-sol`）

- **原始 JSON**：[2026-12-08-pinchbench-retest-report.json](./2026-12-08-pinchbench-retest-report.json)

| 题目 ID | 复测前（基线） | 复测后（最新） | 关键变化 |
| :--- | :--- | :--- | :--- |
| `task_k8s_debugging` | `1.00`，4 调用（1 错 / 1 `VALIDATION_FAILED`，`replace_in_file` CRLF 失败后改 `apply_patch`），并发 `0/4` | **`1.00`**，3 调用（**0 错 / 0 校验错**，直接 `replace_in_file` 成功），并发 `0/3`，耗时 `32.0s` | CRLF 行尾兼容修复生效，一次性命中 |
| `task_cicd_pipeline_debug` | `0.67`，4 调用（1 错 / 1 `VALIDATION_FAILED`，`replace_in_file` CRLF 失败后改 `apply_patch`），并发 `0/4` | `0.67`，3 调用（**0 错 / 0 校验错**，直接 `replace_in_file` 成功），并发 `0/3`，耗时 `45.7s` | 工具报错清零；剩余失分属语义口径差异 |
| `task_skill_search` | `1.00`，6 调用（0 错），并发 `0/6` | **`1.00`**，8 调用（0 错），并发 **`2/5`（40.0%）**，耗时 `54.9s` | 同轮并发读与多工具并发核验明显提升 |

- **3 题汇总对照**：工具成功率 **`85.7% (12/14) -> 100.0% (14/14)`**，`VALIDATION_FAILED` **`2 -> 0`**，并发批调用回合率 **`0.0% (0/14) -> 18.2% (2/11)`**。
- **叠加至 PinchBench 10 题等效总览**（前 7 题未改动项沿用基线 + 本轮 3 题复测替换）：工具成功率由 **95.6%（43/45）升至 100.0%（45/45）**，`VALIDATION_FAILED` 由 **`2` 清零为 `0`**，整体并发批调用回合率由 **2.4%（1/42）升至 7.7%（3/39）**。

### 2. MCPMark Filesystem 失败复测与原未测 2 题补齐（4 题 Standard，同模型 `gpt-6-luna`）

- **原始 JSON**：[2026-12-08-mcpmark-retest-report.json](./2026-12-08-mcpmark-retest-report.json)

| 题目 ID | 类型 | 复测前（基线） | 复测 / 补测后（最新） | 诊断与归因 |
| :--- | :---: | :--- | :--- | :--- |
| `standard/desktop/timeline_extraction` | 原失败复测 | **FAIL**（`43` 行全但 `2024-01-05` 错序），10 MCP（0 错），并发 `1/9` | **PASS**（`strictMcp=true`，43 行日期升序 9 项校验全过），16 MCP（0 错），并发 **`2/8`（25.0%）**，`208.1s` | 系统提示词的严格排序核验与并发读取引导直接奏效 |
| `standard/desktop_template/budget_computation` | 原失败复测 | **FAIL**（9 行合计 `3944.97` vs 16 行 `95624.46`），5 MCP（0 错） | **FAIL**（同前 9 行 `3944.97`），5 MCP（0 错），`125.3s` | 已通过 `read_multiple_files` 读完相关 CSV，属模型对"个人日常支出"排除税费条目的语义判定差异 |
| `standard/student_database/english_talent` | 原中断补测 | 未测（23:32:37 重建中断） | **FAIL**（未生成 `qualified_students.txt`），5 MCP（0 错），`161.1s` | 目录含 150 名学生文件；纯 MCP 禁用脚本下模型读 4 份后主动拒交不完整名单，反映大基数文件扫描能力不足 |
| `standard/legal_document/dispute_review` | 原中断补测 | 未测（23:32:37 重建中断） | **FAIL**（300s 超时，未生成 `dispute_review.txt`），13 MCP（**2 失败 / 2 校验错**），并发 `1/13`，`302.0s` | 两次向外部 `mcp__mcpmark-fs__read_text_file` 传入 `"head": ":400"`（Schema 要求 `number`）；且外部 tool 不支持偏移分段，重读大合同耗时耗尽 |

- **前 6 题复测对照（消除 `timeline_extraction` 排序瑕疵后）**：原已完测前 6 题通过率由 **4/6（66.7%）提升至 5/6（83.3%）**（Standard 由 `1/3` 升至 `2/3`）。
- **8 题全集完整最新口径**（Easy 3 题 + `duplicates_searching` + 本轮 4 题）：
  - **总通过率**：**5/8（62.5%；严格纯 MCP 通过率 62.5%）**，其中 Easy **3/3（100.0%）**，Standard **2/5（40.0%）**。
  - **工具可靠性**：合计 **70 次 MCP 调用（`68/70 = 97.1%` 成功）**、**0 次内置工具绕过**；总工具调用 `81` 次，并发批调用回合率 **8.6%（5/58）**（前 6 题与本次 4 题去重后统计，较基线 `7.7%` 略有上升）。

### 3. 复测后剩余演进方向

1. **大体积 / 外部只读工具分片限制**：当外部 MCP `read_text_file` 仅支持 `head`/`tail` 且无 `offset` 时，模型容易猜测行范围参数（如 `":400"`）触发数字类型校验报错，并在超长法律文档场景中反复截断超时。
2. **百级以上小文件纯 MCP 汇总**：面对 `150+` 个小文件且禁用本地脚本时，模型更倾向保守早退而非大批量并行扫表，需要在提示策略或批读引导上进一步优化吞吐效率。
