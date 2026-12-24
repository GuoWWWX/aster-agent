import {
  DEFAULT_USAGE_TELEMETRY_CONFIG,
  USAGE_TELEMETRY_PLUGIN_ID,
  type ConversationContextUsage,
  type UsageTelemetryPluginConfig,
} from "@agent/protocol";
import { Popover, PopoverContent, PopoverTrigger, TooltipAnchor } from "@agent/ui";
import { Activity, ArrowDown, ArrowUp, Gauge, Settings2, Target, Timer } from "lucide-react";
import { Fragment, useState, type ReactElement } from "react";
import { useWorkbenchUiStore } from "../../../stores/workbench-ui-store.js";
import {
  buildCacheBreakdown,
  formatCompactTokenCount,
  formatCachePercentage,
  formatReportedTokenCount,
  formatTrendDelta,
  providerCacheInlineMetrics,
  type ProviderCacheInlineMetric,
} from "./usage-telemetry-metrics.js";
import "./usage-telemetry-plugin.css";

type TelemetryCapsuleProps = {
  config?: UsageTelemetryPluginConfig | undefined;
  placement?: "header" | "composer" | undefined;
  usage: ConversationContextUsage | null;
};

type InlineSegment = {
  id: string;
  node: ReactElement;
};

export function ProviderCacheStatus({
  config = DEFAULT_USAGE_TELEMETRY_CONFIG,
  placement = "header",
  usage,
}: TelemetryCapsuleProps): ReactElement | null {
  const [open, setOpen] = useState(false);

  const metrics = providerCacheInlineMetrics(usage);
  const latencyMetric = metrics.find((metric) => metric.kind === "latency")!;
  const inputMetric = metrics.find((metric) => metric.kind === "input")!;
  const outputMetric = metrics.find((metric) => metric.kind === "output")!;
  const speedMetric = metrics.find((metric) => metric.kind === "throughput")!;
  const latestCacheMetric = metrics.find((metric) => metric.label === "本次命中率")!;
  const averageCacheMetric = metrics.find((metric) => metric.label === "平均命中率")!;

  const latest = usage?.providerCache?.latest ?? null;
  const hasSpeedValue = usage?.providerCache?.outputTokensPerSecond != null;
  const hasLatencyValue = usage?.providerCache?.firstTokenLatencyMs != null;

  const segments: InlineSegment[] = [];
  if (config.showSpeed) {
    segments.push({
      id: "speed",
      node: (
        <span
          className="usage-telemetry-capsule__seg"
          data-cache-metric="速度"
          data-open={open}
          data-tone={speedMetric.tone}
        >
          <Gauge aria-hidden="true" className="usage-telemetry-capsule__icon" size={14} />
          <span
            className={
              hasSpeedValue
                ? "usage-telemetry-capsule__value"
                : "usage-telemetry-capsule__value usage-telemetry-capsule__value--muted"
            }
          >
            {speedMetric.value}
          </span>
        </span>
      ),
    });
  }

  if (config.showFirstTokenLatency) {
    segments.push({
      id: "latency",
      node: (
        <span
          className="usage-telemetry-capsule__seg"
          data-cache-metric="首字"
          data-open={open}
        >
          <Timer aria-hidden="true" className="usage-telemetry-capsule__icon" size={14} />
          <span
            className={
              hasLatencyValue
                ? "usage-telemetry-capsule__value"
                : "usage-telemetry-capsule__value usage-telemetry-capsule__value--muted"
            }
          >
            {latencyMetric.value}
          </span>
        </span>
      ),
    });
  }

  if (config.showCacheHitRate) {
    segments.push({
      id: "cache",
      node: (
        <span
          className="usage-telemetry-capsule__seg"
          data-cache-metric="本次命中率"
          data-open={open}
          data-tone={latestCacheMetric.tone}
        >
          <Target aria-hidden="true" className="usage-telemetry-capsule__icon" size={14} />
          <span className={`usage-telemetry-capsule__value usage-telemetry-tone--${latestCacheMetric.tone}`}>
            {latestCacheMetric.value}
          </span>
        </span>
      ),
    });
  }

  if (config.showTokenCount) {
    segments.push({
      id: "tokens",
      node: (
        <span
          className="usage-telemetry-capsule__seg"
          data-cache-metric="Token"
          data-open={open}
        >
          <span className="usage-telemetry-capsule__tokpair">
            <span className="usage-telemetry-capsule__tokitem">
              <ArrowUp aria-hidden="true" className="usage-telemetry-tone--success" size={12} />
              <span className={latest === null ? "usage-telemetry-capsule__value--muted" : undefined}>
                {latest === null ? "--" : formatCompactTokenCount(latest.inputTokens)}
              </span>
            </span>
            <span className="usage-telemetry-capsule__tokitem">
              <ArrowDown aria-hidden="true" className="usage-telemetry-tone--danger" size={12} />
              <span className={latest === null ? "usage-telemetry-capsule__value--muted" : undefined}>
                {latest === null ? "--" : formatCompactTokenCount(latest.outputTokens)}
              </span>
            </span>
          </span>
        </span>
      ),
    });
  }

  if (segments.length === 0) return null;

  const isHeader = placement === "header";
  const popoverSide = isHeader ? "bottom" : "top";
  const popoverAlign = isHeader ? "end" : "center";
  const tooltipText = `本次平均输出（含首字等待） ${speedMetric.value} · 首字 ${latencyMetric.value} · 缓存 ${latestCacheMetric.value}`;
  const ariaLabel = `本次平均输出速度（含首字等待） ${speedMetric.value}，首字 ${latencyMetric.value}，本次命中率 ${latestCacheMetric.value}，平均命中率 ${averageCacheMetric.value}，发送 ${inputMetric.value}，返回 ${outputMetric.value}，点击查看明细`;

  return (
    <div
      className={isHeader ? "provider-telemetry-bar" : "provider-telemetry-bar provider-telemetry-bar--composer"}
      data-provider-telemetry={placement}
    >
      <Popover open={open} onOpenChange={setOpen}>
        <TooltipAnchor
          content={tooltipText}
          delay={260}
          interactive={false}
          open={open ? false : undefined}
          side={popoverSide}
        >
          <PopoverTrigger
            render={
              <button
                aria-label={ariaLabel}
                className="usage-telemetry-capsule"
                data-open={open}
                data-telemetry-trigger="true"
                type="button"
              >
                {segments.map((segment, index) => (
                  <Fragment key={segment.id}>
                    {index > 0 ? <span aria-hidden="true" className="usage-telemetry-capsule__sep" /> : null}
                    {segment.node}
                  </Fragment>
                ))}
              </button>
            }
          />
        </TooltipAnchor>
        <PopoverContent
          align={popoverAlign}
          className="usage-telemetry-popover"
          side={popoverSide}
          sideOffset={6}
        >
          <TelemetryDashboard
            averageCacheMetric={averageCacheMetric}
            latencyMetric={latencyMetric}
            latestCacheMetric={latestCacheMetric}
            speedMetric={speedMetric}
            usage={usage}
            onOpenSettings={() => {
              setOpen(false);
              useWorkbenchUiStore.getState().openPluginDetail({
                pluginId: USAGE_TELEMETRY_PLUGIN_ID,
                section: "config",
              });
            }}
          />
        </PopoverContent>
      </Popover>
    </div>
  );
}

function TelemetryDashboard({
  averageCacheMetric,
  latencyMetric,
  latestCacheMetric,
  onOpenSettings,
  speedMetric,
  usage,
}: {
  averageCacheMetric: ProviderCacheInlineMetric;
  latencyMetric: ProviderCacheInlineMetric;
  latestCacheMetric: ProviderCacheInlineMetric;
  onOpenSettings: () => void;
  speedMetric: ProviderCacheInlineMetric;
  usage: ConversationContextUsage | null;
}): ReactElement {
  const cache = usage?.providerCache;
  const latest = cache?.latest ?? null;
  const hasTelemetry = usage !== null && (
    cache?.firstTokenLatencyMs != null
    || cache?.outputTokensPerSecond != null
    || latest !== null
  );
  const breakdown = buildCacheBreakdown(usage);
  const trend = formatTrendDelta(latest?.trendDelta);

  return (
    <section aria-label="性能与缓存监控">
      <header className="usage-telemetry-popover__head">
        <div className="usage-telemetry-popover__title-group">
          <Activity aria-hidden="true" className="shrink-0 text-[var(--app-muted-foreground)]" size={15} />
          <h3 className="usage-telemetry-popover__title">性能与缓存</h3>
        </div>
        <div className="usage-telemetry-popover__head-actions">
          <span className="usage-telemetry-popover__badge">
            {latest !== null ? "服务端用量" : "等待请求"}
          </span>
          <button
            aria-label="自定义显示项"
            className="usage-telemetry-popover__settings-btn"
            title="在插件中心自定义显示项"
            type="button"
            onClick={onOpenSettings}
          >
            <Settings2 aria-hidden="true" size={14} />
          </button>
        </div>
      </header>

      {hasTelemetry ? (
        <>
          <div className="usage-telemetry-kpi-grid">
            <div className="usage-telemetry-kpi-card">
              <p className="usage-telemetry-kpi-card__label">平均输出速度</p>
              <div className="usage-telemetry-kpi-card__value" data-cache-detail="速度">
                {speedMetric.value}
              </div>
            </div>
            <div className="usage-telemetry-kpi-card">
              <p className="usage-telemetry-kpi-card__label">首字耗时</p>
              <div className="usage-telemetry-kpi-card__value" data-cache-detail="首字">
                <Timer aria-hidden="true" className="shrink-0 text-[var(--app-muted-foreground)]" size={13} />
                <span>{latencyMetric.value}</span>
              </div>
            </div>
            <div className="usage-telemetry-kpi-card">
              <p className="usage-telemetry-kpi-card__label">本次命中率</p>
              <div className="usage-telemetry-kpi-card__value">
                <span
                  className={`usage-telemetry-tone--${latestCacheMetric.tone}`}
                  data-cache-detail="本次命中率"
                >
                  {latestCacheMetric.value}
                </span>
                {trend !== null ? (
                  <span className="usage-telemetry-kpi-card__delta" data-trend={trend.tone}>
                    {trend.label}
                  </span>
                ) : null}
              </div>
            </div>
          </div>

          {breakdown !== null ? (
            <>
              <div className="usage-telemetry-panel">
                <div className="usage-telemetry-panel__head">
                  <span>Prompt 缓存构成</span>
                  <span>
                    平均{" "}
                    <strong
                      className={`usage-telemetry-tone--${averageCacheMetric.tone}`}
                      data-cache-detail="平均命中率"
                    >
                      {averageCacheMetric.value}
                    </strong>
                  </span>
                </div>
                {breakdown.hasCacheDetails ? (
                  <>
                    <div aria-hidden="true" className="usage-telemetry-segbar">
                      {breakdown.cachedPercent > 0 ? (
                        <span
                          className="usage-telemetry-segbar__slice usage-telemetry-segbar__slice--cached"
                          style={{ width: `${breakdown.cachedPercent}%` }}
                        />
                      ) : null}
                      {breakdown.writePercent > 0 ? (
                        <span
                          className="usage-telemetry-segbar__slice usage-telemetry-segbar__slice--write"
                          style={{ width: `${breakdown.writePercent}%` }}
                        />
                      ) : null}
                      {breakdown.uncachedPercent > 0 ? (
                        <span
                          className="usage-telemetry-segbar__slice usage-telemetry-segbar__slice--uncached"
                          style={{ width: `${breakdown.uncachedPercent}%` }}
                        />
                      ) : null}
                    </div>
                    <div className="usage-telemetry-legend">
                      <span className="usage-telemetry-legend__item">
                        <span aria-hidden="true" className="usage-telemetry-legend__dot usage-telemetry-legend__dot--cached" />
                        <span>命中 {formatReportedTokenCount(breakdown.cachedTokens ?? 0)}</span>
                      </span>
                      {breakdown.writeTokens > 0 ? (
                        <span className="usage-telemetry-legend__item">
                          <span aria-hidden="true" className="usage-telemetry-legend__dot usage-telemetry-legend__dot--write" />
                          <span>写入 {formatReportedTokenCount(breakdown.writeTokens)}</span>
                        </span>
                      ) : null}
                      <span className="usage-telemetry-legend__item">
                        <span aria-hidden="true" className="usage-telemetry-legend__dot usage-telemetry-legend__dot--uncached" />
                        <span>未命中 {formatReportedTokenCount(breakdown.uncachedTokens ?? 0)}</span>
                      </span>
                    </div>
                  </>
                ) : (
                  <p className="usage-telemetry-footnote">
                    Provider 未上报本次缓存命中明细。
                    {breakdown.writeTokens > 0 ? ` 本次写入 ${formatReportedTokenCount(breakdown.writeTokens)} tokens。` : null}
                  </p>
                )}
              </div>

              <div className="usage-telemetry-transfer">
                <div className="usage-telemetry-transfer__row">
                  <span className="usage-telemetry-transfer__label">本次收发</span>
                  <span className="usage-telemetry-transfer__pair">
                    <span className="inline-flex items-center gap-1" data-token-direction="up" data-tone="success">
                      <ArrowUp aria-hidden="true" className="shrink-0 usage-telemetry-tone--success" size={13} strokeWidth={2} />
                      <span>{formatReportedTokenCount(breakdown.inputTokens)} tokens</span>
                    </span>
                    <span className="inline-flex items-center gap-1" data-token-direction="down" data-tone="danger">
                      <ArrowDown aria-hidden="true" className="shrink-0 usage-telemetry-tone--danger" size={13} strokeWidth={2} />
                      <span>{formatReportedTokenCount(breakdown.outputTokens)} tokens</span>
                    </span>
                  </span>
                </div>
                {breakdown.cumulativeRequestCount > 1 ? (
                  <div className="usage-telemetry-transfer__sub">
                    统计输入 {formatReportedTokenCount(breakdown.cumulativeInputTokens)} · 累计命中{" "}
                    {formatReportedTokenCount(breakdown.cumulativeCachedTokens)} · 读缓存上报{" "}
                    {breakdown.cumulativeReportedCount}/{breakdown.cumulativeRequestCount} 次
                    {breakdown.cumulativeWriteTokens > 0
                      ? ` · 写入 ${formatReportedTokenCount(breakdown.cumulativeWriteTokens)}`
                      : ""}
                  </div>
                ) : breakdown.cumulativeRequestCount === 1 ? (
                  <div className="usage-telemetry-transfer__sub">
                    读缓存上报 {breakdown.cumulativeReportedCount}/{breakdown.cumulativeRequestCount} 次
                  </div>
                ) : null}
              </div>
            </>
          ) : null}
        </>
      ) : (
        <div className="usage-telemetry-empty">
          完成一次模型请求后，将在此展示本次请求的平均输出速度、首字耗时与 Prompt 缓存命中详情。
        </div>
      )}

      <p className="usage-telemetry-footnote">
        平均输出速度按本次请求的输出 Token 数除以总耗时计算，包含首字等待。平均命中率按已上报输入 Token 加权计算。
        {latest?.hitRate == null && cache?.lastReportedHitRate !== undefined
          ? ` 上次有效命中率为 ${formatCachePercentage(cache.lastReportedHitRate)}，不作为本次值。`
          : null}
      </p>
    </section>
  );
}
