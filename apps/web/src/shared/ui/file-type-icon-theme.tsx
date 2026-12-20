import type { IconThemeId } from "@agent/protocol";
import type { ReactElement } from "react";

import {
  buildIdeaFileIconSpec,
  type FileIconKind,
  type FileIconVectorNode,
} from "./idea-file-icons.js";

function renderVectorNode(node: FileIconVectorNode, index: number): ReactElement {
  if (node.tag === "rect") {
    return (
      <rect
        fill={node.fill}
        fillOpacity={node.fillOpacity}
        height={node.height}
        key={index}
        rx={node.rx}
        stroke={node.stroke}
        strokeOpacity={node.strokeOpacity}
        strokeWidth={node.strokeWidth}
        width={node.width}
        x={node.x}
        y={node.y}
      />
    );
  }
  if (node.tag === "circle") {
    return (
      <circle
        cx={node.cx}
        cy={node.cy}
        fill={node.fill}
        fillOpacity={node.fillOpacity}
        key={index}
        r={node.r}
        stroke={node.stroke}
        strokeOpacity={node.strokeOpacity}
        strokeWidth={node.strokeWidth}
      />
    );
  }
  return (
    <path
      d={node.d}
      fill={node.fill}
      fillOpacity={node.fillOpacity}
      key={index}
      stroke={node.stroke}
      strokeLinecap={node.strokeLinecap}
      strokeLinejoin={node.strokeLinejoin}
      strokeOpacity={node.strokeOpacity}
      strokeWidth={node.strokeWidth}
    />
  );
}

/** Renders a React SVG matching the active icon theme's 16x16 IDEA 2026 vector geometry. */
export function IdeaFileIconSvg({
  className,
  iconTheme,
  kind,
  size,
}: {
  className?: string | undefined;
  iconTheme: IconThemeId;
  kind: FileIconKind;
  size: number;
}): ReactElement {
  const rendered = buildIdeaFileIconSpec(kind, iconTheme);
  return (
    <svg
      aria-hidden="true"
      className={className}
      data-icon-styled={iconTheme === "minimal" ? undefined : "true"}
      height={size}
      viewBox="0 0 16 16"
      width={size}
    >
      <g
        data-document-kind={rendered.documentKind}
        data-file-icon-kind={kind}
        data-icon-theme={iconTheme}
        data-office-variant={rendered.officeVariant}
      >
        {rendered.nodes.map(renderVectorNode)}
      </g>
    </svg>
  );
}
