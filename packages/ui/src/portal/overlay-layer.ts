import { createContext, useContext } from "react";

export const DialogLayerContext = createContext(0);

/** Compute monotonically increasing z-index across nested dialogs and popovers. */
export function useOverlayZIndex(base: number): number {
  return base + useContext(DialogLayerContext) * 30;
}
