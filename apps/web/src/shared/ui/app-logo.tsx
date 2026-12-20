import type { ReactElement } from "react";

const APP_LOGO_SRC = "./aster-logo.png";

/** Renders the official Aster brand mark at an explicit square size. */
export function AppLogo({
  className,
  size = 18,
}: {
  className?: string;
  size?: number;
}): ReactElement {
  return (
    <img
      alt=""
      aria-hidden="true"
      className={className}
      data-app-brand-logo="true"
      decoding="async"
      draggable={false}
      height={size}
      src={APP_LOGO_SRC}
      style={{ height: size, width: size }}
      width={size}
    />
  );
}
