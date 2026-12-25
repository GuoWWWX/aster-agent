import { execFile } from "node:child_process";
import { promisify } from "node:util";
import source from "./windows-driver.ps1";

const exec = promisify(execFile);
// Limit enumeration to fixture HWNDs before reading any titles or executable paths.
export function fixtureWindowDriver(): string {
  const driver = source.replace(
    '[DllImport("user32.dll")] static extern bool EnumWindows(EnumProc cb, IntPtr p);',
    "public static uint FixturePid;\n"
      + '[DllImport("user32.dll",EntryPoint="EnumWindows")] static extern bool NativeEnumWindows(EnumProc cb,IntPtr p);\n'
      + "static bool EnumWindows(EnumProc cb,IntPtr p) { return NativeEnumWindows((h,param) => { uint pid;"
      + " GetWindowThreadProcessId(h,out pid); return pid != FixturePid || cb(h,param); },p); }",
  );
  if (driver === source) throw new Error("Could not scope window discovery to the fixture process.");
  return driver;
}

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
