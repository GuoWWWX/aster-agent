import { readFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import type { LocalBrowserCdpPluginConfig } from "@agent/protocol";
import type { BrowserDiscoveryDeps } from "./browser-discovery.js";
import { validateCdpHttpEndpoint, validateLoopbackWebSocketUrl } from "./cdp-client.js";

// The user-enabled Chrome 144+ endpoint exposes DevToolsActivePort but can
// return 404 for /json/version. Chrome itself asks the user before attaching.
export async function runningChromeEndpoint(config: LocalBrowserCdpPluginConfig, deps: BrowserDiscoveryDeps = {}): Promise<string | null> {
  if (config.connectionMode !== "cdp_endpoint" || config.browserTarget !== "chrome") return null;
  const endpoint = validateCdpHttpEndpoint(config.cdpEndpointUrl);
  if (endpoint.protocol !== "http:" || !endpoint.port || !["localhost", "127.0.0.1"].includes(endpoint.hostname)) return null;
  const platform = deps.platform ?? process.platform;
  const env = deps.env ?? process.env;
  const root = platform === "win32"
    ? env.LOCALAPPDATA && path.join(env.LOCALAPPDATA, "Google", "Chrome", "User Data")
    : platform === "darwin" ? path.join(env.HOME ?? os.homedir(), "Library", "Application Support", "Google", "Chrome")
    : platform === "linux" ? path.join(env.XDG_CONFIG_HOME ?? path.join(env.HOME ?? os.homedir(), ".config"), "google-chrome")
    : undefined;
  if (!root) return null;
  let contents: string;
  try {
    contents = await readFile(path.join(root, "DevToolsActivePort"), "utf8");
  } catch {
    return null;
  }
  const [port, route] = contents.trim().split(/\r?\n/u);
  if (port !== endpoint.port || !route || !/^\/devtools\/browser\/[a-zA-Z0-9_-]+$/u.test(route)) return null;
  return validateLoopbackWebSocketUrl(`ws://127.0.0.1:${endpoint.port}${route}`);
}
