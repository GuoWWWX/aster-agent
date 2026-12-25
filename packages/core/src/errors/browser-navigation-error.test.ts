import { expect, it } from "vitest";
import { toMainAgentError } from "./agent-error.js";
import { toolErrorContent } from "./tool-error.js";

it.each([
  ["ERR_CERT_AUTHORITY_INVALID", "不受信任", false],
  ["ERR_CERT_COMMON_NAME_INVALID", "不匹配", false],
  ["ERR_CERT_DATE_INVALID", "有效期", false],
  ["ERR_CONNECTION_TIMED_OUT", "超时", true],
  ["ERR_CONNECTION_REFUSED", "拒绝", true],
  ["ERR_NAME_NOT_RESOLVED", "域名", true],
  ["ERR_SSL_PROTOCOL_ERROR", "TLS", false],
] as const)("explains %s consistently without sending the URL or suggesting parameter changes", (code, hint, retryable) => {
  const error = Object.assign(new Error(`${code} (-202) loading 'https://example.test/?private=never-log'`), { code });
  const ipc = toMainAgentError(error, { operation: "ipc:managed_browser.navigate" });
  expect(ipc).toMatchObject({ code: "NETWORK_UNAVAILABLE", retryable });
  expect(ipc.message).toContain(hint);
  expect(ipc.message).toContain(code);
  const raw = toolErrorContent(new Error(`net::${code} (-202) loading 'https://example.test/?private=never-log'`), "tool:browser_control");
  expect(JSON.parse(raw)).toMatchObject({ error: ipc.message });
  expect(raw).not.toMatch(/never-log|fix_arguments|提交的数据无效/);
});

it("keeps real validation failures separate from navigation failures", () => {
  const error = Object.assign(new Error("invalid argument: net::ERR_CERT_AUTHORITY_INVALID"), { code: "TOOL_ARGUMENTS_INVALID" });
  expect(toMainAgentError(error, { operation: "tool:browser_control" }).code).toBe("VALIDATION_FAILED");
});
