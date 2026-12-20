import { execFile } from "node:child_process";
import path from "node:path";
import { promisify } from "node:util";
import { describe, expect, it } from "vitest";
import virtualDisplaySource from "./windows-virtual-display.cs";

const exec = promisify(execFile);

describe("Windows virtual display helper", () => {
  it.runIf(process.platform === "win32")(
    "compiles cleanly under PowerShell 5.1 and exposes safe status/cleanup without altering host screens",
    async () => {
      const command = "$ErrorActionPreference='Stop';[Console]::InputEncoding=[Text.Encoding]::UTF8;& ([ScriptBlock]::Create([Console]::In.ReadToEnd()))";
      const powershellExe = path.join(
        process.env.SystemRoot ?? "C:\\Windows",
        "System32/WindowsPowerShell/v1.0/powershell.exe",
      );
      const child = exec(powershellExe, ["-NoProfile", "-NonInteractive", "-Command", command], {
        windowsHide: true,
        timeout: 20_000,
      });
      child.child.stdin?.end(`
$tmp = [IO.Path]::Combine([IO.Path]::GetTempPath(), "aster-vd-test-" + [Guid]::NewGuid().ToString("N") + ".cs")
try {
  [IO.File]::WriteAllText($tmp, [Text.Encoding]::UTF8.GetString([Convert]::FromBase64String('${Buffer.from(virtualDisplaySource, "utf8").toString("base64")}')), [Text.Encoding]::UTF8)
  Add-Type -Path $tmp -ReferencedAssemblies System.Drawing, System.Windows.Forms
  $monitors = [AsterVirtualDisplay]::EnumerateMonitors()
  [AsterVirtualDisplay]::Cleanup()
  [AsterVirtualDisplay]::Cleanup()
  ConvertTo-Json -Compress -InputObject @{
    installed = [bool][AsterVirtualDisplay]::IsDriverInstalled()
    monitorCount = $monitors.Length
    activeAfterCleanup = $null -ne [AsterVirtualDisplay]::GetState()
  }
} finally {
  if (Test-Path -LiteralPath $tmp) { Remove-Item -LiteralPath $tmp -Force -ErrorAction SilentlyContinue }
}
`);
      const result = await child;
      expect(result.stderr).toBe("");
      const parsed = JSON.parse(result.stdout.trim()) as {
        installed: boolean;
        monitorCount: number;
        activeAfterCleanup: boolean;
      };
      expect(typeof parsed.installed).toBe("boolean");
      expect(parsed.monitorCount).toBeGreaterThanOrEqual(1);
      expect(parsed.activeAfterCleanup).toBe(false);
    },
    25_000,
  );
});
