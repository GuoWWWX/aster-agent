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
      const policyTest = `
  public static class ClonePolicyTest {
    public static bool Verify() {
      var primary = new ParsecCloneTopology.DisplayPath { SourceAdapter=1, SourceId=0, TargetId=42, Available=1, Flags=1 };
      var ps = primary; ps.TargetId = 99;
      var third = primary; third.TargetId=55; third.Flags=0;
      var extended = ps; extended.SourceId=1;
      var before = new [] { primary };
      var clone = new [] { ps, primary };
      return System.Runtime.InteropServices.Marshal.SizeOf(typeof(ParsecCloneTopology.DisplayPath)) == 72
        && ParsecCloneTopology.Read() != null
        && ParsecCloneTopology.OnlyNewClone(before, clone, p => p.TargetId == 99)
        && !ParsecCloneTopology.OnlyNewClone(before, clone, p => false)
        && !ParsecCloneTopology.OnlyNewClone(before, new [] { primary, extended }, p => true)
        && !ParsecCloneTopology.OnlyNewClone(before, new [] { primary, ps, third }, p => true)
        && !ParsecCloneTopology.OnlyNewClone(new [] { primary, third }, clone, p => true)
        && !ParsecCloneTopology.OnlyNewClone(before, new [] { ps, ps }, p => true)
        && !ParsecCloneTopology.OnlyNewClone(null, clone, p => true);
    }
  }`;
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
  [IO.File]::WriteAllText($tmp, [Text.Encoding]::UTF8.GetString([Convert]::FromBase64String('${Buffer.from(virtualDisplaySource + policyTest, "utf8").toString("base64")}')), [Text.Encoding]::UTF8)
  Add-Type -Path $tmp -ReferencedAssemblies System.Drawing, System.Windows.Forms
  if (![ClonePolicyTest]::Verify()) { throw 'Unexpected display path policy' }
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
