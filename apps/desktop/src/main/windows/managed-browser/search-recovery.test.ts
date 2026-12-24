import { describe, expect, it, vi } from "vitest";
import { SearchRecovery } from "./search-recovery.js";

vi.mock("electron", () => ({ app: {} }));
const search = "https://www.google.com/search?q=abc";
const verification = "https://www.google.com/sorry/index?continue=" + encodeURIComponent(search);

describe("foreground search recovery", () => {
  it.each([search, verification])("retries a blank transport error only once for %s", url => {
    const state = SearchRecovery.begin(search)!;
    state.commit(search, 200);
    expect(state.fail(url, "ERR_EMPTY_RESPONSE")).toBe(true);
    expect(state.finish(url)).toBe(true);
    expect(state.finish(url)).toBe(false);
    expect(state.fail(url, "ERR_CONNECTION_CLOSED")).toBe(false);
  });

  it.each([200, 429])("leaves a committed verification page untouched (%i)", status => {
    const state = SearchRecovery.begin(search)!;
    state.commit(verification, status);
    expect(state.fail(verification, "ERR_CONNECTION_RESET")).toBe(false);
    expect(state.finish(verification)).toBe(false);
  });

  it("does not retry after cancellation, TLS errors, a new search or a different destination", () => {
    expect(SearchRecovery.begin("https://example.org/search?q=abc")).toBeUndefined();
    const state = SearchRecovery.begin(search)!;
    expect(state.fail(search, "ERR_ABORTED")).toBe(false);
    expect(state.fail(search, "ERR_CERT_AUTHORITY_INVALID")).toBe(false);
    expect(state.fail(search + "d", "ERR_EMPTY_RESPONSE")).toBe(false);
    expect(state.fail("https://example.org/sorry/index", "ERR_TIMED_OUT")).toBe(false);
    expect(state.fail(search, "ERR_NETWORK_CHANGED")).toBe(true);
    expect(state.finish("https://example.org")).toBe(false);
  });
});
