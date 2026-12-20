import { useMemo, useState } from "react";
import type { ConfigurationWorkspaceTarget } from "../../../stores/workbench-ui-store.js";

export function useFileTreePreference(projectId: string | null, configuration: ConfigurationWorkspaceTarget | null) {
  const key = configuration
    ? "configuration:" + configuration.kind + ":" + configuration.configurationId
    : projectId ? "aster.file-tree.expanded:" + projectId : null;
  const [choices, setChoices] = useState<Record<string, boolean>>({});
  const isConfiguration = configuration !== null;
  const stored = useMemo(() => {
    if (isConfiguration) return true;
    if (!key) return false;
    try { return localStorage.getItem(key) === "1"; } catch { return false; }
  }, [key, isConfiguration]);
  const expanded = key ? choices[key] ?? stored : stored;

  function setIsTreeCollapsed(collapsed: boolean) {
    if (!key) return;
    setChoices(previous => ({ ...previous, [key]: !collapsed }));
    if (isConfiguration) return;
    try {
      if (collapsed) localStorage.removeItem(key);
      else localStorage.setItem(key, "1");
    } catch { /* Retain this session's choice when persistence is unavailable. */ }
  }

  return { isTreeCollapsed: !expanded, setIsTreeCollapsed };
}
