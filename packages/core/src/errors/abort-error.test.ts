import { describe, expect, it } from "vitest";

import { createAbortError, isAbortError, throwIfAborted } from "./abort-error.js";

describe("abort error helpers", () => {
  it("preserves an Error abort reason or falls back to DOMException AbortError", () => {
    const custom = new Error("custom abort reason");
    const customController = new AbortController();
    customController.abort(custom);
    expect(createAbortError(customController.signal)).toBe(custom);

    const defaultController = new AbortController();
    defaultController.abort("non-error reason");
    const fallback = createAbortError(defaultController.signal);
    expect(fallback.name).toBe("AbortError");
    expect(isAbortError(fallback)).toBe(true);
  });

  it("throws only when a signal is aborted and recognizes AbortError values", () => {
    const controller = new AbortController();
    expect(() => throwIfAborted(controller.signal)).not.toThrow();
    expect(() => throwIfAborted(undefined)).not.toThrow();

    controller.abort();
    expect(() => throwIfAborted(controller.signal)).toThrow(/aborted/i);

    expect(isAbortError(new DOMException("aborted", "AbortError"))).toBe(true);
    expect(isAbortError(Object.assign(new Error("aborted"), { name: "AbortError" }))).toBe(true);
    expect(isAbortError(new Error("other"))).toBe(false);
    expect(isAbortError("AbortError")).toBe(false);
  });
});
