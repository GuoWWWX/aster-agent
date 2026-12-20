import { execFile } from "node:child_process";
import path from "node:path";
import { promisify } from "node:util";

const run = promisify(execFile);

/** Windows gets the small notification header from the app identity. In development
 * Electron registers a shortcut using its own executable's product name and icon.
 * Only override the two display values for our per-user development identity.
 */
export async function registerDevelopmentNotificationBrand(appId: string, pngPath: string): Promise<void> {
  if (process.platform !== "win32" || appId !== "com.agent.workbench.development") return;
  const reg = path.join(process.env.SystemRoot ?? "C:\\Windows", "System32", "reg.exe");
  const key = `HKCU\\Software\\Classes\\AppUserModelId\\${appId}`;
  const options = { windowsHide: true, timeout: 4_000 };
  const result = await run(reg, ["query", key], options).catch(() => null);
  const current = result?.stdout ?? "";
  for (const [name, value] of [["IconUri", pngPath], ["DisplayName", "Aster"]] as const) {
    if (current.split(/\r?\n/u).some(line => {
      const match = /^\s*(\w+)\s+REG_(?:EXPAND_)?SZ\s+(.+)$/u.exec(line);
      return match?.[1] === name && match[2] === value;
    })) continue;
    await run(reg, ["add", key, "/v", name, "/t", "REG_EXPAND_SZ", "/d", value, "/f"], options);
  }
}
