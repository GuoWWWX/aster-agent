import { EventEmitter } from "node:events";
import { rootCertificates } from "node:tls";
import type { BrowserWindow, Certificate, WebContents } from "electron";
import { describe, expect, it, vi } from "vitest";
import { installPageSecurity } from "./page-security.js";
import { selectLoginCertificate } from "./login-certificate-picker.js";

const prompt = vi.hoisted(() => vi.fn());
const picker = vi.hoisted(() => ({ answer: vi.fn<() => Promise<number>>(), destroy: vi.fn() }));
vi.mock("electron", () => ({
  dialog: { showMessageBox: prompt },
  BrowserWindow: class {
    webContents = { setWindowOpenHandler: vi.fn(), on: vi.fn(), executeJavaScript: picker.answer };
    isDestroyed = () => false;
    destroy = picker.destroy;
    loadURL = vi.fn();
    once = vi.fn();
    show = vi.fn();
  },
}));
const site = "https://example.test:8889/";
const owner = { isDestroyed: () => false } as BrowserWindow;
const cert = (index: number) => ({
  data: rootCertificates[index], subjectName: `client-${index}`, issuerName: "test issuer",
  serialNumber: String(index), validStart: 1_600_000_000, validExpiry: 1_900_000_000,
} as Certificate);

function fixture(interactive = true) {
  const contents = Object.assign(new EventEmitter(), { isDestroyed: () => false });
  const page = installPageSecurity(contents as unknown as WebContents, owner, interactive, vi.fn());
  function request(url = site, identity = cert(0), mainFrame = true) {
    const callback = vi.fn();
    contents.emit("certificate-error", { preventDefault: vi.fn() }, url, "net::ERR_CERT_AUTHORITY_INVALID", identity, callback, mainFrame);
    return callback;
  }
  return { contents, page, request };
}

describe("browser certificate policy", () => {
  it("retains the failure until a user confirms the exact origin and fingerprint", async () => {
    const { page, request, contents } = fixture();
    expect(request()).not.toHaveBeenCalled();
    expect(page.fail(site, "ERR_CERT_AUTHORITY_INVALID")).toBe(true);
    expect(page.state()?.navigationError.certificate?.fingerprint).toHaveLength(95);
    expect(JSON.stringify(page.state())).not.toContain("BEGIN CERTIFICATE");
    prompt.mockResolvedValueOnce({ response: 0 });
    await expect(page.confirmCertificate()).resolves.toBeUndefined();
    expect(request()).not.toHaveBeenCalled();
    prompt.mockResolvedValueOnce({ response: 1 });
    await expect(page.confirmCertificate()).resolves.toBe(site);
    contents.emit("did-start-navigation", { isMainFrame: true, url: site });
    expect(page.state()).toBeUndefined();
    expect(request()).toHaveBeenCalledExactlyOnceWith(true);
    expect(request(site, cert(1))).not.toHaveBeenCalled();
    expect(request("https://example.test/")).not.toHaveBeenCalled();
    expect(request(site, cert(0), false)).not.toHaveBeenCalled();
    contents.emit("did-start-navigation", { isMainFrame: true, url: "https://another.test/" });
    expect(request()).not.toHaveBeenCalled();
  });

  it("does not approve stale or hidden requests", async () => {
    const { page, request } = fixture();
    request();
    page.fail(site, "ERR_CERT_AUTHORITY_INVALID");
    prompt.mockResolvedValueOnce({ response: 1 });
    const pending = page.confirmCertificate();
    page.dispose();
    expect(await pending).toBeUndefined();
    const hidden = fixture(false);
    expect(hidden.request()).not.toHaveBeenCalled();
    expect(hidden.page.fail(site, "ERR_CERT_AUTHORITY_INVALID")).toBe(false);
    const cancel = vi.fn();
    hidden.contents.emit("select-client-certificate", { preventDefault: vi.fn() }, site, [cert(0)], cancel);
    expect(cancel).toHaveBeenCalledExactlyOnceWith();
  });

  it("selects only the user-confirmed login certificate, cancelling without a default", async () => {
    const signal = new AbortController().signal;
    const list = [cert(0), cert(1), cert(2), cert(3)];
    picker.answer.mockResolvedValueOnce(-1).mockResolvedValueOnce(3).mockResolvedValueOnce(99);
    expect(await selectLoginCertificate(owner, site, [cert(0)], signal)).toBeUndefined();
    expect(await selectLoginCertificate(owner, site, list, signal)).toBe(list[3]);
    expect(await selectLoginCertificate(owner, site, list, signal)).toBeUndefined();
    expect(picker.destroy).toHaveBeenCalledTimes(3);
  });
});
