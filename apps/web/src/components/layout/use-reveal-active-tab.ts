import { useLayoutEffect, type RefObject } from "react";
import { isWorkbenchPanelResizing, subscribeWorkbenchPanelResizeEnd } from "./live-panel-resize.js";

export function useRevealActiveTab(
  tabsRef: RefObject<HTMLDivElement | null>,
  activeTabId: string | null | undefined,
  tabIds: string,
): void {
  useLayoutEffect(() => {
    const list = tabsRef.current;
    if (list === null) return;
    const revealActive = (): void => {
      const selected = list.querySelector<HTMLElement>('[data-active="true"]');
      if (selected === null) return;
      const bounds = list.getBoundingClientRect();
      const tab = selected.getBoundingClientRect();
      if (tab.left < bounds.left) list.scrollLeft += tab.left - bounds.left;
      else if (tab.right > bounds.right) list.scrollLeft += tab.right - bounds.right;
    };
    let pendingReveal = false;
    const syncActiveTab = (): void => {
      if (isWorkbenchPanelResizing()) {
        pendingReveal = true;
        return;
      }
      pendingReveal = false;
      revealActive();
    };
    const unsubscribeResizeEnd = subscribeWorkbenchPanelResizeEnd(() => {
      if (!pendingReveal) return;
      pendingReveal = false;
      revealActive();
    });
    if (typeof ResizeObserver === "undefined") {
      const frame = window.requestAnimationFrame(syncActiveTab);
      return () => {
        window.cancelAnimationFrame(frame);
        unsubscribeResizeEnd();
      };
    }
    // The initial observer notification already follows layout. Measuring
    // during React's commit forces the newly visible conversation to reflow.
    const observer = new ResizeObserver(syncActiveTab);
    observer.observe(list);
    return () => {
      observer.disconnect();
      unsubscribeResizeEnd();
    };
  }, [activeTabId, tabIds, tabsRef]);
}
