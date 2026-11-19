import { useState } from "react";

// Portaled content needs its last value until the primitive finishes closing.
export function useLastOpenValue<T>(value: T | null): T | null {
  const [previous, setPrevious] = useState(value);
  if (value !== null && value !== previous) setPrevious(value);
  return value ?? previous;
}
