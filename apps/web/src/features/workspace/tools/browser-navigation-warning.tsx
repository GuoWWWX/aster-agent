import type { ManagedBrowserSession } from "@agent/protocol";
import { Button } from "@agent/ui";
import { ShieldAlert, WifiOff } from "lucide-react";

type Props = {
  error: NonNullable<ManagedBrowserSession["navigationError"]>;
  url: string;
  onAction: (action: "returnToSafety" | "confirmCertificate" | "reload") => void;
};

export function BrowserNavigationWarning({ error, url, onAction }: Props) {
  const security = /^ERR_(?:CERT_|SSL_|BAD_SSL_|TLS_)/u.test(error.code);
  const client = error.code.includes("CLIENT_AUTH");
  const cert = error.certificate;
  const Icon = security ? ShieldAlert : WifiOff;
  const host = URL.parse(url)?.host;
  return (
    <div role="alert" className="h-full overflow-auto bg-[var(--app-canvas)] px-[clamp(16px,7%,64px)] text-[var(--app-foreground)]">
      <div className="mx-auto flex max-w-[540px] flex-col gap-5 py-[clamp(32px,12vh,140px)]">
        <Icon size={48} strokeWidth={1.7} aria-hidden className="text-[var(--app-destructive)]" />
        <h2 className="text-[1.45em] leading-tight font-semibold">
          {client ? "客户端证书验证失败" : security ? "您的连接不是私密连接" : "无法访问此网站"}
        </h2>
        <div className="space-y-2 leading-relaxed">
          <p className="font-medium [overflow-wrap:anywhere]">{host}</p>
          <p>{error.message.replace(/（ERR_[A-Z0-9_]+）$/u, "")}</p>
          {security && !client && <p>在确认网站身份前，请勿输入密码或其他敏感信息。</p>}
          <p className="font-mono text-[0.86em] [overflow-wrap:anywhere] text-[var(--app-muted-foreground)]">NET::{error.code}</p>
        </div>
        {security && <details className="rounded-xl border border-[var(--app-border)] p-3 text-[0.92em]">
          <summary className="cursor-pointer select-none">高级</summary>
          <div className="mt-3 space-y-2 leading-relaxed [overflow-wrap:anywhere]">
            {cert ? <>
              <p>颁发者 {cert.issuer || "未知"}</p>
              <p>有效期至 {cert.expires}</p>
              <p>SHA-256 指纹</p>
              <code className="block text-[0.9em] select-text">{cert.fingerprint}</code>
              {error.code === "ERR_CERT_AUTHORITY_INVALID" &&
                <Button variant="outline" onClick={() => onAction("confirmCertificate")}>核对证书并继续…</Button>}
            </> : <p>{client ? "请确认登录证书已安装且仍在有效期内。" : "请向网站管理员核对证书链和访问地址。"}</p>}
          </div>
        </details>}
        <div className="flex flex-wrap items-center justify-between gap-3">
          <Button variant="outline" onClick={() => onAction("reload")}>重新加载</Button>
          <Button onClick={() => onAction("returnToSafety")}>{security ? "返回安全连接" : "返回"}</Button>
        </div>
      </div>
    </div>
  );
}
