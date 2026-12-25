import { expect, it, vi } from "vitest";
import { BrowserCertificateWaits } from "./browser-certificate-waits.js";
import type { CdpConnection } from "./cdp-client.js";

const url = "https://gateway.example:8889/";
const identity = { conversationId: "one", targetId: "target", sessionId: "session", url, loaderId: "failed", code: "ERR_CERT_AUTHORITY_INVALID" };

it("limits reuse to the failed URL and owner and expires pending records", () => {
  const waits = new BrowserCertificateWaits();
  const page = waits.remember(identity);
  expect(waits.find("one", url)).toBe(page);
  expect(waits.find("two", url)).toBeUndefined();
  expect(waits.find("one", url + "other")).toBeUndefined();
  expect(waits.find("one", url, "other")).toBeUndefined();
  page.expires = Date.now() - 1;
  expect(waits.find("one", url)).toBeUndefined();
});

it.each(["cancel", "navigate-away", "disconnect", "detach", "timeout"])("handles %s without forwarding to a different site", async reason => {
  const waits = new BrowserCertificateWaits();
  const page = waits.remember(identity);
  const ac = new AbortController();
  const update = vi.fn();
  const cdp = {
    isOpen: () => reason !== "disconnect",
    send: vi.fn((method: string) => {
      if (method === "Target.activateTarget") {
        if (reason === "cancel") ac.abort();
        if (reason === "detach") waits.clear(identity.sessionId);
        if (reason === "timeout") vi.spyOn(Date, "now").mockReturnValue(Date.now() + 181_000);
      }
      return Promise.resolve({ frameTree: { frame: { url: "https://another.example/" } } });
    }),
  } as unknown as CdpConnection;
  try {
    const result = waits.wait(cdp, page, { conversationId: "one", update }, ac.signal);
    if (reason === "cancel") await expect(result).rejects.toMatchObject({ name: "AbortError" });
    else await expect(result).rejects.toMatchObject({ browserId: "ext:target", browserCode: identity.code });
    expect(update).toHaveBeenLastCalledWith("gateway.example:8889", "done");
  } finally { vi.restoreAllMocks(); }
  expect(waits.find("one", url)).toBe(reason === "timeout" ? page : undefined);
});
