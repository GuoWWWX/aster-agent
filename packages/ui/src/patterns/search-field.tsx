import { Search, X } from "lucide-react";
import type { ComponentProps, ReactElement } from "react";

import { cn } from "../lib/cn.js";

export type SearchFieldProps = Omit<ComponentProps<"input">, "type" | "value" | "onChange"> & {
  value: string;
  onValueChange: (value: string) => void;
  clearLabel?: string | undefined;
  containerClassName?: string | undefined;
};

/** Unified single-row search input with leading search icon and optional clear trigger. */
export function SearchField({
  value,
  onValueChange,
  clearLabel = "清空搜索",
  className,
  containerClassName,
  placeholder = "搜索…",
  ...inputProps
}: SearchFieldProps): ReactElement {
  return (
    <label
      data-slot="search-field"
      className={cn("app-search-field", containerClassName)}
    >
      <Search aria-hidden="true" size={14} />
      <input
        {...inputProps}
        type="search"
        value={value}
        placeholder={placeholder}
        className={cn(className)}
        onChange={(event) => onValueChange(event.currentTarget.value)}
      />
      {value.length > 0 ? (
        <button
          aria-label={clearLabel}
          title={clearLabel}
          type="button"
          onClick={() => onValueChange("")}
        >
          <X aria-hidden="true" size={12} />
        </button>
      ) : null}
    </label>
  );
}
