import { useCallback, useEffect, useState, type ReactElement } from "react";
import {
  DEFAULT_MEMORY_PERSONALIZATION_CONFIGURATION,
  type MemoryPersonalizationConfiguration,
  type MemorySettings,
  type MemoryStateSnapshot,
  type PersonalizationSettings,
} from "@agent/protocol";
import type { AgentClient } from "@agent/client";
import { useErrorMessageToast } from "../../../shared/ui/use-error-message-toast.js";
import { SettingsLoadingView } from "../components/settings-loading-view.js";
import { SettingsSaveButton } from "../components/settings-save-button.js";
import { SettingsSectionHeader } from "../components/settings-section-header.js";
import { getSettingsSnapshot, patchSettingsSnapshot } from "../settings-snapshot-cache.js";
import { MemoryControlsCard } from "./memory-controls-card.js";
import { MemoryEntriesPanel } from "./memory-entries-panel.js";
import { patchConfiguration } from "./memory-store-helpers.js";
import { PersonalizationStyleCard } from "./personalization-style-card.js";

/** Dedicated Settings section uniting response style, personalization, and Markdown long-term memory. */
export function MemorySettings({ agentClient }: { agentClient: AgentClient }): ReactElement {
  const [snapshot, setSnapshot] = useState<MemoryStateSnapshot | null>(
    () => getSettingsSnapshot(agentClient).memoryState ?? null,
  );
  const [saving, setSaving] = useState(false);
  const [nicknameDraft, setNicknameDraft] = useState<string | null>(null);
  const [occupationDraft, setOccupationDraft] = useState<string | null>(null);
  const [instructionsDraft, setInstructionsDraft] = useState<string | null>(null);
  const [errorText, setErrorText] = useState<string | null>(null);
  const clearError = useCallback(() => setErrorText(null), []);
  useErrorMessageToast(errorText, clearError, "memory-settings");

  useEffect(() => {
    let disposed = false;
    void agentClient
      .getMemoryState()
      .then((nextState) => {
        if (disposed) return;
        patchSettingsSnapshot(agentClient, { memoryState: nextState });
        setSnapshot(nextState);
      })
      .catch((error) => {
        if (!disposed) {
          setErrorText(error instanceof Error ? error.message : "读取个性化与记忆配置失败。");
        }
      });

    const unsubscribe = agentClient.onMemoryStateChanged((nextState) => {
      if (disposed) return;
      patchSettingsSnapshot(agentClient, { memoryState: nextState });
      setSnapshot(nextState);
    });

    return () => {
      disposed = true;
      unsubscribe();
    };
  }, [agentClient]);

  const savedPersonalization = snapshot?.configuration.personalization;
  const nickname = nicknameDraft ?? savedPersonalization?.userNickname ?? "";
  const occupation = occupationDraft ?? savedPersonalization?.userOccupation ?? "";
  const customInstructions = instructionsDraft ?? savedPersonalization?.customInstructions ?? "";
  const isPersonalizationTextDirty =
    savedPersonalization !== undefined
    && (
      nickname !== savedPersonalization.userNickname
      || occupation !== savedPersonalization.userOccupation
      || customInstructions !== savedPersonalization.customInstructions
    );

  async function saveConfig(nextConfig: MemoryPersonalizationConfiguration): Promise<boolean> {
    setSaving(true);
    try {
      const saved = await agentClient.saveMemoryConfiguration(nextConfig);
      setSnapshot((current) => {
        if (current === null) return null;
        const updated = { ...current, configuration: saved };
        patchSettingsSnapshot(agentClient, { memoryState: updated });
        return updated;
      });
      return true;
    } catch (error) {
      setErrorText(error instanceof Error ? error.message : "保存个性化与记忆配置失败。");
      return false;
    } finally {
      setSaving(false);
    }
  }

  async function handleSavePersonalization(patch: Partial<PersonalizationSettings>): Promise<void> {
    if (snapshot === null) return;
    await saveConfig(patchConfiguration(snapshot.configuration, { personalization: patch }));
  }

  async function handleSavePersonalizationText(): Promise<void> {
    if (snapshot === null || !isPersonalizationTextDirty) return;
    const saved = await saveConfig(
      patchConfiguration(snapshot.configuration, {
        personalization: {
          customInstructions,
          userNickname: nickname.trim(),
          userOccupation: occupation.trim(),
        },
      }),
    );
    if (saved) {
      setNicknameDraft(null);
      setOccupationDraft(null);
      setInstructionsDraft(null);
    }
  }

  async function handleResetPersonalization(): Promise<void> {
    if (snapshot === null) return;
    const saved = await saveConfig(
      patchConfiguration(snapshot.configuration, {
        personalization: DEFAULT_MEMORY_PERSONALIZATION_CONFIGURATION.personalization,
      }),
    );
    if (saved) {
      setNicknameDraft(null);
      setOccupationDraft(null);
      setInstructionsDraft(null);
    }
  }

  async function handleSaveMemory(patch: Partial<MemorySettings>): Promise<void> {
    if (snapshot === null) return;
    await saveConfig(patchConfiguration(snapshot.configuration, { memory: patch }));
  }

  async function handleOpenDirectory(): Promise<void> {
    try {
      await agentClient.openMemoryDirectory();
    } catch (error) {
      setErrorText(error instanceof Error ? error.message : "打开记忆目录失败。");
    }
  }

  return (
    <SettingsSectionHeader
      action={(
        <div className="settings-section-actions">
          <SettingsSaveButton
            dirty={isPersonalizationTextDirty}
            disabled={snapshot === null}
            saving={saving}
            onClick={() => void handleSavePersonalizationText()}
          />
        </div>
      )}
      eyebrow="统一管理回答风格、自定义指令与基于本地 Markdown 文档的长期记忆"
      title="个性化与记忆"
      bodyClassName="settings-section__body--general"
    >
      {snapshot === null ? (
        <SettingsLoadingView cardCount={3} label="正在加载个性化与记忆配置…" />
      ) : (
        <div className="settings-content-reveal grid min-w-0 content-start gap-[22px]">
          <PersonalizationStyleCard
            customInstructions={customInstructions}
            disabled={saving}
            isTextDirty={isPersonalizationTextDirty}
            personalization={snapshot.configuration.personalization}
            userNickname={nickname}
            userOccupation={occupation}
            onInstructionsChange={setInstructionsDraft}
            onNicknameChange={setNicknameDraft}
            onOccupationChange={setOccupationDraft}
            onResetDefault={handleResetPersonalization}
            onSave={handleSavePersonalization}
          />
          <MemoryControlsCard
            disabled={saving}
            memory={snapshot.configuration.memory}
            storageDirectory={snapshot.storageDirectory}
            onOpenDirectory={handleOpenDirectory}
            onSave={handleSaveMemory}
          />
          <MemoryEntriesPanel
            agentClient={agentClient}
            snapshot={snapshot}
            onError={setErrorText}
          />
        </div>
      )}
    </SettingsSectionHeader>
  );
}
