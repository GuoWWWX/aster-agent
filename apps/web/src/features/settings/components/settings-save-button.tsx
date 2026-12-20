import { Spinner, TooltipAnchor } from "@agent/ui";
import { Save } from "lucide-react";
import type { ReactElement } from "react";

import { cn } from "@agent/ui";

export type SettingsSaveButtonProps = {
  className?: string | undefined;
  dirty: boolean;
  dirtyLabel?: string | undefined;
  disabled?: boolean | undefined;
  form?: string | undefined;
  onClick?: (() => void) | undefined;
  savedLabel?: string | undefined;
  saving?: boolean | undefined;
  savingLabel?: string | undefined;
  type?: "button" | "submit" | undefined;
};

/** Unified top-right icon-only Save button: dimmed when clean, brightened when there are unsaved changes. */
export function SettingsSaveButton({
  className,
  dirty,
  dirtyLabel = "保存修改",
  disabled = false,
  form,
  onClick,
  savedLabel = "已保存",
  saving = false,
  savingLabel = "保存中…",
  type = "button",
}: SettingsSaveButtonProps): ReactElement {
  const isDisabled = disabled || saving || !dirty;
  const label = saving ? savingLabel : dirty ? dirtyLabel : savedLabel;

  return (
    <TooltipAnchor content={label} delay={220} side="bottom">
      <span className="inline-flex shrink-0">
        <button
          aria-label={label}
          className={cn("settings-save-icon-button", className)}
          data-dirty={dirty ? "true" : "false"}
          data-saving={saving ? "true" : "false"}
          disabled={isDisabled}
          form={form}
          type={type}
          onClick={onClick}
        >
          {saving ? (
            <Spinner aria-hidden="true" size={15} />
          ) : (
            <Save aria-hidden="true" size={16} />
          )}
        </button>
      </span>
    </TooltipAnchor>
  );
}
