# LangChain 与 LangGraph 改造方案

## 2026-12-13 当前执行流程和性能

当前版本采用 `codex/aster-runtime-perf` 的执行循环。原版基准为 `fix/workbench-investigation@fcd841c` 加当时的 33 项本地修改，后文保留原有图执行方案供对照。

`runAgentLoop` 只准备一次初始上下文。每轮先消费可用输入、处理预算，再请求模型。模型返回工具调用时，按原批次交给 `executeRuntimeToolBatch`。重试限于模型请求，已输出正文后不自动重试。循环保留步数上限、取消信号、工具结果顺序、终止工具与跟进输入的优先级。

- 新工具在 `ToolHandlerRegistry` 或插件入口注册，声明参数、权限、所需 Skill 和并发策略。工具实现不参与模型重试。
- 新模型协议通过 `ModelProviderAdapter` 和 `ModelAdapterRegistry` 接入。协议私有状态留在适配器侧，循环只使用项目消息类型。
- 审批按运行和工具记录绑定，决定落盘后才继续。批准后复查取消、工具可用性和 Skill 快照，再执行原提案。应用重启只恢复排队任务，运行中任务按中断处理。
- 主库 v36 移除旧图检查点表，启动不再导入独立的 LangGraph 数据库。ThreadLog、上下文摘要和对话启动检查点继续使用。LangGraph 仅用于旧存储的兼容性测试，模型适配仍用 LangChain Core 与各供应商包。

### 桌面执行进程

OpenAI Chat 与 Responses 适配器按调用 ID 配对后，仅精简完全成功且无警告或截断的 `run_command` 批处理回执。保留完整输出、终端、工作目录、命令 ID、状态、退出码、完成时间和耗时。模型历史中已出现的同一命令和默认显示标题不再重复发送。原始日志、UI 和执行校验不变。

套餐 WebSocket 池最多容纳 20 条连接，握手也占用名额。可续接会话默认空闲 20 分钟回收，其他连接 10 分钟。空闲回收最迟在连接创建后 50 分钟执行，正在进行的请求结束后再释放。池满优先淘汰没有可用响应的空闲连接，同类按最近使用时间淘汰。重启后不恢复旧连接。

桌面启动后由 `initializeServices` 创建 `AgentServer`，窗口加载完成后预启动一个无窗口子进程。主对话、标题、摘要和记忆使用同一进程内的模型适配器。父子进程通过 `fork` 私有 IPC 传输请求、取消、流式片段和结果，没有新增监听端口或 Renderer 可调用的底层命令接口。

| 所在位置 | 当前职责 |
| --- | --- |
| Electron Main | `AgentRuntime`、`runAgentLoop`、上下文与任务编排、工具选择、权限与审批、工作区锁、SQLite、ThreadLog、原生窗口和通知 |
| 共享执行子进程 | 模型协议与网络请求、流式解析、启动已授权的命令、转发标准输出和错误输出、结束命令进程树 |

单次请求使用独立编号。账号令牌按需向主进程发起与进行中请求关联的回调。子进程断开时，未完成的请求失败，已发命令不自动重放。后续新请求可创建新的执行进程。正常退出先停止任务与工具，再关闭执行服务。子进程不打开第二份业务数据库。

### 全量迁移验证范围

独立测试 `benchmarks/isolated-runtime.test.ts` 在临时目录里启动持有 `AgentRuntime`、SQLite 和会话日志的子进程。测试让子进程阻塞，再审批一条只读命令，等命令完成后中止子进程。两次启动都必须保留唯一的工具完成记录，正在运行的轮次标为失败。测试子进程不连接桌面数据库。桌面原生通知、团队状态、历史与其他同步数据消费者接入同一异步服务后，才能切换正式数据的所有权。

### 复测桌面进程隔离

先编译桌面产物，再在项目根目录运行下列 PowerShell 命令。测试使用合成工作区、临时数据库和本地回环流式接口，Windows 下可执行真实的只读命令。比较 `peakGapMs`、`above50ms`、`above200ms` 和 `elapsedMs`。服务预启动耗时单列为 `startupMs`。这些指标测量宿主事件循环，界面渲染需要单独核验。

```powershell
pnpm --filter @agent/desktop build
pnpm --filter @agent/desktop exec vitest run benchmarks/isolated-runtime.test.ts
$env:ASTER_BENCH_COMMANDS = "1"
try {
  foreach ($mode in "inline", "server", "server", "inline", "retry") {
    $env:ASTER_BENCH_EXECUTION = $mode
    pnpm --filter @agent/desktop exec vitest run benchmarks/runtime-concurrency.test.ts --maxWorkers=1 --reporter=verbose
    if ($LASTEXITCODE -ne 0) { throw "基准失败 $mode" }
  }
} finally {
  Remove-Item Env:ASTER_BENCH_COMMANDS, Env:ASTER_BENCH_EXECUTION -ErrorAction SilentlyContinue
}
```

`inline` 和 `server` 复用同一模型适配器和模拟接口，分别从宿主和子进程执行。默认 `retry` 模式继续验证十路首次超时和恢复逻辑，不依赖模型服务。所有模式都检查每个对话三次成功工具调用、最终输出和角标查询。

### 本地对照

Windows、Node.js 24.14.1。两版在同一个 Vitest 进程中交替运行，各预热一次后测 12 对。每次新建临时工作区、SQLite 和日志，用模拟模型固定返回 16 个文本片段，文件工具照常读写，审批自动同意。计时从发送到运行清理完成，包括本地持久化。断言运行终态、模型轮数、已完成工具数、审批数和文本增量数。

| 场景 | 原版中位耗时 | 实验版中位耗时 | CPU 时间中位数（原版 → 实验版） | 实验版较快 |
| --- | ---: | ---: | ---: | ---: |
| 纯文字 | 121.5 ms | 42.0 ms | 109.5 → 31.0 ms | 12/12 |
| 分三轮各读取 8 个 16,320 字节文件 | 752.8 ms | 475.2 ms | 577.5 → 399.0 ms | 12/12 |
| 连续审批 4 次文件写入 | 317.3 ms | 172.7 ms | 234.0 → 108.5 ms | 12/12 |

跨批次会受磁盘和系统负载影响。早一次配对测试中批量读取有 2 对实验版更慢。复查修正后的最后一轮，批量读取时每次运行的最大定时器间隔中位数从 179.7 ms 降至 96.9 ms（采样周期 5 ms）。这项指标包含调度延迟，不能当成界面帧时。结果不含网络推理、会话打开或页面渲染，不能推算整体加速比例。

复测时在当前工作目录运行以下命令。只把已检查、已安装依赖的原版工作树作为基准，测试会加载该目录的源代码。省略环境变量时只测当前版。

```powershell
$env:ASTER_RUNTIME_BASELINE = 'D:\path\to\baseline\Agent'
pnpm --filter @agent/desktop exec vitest run benchmarks/runtime-loop.test.ts --maxWorkers=1 --reporter=verbose --disableConsoleIntercept
Remove-Item Env:ASTER_RUNTIME_BASELINE
```

## 旧方案记录

ChatGPT 套餐授权复用现有 Responses 适配器和 Runtime／LangGraph 工具循环。主进程在每次请求前取得当前账号令牌，套餐请求限定官方地址，移除预览不支持的参数并以 `additional_tools` 传递本地工具；服务明确报告套餐用量限制时不自动重试，普通 Responses 供应商的请求保持不变。〔FACT｜`apps/desktop/src/main/model/chatgpt-plan-fetch.ts`、`apps/desktop/src/main/model/langchain-model-adapter.ts`〕

模型调用的认证在 Main 使用带类型的 `ModelAuthentication` 合同，区分普通 `api-key` 与账号套餐 `chatgpt-plan`；未设置该字段时沿用 API Key。ChatGPT 适配器在取得令牌或发起请求前校验协议和官方地址，未知类型拒绝执行；仅支持 API Key 的生图及连接测试拒绝账号认证；不将认证信息放进仅供上下文计算的模型配置。后续新增账号时，分别实现并验证该供应商的登录、权限、令牌生命周期、请求地址及套餐规则，不能仅凭 OAuth 登录成功就认定可使用订阅额度。通过厂商独立 Agent／CLI 接入时，应单独评估运行、工具权限和官方条款，不把它当作普通模型令牌。〔FACT｜`apps/desktop/src/main/model/model-contracts.ts`、`apps/desktop/src/main/model/langchain-model-adapter.ts`、`apps/desktop/src/main/model/image-generation-adapter.ts`〕

> 文档状态：技术选型与迁移决策；生产主链已迁移到 `createAgent`，Desktop 与全仓 lint/typecheck/test/build 已通过，桌面端已重启加载最新构建；真实 Provider、审批和恢复场景仍需手工验收
> 决策日期：2026-08-19
> 适用范围：`apps/desktop` 的 Agent Runtime、模型适配、工具循环、Skill 上下文和可恢复执行
> 前置基线：`b009d52 checkpoint：LangGraph 改造前工作树`

## 1. 决策摘要

本项目采用 **LangChain Core/Provider + LangGraph**，替换当前 `AgentRuntime` 内部自研的模型/工具循环和状态流转。

`AgentRuntime` 不删除。它继续是 Electron Main、IPC 和现有业务调用方看到的应用入口与兼容 façade，负责项目边界、权限、审批、SQLite 业务事实、事件合同、Queue/Steer、Subagent 和错误映射。LangGraph 接管 façade 内部的执行图、节点循环、条件路由、中断恢复和图状态 Checkpoint。

当前代码使用 `langchain@1.5.9` 的 `createAgent + createMiddleware` 作为生产主链，已接入自定义 SQLite Checkpoint、LangGraph `interrupt/Command` 审批恢复、框架 `ToolNode` 调度、`modelCallLimitMiddleware`、`beforeAgent` 上下文初始化和自定义模型重试 Middleware。Runtime wrapper 仍保留参数边界、权限、审计、事件和项目操作锁；框架负责模型/工具循环、重试控制与图恢复，项目负责业务事实和副作用合同。

这不是把所有业务搬进框架，也不是继续保留两套生产 Agent Loop：迁移完成后，旧的 `for` 循环和旧 Provider 协议解析从生产路径删除；Runtime 只保留应用边界适配。

## 2. 已确认的技术栈

| 层 | 最终选择 | 责任边界 |
| --- | --- | --- |
| 桌面容器 | Electron 43.4.x | Main、Preload、Renderer 生命周期和本机权限边界 |
| 运行时 | Node.js 24.x + TypeScript 6.x | 应用编排、工具、持久化和模型请求 |
| Agent 主链 | `langchain@1.5.9` | `createAgent`、`createMiddleware`、内置模型调用次数限制和标准 `model -> tools -> model` 循环 |
| 图运行时 | `@langchain/langgraph@1.4.10` | `ToolNode`、状态 reducer、`interrupt`/`Command`、图级 Checkpoint 和执行控制 |
| LangChain 基础层 | `@langchain/core@1.2.8` | `BaseChatModel`、消息、Tool/StructuredTool、Runnable 和中立模型合同 |
| OpenAI | `@langchain/openai@1.5.8` | Chat Completions 与 Responses 模型；OpenAI-compatible 端点使用 Chat Completions 配置 |
| Anthropic | `@langchain/anthropic@1.5.6` | Messages 模型、Tool Calling、Thinking 参数映射 |
| Google | `@langchain/google-genai@2.2.0` | Gemini Generate Content、Tool Calling 和 Thinking 参数映射 |
| 图 Checkpoint 合同 | `@langchain/langgraph-checkpoint`（由 LangGraph 引入） | `BaseCheckpointSaver`、Checkpoint/metadata/writes 合同 |
| 图 Checkpoint 存储 | 项目 `NodeSqliteCheckpointSaver`，基于现有 `node:sqlite` | 避免 Electron 原生 ABI 和重复 SQLite 驱动；保存图恢复状态，不替代业务数据库 |
| 业务数据库 | 现有 `AgentDatabase` + SQLite | 会话、消息、Run、Tool、审批、Subagent、附件和 UI 可见事实 |
| 校验 | Zod + JSON Schema | IPC、配置、Skill frontmatter、工具参数和持久化边界 |
| 上下文 | 现有 `ContextManager`/压缩器 + LangChain 消息转换 | Token 预算、历史裁剪、Checkpoint 摘要和附件策略仍由项目控制 |
| Skill | 现有 `SkillDocumentStore`/`parseSkillMarkdown` 加 Runtime `SkillCatalog/Loader` | 渐进发现、按需加载、版本/哈希快照和受预算约束的上下文注入 |
| 测试 | Vitest 4、Playwright | 图纯函数、适配器、Checkpoint、审批恢复、Runtime 合同和 UI 闭环 |

### 2.1 明确不采用

- 不采用 Vercel AI SDK 作为 Agent Runtime 或最终模型适配层。
- 不引入 `@langchain/community`、AutoGen 或 CrewAI；已有 LangChain/LangGraph 能力足够时不再并行引入第二套 Agent 框架。
- 不使用已废弃的 `createReactAgent` 或旧 `AgentExecutor`。生产顶层运行时使用当前 LangChain `createAgent`，项目业务通过 Middleware 和 Runtime callback 接入。
- 不把 LangChain Memory 当作聊天历史事实源；UI 历史和业务持久化仍由 `AgentDatabase` 管理。
- 不把 `@langchain/langgraph-checkpoint-sqlite` 带入最终生产依赖。该包依赖 `better-sqlite3`，当前冒烟测试在 Node 24 中因缺少 native binding 直接失败，Electron ABI 还需要额外 rebuild；继续使用会引入与现有 `node:sqlite` 重复的驱动和打包风险。

## 3. 运行时职责分层

```text
Electron Bootstrap
  -> IPC Adapter
      -> AgentRuntime（应用 façade）
          -> LangGraphExecutor（图执行边界）
              -> LangChain ChatModel / StructuredTool
              -> NodeSqliteCheckpointSaver
          -> AgentDatabase（业务事实）
          -> Permission / Workspace / Tool adapters
```

### 3.1 AgentRuntime 保留职责

- 校验并接收 IPC 输入，解析会话、项目、权限和模型快照。
- 创建/取消/替换 Run，维护 Queue/Steer 和恢复入口。
- 在模型或工具节点外持久化用户可见消息、Tool 行、Run 终态和 Subagent 结果。
- 通过既有 `ConversationRunEvent` 向 Renderer 发事件，保持协议不变。
- 解析文件变更和命令审批；审批通过前不能产生副作用。
- 维护项目工作区、路径安全、命令进程树、冲突等待和错误脱敏；框架递归/模型调用最终保护映射为不可自动重试的 `MODEL_RUN_LIMIT_REACHED`，单轮工具调用过量归为模型响应无效，不向 Renderer 暴露 LangGraph 原始异常。

### 3.2 LangGraph 负责的职责

- 图状态及 reducer：模型消息、模型调用计数、Runtime 回合数、上下文是否已初始化、成功工具标记和激活 Skill 快照。
- `createAgent` 的 `model -> tools -> model` 条件循环和完成边；最大模型调用次数由 `modelCallLimitMiddleware` 按同一 `thread_id` 计数。
- `createMiddleware.beforeAgent` 在 Run 图线程首次进入时调用 Runtime 的 Context Builder，写入本轮初始上下文；同一线程后续 Queue/Steer 或审批恢复不会重复追加上下文。
- 自定义 `wrapModelCall` Middleware 为每次语义模型请求生成稳定 `requestId`，执行可取消、可观测的模型重试；Runtime 提供重试判定、退避、等待以及 `onRetry/onSuccess/onFailure` 回调，并用同一个 ID 更新持久 `model_retry` Timeline 事实。
- 通过 `interrupt()` 暂停等待审批；通过 `new Command({ resume })` 恢复同一 `thread_id`。每个 Run 的图调用先建立独立的 LangChain 异步配置上下文，避免从父 ToolNode 调度的 Subagent 继承父图内部配置并把自己的审批断点写到错误线程。图执行边界同时接受 `invoke()` 返回的 `__interrupt__` 和上游直接抛出的顶层 `GraphInterrupt`，两者归一到相同的 `onInterrupt` 回调。
- 在每个安全节点边界保存 Checkpoint。当前应用重启只恢复尚未开始执行的 queued Run；已进入图的 running Run 保守标记失败，不跨进程重放副作用。
- 为 Subagent/团队未来扩展保留子图和并行 `Send` 的能力，但本批不宣称完整团队 Supervisor 已实现。

## 4. LangGraph 图形状

```text
START
  -> createAgent.beforeAgent（Runtime Context Builder 初始化历史、附件、Checkpoint 和工具预算）
  -> createAgent.beforeModel（注入 Queue/Steer、Agent 消息和激活 Skill 上下文）
  -> createAgent.model（Runtime 的 CallbackChatModel 调用 LangChain Provider Adapter）
       └─ wrapModelCall Middleware（无可见输出/可重试错误时按 Runtime 策略重试）
       ├─ 有 tool call -> tools
       ├─ 无 tool call 且有待处理输入 -> 同一 thread 再次 invoke，从 beforeModel 开始
       ├─ 无 tool call 且无待处理输入 -> END
       └─ 到达最后保留轮 -> 禁用工具并从现有证据生成最终回答
  -> createAgent.tools
       ├─ 普通结果 -> model
       └─ 审批 interrupt -> Command({ resume }) 后从同一工具节点恢复
```

图状态只保存可恢复执行所需的结构化值，不把完整业务数据库行复制进去。`CallbackChatModel` 把 `createAgent` 的模型节点接到项目中立 Model Port；真正的 Provider 调用仍由 LangChain-backed Adapter 完成，并保留流式事件、脱敏重试和模型快照合同。工具回合使用 `createAgent` 自带 ToolNode；Runtime batch coordinator 收到完整 Tool Call 批次后按业务调度策略分组，安全并发窗口再交给 LangGraph `ToolNode` 执行。所有调用仍经过 Registry 的参数、权限、审计、取消和副作用边界。

外层固定使用 `version: "v1"`，使一轮多个 Tool Call 进入同一个 ToolNode 批次；`v2` 会拆成独立 `Send`，Runtime 将无法在首个文件写入前统一准备整批 Diff 和 `expectedContent`。外层 ToolNode 的并发只调用同一个批次协调器，真正的只读/命令并发宽度与副作用顺序仍由 Runtime 决定。

Queue/Steer 在模型已经返回无工具结果后到达时，Executor 会在同一 `thread_id` 上用空消息再次 `invoke`，并保留 `contextPrepared` 状态，确保只重新经过 `beforeModel` 注入持久化输入。不使用 `afterModel.jumpTo("model")`，因为该跳转会绕过 `beforeModel`，导致持久化输入无法被注入。

取消使用 Runtime 的 `AbortSignal` 传入 Graph、ChatModel 和工具；取消不会重放已经开始的副作用。Runtime 只提供上限配置和错误映射，不再维护第二个 Agent 工具循环。

模型调用上限和图递归上限是两层不同的保护：`modelCallLimitMiddleware` 按同一 `thread_id` 统计真实模型调用，项目的 `MAX_AGENT_LOOPS` 映射为该限制；LangGraph 的 `recursionLimit` 统计 `createAgent` 内部所有图节点步数（包括 Middleware、模型和 ToolNode），不能直接把它当成模型轮数。该上限是异常失控保护，不是日常任务预算：普通 Run 最多允许 64 次模型调用，正常任务依靠模型自行结束。第 63 次是最后一个可使用工具的模型轮，要求把必要工具和任务清单收尾合并；第 64 次不再下发工具定义，只允许模型依据已有证据给出最终回答并如实说明未完成项。Executor 仍为每个 Run 设置 `max(25, maxSteps * 8 + 8)` 的图预算。若达到上限后仍需调用模型（包括最后一次回答期间新到回执），或图本身异常递归，则映射为模型运行最终保护错误，沿既有执行暂停机制阻止未读回执自动另起 Run 绕过保护。已经生成的回答保留，尚未消费的消息保持未读；用户明确继续后才解除暂停并读取，权限沿原显式输入规则处理。正常子代理完成后的自动唤醒保持不变。

### 4.1 框架能力采用矩阵

| 能力 | 当前做法 | 结论 |
| --- | --- | --- |
| Agent Loop、路由、ToolNode | `createAgent` + `createMiddleware` | 使用框架 |
| 模型调用次数限制 | `modelCallLimitMiddleware`，按 Run 的 `thread_id` 计数 | 使用框架 |
| Provider 请求与 Tool Calling | LangChain Provider 包 + 项目中立 Adapter | 使用框架，保留业务端口 |
| Checkpoint | LangGraph `BaseCheckpointSaver` 合同 + `NodeSqliteCheckpointSaver` | 使用框架合同，自有存储适配 |
| 工具审批 | LangGraph `interrupt/Command` + Runtime 的 Diff/命令审批事实 | 使用框架执行控制；不使用通用 HITL Middleware |
| 工具错误 | ToolNode 消息合同 + Runtime 持久化失败 Tool 行和事件 | 组合使用；通用错误 Middleware 不能替代审计事实 |
| 模型重试 | LangGraph Executor 的自定义 `wrapModelCall` Middleware；Runtime 提供流式感知、重试判定、退避等待和持久 `model_retry` 生命周期回调 | 不使用 LangChain 内置重试；需要保留已有文本后禁止重放、空响应策略、真实脱敏错误和单卡片终态合同 |
| 上下文压缩 | 项目 ContextManager + LangChain 消息转换 | 不使用内置摘要；必须保留原始历史、增量摘要、相关历史、附件和 Skill 统一预算 |
| Skill | SkillRuntime + Graph State 快照 + beforeAgent 初始上下文 / beforeModel 临时注入 | 框架保存恢复状态，正文解析和预算由项目实现 |
| Subagent、跨 Agent 通信 | 每个执行 Run 仍使用 `createAgent`；对话、消息、队列和唤醒写业务 SQLite | 不使用短生命周期内存子 Agent 替代持久化业务对话 |
| 单轮 Tool Call 总量和副作用调度 | Runtime 每轮 32、读 8、非只读模式下默认并行命令 4，文件/通信有序；询问模式逐条审批后进入并行窗口，`parallel=false` 可降级命令 | 框架累计 Tool 限制语义不同，保留项目策略 |

## 5. 模型适配方向

〔FACT｜apps/desktop/src/main/model/langchain-model-adapter.ts:848〕Responses 工具参数以 completed 最终响应的 function_call 输出为准，修复 SDK 增量未拼齐时把完整参数变成空对象的问题。仍复用 LangChain 响应元数据及原 JSON/Schema 校验，不增加 SSE 解析器或第二套工具循环；无最终快照时沿用原流式调用，其他 Provider 不变。回归覆盖同名多调用、缺失／部分 delta、最终快照替换、非法 JSON／非对象拒绝及真实空对象不补猜字段。

保留中立的 `ModelProviderAdapter` 作为应用端口，但实现改为 LangChain-backed adapter。这样上下文压缩、连接测试和现有测试调用方不需要同时改变，Provider 协议解析不再由项目手写。

对话请求可通过 `CompleteTurnInput.cacheKey` 提供稳定、不含正文的会话范围；OpenAI Chat／Responses 工厂将其传入 LangChain `promptCacheKey`，复用 SDK 的请求映射。Runtime 主链按会话而非 Run 生成范围，未提供范围的独立调用和其他 Provider 保持原行为，不新增手写协议层。

```text
ModelConfiguration
  -> LangChainModelFactory
      openai-chat-completions -> ChatOpenAI({ useResponsesApi: false })
      openai-responses         -> ChatOpenAI({ useResponsesApi: true })
      anthropic-messages       -> ChatAnthropic
      google-gemini            -> ChatGoogleGenerativeAI
```

Anthropic 的配置 `baseUrl` 延续项目原有的版本化格式（例如 `https://api.anthropic.com/v1`）；Adapter 会在交给 SDK 前移除末尾的 `v1`，因为 Anthropic SDK 会固定追加 `/v1/messages`。Google 的配置 `baseUrl` 可以填写官方格式 `https://generativelanguage.googleapis.com/v1beta`，Adapter 会把末尾的 `v1`、`v1beta` 或 `v1alpha` 拆成 SDK 的 `apiVersion`，避免 Provider 再次拼接同一个版本路径。`@google/generative-ai@0.24.1` 的公开 `RequestOptions` 没有自定义 `fetch` 字段，因此 Google 请求使用 SDK 的全局 `fetch`；Adapter 的自定义请求注入仅对 OpenAI 和 Anthropic 生效，不能把 Google 的测试替换钩子当成生产网络代理能力。

约束：

1. `maxRetries`、可重试错误和空响应规则由 Runtime 提供给 Graph Middleware；Provider SDK 不得隐式重放带副作用的回合。
2. `AbortSignal` 必须贯穿 ChatModel stream；收到可见文本或 Tool Call 后不能自动重放该请求。
3. Provider-specific reasoning、附件和原始响应只在 adapter 内转换；业务 Runtime 不判断供应商字段。Adapter 将可读输出归一为完整内容、摘要或面向用户的短进度，并把不可读签名/加密推理留在 Provider State 中原样重放。OpenAI Chat 兼容协议的 `reasoning_content` 本身没有内容类型标记：默认按兼容模型的完整内容处理，GPT 数字版本系列（含供应商前缀，排除 GPT-OSS）按其供应商摘要语义处理，不生成持久 `reasoningContent`。
4. LangChain `AIMessage`/`ToolMessage` 只在图和 adapter 内使用；落库继续使用当前中立 `ModelMessage` 合同。
5. 旧 `model-protocol-adapter.ts`、`openai-compatible-adapter.ts` 和 AI SDK adapter 在新 adapter 通过回归后删除，不保留生产双路回退。
6. 新快照只写 LangChain 版本 2；迁移期只读转换 AI SDK 版本 1 的 Assistant Provider State。OpenAI Chat 的兼容端点字段 `reasoning_content` 由 Adapter 在序列化后的请求体中窄范围补回，其他 Provider 使用 LangChain 原生消息块。
7. Provider 明确拒绝图片且当前消息没有新图片时，Adapter 可以在首个请求尚无任何输出的前提下，把历史图片转换为带附件标识的文字说明并只重试一次；当前消息包含图片时不得降级，Runtime 也不承担此 Provider 兼容分支。

## 6. Skill 生命周期与上下文

Skill 正文不写入聊天 Timeline。它是本次 Run 的上下文输入和可恢复状态，遵循渐进加载：

```text
Level 0  工具 Schema 中提供 load_skill 的名称和一句话用途
Level 1  ContextBuilder 注入受预算限制的 name + description 目录
Level 2  模型调用 load_skill 后，加载 SKILL.md 正文到本次模型上下文
Level 3  需要时通过受控 reference 工具加载 references/templates 的单个文件
```

### 6.1 组件

- `SkillCatalog`：从 `SkillDocumentStore` 得到已启用、作用域匹配的元数据，不把任意目录暴露给模型。
- `SkillResolver`：按 Skill ID、当前 Project/Agent 范围和依赖检查可用性。
- `SkillLoader`：读取并解析 `SKILL.md`，使用 canonical path、版本和 SHA-256 内容哈希形成不可变快照。
- `SkillContextProvider`：按 ContextManager 预算返回系统上下文片段；Skill 指令置于明确分隔符中，不能覆盖系统安全、权限和项目边界。
- `SkillSnapshot`：写入 Graph State，并在 Run 快照/Checkpoint 中保存 `id/version/contentHash`。正文过大时保存到受控 Artifact，恢复时按哈希校验读取。

Agent `capabilityScope=custom` 时，`skillIds` 必须进入同一个 `SkillRuntimeContext`，同时约束目录、`load_skill`、`read_skill_reference` 和压缩/恢复后的正文重建；`inherit_all` 不增加此 Agent 过滤。`project` 与 `team` 作用域分别要求当前 Project 和团队会话。Reference 必须在读取前检查文件大小，并用 fatal UTF-8 解码拒绝二进制或损坏文本。

模型不会因为看到了摘要就“自动知道详细说明”。`load_skill` 必须是一个真实工具，工具描述明确说明何时调用；加载失败以结构化 Tool 错误返回，允许模型在同一图中修正参数。压缩后由 `SkillContextProvider` 根据快照重新组装正文，不依赖旧消息仍留在上下文中。

ContextManager 在每次历史裁剪前为 Skill Runtime 固定预留正文预算：`max(1024, min(12000, floor(effectiveContextWindow * 0.12)))`，无模型窗口时使用 48,000 Token 作为保守基准。预算计入 `estimatedSystemTokens` 和固定上下文开销，因此 Skill 激活不会把历史裁剪结果推过本轮阈值。

一次 Graph Run 首次进入 `createAgent.beforeAgent` 时调用 Runtime 的 `prepareContext`，把系统规则、Checkpoint、未覆盖历史、相关历史、附件和工具预算形成初始消息状态。`contextPrepared` 随 Graph State 持久化；同一 Run 的 Queue/Steer 追加和审批 `Command({ resume })` 只重新经过 `beforeModel`，不会再次追加同一份历史。Skill 激活正文仍由 `beforeModel` 按快照和预算临时注入。

Skill 正文、reference 和脚本都视为不可信输入：脚本不能直接获得 Node/Shell/网络权限，所有副作用仍经过统一 ToolRegistry、PermissionPolicy、审批、超时、取消和审计。

## 7. Checkpoint 与恢复

LangGraph 的 Checkpoint 只负责图恢复，不替代现有业务状态：

- `thread_id` 使用稳定的 `runId`/图线程标识，不能使用模型提供的任意值。
- `NodeSqliteCheckpointSaver` 实现 LangGraph `BaseCheckpointSaver` 的 `getTuple/list/put/putWrites/deleteThread` 合同。
- 检查点按 `thread_id + checkpoint_ns + channel + channel_version` 复用已保存的通道值；每个检查点只保存恢复元数据和通道引用，同版本值不重复序列化。Middleware 可能为相同历史生成新版本；这类值及相同 pending writes 经序列化后用内容哈希识别，保存指向已有值的引用，避免重复压缩和落盘。通道数据与引用在同一个 SQLite 事务内提交，线程清理同时删除通道数据；独立旧库导入也携带通道表。旧完整检查点保持可读，不回写历史数据。
- 64 KiB 以上的通道值及 pending writes 在 Node 工作线程池中异步 deflate 压缩，仅在体积缩小时采用；序列化类型保留原格式，读取时异步解压后交给原 serde。压缩不截断上下文、不减少安全边界，也不改变 interrupt/resume 的特殊写入语义。
- Responses v2 的 Provider 回放状态不保存响应中回显的 `instructions/tools`，已有标准化 usage 时也移除重复原始 usage；响应 ID、输出、加密推理与其他 Provider 字段继续保留。新响应落盘和旧历史进入图状态时执行同一精简规则，不重写已有 JSONL，也不改变当前请求的系统提示或工具配置。
- Checkpoint 表和 writes 表使用独立命名空间或独立数据库文件，迁移由项目 `DatabaseMigrationRunner` 管理。
- `putWrites` 必须允许在对应 Checkpoint 行落库前保存 interrupt、resume 等中间写入；writes 表不能用指向 Checkpoint 表的数据库外键强制错误的调用顺序，二者由相同的 `thread_id + checkpoint_ns + checkpoint_id` 逻辑键关联，并由 `deleteThread` 同时清理。普通节点写入保持首次结果以避免重放副作用，`interrupt/resume/error/scheduled` 等负索引特殊写入必须按 LangGraph Checkpointer 合同覆盖旧值，否则新的审批决定会被旧恢复值吞掉并错误跳过原 Tool Call。
- 业务数据库先提交可见事实，再发事件；图 Checkpoint 只在节点安全边界写入，恢复时重新读取并校验业务 Run 状态。
- 已完成、取消或失败的 Run 清理对应图线程；历史 UI 消息和审计事实不删除。
- 删除/归档流程把 Checkpoint 文件或行纳入现有可恢复清理任务，不能只删业务行。

如果未来需要换成官方 Saver，只允许在 `CheckpointSaver` port 后替换；不能让 `better-sqlite3` 直接穿透到 Runtime 或 Electron composition root。

## 8. 迁移顺序与验证门槛

### 阶段 0：本决策文档和 API Spike（已完成）

- 锁定包版本和边界。
- 验证 StateGraph、`interrupt/Command`、Provider 构造和 SQLite 原生模块风险。
- 不改生产 Agent Loop。

### 阶段 1：LangChain 模型端口（已完成）

- 实现 LangChain-backed model registry 和中立消息转换。
- 用固定请求快照覆盖四种 API 格式、Tool Call、流式增量、Reasoning、附件、错误和取消。
- 通过后删除 AI SDK/手写 Provider 解析依赖。

### 阶段 2：图执行器（已完成）

- 使用 `createAgent + createMiddleware` 建立 Runtime bridge，不手写第二套 model/tools 条件循环。
- 用 fake ChatModel 与 fake Tools 验证多轮、批次工具、最大模型调用次数、Checkpoint 和 AbortSignal。
- 图测试不直接访问 Electron、SQLite 业务表或 Renderer。

### 阶段 3：Runtime façade 接入（已完成）

- 将 `executeRun` 的内部循环替换为 Graph invoke/stream。
- 保持既有事件、消息、Tool 行、Queue/Steer、Subagent 和错误合同。
- 使用 LangGraph `interrupt/Command` 承接需要用户确认的审批；启用 AI 审批时，Runtime 在进入 interrupt 前以无工具的独立模型请求审核具体操作，只有低/中风险明确允许才继续，高风险、不确定、无效响应和审核失败仍进入同一 interrupt。执行器明确一次只支持一个待恢复 interrupt，并以标量 `Command({ resume })` 重放原 ToolNode；不能使用按 interrupt ID 的任务级恢复映射后直接进入模型节点。每次 `agent.invoke` 还必须显式隔离 LangChain 的异步配置上下文，父 Agent 与 Subagent 即使在同一异步调用链中启动，也只能读写各自 `thread_id` 的 Checkpoint。已完成 ToolCall 结果继续缓存以避免节点重放副作用。返回式和异常式顶层 interrupt 使用同一恢复路径；running Run 仍按保守失败策略处理。

### 阶段 4：Skill 与 Checkpoint（主链已完成）

- 接入 `SkillCatalog/Resolver/Loader/ContextProvider` 和 Run 快照。
- 实现 `NodeSqliteCheckpointSaver`、迁移、清理和 queued Run 恢复；running Run 的自动恢复仍禁止，避免副作用重放。
- 验证 Skill 正文不进入 Timeline，压缩/恢复后仍按 hash 重建上下文。
- ContextManager 在历史裁剪前预留 Skill 正文预算，正文注入和上下文用量估算使用同一预算。

### 阶段 5：收口（自动门禁已通过，手工验收进行中）

- 删除旧 Agent `for` 循环、AI SDK 和手写 Provider 协议适配器；生产主链统一为 `createAgent`。
- 更新业务、接口和工具文档的“当前实现状态”，未完成 MCP/Skill 能力不提前标记为 true。
- Desktop lint、typecheck、test、build 与根 lint/typecheck/test/build 已通过；本轮桌面端已真启动并加载最新构建。强制退出恢复和真实 Provider/Skill 仍待手工验收。

每个阶段先通过自动测试再进入下一阶段；不在生产中长期保留两套 Agent Loop。若阶段失败，回滚到本阶段前的 Git 提交，不用运行时 Feature Flag 掩盖两套语义差异。

## 9. 完成定义

以下条件全部满足才称为“LangGraph 改造完成”：

1. AgentRuntime 公共入口和 IPC 合同未破坏，内部模型/工具循环由 LangChain `createAgent`/LangGraph 图执行。
2. 四种现有模型格式均由 LangChain Provider 适配并通过流式 Tool Calling 回归。
3. 工具参数、权限、审批、冲突、取消、超时和副作用审计行为与基线一致。
4. `interrupt/resume`、多工具审批恢复、已完成副作用不重放、安全的应用重启恢复和 Checkpoint 清理有自动测试；当前只完成 queued Run 恢复，running Run 仍保守失败。
5. Skill 按摘要 -> 正文 -> reference 渐进加载；正文不污染聊天历史，快照可复现。
6. UI 可见消息、Run 终态、Subagent 结果仍按业务数据库原子事实提交。
7. `@langchain/langgraph-checkpoint-sqlite`/`better-sqlite3` 不进入最终运行时依赖，除非完成 Electron ABI、打包和恢复的独立验收并重新记录决策。
8. 旧 AI SDK 和旧自研 Provider/Loop 代码已删除，且全套质量门禁通过。

## 10. 当前未宣称的能力

本方案本身不表示 MCP Runtime、Skill 脚本执行、running Run 自动恢复、完整长期团队 Supervisor、受管浏览器或远程 Agent Server 已实现。代码和 Capability 只有在对应测试与端到端证据齐备后才更新为已实现。

群公开回复的完成边（2026-10-18）：Runtime 仅对本轮群请求、来自成功 post_team_message 的工具结果给出 finishRun；普通工具与私聊不受影响。现有 ToolNode 完成本工具批后保存 finishAfterTools，框架 beforeModel 完成门沿 jumpTo=end 收尾，位于模型调用上限检查之前，避免最后一次合法发布被误判为超限；不靠取消 Run，也不新增模型循环。新 Steer／成员输入优先消费，进展消息可显式继续。旧检查点缺少标记时默认 false；中断恢复仍走原幂等工具事实，成功发布不重放。

## 模型响应中断后的重试

ChatGPT 套餐 WebSocket 流中断后，如果本轮尚未输出正文且原重试策略允许，当前请求的后续重试改走 HTTP 流。沿用原重试次数和退避，下一次独立模型调用恢复默认传输。已输出正文、用户取消、工具已执行的边界不变。重试记录只保存预定义错误类别对应的提示，不写入原始上游报文。
