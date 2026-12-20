import type { PluginConfigValues, PluginDetail } from "@agent/protocol";
import { Badge, Button } from "@agent/ui";
import { FolderOpen, Palette, RefreshCw, SlidersHorizontal } from "lucide-react";
import type { ReactElement } from "react";
import type { AgentClient } from "@agent/client";
import type { SettingsSection } from "../../../stores/workbench-ui-store.js";
import { BrowserSettings } from "../browser/browser-settings-page.js";
import {
  SettingsCategoryHeading,
  SettingsConfigurationCard,
  SettingsConfigurationGroup,
} from "../components/settings-configuration-card.js";
import { ComputerUseSettings } from "../computer-use-settings.js";
import { TerminalSettings } from "../terminal/terminal-settings-page.js";
import {
  formatContributionSummary,
  type UnifiedPluginRecord,
} from "./plugin-catalog-model.js";
import { PluginConfigForm } from "./plugin-config-form.js";

function DisabledNoticeCard({ message }: { message: string }): ReactElement {
  return (
    <SettingsConfigurationCard className="px-4 py-3 text-[length:var(--app-font-size-control)] text-[var(--app-muted-foreground)]">
      {message}
    </SettingsConfigurationCard>
  );
}

/**
 * Renders configuration directly under the Plugin Detail header ONLY when the plugin
 * exposes configurable parameters, embedded settings, theme switching, or resource links.
 */
export function PluginDetailConfigSection({
  activeThemeId,
  agentClient,
  busy,
  detail,
  onApplyTheme,
  onOpenConfig,
  onOpenDirectory,
  onReload,
  onResetDefaultTheme,
  onSaveConfig,
  record,
  reloading,
  savingConfig,
}: {
  activeThemeId: string | null;
  agentClient: AgentClient;
  busy: boolean;
  detail: PluginDetail | null;
  onApplyTheme: (fullThemeId: string, baseAppearance: "light" | "dark") => void;
  onOpenConfig: (section: SettingsSection) => void;
  onOpenDirectory: () => void;
  onReload: () => void;
  onResetDefaultTheme: (mode: "light" | "dark") => void;
  onSaveConfig: (nextConfig: PluginConfigValues) => Promise<void>;
  record: UnifiedPluginRecord;
  reloading: boolean;
  savingConfig: boolean;
}): ReactElement | null {
  if (record.id === "builtin.browser") {
    return (
      <section id="plugin-detail-config" aria-label="插件配置" className="grid min-w-0 gap-3">
        <SettingsCategoryHeading className="mb-0" icon={SlidersHorizontal}>
          插件配置
        </SettingsCategoryHeading>
        {!record.enabled ? (
          <DisabledNoticeCard message="当前插件已停用，以下浏览器配置仍可编辑并保留，重新启用后生效。" />
        ) : null}
        <BrowserSettings agentClient={agentClient} embedded />
      </section>
    );
  }

  if (record.id === "builtin.computer-use") {
    return (
      <section id="plugin-detail-config" aria-label="插件配置" className="grid min-w-0 gap-3">
        <SettingsCategoryHeading className="mb-0" icon={SlidersHorizontal}>
          插件配置
        </SettingsCategoryHeading>
        {!record.enabled ? (
          <DisabledNoticeCard message="当前插件已停用，以下电脑控制配置仍可编辑并保留，重新启用后生效。" />
        ) : null}
        <ComputerUseSettings agentClient={agentClient} embedded />
      </section>
    );
  }

  if (record.id === "builtin.terminal") {
    return (
      <section id="plugin-detail-config" aria-label="插件配置" className="grid min-w-0 gap-3">
        <SettingsCategoryHeading className="mb-0" icon={SlidersHorizontal}>
          插件配置
        </SettingsCategoryHeading>
        {!record.enabled ? (
          <DisabledNoticeCard message="当前插件已停用，以下终端配置仍可编辑并保留，重新启用后生效。" />
        ) : null}
        <TerminalSettings agentClient={agentClient} embedded />
      </section>
    );
  }

  const configSchema = detail?.configSchema ?? [];
  const hasSchemaForm = record.isInstalled && configSchema.length > 0;
  const hasThemes = record.themes.length > 0;
  const hasResourceManagement = record.skillCount > 0 || record.mcpCount > 0 || record.templateCount > 0;

  if (!hasSchemaForm && !hasThemes && !hasResourceManagement) {
    return null;
  }

  const hasActivePluginTheme = activeThemeId !== null && activeThemeId.startsWith(`${record.id}:`);
  const summary = formatContributionSummary(record);

  return (
    <section id="plugin-detail-config" aria-label="插件配置" className="grid min-w-0 gap-4">
      {hasSchemaForm ? (
        <PluginConfigForm
          key={record.id}
          disabledNotice={
            !record.enabled
              ? "当前插件已停用，参数仍可预先修改保存，启用插件后将立即生效。"
              : undefined
          }
          schema={configSchema}
          saving={savingConfig}
          values={detail?.configValues ?? {}}
          onSave={onSaveConfig}
        />
      ) : null}

      {hasThemes ? (
        <SettingsConfigurationGroup cardClassName="p-0" icon={Palette} title="主题外观配置">
          {!record.isInstalled ? (
            <div className="px-[18px] py-4 text-[length:var(--app-font-size-control)] text-[var(--app-muted-foreground)]">
              点击上方「安装并应用」或「仅安装」后，即可在此实时切换应用此主题。
            </div>
          ) : !record.enabled ? (
            <div className="px-[18px] py-4 text-[length:var(--app-font-size-control)] text-[var(--app-muted-foreground)]">
              请先开启上方插件开关，启用后即可直接应用此主题。
            </div>
          ) : (
            <div className="divide-y divide-[var(--settings-row-divider,var(--app-border))]">
              {record.themes.map((theme) => {
                const fullThemeId = `${record.id}:${theme.id}`;
                const isThemeActive = activeThemeId === fullThemeId;
                return (
                  <div
                    key={theme.id}
                    className="flex flex-wrap items-center justify-between gap-3 px-[18px] py-3.5"
                  >
                    <div className="min-w-0 flex-1">
                      <div className="flex flex-wrap items-center gap-2">
                        <span className="text-[length:var(--app-font-size-body)] font-medium text-[var(--app-foreground)]">
                          {theme.name}
                        </span>
                        <Badge tone="neutral">
                          {theme.baseAppearance === "dark" ? "深色主题" : "浅色主题"}
                        </Badge>
                      </div>
                      {theme.description ? (
                        <p className="m-0 mt-1 text-[length:var(--app-font-size-control)] text-[var(--app-muted-foreground)]">
                          {theme.description}
                        </p>
                      ) : null}
                    </div>
                    <Button
                      disabled={isThemeActive || busy}
                      size="sm"
                      type="button"
                      variant={isThemeActive ? "outline" : "default"}
                      onClick={() => onApplyTheme(fullThemeId, theme.baseAppearance)}
                    >
                      {isThemeActive ? "当前使用中" : "立即应用"}
                    </Button>
                  </div>
                );
              })}

              <div className="flex flex-wrap items-center justify-between gap-2 px-[18px] py-3">
                <div className="flex flex-wrap items-center gap-2">
                  {hasActivePluginTheme ? (
                    <>
                      <Button
                        disabled={busy}
                        size="sm"
                        type="button"
                        variant="outline"
                        onClick={() => onResetDefaultTheme("light")}
                      >
                        恢复默认浅色
                      </Button>
                      <Button
                        disabled={busy}
                        size="sm"
                        type="button"
                        variant="outline"
                        onClick={() => onResetDefaultTheme("dark")}
                      >
                        恢复默认深色
                      </Button>
                    </>
                  ) : null}
                </div>
                <Button
                  size="sm"
                  type="button"
                  variant="ghost"
                  onClick={() => onOpenConfig("appearance")}
                >
                  前往外观设置
                </Button>
              </div>
            </div>
          )}
        </SettingsConfigurationGroup>
      ) : null}

      {hasResourceManagement ? (
        <SettingsConfigurationGroup
          cardClassName="grid gap-3"
          icon={SlidersHorizontal}
          title="插件配置与资源管理"
        >
          {!record.isInstalled ? (
            <p className="m-0 text-[length:var(--app-font-size-control)] leading-relaxed text-[var(--app-muted-foreground)]">
              安装后将自动注册{summary.length > 0 ? `（${summary.join(" · ")}）` : "插件贡献资源"}
              ，并立即解锁启用开关与管理入口。
            </p>
          ) : (
            <>
              <p className="m-0 text-[length:var(--app-font-size-control)] text-[var(--app-muted-foreground)]">
                当前状态：
                {record.enabled
                  ? "已启用，贡献的技能 / MCP 已自动接入工作台"
                  : "已停用，贡献的技能 / MCP 暂不生效"}
              </p>
              <div className="flex flex-wrap items-center gap-2">
                <Button size="sm" type="button" variant="outline" onClick={onOpenDirectory}>
                  <FolderOpen aria-hidden="true" className="mr-1 size-4 shrink-0" />
                  打开插件目录
                </Button>
                <Button
                  disabled={reloading}
                  size="sm"
                  type="button"
                  variant="outline"
                  onClick={onReload}
                >
                  <RefreshCw
                    aria-hidden="true"
                    className={`mr-1 size-4 shrink-0 ${reloading ? "animate-spin" : ""}`}
                  />
                  重新扫描
                </Button>
                {record.skillCount > 0 ? (
                  <Button
                    size="sm"
                    type="button"
                    variant="outline"
                    onClick={() => onOpenConfig("skills")}
                  >
                    前往 Skill 管理
                  </Button>
                ) : null}
                {record.mcpCount > 0 ? (
                  <Button
                    size="sm"
                    type="button"
                    variant="outline"
                    onClick={() => onOpenConfig("mcp")}
                  >
                    前往 MCP 管理
                  </Button>
                ) : null}
              </div>
            </>
          )}
        </SettingsConfigurationGroup>
      ) : null}
    </section>
  );
}
