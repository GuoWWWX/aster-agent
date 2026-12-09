/** Returns the signal's abort reason when it is an Error, or a standard AbortError DOMException. */
export function createAbortError(signal?: AbortSignal): Error {
  return signal?.reason instanceof Error
    ? signal.reason
    : new DOMException("The operation was aborted.", "AbortError");
}

/** Throws immediately when the supplied AbortSignal has already been aborted. */
export function throwIfAborted(signal?: AbortSignal): void {
  if (signal?.aborted) {
    throw createAbortError(signal);
  }
}

/** Type guard matching AbortError instances thrown by DOM / AbortController APIs. */
export function isAbortError(error: unknown): error is Error | DOMException {
  return (
    (error instanceof DOMException && error.name === "AbortError")
    || (error instanceof Error && error.name === "AbortError")
  );
}
