const reasons: Readonly<Record<string, string>> = {
  ERR_CERT_AUTHORITY_INVALID: "网站证书的颁发机构不受信任，请核对证书或联系网站管理员。",
  ERR_CERT_COMMON_NAME_INVALID: "网站证书与访问地址不匹配，请核对域名。",
  ERR_CERT_DATE_INVALID: "网站证书不在有效期内，请检查系统时间和证书有效期。",
  ERR_CERT_REVOKED: "网站证书已被吊销，请停止访问并联系网站管理员。",
  ERR_CERT_INVALID: "网站证书无效，无法验证网站身份。",
  ERR_SSL_CLIENT_AUTH_CERT_NEEDED: "网站要求提供客户端证书，请选择登录证书后重试。",
  ERR_BAD_SSL_CLIENT_AUTH_CERT: "网站未接受客户端证书，请核对所选证书及其有效期。",
  ERR_SSL_PROTOCOL_ERROR: "无法建立 TLS 连接，请核对协议和端口。",
  ERR_SSL_VERSION_OR_CIPHER_MISMATCH: "网站的 TLS 版本或加密套件不受支持。",
  ERR_CONNECTION_TIMED_OUT: "连接网站超时，请检查网络和端口。",
  ERR_TIMED_OUT: "网页加载超时，请检查网络后重试。",
  ERR_NAME_NOT_RESOLVED: "无法解析网站域名，请检查地址和 DNS 设置。",
  ERR_CONNECTION_REFUSED: "网站拒绝连接，请核对服务和端口。",
  ERR_CONNECTION_RESET: "连接被重置，请检查网络和网站服务。",
  ERR_INTERNET_DISCONNECTED: "当前网络已断开，请检查网络连接。",
  ERR_ADDRESS_UNREACHABLE: "无法访问目标地址，请检查网络或 VPN。",
  ERR_TUNNEL_CONNECTION_FAILED: "代理隧道连接失败，请检查代理设置。",
  ERR_PROXY_CONNECTION_FAILED: "无法连接代理服务器，请检查代理设置。",
};

export function browserNavigationError(reason: unknown) {
  const raw = reason instanceof Error ? reason.message : typeof reason === "string" ? reason : "";
  const code = typeof reason === "object" && reason && "code" in reason ? reason.code : undefined;
  if (code === "TOOL_ARGUMENTS_INVALID" || (reason instanceof Error && reason.name === "AbortError")) return null;
  const match = /^(?:net::)?(ERR_[A-Z0-9_]+)\b/iu.exec(raw.trim())?.[1]?.toUpperCase();
  const candidate = typeof code === "string" && /^ERR_[A-Z0-9_]+$/u.test(code) ? code : match;
  if (!candidate || candidate === "ERR_ABORTED" || candidate.length > 80) return null;
  const security = /^ERR_(?:CERT_|SSL_|BAD_SSL_|TLS_)/u.test(candidate);
  if (!security && !reasons[candidate] && !/^net::ERR_/iu.test(raw)) return null;
  const detail = reasons[candidate] ?? (security ? "安全连接失败，请核对网站证书和 TLS 配置。" : "浏览器无法加载网页。");
  return { code: candidate, message: `${detail}（${candidate}）`, retryable: !security };
}
