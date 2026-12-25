import { mkdtemp, rm } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { expect, it } from "vitest";
import displaySource from "./windows-virtual-display.cs";
import { fixtureWindowDriver, nativeSession } from "./windows-driver-test-session.js";

it.runIf(process.platform === "win32")("positions the verified tray window before its first show and safely restores it", async () => {
  const directory = await mkdtemp(path.join(os.tmpdir(), "aster tray "));
  try {
    const display = displaySource.replace("public static LiveMonitor[] EnumerateMonitors() {", [
      "public static bool SimulateChangedDisplay, SimulateAppBar;",
      "public static LiveMonitor[] EnumerateMonitors() {",
      "  Rectangle target = new Rectangle(-20000,-20000,SimulateChangedDisplay ? 1024 : 1280,720);",
      '  return new [] { new LiveMonitor { DeviceName="synthetic", Bounds=target, WorkArea=SimulateAppBar ? new Rectangle(target.Left,target.Top+32,target.Width,target.Height-32) : target } };',
      "}",
      "private static LiveMonitor[] UnusedMonitors() {",
    ].join("\n"));
    expect(display).not.toBe(displaySource);

    const result = await nativeSession(String.raw`
$root = '${directory.replaceAll("'", "''")}'
$exe = Join-Path $root 'Tray App.exe'
Add-Type -ReferencedAssemblies System.Drawing,System.Windows.Forms -TypeDefinition ([Text.Encoding]::UTF8.GetString([Convert]::FromBase64String('${Buffer.from(display).toString("base64")}')))
Add-Type -ReferencedAssemblies System.Drawing,System.Windows.Forms -OutputAssembly $exe -OutputType WindowsApplication -TypeDefinition @'
using System;
using System.Drawing;
using System.IO;
using System.Runtime.InteropServices;
using System.Windows.Forms;
public sealed class TrayFixture : Form {
  private static string Marker(string name) { return Path.Combine(AppDomain.CurrentDomain.BaseDirectory,name); }
  [DllImport("user32.dll",EntryPoint="SetWindowLongW")] private static extern int SetWindowLong(IntPtr hwnd,int index,int value);
  [DllImport("user32.dll",EntryPoint="GetWindowLongW")] private static extern int GetWindowLong(IntPtr hwnd,int index);
  [DllImport("user32.dll")] private static extern IntPtr SetThreadDpiAwarenessContext(IntPtr context);
  [StructLayout(LayoutKind.Sequential)] private struct Startup {
    public int cb;
    public IntPtr reserved, desktop, title;
    public int x, y, width, height, columns, rows, fill, flags;
    public ushort show, reservedSize;
    public IntPtr reservedData, stdin, stdout, stderr;
  }
  [DllImport("kernel32.dll")] private static extern void GetStartupInfoW(out Startup start);
  protected override bool ShowWithoutActivation { get { return true; } }
  protected override void WndProc(ref Message message) {
    if(message.Msg==0x0018 && message.WParam!=IntPtr.Zero) {
      File.AppendAllLines(Marker("shown"), new [] { Bounds.Left+","+Bounds.Top });
      SetWindowLong(Handle,-20,(GetWindowLong(Handle,-20)&~0x00040000)|0x08000080);
    }
    base.WndProc(ref message);
  }
  [STAThread] public static void Main(string[] args) {
    if(args.Length==0 && File.Exists(Marker("cold"))) {
      Startup start;
      GetStartupInfoW(out start);
      File.AppendAllLines(Marker("cold-startup"),new [] { start.flags+","+start.x+","+start.y+","+start.show });
      return;
    }
    if(args.Length==0) {
      File.AppendAllText(Marker("launch-count"),"launch\n");
      File.WriteAllText(Marker("wake"),"");
      return;
    }
    SetThreadDpiAwarenessContext(new IntPtr(-4));
    using(var main=new TrayFixture { Text="Synthetic tray main", StartPosition=FormStartPosition.Manual,
      Bounds=new Rectangle(-24000,-24000,340,210) })
    using(var auxiliary=new Form { Text="Synthetic auxiliary", FormBorderStyle=FormBorderStyle.FixedToolWindow,
      StartPosition=FormStartPosition.Manual, Bounds=new Rectangle(-24100,-24200,270,190) })
    using(var timer=new Timer { Interval=20 }) {
      var context=new ApplicationContext();
      Form second=null;
      File.WriteAllLines(Marker("ready"),new [] { main.Handle.ToInt64().ToString(), auxiliary.Handle.ToInt64().ToString() });
      timer.Tick+=delegate {
        if(File.Exists(Marker("exit"))) { context.ExitThread(); return; }
        if(File.Exists(Marker("ambiguous")) && second==null) {
          second=new Form { Text="Second main", StartPosition=FormStartPosition.Manual, Bounds=new Rectangle(-24000,-24600,300,200) };
          File.WriteAllText(Marker("second"),second.Handle.ToInt64().ToString());
        } else if(!File.Exists(Marker("ambiguous")) && second!=null) {
          second.Dispose(); second=null; File.Delete(Marker("second"));
        }
        if(File.Exists(Marker("wake"))) { File.Delete(Marker("wake")); main.Show(); }
      };
      timer.Start();
      Application.Run(context);
      if(second!=null) second.Dispose();
    }
  }
}
'@
function Wait-Fixture([scriptblock]$condition) {
  $timer=[Diagnostics.Stopwatch]::StartNew()
  while ($timer.ElapsedMilliseconds -lt 4000) {
    if (& $condition) { return }
    Start-Sleep -Milliseconds 20
  }
  throw 'Fixture did not become ready'
}
$start = [Diagnostics.ProcessStartInfo]::new($exe,'host'); $start.UseShellExecute=$false
$app = [Diagnostics.Process]::Start($start)
try {
  [AsterComputer]::Init()
  [AsterComputer]::FixturePid = $app.Id
  $ready = Join-Path $root 'ready'
  $shown = Join-Path $root 'shown'
  $launches = Join-Path $root 'launch-count'
  $second = Join-Path $root 'second'
  $ambiguous = Join-Path $root 'ambiguous'
  Wait-Fixture { (Test-Path -LiteralPath $ready) -and @(Get-Content -LiteralPath $ready).Count -eq 2 }
  $handles = @(Get-Content -LiteralPath $ready)
  $main = [IntPtr]::new([long]$handles[0])
  $auxiliary = [IntPtr]::new([long]$handles[1])
  $original = [AsterComputer]::Bounds($main)
  $auxOriginal = [AsterComputer]::Bounds($auxiliary)
  $screen = [AsterVirtualDisplay]::Activate(1280,720,$true)
  if ($screen.deviceName -ne 'synthetic') { throw 'Unexpected monitor' }
  if ([AsterComputer]::TrayApplications() -notcontains $exe) { throw 'Tray discovery missed the synthetic application' }
  $target = [AsterComputer]::FindTrayLaunchTarget($exe)
  if ($null -eq $target -or $target.Handle -ne $main) { throw 'Unique hidden main window not selected' }
  if ($null -ne [AsterComputer]::FindTrayLaunchTarget((Join-Path $root 'wrong\Tray App.exe'))) { throw 'Matched another path with the same filename' }

  [IO.File]::WriteAllText($ambiguous,'')
  Wait-Fixture { Test-Path -LiteralPath $second }
  if ($null -ne [AsterComputer]::FindTrayLaunchTarget($exe)) { throw 'Ambiguous tray windows matched' }
  if ([AsterVirtualDisplay]::PrepositionTrayWindow($main,$target.VerifyIdentity,$target.VerifyHiddenMainWindow)) { throw 'A stale unique match still moved' }
  [IO.File]::Delete($ambiguous)
  Wait-Fixture { !(Test-Path -LiteralPath $second) }
  [AsterVirtualDisplay]::SimulateChangedDisplay = $true
  if ([AsterVirtualDisplay]::PrepositionTrayWindow($main,$target.VerifyIdentity,$target.VerifyHiddenMainWindow)) { throw 'Changed topology still moved a window' }
  [AsterVirtualDisplay]::SimulateChangedDisplay = $false

  $cancel = [pscustomobject]@{ Handle = $main }
  $cancel | Add-Member ScriptMethod CheckActive {
    if ([AsterComputer]::Bounds($this.Handle).Left -ge -20000) { throw 'CONTROL_STOPPED' }
  }
  try {
    $null = Start-AsterApplication $exe $cancel $true $true
    throw 'Expected cancellation after hidden placement'
  } catch {
    if ($_.Exception.Message -notmatch 'CONTROL_STOPPED') { throw }
  }
  if ([AsterComputer]::Bounds($main).Left -ne $original.Left -or (Test-Path -LiteralPath $launches) -or (Test-Path -LiteralPath $shown)) {
    $left = [AsterComputer]::Bounds($main).Left
    $tracked = [AsterVirtualDisplay]::GetRelocatedCount()
    throw "Cancellation failed: expected $($original.Left), actual $left, tracked $tracked, launched $(Test-Path -LiteralPath $launches), shown $(Test-Path -LiteralPath $shown)"
  }
  if (![AsterVirtualDisplay]::PrepositionTrayWindow($main,$target.VerifyIdentity,$target.VerifyHiddenMainWindow)) { throw 'Could not preposition the fixture' }
  if ([AsterVirtualDisplay]::ReturnAllWindows() -ne 1) { throw 'Hidden position was not returned' }
  if ([AsterComputer]::Bounds($main).Left -ne $original.Left -or (Test-Path -LiteralPath $shown)) {
    throw 'Returning a hidden window made it visible or lost its original position'
  }

  $session = [pscustomobject]@{}
  $session | Add-Member ScriptMethod CheckActive {}
  $launch = Start-AsterApplication $exe $session $true $true
  if ($launch.placement -ne 'secondary' -or $launch.windowId -ne $main.ToInt64().ToString()) { throw 'Application was not confirmed on the simulated screen' }
  $first = @(Get-Content -LiteralPath $shown)[0]
  $coords = $first -split ','
  if ([int]$coords[0] -lt -20000 -or [int]$coords[0] -ge -18720 -or [int]$coords[1] -lt -20000 -or [int]$coords[1] -ge -19280) {
    throw "The application first showed outside the simulated screen: $first"
  }
  if (@(Get-Content -LiteralPath $launches).Count -ne 1) { throw 'Application launched more than once' }
  if ([AsterComputer]::Bounds($auxiliary).Left -ne $auxOriginal.Left) { throw 'Auxiliary window moved' }
  [AsterVirtualDisplay]::Cleanup()
  if ([AsterComputer]::Bounds($main).Left -lt -20000 -or @(Get-Content -LiteralPath $shown).Count -ne 1) {
    throw 'Cleanup brought the tray window back to the original visible position'
  }
  [IO.File]::WriteAllText((Join-Path $root 'exit'),'')
  if (!$app.WaitForExit(2000)) { throw 'Tray fixture did not exit' }
  [AsterComputer]::FixturePid=0
  [IO.File]::WriteAllText((Join-Path $root 'cold'),'')
  $null = [AsterVirtualDisplay]::Activate(1280,720,$false)
  [AsterVirtualDisplay]::SimulateAppBar = $true
  $cold = Start-AsterApplication $exe $session $true $true
  $startup = @(Get-Content -LiteralPath (Join-Path $root 'cold-startup'))
  if (!$cold.launched -or $cold.placement -ne 'unconfirmed' -or $startup.Count -ne 1) {
    throw 'Cold launch did not use exactly one process or reported a nonexistent window'
  }
  $hints = $startup[0] -split ','
  if (([int]$hints[0] -band 5) -ne 5 -or [int]$hints[1] -ne -19988 -or [int]$hints[2] -ne -19956 -or [int]$hints[3] -ne 4) {
    throw "Cold startup did not get the simulated secondary coordinates: $startup"
  }
  Write-Output 'first-show-and-safe-cleanup-verified'
} finally {
  [AsterVirtualDisplay]::Cleanup()
  [IO.File]::WriteAllText((Join-Path $root 'exit'),'')
  if (!$app.WaitForExit(2000)) { $app.Kill(); [void]$app.WaitForExit(2000) }
  $app.Dispose()
}
`, fixtureWindowDriver());
    expect(result.stdout.trim()).toBe("first-show-and-safe-cleanup-verified");
  } finally {
    await rm(directory, { recursive: true, force: true, maxRetries: 5 });
  }
}, 30_000);
