import {
  PLUGIN_PERMISSION_RISK_LEVEL,
  type PluginPermission,
  type PluginTrustTier,
} from "@agent/protocol";
import { Badge, Switch } from "@agent/ui";
import { AlertTriangle, ShieldCheck } from "lucide-react";
import type { ReactElement } from "react";
import { SettingsConfigurationGroup } from "../components/settings-configuration-card.js";
import type { UnifiedPluginRecord } from "./plugin-catalog-model.js";

type PermissionMeta = {
  readonly description: string;
  readonly label: string;
};

const PERMISSION_META: Readonly<Record<PluginPermission, PermissionMeta>> = {
  "code:tools": {
    description: "允许加载插件自带的 JS/ESM 入口并向模型注册原生工具，可执行扩展脚本或访问工作区。",
    label: "本地代码工具（code:tools）",
  },
  "mcp:http": {
    description: "允许启动并调用插件声明的远端 HTTP MCP 服务，可向外发送工具参数与请求。",
    label: "远端联网服务（mcp:http）",
  },
  "mcp:stdio": {
    description: "允许拉起本地子进程 MCP 服务（自动剥离宿主 API 密钥等敏感环境变量，仅在对话审批通过后执行）。",
    label: "本地子进程（mcp:stdio）",
  },
  skills: {
    description: "允许向 Agent 注册插件自带的领域技能（SKILL.md）与参考资料。",
    label: "Agent 技能（skills）",
  },
  templates: {
    description: "允许提供工作区/文档模板资源目录，按需读取但不可越出插件目录。",
    label: "内容模板（templates）",
  },
  themes: {
    description: "允许向外观设置注入校验后的安全配色 Token，不能执行脚本或样式注入。",
    label: "界面主题（themes）",
  },
  "ui:command": {
    description: "允许在工具栏、侧栏或命令面板注册快捷入口，无法绕过宿主路由与权限校验。",
    label: "快捷命令（ui:command）",
  },
  "ui:conversation-widget": {
    description: "允许在对话标题栏、输入栏工具条或底部区域渲染状态微件与明细弹窗。",
    label: "对话栏微件（ui:conversation-widget）",
  },
  "ui:file-viewer": {
    description: "允许按文件扩展名接管右侧工作区的文件预览/编辑区域。",
    label: "文件查看器（ui:file-viewer）",
  },
  "ui:tool-renderer": {
    description: "允许在对话时间线自定义特定工具调用的结果可视化卡片。",
    label: "工具结果卡片（ui:tool-renderer）",
  },
  "ui:workspace-tab": {
    description: "允许在右侧工作区标签栏增添独立扩展面板页。",
    label: "工作区标签页（ui:workspace-tab）",
  },
};

function trustTierMeta(trustTier: PluginTrustTier): {
  readonly badgeLabel: string;
  readonly badgeTone: "info" | "neutral" | "warning";
  readonly summary: string;
} {
  switch (trustTier) {
    case "builtin":
      return {
        badgeLabel: "官方内置",
        badgeTone: "info",
        summary: "受「设置 → 权限」全局应用权限矩阵与对话审批模式统一约束，仅在授权工作区及对应角色下生效。",
      };
    case "community":
      return {
        badgeLabel: "社区插件（受限）",
        badgeTone: "warning",
        summary: "纯声明式加载，禁止执行宿主 Node/Electron 代码；主题与技能默认生效，联网/本地子进程需手动授权，且工具调用仍需对话审批。",
      };
    case "local":
      return {
        badgeLabel: "本地扩展",
        badgeTone: "neutral",
        summary: "纯声明式加载且路径严格限域在插件目录内，无法注入宿主代码；stdio MCP 默认剥离宿主密钥，可按需关闭单项权限。",
      };
  }
}

function riskBadge(permission: PluginPermission): {
  readonly label: string;
  readonly tone: "neutral" | "warning" | "danger";
} {
  const level = PLUGIN_PERMISSION_RISK_LEVEL[permission];
  if (level === "high") {
    return { label: "高风险 · 本机进程", tone: "danger" };
  }
  if (level === "medium") {
    return { label: "中风险 · 联网", tone: "warning" };
  }
  return { label: "低风险", tone: "neutral" };
}

/** Displays declared plugin trust tier, runtime isolation boundaries, and per-permission switches. */
export function PluginPermissionsCard({
  busy,
  onTogglePermission,
  record,
}: {
  busy: boolean;
  onTogglePermission: (pluginId: string, permission: PluginPermission, granted: boolean) => void;
  record: UnifiedPluginRecord;
}): ReactElement {
  const tier = trustTierMeta(record.trustTier);
  const canManageGranularPermissions = record.isInstalled && !record.isBuiltin;
  const grantedSet = new Set(record.grantedPermissions);

  return (
    <SettingsConfigurationGroup
      cardAriaLabel="权限与安全边界"
      cardClassName="grid gap-3.5"
      icon={ShieldCheck}
      title="权限与安全边界"
    >
      <div className="flex flex-wrap items-start justify-between gap-2 rounded-[var(--app-radius-large)] border border-[var(--app-border)] bg-[var(--app-panel-subtle)] px-3.5 py-2.5">
        <div className="grid min-w-0 flex-1 gap-1">
          <div className="flex flex-wrap items-center gap-2">
            <Badge tone={tier.badgeTone}>{tier.badgeLabel}</Badge>
            <span className="text-[length:var(--app-font-size-control)] font-medium text-[var(--app-foreground)]">
              运行信任等级与隔离策略
            </span>
          </div>
          <p className="m-0 text-[length:var(--app-font-size-caption)] leading-relaxed text-[var(--app-muted-foreground)]">
            {tier.summary}
          </p>
        </div>
      </div>

      {canManageGranularPermissions && record.pendingPermissionCount > 0 ? (
        <div
          className="flex items-start gap-2 rounded-[var(--app-radius-large)] border border-[var(--app-status-warning-fg)]/30 bg-[var(--app-status-warning-bg)] px-3.5 py-2.5 text-[length:var(--app-font-size-control)] text-[var(--app-status-warning-fg)]"
          role="status"
        >
          <AlertTriangle aria-hidden="true" className="mt-0.5 size-4 shrink-0" />
          <span>
            当前有 {record.pendingPermissionCount} 项敏感能力处于未授权拦截状态，如需使用请检查下方对应权限并手动开启授权。
          </span>
        </div>
      ) : null}

      {record.requestedPermissions.length === 0 ? (
        <p className="m-0 text-[length:var(--app-font-size-control)] text-[var(--app-muted-foreground)]">
          该插件仅提供只读内置手册查询，不申请额外系统权限。
        </p>
      ) : (
        <div className="divide-y divide-[var(--settings-row-divider,var(--app-border))] rounded-[var(--app-radius-large)] border border-[var(--settings-row-divider,var(--app-border))]">
          {record.requestedPermissions.map((permission) => {
            const meta = PERMISSION_META[permission];
            const risk = riskBadge(permission);
            const isGranted = record.isBuiltin || grantedSet.has(permission);
            return (
              <div
                key={permission}
                className="flex flex-wrap items-center justify-between gap-3 px-3.5 py-2.5"
              >
                <div className="grid min-w-0 flex-1 gap-0.5">
                  <div className="flex flex-wrap items-center gap-2">
                    <span className="text-[length:var(--app-font-size-control)] font-medium text-[var(--app-foreground)]">
                      {meta.label}
                    </span>
                    <Badge tone={risk.tone}>{risk.label}</Badge>
                    {canManageGranularPermissions && !isGranted ? (
                      <Badge tone="warning">未授权 · 已拦截</Badge>
                    ) : null}
                  </div>
                  <p className="m-0 text-[length:var(--app-font-size-caption)] leading-relaxed text-[var(--app-muted-foreground)]">
                    {meta.description}
                  </p>
                </div>

                {canManageGranularPermissions ? (
                  <Switch
                    aria-label={`授权插件 ${record.name} 权限 ${meta.label}`}
                    checked={isGranted}
                    disabled={busy}
                    onCheckedChange={(checked) => onTogglePermission(record.id, permission, checked)}
                  />
                ) : (
                  <Badge tone={record.isBuiltin ? "info" : "neutral"}>
                    {record.isBuiltin ? "系统托管" : "随安装声明"}
                  </Badge>
                )}
              </div>
            );
          })}
        </div>
      )}
    </SettingsConfigurationGroup>
  );
}
