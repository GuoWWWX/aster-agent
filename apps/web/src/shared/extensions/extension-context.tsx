import type { PluginCatalogEntry, PluginCommandSlot, PluginConfigValues } from "@agent/protocol";
import {
  createContext,
  Fragment,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
  useSyncExternalStore,
  type ReactElement,
  type ReactNode,
} from "react";
import { TASK_BOARD_WORKBENCH_EXTENSION } from "../../features/plugins/task-board/task-board-extension.js";
import { BUILTIN_USAGE_TELEMETRY_EXTENSION } from "../../features/plugins/usage-telemetry/usage-telemetry-extension.js";
import { BUILTIN_OFFICE_EXTENSION } from "../../features/workspace/office-viewer/office-extension.js";
import type { AgentClient } from "@agent/client";
import { useWorkbenchUiStore, type ActivityView } from "../../stores/workbench-ui-store.js";
import { PluginExtensionFrame } from "./plugin-extension-frame.js";
import {
  WorkbenchExtensionRegistry,
  createDefaultExtensionRegistry,
  hasActivityPageForSnapshot,
  listCommandsForSnapshot,
  listConversationWidgetsForSnapshot,
  resolveFileViewerForSnapshot,
  resolveThemeForSnapshot,
  resolveToolRendererForSnapshot,
} from "./extension-registry.js";
import type {
  ActivityPageExtension,
  CommandExtension,
  ConversationWidgetContext,
  ConversationWidgetExtension,
  ConversationWidgetSlot,
  ExtensionSnapshot,
  FileViewerExtension,
  ThemeExtension,
  ToolRendererExtension,
  WorkbenchExtension,
  WorkspaceTabExtension,
} from "./types.js";

const FALLBACK_REGISTRY = createDefaultExtensionRegistry();
const ExtensionRegistryContext = createContext<WorkbenchExtensionRegistry>(FALLBACK_REGISTRY);

function toPluginWorkbenchExtension(
  plugin: PluginCatalogEntry,
  agentClient: AgentClient,
): WorkbenchExtension | null {
  if (!plugin.enabled) return null;
  const trustTier = plugin.trustTier ?? "local";
  const granted = new Set(plugin.grantedPermissions ?? []);
  const themes: ThemeExtension[] = granted.has("themes") || plugin.grantedPermissions === undefined
    ? (plugin.themes ?? []).map((theme) => ({
        ...theme,
        id: `${plugin.id}:${theme.id}`,
        pluginId: plugin.id,
        pluginName: plugin.name,
        trustTier,
      }))
    : [];

  const ui = plugin.uiContributions;
  const fileViewers: FileViewerExtension[] = ui !== undefined && granted.has("ui:file-viewer")
    ? ui.fileViewers.map((viewer) => ({
        editable: viewer.editable ?? false,
        extensions: viewer.extensions,
        id: `${plugin.id}:${viewer.id}`,
        ...(viewer.priority === undefined ? {} : { priority: viewer.priority }),
        title: viewer.title,
        render: (props) => (
          <PluginExtensionFrame
            agentClient={agentClient}
            entryPath={viewer.entry}
            kind="file-viewer"
            payload={{
              content: props.content,
              filePath: props.filePath,
              isDark: props.isDark ?? false,
              projectId: props.projectId ?? null,
              readOnly: props.readOnly,
            }}
            pluginId={plugin.id}
            title={viewer.title}
          />
        ),
      }))
    : [];

  const toolRenderers: ToolRendererExtension[] = ui !== undefined && granted.has("ui:tool-renderer")
    ? ui.toolRenderers.map((renderer) => ({
        id: `${plugin.id}:${renderer.id}`,
        ...(renderer.title === undefined ? {} : { title: renderer.title }),
        toolNames: renderer.toolNames,
        render: (props) => (
          <PluginExtensionFrame
            agentClient={agentClient}
            className="h-[220px] w-full border-0 bg-transparent"
            entryPath={renderer.entry}
            kind="tool-renderer"
            payload={{
              rawArguments: props.rawArguments,
              rawResult: props.rawResult,
              status: props.status,
              toolName: props.toolName,
            }}
            pluginId={plugin.id}
            title={renderer.title ?? `${plugin.name} 工具渲染`}
          />
        ),
      }))
    : [];

  const workspaceTabs: WorkspaceTabExtension[] = ui !== undefined && granted.has("ui:workspace-tab")
    ? ui.workspaceTabs.map((tab) => ({
        id: `${plugin.id}:${tab.id}`,
        ...(tab.singleton === undefined ? {} : { singleton: tab.singleton }),
        title: tab.title,
        render: (props) => (
          <PluginExtensionFrame
            agentClient={agentClient}
            entryPath={tab.entry}
            kind="workspace-tab"
            payload={{
              conversationId: props.conversationId,
              projectId: props.projectId,
            }}
            pluginId={plugin.id}
            title={tab.title}
          />
        ),
      }))
    : [];

  if (
    themes.length === 0
    && fileViewers.length === 0
    && toolRenderers.length === 0
    && workspaceTabs.length === 0
  ) {
    return null;
  }

  return {
    ...(fileViewers.length === 0 ? {} : { fileViewers }),
    id: `plugin:${plugin.id}`,
    name: plugin.name,
    ...(themes.length === 0 ? {} : { themes }),
    ...(toolRenderers.length === 0 ? {} : { toolRenderers }),
    trustTier,
    version: plugin.version,
    ...(workspaceTabs.length === 0 ? {} : { workspaceTabs }),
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
    if (agentClient === undefined) {
      activeRegistry.markPluginsSynced();
      return;
    }
    let cancelled = false;

    void agentClient.listPlugins().then((entries) => {
      if (cancelled) return;
      const nextExtensions = new Map<string, WorkbenchExtension>();
      for (const entry of entries) {
        const mapped = toPluginWorkbenchExtension(entry, agentClient);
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

      for (const builtinExtension of [
        BUILTIN_OFFICE_EXTENSION,
        BUILTIN_USAGE_TELEMETRY_EXTENSION,
      ]) {
        const builtinEntry = entries.find((entry) => entry.id === builtinExtension.id);
        if (builtinEntry === undefined) continue;
        if (builtinEntry.enabled) {
          activeRegistry.upsert(builtinExtension);
        } else {
          activeRegistry.unregister(builtinExtension.id);
        }
      }

      const taskBoardEntry = entries.find((entry) => entry.id === TASK_BOARD_WORKBENCH_EXTENSION.id);
      if (taskBoardEntry?.enabled === true) {
        activeRegistry.upsert(TASK_BOARD_WORKBENCH_EXTENSION);
      } else {
        activeRegistry.unregister(TASK_BOARD_WORKBENCH_EXTENSION.id);
      }
      activeRegistry.markPluginsSynced();

      if (typeof agentClient.getPluginDetail === "function") {
        for (const entry of entries) {
          if (!entry.enabled || !entry.hasConfigSchema) continue;
          void agentClient
            .getPluginDetail({ pluginId: entry.id })
            .then((detail) => {
              if (!cancelled) {
                activeRegistry.setPluginConfig(entry.id, detail.configValues);
              }
            })
            .catch(() => undefined);
        }
      }
    }).catch(() => {
      if (!cancelled) activeRegistry.markPluginsSynced();
    });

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

export function useActivityPageExtensions(): readonly ActivityPageExtension[] {
  return useExtensionSnapshot().activityPages;
}

export function useIsActivityPageEnabled(activity: ActivityView): boolean {
  const snapshot = useExtensionSnapshot();
  return hasActivityPageForSnapshot(snapshot, activity);
}

export function useArePluginsSynced(): boolean {
  return useExtensionSnapshot().pluginsSynced;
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

export function useConversationWidgetExtensions(
  slot?: ConversationWidgetSlot,
): readonly ConversationWidgetExtension[] {
  const snapshot = useExtensionSnapshot();
  return useMemo(
    () => listConversationWidgetsForSnapshot(snapshot, slot),
    [slot, snapshot],
  );
}

export function useHasConversationWidgetExtensions(): boolean {
  return useExtensionSnapshot().conversationWidgets.length > 0;
}

export function usePluginConfig(pluginId: string): PluginConfigValues | undefined {
  return useExtensionSnapshot().pluginConfigs[pluginId];
}

export function ConversationWidgetSlotRenderer({
  context,
  renderWrapper,
  slot,
}: {
  context: Omit<ConversationWidgetContext, "config" | "slot">;
  renderWrapper?: ((nodes: readonly ReactElement[]) => ReactElement | null) | undefined;
  slot: ConversationWidgetSlot;
}): ReactElement | null {
  const snapshot = useExtensionSnapshot();
  const widgets = useMemo(
    () => listConversationWidgetsForSnapshot(snapshot, slot),
    [slot, snapshot],
  );
  const rendered: ReactElement[] = [];
  for (const widget of widgets) {
    const node = widget.render({
      ...context,
      config: snapshot.pluginConfigs[widget.pluginId],
      slot,
    });
    if (node !== null) {
      rendered.push(<Fragment key={widget.id}>{node}</Fragment>);
    }
  }
  if (rendered.length === 0) return null;
  if (renderWrapper !== undefined) {
    return renderWrapper(rendered);
  }
  return <>{rendered}</>;
}
