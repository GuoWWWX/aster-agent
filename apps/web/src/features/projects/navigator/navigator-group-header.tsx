import { TooltipAnchor } from "@agent/ui";
import { ArrowDownAZ, ArrowDownUp, ArrowDownZA, ChevronRight } from "lucide-react";
import type { DragEvent, ReactElement } from "react";
import type { NavigatorSortOption } from "./navigator-types.js";

export function NavigatorSortIcon({
  option,
}: { option: NavigatorSortOption }): ReactElement {
  if (option === "name-ascending") return <ArrowDownAZ aria-hidden="true" size={15} />;
  if (option === "name-descending") return <ArrowDownZA aria-hidden="true" size={15} />;
  return <ArrowDownUp aria-hidden="true" size={15} />;
}

export function NavigatorGroupHeader({
  action,
  dropProps,
  expanded,
  icon,
  label,
  onToggle,
}: {
  action?: {
    disabled?: boolean;
    icon: ReactElement;
    label: string;
    onClick: () => void;
  };
  dropProps?: {
    "data-drop-project": true | undefined;
    onDragOver: (event: DragEvent<HTMLElement>) => void;
    onDrop: (event: DragEvent<HTMLElement>) => void;
  };
  expanded: boolean;
  icon: ReactElement;
  label: string;
  onToggle: () => void;
}): ReactElement {
  return (
    <div
      className="project-navigator__project-row"
      data-drop-project={dropProps?.["data-drop-project"]}
      onDragOver={dropProps?.onDragOver}
      onDrop={dropProps?.onDrop}
    >
      <TooltipAnchor content={expanded ? "收起对话" : "展开对话"} delay={260}>
        <button
          aria-expanded={expanded}
          aria-label={expanded ? `收起 ${label}` : `展开 ${label}`}
          className="project-navigator__project-button project-navigator__group-button"
          type="button"
          onClick={onToggle}
        >
          {icon}
          <span>{label}</span>
          <ChevronRight
            aria-hidden="true"
            className="project-navigator__group-chevron"
            size={14}
          />
        </button>
      </TooltipAnchor>
      {action === undefined ? null : (
        <div className="project-navigator__project-actions">
          <TooltipAnchor content={action.label} delay={260} disabled={action.disabled}>
            <button
              aria-label={action.label}
              disabled={action.disabled}
              type="button"
              onClick={action.onClick}
            >
              {action.icon}
            </button>
          </TooltipAnchor>
        </div>
      )}
    </div>
  );
}
