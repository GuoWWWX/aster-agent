import {
  parseUsageTelemetryConfig,
  USAGE_TELEMETRY_PLUGIN_ID,
} from "@agent/protocol";
import type { WorkbenchExtension } from "../../../shared/extensions/types.js";
import { ContextUsageIndicator } from "./context-usage-ring.js";
import { ProviderCacheStatus } from "./telemetry-capsule.js";

/** Built-in frontend extension encapsulating context usage ring and performance/cache telemetry. */
export const BUILTIN_USAGE_TELEMETRY_EXTENSION: WorkbenchExtension = {
  id: USAGE_TELEMETRY_PLUGIN_ID,
  name: "用量与性能监控",
  trustTier: "builtin",
  version: "1.0.0",
  conversationWidgets: [
    {
      id: `${USAGE_TELEMETRY_PLUGIN_ID}.telemetry-capsule`,
      order: 10,
      pluginId: USAGE_TELEMETRY_PLUGIN_ID,
      slots: ["conversation-header", "composer-footer"],
      title: "速度与缓存遥测胶囊",
      render: (props) => {
        if (!props.active || !props.showContextUsage) return null;
        const config = parseUsageTelemetryConfig(props.config);
        if (config.telemetryPlacement === "hidden") return null;

        if (props.slot === "conversation-header") {
          if (props.isGroupChat || config.telemetryPlacement !== "header") return null;
          return (
            <ProviderCacheStatus
              key={props.conversationId}
              config={config}
              placement="header"
              usage={props.providerUsage}
            />
          );
        }

        if (props.slot === "composer-footer") {
          const shouldRenderInFooter =
            config.telemetryPlacement === "composer"
            || (props.isGroupChat && config.telemetryPlacement === "header");
          if (!shouldRenderInFooter) return null;
          return (
            <ProviderCacheStatus
              key={props.conversationId}
              config={config}
              placement="composer"
              usage={props.providerUsage}
            />
          );
        }

        return null;
      },
    },
    {
      id: `${USAGE_TELEMETRY_PLUGIN_ID}.context-ring`,
      order: 10,
      pluginId: USAGE_TELEMETRY_PLUGIN_ID,
      slots: ["composer-toolbar"],
      title: "上下文窗口用量环",
      render: (props) => {
        if (!props.showContextUsage) return null;
        const config = parseUsageTelemetryConfig(props.config);
        if (!config.showContextRing) return null;
        return (
          <ContextUsageIndicator
            key={props.conversationId}
            contextWindowTokens={props.contextWindowTokens}
            hideZeroItems={config.hideZeroContextItems}
            modelName={props.modelName}
            usage={props.usage}
          />
        );
      },
    },
  ],
};
