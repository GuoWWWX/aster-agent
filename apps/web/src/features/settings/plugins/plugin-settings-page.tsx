import type {
  PluginCatalogEntry,
  PluginMarketplaceItem,
  PluginPermission,
  PluginThemeContribution,
} from "@agent/protocol";
import { Button, Segmented, showMessage } from "@agent/ui";
import { DefaultFileViewers } from "./default-file-viewers.js";
import { FileStack, PackageCheck, Plus, Store } from "lucide-react";
import { useCallback, useEffect, useMemo, useState, type ReactElement } from "react";
import { getUserErrorMessage, type AgentClient } from "@agent/client";
import { useErrorMessageToast } from "../../../shared/ui/use-error-message-toast.js";
import { type SettingsSection, useWorkbenchUiStore } from "../../../stores/workbench-ui-store.js";
import { SettingsLoadingView } from "../components/settings-loading-view.js";
import { SettingsSectionHeader } from "../components/settings-section-header.js";
import { getSettingsSnapshot, patchSettingsSnapshot } from "../settings-snapshot-cache.js";
import {
  buildUnifiedPluginCatalog,
  type PluginDetailSection,
} from "./plugin-catalog-model.js";
import { PluginDetailView } from "./plugin-detail-view.js";
import { PluginInstallDialog } from "./plugin-install-dialog.js";
import { PluginInstalledView } from "./plugin-installed-view.js";
import { PluginMarketplaceView } from "./plugin-marketplace-view.js";

type PluginCenterTab = "installed" | "marketplace";

interface SelectedPluginDetailState {
  readonly fromTab: PluginCenterTab;
  readonly initialSection: PluginDetailSection;
  readonly pluginId: string;
}

export function PluginSettings({ agentClient }: { agentClient: AgentClient }): ReactElement {
  const notifyPluginCatalogChanged = useWorkbenchUiStore(
    (state) => state.notifyPluginCatalogChanged,
  );
  const setSettingsSection = useWorkbenchUiStore((state) => state.setSettingsSection);
  const themeId = useWorkbenchUiStore((state) => state.themeId);
  const themeMode = useWorkbenchUiStore((state) => state.themeMode);
  const setThemeId = useWorkbenchUiStore((state) => state.setThemeId);
  const setThemeMode = useWorkbenchUiStore((state) => state.setThemeMode);
  const pluginDetailViewRequest = useWorkbenchUiStore((state) => state.pluginDetailViewRequest);
  const clearPluginDetailViewRequest = useWorkbenchUiStore(
    (state) => state.clearPluginDetailViewRequest,
  );

  const cachedCatalog = getSettingsSnapshot(agentClient).pluginCatalog;
  const [activeTab, setActiveTab] = useState<PluginCenterTab | "viewers">("installed");
  const [plugins, setPlugins] = useState<PluginCatalogEntry[]>(() => cachedCatalog?.installed ?? []);
  const [marketplaceItems, setMarketplaceItems] = useState<PluginMarketplaceItem[]>(
    () => cachedCatalog?.marketplace ?? [],
  );
  const [loading, setLoading] = useState(cachedCatalog === undefined);
  const [reloading, setReloading] = useState(false);
  const [busyPluginId, setBusyPluginId] = useState<string | null>(null);
  const [installDialogOpen, setInstallDialogOpen] = useState(false);
  const [selectedDetail, setSelectedDetail] = useState<SelectedPluginDetailState | null>(null);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);
  const clearError = useCallback(() => {
    setErrorMessage(null);
  }, []);

  useErrorMessageToast(errorMessage, clearError, "plugin-settings");

  const [handledDetailRequestId, setHandledDetailRequestId] = useState<
    NonNullable<typeof pluginDetailViewRequest>["requestId"] | null
  >(null);

  if (
    pluginDetailViewRequest !== null
    && pluginDetailViewRequest.requestId !== handledDetailRequestId
  ) {
    setHandledDetailRequestId(pluginDetailViewRequest.requestId);
    setActiveTab("installed");
    setSelectedDetail({
      fromTab: "installed",
      initialSection: pluginDetailViewRequest.section,
      pluginId: pluginDetailViewRequest.pluginId,
    });
  }

  useEffect(() => {
    if (pluginDetailViewRequest === null) return;
    clearPluginDetailViewRequest(pluginDetailViewRequest.requestId);
  }, [clearPluginDetailViewRequest, pluginDetailViewRequest]);

  useEffect(() => {
    let cancelled = false;
    void Promise.all([agentClient.listPlugins(), agentClient.listMarketplacePlugins()]).then(
      ([installedEntries, catalogItems]) => {
        if (cancelled) return;
        setPlugins(installedEntries);
        setMarketplaceItems(catalogItems);
        setLoading(false);
        patchSettingsSnapshot(agentClient, {
          pluginCatalog: { installed: installedEntries, marketplace: catalogItems },
        });
      },
      (error: unknown) => {
        if (cancelled) return;
        setErrorMessage(getUserErrorMessage(error, "无法加载插件目录"));
        setLoading(false);
      },
    );
    return () => {
      cancelled = true;
    };
  }, [agentClient]);

  useEffect(() => {
    if (loading) return;
    patchSettingsSnapshot(agentClient, {
      pluginCatalog: { installed: plugins, marketplace: marketplaceItems },
    });
  }, [agentClient, loading, marketplaceItems, plugins]);

  const unifiedCatalog = useMemo(
    () => buildUnifiedPluginCatalog(plugins, marketplaceItems),
    [marketplaceItems, plugins],
  );
  const installedRecords = useMemo(
    () => unifiedCatalog.filter((record) => record.isInstalled),
    [unifiedCatalog],
  );
  const builtinCount = useMemo(
    () => installedRecords.filter((record) => record.isBuiltin).length,
    [installedRecords],
  );
  const selectedRecord = useMemo(
    () =>
      selectedDetail === null
        ? null
        : (unifiedCatalog.find((record) => record.id === selectedDetail.pluginId) ?? null),
    [selectedDetail, unifiedCatalog],
  );

  const tabOptions = useMemo(
    () => [
      {
        icon: <PackageCheck aria-hidden="true" className="size-4 shrink-0" />,
        label: <span id="plugins-installed-tab">已安装 ({installedRecords.length})</span>,
        value: "installed" as const,
      },
      {
        icon: <Store aria-hidden="true" className="size-4 shrink-0" />,
        label: <span id="plugins-marketplace-tab">插件市场 ({unifiedCatalog.length})</span>,
        value: "marketplace" as const,
      },
      {
        icon: <FileStack aria-hidden="true" className="size-4 shrink-0" />,
        label: <span id="plugins-viewers-tab">默认打开方式</span>,
        value: "viewers" as const,
      },
    ],
    [installedRecords.length, unifiedCatalog.length],
  );

  async function handleInstallFromMarketplace(
    catalogId: string,
    applyContribution?: PluginThemeContribution,
  ): Promise<void> {
    setBusyPluginId(catalogId);
    setErrorMessage(null);
    try {
      const installed = await agentClient.installMarketplacePlugin({ catalogId });
      setPlugins((current) => [
        ...current.filter((entry) => entry.id !== installed.id),
        installed,
      ]);
      notifyPluginCatalogChanged();
      if (applyContribution !== undefined) {
        setThemeId(`${catalogId}:${applyContribution.id}`, applyContribution.baseAppearance);
      }
      showMessage({
        id: `plugin-installed:${installed.id}`,
        title: `已安装「${installed.name}」`,
        type: "success",
      });
    } catch (error) {
      setErrorMessage(getUserErrorMessage(error, "安装市场插件失败"));
    } finally {
      setBusyPluginId(null);
    }
  }

  async function handleToggleEnabled(pluginId: string, enabled: boolean): Promise<void> {
    setBusyPluginId(pluginId);
    setErrorMessage(null);
    try {
      const updated = await agentClient.setPluginEnabled({ enabled, pluginId });
      setPlugins((current) => current.map((entry) => (entry.id === pluginId ? updated : entry)));
      if (!enabled && themeId !== null && themeId.startsWith(`${pluginId}:`)) {
        setThemeMode(themeMode, { clearTheme: true });
      }
      notifyPluginCatalogChanged();
    } catch (error) {
      setErrorMessage(getUserErrorMessage(error, "切换插件启停状态失败"));
    } finally {
      setBusyPluginId(null);
    }
  }

  async function handleTogglePermission(
    pluginId: string,
    permission: PluginPermission,
    granted: boolean,
  ): Promise<void> {
    const existing = plugins.find((entry) => entry.id === pluginId);
    if (existing === undefined) return;
    const currentGranted = new Set(existing.grantedPermissions ?? existing.requestedPermissions ?? []);
    if (granted) currentGranted.add(permission);
    else currentGranted.delete(permission);

    setBusyPluginId(pluginId);
    setErrorMessage(null);
    try {
      const updated = await agentClient.setPluginPermissions({
        grantedPermissions: [...currentGranted],
        pluginId,
      });
      setPlugins((current) => current.map((entry) => (entry.id === pluginId ? updated : entry)));
      if (permission === "themes" && !granted && themeId !== null && themeId.startsWith(`${pluginId}:`)) {
        setThemeMode(themeMode, { clearTheme: true });
      }
      notifyPluginCatalogChanged();
      showMessage({
        id: `plugin-permission:${pluginId}:${permission}`,
        title: `${granted ? "已授权" : "已撤销"}权限「${permission}」`,
        type: "success",
      });
    } catch (error) {
      setErrorMessage(getUserErrorMessage(error, "更新插件权限失败"));
    } finally {
      setBusyPluginId(null);
    }
  }

  async function uninstallById(pluginId: string, label: string): Promise<void> {
    setBusyPluginId(pluginId);
    setErrorMessage(null);
    try {
      await agentClient.uninstallPlugin({ pluginId });
      setPlugins((current) => current.filter((entry) => entry.id !== pluginId));
      if (themeId !== null && themeId.startsWith(`${pluginId}:`)) {
        setThemeMode(themeMode, { clearTheme: true });
      }
      notifyPluginCatalogChanged();
      const stillInMarketplace = marketplaceItems.some((item) => item.catalogId === pluginId);
      if (!stillInMarketplace) {
        setSelectedDetail((current) => (current?.pluginId === pluginId ? null : current));
      }
      showMessage({
        id: `plugin-uninstalled:${pluginId}`,
        title: `已卸载「${label}」`,
        type: "success",
      });
    } catch (error) {
      setErrorMessage(getUserErrorMessage(error, "卸载插件失败"));
    } finally {
      setBusyPluginId(null);
    }
  }

  async function handleReload(): Promise<void> {
    setReloading(true);
    setErrorMessage(null);
    try {
      const next = await agentClient.reloadPlugins();
      setPlugins(next);
      notifyPluginCatalogChanged();
    } catch (error) {
      setErrorMessage(getUserErrorMessage(error, "重新扫描插件目录失败"));
    } finally {
      setReloading(false);
    }
  }

  async function handleOpenDirectory(): Promise<void> {
    try {
      await agentClient.openPluginDirectory();
    } catch (error) {
      setErrorMessage(getUserErrorMessage(error, "无法打开插件目录"));
    }
  }

  function handleOpenConfig(section: SettingsSection): void {
    setSettingsSection(section);
  }

  function handleSelectPlugin(pluginId: string, section: PluginDetailSection = "overview"): void {
    setSelectedDetail({
      fromTab: activeTab === "marketplace" ? "marketplace" : "installed",
      initialSection: section,
      pluginId,
    });
  }

  function handleManualInstalled(entry: PluginCatalogEntry): void {
    setPlugins((current) => [...current.filter((item) => item.id !== entry.id), entry]);
    notifyPluginCatalogChanged();
    setSelectedDetail(null);
    setActiveTab("installed");
    showMessage({
      id: `plugin-installed:${entry.id}`,
      title: `已安装「${entry.name}」`,
      type: "success",
    });
  }

  return (
    <SettingsSectionHeader
      action={
        <Button
          size="sm"
          type="button"
          variant="outline"
          onClick={() => setInstallDialogOpen(true)}
        >
          <Plus aria-hidden="true" className="mr-1 size-4 shrink-0" />
          手动安装
        </Button>
      }
      eyebrow="管理内置核心能力（Office 文档、浏览器、桌面控制）与扩展插件，在插件市场统一查看、安装并配置。"
      title="插件"
    >
      {loading ? (
        <SettingsLoadingView variant="grid" label="正在加载插件目录…" />
      ) : selectedRecord !== null && selectedDetail !== null ? (
        <div key={`detail:${selectedRecord.id}`} className="settings-content-reveal min-w-0">
          <PluginDetailView
            activeThemeId={themeId}
            agentClient={agentClient}
            busy={busyPluginId === selectedRecord.id}
            fromTab={selectedDetail.fromTab}
            initialSection={selectedDetail.initialSection}
            record={selectedRecord}
            reloading={reloading}
            onApplyTheme={(fullId, base) => setThemeId(fullId, base)}
            onBack={() => setSelectedDetail(null)}
            onInstall={(catalogId) => void handleInstallFromMarketplace(catalogId)}
            onInstallAndApplyTheme={(item, theme) =>
              void handleInstallFromMarketplace(item.catalogId, theme)
            }
            onOpenConfig={handleOpenConfig}
            onOpenDirectory={() => void handleOpenDirectory()}
            onReload={() => void handleReload()}
            onResetDefaultTheme={(mode) => setThemeMode(mode, { clearTheme: true })}
            onToggleEnabled={(pluginId, enabled) => void handleToggleEnabled(pluginId, enabled)}
            onTogglePermission={(pluginId, permission, granted) =>
              void handleTogglePermission(pluginId, permission, granted)
            }
            onUninstall={(plugin) => void uninstallById(plugin.id, plugin.name)}
          />
        </div>
      ) : (
        <div key={`tab:${activeTab}`} className="settings-content-reveal grid gap-4" id="plugins-settings-heading">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <Segmented
              ariaLabel="切换插件视图"
              options={tabOptions}
              size="md"
              value={activeTab}
              onChange={setActiveTab}
            />
            <span className="text-[length:var(--app-font-size-caption)] text-[var(--app-muted-foreground)]">
              共 {unifiedCatalog.length} 个插件 · 已安装 {installedRecords.length}（含{" "}
              {builtinCount} 项内置）
            </span>
          </div>

          {activeTab === "viewers" ? <DefaultFileViewers /> : activeTab === "installed" ? (
            <PluginInstalledView
              activeThemeId={themeId}
              busyPluginId={busyPluginId}
              records={installedRecords}
              reloading={reloading}
              onOpenDirectory={() => void handleOpenDirectory()}
              onOpenMarketplace={() => setActiveTab("marketplace")}
              onReload={() => void handleReload()}
              onSelectPlugin={handleSelectPlugin}
              onToggleEnabled={(pluginId, enabled) => void handleToggleEnabled(pluginId, enabled)}
              onUninstall={(plugin) => void uninstallById(plugin.id, plugin.name)}
            />
          ) : (
            <PluginMarketplaceView
              activeThemeId={themeId}
              busyPluginId={busyPluginId}
              records={unifiedCatalog}
              onApplyTheme={(fullId, base) => setThemeId(fullId, base)}
              onInstall={(catalogId) => void handleInstallFromMarketplace(catalogId)}
              onInstallAndApplyTheme={(item, theme) =>
                void handleInstallFromMarketplace(item.catalogId, theme)
              }
              onSelectPlugin={handleSelectPlugin}
              onToggleEnabled={(pluginId, enabled) => void handleToggleEnabled(pluginId, enabled)}
            />
          )}
        </div>
      )}

      <PluginInstallDialog
        agentClient={agentClient}
        open={installDialogOpen}
        onInstalled={handleManualInstalled}
        onOpenChange={setInstallDialogOpen}
      />
    </SettingsSectionHeader>
  );
}
