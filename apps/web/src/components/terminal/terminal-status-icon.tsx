import { Link2, Unplug } from "lucide-react";
import type { ReactElement } from "react";

/** The only two states a terminal shows: connected or closed. The wording stays in the tooltip. */
export function TerminalStatusIcon({ connected }: { connected: boolean }): ReactElement {
  const label = connected ? "已连接" : "已关闭";
  const Glyph = connected ? Link2 : Unplug;
  return (
    <span
      role="img"
      aria-label={label}
      title={label}
      className={`inline-flex size-[22px] shrink-0 items-center justify-center rounded-[var(--app-radius)] ${
        connected
          ? "bg-[var(--app-status-success-bg)] text-[var(--app-status-success-fg)]"
          : "bg-[var(--app-hover)] text-[var(--app-muted-foreground)]"
      }`}
    >
      <Glyph aria-hidden="true" size={14} />
    </span>
  );
}
