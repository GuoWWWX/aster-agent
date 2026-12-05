export { BUILTIN_WORKBENCH_EXTENSIONS } from "./builtin-extensions.js";
export { BUILTIN_THEMES_EXTENSION } from "./builtin-themes-extension.js";
export {
  ExtensionRegistryProvider,
  useActiveThemeExtension,
  useCommandExtensions,
  useExtensionRegistry,
  useFileViewerExtension,
  useThemeExtensions,
  useToolRendererExtension,
  useWorkspaceTabExtensions,
} from "./extension-context.js";
export {
  WorkbenchExtensionRegistry,
  createDefaultExtensionRegistry,
  listCommandsForSnapshot,
  resolveFileViewerForSnapshot,
  resolveThemeForSnapshot,
  resolveToolRendererForSnapshot,
} from "./extension-registry.js";
export type {
  CommandExtension,
  ExtensionDisposable,
  ExtensionSnapshot,
  FileViewerExtension,
  FileViewerExtensionProps,
  ThemeExtension,
  ToolRendererExtension,
  ToolRendererExtensionProps,
  WorkbenchExtension,
  WorkspaceTabExtension,
  WorkspaceTabExtensionProps,
} from "./types.js";
