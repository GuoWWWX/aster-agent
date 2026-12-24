import type { PluginConfigField, PluginConfigValues } from "./plugin.js";

export const USAGE_TELEMETRY_PLUGIN_ID = "builtin.usage-telemetry" as const;

export type UsageTelemetryPlacement = "header" | "composer" | "hidden";

export type UsageTelemetryPluginConfig = {
  readonly hideZeroContextItems: boolean;
  readonly showCacheHitRate: boolean;
  readonly showContextRing: boolean;
  readonly showFirstTokenLatency: boolean;
  readonly showSpeed: boolean;
  readonly showTokenCount: boolean;
  readonly telemetryPlacement: UsageTelemetryPlacement;
};

export const DEFAULT_USAGE_TELEMETRY_CONFIG: UsageTelemetryPluginConfig = {
  hideZeroContextItems: true,
  showCacheHitRate: true,
  showContextRing: true,
  showFirstTokenLatency: false,
  showSpeed: true,
  showTokenCount: false,
  telemetryPlacement: "header",
};

export const USAGE_TELEMETRY_CONFIG_SCHEMA: readonly PluginConfigField[] = [
  {
    default: DEFAULT_USAGE_TELEMETRY_CONFIG.telemetryPlacement,
    description: "控制速度、缓存命中率与 Token 胶囊的展示位置；团队群聊无标题栏时自动放在输入框下方。",
    key: "telemetryPlacement",
    label: "遥测胶囊位置",
    options: [
      { label: "对话标题栏（推荐）", value: "header" },
      { label: "输入框下方", value: "composer" },
      { label: "仅保留上下文环（隐藏遥测胶囊）", value: "hidden" },
    ],
    type: "select",
  },
  {
    default: DEFAULT_USAGE_TELEMETRY_CONFIG.showContextRing,
    description: "在输入栏工具条显示上下文占用环与分段结构弹窗。",
    key: "showContextRing",
    label: "显示上下文用量环",
    type: "boolean",
  },
  {
    default: DEFAULT_USAGE_TELEMETRY_CONFIG.showSpeed,
    description: "显示本次请求的平均输出速度（tok/s），包含首字等待时间。",
    key: "showSpeed",
    label: "行内显示平均输出速度",
    type: "boolean",
  },
  {
    default: DEFAULT_USAGE_TELEMETRY_CONFIG.showFirstTokenLatency,
    description: "在遥测胶囊中额外展示首字响应耗时（TTFT）。",
    key: "showFirstTokenLatency",
    label: "行内显示首字耗时",
    type: "boolean",
  },
  {
    default: DEFAULT_USAGE_TELEMETRY_CONFIG.showCacheHitRate,
    description: "在遥测胶囊中直接展示最近一次请求的 Prompt 缓存命中率。",
    key: "showCacheHitRate",
    label: "行内显示缓存命中率",
    type: "boolean",
  },
  {
    default: DEFAULT_USAGE_TELEMETRY_CONFIG.showTokenCount,
    description: "在遥测胶囊中紧凑显示最近一次请求的输入 / 输出 Token 数。",
    key: "showTokenCount",
    label: "行内显示收发 Token",
    type: "boolean",
  },
  {
    default: DEFAULT_USAGE_TELEMETRY_CONFIG.hideZeroContextItems,
    description: "上下文弹窗默认折叠 0 Token 子项，点击底部按钮可随时展开全部。",
    key: "hideZeroContextItems",
    label: "隐藏 0 值上下文明细",
    type: "boolean",
  },
];

function readBoolean(
  values: PluginConfigValues,
  key: keyof UsageTelemetryPluginConfig,
  fallback: boolean,
): boolean {
  const candidate = values[key];
  return typeof candidate === "boolean" ? candidate : fallback;
}

function readPlacement(values: PluginConfigValues): UsageTelemetryPlacement {
  const candidate = values.telemetryPlacement;
  return candidate === "header" || candidate === "composer" || candidate === "hidden"
    ? candidate
    : DEFAULT_USAGE_TELEMETRY_CONFIG.telemetryPlacement;
}

/** Normalizes persisted plugin config values into typed telemetry display settings. */
export function parseUsageTelemetryConfig(
  values?: PluginConfigValues | null,
): UsageTelemetryPluginConfig {
  if (values == null) return DEFAULT_USAGE_TELEMETRY_CONFIG;
  return {
    hideZeroContextItems: readBoolean(
      values,
      "hideZeroContextItems",
      DEFAULT_USAGE_TELEMETRY_CONFIG.hideZeroContextItems,
    ),
    showCacheHitRate: readBoolean(
      values,
      "showCacheHitRate",
      DEFAULT_USAGE_TELEMETRY_CONFIG.showCacheHitRate,
    ),
    showContextRing: readBoolean(
      values,
      "showContextRing",
      DEFAULT_USAGE_TELEMETRY_CONFIG.showContextRing,
    ),
    showFirstTokenLatency: readBoolean(
      values,
      "showFirstTokenLatency",
      DEFAULT_USAGE_TELEMETRY_CONFIG.showFirstTokenLatency,
    ),
    showSpeed: readBoolean(
      values,
      "showSpeed",
      DEFAULT_USAGE_TELEMETRY_CONFIG.showSpeed,
    ),
    showTokenCount: readBoolean(
      values,
      "showTokenCount",
      DEFAULT_USAGE_TELEMETRY_CONFIG.showTokenCount,
    ),
    telemetryPlacement: readPlacement(values),
  };
}
