import { useCallback, useLayoutEffect, useRef } from "react";

// Event handlers passed through retained tabs must use the latest committed
// selection without invalidating every message when the parent renders.
export function useChatCallback<A extends unknown[], R>(handler: (...args: A) => R): (...args: A) => R;
export function useChatCallback<A extends unknown[], R>(
  handler: ((...args: A) => R) | undefined,
): ((...args: A) => R) | undefined;
export function useChatCallback<A extends unknown[], R>(
  handler: ((...args: A) => R) | undefined,
): ((...args: A) => R) | undefined {
  const latest = useRef(handler);
  useLayoutEffect(() => {
    if (handler !== undefined) latest.current = handler;
  }, [handler]);
  const invoke = useCallback((...args: A) => latest.current!(...args), []);
  return handler === undefined ? undefined : invoke;
}
