import { z } from "zod";

/**
 * Window state is a snapshot, not a command acknowledgement. It allows the
 * title bar to render immediately without direct Electron access.
 */
export const windowStateSchema = z
  .object({
    isFocused: z.boolean(),
    isMaximized: z.boolean(),
    isFullScreen: z.boolean()
  })
  .strict();

export type WindowState = z.infer<typeof windowStateSchema>;

const hexColorSchema = z
  .string()
  .trim()
  .regex(/^#(?:[0-9a-fA-F]{3}|[0-9a-fA-F]{6}|[0-9a-fA-F]{8})$/);

export const windowThemeAppearanceInputSchema = z
  .object({
    backgroundColor: hexColorSchema.optional(),
    hasWallpaper: z.boolean(),
    isDark: z.boolean(),
    symbolColor: hexColorSchema.optional(),
    titlebarColor: hexColorSchema.optional(),
  })
  .strict();

export type WindowThemeAppearanceInput = z.infer<
  typeof windowThemeAppearanceInputSchema
>;
