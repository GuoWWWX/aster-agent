import { useCallback, useEffect, useState, type ReactElement } from "react";
import type { CompanionProfile, MemoryStateSnapshot } from "@agent/protocol";
import { LoadingState } from "@agent/ui";
import type { AgentClient } from "@agent/client";
import { useErrorMessageToast } from "../../shared/ui/use-error-message-toast.js";
import { useWorkbenchUiStore } from "../../stores/workbench-ui-store.js";
import { MemoryEntriesPanel } from "../settings/memory/memory-entries-panel.js";

export function CompanionMemoryTab({
  agentClient,
  companion,
  onNavigateSettings,
}: {
  agentClient: AgentClient;
  companion: CompanionProfile;
  onNavigateSettings: () => void;
}): ReactElement {
  const [snapshot, setSnapshot] = useState<MemoryStateSnapshot | null>(null);
  const [errorText, setErrorText] = useState<string | null>(null);
  const clearError = useCallback(() => setErrorText(null), []);
  useErrorMessageToast(errorText, clearError, "companion-memory");

  useEffect(() => {
    let disposed = false;
    void agentClient
      .getMemoryState()
      .then((next) => {
        if (!disposed) setSnapshot(next);
      })
      .catch((error) => {
        if (!disposed) setErrorText(error instanceof Error ? error.message : "读取助手记忆失败。");
      });
    const unsubscribe = agentClient.onMemoryStateChanged((next) => {
      if (!disposed) setSnapshot(next);
    });
    return () => {
      disposed = true;
      unsubscribe();
    };
  }, [agentClient]);

  return (
    <div className="flex flex-col gap-3">
      <div className="flex items-center justify-between gap-2 text-[12px] text-[var(--app-muted-foreground)]">
        <span>仅管理「{companion.name}」的独立 Markdown 长期记忆。</span>
        <button
          className="text-[var(--app-accent)] hover:underline"
          type="button"
          onClick={() => {
            onNavigateSettings();
            useWorkbenchUiStore.getState().setActiveActivity("settings");
            useWorkbenchUiStore.getState().setSettingsSection("memory");
          }}
        >
          前往个性化与记忆设置
        </button>
      </div>
      {snapshot === null ? (
        <LoadingState label="正在加载助手记忆…" />
      ) : (
        <MemoryEntriesPanel
          agentClient={agentClient}
          fixedScope={{ companionId: companion.id, label: companion.name, scope: "companion" }}
          snapshot={snapshot}
          onError={setErrorText}
        />
      )}
    </div>
  );
}
