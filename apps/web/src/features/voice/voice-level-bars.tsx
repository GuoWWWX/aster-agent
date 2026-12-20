import type { ReactElement } from "react";

const COMPACT_WEIGHTS = [0.42, 0.78, 1.0, 0.7, 0.46] as const;
const COMPACT_PULSE_HEIGHTS = [42, 68, 50, 72, 38] as const;

const WIDE_ENVELOPE = [
  0.55, 0.68, 0.82, 0.94, 1.0, 0.92, 0.84, 0.96, 1.0, 0.9, 0.78, 0.68, 0.58, 0.52,
] as const;
const WIDE_REST_CURVE = [
  20, 24, 28, 34, 26, 36, 40, 34, 28, 36, 30, 26, 22, 20,
] as const;
const WIDE_PULSE_HEIGHTS = [
  32, 48, 66, 82, 60, 44, 74, 88, 64, 48, 72, 56, 40, 30,
] as const;

export function VoiceLevelBars({
  level,
  active,
  pulse = false,
  tone = "accent",
  variant = "compact",
  history,
  className = "",
}: {
  level: number;
  active: boolean;
  pulse?: boolean;
  tone?: "accent" | "speaking" | "muted";
  variant?: "compact" | "wide";
  history?: readonly number[];
  className?: string;
}): ReactElement {
  const barColor =
    tone === "muted"
      ? "bg-[var(--app-muted-foreground)]/40"
      : active || pulse
        ? "bg-[var(--app-accent)]"
        : "bg-[var(--app-muted-foreground)]/45";

  if (variant === "wide") {
    const sampleCount = WIDE_ENVELOPE.length;
    return (
      <span
        aria-hidden="true"
        className={`inline-flex h-5 shrink-0 items-center gap-[3px] ${className}`.trim()}
      >
        {WIDE_ENVELOPE.map((envelope, index) => {
          const sample =
            history !== undefined && history.length > 0
              ? (history[history.length - sampleCount + index] ?? level)
              : level;
          const normalized = Math.min(1, Math.max(0, sample) * 5.2);
          const heightPercent = active
            ? Math.round(22 + normalized * envelope * 78)
            : pulse
              ? (WIDE_PULSE_HEIGHTS[index] ?? 50)
              : (WIDE_REST_CURVE[index] ?? 24);

          return (
            <span
              key={index}
              className={`w-[2.5px] rounded-full transition-[height,background-color] duration-75 ${barColor} ${pulse && !active ? "animate-pulse" : ""}`.trim()}
              style={{
                ...(pulse && !active ? { animationDelay: `${index * 65}ms` } : {}),
                height: `${heightPercent}%`,
              }}
            />
          );
        })}
      </span>
    );
  }

  const normalized = Math.min(1, Math.max(0, level) * 4.5);

  return (
    <span
      aria-hidden="true"
      className={`inline-flex h-4 shrink-0 items-center gap-[2px] ${className}`.trim()}
    >
      {COMPACT_WEIGHTS.map((weight, index) => {
        const heightPercent = active
          ? Math.round(24 + normalized * weight * 76)
          : pulse
            ? (COMPACT_PULSE_HEIGHTS[index] ?? 50)
            : 22;

        return (
          <span
            key={index}
            className={`w-[3px] rounded-full transition-[height,background-color] duration-75 ${barColor} ${pulse && !active ? "animate-pulse" : ""}`.trim()}
            style={{
              ...(pulse && !active ? { animationDelay: `${index * 75}ms` } : {}),
              height: `${heightPercent}%`,
            }}
          />
        );
      })}
    </span>
  );
}
