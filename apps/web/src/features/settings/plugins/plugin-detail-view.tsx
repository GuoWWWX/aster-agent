import {
  TASK_BOARD_PLUGIN_ID,
  type PluginCatalogEntry,
  type PluginConfigValues,
  type PluginDetail,
  type PluginMarketplaceItem,
  type PluginPermission,
  type PluginThemeContribution,
} from "@agent/protocol";
import { Badge, Button, Switch, showMessage } from "@agent/ui";
import { AlertTriangle, ArrowLeft, Check, Cpu, Layers, PanelsTopLeft, Trash2 } from "lucide-react";
import { useEffect, useState, type ReactElement } from "react";
import { getUserErrorMessage, type AgentClient } from "@agent/client";
import { useExtensionRegistry } from "../../../shared/extensions/index.js";
import { useWorkbenchUiStore, type SettingsSection } from "../../../stores/workbench-ui-store.js";
import {
  SettingsConfigurationCard,
  SettingsConfigurationGroup,
} from "../components/settings-configuration-card.js";
import { PluginBrandIcon } from "./plugin-brand-icon.js";
import {
  formatContributionSummary,
  type PluginDetailSection,
  resolveSourceBadge,
  type UnifiedPluginRecord,
} from "./plugin-catalog-model.js";
import "./plugin-center.css";
import { PluginDetailConfigSection } from "./plugin-detail-config.js";
import { PluginDetailIntroSection } from "./plugin-detail-intro.js";
import { PluginPermissionsCard } from "./plugin-permissions-card.js";

export function PluginDetailView({
  activeThemeId,
  agentClient,
  busy,
  fromTab,
  initialSection,
  onApplyTheme,
  onBack,
  onInstall,
  onInstallAndApplyTheme,
  onOpenConfig,
  onOpenDirectory,
  onReload,
  onResetDefaultTheme,
  onToggleEnabled,
  onTogglePermission,
  onUninstall,
  record,
  reloading,
}: {
  activeThemeId: string | null;
  agentClient: AgentClient;
  busy: boolean;
  fromTab: "installed" | "marketplace";
  initialSection: PluginDetailSection;
  onApplyTheme: (fullThemeId: string, baseAppearance: "light" | "dark") => void;
  onBack: () => void;
  onInstall: (catalogId: string) => void;
  onInstallAndApplyTheme: (item: PluginMarketplaceItem, theme: PluginThemeContribution) => void;
  onOpenConfig: (section: SettingsSection) => void;
  onOpenDirectory: () => void;
  onReload: () => void;
  onResetDefaultTheme: (mode: "light" | "dark") => void;
  onToggleEnabled: (pluginId: string, enabled: boolean) => void;
  onTogglePermission: (pluginId: string, permission: PluginPermission, granted: boolean) => void;
  onUninstall: (plugin: PluginCatalogEntry) => void;
  record: UnifiedPluginRecord;
  reloading: boolean;
}): ReactElement {
  const extensionRegistry = useExtensionRegistry();
  const [detail, setDetail] = useState<PluginDetail | null>(null);
  const [savingConfig, setSavingConfig] = useState(false);

  useEffect(() => {
    if (!record.isInstalled) return;
    let cancelled = false;
    void agentClient
      .getPluginDetail({ pluginId: record.id })
      .then((loaded) => {
        if (!cancelled) setDetail(loaded);
      })
      .catch(() => {
        if (!cancelled) setDetail(null);
      });
    return () => {
      cancelled = true;
    };
  }, [
    agentClient,
    record.enabled,
    record.grantedPermissions,
    record.id,
    record.installedEntry?.contentHash,
    record.isInstalled,
  ]);

  const activeDetail = record.isInstalled && detail?.pluginId === record.id ? detail : null;

  useEffect(() => {
    if (initialSection !== "config") return;
    const target = document.getElementById("plugin-detail-config");
    if (target && typeof target.scrollIntoView === "function") {
      target.scrollIntoView({ behavior: "smooth", block: "start" });
    }
  }, [activeDetail, initialSection, record.id]);

  async function handleSaveConfig(nextConfig: PluginConfigValues): Promise<void> {
    setSavingConfig(true);
    try {
      const updatedDetail = await agentClient.setPluginConfig({
        config: nextConfig,
        pluginId: record.id,
      });
      setDetail(updatedDetail);
      extensionRegistry.setPluginConfig(record.id, updatedDetail.configValues);
      useWorkbenchUiStore.getState().notifyPluginCatalogChanged();
      showMessage({
        id: `plugin-config:${record.id}`,
        title: `已保存「${record.name}」配置`,
        type: "success",
      });
    } catch (error) {
      throw new Error(getUserErrorMessage(error, "保存插件配置失败"), { cause: error });
    } finally {
      setSavingConfig(false);
    }
  }

  const source = resolveSourceBadge(record);
  const contributions = formatContributionSummary(record);
  const firstTheme = record.themes[0];
  const hasActivePluginTheme =
    record.isInstalled &&
    activeThemeId !== null &&
    activeThemeId.startsWith(`${record.id}:`);

  const statusBadge = hasActivePluginTheme
    ? { label: "使用中", tone: "success" as const }
    : record.isInstalled
      ? {
          label: record.enabled ? "运行中" : "已停用",
          tone: record.enabled ? ("success" as const) : ("neutral" as const),
        }
      : { label: "未安装", tone: "neutral" as const };

  return (
    <div className="grid min-w-0 gap-5" data-plugin-detail-id={record.id}>
      <div className="flex flex-wrap items-center justify-between gap-2">
        <Button size="sm" type="button" variant="ghost" onClick={onBack}>
          <ArrowLeft aria-hidden="true" className="mr-1 size-4 shrink-0" />
          返回{fromTab === "installed" ? "已安装" : "插件市场"}
        </Button>

        {record.configSection !== null && record.isInstalled ? (
          <Button
            size="sm"
            type="button"
            variant="ghost"
            onClick={() => {
              if (record.configSection !== null) {
                onOpenConfig(record.configSection);
              }
            }}
          >
            打开独立设置页
          </Button>
        ) : null}
      </div>

      <SettingsConfigurationCard className="plugin-detail-hero grid gap-3.5 p-5">
        <div className="flex flex-wrap items-start justify-between gap-4">
          <div className="flex min-w-0 flex-1 items-center gap-3.5">
            <PluginBrandIcon
              category={record.category === "builtin" ? undefined : record.category}
              mcpCount={record.mcpCount}
              pluginId={record.id}
              skillCount={record.skillCount}
              sourceKind={record.installedEntry?.source?.kind}
              themeAccent={firstTheme?.preview?.accent ?? firstTheme?.tokens["--app-accent"]}
              themeCanvas={firstTheme?.preview?.canvas ?? firstTheme?.tokens["--app-canvas"]}
            />
            <div className="min-w-0 flex-1">
              <div className="flex flex-wrap items-center gap-2">
                <h3 className="m-0 break-words text-[length:var(--app-font-size-title)] font-semibold text-[var(--app-foreground)]">
                  {record.name}
                </h3>
                <Badge tone={statusBadge.tone}>
                  {statusBadge.tone === "success" ? (
                    <Check aria-hidden="true" className="mr-0.5 size-3 shrink-0" />
                  ) : null}
                  {statusBadge.label}
                </Badge>
              </div>
              <div className="mt-1.5 flex flex-wrap items-center gap-1.5 text-[length:var(--app-font-size-caption)] text-[var(--app-muted-foreground)]">
                <Badge tone={source.tone}>{source.label}</Badge>
                <Badge tone="neutral">{record.categoryLabel}</Badge>
                {contributions.map((chip) => (
                  <Badge key={chip} tone="neutral">
                    {chip}
                  </Badge>
                ))}
                <span>{record.author}</span>
                <span aria-hidden="true">·</span>
                <span>v{record.version}</span>
              </div>
            </div>
          </div>

          <div className="flex shrink-0 flex-wrap items-center gap-2">
            {record.id === TASK_BOARD_PLUGIN_ID && record.isInstalled && record.enabled ? (
              <Button
                size="sm"
                type="button"
                variant="secondary"
                onClick={() => useWorkbenchUiStore.getState().setActiveActivity("team")}
              >
                <PanelsTopLeft aria-hidden="true" className="mr-1 size-3.5 shrink-0" />
                打开任务看板
              </Button>
            ) : null}
            {record.isInstalled && record.installedEntry ? (
              <>
                <span className="text-[length:var(--app-font-size-control)] text-[var(--app-muted-foreground)]">
                  {record.enabled ? "已启用" : "已停用"}
                </span>
                <Switch
                  aria-label={`启用插件 ${record.name}`}
                  checked={record.enabled}
                  disabled={busy}
                  onCheckedChange={(checked) => onToggleEnabled(record.id, checked)}
                />
                {!record.isBuiltin ? (
                  <Button
                    aria-label={`卸载插件 ${record.name}`}
                    disabled={busy}
                    size="sm"
                    type="button"
                    variant="outline"
                    onClick={() => {
                      if (record.installedEntry) {
                        onUninstall(record.installedEntry);
                      }
                    }}
                  >
                    <Trash2 aria-hidden="true" className="mr-1 size-4 shrink-0" />
                    卸载
                  </Button>
                ) : null}
              </>
            ) : record.marketplaceItem ? (
              firstTheme ? (
                <>
                  <Button
                    disabled={busy}
                    size="sm"
                    type="button"
                    variant="outline"
                    onClick={() => {
                      if (record.marketplaceItem) {
                        onInstall(record.marketplaceItem.catalogId);
                      }
                    }}
                  >
                    仅安装
                  </Button>
                  <Button
                    disabled={busy}
                    size="sm"
                    type="button"
                    onClick={() => {
                      if (record.marketplaceItem) {
                        onInstallAndApplyTheme(record.marketplaceItem, firstTheme);
                      }
                    }}
                  >
                    {busy ? "安装中..." : "安装并应用"}
                  </Button>
                </>
              ) : (
                <Button
                  disabled={busy}
                  size="sm"
                  type="button"
                  onClick={() => {
                    if (record.marketplaceItem) {
                      onInstall(record.marketplaceItem.catalogId);
                    }
                  }}
                >
                  {busy ? "安装中..." : "安装插件"}
                </Button>
              )
            ) : null}
          </div>
        </div>

        {record.description ? (
          <p className="m-0 break-words text-[length:var(--app-font-size-control)] leading-relaxed text-[var(--app-foreground)]">
            {record.description}
          </p>
        ) : null}
      </SettingsConfigurationCard>

      <PluginDetailConfigSection
        activeThemeId={activeThemeId}
        agentClient={agentClient}
        busy={busy}
        detail={activeDetail}
        record={record}
        reloading={reloading}
        savingConfig={savingConfig}
        onApplyTheme={onApplyTheme}
        onOpenConfig={onOpenConfig}
        onOpenDirectory={onOpenDirectory}
        onReload={onReload}
        onResetDefaultTheme={onResetDefaultTheme}
        onSaveConfig={handleSaveConfig}
      />

      <PluginDetailIntroSection detail={activeDetail} record={record} />

      {activeDetail?.hasMainEntry ? (
        <SettingsConfigurationGroup
          cardClassName="grid gap-3"
          icon={Cpu}
          title="原生代码工具运行态"
        >
          {activeDetail.runtimeError ? (
            <div
              role="alert"
              className="flex items-start gap-2 rounded-[var(--app-radius-large)] border border-[var(--app-danger)]/35 bg-[var(--app-danger)]/10 px-3.5 py-2.5 text-[length:var(--app-font-size-control)] text-[var(--app-danger)]"
            >
              <AlertTriangle aria-hidden="true" className="mt-0.5 size-4 shrink-0" />
              <span className="min-w-0 break-words">{activeDetail.runtimeError}</span>
            </div>
          ) : activeDetail.runtimeTools.length > 0 ? (
            <div className="divide-y divide-[var(--settings-row-divider,var(--app-border))] rounded-[var(--app-radius-large)] border border-[var(--settings-row-divider,var(--app-border))]">
              {activeDetail.runtimeTools.map((tool) => (
                <div
                  key={tool.name}
                  className="flex flex-wrap items-center justify-between gap-2 px-3.5 py-2.5"
                >
                  <div className="min-w-0 flex-1">
                    <div className="font-mono text-[length:var(--app-font-size-control)] font-medium text-[var(--app-foreground)]">
                      {tool.name}
                    </div>
                    <p className="m-0 mt-0.5 text-[length:var(--app-font-size-caption)] text-[var(--app-muted-foreground)]">
                      {tool.description}
                    </p>
                  </div>
                  <Badge tone="neutral">{tool.permissionCategory}</Badge>
                </div>
              ))}
            </div>
          ) : (
            <p className="m-0 text-[length:var(--app-font-size-control)] text-[var(--app-muted-foreground)]">
              入口文件：{activeDetail.mainEntry}（启用插件并授权 code:tools 权限后自动注册到模型工具集）
            </p>
          )}
        </SettingsConfigurationGroup>
      ) : null}

      <PluginPermissionsCard
        busy={busy}
        record={record}
        onTogglePermission={onTogglePermission}
      />

      <SettingsConfigurationGroup icon={Layers} title="插件信息">
        <dl className="m-0 grid grid-cols-1 gap-x-6 gap-y-2.5 text-[length:var(--app-font-size-control)] sm:grid-cols-2">
          <div className="flex min-w-0 items-baseline gap-2">
            <dt className="shrink-0 text-[var(--app-muted-foreground)]">插件 ID：</dt>
            <dd className="m-0 min-w-0 break-all font-mono text-[var(--app-foreground)]">
              {record.id}
            </dd>
          </div>
          <div className="flex min-w-0 items-baseline gap-2">
            <dt className="shrink-0 text-[var(--app-muted-foreground)]">版本：</dt>
            <dd className="m-0 text-[var(--app-foreground)]">v{record.version}</dd>
          </div>
          <div className="flex min-w-0 items-baseline gap-2">
            <dt className="shrink-0 text-[var(--app-muted-foreground)]">作者：</dt>
            <dd className="m-0 text-[var(--app-foreground)]">{record.author}</dd>
          </div>
          <div className="flex min-w-0 items-baseline gap-2">
            <dt className="shrink-0 text-[var(--app-muted-foreground)]">来源：</dt>
            <dd className="m-0 text-[var(--app-foreground)]">{source.label}</dd>
          </div>
          {record.installedEntry?.source?.kind === "github" ? (
            <div className="flex min-w-0 items-baseline gap-2 sm:col-span-2">
              <dt className="shrink-0 text-[var(--app-muted-foreground)]">来源仓库：</dt>
              <dd className="m-0 min-w-0 break-all text-[var(--app-foreground)]">
                {record.installedEntry.source.repository}
                {record.installedEntry.source.ref
                  ? ` @ ${record.installedEntry.source.ref}`
                  : ""}
                {record.installedEntry.source.subPath
                  ? ` (${record.installedEntry.source.subPath})`
                  : ""}
              </dd>
            </div>
          ) : null}
          {record.installedEntry ? (
            <>
              <div className="flex min-w-0 items-baseline gap-2">
                <dt className="shrink-0 text-[var(--app-muted-foreground)]">内容摘要：</dt>
                <dd className="m-0 font-mono text-[var(--app-foreground)]">
                  {record.installedEntry.contentHash.slice(0, 12)}
                </dd>
              </div>
              <div className="flex min-w-0 items-baseline gap-2">
                <dt className="shrink-0 text-[var(--app-muted-foreground)]">更新时间：</dt>
                <dd className="m-0 min-w-0 break-all text-[var(--app-foreground)]">
                  {record.installedEntry.updatedAt}
                </dd>
              </div>
            </>
          ) : null}
        </dl>
      </SettingsConfigurationGroup>
    </div>
  );
}
