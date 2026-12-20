import {
  resolveThemeTokensForAppearance,
  type PluginThemeContribution,
  type PluginThemePreview,
  type ThemeMode,
} from "@agent/protocol";
import { useMemo, useSyncExternalStore } from "react";
import { useWorkbenchUiStore } from "../../stores/workbench-ui-store.js";
import { useActiveThemeExtension, type ThemeExtension } from "../extensions/index.js";

const DARK_COLOR_SCHEME_QUERY = "(prefers-color-scheme: dark)";

function readSystemPrefersDark(): boolean {
  if (typeof window === "undefined" || typeof window.matchMedia !== "function") {
    return false;
  }
  return window.matchMedia(DARK_COLOR_SCHEME_QUERY).matches;
}

function subscribeSystemPrefersDark(listener: () => void): () => void {
  if (typeof window === "undefined" || typeof window.matchMedia !== "function") {
    return () => undefined;
  }
  const mediaQuery = window.matchMedia(DARK_COLOR_SCHEME_QUERY);
  if (typeof mediaQuery.addEventListener === "function") {
    mediaQuery.addEventListener("change", listener);
    return () => mediaQuery.removeEventListener("change", listener);
  }
  const legacyListener = (): void => listener();
  mediaQuery.addListener(legacyListener);
  return () => mediaQuery.removeListener(legacyListener);
}

/** Reactively tracks the operating system dark color scheme preference. */
export function useSystemPrefersDark(): boolean {
  return useSyncExternalStore(subscribeSystemPrefersDark, readSystemPrefersDark, () => false);
}

function toPreview(
  preview: ThemeExtension["preview"],
): PluginThemePreview | undefined {
  if (preview === undefined) return undefined;
  return {
    accent: preview.accent,
    canvas: preview.canvas,
    foreground: preview.foreground,
    panel: preview.panel,
    ...(preview.rightPanel === undefined ? {} : { rightPanel: preview.rightPanel }),
    ...(preview.titlebar === undefined ? {} : { titlebar: preview.titlebar }),
  };
}

export function themeExtensionToContribution(theme: ThemeExtension): PluginThemeContribution {
  const preview = toPreview(theme.preview);
  const lightPreview = toPreview(theme.lightPreview);
  const darkPreview = toPreview(theme.darkPreview);
  return {
    baseAppearance: theme.baseAppearance,
    id: theme.id,
    name: theme.name,
    tokens: { ...theme.tokens },
    ...(theme.description === undefined ? {} : { description: theme.description }),
    ...(preview === undefined ? {} : { preview }),
    ...(lightPreview === undefined ? {} : { lightPreview }),
    ...(darkPreview === undefined ? {} : { darkPreview }),
    ...(theme.lightTokens === undefined ? {} : { lightTokens: { ...theme.lightTokens } }),
    ...(theme.darkTokens === undefined ? {} : { darkTokens: { ...theme.darkTokens } }),
  };
}

export type EffectiveThemeState = {
  readonly effectiveAppearance: "light" | "dark";
  readonly preferredAppearance: "light" | "dark";
  readonly resolvedPreview: PluginThemePreview | undefined;
  readonly resolvedTokens: Readonly<Record<string, string>> | null;
};

/** Computes the effective light/dark polarity and CSS tokens for a configured theme mode & extension. */
export function resolveEffectiveThemeState(input: {
  readonly activeTheme: ThemeExtension | null;
  readonly systemPrefersDark: boolean;
  readonly themeMode: ThemeMode;
}): EffectiveThemeState {
  const preferredAppearance: "light" | "dark" =
    input.themeMode === "system"
      ? input.systemPrefersDark
        ? "dark"
        : "light"
      : input.themeMode;

  if (input.activeTheme === null) {
    return {
      effectiveAppearance: preferredAppearance,
      preferredAppearance,
      resolvedPreview: undefined,
      resolvedTokens: null,
    };
  }

  const resolved = resolveThemeTokensForAppearance(
    themeExtensionToContribution(input.activeTheme),
    preferredAppearance,
  );
  return {
    effectiveAppearance: resolved.appearance,
    preferredAppearance,
    resolvedPreview: resolved.preview,
    resolvedTokens: resolved.tokens,
  };
}

/** Subscribes to themeId, themeMode, extension registry, and OS color scheme to resolve the active theme. */
export function useActiveThemeResolution(): EffectiveThemeState & {
  readonly activeTheme: ThemeExtension | null;
  readonly systemPrefersDark: boolean;
  readonly themeMode: ThemeMode;
} {
  const themeId = useWorkbenchUiStore((state) => state.themeId);
  const themeMode = useWorkbenchUiStore((state) => state.themeMode);
  const activeTheme = useActiveThemeExtension(themeId);
  const systemPrefersDark = useSystemPrefersDark();

  return useMemo(() => {
    const resolved = resolveEffectiveThemeState({
      activeTheme,
      systemPrefersDark,
      themeMode,
    });
    return {
      ...resolved,
      activeTheme,
      systemPrefersDark,
      themeMode,
    };
  }, [activeTheme, systemPrefersDark, themeMode]);
}

/** Returns the resolved effective polarity ("light" | "dark") across system/light/dark and themes. */
export function useResolvedThemeMode(): "light" | "dark" {
  return useActiveThemeResolution().effectiveAppearance;
}
