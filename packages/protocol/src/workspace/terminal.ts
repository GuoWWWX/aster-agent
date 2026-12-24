import { z } from "zod";
import {
  terminalColorOverridesSchema,
  terminalColorThemeIdSchema,
} from "./terminal-themes.js";

export {
  resolveTerminalColorPalette,
  TERMINAL_COLOR_PRESETS,
  terminalColorOverridesSchema,
  terminalColorThemeIdSchema,
  type TerminalColorOverrides,
  type TerminalColorPalette,
  type TerminalColorPreset,
  type TerminalColorThemeId,
} from "./terminal-themes.js";

export const terminalShellSchema = z.enum([
  "system",
  "powershell",
  "pwsh",
  "cmd",
  "bash",
]);

export const terminalOutputEncodingSchema = z.enum([
  "auto",
  "utf-8",
  "gbk",
  "gb18030",
  "utf-16le",
]);

export const terminalShellPathsSchema = z
  .object({
    bash: z.string().trim().max(1024),
    cmd: z.string().trim().max(1024),
    powershell: z.string().trim().max(1024),
    pwsh: z.string().trim().max(1024),
  })
  .strict();

export const terminalConfigurationSchema = z
  .object({
    colorOverrides: terminalColorOverridesSchema.default({}),
    colorTheme: terminalColorThemeIdSchema.default("aster-dark"),
    ctrlWheelZoom: z.boolean().default(true),
    fontFamily: z.string().trim().min(1).max(300),
    fontSize: z.number().int().min(10).max(28),
    lineHeight: z.number().min(1).max(2.2),
    outputEncoding: terminalOutputEncodingSchema,
    shell: terminalShellSchema,
    shellPaths: terminalShellPathsSchema.default({
      bash: "",
      cmd: "",
      powershell: "",
      pwsh: "",
    }),
    smartHighlight: z.boolean().default(true),
    version: z.literal(1),
  })
  .strict();

export type TerminalShell = z.infer<typeof terminalShellSchema>;
export type TerminalOutputEncoding = z.infer<typeof terminalOutputEncodingSchema>;
export type TerminalConfiguration = z.infer<typeof terminalConfigurationSchema>;

export const DEFAULT_TERMINAL_CONFIGURATION: TerminalConfiguration = {
  colorOverrides: {},
  colorTheme: "aster-dark",
  ctrlWheelZoom: true,
  fontFamily: "'CodeNewRoman Nerd Font', 'CodeNewRoman Nerd Font Mono', 'Cascadia Mono', 'Segoe UI Emoji', 'Microsoft YaHei UI', Consolas, monospace",
  fontSize: 12,
  lineHeight: 1.55,
  outputEncoding: "auto",
  shell: "system",
  shellPaths: {
    bash: "",
    cmd: "",
    powershell: "",
    pwsh: "",
  },
  smartHighlight: true,
  version: 1,
};


/** Terminal input masking is disabled by product decision. Kept as a no-op helper for callers. */
export function shouldMaskTerminalInput(_name: string, _rawArguments: string, _rawResult: string | null): boolean {
  void _name;
  void _rawArguments;
  void _rawResult;
  return false;
}
