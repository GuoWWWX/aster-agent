import { useId, type ReactElement } from "react";

/** Renders a 2×2 four-rounded-square app glyph filled with the project's accent gradient. */
export function ProjectAccentMark({
  className,
  end,
  size = 12,
  start,
}: {
  className?: string | undefined;
  end: string;
  size?: number | undefined;
  start: string;
}): ReactElement {
  const gradientId = useId();

  return (
    <svg
      aria-hidden="true"
      className={className}
      data-project-accent-mark="true"
      height={size}
      viewBox="0 0 10 10"
      width={size}
    >
      <defs>
        <linearGradient
          gradientUnits="userSpaceOnUse"
          id={gradientId}
          x1="0"
          x2="10"
          y1="0"
          y2="10"
        >
          <stop offset="0%" style={{ stopColor: start }} />
          <stop offset="100%" style={{ stopColor: end }} />
        </linearGradient>
      </defs>
      <rect fill={`url(#${gradientId})`} height="4" rx="1.1" width="4" x="0.5" y="0.5" />
      <rect fill={`url(#${gradientId})`} height="4" rx="1.1" width="4" x="5.5" y="0.5" />
      <rect fill={`url(#${gradientId})`} height="4" rx="1.1" width="4" x="0.5" y="5.5" />
      <rect fill={`url(#${gradientId})`} height="4" rx="1.1" width="4" x="5.5" y="5.5" />
    </svg>
  );
}
