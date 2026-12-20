import type { IconThemeId } from "@agent/protocol";
import defaultFolder from "@iconify-icons/vscode-icons/default-folder";
import defaultFolderOpened from "@iconify-icons/vscode-icons/default-folder-opened";
import { Icon } from "@iconify/react";
import type { ReactElement } from "react";

import { useWorkbenchUiStore } from "../../stores/workbench-ui-store.js";

const FOLDER_BODY_PATH =
  "M1.75 4.25C1.75 3.42 2.42 2.75 3.25 2.75H6.1C6.54 2.75 6.95 2.96 7.2 3.32L7.85 4.25H12.75C13.58 4.25 14.25 4.92 14.25 5.75V11.75C14.25 12.58 13.58 13.25 12.75 13.25H3.25C2.42 13.25 1.75 12.58 1.75 11.75V4.25Z";
const FOLDER_OPEN_FLAP_PATH =
  "M2.05 7.4H13.95L13.15 12.05A1.25 1.25 0 0 1 11.92 13.25H4.08A1.25 1.25 0 0 1 2.85 12.05L2.05 7.4Z";

function vividFolderColor(name: string): string {
  const lower = name.trim().toLowerCase();
  if (/^(src|app|apps|lib|core|packages)$/u.test(lower)) return "#2563EB";
  if (/^(components|ui|views|pages|features|widgets)$/u.test(lower)) return "#7C3AED";
  if (/^(doc|docs|documentation|notes)$/u.test(lower)) return "#0D9488";
  if (/^(assets|public|images|media|icons|styles)$/u.test(lower)) return "#E11D48";
  if (/^(test|tests|__tests__|spec|specs|e2e)$/u.test(lower)) return "#16A34A";
  if (/^(scripts|config|configs|tools|dist|build)$/u.test(lower)) return "#D97706";
  return "#3B82F6";
}

/** Renders a crisp 16x16 folder icon adapted to the active or previewed icon theme pack. */
export function FolderIcon({
  className,
  iconThemeOverride,
  name = "",
  open = false,
  size = 16,
}: {
  className?: string | undefined;
  iconThemeOverride?: IconThemeId | undefined;
  name?: string | undefined;
  open?: boolean | undefined;
  size?: number | undefined;
}): ReactElement {
  const configuredTheme = useWorkbenchUiStore((state) => state.iconThemeId);
  const iconTheme = iconThemeOverride ?? configuredTheme;

  if (iconTheme === "classic") {
    return (
      <span
        aria-hidden="true"
        className={["inline-flex shrink-0 items-center justify-center", className].filter(Boolean).join(" ")}
        data-folder-theme="classic"
        data-icon-styled="true"
        style={{ flex: "0 0 auto", height: size, width: size }}
      >
        <Icon aria-hidden="true" height={size} icon={open ? defaultFolderOpened : defaultFolder} width={size} />
      </span>
    );
  }

  if (iconTheme === "minimal") {
    return (
      <svg
        aria-hidden="true"
        className={className}
        data-folder-theme="minimal"
        height={size}
        viewBox="0 0 16 16"
        width={size}
      >
        <path
          d={FOLDER_BODY_PATH}
          fill="none"
          stroke="currentColor"
          strokeLinejoin="round"
          strokeWidth="1.25"
        />
        {open ? (
          <path
            d={FOLDER_OPEN_FLAP_PATH}
            fill="var(--app-panel)"
            stroke="currentColor"
            strokeLinejoin="round"
            strokeWidth="1.25"
          />
        ) : null}
      </svg>
    );
  }

  if (iconTheme === "monochrome") {
    return (
      <svg
        aria-hidden="true"
        className={className}
        data-folder-theme="monochrome"
        data-icon-styled="true"
        height={size}
        viewBox="0 0 16 16"
        width={size}
      >
        <path
          d={FOLDER_BODY_PATH}
          fill="var(--app-accent)"
          fillOpacity={open ? 0.14 : 0.22}
          stroke="color-mix(in srgb, var(--app-accent) 72%, var(--app-muted-foreground))"
          strokeLinejoin="round"
          strokeWidth="1.2"
        />
        {open ? (
          <path
            d={FOLDER_OPEN_FLAP_PATH}
            fill="var(--app-accent)"
            fillOpacity="0.3"
            stroke="color-mix(in srgb, var(--app-accent) 82%, var(--app-muted-foreground))"
            strokeLinejoin="round"
            strokeWidth="1.2"
          />
        ) : null}
      </svg>
    );
  }

  if (iconTheme === "air") {
    const airFill = "color-mix(in srgb, var(--app-accent) 24%, var(--app-panel-subtle))";
    const airStroke = "color-mix(in srgb, var(--app-accent) 62%, var(--app-border))";
    return (
      <svg
        aria-hidden="true"
        className={className}
        data-folder-theme="air"
        data-icon-styled="true"
        height={size}
        viewBox="0 0 16 16"
        width={size}
      >
        <path
          d={FOLDER_BODY_PATH}
          fill={airFill}
          stroke={airStroke}
          strokeLinejoin="round"
          strokeWidth="1.2"
        />
        {open ? (
          <path
            d={FOLDER_OPEN_FLAP_PATH}
            fill="color-mix(in srgb, var(--app-accent) 36%, var(--app-panel))"
            stroke={airStroke}
            strokeLinejoin="round"
            strokeWidth="1.2"
          />
        ) : null}
      </svg>
    );
  }

  if (iconTheme === "vivid") {
    const vividFill = vividFolderColor(name);
    return (
      <svg
        aria-hidden="true"
        className={className}
        data-folder-theme="vivid"
        data-icon-styled="true"
        height={size}
        viewBox="0 0 16 16"
        width={size}
      >
        <path
          d={FOLDER_BODY_PATH}
          fill={vividFill}
          fillOpacity={open ? 0.36 : 0.92}
          stroke={vividFill}
          strokeLinejoin="round"
          strokeWidth="1.2"
        />
        {open ? (
          <path
            d={FOLDER_OPEN_FLAP_PATH}
            fill={vividFill}
            fillOpacity="0.94"
            stroke={vividFill}
            strokeLinejoin="round"
            strokeWidth="1.2"
          />
        ) : null}
      </svg>
    );
  }

  if (open) {
    return (
      <svg
        aria-hidden="true"
        className={className}
        data-folder-theme="default"
        data-icon-styled="true"
        height={size}
        viewBox="0 0 16 16"
        width={size}
      >
        <path
          d={FOLDER_BODY_PATH}
          fill="#E5A93C"
          fillOpacity={0.22}
          stroke="#E5A93C"
          strokeLinejoin="round"
          strokeWidth="1.25"
        />
        <path
          d={FOLDER_OPEN_FLAP_PATH}
          fill="#E5A93C"
          fillOpacity="0.44"
          stroke="#E5A93C"
          strokeLinejoin="round"
          strokeWidth="1.25"
        />
      </svg>
    );
  }

  return (
    <svg
      aria-hidden="true"
      className={className}
      data-folder-theme="default"
      height={size}
      viewBox="0 0 16 16"
      width={size}
    >
      <path
        d={FOLDER_BODY_PATH}
        fill="currentColor"
        fillOpacity={0.1}
        stroke="currentColor"
        strokeLinejoin="round"
        strokeWidth="1.25"
      />
    </svg>
  );
}
