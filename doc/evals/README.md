# Agent 工具调用能力测评体系与复现指南

[2026-12-15 任务计划、待办与视觉复核对照](./reports/2026-12-15-agent-progress-and-review.md)记录了同题三次实测及单项清单、简单问答对照。

本目录用于集中沉淀 Aster Agent 工具调用能力的**三层评估方法**、**可复现评测脚本**与**历史基准报告**，便于每次调整工具底座、参数校验、提示词或切换底层模型后做客观回归对比。

[2026-12-15 多次压缩与历史检索评测](./reports/2026-12-15-memory-recall.md)覆盖自动检索、模型主动查原话及无答案对照。

---

## 一、三层评估方法

1. **第一层：自动化单元与运行时门禁（确定性基线）**
   - 覆盖 `apps/desktop/src/main/tools`、`src/main/plugins`、工具运行时批执行/台账、权限策略与渐进式披露测试。
   - 目的：确认工具 Schema、防错归一化、熔断与权限护栏零退化。

2. **第二层：真实历史会话 JSONL 遥测体检（生产分布）**
   - 直接扫描本机 `~/.aster/conversations/*/conversation.jsonl`，统计整体工具成功率、`VALIDATION_FAILED` 占比、单轮并发批调用率，以及高频跨工具参数串台/路径猜测模式。

3. **第三层：外部端到端基准实战（“Agent 版 3DMark”）**
   - **PinchBench**（`pinchbench/skill`）：面向真实工作流的个人 Agent 基准，默认抽取 **10 题 Windows 纯本地自动化判分题**（覆盖上下文记忆、JSON 清理、多文件重构、CI/K8s 修复、日志异常分析、3 轮跨会话迭代代码）。
   - **MCPMark Filesystem**（`eval-sys/mcpmark`）：重度长链路 MCP 压测，强制要求纯走 `mcpmark-fs`（`@modelcontextprotocol/server-filesystem`）完成目录统计、跨文件检索、预算汇总、时间线排序与文件归档，校验是否零绕过内置工具。
   - **电脑操控与浏览器交互基准**：遵循 [电脑操控与浏览器能力评测标准](./电脑操控与浏览器能力评测标准.md)，针对 `computer_use`（点/滑/滚/输清/轨迹 `RMSE`/多光标多窗并发）、`browser_control` 与 `local_browser_control`（基础交互、多标签并发与任务分组删留生命周期）做双模型对比评测。

---

## 二、环境准备与复现步骤

### 前置依赖
- Node `>= 24`、Python `>= 3.10`（需安装 `pyyaml`）、`curl`
- 在运行中的 Aster 客户端打开：**设置 → 常规设置 → 外部 Agent 控制接口 → 开启「允许本机外部 Agent 控制 Aster」**

### 1. 拉取外部基准题库到系统临时目录
> 第三方题库与测试夹具统一放在系统临时目录（例如 `%TEMP%\aster-evals`），不要提交进源码仓库。

```powershell
$evalRoot = "$env:TEMP\aster-evals"
New-Item -ItemType Directory -Force -Path $evalRoot | Out-Null
git clone --depth 1 https://github.com/pinchbench/skill.git "$evalRoot\pinchbench"
git clone --depth 1 https://github.com/eval-sys/mcpmark.git "$evalRoot\mcpmark"
```

### 2. 运行 PinchBench 自动化套件
```powershell
# 先校验题库加载与评分桥接
node doc/evals/scripts/run-pinchbench-aster.mjs --dry-run

# 单题冒烟
node doc/evals/scripts/run-pinchbench-aster.mjs --suite task_memory

# 跑默认 10 题（可使用 --model <providerId:modelId> 指定模型）
node doc/evals/scripts/run-pinchbench-aster.mjs
```

### 3. 运行 MCPMark Filesystem 套件
先在本地缓存官方 MCP 文件系统服务端（避免每次 `npx` 冷启动超时）：

```powershell
$mcpDir = "$env:TEMP\aster-evals\mcp-server"
New-Item -ItemType Directory -Force -Path $mcpDir, "$env:TEMP\aster-evals\mcpmark-sandbox" | Out-Null
Set-Content "$mcpDir\package.json" '{"private":true}'
npm --prefix $mcpDir install --no-audit --no-fund @modelcontextprotocol/server-filesystem@2025.12.18
```

然后在 Aster **设置 → MCP → 添加 MCP Server** 中临时添加（`id: mcpmark-fs`、`transport: stdio`、`command: node`，`args` 依次填入上述 `dist\index.js` 与 `mcpmark-sandbox` 目录），测完可删除：

```powershell
# 干跑校验夹具下载（带时间戳解压）与 verify.py 加载
node doc/evals/scripts/run-mcpmark-aster.mjs --dry-run

# 单题冒烟
node doc/evals/scripts/run-mcpmark-aster.mjs --server-id mcpmark-fs --suite easy/file_context/pattern_matching

# 全套 Windows 兼容 8 题压测
node doc/evals/scripts/run-mcpmark-aster.mjs --server-id mcpmark-fs
```

### 4. 运行多工具并发与超长输出卸载专项基准
内置独立 stdio MCP 夹具 [concurrency-mcp-server.mjs](./scripts/fixtures/concurrency-mcp-server.mjs) 提供固定延时只读查询（`slow_read`）与 1,200 行大文档返回（`fetch_large_doc`），配合 6 项专项脚本校验并行读/命令、混合读写冲突与 `read_tool_output` 深层检索：

```powershell
# 干跑校验 6 个并发与卸载测试场景
node doc/evals/scripts/run-concurrency-bench-aster.mjs --dry-run

# 若要运行第 4/5 题外部 MCP 项，先在 settings.jsonc 注册 id=concurrency-mcp 的 stdio MCP（指向上述夹具脚本），测完删除
node doc/evals/scripts/run-concurrency-bench-aster.mjs --server-id concurrency-mcp
```

---

## 三、Windows 实践注意事项
- **UTF-8 输出与读文件**：脚本调用 Python 时已自动注入 `PYTHONUTF8=1` 与 `PYTHONIOENCODING=utf-8`，避免 GBK 下读取 UTF-8 夹具或打印 emoji 报错。
- **ZIP 时间戳保留**：`run-mcpmark-aster.mjs` 使用 Python `zipfile` + `os.utime()` + `\\?\` 长路径前缀还原文件修改时间。
- **剔除不兼容的 POSIX 测试项**：
  - PinchBench 的 `task_shell_command_generator` 与 `task_git_rescue_recovery` 硬编码调用 `/bin/bash`，默认套件已排除（可用 `--suite all-local` 获取 17 题清单）。
  - MCPMark 的 `standard/folder_structure/structure_mirror` 上游 `verify.py` 存在 `f"complex_structure_mirror/{mirror_path.relative_to(...)}"` 的 `/` 分隔符硬编码，Windows 默认 8 题套件中已替换为 `standard/student_database/english_talent`。
- **防止开发模式热重启中断**：跑多题实时基准期间避免同时修改 `apps/desktop/src/main` 或 `packages/*`，否则 `tsup --watch` 重建主进程会触发桌面端重启、旧本机控制端口断开。

---

## 四、评测标准与报告归档

- [2026-12-15 套餐缓存和工具调用复测](./reports/2026-12-15-cache-luna.md)
- [2026-12-15 工具定义与命令回执离线回放](./reports/2026-12-15-tool-context-replay.md)

- [2026-12-15 首轮请求和间隔续接对照](./reports/2026-12-15-cache-prefix.md)
- **评测标准规范**：[电脑操控与浏览器能力评测标准](./电脑操控与浏览器能力评测标准.md)（含桌面多光标轨迹量化、多浏览器并发与标签页分组设计规范及 `GPT-6.1 Terra` vs `GPT-6 Luna` 高思考对比口径）
- [2026-12-09 多工具并发与深层工具优化评测报告](./reports/2026-12-09-concurrency-and-tool-opt-eval.md)（含 [BEFORE 并发 JSON](./reports/2026-12-09-concurrency-before-report.json)、[Round 2 优化 JSON](./reports/2026-12-09-concurrency-after-report.json)、[Round 3 深化对比 JSON](./reports/2026-12-09-concurrency-round3-report.json) 与 [dispute_review 复测 JSON](./reports/2026-12-09-mcpmark-dispute-retest-report.json)）
- [2026-12-08 工具调用能力综合评测报告](./reports/2026-12-08-tool-capability-eval.md)（含 [PinchBench 原始报告 JSON](./reports/2026-12-08-pinchbench-report.json) 与 [MCPMark 原始报告 JSON](./reports/2026-12-08-mcpmark-report.json)）
