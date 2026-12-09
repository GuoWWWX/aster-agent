import type { CSSProperties, ReactElement } from "react";

import type { IconThemeId, JavaDeclarationKind } from "@agent/protocol";

import { useWorkbenchUiStore } from "../../stores/workbench-ui-store.js";
import { ClassicFileTypeIcon } from "./classic-file-icons.js";
import { fileTypeIconPresentation } from "./file-type-icon-data.js";
import { IdeaFileIconSvg } from "./file-type-icon-theme.js";
import { resolveVscodeFileIcon } from "./vscode-file-icons.js";

function javaBadgeStyle(
  iconTheme: IconThemeId,
  accentColor: string,
  size: number,
): CSSProperties {
  const base: CSSProperties = {
    alignItems: "center",
    borderRadius: iconTheme === "air" ? "4.5px" : "50%",
    boxSizing: "border-box",
    display: "inline-flex",
    flex: "0 0 auto",
    fontFamily: iconTheme === "classic" ? "Arial, sans-serif" : "Inter, Arial, sans-serif",
    fontSize: Math.max(8, Math.round(size * 0.56)),
    fontWeight: 700,
    height: size,
    justifyContent: "center",
    lineHeight: 1,
    width: size,
  };

  if (iconTheme === "classic") {
    return {
      ...base,
      backgroundColor: "transparent",
      border: "1.5px solid currentColor",
      color: accentColor,
    };
  }
  if (iconTheme === "vivid") {
    return {
      ...base,
      backgroundColor: accentColor,
      border: `1px solid ${accentColor}`,
      color: "#ffffff",
    };
  }
  if (iconTheme === "minimal") {
    return {
      ...base,
      backgroundColor: "transparent",
      border: "1.2px solid currentColor",
      color: "var(--app-muted-foreground)",
    };
  }
  if (iconTheme === "monochrome") {
    return {
      ...base,
      backgroundColor: "color-mix(in srgb, var(--app-accent) 16%, transparent)",
      border: "1.25px solid var(--app-accent)",
      color: "var(--app-accent)",
    };
  }
  if (iconTheme === "air") {
    return {
      ...base,
      backgroundColor: `color-mix(in srgb, ${accentColor} 18%, transparent)`,
      border: `1.1px solid color-mix(in srgb, ${accentColor} 58%, transparent)`,
      color: accentColor,
    };
  }
  return {
    ...base,
    backgroundColor: `color-mix(in srgb, ${accentColor} 18%, transparent)`,
    border: `1.25px solid ${accentColor}`,
    color: accentColor,
  };
}

export function FileTypeIcon({
  className,
  iconThemeOverride,
  javaDeclarationKind,
  path,
  size = 16,
}: {
  className?: string;
  iconThemeOverride?: IconThemeId;
  javaDeclarationKind?: JavaDeclarationKind | undefined;
  path: string;
  size?: number;
}): ReactElement {
  const configuredTheme = useWorkbenchUiStore((state) => state.iconThemeId);
  const iconTheme = iconThemeOverride ?? configuredTheme;
  const presentation = fileTypeIconPresentation(path, javaDeclarationKind);

  if (presentation.kind === "java") {
    return (
      <span
        aria-hidden="true"
        className={["file-type-icon--java", className].filter(Boolean).join(" ")}
        data-icon-theme={iconTheme}
        style={javaBadgeStyle(iconTheme, presentation.color, size)}
      >
        {presentation.label}
      </span>
    );
  }

  if (iconTheme === "classic") {
    return <ClassicFileTypeIcon className={className} path={path} size={size} />;
  }

  if (iconTheme === "default") {
    const resolved = resolveVscodeFileIcon(path);
    const width = resolved.icon.width ?? 32;
    const height = resolved.icon.height ?? 32;
    return (
      <svg
        aria-hidden="true"
        className={["shrink-0", className].filter(Boolean).join(" ")}
        data-icon-styled="true"
        height={size}
        viewBox={`0 0 ${width} ${height}`}
        width={size}
      >
        <g
          dangerouslySetInnerHTML={{ __html: resolved.icon.body }}
          data-document-kind={resolved.documentKind}
          data-file-icon-kind={resolved.kind}
          data-icon-theme="default"
          data-office-variant={resolved.officeVariant}
        />
      </svg>
    );
  }

  return (
    <IdeaFileIconSvg
      className={className}
      iconTheme={iconTheme}
      kind={presentation.iconKind}
      size={size}
    />
  );
}
