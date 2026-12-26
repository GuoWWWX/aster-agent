import type { PluginConfigField, PluginConfigValues } from "./plugin.js";

export const LOCAL_BROWSER_CDP_PLUGIN_ID = "aster.tools.local-browser-cdp" as const;
export const LOCAL_BROWSER_CDP_SKILL_ID = "local-browser-cdp" as const;

export type LocalBrowserTarget = "auto" | "edge" | "chrome" | "brave" | "custom";
export type LocalBrowserConnectionMode = "managed" | "cdp_endpoint";

export type LocalBrowserCdpPluginConfig = {
  readonly browserTarget: LocalBrowserTarget;
  readonly connectionMode: LocalBrowserConnectionMode;
  readonly customExecutablePath: string;
  readonly cdpEndpointUrl: string;
  readonly ignoreCertificateErrors: boolean;
  readonly keepOpenOnFinish: boolean;
  readonly preferLocalBrowserByDefault: boolean;
};

export const DEFAULT_LOCAL_BROWSER_CDP_CONFIG: LocalBrowserCdpPluginConfig = {
  browserTarget: "auto",
  connectionMode: "managed",
  customExecutablePath: "",
  cdpEndpointUrl: "http://127.0.0.1:9222",
  ignoreCertificateErrors: true,
  keepOpenOnFinish: true,
  preferLocalBrowserByDefault: false,
};

export const LOCAL_BROWSER_CDP_CONFIG_SCHEMA: readonly PluginConfigField[] = [
  {
    default: DEFAULT_LOCAL_BROWSER_CDP_CONFIG.browserTarget,
    description: "选择要优先控制的外部桌面浏览器；设为“自动探测”时按本机已安装的 Edge / Chrome / Brave 顺序匹配。",
    key: "browserTarget",
    label: "目标浏览器",
    options: [
      { label: "自动探测（优先 Edge / Chrome）", value: "auto" },
      { label: "Microsoft Edge", value: "edge" },
      { label: "Google Chrome", value: "chrome" },
      { label: "Brave", value: "brave" },
      { label: "自定义可执行文件路径", value: "custom" },
    ],
    type: "select",
  },
  {
    default: DEFAULT_LOCAL_BROWSER_CDP_CONFIG.connectionMode,
    description: "“托管启动”使用独立持久化 Profile 零配置直连并支持跨轮复用；“直连已有调试端口”用于接管你已带远程调试端口启动的日常浏览器。",
    key: "connectionMode",
    label: "CDP 连接方式",
    options: [
      { label: "托管启动独立持久化实例（推荐）", value: "managed" },
      { label: "直连已有 CDP 调试端口", value: "cdp_endpoint" },
    ],
    type: "select",
  },
  {
    default: DEFAULT_LOCAL_BROWSER_CDP_CONFIG.customExecutablePath,
    description: "目标浏览器为“自定义路径”或安装在非标准目录时填写 .exe / 可执行文件完整路径。",
    key: "customExecutablePath",
    label: "自定义浏览器路径",
    placeholder: "C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe",
    type: "string",
  },
  {
    default: DEFAULT_LOCAL_BROWSER_CDP_CONFIG.cdpEndpointUrl,
    description: "选择“直连已有 CDP 调试端口”时的本机调试地址（仅允许 loopback 地址如 127.0.0.1 / localhost）。",
    key: "cdpEndpointUrl",
    label: "CDP 调试地址",
    placeholder: "http://127.0.0.1:9222",
    type: "string",
  },
  {
    default: DEFAULT_LOCAL_BROWSER_CDP_CONFIG.ignoreCertificateErrors,
    description: "启用后通过 CDP 自动放行自签名证书与内网不受信 HTTPS 页面，无需手动点击“继续前往”。",
    key: "ignoreCertificateErrors",
    label: "自动忽略不受信 HTTPS 证书",
    type: "boolean",
  },
  {
    default: DEFAULT_LOCAL_BROWSER_CDP_CONFIG.keepOpenOnFinish,
    description: "开启后跨任务复用当前连接。关闭后任务结束时断开控制，浏览器窗口仍然保留。连接中断或重启后 Chrome 可能再次要求授权。",
    key: "keepOpenOnFinish",
    label: "结束后保持浏览器控制连接",
    type: "boolean",
  },
  {
    default: DEFAULT_LOCAL_BROWSER_CDP_CONFIG.preferLocalBrowserByDefault,
    description: "仅用于未指定浏览器的网页任务。开启后默认使用本机浏览器，关闭后默认使用内置浏览器。明确指定的浏览器和需要本机登录状态的页面除外。",
    key: "preferLocalBrowserByDefault",
    label: "默认优先使用本机外部浏览器",
    type: "boolean",
  },
];

function readBoolean(
  values: PluginConfigValues,
  key: keyof LocalBrowserCdpPluginConfig,
  fallback: boolean,
): boolean {
  const candidate = values[key];
  return typeof candidate === "boolean" ? candidate : fallback;
}

function readString(
  values: PluginConfigValues,
  key: keyof LocalBrowserCdpPluginConfig,
  fallback: string,
): string {
  const candidate = values[key];
  return typeof candidate === "string" ? candidate.trim() : fallback;
}

function readBrowserTarget(values: PluginConfigValues): LocalBrowserTarget {
  const candidate = values.browserTarget;
  return candidate === "auto"
    || candidate === "edge"
    || candidate === "chrome"
    || candidate === "brave"
    || candidate === "custom"
    ? candidate
    : DEFAULT_LOCAL_BROWSER_CDP_CONFIG.browserTarget;
}

function readConnectionMode(values: PluginConfigValues): LocalBrowserConnectionMode {
  const candidate = values.connectionMode;
  return candidate === "managed" || candidate === "cdp_endpoint"
    ? candidate
    : DEFAULT_LOCAL_BROWSER_CDP_CONFIG.connectionMode;
}

/** Normalizes persisted plugin config values into typed local browser CDP settings. */
export function parseLocalBrowserCdpConfig(
  values?: PluginConfigValues | null,
): LocalBrowserCdpPluginConfig {
  if (values == null) return DEFAULT_LOCAL_BROWSER_CDP_CONFIG;
  const endpoint = readString(values, "cdpEndpointUrl", DEFAULT_LOCAL_BROWSER_CDP_CONFIG.cdpEndpointUrl);
  return {
    browserTarget: readBrowserTarget(values),
    cdpEndpointUrl: endpoint.length > 0 ? endpoint : DEFAULT_LOCAL_BROWSER_CDP_CONFIG.cdpEndpointUrl,
    connectionMode: readConnectionMode(values),
    customExecutablePath: readString(
      values,
      "customExecutablePath",
      DEFAULT_LOCAL_BROWSER_CDP_CONFIG.customExecutablePath,
    ),
    ignoreCertificateErrors: readBoolean(
      values,
      "ignoreCertificateErrors",
      DEFAULT_LOCAL_BROWSER_CDP_CONFIG.ignoreCertificateErrors,
    ),
    keepOpenOnFinish: readBoolean(
      values,
      "keepOpenOnFinish",
      DEFAULT_LOCAL_BROWSER_CDP_CONFIG.keepOpenOnFinish,
    ),
    preferLocalBrowserByDefault: readBoolean(
      values,
      "preferLocalBrowserByDefault",
      DEFAULT_LOCAL_BROWSER_CDP_CONFIG.preferLocalBrowserByDefault,
    ),
  };
}
