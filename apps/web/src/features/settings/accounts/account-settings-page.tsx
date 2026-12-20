import { ArrowRight, Compass } from "lucide-react";
import type { ReactElement } from "react";
import type { AgentClient } from "@agent/client";
import { rememberModelStatus } from "@agent/client";
import { useWorkbenchUiStore } from "../../../stores/workbench-ui-store.js";
import { SettingsConfigurationGroup } from "../components/settings-configuration-card.js";
import { SettingsSectionHeader } from "../components/settings-section-header.js";
import { ProviderLogo } from "../provider-logo.js";
import { ProviderAccountsPanel } from "./provider-accounts-panel.js";

export function AccountSettings({ agentClient }: { agentClient: AgentClient }): ReactElement {
  const openModelSettings = (): void => {
    useWorkbenchUiStore.getState().setSettingsSection("models");
  };

  return (
    <SettingsSectionHeader
      bodyClassName="settings-section__body--general"
      eyebrow="通过官方 OAuth 授权接入模型账号，免手动复制 API Key，支持多账号并行与一键同步模型"
      title="账号管理"
    >
      <div aria-label="授权账号管理" className="grid min-w-0 gap-[22px]">
        <ProviderAccountsPanel
          agentClient={agentClient}
          onModelsChanged={(status) => { rememberModelStatus(agentClient, status); }}
        />

        <SettingsConfigurationGroup cardClassName="p-0" icon={Compass} title="其他模型与订阅接入方式">
          <article className="settings-general-row">
            <div className="flex min-w-0 items-start gap-3">
              <div className="mt-0.5 flex shrink-0 items-center gap-1.5">
                <ProviderLogo icon="anthropic" providerName="Anthropic" size="small" />
                <ProviderLogo icon="google" providerName="Google Gemini" size="small" />
              </div>
              <div className="min-w-0">
                <h4>Anthropic Claude · Google Gemini</h4>
                <p>消费级月费订阅（Pro / Max / AI Pro）暂不支持第三方桌面端 OAuth 直连；可通过官方 API Key，或使用上方 OpenRouter 账号统一调用。</p>
              </div>
            </div>
            <button
              className="settings-secondary-button shrink-0"
              type="button"
              onClick={openModelSettings}
            >
              前往模型配置
              <ArrowRight aria-hidden="true" size={13} />
            </button>
          </article>

          <article className="settings-general-row">
            <div className="flex min-w-0 items-start gap-3">
              <div className="mt-0.5 flex shrink-0 items-center gap-1.5">
                <ProviderLogo icon="deepseek" providerName="DeepSeek" size="small" />
                <ProviderLogo icon="zhipu" providerName="智谱" size="small" />
                <ProviderLogo icon="moonshot" providerName="Kimi" size="small" />
                <ProviderLogo icon="qwen" providerName="通义千问" size="small" />
              </div>
              <div className="min-w-0">
                <h4>DeepSeek · 智谱 · Kimi · 通义千问等</h4>
                <p>网页会员与 API 计费分离，官方 API Key 与各平台 Coding Plan 密钥均可在「模型配置」中直接添加并自动发现模型。</p>
              </div>
            </div>
            <button
              className="settings-secondary-button shrink-0"
              type="button"
              onClick={openModelSettings}
            >
              前往模型配置
              <ArrowRight aria-hidden="true" size={13} />
            </button>
          </article>
        </SettingsConfigurationGroup>
      </div>
    </SettingsSectionHeader>
  );
}
