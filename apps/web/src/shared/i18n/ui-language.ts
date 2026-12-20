import { normalizeUiLanguage, type UiLanguage } from "@agent/protocol";
import { useApplicationSettingsStore } from "../../stores/application-settings-store.js";

export function useUiLanguage(): UiLanguage {
  return useApplicationSettingsStore((state) => state.language);
}

export function getCurrentUiLanguage(): UiLanguage {
  const store = useApplicationSettingsStore.getState();
  if (store.isHydrated) return store.language;
  if (typeof document !== "undefined" && document.documentElement.lang.trim().length > 0) {
    return normalizeUiLanguage(document.documentElement.lang);
  }
  return store.language;
}
