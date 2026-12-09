import {
  USAGE_TELEMETRY_PLUGIN_ID,
  type ConversationContextUsage,
} from "@agent/protocol";
import { Popover, PopoverContent, PopoverTrigger } from "@agent/ui";
import { Settings2 } from "lucide-react";
import { useState, type ReactElement } from "react";
import { useWorkbenchUiStore } from "../../../stores/workbench-ui-store.js";
import {
  buildContextSegments,
  contextButtonLabel,
  contextStatusMessage,
  filterContextUsageRows,
  formatCompactTokenCount,
  formatTokenCount,
  getContextPressure,
  getContextUsageRows,
} from "./usage-telemetry-metrics.js";
import "./usage-telemetry-plugin.css";

type ContextUsageIndicatorProps = {
  contextWindowTokens: number;
  hideZeroItems?: boolean | undefined;
  modelName: string | null;
  usage: ConversationContextUsage | null;
};

const RING_RADIUS = 6;
const RING_CIRCUMFERENCE = 2 * Math.PI * RING_RADIUS;

export function ContextUsageIndicator({
  contextWindowTokens,
  hideZeroItems = true,
  modelName,
  usage,
}: ContextUsageIndicatorProps): ReactElement {
  const [open, setOpen] = useState(false);
  const [showAllRows, setShowAllRows] = useState(false);

  const skillReserveTokens = usage?.skillReserveTokens ?? 0;
  const usedInputTokens = Math.max((usage?.estimatedInputTokens ?? 0) - skillReserveTokens, 0);
  const outputReserveTokens = usage?.outputReserveTokens ?? 0;
  const reservedTokens = skillReserveTokens + outputReserveTokens;
  const budgetedTokens = usedInputTokens + reservedTokens;
  const compressionThresholdTokens = usage?.compressionThresholdTokens ?? 0;
  const capacityTokens = contextWindowTokens > 0 ? contextWindowTokens : compressionThresholdTokens;
  const compressionLimitTokens = compressionThresholdTokens > 0 ? compressionThresholdTokens : capacityTokens;
  const percentage = capacityTokens > 0 ? Math.min(100, Math.round((usedInputTokens / capacityTokens) * 100)) : 0;
  const pressure = usage === null ? "unknown" : getContextPressure(compressionThresholdTokens, budgetedTokens);
  const remainingBeforeCompressionTokens = Math.max(compressionLimitTokens - budgetedTokens, 0);

  const allRows = usage === null ? [] : getContextUsageRows(usage);
  const { hiddenZeroCount, rows } = filterContextUsageRows(allRows, hideZeroItems && !showAllRows);
  const segmentData = usage === null ? null : buildContextSegments(usage, capacityTokens);

  const buttonLabel = contextButtonLabel({
    compressionThresholdTokens,
    contextWindowTokens,
    percentage,
    pressure,
    usage,
    usedInputTokens,
  });

  return (
    <Popover open={open} onOpenChange={setOpen}>
      <PopoverTrigger
        render={
          <button
            aria-label={buttonLabel}
            className="context-usage-indicator__trigger inline-flex size-7 shrink-0 items-center justify-center rounded-[var(--app-radius)] outline-none transition-[background-color,color,box-shadow] focus-visible:ring-2 focus-visible:ring-[var(--app-focus-ring)]"
            data-open={open}
            data-pressure={pressure}
            title={buttonLabel}
            type="button"
          >
            <svg
              aria-hidden="true"
              className="context-usage-indicator__ring"
              height="16"
              viewBox="0 0 16 16"
              width="16"
            >
              <circle
                className="context-usage-indicator__ring-track"
                cx="8"
                cy="8"
                fill="none"
                r={RING_RADIUS}
                strokeWidth="2.2"
              />
              {percentage > 0 ? (
                <circle
                  className="context-usage-indicator__ring-progress"
                  cx="8"
                  cy="8"
                  fill="none"
                  r={RING_RADIUS}
                  stroke="currentColor"
                  strokeDasharray={RING_CIRCUMFERENCE}
                  strokeDashoffset={RING_CIRCUMFERENCE * (1 - Math.min(100, Math.max(0, percentage)) / 100)}
                  strokeLinecap="round"
                  strokeWidth="2.2"
                  transform="rotate(-90 8 8)"
                />
              ) : null}
            </svg>
          </button>
        }
      />
      <PopoverContent
        align="end"
        className="usage-telemetry-popover usage-telemetry-popover--context"
        side="top"
        sideOffset={6}
      >
        <header className="usage-telemetry-popover__head">
          <div className="min-w-0 flex-1">
            <h3 className="usage-telemetry-popover__title">上下文窗口</h3>
            <p className="usage-telemetry-context-model">{modelName ?? "未配置模型"}</p>
          </div>
          <div className="usage-telemetry-popover__head-actions">
            <span className="usage-telemetry-context-pct" data-pressure={pressure}>
              {contextWindowTokens > 0 ? `${percentage}%` : "--"}
            </span>
            <button
              aria-label="自定义上下文显示"
              className="usage-telemetry-popover__settings-btn"
              title="在插件中心自定义显示项"
              type="button"
              onClick={() => {
                setOpen(false);
                useWorkbenchUiStore.getState().openPluginDetail({
                  pluginId: USAGE_TELEMETRY_PLUGIN_ID,
                  section: "config",
                });
              }}
            >
              <Settings2 aria-hidden="true" size={14} />
            </button>
          </div>
        </header>

        {usage === null ? (
          <div className="usage-telemetry-empty">正在统计上下文使用情况…</div>
        ) : (
          <>
            {segmentData !== null ? (
              <div className="usage-telemetry-panel">
                <div className="usage-telemetry-segbar" title="上下文占用分段比例">
                  {segmentData.segments.map((segment) =>
                    segment.percent > 0 ? (
                      <span
                        key={segment.id}
                        className={`usage-telemetry-segbar__slice usage-telemetry-segbar__slice--${segment.id}`}
                        style={{ width: `${segment.percent}%` }}
                      />
                    ) : null,
                  )}
                  {segmentData.thresholdPercent !== null ? (
                    <span
                      className="usage-telemetry-segbar__threshold"
                      style={{ left: `${segmentData.thresholdPercent}%` }}
                      title={`自动压缩阈值：${formatTokenCount(compressionThresholdTokens)}`}
                    />
                  ) : null}
                </div>
                <div className="usage-telemetry-legend">
                  {segmentData.segments.map((segment) => (
                    <span key={segment.id} className="usage-telemetry-legend__item">
                      <span aria-hidden="true" className={`usage-telemetry-legend__dot usage-telemetry-legend__dot--${segment.id}`} />
                      <span>
                        {segment.label} {formatCompactTokenCount(segment.tokens)}
                      </span>
                    </span>
                  ))}
                </div>
              </div>
            ) : null}

            <div className="usage-telemetry-kpi-grid usage-telemetry-kpi-grid--two" aria-label="当前上下文预算">
              <div className="usage-telemetry-kpi-card">
                <p className="usage-telemetry-kpi-card__label">
                  {capacityTokens > 0 ? "已使用 / 总容量" : "已使用"}
                </p>
                <div className="usage-telemetry-kpi-card__value">
                  {capacityTokens > 0
                    ? `${formatCompactTokenCount(usedInputTokens)} / ${formatCompactTokenCount(capacityTokens)}`
                    : formatCompactTokenCount(usedInputTokens)}
                </div>
              </div>
              {compressionLimitTokens > 0 ? (
                <div className="usage-telemetry-kpi-card">
                  <p className="usage-telemetry-kpi-card__label">
                    {compressionThresholdTokens > 0 ? "距自动压缩" : "可用余量"}
                  </p>
                  <div className="usage-telemetry-kpi-card__value">
                    {formatCompactTokenCount(remainingBeforeCompressionTokens)} tokens
                  </div>
                </div>
              ) : null}
            </div>

            <dl className="usage-telemetry-details">
              {rows.map((row) => (
                <div key={row.label} data-level={row.level}>
                  <dt>{row.label}</dt>
                  <dd>{formatTokenCount(row.tokens)}</dd>
                </div>
              ))}
            </dl>

            {hiddenZeroCount > 0 || (hideZeroItems && showAllRows) ? (
              <button
                className="usage-telemetry-zero-toggle"
                type="button"
                onClick={() => setShowAllRows((current) => !current)}
              >
                {showAllRows ? "收起 0 Token 分类" : `展开 ${hiddenZeroCount} 项 0 Token 分类`}
              </button>
            ) : null}
          </>
        )}

        <p className="usage-telemetry-status-pill" data-pressure={pressure}>
          {contextStatusMessage(pressure, contextWindowTokens, usage?.omittedMessageCount ?? 0)}
        </p>

        <p className="usage-telemetry-footnote">
          {usage !== null && usage.omittedMessageCount > 0
            ? `已忽略最早的 ${usage.omittedMessageCount} 条历史消息；`
            : null}
          Token 为本地估算，模型服务端实际计量可能略有差异。
        </p>
      </PopoverContent>
    </Popover>
  );
}
