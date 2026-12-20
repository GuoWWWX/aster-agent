import type { PluginCommandSlot, PluginConfigValues } from "@agent/protocol";
import type { ActivityView } from "../../stores/workbench-ui-store.js";
import { BUILTIN_WORKBENCH_EXTENSIONS } from "./builtin-extensions.js";
import type {
  ActivityPageExtension,
  CommandExtension,
  ConversationWidgetExtension,
  ConversationWidgetSlot,
  ExtensionDisposable,
  ExtensionSnapshot,
  FileViewerExtension,
  ThemeExtension,
  ToolRendererExtension,
  WorkbenchExtension,
  WorkspaceTabExtension,
} from "./types.js";

const EMPTY_SNAPSHOT: ExtensionSnapshot = Object.freeze({
  activityPages: [],
  commands: [],
  conversationWidgets: [],
  extensions: [],
  fileViewers: [],
  pluginConfigs: Object.freeze({}),
  pluginsSynced: false,
  themes: [],
  toolRenderers: [],
  workspaceTabs: [],
});

function buildSnapshot(
  entries: Iterable<WorkbenchExtension>,
  configs: ReadonlyMap<string, PluginConfigValues>,
  pluginsSynced: boolean,
): ExtensionSnapshot {
  const extensions = [...entries];
  if (extensions.length === 0 && configs.size === 0 && !pluginsSynced) return EMPTY_SNAPSHOT;
  const activityPages: ActivityPageExtension[] = [];
  const commands: CommandExtension[] = [];
  const conversationWidgets: ConversationWidgetExtension[] = [];
  const fileViewers: FileViewerExtension[] = [];
  const themes: ThemeExtension[] = [];
  const toolRenderers: ToolRendererExtension[] = [];
  const workspaceTabs: WorkspaceTabExtension[] = [];

  for (const extension of extensions) {
    if (extension.activityPages !== undefined) activityPages.push(...extension.activityPages);
    if (extension.commands !== undefined) commands.push(...extension.commands);
    if (extension.conversationWidgets !== undefined) {
      conversationWidgets.push(...extension.conversationWidgets);
    }
    if (extension.fileViewers !== undefined) fileViewers.push(...extension.fileViewers);
    if (extension.themes !== undefined) themes.push(...extension.themes);
    if (extension.toolRenderers !== undefined) toolRenderers.push(...extension.toolRenderers);
    if (extension.workspaceTabs !== undefined) workspaceTabs.push(...extension.workspaceTabs);
  }

  activityPages.sort((left, right) => (left.order ?? 0) - (right.order ?? 0));
  conversationWidgets.sort((left, right) => (left.order ?? 0) - (right.order ?? 0));

  const pluginConfigs: Record<string, PluginConfigValues> = {};
  for (const [pluginId, values] of configs.entries()) {
    pluginConfigs[pluginId] = values;
  }

  return Object.freeze({
    activityPages,
    commands,
    conversationWidgets,
    extensions,
    fileViewers,
    pluginConfigs: Object.freeze(pluginConfigs),
    pluginsSynced,
    themes,
    toolRenderers,
    workspaceTabs,
  });
}

function normalizeExtensionFilter(extension: string): string {
  const trimmed = extension.trim().toLocaleLowerCase();
  return trimmed.startsWith(".") ? trimmed : `.${trimmed}`;
}

export const BINARY_DOCUMENT = /\.(?:docx|xlsx|pptx|pdf)$/iu;
export const DOCUMENT_SUFFIXES = [".docx", ".xlsx", ".pptx", ".csv", ".pdf"] as const;
export const HOST_VIEWER = "@host";

/** A preference applies only to a matching, currently registered contribution.
 * Binary documents never go to an external frame merely because it declared high priority. */
export function resolveFileViewerForSnapshot(
  snapshot: ExtensionSnapshot,
  filePath: string | null,
  defaults: Readonly<Record<string, string>> = {},
): FileViewerExtension | null {
  const path = filePath?.split(/[?#]/, 1)[0]?.trim().toLowerCase();
  if (!path) return null;
  const suffix = Object.keys(defaults).filter(key => path.endsWith(key)).sort((a, b) => b.length - a.length)[0];
  const preferred = suffix && defaults[suffix];
  if (preferred === HOST_VIEWER) return null;

  const candidates = snapshot.fileViewers.flatMap(viewer => {
    const length = Math.max(0, ...viewer.extensions.map(normalizeExtensionFilter)
      .filter(filter => path.endsWith(filter)).map(filter => filter.length));
    return length > 0 ? [{ viewer, length }] : [];
  });
  if (preferred) {
    const chosen = candidates.find(({ viewer }) => viewer.id === preferred);
    if (chosen) return chosen.viewer;
  }
  const builtinIds = new Set(snapshot.extensions.filter(extension => extension.trustTier === "builtin")
    .flatMap(extension => extension.fileViewers?.map(viewer => viewer.id) ?? []));
  const protect = !!preferred || DOCUMENT_SUFFIXES.some(ext => path.endsWith(ext));
  return candidates.filter(({ viewer }) => !protect || builtinIds.has(viewer.id))
    .sort((a, b) => (b.viewer.priority ?? 0) - (a.viewer.priority ?? 0)
      || b.length - a.length || a.viewer.id.localeCompare(b.viewer.id))[0]?.viewer ?? null;
}

/** Finds the first registered tool-result renderer claiming the given tool name. */
export function resolveToolRendererForSnapshot(
  snapshot: ExtensionSnapshot,
  toolName: string,
): ToolRendererExtension | null {
  const normalized = toolName.trim();
  if (normalized.length === 0) return null;
  return snapshot.toolRenderers.find((renderer) => renderer.toolNames.includes(normalized)) ?? null;
}

/** Lists registered commands, optionally filtered to a target UI slot. */
export function listCommandsForSnapshot(
  snapshot: ExtensionSnapshot,
  slot?: PluginCommandSlot,
): readonly CommandExtension[] {
  if (slot === undefined) return snapshot.commands;
  return snapshot.commands.filter((command) => command.slot === slot);
}

/** Lists registered conversation widgets targeting the given UI slot. */
export function listConversationWidgetsForSnapshot(
  snapshot: ExtensionSnapshot,
  slot?: ConversationWidgetSlot,
): readonly ConversationWidgetExtension[] {
  if (slot === undefined) return snapshot.conversationWidgets;
  return snapshot.conversationWidgets.filter((widget) => widget.slots.includes(slot));
}

/** Checks whether an optional top-level activity page is contributed by an enabled extension. */
export function hasActivityPageForSnapshot(
  snapshot: ExtensionSnapshot,
  activity: ActivityView,
): boolean {
  return snapshot.activityPages.some((page) => page.activity === activity);
}

/** Finds a registered theme extension by its full theme id. */
export function resolveThemeForSnapshot(
  snapshot: ExtensionSnapshot,
  themeId: string | null,
): ThemeExtension | null {
  if (themeId === null) return null;
  const normalized = themeId.trim();
  if (normalized.length === 0) return null;
  return snapshot.themes.find((theme) => theme.id === normalized) ?? null;
}

/** Stores active workbench extensions and emits referentially stable snapshots for React. */
export class WorkbenchExtensionRegistry {
  private readonly registered = new Map<string, WorkbenchExtension>();
  private readonly pluginConfigs = new Map<string, PluginConfigValues>();
  private readonly listeners = new Set<() => void>();
  private pluginsSynced = false;
  private snapshot: ExtensionSnapshot = EMPTY_SNAPSHOT;

  public register(extension: WorkbenchExtension): ExtensionDisposable {
    if (this.registered.has(extension.id)) {
      throw new Error(`Extension "${extension.id}" is already registered.`);
    }
    this.registered.set(extension.id, extension);
    this.updateSnapshot();

    let disposed = false;
    return {
      dispose: () => {
        if (disposed) return;
        disposed = true;
        if (this.registered.delete(extension.id)) {
          this.updateSnapshot();
        }
      },
    };
  }

  public upsert(extension: WorkbenchExtension): void {
    this.registered.set(extension.id, extension);
    this.updateSnapshot();
  }

  public unregister(extensionId: string): void {
    if (this.registered.delete(extensionId)) {
      this.updateSnapshot();
    }
  }

  public has(extensionId: string): boolean {
    return this.registered.has(extensionId);
  }

  public readonly getSnapshot = (): ExtensionSnapshot => {
    return this.snapshot;
  };

  public readonly subscribe = (listener: () => void): (() => void) => {
    this.listeners.add(listener);
    return () => {
      this.listeners.delete(listener);
    };
  };

  public resolveFileViewer(filePath: string | null): FileViewerExtension | null {
    return resolveFileViewerForSnapshot(this.snapshot, filePath);
  }

  public listActivityPages(): readonly ActivityPageExtension[] {
    return this.snapshot.activityPages;
  }

  public hasActivityPage(activity: ActivityView): boolean {
    return hasActivityPageForSnapshot(this.snapshot, activity);
  }

  public listWorkspaceTabs(): readonly WorkspaceTabExtension[] {
    return this.snapshot.workspaceTabs;
  }

  public listThemes(): readonly ThemeExtension[] {
    return this.snapshot.themes;
  }

  public resolveTheme(themeId: string | null): ThemeExtension | null {
    return resolveThemeForSnapshot(this.snapshot, themeId);
  }

  public resolveToolRenderer(toolName: string): ToolRendererExtension | null {
    return resolveToolRendererForSnapshot(this.snapshot, toolName);
  }

  public listCommands(slot?: PluginCommandSlot): readonly CommandExtension[] {
    return listCommandsForSnapshot(this.snapshot, slot);
  }

  public listConversationWidgets(slot?: ConversationWidgetSlot): readonly ConversationWidgetExtension[] {
    return listConversationWidgetsForSnapshot(this.snapshot, slot);
  }

  public setPluginConfig(pluginId: string, config: PluginConfigValues): void {
    this.pluginConfigs.set(pluginId, { ...config });
    this.updateSnapshot();
  }

  public getPluginConfig(pluginId: string): PluginConfigValues | undefined {
    return this.snapshot.pluginConfigs[pluginId];
  }

  public markPluginsSynced(): void {
    if (this.pluginsSynced) return;
    this.pluginsSynced = true;
    this.updateSnapshot();
  }

  public isPluginsSynced(): boolean {
    return this.snapshot.pluginsSynced;
  }

  private updateSnapshot(): void {
    this.snapshot = buildSnapshot(
      this.registered.values(),
      this.pluginConfigs,
      this.pluginsSynced,
    );
    for (const listener of this.listeners) {
      listener();
    }
  }
}

export function createDefaultExtensionRegistry(): WorkbenchExtensionRegistry {
  const registry = new WorkbenchExtensionRegistry();
  for (const extension of BUILTIN_WORKBENCH_EXTENSIONS) {
    registry.register(extension);
  }
  return registry;
}
