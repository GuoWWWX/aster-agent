import { Icon } from "@iconify/react";
import type { ReactElement } from "react";

import { resolveVscodeFileIcon } from "./vscode-file-icons.js";

/** Renders the multicolor vscode-icons representation preserved under the "classic" theme. */
export function ClassicFileTypeIcon({
  className,
  path,
  size,
}: {
  className?: string | undefined;
  path: string;
  size: number;
}): ReactElement {
  const resolved = resolveVscodeFileIcon(path);
  return (
    <span
      aria-hidden="true"
      className={["inline-flex shrink-0 items-center justify-center", className].filter(Boolean).join(" ")}
      data-classic-file-icon="true"
      data-document-kind={resolved.documentKind}
      data-file-icon-kind={resolved.kind}
      data-icon-theme="classic"
      data-office-variant={resolved.officeVariant}
      style={{ flex: "0 0 auto", height: size, width: size }}
    >
      <Icon aria-hidden="true" height={size} icon={resolved.icon} width={size} />
    </span>
  );
}
