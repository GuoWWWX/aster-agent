import type { ConversationContextUsage } from "@agent/protocol";

export type ContextPressure = "normal" | "warning" | "critical" | "unknown";

export type ContextUsageRow = {
  level: 0 | 1;
  label: string;
  tokens: number;
};

export type ContextSegmentSummary = {
  id: "system" | "conversation" | "reserve";
  label: string;
  percent: number;
  tokens: number;
};

export type CacheBreakdownSummary = {
  cachedPercent: number;
  cachedTokens: number | null;
  cumulativeCachedTokens: number;
  cumulativeInputTokens: number;
  cumulativeReportedCount: number;
  cumulativeRequestCount: number;
  cumulativeWriteTokens: number;
  hasCacheDetails: boolean;
  inputTokens: number;
  outputTokens: number;
  uncachedPercent: number;
  uncachedTokens: number | null;
  writePercent: number;
  writeTokens: number;
};

export type ProviderCacheInlineMetric = {
  kind: "cache" | "input" | "output" | "latency" | "throughput";
  label: string;
  shortLabel: string;
  tone: "caution" | "danger" | "good" | "neutral" | "success" | "warning";
  value: string;
};

export function getContextUsageRows(
  usage: ConversationContextUsage,
): ContextUsageRow[] {
  const systemMessageTokens = Math.max(
    usage.estimatedSystemTokens - usage.skillReserveTokens - usage.estimatedTaskListTokens,
    0,
  );
  const baseSystemTokens = Math.max(
    systemMessageTokens - usage.estimatedSkillCatalogTokens,
    0,
  );
  const systemContextTokens = systemMessageTokens
    + usage.estimatedTaskListTokens
    + usage.estimatedToolDefinitionTokens;
  const currentConversationTokens = usage.estimatedConversationTokens
    + usage.estimatedToolTokens
    + usage.estimatedAttachmentTokens
    + usage.estimatedReferenceTokens;
  const reserveTokens = usage.outputReserveTokens + usage.skillReserveTokens;

  return [
    { label: "系统上下文", level: 0, tokens: systemContextTokens },
    { label: "基础系统提示词", level: 1, tokens: baseSystemTokens },
    { label: "内置工具", level: 1, tokens: usage.estimatedToolDefinitionTokens },
    { label: "MCP 工具", level: 1, tokens: 0 },
    { label: "Skill 目录", level: 1, tokens: usage.estimatedSkillCatalogTokens },
    { label: "当前待办清单", level: 1, tokens: usage.estimatedTaskListTokens },
    { label: "当前有效会话", level: 0, tokens: currentConversationTokens },
    { label: "对话文本与压缩摘要", level: 1, tokens: usage.estimatedConversationTokens },
    { label: "工具调用与结果", level: 1, tokens: usage.estimatedToolTokens },
    { label: "文件、图片与引用", level: 1, tokens: usage.estimatedAttachmentTokens + usage.estimatedReferenceTokens },
    { label: "预留容量", level: 0, tokens: reserveTokens },
    { label: "模型回复", level: 1, tokens: usage.outputReserveTokens },
    { label: "Skill 加载", level: 1, tokens: usage.skillReserveTokens },
  ];
}

export function filterContextUsageRows(
  rows: readonly ContextUsageRow[],
  hideZero: boolean,
): {
  hiddenZeroCount: number;
  rows: readonly ContextUsageRow[];
} {
  if (!hideZero) {
    return { hiddenZeroCount: 0, rows };
  }
  let hiddenZeroCount = 0;
  const filtered: ContextUsageRow[] = [];
  for (const row of rows) {
    if (row.level === 1 && row.tokens <= 0) {
      hiddenZeroCount += 1;
      continue;
    }
    filtered.push(row);
  }
  return { hiddenZeroCount, rows: filtered };
}

export function buildContextSegments(
  usage: ConversationContextUsage,
  capacityTokens: number,
): {
  segments: readonly ContextSegmentSummary[];
  thresholdPercent: number | null;
} {
  const systemMessageTokens = Math.max(
    usage.estimatedSystemTokens - usage.skillReserveTokens - usage.estimatedTaskListTokens,
    0,
  );
  const systemTokens = systemMessageTokens
    + usage.estimatedTaskListTokens
    + usage.estimatedToolDefinitionTokens;
  const conversationTokens = usage.estimatedConversationTokens
    + usage.estimatedToolTokens
    + usage.estimatedAttachmentTokens
    + usage.estimatedReferenceTokens;
  const reserveTokens = usage.outputReserveTokens + usage.skillReserveTokens;

  const totalDenominator = capacityTokens > 0
    ? capacityTokens
    : Math.max(systemTokens + conversationTokens + reserveTokens, 1);

  const toPercent = (tokens: number): number =>
    Math.min(100, Math.max(0, (tokens / totalDenominator) * 100));

  const thresholdPercent =
    capacityTokens > 0 && usage.compressionThresholdTokens > 0
      ? Math.min(99, Math.max(1, (usage.compressionThresholdTokens / capacityTokens) * 100))
      : null;

  return {
    segments: [
      { id: "system", label: "系统与工具", percent: toPercent(systemTokens), tokens: systemTokens },
      { id: "conversation", label: "有效会话", percent: toPercent(conversationTokens), tokens: conversationTokens },
      { id: "reserve", label: "预留容量", percent: toPercent(reserveTokens), tokens: reserveTokens },
    ],
    thresholdPercent,
  };
}

export function getContextPressure(
  compressionThresholdTokens: number,
  occupiedTokens: number,
): ContextPressure {
  if (compressionThresholdTokens <= 0) return "unknown";
  if (occupiedTokens >= compressionThresholdTokens) return "critical";
  if (occupiedTokens >= compressionThresholdTokens * 0.75) return "warning";
  return "normal";
}

export function contextButtonLabel({
  contextWindowTokens,
  compressionThresholdTokens,
  usedInputTokens,
  percentage,
  pressure,
  usage,
}: {
  contextWindowTokens: number;
  compressionThresholdTokens: number;
  usedInputTokens: number;
  percentage: number;
  pressure: ContextPressure;
  usage: ConversationContextUsage | null;
}): string {
  if (usage === null) return "正在统计上下文使用情况";
  const status = pressure === "critical"
    ? "即将自动压缩"
    : pressure === "warning"
      ? "接近压缩阈值"
      : "上下文充足";
  const capacityTokens = contextWindowTokens > 0 ? contextWindowTokens : compressionThresholdTokens;
  const windowLabel = capacityTokens > 0
    ? `${formatTokenCount(usedInputTokens)} / ${formatTokenCount(capacityTokens)}（${percentage}%）`
    : formatTokenCount(usedInputTokens);
  return `${status}：已使用 ${windowLabel}，点击查看明细`;
}

export function contextStatusMessage(
  pressure: ContextPressure,
  contextWindowTokens: number,
  omittedMessageCount: number,
): string {
  if (pressure === "unknown") return "正在统计上下文使用情况。";
  if (contextWindowTokens <= 0) return "当前模型未配置上下文窗口，自动压缩按 Token 阈值计算。";
  if (pressure === "critical") return "已达到自动压缩阈值，发送下一条消息时会裁剪最早的历史。";
  if (pressure === "warning") return "上下文接近压缩阈值。";
  if (omittedMessageCount > 0) return "上下文充足；较早历史已不再纳入本轮请求。";
  return "上下文充足。";
}

export function providerCacheLabel(
  usage: ConversationContextUsage | null,
): string {
  if (usage === null || usage.providerCache?.latest === null || usage.providerCache === undefined) {
    return "缓存 --";
  }
  const hitRate = usage.providerCache.latest.hitRate ?? usage.providerCache.lastReportedHitRate ?? null;
  if (usage.providerCache.latest.hitRate === null && hitRate !== null) {
    return `上次缓存 ${formatCachePercentage(hitRate)}`;
  }
  return hitRate === null ? "缓存未上报" : `缓存 ${formatCachePercentage(hitRate)}`;
}

export function providerCacheInlineMetrics(
  usage: ConversationContextUsage | null,
): ProviderCacheInlineMetric[] {
  const latest = usage?.providerCache?.latest ?? null;
  const cumulative = usage?.providerCache?.cumulative;
  const hitRate = latest?.hitRate ?? null;
  const latency = usage?.providerCache?.firstTokenLatencyMs;
  const speed = usage?.providerCache?.outputTokensPerSecond;
  const inputTokens = latest?.inputTokens;
  const outputTokens = latest?.outputTokens;
  return [
    {
      kind: "latency",
      label: "首字",
      shortLabel: "首字",
      tone: "neutral",
      value: latency == null ? "--" : latency < 1_000 ? `${latency}ms` : `${(latency / 1_000).toFixed(2)}s`,
    },
    {
      kind: "input",
      label: "发送",
      shortLabel: "发送",
      tone: "success",
      value: inputTokens == null ? "--" : formatReportedTokenCount(inputTokens),
    },
    {
      kind: "output",
      label: "返回",
      shortLabel: "返回",
      tone: "danger",
      value: outputTokens == null ? "--" : formatReportedTokenCount(outputTokens),
    },
    {
      kind: "throughput",
      label: "速度",
      shortLabel: "速度",
      tone: "neutral",
      value: `${speed == null ? "--" : speed.toFixed(1)} tok/s`,
    },
    {
      kind: "cache",
      label: "本次命中率",
      shortLabel: "本次",
      tone: providerCacheTone(hitRate),
      value: hitRate === null
        ? latest === null ? "--" : "未上报"
        : formatCachePercentage(hitRate),
    },
    {
      kind: "cache",
      label: "平均命中率",
      shortLabel: "平均",
      tone: providerCacheTone(cumulative?.hitRate),
      value: cumulative?.hitRate === null || cumulative === undefined
        ? (cumulative?.requestCount ?? 0) > 0 ? "未上报" : "--"
        : formatCachePercentage(cumulative.hitRate),
    },
  ];
}

export function buildCacheBreakdown(
  usage: ConversationContextUsage | null,
): CacheBreakdownSummary | null {
  const latest = usage?.providerCache?.latest ?? null;
  const cumulative = usage?.providerCache?.cumulative;
  if (latest === null) return null;

  const inputTokens = Math.max(0, latest.inputTokens);
  const outputTokens = Math.max(0, latest.outputTokens);
  const writeTokens = Math.max(0, latest.cacheCreationInputTokens ?? 0);
  const hasCacheDetails = latest.cachedInputTokens !== null;
  const cachedTokens = hasCacheDetails ? Math.max(0, latest.cachedInputTokens ?? 0) : null;
  const totalBase = Math.max(inputTokens, (cachedTokens ?? 0) + writeTokens, 1);
  const uncachedTokens = hasCacheDetails
    ? Math.max(0, inputTokens - (cachedTokens ?? 0) - writeTokens)
    : null;

  const toPercent = (tokens: number): number =>
    Math.min(100, Math.max(0, (tokens / totalBase) * 100));

  return {
    cachedPercent: cachedTokens === null ? 0 : toPercent(cachedTokens),
    cachedTokens,
    cumulativeCachedTokens: cumulative?.cachedInputTokens ?? 0,
    cumulativeInputTokens: cumulative?.inputTokens ?? 0,
    cumulativeReportedCount: cumulative?.reportedRequestCount ?? 0,
    cumulativeRequestCount: cumulative?.requestCount ?? 0,
    cumulativeWriteTokens: cumulative?.cacheCreationInputTokens ?? 0,
    hasCacheDetails,
    inputTokens,
    outputTokens,
    uncachedPercent: uncachedTokens === null ? 0 : toPercent(uncachedTokens),
    uncachedTokens,
    writePercent: hasCacheDetails ? toPercent(writeTokens) : 0,
    writeTokens,
  };
}

export function formatTrendDelta(
  delta: number | null | undefined,
): { label: string; tone: "positive" | "negative" } | null {
  if (delta === null || delta === undefined || !Number.isFinite(delta)) return null;
  const percentage = delta * 100;
  if (Math.abs(percentage) < 0.1) return null;
  const sign = percentage > 0 ? "+" : "";
  return {
    label: `${sign}${percentage.toLocaleString("en-US", { maximumFractionDigits: 1 })}%`,
    tone: percentage > 0 ? "positive" : "negative",
  };
}

function providerCacheTone(
  hitRate: number | null | undefined,
): ProviderCacheInlineMetric["tone"] {
  if (hitRate === null || hitRate === undefined) return "neutral";
  if (hitRate >= 0.9) return "success";
  if (hitRate >= 0.8) return "good";
  if (hitRate >= 0.7) return "caution";
  if (hitRate >= 0.6) return "warning";
  return "danger";
}

export function formatTokenCount(value: number): string {
  if (value < 1_000) return `${value} tokens`;
  if (value < 10_000) return `${(value / 1_000).toFixed(1)}K tokens`;
  return `${Math.round(value / 1_000)}K tokens`;
}

export function formatCompactTokenCount(value: number): string {
  if (value < 1_000) return `${value}`;
  if (value < 10_000) return `${(value / 1_000).toFixed(1)}K`;
  if (value < 1_000_000) return `${Math.round(value / 1_000)}K`;
  return `${(value / 1_000_000).toFixed(1)}M`;
}

export function formatCachePercentage(value: number): string {
  const percentage = Math.min(Math.max(value, 0), 1) * 100;
  if (percentage > 0 && percentage < 0.1) return "<0.1%";
  return `${percentage.toLocaleString("en-US", { maximumFractionDigits: 1 })}%`;
}

export function formatReportedTokenCount(value: number): string {
  return value.toLocaleString("en-US");
}
