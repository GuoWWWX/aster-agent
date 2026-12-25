import { mkdtemp, rm } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { expect, it } from "vitest";
import virtualDisplaySource from "./windows-virtual-display.cs";
import { fixtureWindowDriver, nativeSession } from "./windows-driver-test-session.js";

it.runIf(process.platform === "win32")("discovers a hidden tray app and verifies its original window after single-instance activation", async () => {
  const fake = virtualDisplaySource.replace("public static LiveMonitor[] EnumerateMonitors() {", `
    public static LiveMonitor[] EnumerateMonitors() {
      Rectangle rect = new Rectangle(-20000, -20000, 1280, 720);
      return new [] { new LiveMonitor { DeviceName="synthetic", Bounds=rect, WorkArea=rect, Primary=false } };
    }
    private static LiveMonitor[] UnusedMonitors() {`);
  expect(fake).not.toEqual(virtualDisplaySource);
  const directory = await mkdtemp(path.join(os.tmpdir(), "aster tray fixture "));
  const executable = path.join(directory, "tray app.exe");
  try {
    const result = await nativeSession(`
$exe = '${executable.replaceAll("'", "''")}'
Add-Type -ReferencedAssemblies System.Drawing,System.Windows.Forms -TypeDefinition ([Text.Encoding]::UTF8.GetString([Convert]::FromBase64String('${Buffer.from(fake).toString("base64")}')))
Add-Type -ReferencedAssemblies System.Drawing,System.Windows.Forms -OutputAssembly $exe -OutputType WindowsApplication -TypeDefinition @'
using System;
using System.Drawing;
using System.Windows.Forms;
using System.Threading;
public sealed class TrayFixture : Form {
protected override bool ShowWithoutActivation { get { return true; } }
[STAThread] public static void Main() {
  bool first;
  using(var wake = new EventWaitHandle(false,EventResetMode.AutoReset,"AsterTrayTest" + System.IO.Path.GetDirectoryName(Application.ExecutablePath).GetHashCode(),out first)){
    if (!first) { wake.Set(); return; }
    var f = new TrayFixture { Text="Synthetic tray app", ShowInTaskbar=false, StartPosition=FormStartPosition.Manual,
      Location=new Point(-22000,-22000), Size=new Size(420,280) };
    var handle=f.Handle;
    var timer=new System.Windows.Forms.Timer { Interval=60 };
    int ticks=0;
    timer.Tick += delegate { if(wake.WaitOne(0)) f.Show(); if(++ticks>210)Application.ExitThread(); };
    f.FormClosed += delegate { Application.ExitThread(); };
    timer.Start(); Application.Run();
  }
}
}
'@
[AsterComputer]::Init()
$session=[pscustomobject]@{}
$session | Add-Member ScriptMethod CheckActive {}
$first=[Diagnostics.Process]::Start($exe)
[AsterComputer]::FixturePid = $first.Id
try {
$screen=[AsterVirtualDisplay]::Activate(1280,720,$false)
if ($screen.deviceName -ne 'synthetic') {throw 'invalid fixture'}
$timer=[Diagnostics.Stopwatch]::StartNew()
while ([AsterComputer]::TrayApplications() -notcontains $exe) {
  if($timer.ElapsedMilliseconds -gt 3500){throw 'not detected in tray'}
  Start-Sleep -Milliseconds 90
}
if([AsterComputer]::Windows() | Where-Object { $_.executablePath -eq $exe }){throw 'hidden window exposed'}
if($null -ne [AsterComputer]::FindTrayLaunchTarget($exe)){throw 'owned hidden window qualified for preposition'}
$launch=Start-AsterApplication $exe $session $true
$h=[AsterComputer]::UniqueProcessWindow([uint32]$first.Id)
if($launch.processId -eq $first.Id -or $h -eq [IntPtr]::Zero -or $launch.windowId -ne $h.ToInt64().ToString()){throw 'original process not reused'}
if($launch.placement -ne 'secondary' -or ![AsterVirtualDisplay]::IsOnAiDisplay($h)){throw 'incorrect placement'}
Write-Output 'tray-restored'
} finally {
[AsterVirtualDisplay]::Cleanup()
if(!$first.HasExited -and $first.Path -eq $exe){
  if(!$first.CloseMainWindow() -or !$first.WaitForExit(2000)){ $first.Kill(); [void]$first.WaitForExit(2000) }
}
$first.Dispose()
}
`, fixtureWindowDriver());
    expect(result.stdout).toContain("tray-restored");
  } finally {
    await rm(directory, { recursive: true, force: true, maxRetries: 5 });
  }
}, 30_000);
