# 主题插件开发与样式规范

Aster 支持通过主题插件自定义整个工作台的配色与视觉风格，支持官方内置主题与本地/GitHub 外部插件贡献的主题。

## 1. 在插件中声明主题（`contributions.themes`）

在 `plugins/<plugin-id>/plugin.json`（v2）中，可以通过两种方式贡献主题：
1. **引用独立 JSON 文件**（推荐，便于维护多套主题）：
   `"themes": ["themes/my-theme.json"]`
2. **内联主题对象数组**（最多 32 个）：直接在 `contributions.themes` 内写主题对象。

单个主题对象（`PluginThemeContribution`）必填与常用字段：

- `id`：全局唯一主题 ID（建议带插件前缀，如 `"my-pack.nord-dark"`，正则 `^[a-z0-9][a-z0-9._-]{0,127}$`）
- `name`：显示名称（如 `"北欧深夜"`）
- `baseAppearance`：`"light"` | `"dark"`（决定基础浅色/深色系统语义及 Electron 原生窗体外观）
- `description`：简短描述（可选）
- `preview`：`{ accent, canvas, foreground, panel }` 四色预览对象（可选，用于在外观页卡片渲染色块预览）
- `tokens`：键值对对象（1..64 个），键名**必须**以 `--app-` 开头（匹配 `^--app-[a-z0-9-]+$`），作为 CSS 变量覆写。

## 2. 安全 Token 白名单与常见变量

为防止 CSS 注入，主题加载器会过滤所有非法变量名及包含 `url(`、`@import`、`expression(`、`{`、`}`、`;` 或 HTML 标签的 Token 值。常见可定制核心变量包括：

- **画布与面板表面**：`--app-background`、`--app-surface`、`--app-surface-elevated`、`--app-sidebar`、`--app-card`
- **文字层级**：`--app-foreground`、`--app-muted-foreground`、`--app-subtle-foreground`
- **边框与分割线**：`--app-border`、`--app-border-strong`
- **品牌强调与交互态**：`--app-accent`、`--app-accent-foreground`、`--app-accent-soft`、`--app-hover`
- **语义状态色**：`--app-success`、`--app-warning`、`--app-danger`、`--app-info`

## 3. 应用与实时生效机制

- 用户可在 **「设置 → 外观与主题」** 选择已启用的主题插件，或在浅色 / 深色 / 跟随系统模式之间切换。
- 前端 `AppShell` 会将激活主题插件的 `tokens` 实时写入根节点 CSS 变量，并通过 `syncNativeTheme` 同步原生弹窗与窗体明暗基调，无需重启软件即可即时预览全部效果。
- 如想查询用户当前已安装了哪些自定义主题插件，可调用 `read_app_manual({ topic: "installed-plugins" })`。
