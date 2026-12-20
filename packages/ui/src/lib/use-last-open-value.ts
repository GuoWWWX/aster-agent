import { useState } from "react";

/** Keep the last non-null anchor/value rendered until closing transition completes. */
export function useLastOpenValue<T>(value: T | null): T | null {
  const [previous, setPrevious] = useState(value);
  if (value !== null && value !== previous) setPrevious(value);
  return value ?? previous;
}
