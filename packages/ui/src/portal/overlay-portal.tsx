import { createContext, useContext, type CSSProperties, type ReactElement, type ReactNode } from "react";

const DEFAULT_MODAL_BACKDROP_BOUNDS: CSSProperties = { inset: 0 };

function useDefaultModalBackdrop(): CSSProperties {
  return DEFAULT_MODAL_BACKDROP_BOUNDS;
}

export type OverlayHostConfig = {
  container: HTMLElement | undefined;
  pointerEventName: string | undefined;
  useModalBackdrop: () => CSSProperties;
  modalBackdropClassName: string;
};

const DEFAULT_OVERLAY_HOST: OverlayHostConfig = {
  container: undefined,
  pointerEventName: undefined,
  useModalBackdrop: useDefaultModalBackdrop,
  modalBackdropClassName: "bg-[var(--app-backdrop)] backdrop-blur-[2px]",
};

const OverlayHostContext = createContext<OverlayHostConfig>(DEFAULT_OVERLAY_HOST);

/** Inject host-specific portal container, backdrop clipping, and cross-window pointer events. */
export function OverlayPortalProvider({
  children,
  value,
}: {
  children: ReactNode;
  value: OverlayHostConfig;
}): ReactElement {
  return <OverlayHostContext.Provider value={value}>{children}</OverlayHostContext.Provider>;
}

/** Read the active overlay host configuration, defaulting to single-document portals. */
export function useOverlayHost(): OverlayHostConfig {
  return useContext(OverlayHostContext);
}

/** Convenience selector returning only the portal mount container element. */
export function useOverlayPortalContainer(): HTMLElement | undefined {
  return useContext(OverlayHostContext).container;
}
