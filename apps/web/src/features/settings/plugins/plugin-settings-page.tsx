import type {
  PluginCatalogEntry,
  PluginMarketplaceItem,
  PluginThemeContribution,
} from "@agent/protocol";
import { Button, LoadingState, Segmented, showMessage } from "@agent/ui";
import { PackageCheck, Plus, Store } from "lucide-react";
import { useCallback, useEffect, useMemo, useState, type ReactElement } from "react";
import { getUserErrorMessage, type AgentClient } from "../../../runtime/index.js";
import { useErrorMessageToast } from "../../../shared/ui/use-error-message-toast.js";
import { type SettingsSection, useWorkbenchUiStore } from "../../../stores/workbench-ui-store.js";
import {
  ThemeDetailDialog,
  type ThemeDetailTarget,
} from "../appearance/theme-detail-dialog.js";
import { SettingsSectionHeader } from "../components/settings-section-header.js";
import { PluginInstallDialog } from "./plugin-install-dialog.js";
import { PluginInstalledView } from "./plugin-installed-view.js";
import { PluginMarketplaceView } from "./plugin-marketplace-view.js";

type PluginCenterTab = "installed" | "marketplace";

export function PluginSettings({ agentClient }: { agentClient: AgentClient }): ReactElement {
  const notifyPluginCatalogChanged = useWorkbenchUiStore(
    (state) => state.notifyPluginCatalogChanged,
  );
  const setSettingsSection = useWorkbenchUiStore((state) => state.setSettingsSection);
  const themeId = useWorkbenchUiStore((state) => state.themeId);
  const themeMode = useWorkbenchUiStore((state) => state.themeMode);
  const setThemeId = useWorkbenchUiStore((state) => state.setThemeId);
  const setThemeMode = useWorkbenchUiStore((state) => state.setThemeMode);

  const [activeTab, setActiveTab] = useState<PluginCenterTab>("installed");
  const [plugins, setPlugins] = useState<PluginCatalogEntry[]>([]);
  const [marketplaceItems, setMarketplaceItems] = useState<PluginMarketplaceItem[]>([]);
  const [loading, setLoading] = useState(true);
  const [reloading, setReloading] = useState(false);
  const [busyPluginId, setBusyPluginId] = useState<string | null>(null);
  const [installDialogOpen, setInstallDialogOpen] = useState(false);
  const [detailTarget, setDetailTarget] = useState<ThemeDetailTarget | null>(null);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);
  const clearError = useCallback(() => {
    setErrorMessage(null);
  }, []);

  useErrorMessageToast(errorMessage, clearError, "plugin-settings");

  useEffect(() => {
    let cancelled = false;
    void Promise.all([agentClient.listPlugins(), agentClient.listMarketplacePlugins()]).then(
      ([installedEntries, catalogItems]) => {
        if (cancelled) return;
        setPlugins(installedEntries);
        setMarketplaceItems(catalogItems);
        setLoading(false);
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

  const installedMap = useMemo(
    () => new Map(plugins.map((plugin) => [plugin.id, plugin])),
    [plugins],
  );
  const builtinCount = useMemo(
    () => plugins.filter((plugin) => plugin.trustTier === "builtin").length,
    [plugins],
  );
  const extensionCount = plugins.length - builtinCount;

  const tabOptions = useMemo(
    () => [
      {
        icon: <PackageCheck aria-hidden="true" className="size-4 shrink-0" />,
        label: <span id="plugins-installed-tab">已安装 ({plugins.length})</span>,
        value: "installed" as const,
      },
      {
        icon: <Store aria-hidden="true" className="size-4 shrink-0" />,
        label: <span id="plugins-marketplace-tab">插件市场</span>,
        value: "marketplace" as const,
      },
    ],
    [plugins.length],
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
        setDetailTarget(null);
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
        setThemeMode(themeMode);
      }
      notifyPluginCatalogChanged();
    } catch (error) {
      setErrorMessage(getUserErrorMessage(error, "切换插件启停状态失败"));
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
        setThemeMode(themeMode);
      }
      notifyPluginCatalogChanged();
      setDetailTarget(null);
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

  function handleManualInstalled(entry: PluginCatalogEntry): void {
    setPlugins((current) => [...current.filter((item) => item.id !== entry.id), entry]);
    notifyPluginCatalogChanged();
    setActiveTab("installed");
    showMessage({
      id: `plugin-installed:${entry.id}`,
      title: `已安装「${entry.name}」`,
      type: "success",
    });
  }

  function handlePreviewMarketplaceTheme(
    item: PluginMarketplaceItem,
    theme: PluginThemeContribution,
    installedEntry: PluginCatalogEntry | undefined,
  ): void {
    const fullThemeId = `${item.catalogId}:${theme.id}`;
    setDetailTarget({
      installedEntry,
      isActive: themeId === fullThemeId,
      item,
      kind: "marketplace",
      theme,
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
      eyebrow="管理内置核心能力（Office 文档、浏览器、桌面控制）与扩展插件，在插件市场浏览并一键安装外观主题、技能、MCP 与工作流。"
      title="插件"
    >
      <div className="grid gap-4" id="plugins-settings-heading">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <Segmented
            ariaLabel="切换插件视图"
            options={tabOptions}
            size="md"
            value={activeTab}
            onChange={setActiveTab}
          />
          <span className="text-[length:var(--app-font-size-caption)] text-[var(--app-muted-foreground)]">
            {builtinCount} 项核心功能 · {extensionCount} 个扩展插件 · 市场共 {marketplaceItems.length} 个精选扩展
          </span>
        </div>

        {loading ? (
          <LoadingState label="正在加载插件目录…" />
        ) : activeTab === "installed" ? (
          <PluginInstalledView
            busyPluginId={busyPluginId}
            plugins={plugins}
            reloading={reloading}
            onOpenConfig={handleOpenConfig}
            onOpenDirectory={() => void handleOpenDirectory()}
            onOpenMarketplace={() => setActiveTab("marketplace")}
            onReload={() => void handleReload()}
            onToggleEnabled={(pluginId, enabled) => void handleToggleEnabled(pluginId, enabled)}
            onUninstall={(plugin) => void uninstallById(plugin.id, plugin.name)}
          />
        ) : (
          <PluginMarketplaceView
            activeThemeId={themeId}
            busyPluginId={busyPluginId}
            installedMap={installedMap}
            items={marketplaceItems}
            onApplyTheme={(fullId, base) => setThemeId(fullId, base)}
            onInstall={(catalogId) => void handleInstallFromMarketplace(catalogId)}
            onInstallAndApplyTheme={(item, theme) =>
              void handleInstallFromMarketplace(item.catalogId, theme)
            }
            onOpenConfig={handleOpenConfig}
            onPreviewTheme={handlePreviewMarketplaceTheme}
            onToggleEnabled={(pluginId, enabled) => void handleToggleEnabled(pluginId, enabled)}
          />
        )}
      </div>

      <ThemeDetailDialog
        busy={busyPluginId !== null}
        target={detailTarget}
        onApply={(nextId, base) => {
          setThemeId(nextId, base);
          setDetailTarget(null);
        }}
        onInstallAndApply={(item, theme) => void handleInstallFromMarketplace(item.catalogId, theme)}
        onInstallOnly={(catalogId) => void handleInstallFromMarketplace(catalogId)}
        onOpenChange={(open) => {
          if (!open) setDetailTarget(null);
        }}
        onUninstall={(pluginId) => {
          const matched = installedMap.get(pluginId);
          void uninstallById(pluginId, matched?.name ?? pluginId);
        }}
      />

      <PluginInstallDialog
        agentClient={agentClient}
        open={installDialogOpen}
        onInstalled={handleManualInstalled}
        onOpenChange={setInstallDialogOpen}
      />
    </SettingsSectionHeader>
  );
}
