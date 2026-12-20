import { useCallback, useEffect, useRef, useState } from "react";
import { type IntegrationConfiguration, integrationConfigurationSchema } from "@agent/protocol";
import { type AgentClient } from "@agent/client";
import { useQueuedAutoSave } from "../use-queued-auto-save.js";
import { errorMessage } from "../configuration-state.js";
import { getSettingsSnapshot, patchSettingsSnapshot } from "../settings-snapshot-cache.js";

const EMPTY_INTEGRATION_CONFIGURATION: IntegrationConfiguration = {
  mcpServers: [],
  skillDirectories: [],
  skills: [],
  version: 1,
};

export function useIntegrationConfiguration(agentClient: AgentClient) {
  const cached = getSettingsSnapshot(agentClient).integrationConfiguration;
  const [configuration, setConfiguration] = useState<IntegrationConfiguration | null>(
    () => cached ?? null,
  );
  const [error, setError] = useState<string | null>(null);
  const [hasLoadError, setHasLoadError] = useState(false);
  const [saveRevision, setSaveRevision] = useState(0);
  const latestSaveRevisionRef = useRef(0);

  useEffect(() => {
    let active = true;
    void agentClient.getIntegrationConfiguration().then(
      (value) => {
        patchSettingsSnapshot(agentClient, { integrationConfiguration: value });
        if (active) setHasLoadError(false);
        if (active && latestSaveRevisionRef.current === 0) setConfiguration(value);
      },
      (reason: unknown) => {
        if (active) {
          setHasLoadError(true);
          setError(errorMessage(reason));
        }
      },
    );
    return () => {
      active = false;
    };
  }, [agentClient]);

  const update = useCallback((next: IntegrationConfiguration): void => {
    setError(null);
    setHasLoadError(false);
    setConfiguration(next);
    latestSaveRevisionRef.current += 1;
    setSaveRevision(latestSaveRevisionRef.current);
  }, []);

  const reload = useCallback(async (): Promise<IntegrationConfiguration | null> => {
    try {
      const next = await agentClient.getIntegrationConfiguration();
      patchSettingsSnapshot(agentClient, { integrationConfiguration: next });
      setConfiguration(next);
      setHasLoadError(false);
      setError(null);
      return next;
    } catch (reason) {
      setHasLoadError(true);
      setError(errorMessage(reason));
      return null;
    }
  }, [agentClient]);

  const autoSave = useQueuedAutoSave({
    revision: saveRevision,
    save: (next: IntegrationConfiguration) => agentClient.saveIntegrationConfiguration(next),
    validate: (next: IntegrationConfiguration) => {
      const parsed = integrationConfigurationSchema.safeParse(next);
      return parsed.success ? parsed.data : null;
    },
    value: configuration ?? EMPTY_INTEGRATION_CONFIGURATION,
    onError: (reason) => setError(errorMessage(reason)),
    onSaved: (saved, revision) => {
      patchSettingsSnapshot(agentClient, { integrationConfiguration: saved });
      if (revision === latestSaveRevisionRef.current) setConfiguration(saved);
    },
  });

  return {
    autoSaveState: autoSave.state,
    configuration,
    error,
    flush: autoSave.flush,
    hasLoadError,
    reload,
    setError,
    update,
  };
}
