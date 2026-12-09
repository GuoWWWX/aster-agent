import { BUILTIN_USAGE_TELEMETRY_EXTENSION } from "../../features/plugins/usage-telemetry/usage-telemetry-extension.js";
import { BUILTIN_OFFICE_EXTENSION } from "../../features/workspace/office-viewer/office-extension.js";
import { BUILTIN_THEMES_EXTENSION } from "./builtin-themes-extension.js";
import type { WorkbenchExtension } from "./types.js";

/**
 * Single registration point for built-in frontend workbench extensions
 * (fileViewers, workspaceTabs, toolRenderers, conversationWidgets, themes, commands).
 * Add new built-in UI extension modules here instead of modifying shell components.
 */
export const BUILTIN_WORKBENCH_EXTENSIONS: readonly WorkbenchExtension[] = [
  BUILTIN_OFFICE_EXTENSION,
  BUILTIN_THEMES_EXTENSION,
  BUILTIN_USAGE_TELEMETRY_EXTENSION,
];
