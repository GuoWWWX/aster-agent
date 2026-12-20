import { SettingsLoadingView } from "../components/settings-loading-view.js";
import { SettingsSectionHeader } from "../components/settings-section-header.js";
import { getSettingsSnapshot, patchSettingsSnapshot } from "../settings-snapshot-cache.js";
import { useCallback, useEffect, useState, type ReactElement } from "react";
import { type AgentClient } from "@agent/client";
import { useErrorMessageToast } from "../../../shared/ui/use-error-message-toast.js";
import { GlobalDefaultsSettings, GlobalDefaultModelPicker } from "./context-compression-settings.js";
import { useModelSettingsController } from "./use-model-settings-controller.js";
import { ModelProviderDirectory } from "./model-provider-directory.js";
import { ModelProviderConfiguration } from "./model-provider-configuration.js";
import { ProviderModelList } from "./provider-model-list.js";
import { ModelConnectionTestDialog } from "./model-connection-test-dialog.js";
import { ProviderAuthenticationSettings } from "./provider-authentication-settings.js";
import { ModelAccountSelector } from "./model-account-selector.js";

export function ModelsSettings({ agentClient }: { agentClient: AgentClient }): ReactElement {
  const controller = useModelSettingsController({ agentClient });
  const {
    globalContextCompression,
    isDefaultModelSaving,
    deletingProviderId,
    operationError,
    setOperationError,
    status,
    handleGlobalContextCompressionChange,
    setDefaultModel,
  } = controller;
  const [loadFailed, setLoadFailed] = useState(false);
  const clearOperationError = useCallback(() => {
    if (status === null) setLoadFailed(true);
    setOperationError(null);
  }, [setOperationError, status]);
  useErrorMessageToast(operationError, clearOperationError, "model-settings");

  useEffect(() => {
    if (status !== null || getSettingsSnapshot(agentClient).contextCompression !== undefined) {
      return undefined;
    }
    let disposed = false;
    void agentClient.getContextCompressionConfiguration().then(
      (configuration) => {
        if (disposed) return;
        patchSettingsSnapshot(agentClient, { contextCompression: configuration });
        handleGlobalContextCompressionChange(configuration);
      },
      () => undefined,
    );
    return () => {
      disposed = true;
    };
  }, [agentClient, handleGlobalContextCompressionChange, status]);

  const isColdLoading = status === null && operationError === null && !loadFailed;

  return (
    <SettingsSectionHeader
      bodyClassName="settings-section__body--models"
      eyebrow="模型协议 · 供应商"
      title="模型配置"
    >
      {isColdLoading ? (
        <SettingsLoadingView variant="split" label="正在读取模型配置…" />
      ) : (
        <div className="settings-provider-manager settings-content-reveal">
        <ModelProviderDirectory controller={controller} />

        <div className="settings-provider-editor" inert={deletingProviderId !== null}>
          <GlobalDefaultsSettings
            agentClient={agentClient}
            onContextCompressionChange={handleGlobalContextCompressionChange}
            defaultModelPicker={
              <GlobalDefaultModelPicker
                defaultContextCompression={globalContextCompression}
                disabled={isDefaultModelSaving}
                models={status?.models ?? []}
                selectedModelId={status?.modelId ?? null}
                selectedProviderId={status?.providerId ?? null}
                onSelect={(model) => void setDefaultModel(model)}
              />
            }
          />
          <div className="settings-provider-editor__body">
            <ProviderAuthenticationSettings
              key={controller.selectedProviderId ?? "new"}
              initialMode={controller.activeProvider?.authentication === undefined ? "api-key" : "account"}
              onApiKeyMode={() => {
                if (controller.activeProvider?.authentication !== undefined) controller.createProvider();
              }}
              apiKey={<ModelProviderConfiguration controller={controller} />}
              account={<ModelAccountSelector agentClient={agentClient} selectedProviderId={controller.selectedProviderId} onModelsChanged={controller.applyAccountStatus} />}
            />

            <ProviderModelList controller={controller} />

            <ModelConnectionTestDialog controller={controller} />
          </div>
        </div>
        </div>
      )}
    </SettingsSectionHeader>
  );
}
