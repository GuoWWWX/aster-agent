import { useOverlayPortalContainer } from "@agent/ui";
import { useLayoutEffect, useState, type CSSProperties } from "react";

export const WORKBENCH_MODAL_BACKDROP_CLASS = "bg-[var(--app-backdrop)] backdrop-blur-[3px]";
const nativeBlurOwners = new WeakMap<HTMLElement, { count: number; filter: string }>();

/** Measure the host workbench even when the modal lives in a separate native document. */
export function useWorkbenchOverlayBounds(active = true): CSSProperties {
  const [bounds, setBounds] = useState<CSSProperties>({ inset: 0 });
  useLayoutEffect(() => {
    if (!active) return;
    const shell = document.querySelector(".app-shell");
    const workbench = document.querySelector(".workbench-grid");
    const titlebar = document.querySelector(".app-titlebar");
    const rail = workbench?.querySelector('[data-slot="activity-bar"]') ?? null;
    if (shell === null && workbench === null) return;
    const update = () => {
      const containerRect = (shell ?? workbench)!.getBoundingClientRect();
      const workbenchRect = workbench?.getBoundingClientRect() ?? null;
      const titlebarRect = titlebar?.getBoundingClientRect() ?? null;
      setBounds({
        top: Math.max(0, workbenchRect?.top ?? 0, titlebarRect?.bottom ?? 0, containerRect.top),
        left: Math.max(0, rail?.getBoundingClientRect().right ?? containerRect.left),
        right: Math.max(0, window.innerWidth - containerRect.right),
        bottom: Math.max(0, window.innerHeight - containerRect.bottom),
      });
    };
    update();
    const observer = new ResizeObserver(update);
    if (shell !== null) observer.observe(shell);
    if (workbench !== null) observer.observe(workbench);
    if (titlebar !== null) observer.observe(titlebar);
    if (rail !== null) observer.observe(rail);
    window.addEventListener("resize", update);
    return () => { observer.disconnect(); window.removeEventListener("resize", update); };
  }, [active]);
  return bounds;
}

export function useWorkbenchModalBackdrop(): CSSProperties {
  const container = useOverlayPortalContainer();
  const bounds = useWorkbenchOverlayBounds();
  useLayoutEffect(() => {
    // A native overlay cannot sample the parent window with backdrop-filter.
    if (container === undefined || container.ownerDocument === document) return;
    const leftSidebar = document.querySelector<HTMLElement>(".app-shell > .workbench-sidebar--left");
    const leftTargets = leftSidebar === null
      ? []
      : (() => {
          const parts = [...leftSidebar.querySelectorAll<HTMLElement>(":scope > .workbench-sidebar__surface > :not(.workbench-sidebar__header)")];
          return parts.length > 0 ? parts : [leftSidebar];
        })();
    const surfaces = [
      ...document.querySelectorAll<HTMLElement>(".workbench-grid > .workbench-main, .workbench-grid > .workbench-sidebar"),
      ...leftTargets,
    ];
    for (const element of surfaces) {
      const owner = nativeBlurOwners.get(element);
      if (owner !== undefined) owner.count += 1;
      else {
        nativeBlurOwners.set(element, { count: 1, filter: element.style.filter });
        element.style.filter = `${element.style.filter} blur(3px)`.trim();
      }
    }
    return () => {
      for (const element of surfaces) {
        const owner = nativeBlurOwners.get(element);
        if (owner !== undefined && --owner.count === 0) {
          element.style.filter = owner.filter;
          nativeBlurOwners.delete(element);
        }
      }
    };
  }, [container]);
  return bounds;
}
