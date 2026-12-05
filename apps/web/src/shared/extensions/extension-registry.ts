import type { PluginCommandSlot } from "@agent/protocol";
import { BUILTIN_WORKBENCH_EXTENSIONS } from "./builtin-extensions.js";
import type {
  CommandExtension,
  ExtensionDisposable,
  ExtensionSnapshot,
  FileViewerExtension,
  ThemeExtension,
  ToolRendererExtension,
  WorkbenchExtension,
  WorkspaceTabExtension,
} from "./types.js";

const EMPTY_SNAPSHOT: ExtensionSnapshot = Object.freeze({
  commands: [],
  extensions: [],
  fileViewers: [],
  themes: [],
  toolRenderers: [],
  workspaceTabs: [],
});

function buildSnapshot(entries: Iterable<WorkbenchExtension>): ExtensionSnapshot {
  const extensions = [...entries];
  if (extensions.length === 0) return EMPTY_SNAPSHOT;
  const commands: CommandExtension[] = [];
  const fileViewers: FileViewerExtension[] = [];
  const themes: ThemeExtension[] = [];
  const toolRenderers: ToolRendererExtension[] = [];
  const workspaceTabs: WorkspaceTabExtension[] = [];

  for (const extension of extensions) {
    if (extension.commands !== undefined) commands.push(...extension.commands);
    if (extension.fileViewers !== undefined) fileViewers.push(...extension.fileViewers);
    if (extension.themes !== undefined) themes.push(...extension.themes);
    if (extension.toolRenderers !== undefined) toolRenderers.push(...extension.toolRenderers);
    if (extension.workspaceTabs !== undefined) workspaceTabs.push(...extension.workspaceTabs);
  }

  return Object.freeze({
    commands,
    extensions,
    fileViewers,
    themes,
    toolRenderers,
    workspaceTabs,
  });
}

function normalizeExtensionFilter(extension: string): string {
  const trimmed = extension.trim().toLocaleLowerCase();
  return trimmed.startsWith(".") ? trimmed : `.${trimmed}`;
}

/** Resolves the highest-priority registered file viewer matching the path suffix. */
export function resolveFileViewerForSnapshot(
  snapshot: ExtensionSnapshot,
  filePath: string | null,
): FileViewerExtension | null {
  if (filePath === null) return null;
  const normalizedPath = filePath.split(/[?#]/, 1)[0]?.trim().toLocaleLowerCase() ?? "";
  if (normalizedPath.length === 0) return null;

  let best: FileViewerExtension | null = null;
  let bestPriority = -Infinity;
  let bestLength = -1;

  for (const viewer of snapshot.fileViewers) {
    const priority = viewer.priority ?? 0;
    for (const rawExtension of viewer.extensions) {
      const filter = normalizeExtensionFilter(rawExtension);
      if (!normalizedPath.endsWith(filter)) continue;
      if (
        best === null
        || priority > bestPriority
        || (priority === bestPriority && filter.length > bestLength)
      ) {
        best = viewer;
        bestPriority = priority;
        bestLength = filter.length;
      }
    }
  }

  return best;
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
  private readonly listeners = new Set<() => void>();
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

  private updateSnapshot(): void {
    this.snapshot = buildSnapshot(this.registered.values());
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
