import { selectLoginCertificate } from "./login-certificate-picker.js";
import { X509Certificate } from "node:crypto";
import { dialog, type BrowserWindow, type Certificate, type WebContents } from "electron";
import { browserNavigationError } from "@agent/core";
import type { ManagedBrowserSession } from "@agent/protocol";

type Failure = NonNullable<ManagedBrowserSession["navigationError"]>;
type CertificateInfo = NonNullable<Failure["certificate"]>;

function label(value: string): string {
  return value.replace(/[\p{Cc}\p{Cf}]/gu, " ").trim().slice(0, 180);
}

function describe(certificate: Certificate): CertificateInfo | undefined {
  try {
    return {
      issuer: label(certificate.issuerName),
      fingerprint: new X509Certificate(certificate.data).fingerprint256,
      expires: new Date(certificate.validExpiry * 1000).toISOString().slice(0, 10),
    };
  } catch { return undefined; }
}

export function installPageSecurity(contents: WebContents, owner: BrowserWindow, interactive: boolean, changed: () => void) {
  let failure: Failure | undefined;
  let failedUrl = "";
  let pending: { url: string; certificate: CertificateInfo; code: string } | undefined;
  let approved: { origin: string; fingerprint: string } | undefined;
  let prompts = new AbortController();
  let selecting = false;
  function clear() {
    failure = undefined;
    pending = undefined;
    failedUrl = "";
    prompts.abort();
    prompts = new AbortController();
  }
  contents.on("did-start-navigation", event => {
    if (!event.isMainFrame || event.isSameDocument) return;
    clear();
    if (approved && URL.parse(event.url)?.origin !== approved.origin) approved = undefined;
    changed();
  });
  contents.on("certificate-error", (event, url, error, certificate, callback, mainFrame) => {
    if (!interactive || !mainFrame) return;
    const site = URL.parse(url);
    const info = describe(certificate);
    if (!info || site?.protocol !== "https:") return;
    const code = error.replace(/^net::/iu, "");
    if (code === "ERR_CERT_AUTHORITY_INVALID" && approved?.origin === site.origin && approved.fingerprint === info.fingerprint) {
      event.preventDefault();
      callback(true);
      return;
    }
    pending = { url, certificate: info, code };
    // Default Chromium policy rejects the unverified connection.
  });
  contents.on("select-client-certificate", (event, url, certificates, callback) => {
    event.preventDefault();
    const signal = prompts.signal;
    const finish = (choice?: Certificate): void => {
      // Electron cancels a client certificate request when called without a selection.
      if (!choice || signal.aborted || contents.isDestroyed()) (callback as (cert?: Certificate) => void)();
      else callback(choice);
    };
    if (!interactive || selecting || signal.aborted) { finish(); return; }
    selecting = true;
    void selectLoginCertificate(owner, url, certificates, signal).then(finish, () => finish())
      .finally(() => { selecting = false; });
  });

  return {
    dispose: () => { prompts.abort(); approved = undefined; },
    state: () => failure && ({ navigationError: failure, url: failedUrl, isLoading: false,
      title: URL.parse(failedUrl)?.host ?? "无法打开网页" }),
    fail(url: string, error: unknown): boolean {
      if (!interactive) return false;
      const site = URL.parse(url);
      if (!site || !["https:", "http:"].includes(site.protocol) || site.username || site.password || url.length > 8192) return false;
      const cert = pending?.url === url ? pending : undefined;
      const reason = browserNavigationError(cert?.code ?? error);
      if (!reason) return false;
      failedUrl = url;
      failure = { ...reason, ...(cert ? { certificate: cert.certificate } : {}) };
      changed();
      return true;
    },
    async confirmCertificate(): Promise<string | undefined> {
      const info = failure?.certificate;
      if (!info || failure?.code !== "ERR_CERT_AUTHORITY_INVALID" || prompts.signal.aborted) return;
      const site = new URL(failedUrl);
      if (site.protocol !== "https:") return;
      const signal = prompts.signal;
      const result = await dialog.showMessageBox(owner, {
        type: "warning", title: "核对网站证书", message: `是否信任 ${site.host} 的这张证书？`,
        detail: `请通过可信渠道与管理员核对 SHA-256 指纹。无法核对时请取消，否则可能泄露登录信息。\n\n${info.fingerprint}\n\n仅限当前标签页的这个站点，离开站点或关页后失效。`,
        buttons: ["取消", "已核对，继续访问"], defaultId: 0, cancelId: 0, noLink: true, signal,
      });
      if (signal.aborted || contents.isDestroyed() || info !== failure?.certificate || result.response !== 1) return;
      approved = { origin: site.origin, fingerprint: info.fingerprint };
      return failedUrl;
    },
  };
}
