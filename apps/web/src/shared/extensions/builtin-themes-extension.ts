import { BUILTIN_THEMES_PLUGIN_ID, BUILTIN_THEME_CONTRIBUTIONS } from "@agent/protocol";

import type { WorkbenchExtension } from "./types.js";

/** Official built-in theme collection contributed via the workbench theme extension point. */
export const BUILTIN_THEMES_EXTENSION: WorkbenchExtension = {
  id: BUILTIN_THEMES_PLUGIN_ID,
  name: "官方主题包",
  trustTier: "builtin",
  version: "1.0.0",
  themes: BUILTIN_THEME_CONTRIBUTIONS.map((theme) => ({
    ...theme,
    id: `${BUILTIN_THEMES_PLUGIN_ID}:${theme.id}`,
    pluginId: BUILTIN_THEMES_PLUGIN_ID,
    pluginName: "官方主题包",
    trustTier: "builtin" as const,
  })),
};
