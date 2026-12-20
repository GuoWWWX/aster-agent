import { Collapsible as CollapsiblePrimitive } from "@base-ui/react/collapsible";
import {
  useEffect,
  useRef,
  useState,
  type ComponentProps,
  type ComponentPropsWithoutRef,
  type ReactElement,
  type ReactNode,
  type TransitionEvent,
} from "react";

import { cn } from "../lib/cn.js";

const COLLAPSIBLE_SETTLE_FALLBACK_MS = 160;
const COLLAPSIBLE_IDLE_UNMOUNT_MS = 1000;

export const Collapsible = CollapsiblePrimitive.Root;
export const CollapsibleTrigger = CollapsiblePrimitive.Trigger;

export type CollapsiblePanelProps = Omit<
  ComponentProps<typeof CollapsiblePrimitive.Panel>,
  "className"
> & {
  className?: string | undefined;
};

/** Animated collapsible panel backed by Base UI Collapsible.Panel. */
export function CollapsiblePanel({
  children,
  className,
  ...props
}: CollapsiblePanelProps): ReactElement {
  return (
    <CollapsiblePrimitive.Panel
      className={cn("min-w-0", className)}
      data-slot="collapsible-panel"
      data-ui-collapsible-panel=""
      {...props}
    >
      <div className="min-h-0 min-w-0 overflow-hidden" data-ui-collapsible-inner="">
        {children}
      </div>
    </CollapsiblePrimitive.Panel>
  );
}

function supportsCollapsibleAnimation(): boolean {
  return (
    typeof Element !== "undefined"
    && typeof Element.prototype.getAnimations === "function"
    && !(
      typeof window !== "undefined"
      && typeof window.matchMedia === "function"
      && window.matchMedia("(prefers-reduced-motion: reduce)").matches
    )
  );
}

export type CollapsibleSectionProps = Omit<
  ComponentPropsWithoutRef<"div">,
  "children" | "className"
> & {
  children: ReactNode;
  className?: string | undefined;
  keepMounted?: boolean | undefined;
  open: boolean;
  rootClassName?: string | undefined;
};

/** Controlled collapsible section with zero-reflow grid transitions and frame-0 interruption. */
export function CollapsibleSection({
  children,
  className,
  keepMounted = false,
  open,
  rootClassName,
  onTransitionEnd,
  ...props
}: CollapsibleSectionProps): ReactElement {
  const panelRef = useRef<HTMLDivElement | null>(null);
  const [previousOpen, setPreviousOpen] = useState(open);
  const [hasToggled, setHasToggled] = useState(false);
  const [rendered, setRendered] = useState(open || keepMounted);
  const [settledClosed, setSettledClosed] = useState(!open);

  if (previousOpen !== open) {
    setPreviousOpen(open);
    setHasToggled(true);
    if (open) {
      setRendered(true);
      setSettledClosed(false);
    } else if (keepMounted) {
      setRendered(true);
      setSettledClosed(!supportsCollapsibleAnimation());
    } else if (!supportsCollapsibleAnimation()) {
      setRendered(false);
      setSettledClosed(true);
    } else {
      // Keep the closing subtree mounted so CSS reverses from its live frame on rapid re-open.
      setSettledClosed(false);
    }
  }

  useEffect(() => {
    if (open || !rendered || !supportsCollapsibleAnimation()) {
      return undefined;
    }
    if (!settledClosed) {
      const settleTimer = window.setTimeout(() => {
        setSettledClosed(true);
      }, COLLAPSIBLE_SETTLE_FALLBACK_MS);
      return () => {
        window.clearTimeout(settleTimer);
      };
    }
    if (!keepMounted) {
      const unmountTimer = window.setTimeout(() => {
        setRendered(false);
      }, COLLAPSIBLE_IDLE_UNMOUNT_MS);
      return () => {
        window.clearTimeout(unmountTimer);
      };
    }
    return undefined;
  }, [keepMounted, open, rendered, settledClosed]);

  const handleTransitionEnd = (event: TransitionEvent<HTMLDivElement>): void => {
    onTransitionEnd?.(event);
    if (!open && event.target === panelRef.current && event.propertyName === "grid-template-rows") {
      setSettledClosed(true);
    }
  };

  return (
    <div
      className={cn("min-w-0", rootClassName)}
      data-slot="collapsible"
      data-state={open ? "open" : "closed"}
      data-ui-collapsible=""
    >
      {rendered ? (
        <div
          {...props}
          ref={panelRef}
          aria-hidden={!open || undefined}
          className={cn("min-w-0", className)}
          data-animate={hasToggled ? "true" : undefined}
          data-settled={settledClosed && !open ? "true" : undefined}
          data-slot="collapsible-panel"
          data-state={open ? "open" : "closed"}
          data-ui-collapsible-panel=""
          inert={!open}
          onTransitionEnd={handleTransitionEnd}
        >
          <div className="min-h-0 min-w-0 overflow-hidden" data-ui-collapsible-inner="">
            {children}
          </div>
        </div>
      ) : null}
    </div>
  );
}
