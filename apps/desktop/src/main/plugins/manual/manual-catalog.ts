import automationAndControlDoc from "./docs/automation-and-control.md";
import mcpAndSkillsDoc from "./docs/mcp-and-skills.md";
import officeDocumentsDoc from "./docs/office-documents.md";
import overviewDoc from "./docs/overview.md";
import pluginsAndExtensionsDoc from "./docs/plugins-and-extensions.md";
import themesDoc from "./docs/themes.md";

const MAX_EXCERPT_CHARS = 220;
const MAX_SEARCH_HITS = 10;

export type AppManualTopic = {
  readonly content: string;
  readonly id: string;
  readonly keywords: readonly string[];
  readonly summary: string;
  readonly title: string;
};

export type AppManualTopicSummary = Pick<AppManualTopic, "id" | "keywords" | "summary" | "title">;

export type AppManualSearchEntry = {
  readonly content: string;
  readonly id: string;
  readonly keywords?: readonly string[];
  readonly source: "installed-plugin" | "manual";
  readonly summary: string;
  readonly title: string;
};

export type AppManualSearchHit = {
  readonly excerpt: string;
  readonly id: string;
  readonly score: number;
  readonly source: "installed-plugin" | "manual";
  readonly summary: string;
  readonly title: string;
};

export const APP_MANUAL_TOPICS: readonly AppManualTopic[] = [
  {
    content: overviewDoc.trim(),
    id: "overview",
    keywords: ["workbench", "layout", "permissions", "read_only", "full_access", "tools", "工作区", "权限"],
    summary: "Aster 三栏工作区布局、权限模式、POSIX 路径边界与基础读写/命令工具速查。",
    title: "软件总览与工作区规范",
  },
  {
    content: pluginsAndExtensionsDoc.trim(),
    id: "plugins-and-extensions",
    keywords: ["plugin", "github", "template", "manifest", "plugin.json", "community", "local", "插件", "脚手架"],
    summary: "Skill/MCP/Plugin 分层边界、内置插件清单、plugin.json v2 规范、模板脚手架与 GitHub 安装卸载。",
    title: "插件体系、开发规范与 GitHub 安装",
  },
  {
    content: themesDoc.trim(),
    id: "themes",
    keywords: ["theme", "css", "--app-", "contributions.themes", "light", "dark", "主题", "外观"],
    summary: "主题插件开发指南（contributions.themes）、--app-* CSS Token 安全白名单与实时切换机制。",
    title: "主题插件开发与样式规范",
  },
  {
    content: officeDocumentsDoc.trim(),
    id: "office-documents",
    keywords: ["office", "docx", "xlsx", "pptx", "word", "excel", "ppt", "pdf", "csv", "formula", "merge", "edit", "样式", "预览"],
    summary: "office_read_document / office_write_document / office_edit_document 参数规范（样式/合并单元格/公式/主题版式/局部编辑）与高保真预览。",
    title: "Office 文档读写、排版与 PDF 文字提取",
  },
  {
    content: mcpAndSkillsDoc.trim(),
    id: "mcp-and-skills",
    keywords: ["mcp", "skill", "mcp_list_tools", "mcp_call_tool", "load_skill", "read_skill_reference", "stdio", "http"],
    summary: "MCP 工具按需发现调用流程与 Skill（SKILL.md / reference）渐进式加载规范。",
    title: "MCP 服务与 Skill 渐进式使用规范",
  },
  {
    content: automationAndControlDoc.trim(),
    id: "automation-and-control",
    keywords: ["browser", "computer_use", "subagent", "team", "cron", "acp", "cli", "local-control", "外部控制"],
    summary: "托管浏览器、桌面控制（安全/Run 结束释放）、子代理与团队协作、定时任务及 MCP/ACP/CLI 外部控制接口。",
    title: "自动化能力、多智能体与外部控制接口",
  },
];

/** Lists compact metadata for all built-in Aster manual chapters. */
export function listManualTopics(): AppManualTopicSummary[] {
  return APP_MANUAL_TOPICS.map(({ id, keywords, summary, title }) => ({
    id,
    keywords,
    summary,
    title,
  }));
}

/** Finds a manual chapter by case-insensitive topic ID, returning null if unknown. */
export function readManualTopic(topicId: string): AppManualTopic | null {
  const normalized = topicId.trim().toLowerCase();
  if (normalized.length === 0) return null;
  return APP_MANUAL_TOPICS.find((topic) => topic.id === normalized) ?? null;
}

function buildExcerpt(entry: AppManualSearchEntry, tokens: readonly string[]): string {
  const body = entry.content.replace(/\s+/gu, " ").trim();
  if (body.length === 0) return entry.summary;
  const lowerBody = body.toLowerCase();
  let matchIndex = -1;
  for (const token of tokens) {
    const idx = lowerBody.indexOf(token);
    if (idx !== -1 && (matchIndex === -1 || idx < matchIndex)) {
      matchIndex = idx;
    }
  }
  if (matchIndex === -1) {
    return body.length > MAX_EXCERPT_CHARS ? `${body.slice(0, MAX_EXCERPT_CHARS)}...` : body;
  }
  const halfWindow = Math.floor(MAX_EXCERPT_CHARS / 2);
  const start = Math.max(0, matchIndex - halfWindow);
  const end = Math.min(body.length, start + MAX_EXCERPT_CHARS);
  const prefix = start > 0 ? "..." : "";
  const suffix = end < body.length ? "..." : "";
  return `${prefix}${body.slice(start, end)}${suffix}`;
}

function scoreEntry(entry: AppManualSearchEntry, fullQuery: string, tokens: readonly string[]): number {
  const idLower = entry.id.toLowerCase();
  const titleLower = entry.title.toLowerCase();
  const summaryLower = entry.summary.toLowerCase();
  const keywordsLower = (entry.keywords ?? []).join(" ").toLowerCase();
  const bodyLower = entry.content.toLowerCase();

  let score = 0;
  for (const token of tokens) {
    let tokenScore = 0;
    if (idLower.includes(token)) tokenScore += 10;
    if (titleLower.includes(token)) tokenScore += 8;
    if (keywordsLower.includes(token)) tokenScore += 6;
    if (summaryLower.includes(token)) tokenScore += 4;
    if (bodyLower.includes(token)) tokenScore += 2;
    if (tokenScore === 0) return 0;
    score += tokenScore;
  }
  if (tokens.length > 1 && `${titleLower}\n${summaryLower}\n${bodyLower}`.includes(fullQuery)) {
    score += 5;
  }
  return score;
}

/** Searches built-in manual chapters (and optional extra catalog entries) by multi-term query. */
export function searchManual(
  query: string,
  extraEntries: readonly AppManualSearchEntry[] = [],
): AppManualSearchHit[] {
  const normalized = query.trim().toLowerCase();
  const tokens = normalized.split(/\s+/u).filter((token) => token.length > 0);
  if (tokens.length === 0) return [];

  const entries: AppManualSearchEntry[] = [
    ...APP_MANUAL_TOPICS.map((topic) => ({
      content: topic.content,
      id: topic.id,
      keywords: topic.keywords,
      source: "manual" as const,
      summary: topic.summary,
      title: topic.title,
    })),
    ...extraEntries,
  ];

  const hits: AppManualSearchHit[] = [];
  for (const entry of entries) {
    const score = scoreEntry(entry, normalized, tokens);
    if (score === 0) continue;
    hits.push({
      excerpt: buildExcerpt(entry, tokens),
      id: entry.id,
      score,
      source: entry.source,
      summary: entry.summary,
      title: entry.title,
    });
  }
  hits.sort((left, right) => right.score - left.score || left.id.localeCompare(right.id));
  return hits.slice(0, MAX_SEARCH_HITS);
}
