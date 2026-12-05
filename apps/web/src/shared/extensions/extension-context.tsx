import type { PluginCatalogEntry, PluginCommandSlot } from "@agent/protocol";
import {
  createContext,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
  useSyncExternalStore,
  type ReactElement,
  type ReactNode,
} from "react";
import { BUILTIN_OFFICE_EXTENSION } from "../../features/workspace/office-viewer/office-extension.js";
import type { AgentClient } from "../../runtime/index.js";
import { useWorkbenchUiStore } from "../../stores/workbench-ui-store.js";
import {
  WorkbenchExtensionRegistry,
  createDefaultExtensionRegistry,
  listCommandsForSnapshot,
  resolveFileViewerForSnapshot,
  resolveThemeForSnapshot,
  resolveToolRendererForSnapshot,
} from "./extension-registry.js";
import type {
  CommandExtension,
  ExtensionSnapshot,
  FileViewerExtension,
  ThemeExtension,
  ToolRendererExtension,
  WorkbenchExtension,
  WorkspaceTabExtension,
} from "./types.js";

const FALLBACK_REGISTRY = createDefaultExtensionRegistry();
const ExtensionRegistryContext = createContext<WorkbenchExtensionRegistry>(FALLBACK_REGISTRY);

function toPluginWorkbenchExtension(plugin: PluginCatalogEntry): WorkbenchExtension | null {
  if (!plugin.enabled) return null;
  const themes = plugin.themes ?? [];
  if (themes.length === 0) return null;
  const trustTier = plugin.trustTier ?? "local";
  return {
    id: `plugin:${plugin.id}`,
    name: plugin.name,
    themes: themes.map((theme) => ({
      ...theme,
      id: `${plugin.id}:${theme.id}`,
      pluginId: plugin.id,
      pluginName: plugin.name,
      trustTier,
    })),
    trustTier,
    version: plugin.version,
  };
}

export function ExtensionRegistryProvider({
  agentClient,
  children,
  registry,
}: {
  agentClient?: AgentClient | undefined;
  children: ReactNode;
  registry?: WorkbenchExtensionRegistry | undefined;
}): ReactElement {
  const [defaultRegistry] = useState(createDefaultExtensionRegistry);
  const activeRegistry = registry ?? defaultRegistry;
  const pluginCatalogRevision = useWorkbenchUiStore((state) => state.pluginCatalogRevision);
  const syncedExtensionIdsRef = useRef<Set<string>>(new Set());

  useEffect(() => {
    if (agentClient === undefined) return;
    let cancelled = false;

    void agentClient.listPlugins().then((entries) => {
      if (cancelled) return;
      const nextExtensions = new Map<string, WorkbenchExtension>();
      for (const entry of entries) {
        const mapped = toPluginWorkbenchExtension(entry);
        if (mapped !== null) nextExtensions.set(mapped.id, mapped);
      }
      for (const existingId of syncedExtensionIdsRef.current) {
        if (!nextExtensions.has(existingId)) {
          activeRegistry.unregister(existingId);
        }
      }
      for (const extension of nextExtensions.values()) {
        activeRegistry.upsert(extension);
      }
      syncedExtensionIdsRef.current = new Set(nextExtensions.keys());

      const officePlugin = entries.find((entry) => entry.id === BUILTIN_OFFICE_EXTENSION.id);
      if (officePlugin !== undefined) {
        if (officePlugin.enabled) {
          activeRegistry.upsert(BUILTIN_OFFICE_EXTENSION);
        } else {
          activeRegistry.unregister(BUILTIN_OFFICE_EXTENSION.id);
        }
      }
    }).catch(() => undefined);

    return () => {
      cancelled = true;
    };
  }, [activeRegistry, agentClient, pluginCatalogRevision]);

  return (
    <ExtensionRegistryContext.Provider value={activeRegistry}>
      {children}
    </ExtensionRegistryContext.Provider>
  );
}

export function useExtensionRegistry(): WorkbenchExtensionRegistry {
  return useContext(ExtensionRegistryContext);
}

function useExtensionSnapshot(): ExtensionSnapshot {
  const registry = useExtensionRegistry();
  return useSyncExternalStore(
    registry.subscribe,
    registry.getSnapshot,
    registry.getSnapshot,
  );
}

export function useFileViewerExtension(filePath: string | null): FileViewerExtension | null {
  const snapshot = useExtensionSnapshot();
  return useMemo(
    () => resolveFileViewerForSnapshot(snapshot, filePath),
    [filePath, snapshot],
  );
}

export function useWorkspaceTabExtensions(): readonly WorkspaceTabExtension[] {
  return useExtensionSnapshot().workspaceTabs;
}

export function useThemeExtensions(): readonly ThemeExtension[] {
  return useExtensionSnapshot().themes;
}

export function useActiveThemeExtension(themeId: string | null): ThemeExtension | null {
  const snapshot = useExtensionSnapshot();
  return useMemo(
    () => resolveThemeForSnapshot(snapshot, themeId),
    [snapshot, themeId],
  );
}

export function useToolRendererExtension(toolName: string): ToolRendererExtension | null {
  const snapshot = useExtensionSnapshot();
  return useMemo(
    () => resolveToolRendererForSnapshot(snapshot, toolName),
    [snapshot, toolName],
  );
}

export function useCommandExtensions(slot?: PluginCommandSlot): readonly CommandExtension[] {
  const snapshot = useExtensionSnapshot();
  return useMemo(
    () => listCommandsForSnapshot(snapshot, slot),
    [slot, snapshot],
  );
}
