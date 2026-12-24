import { execFile } from "node:child_process";
import { promisify } from "node:util";
import source from "./windows-driver.ps1";

const exec = promisify(execFile);
export async function nativeSession(script: string, driver = source) {
  const prefix = driver.slice(0, driver.indexOf("[AsterComputer]::Init()"));
  const command = "$ErrorActionPreference='Stop';[Console]::InputEncoding=[Text.Encoding]::UTF8;try {& ([ScriptBlock]::Create([Console]::In.ReadToEnd()))} catch {[Console]::Error.WriteLine($_.Exception.ToString());exit 1}";
  const child = exec("powershell.exe", ["-NoProfile", "-NonInteractive", "-Command", command], { windowsHide: true, timeout: 20000 });
  child.child.stdin?.end(`${prefix}\n${script}\n`);
  try { return await child; } catch (error) {
    if (error instanceof Error && "code" in error && "stdout" in error && "stderr" in error) throw new Error(`Native test exited ${String(error.code)}: ${String(error.stdout)} ${String(error.stderr)}`, { cause: error });
    throw error;
  }
}
