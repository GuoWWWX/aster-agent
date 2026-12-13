import { useEffect, useRef, type ReactNode } from "react";
import { useViewportActivation } from "@/shared/ui/use-viewport-activation.js";

// The outer preview owns the page aspect ratio, so loading a thumbnail never moves its neighbours.
export function OfficeThumbnail({ active, children }: { active: boolean; children: ReactNode }) {
  const host = useRef<HTMLDivElement>(null);
  const visible = useViewportActivation(host, active);
  return <div className="relative size-full" ref={host}>{visible ? children : null}</div>;
}

export function useOfficeNavigation(activeKey: string) {
  const body = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const host = body.current;
    const current = host?.querySelector<HTMLElement>("[aria-current]");
    if (!host || !current) return;
    const viewport = host.getBoundingClientRect();
    const row = current.getBoundingClientRect();
    if (row.top < viewport.top || row.bottom > viewport.bottom) {
      host.scrollTop += row.top - viewport.top - Math.max(0, (viewport.height - row.height) / 2);
    }
  }, [activeKey]);
  return body;
}

export function lastVisibleStart(items: readonly (Element | null)[], threshold: number): number {
  let left = 0;
  let right = items.length;
  while (left < right) {
    const mid = (left + right) >>> 1;
    const element = items[mid];
    if (element && element.getBoundingClientRect().top <= threshold) left = mid + 1;
    else right = mid;
  }
  return left - 1;
}
