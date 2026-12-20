# 贡献指南

感谢你参与 Aster。此项目是包含 Electron、本地文件与命令能力的桌面应用；所有贡献都必须同时考虑正确性、权限边界、数据持久化和用户可见行为。

## 开始前

1. 阅读 [README](./README.md) 并准备 Node.js 24 与 pnpm 10。
2. 阅读 [Git 与 GitHub 协作规范](./doc/18-Git与GitHub协作规范.md)。
   实现前阅读[前后端模块与编码规范](./doc/06-前后端模块与编码规范.md)，UI 改动再读[界面规范](./doc/07-界面迁移与设计系统规范.md)，Main／Preload／存储／工具改动再读[后端规范](./doc/13-后端编码规范.md)。
3. 先检查已有 Issue 与 PR；重大功能先在 Issue 或 Discussion 对齐目标、范围和验收方式。
4. 不在公开内容中提交密钥、令牌、真实用户数据或本机绝对路径。

## 开发流程

```powershell
git fetch --prune origin
git worktree add ..\Aster-feature-short-description -b feature/short-description origin/develop
Set-Location ..\Aster-feature-short-description

pnpm install
# 修改、测试
pnpm lint
pnpm typecheck
pnpm test
pnpm build

git diff --check
git add <exact-files>
git diff --cached
git commit -m "feat: describe the change"
git push -u origin feature/short-description
```

然后创建指向 `develop` 的 Pull Request。一个 PR 应解决一个可验证的目标；不要把无关重构、格式化或生成文件混入。

每个需要修改仓库的新目标都必须在独立 Git worktree 中完成，并从最新 `develop` 创建新的功能、修复或文档分支。worktree 内可以直接提交、推送和创建 PR/MR；已合并或已关闭 PR/MR 的分支不再继续提交或修改，也不得作为下一项工作的基线，即使该分支尚未删除。

## 修改要求

日常启动统一使用根目录 `pnpm dev` 或 `pnpm start`，包括 Codex 修改后的 UI 验收；不要直接运行 Electron 或默认启动静态产物。继续功能验收时复用活跃 worktree 的既有窗口和既有数据目录；未经用户明确要求，不另设 ASTER_HOME／AGENT_HOME、不复制配置或数据库、不另开隔离桌面窗口。对话测试在既有应用内新建验收对话，避免临时数据目录迁入旧会话和模型配置。只修改 React/CSS 时保留当前开发窗口，通过 HMR 验证；Main/Preload 才需要自动重启。`pnpm build` 仅编译，`pnpm preview` 显式验证生产产物，`pnpm package:win` 显式生成安装包。开发启动不得在 Vite 不可用时静默回退到 dist，也不得复用其他 worktree 的开发页面。

- 变更 Protocol、IPC、持久化数据、工具权限或设置语义时，同步更新对应 `doc/` 文档和测试。
- Bug 修复优先加入失败复现；新增行为必须有自动化或可重复的手工验证步骤。
- Renderer 不能绕过 Preload/IPC 访问 Node、本地文件或数据库。
- 不接受降低 Schema 校验、使用 `any`、跳过测试或吞掉异常来换取 CI 通过。
- 只在自己独占的功能分支上使用 rebase 和 `git push --force-with-lease`；不得对公共分支强推。
- 页面私有组件、hook 和函数留在页面／Feature 内，真正跨 Feature 复用的组件放到对应共享能力目录；新增文件遵循总规范的命名、依赖方向和规模要求，不继续堆积千行、万行业务文件。
- 性能修改须保留同规模场景的测量与回归证据，覆盖取消、资源释放及长内容；不得仅凭增加缓存、memo 或并发宣称优化完成。
- 仅修改 Markdown 时，检查本地链接／锚点、源码事实与目录一致性，并执行 `git diff --check`，不要求为纯文字变更重跑应用测试或重启桌面窗口。涉及代码／配置／协议时继续执行对应门禁。

## 提交信息

使用 Conventional Commits 的简短格式：

```text
<type>(optional scope): imperative summary
```

常用 `type`：`feat`、`fix`、`docs`、`test`、`refactor`、`build`、`ci`、`chore`、`revert`。

示例：

```text
feat(tasks): add task list completion action
fix(storage): keep deletion retry idempotent
docs: describe GitHub release process
```

## Pull Request 要求

- 标题使用同一提交格式，正文说明目标、范围、验证结果和风险。
- 当前不设置 PR 自动 CI 或远端必需检查；合并前由作者按改动范围完成本地验证。需要时维护者可在 Actions 页手动运行完整 CI。恢复自动 CI 后，所有必需检查必须通过。
- 至少一位维护者审批后才能合并；涉及安全、SQLite Migration、Protocol、工具权限或发布时应由对应模块负责人复核。
- 合并方式以仓库设置为准；默认使用 squash merge，让 `develop` 保持一项工作一个可读提交。

## 许可证

项目代码按 [MIT License](./LICENSE) 发布。请只提交你有权按该许可证提供的内容；引入第三方代码或素材时，保留适用的版权及许可声明，并说明来源。已有迁入代码和品牌标识的情况见[第三方声明](./THIRD_PARTY_NOTICES.md)。

## 缺陷排查和验收

- 每次修复 Bug 前先检索 [问题处理记录](./doc/34-问题处理记录.md)，按现象、模块、错误码和工具名核对已有尝试。查看原始证据和当前版本，避免重复无效操作。
- 新问题先建编号。已有问题在原条目末尾追加本次处理方法，保留旧方法、验证结果和用户反馈。代码、测试和记录在同一轮更新。
- 问题标题和每个方法标题都写状态。自测、构建、合并和发布均不能代替用户验收。仅用户明确确认该方法解决了该问题后，才能把对应方法和问题标为「已处理好」，并记下日期和反馈。复发时重开原条目。
