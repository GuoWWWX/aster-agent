import { isGoogleVerificationPage, SEARCH_ENGINE_URLS } from "./contracts.js";

// Chromium may commit an empty chrome-error document instead of the search or
// verification page. Only a failed transport is retryable, never an HTTP status.
const transientFailures = new Set([
  "ERR_EMPTY_RESPONSE", "ERR_NETWORK_CHANGED", "ERR_CONNECTION_RESET", "ERR_CONNECTION_CLOSED",
  "ERR_CONNECTION_ABORTED", "ERR_CONNECTION_TIMED_OUT", "ERR_TIMED_OUT", "ERR_HTTP2_PROTOCOL_ERROR",
]);

export class SearchRecovery {
  private failedUrl: string | null = null;
  private finished = false;

  private constructor(private readonly query: string) {}

  static begin(address: string): SearchRecovery | undefined {
    const url = URL.parse(address);
    if (!url || url.origin + url.pathname !== SEARCH_ENGINE_URLS.google) return;
    const query = url.searchParams.get("q");
    return query ? new SearchRecovery(query) : undefined;
  }

  get retrying(): boolean { return this.failedUrl !== null; }

  commit(url: string, status: number): void {
    if (status >= 400 || url.split("?")[0] !== SEARCH_ENGINE_URLS.google) this.finished = true;
  }

  fail(address: string, error: string): boolean {
    if (this.finished || this.retrying || !transientFailures.has(error)) return false;
    const url = URL.parse(address);
    if (!url || url.username || url.password) return false;
    if (!isGoogleVerificationPage(url)
      && (url.origin + url.pathname !== SEARCH_ENGINE_URLS.google || url.searchParams.get("q") !== this.query)) return false;
    this.failedUrl = address;
    return true;
  }

  finish(current: string): boolean {
    if (this.finished) return false;
    this.finished = true;
    return current === this.failedUrl;
  }
}
