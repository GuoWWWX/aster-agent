import { createContext, useContext } from "react";

export const DialogLayerContext = createContext(0);

export function useOverlayZIndex(base: number): number {
  return base + useContext(DialogLayerContext) * 30;
}
