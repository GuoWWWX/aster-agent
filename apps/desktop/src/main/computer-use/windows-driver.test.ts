import { execFile, spawn } from "node:child_process";
import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { promisify } from "node:util";
import { describe, expect, it, vi } from "vitest";
import { z } from "zod";
import { computerUseArgumentsSchema, DEFAULT_COMPUTER_USE_CONFIGURATION, type ComputerUseConfiguration } from "@agent/protocol";
import { WindowsComputerController } from "./windows-computer-controller.js";
import { ComputerApplicationPermissions, type ComputerAccessDecision } from "./computer-application-permissions.js";
import source from "./windows-driver.ps1";
import virtualDisplaySource from "./windows-virtual-display.cs";
const exec = promisify(execFile);
async function nativeSession(script: string, driver = source) {
  const prefix = driver.slice(0, driver.indexOf("[AsterComputer]::Init()"));
  const command = "$ErrorActionPreference='Stop';[Console]::InputEncoding=[Text.Encoding]::UTF8;try {& ([ScriptBlock]::Create([Console]::In.ReadToEnd()))} catch {[Console]::Error.WriteLine($_.Exception.ToString());exit 1}";
  const child = exec("powershell.exe", ["-NoProfile", "-NonInteractive", "-Command", command], { windowsHide: true, timeout: 20000 });
  child.child.stdin?.end(`${prefix}\n${script}\n`);
  try { return await child; } catch (error) {
    if (error instanceof Error && "code" in error && "stdout" in error && "stderr" in error) throw new Error(`Native test exited ${String(error.code)}: ${String(error.stdout)} ${String(error.stderr)}`, { cause: error });
    throw error;
  }
}
describe("Windows native control boundary", () => {
  it.runIf(process.platform === "win32")("uses per-monitor pixels when the Windows host starts system-aware", async () => {
    const result = await nativeSession(`
Add-Type -TypeDefinition '
using System;
using System.Runtime.InteropServices;
public static class TestThreadDpi {
  [DllImport("user32.dll")] public static extern IntPtr SetThreadDpiAwarenessContext(IntPtr value);
  [DllImport("user32.dll")] public static extern IntPtr GetThreadDpiAwarenessContext();
  [DllImport("user32.dll")] public static extern int GetAwarenessFromDpiAwarenessContext(IntPtr value);
}
'
$previous = [TestThreadDpi]::SetThreadDpiAwarenessContext([IntPtr]::new(-2))
try {
  [AsterComputer]::Init()
  [TestThreadDpi]::GetAwarenessFromDpiAwarenessContext([TestThreadDpi]::GetThreadDpiAwarenessContext())
} finally {
  [void][TestThreadDpi]::SetThreadDpiAwarenessContext($previous)
}
`);
    expect(result.stdout.trim()).toBe("2");
  }, 25_000);

  it.runIf(process.platform === "win32")("places only the new authorized process on a simulated display without touching real monitors", async () => {
    const fake = virtualDisplaySource.replace("public static LiveMonitor[] EnumerateMonitors() {", `
      public static LiveMonitor[] EnumerateMonitors() {
        Rectangle rect = new Rectangle(-20000, -20000, 1280, 720);
        return new [] { new LiveMonitor { DeviceName="synthetic", Bounds=rect, WorkArea=rect, Primary=false } };
      }
      private static LiveMonitor[] UnusedMonitors() {`);
    expect(fake).not.toEqual(virtualDisplaySource);
    const directory = await mkdtemp(path.join(os.tmpdir(), "aster display fixture "));
    const executable = path.join(directory, "test app.exe");
    try {
      const result = await nativeSession(`
$exe = '${executable.replaceAll("'", "''")}'
Add-Type -ReferencedAssemblies System.Drawing,System.Windows.Forms -TypeDefinition ([Text.Encoding]::UTF8.GetString([Convert]::FromBase64String('${Buffer.from(fake).toString("base64")}')))
Add-Type -ReferencedAssemblies System.Drawing,System.Windows.Forms -OutputAssembly $exe -OutputType WindowsApplication -TypeDefinition @'
using System;
using System.Drawing;
using System.Windows.Forms;
public sealed class SecondaryFixture : Form {
  protected override bool ShowWithoutActivation { get { return true; } }
  protected override CreateParams CreateParams { get { var p=base.CreateParams; p.ExStyle|=0x08000080; return p; } }
  [STAThread] public static void Main() {
    var f = new SecondaryFixture { Text="Aster synthetic", ShowInTaskbar=false, StartPosition=FormStartPosition.Manual,
      Location=new Point(-22000,-22000), Size=new Size(320,200) };
    var timer = new Timer { Interval=12000 };
    timer.Tick += delegate { f.Close(); }; timer.Start();
    Application.Run(f);
  }
}
'@
$session = [pscustomobject]@{}
$session | Add-Member ScriptMethod CheckActive {}
$launch = $null
try {
  $screen = [AsterVirtualDisplay]::Activate(1280,720,$false)
  if ($screen.deviceName -ne "synthetic") { throw 'invalid fixture' }
  $launch = Start-AsterBackgroundApplication $exe $session
  if ($launch.placement -ne 'secondary') {
    $proc = Get-Process -Id $launch.processId -ErrorAction SilentlyContinue
    $matches = @([AsterComputer]::Windows() | Where-Object { $_.executablePath -eq $exe })
    throw "new window not confirmed, process handle $($proc.MainWindowHandle) matching windows $($matches.Length)"
  }
  $h = [IntPtr]::new([long]$launch.windowId)
  if ([AsterVirtualDisplay]::PlaceNewWindow($h, [uint32]$PID)) { throw 'foreign window moved' }
  $bounds = [AsterComputer]::Bounds($h)
  if ($bounds.Left -lt -20000 -or $bounds.Right -gt -18720) { throw 'outside simulated screen' }
  $window = [AsterComputer]::Windows() | Where-Object { $_.windowId -eq $launch.windowId }
  if ($window.isForeground) { throw 'unexpected activation' }
  Write-Output 'position-verified'
} finally {
  [AsterVirtualDisplay]::Cleanup()
  if ($null -ne $launch) {
    $app = Get-Process -Id $launch.processId -ErrorAction SilentlyContinue
    if ($app -and $app.Path -eq $exe) {
      if (!$app.CloseMainWindow() -or !$app.WaitForExit(2000)) { $app.Kill(); [void]$app.WaitForExit(2000) }
    }
  }
}
`);
      expect(result.stdout).toContain("position-verified");
    } finally {
      await rm(directory, { recursive: true, force: true, maxRetries: 5 });
    }
  }, 30_000);
  it.runIf(process.platform === "win32")("does not reposition stable indicators on polling ticks and restores them only when needed", async () => {
    const counted = source.replace('[DllImport("user32.dll",SetLastError=true)] static extern bool SetWindowPos(IntPtr window,IntPtr after,int x,int y,int width,int height,uint flags);',
      '[DllImport("user32.dll",EntryPoint="SetWindowPos",SetLastError=true)] static extern bool NativeSetWindowPos(IntPtr window,IntPtr after,int x,int y,int width,int height,uint flags);public static int PositionChanges;static bool SetWindowPos(IntPtr window,IntPtr after,int x,int y,int width,int height,uint flags){PositionChanges++;return NativeSetWindowPos(window,after,x,y,width,height,flags);}');
    const result = await nativeSession(`
$assembly=[AsterComputer].Assembly
$hint=[Activator]::CreateInstance($assembly.GetType('AsterControlHint'),[object[]]@([Drawing.Rectangle]::new(-20000,-20000,1200,800)))
$counter=$assembly.GetType('AsterControlOverlay').GetField('PositionChanges')
try {
  $hint.Show();[Windows.Forms.Application]::DoEvents()
  $before=$counter.GetValue($null)
  for($i=0;$i -lt 10;$i++){$hint.KeepOnTop()}
  if($counter.GetValue($null) -ne $before){throw 'idle indicator keeps changing z-order'}
  $hint.TopMost=$false;$hint.KeepOnTop()
  if(-not $hint.TopMost -or $counter.GetValue($null) -ne $before+1){throw 'lost topmost indicator not restored'}
  $hint.KeepOnTop()
  if($counter.GetValue($null) -ne $before+1){throw 'restored indicator keeps changing z-order'}
  [Console]::Out.WriteLine('stable indicator verified')
} finally {$hint.Dispose()}
`, counted);
    expect(result.stdout).toContain("stable indicator verified");
  }, 20_000);
  it.runIf(process.platform === "win32")("renders all corners and a capture-excluded, noninteractive control hint on every screen", async () => {
    const result = await nativeSession(`
[AsterComputer]::Init()
$flags=[Reflection.BindingFlags]'NonPublic,Static'
Add-Type -TypeDefinition 'public static class AsterIndicatorOrder { [System.Runtime.InteropServices.DllImport("user32.dll",CharSet=System.Runtime.InteropServices.CharSet.Unicode)] public static extern System.IntPtr FindWindow(string cls,string title); [System.Runtime.InteropServices.DllImport("user32.dll")] static extern System.IntPtr GetTopWindow(System.IntPtr window); [System.Runtime.InteropServices.DllImport("user32.dll")] static extern System.IntPtr GetWindow(System.IntPtr window,uint command); public static bool Above(System.IntPtr a,System.IntPtr b) { for(System.IntPtr w=GetTopWindow(System.IntPtr.Zero);w!=System.IntPtr.Zero;w=GetWindow(w,2)) {if(w==a)return true;if(w==b)return false;}return false;} }'
$taskbar=[AsterIndicatorOrder]::FindWindow('Shell_TrayWnd',$null)
$isEscape=[AsterControlSession].GetMethod('IsEmergencyEscape',$flags)
if(-not $isEscape.Invoke($null,@(0,256,[uint32]27,[uint32]0))){throw 'physical Escape ignored'}
foreach($event in @(@(0,256,27,16),@(0,256,27,18),@(0,257,27,0),@(-1,256,27,0),@(0,256,13,0),@(0,256,16,0),@(0,256,65,0))){
  if($isEscape.Invoke($null,@([int]$event[0],[int]$event[1],[uint32]$event[2],[uint32]$event[3]))){throw 'not a physical Escape press'}
}
$foregroundMethod=[AsterComputer].GetMethod('GetForegroundWindow',$flags)
$foreground=$foregroundMethod.Invoke($null,@())
$point=[AsterComputer+Point]::new();$point.X=[Windows.Forms.Screen]::PrimaryScreen.Bounds.Left+6;$point.Y=[Windows.Forms.Screen]::PrimaryScreen.Bounds.Top+30
$hitTest=[AsterComputer].GetMethod('WindowFromPoint',$flags)
$underCorner=$hitTest.Invoke($null,@($point))
$hintPoint=[AsterComputer+Point]::new();$hintPoint.X=[Windows.Forms.Screen]::PrimaryScreen.Bounds.Left+([Windows.Forms.Screen]::PrimaryScreen.Bounds.Width/2);$hintPoint.Y=[Windows.Forms.Screen]::PrimaryScreen.Bounds.Top+26
$underHint=$hitTest.Invoke($null,@($hintPoint))
$session=[AsterControlSession]::Start()
try {
  if($foregroundMethod.Invoke($null,@()) -ne $foreground){throw 'corner stole focus'}
  if($hitTest.Invoke($null,@($point)) -ne $underCorner){throw 'corner blocks pointer input'}
  if($hitTest.Invoke($null,@($hintPoint)) -ne $underHint){throw 'hint blocks pointer input'}
  $fields=[Reflection.BindingFlags]'NonPublic,Instance'
  $overlays=$session.GetType().GetField('overlays',$fields).GetValue($session)
  if($overlays.Count -ne ([Windows.Forms.Screen]::AllScreens.Count*5)){throw 'missing screen corners or control hint'}
  $hintCount=0
  foreach($overlay in $overlays){
    $styles=$overlay.GetType().GetProperty('CreateParams',$fields).GetValue($overlay,$null).ExStyle
    if(($styles -band 0x080800a0) -ne 0x080800a0 -or $overlay.ShowInTaskbar -or -not $overlay.Visible){throw 'interactive or hidden corner'}
    if($overlay.Text.Length -ne 0){throw 'overlay leaks into window listing'}
    if(-not $overlay.CaptureExcluded){throw 'overlay appears in screen capture'}
    if([AsterComputer]::PathOf($overlay.Handle) -ne ''){throw 'AI can identify control overlay'}
    $screen=[Windows.Forms.Screen]::AllScreens[[int][Math]::Floor($overlays.IndexOf($overlay)/5)].Bounds
    $actual=[AsterComputer]::Bounds($overlay.Handle)
    $position=$overlays.IndexOf($overlay)%5
    if($position -lt 4){
      $left=if($position -eq 1 -or $position -eq 2){$screen.Right-72}else{$screen.Left}
      $top=if($position -ge 2){$screen.Bottom-72}else{$screen.Top}
      if($actual.Left -ne $left -or $actual.Top -ne $top -or $actual.Right-$actual.Left -ne 72 -or $actual.Bottom-$actual.Top -ne 72){throw 'corner is outside physical screen edge'}
    }else{
      $hintCount++
      if($overlay.GetType().GetField('HintText').GetValue($null) -ne '电脑控制中 · ESC 退出'){throw 'incorrect control hint text'}
      if([Math]::Abs((($actual.Left+$actual.Right)/2)-(($screen.Left+$screen.Right)/2)) -gt 1 -or $actual.Top -ne $screen.Top+12){throw 'hint is not centered at screen top'}
    }
    $image=[Drawing.Bitmap]::new($overlay.Width,$overlay.Height)
    try {
      $overlay.DrawToBitmap($image,[Drawing.Rectangle]::new(0,0,$image.Width,$image.Height))
      $blue=0
      for($y=0;$y -lt $image.Height;$y++){for($x=0;$x -lt $image.Width;$x++){$p=$image.GetPixel($x,$y);if($p.B -gt 180 -and $p.R -lt 130){$blue++}}}
      if($position -lt 4 -and ($blue -lt 200 -or $blue -gt ($image.Width*$image.Height/3))){throw 'incorrect corner drawing'}
      if($position -eq 4 -and $blue -lt ($image.Width*$image.Height/2)){throw 'missing blue hint background'}
    } finally {$image.Dispose()}
    $overlay.TopMost=$false;$overlay.KeepOnTop()
    if(-not $overlay.TopMost){throw 'indicator did not regain topmost position'}
    if($taskbar -ne [IntPtr]::Zero -and -not [AsterIndicatorOrder]::Above($overlay.Handle,$taskbar)){throw 'indicator hidden behind taskbar'}
  }
  if($hintCount -ne [Windows.Forms.Screen]::AllScreens.Count){throw 'missing control hint'}
  if($foregroundMethod.Invoke($null,@()) -ne $foreground){throw 'topmost restoration stole focus'}
  [Console]::Out.WriteLine('native session verified')
} finally {$session.Dispose()}
if($overlays.Count -ne 0){throw 'corners retained after stop'}
`);
    expect(result.stderr).toBe(""); expect(result.stdout).toContain("native session verified");
  }, 30_000);
  it.runIf(process.platform === "win32")("preserves layered overlay handles across spurious DisplayChanged events and renders hint text updates cleanly", async () => {
    const result = await nativeSession(`
$assembly=[AsterComputer].Assembly
$flags=[Reflection.BindingFlags]'NonPublic,Instance'
$session=[AsterControlSession]::Start()
try {
  $overlaysField=$session.GetType().GetField('overlays',$flags)
  $initialHandles=@($overlaysField.GetValue($session) | ForEach-Object { $_.Handle })
  $session.SetVirtualDisplayBounds(0,0,0,0)
  $afterHandles=@($overlaysField.GetValue($session) | ForEach-Object { $_.Handle })
  if($initialHandles.Count -ne $afterHandles.Count){throw 'overlay count changed'}
  for($i=0;$i -lt $initialHandles.Count;$i++){
    if($initialHandles[$i] -ne $afterHandles[$i]){throw 'spurious RebuildOverlays recreated overlay window'}
  }
  [Console]::Out.WriteLine('no-flicker handles verified')
} finally {$session.Dispose()}
$hint=[Activator]::CreateInstance($assembly.GetType('AsterControlHint'),[object[]]@([Drawing.Rectangle]::new(-20000,-20000,1200,800)))
try {
  $hint.Show();[Windows.Forms.Application]::DoEvents()
  $beforeWidth=$hint.Width
  $hint.SetText('已切换到更长的一段控制提示文本用于验证原子尺寸更新')
  if($hint.Width -le $beforeWidth){throw 'hint width did not grow after SetText'}
  $bmp=[Drawing.Bitmap]::new($hint.Width,$hint.Height)
  try {
    $hint.DrawToBitmap($bmp,[Drawing.Rectangle]::new(0,0,$bmp.Width,$bmp.Height))
    $blue=0
    for($y=0;$y -lt $bmp.Height;$y++){for($x=0;$x -lt $bmp.Width;$x++){$p=$bmp.GetPixel($x,$y);if($p.B -gt 180 -and $p.R -lt 130){$blue++}}}
    if($blue -lt ($bmp.Width*$bmp.Height/2)){throw 'missing blue layered hint background after SetText'}
  } finally {$bmp.Dispose()}
  [Console]::Out.WriteLine('no-flicker hint verified')
} finally {$hint.Dispose()}
`);
    expect(result.stderr).toBe("");
    expect(result.stdout).toContain("no-flicker handles verified");
    expect(result.stdout).toContain("no-flicker hint verified");
  }, 20_000);
  it.runIf(process.platform === "win32")("keeps the target-window image unchanged while control indicators are visible", async () => {
    const result = await nativeSession(`
[AsterComputer]::Init()
Add-Type -ReferencedAssemblies System.Windows.Forms,System.Drawing -TypeDefinition 'public sealed class AsterTestSurface : System.Windows.Forms.Form { protected override bool ShowWithoutActivation {get{return true;}} }'
$surface=[AsterTestSurface]::new();$session=$null
try {
  $screen=[Windows.Forms.Screen]::PrimaryScreen.Bounds
  $surface.FormBorderStyle='None';$surface.StartPosition='Manual';$surface.ShowInTaskbar=$false;$surface.BackColor=[Drawing.Color]::Lime
  $surface.Bounds=[Drawing.Rectangle]::new(-20000,-20000,400,100)
  $surface.Show();$surface.Refresh();[Windows.Forms.Application]::DoEvents()
  $painted=$false;$paintTimer=[Diagnostics.Stopwatch]::StartNew()
  do {
    $surface.Refresh();[Windows.Forms.Application]::DoEvents()
    try { $before=[AsterComputer]::Capture($surface.Handle) }
    catch {
      # The first PrintWindow call can return a blank frame before DWM paints the offscreen form.
      if($_.Exception.GetBaseException().Message -ne 'CAPTURE_UNAVAILABLE'){throw}
      Start-Sleep -Milliseconds 25
      continue
    }
    $stream=[IO.MemoryStream]::new([Convert]::FromBase64String($before.data));$bitmap=[Drawing.Bitmap]::new($stream)
    try {$pixel=$bitmap.GetPixel(50,50);$painted=$pixel.G -eq 255 -and $pixel.R -eq 0 -and $pixel.B -eq 0} finally {$bitmap.Dispose();$stream.Dispose()}
    if(-not $painted){Start-Sleep -Milliseconds 25}
  } while(-not $painted -and $paintTimer.ElapsedMilliseconds -lt 2000)
  if(-not $painted){throw 'offscreen fixture did not finish its first paint'}
  $session=[AsterControlSession]::Start()
  $after=[AsterComputer]::Capture($surface.Handle)
  if($before.data -ne $after.data){throw 'control indicator leaked into target screenshot'}
  if(@([AsterComputer]::Windows() | Where-Object { $_.windowId -eq $surface.Handle.ToInt64().ToString() }).Count -ne 0){throw 'control-process windows exposed to AI'}
  [Console]::Out.WriteLine('capture isolated')
} finally {if($null -ne $session){$session.Dispose()};$surface.Dispose()}
`);
    expect(result.stderr).toBe(""); expect(result.stdout).toContain("capture isolated");
  }, 30_000);
  it.runIf(process.platform === "win32")("exits the native helper on a physical Escape without sending keys to the user's desktop", async () => {
    const result = await nativeSession(`
$session=[AsterControlSession]::Start()
$event=[Runtime.InteropServices.Marshal]::AllocHGlobal(32)
try {
  [Runtime.InteropServices.Marshal]::WriteInt32($event,0,27)
  [Runtime.InteropServices.Marshal]::WriteInt32($event,8,0)
  [Console]::Out.WriteLine('session ready')
  $callback=$session.GetType().GetMethod('OnKeyboard',[Reflection.BindingFlags]'NonPublic,Instance')
  $callback.Invoke($session,@(0,[IntPtr]256,$event))|Out-Null
  Start-Sleep -Seconds 5
  throw 'Escape failed to stop the helper'
} finally {[Runtime.InteropServices.Marshal]::FreeHGlobal($event);$session.Dispose()}
`);
    expect(result.stderr).toBe(""); expect(result.stdout).toContain("session ready");
  }, 30_000);
  it.runIf(process.platform === "win32")("clears active annotations on first Escape without exiting, then exits on the second Escape", async () => {
    const result = await nativeSession(`
$session=[AsterControlSession]::Start()
$ms=[IO.MemoryStream]::new()
$sw=[IO.StreamWriter]::new($ms,[Text.UTF8Encoding]::new($false));$sw.AutoFlush=$true
[AsterComputer]::BindNotificationWriter($session,$sw)
$event=[Runtime.InteropServices.Marshal]::AllocHGlobal(32)
$fields=[Reflection.BindingFlags]'NonPublic,Instance'
try {
  [Runtime.InteropServices.Marshal]::WriteInt32($event,0,27)
  [Runtime.InteropServices.Marshal]::WriteInt32($event,8,0)
  $session.SetAnnotationCount(2)
  $overlays=$session.GetType().GetField('overlays',$fields).GetValue($session)
  $hints=@($overlays | Where-Object { $_.GetType().Name -eq 'AsterControlHint' })
  $deadline=[Diagnostics.Stopwatch]::StartNew()
  while($deadline.ElapsedMilliseconds -lt 2000) {
    $text=$hints[0].GetType().GetField('currentText',$fields).GetValue($hints[0])
    if($text -eq '电脑控制中 · ESC 清除标记'){ break }
    Start-Sleep -Milliseconds 20
  }
  if($hints[0].GetType().GetField('currentText',$fields).GetValue($hints[0]) -ne '电脑控制中 · ESC 清除标记'){ throw 'annotation hint text not updated' }
  $callback=$session.GetType().GetMethod('OnKeyboard',$fields)
  # First physical Escape KeyDown clears annotations and keeps session alive
  $res1=$callback.Invoke($session,@(0,[IntPtr]256,$event))
  if($res1.ToInt64() -ne 1){ throw 'first escape was not swallowed' }
  if($session.AnnotationCount -ne 0){ throw 'annotationCount not reset to 0' }
  # Repeated Escape KeyDown before KeyUp must remain swallowed and keep session alive
  $resRepeat=$callback.Invoke($session,@(0,[IntPtr]256,$event))
  if($resRepeat.ToInt64() -ne 1){ throw 'repeat escape was not swallowed' }
  # Physical Escape KeyUp clears the key-repeat guard
  $resUp=$callback.Invoke($session,@(0,[IntPtr]257,$event))
  if($resUp.ToInt64() -ne 1){ throw 'escape keyup was not swallowed' }
  $deadline.Restart()
  $notified=$false
  while($deadline.ElapsedMilliseconds -lt 2000) {
    $hintText=$hints[0].GetType().GetField('currentText',$fields).GetValue($hints[0])
    $written=[Text.Encoding]::UTF8.GetString($ms.ToArray())
    if($hintText -eq '电脑控制中 · ESC 退出' -and $written -match 'annotations_cleared'){ $notified=$true; break }
    Start-Sleep -Milliseconds 20
  }
  if(-not $notified){ throw 'first escape did not restore hint or write event' }
  [Console]::Out.WriteLine('first escape cleared annotations')
  [Console]::Out.Flush()
  # Second physical Escape terminates the helper
  $callback.Invoke($session,@(0,[IntPtr]256,$event))|Out-Null
  Start-Sleep -Seconds 5
  throw 'second escape failed to stop the helper'
} finally {[Runtime.InteropServices.Marshal]::FreeHGlobal($event);$session.Dispose();$sw.Dispose();$ms.Dispose()}
`);
    expect(result.stderr).toBe(""); expect(result.stdout).toContain("first escape cleared annotations");
  }, 30_000);
  it.runIf(process.platform === "win32")("compiles actual Win32/UIAutomation driver and denies unapproved targets", async () => {
    const controller = new WindowsComputerController({ getConfiguration: () => ({ ...DEFAULT_COMPUTER_USE_CONFIGURATION, enabled: true }) });
    try {
      expect(await controller.start()).toMatchObject({ running: true, elevated: false });
      const signal = new AbortController().signal;
      const listed = await controller.execute({ action: "list" }, signal);
      if (!listed.ok) throw new Error(listed.code);
      const windows = z.object({ windows: z.array(z.object({ title: z.string(), authorized: z.boolean() })) }).parse(listed.value).windows;
      expect(windows.every((value) => value.title === "" && !value.authorized)).toBe(true);
      expect(await controller.execute({ action: "observe", windowId: "1" }, signal)).toMatchObject({ ok: false, code: "WINDOW_UNAVAILABLE" });
    } finally { controller.stop(); }
  }, 30_000);
  it.runIf(process.platform === "win32").each(["shared", "background"] as const)("observes and captures only an authorized test window, then applies revocation (%s)", async (workspaceMode) => {
    const directory = await mkdtemp(path.join(os.tmpdir(), "aster-computer-host-"));
    const executable = path.join(directory, "test-window.exe");
    // Offscreen, no activation and no taskbar entry: this fixture cannot steal the user's foreground window.
    const hostSource = `using System; using System.Drawing; using System.Windows.Forms;
public class TestWindow:Form {
  protected override bool ShowWithoutActivation { get { return true; } }
  protected override CreateParams CreateParams { get { var p=base.CreateParams;p.ExStyle|=0x08000080;return p; } }
  [STAThread] public static void Main() { var f=new TestWindow(); f.Text="Aster computer boundary fixture";f.ShowInTaskbar=false;f.StartPosition=FormStartPosition.Manual;f.Location=new Point(-20000,-20000);f.Size=new Size(320,200);f.Controls.Add(new Label { Text="authorized content",AutoSize=true });f.Controls.Add(new TextBox { AccessibleName="Test editor", Top=60, Text="before" });Application.Run(f); }
}`;
    const compile = `Add-Type -TypeDefinition @'\n${hostSource}\n'@ -ReferencedAssemblies System.Drawing,System.Windows.Forms -OutputAssembly '${executable.replaceAll("'", "''")}' -OutputType WindowsApplication`;
    await exec("powershell.exe", ["-NoProfile", "-NonInteractive", "-EncodedCommand", Buffer.from(compile, "utf16le").toString("base64")], { windowsHide: true, timeout: 15000 });
    const host = spawn(executable, [], { windowsHide: true, stdio: "ignore" });
    const configuration: ComputerUseConfiguration = { ...DEFAULT_COMPUTER_USE_CONFIGURATION, enabled: true, workspaceMode,
      applications: [{ id: "11111111-1111-4111-8111-111111111111", name: "Fixture", executablePath: executable, enabled: true }] };
    const prompt = vi.fn<() => Promise<ComputerAccessDecision>>().mockResolvedValue("session");
    const store = { getConfiguration: () => configuration, saveConfiguration: (value: ComputerUseConfiguration) => Object.assign(configuration, value) };
    const controller = new WindowsComputerController(store, new ComputerApplicationPermissions(store, prompt));
    try {
      await controller.start(); let signal = new AbortController().signal;
      let windowId = "";
      await vi.waitFor(async () => {
        const result = await controller.execute({ action: "list" }, signal);
        if (!result.ok) throw new Error(result.code);
        const windows = z.object({ windows: z.array(z.object({ windowId: z.string(), title: z.string(), authorized: z.boolean() })) }).parse(result.value).windows;
        const authorized = windows.filter((value) => value.authorized);
        expect(authorized).toHaveLength(1); windowId = authorized[0]!.windowId;
      }, { timeout: 5000, interval: 100 });
      const observed = await controller.execute({ action: "observe", windowId }, signal);
      expect(observed.ok).toBe(true); expect(JSON.stringify(observed)).toContain("authorized content");
      const screenshot = await controller.execute({ action: "screenshot", windowId }, signal);
      if (!screenshot.ok) throw new Error(screenshot.code);
      expect(z.object({ data: z.string() }).parse(screenshot.value).data).toMatch(/^iVBOR/u);
      if (workspaceMode === "background") {
        expect(await controller.execute({ action: "launch", applicationId: configuration.applications[0]!.id }, signal))
          .toMatchObject({ ok: false, code: "BACKGROUND_ALREADY_OPEN" });
        expect(controller.getStatus().virtualDisplay?.active).toBe(false);
        if (!observed.ok) throw new Error(observed.code);
        const edit = z.object({ elements: z.array(z.object({ elementId: z.string(), name: z.string() })) })
          .parse(observed.value).elements.find(item => item.name === "Test editor");
        if (!edit) throw new Error("Test editor not present");
        const input = computerUseArgumentsSchema.parse({ action: "act_element", windowId, elementId: edit.elementId,
          operation: "set_value", value: "after", screenshotAfter: true });
        const result = await controller.execute(input, signal);
        expect(result).toMatchObject({ ok: true, value: { method: "uia_value", mouseMoved: false } });
        if (!result.ok) throw new Error(result.code);
        const after = z.object({ data: z.string().regex(/^iVBOR/u) }).parse(result.value.screenshot);
        expect(after.data).not.toBe(screenshot.value.data);
        expect(JSON.stringify(await controller.execute({ action: "observe", windowId }, signal))).toContain("after");
        const state = await controller.execute({ action: "list" }, signal);
        if (!state.ok) throw new Error(state.code);
        expect(state.value.windows).toContainEqual(expect.objectContaining({ windowId, isForeground: false }));
      }
      configuration.accessMode = "all"; configuration.blockedApplications = [...configuration.applications];
      expect(await controller.execute({ action: "screenshot", windowId }, signal)).toMatchObject({ ok: false, code: "APPLICATION_BLOCKED" });
      configuration.accessMode = "ask"; configuration.blockedApplications = []; configuration.applications = [];
      expect(await controller.execute({ action: "screenshot", windowId }, signal)).toMatchObject({ ok: true });
      expect(await controller.execute({ action: "screenshot", windowId }, signal)).toMatchObject({ ok: true });
      expect(prompt).toHaveBeenCalledOnce(); expect(configuration.applications).toEqual([]);
      controller.stop(); await controller.start(); signal = new AbortController().signal; prompt.mockResolvedValue("deny");
      expect(await controller.execute({ action: "screenshot", windowId }, signal)).toMatchObject({ ok: false, code: "APPLICATION_ACCESS_DENIED" });
      expect(prompt).toHaveBeenCalledTimes(2);
      controller.stop(); await controller.start(); signal = new AbortController().signal; prompt.mockResolvedValue("permanent");
      expect(await controller.execute({ action: "screenshot", windowId }, signal)).toMatchObject({ ok: true });
      expect(configuration.applications).toHaveLength(1);
      controller.stop(); await controller.start(); signal = new AbortController().signal;
      expect(await controller.execute({ action: "screenshot", windowId }, signal)).toMatchObject({ ok: true });
      expect(prompt).toHaveBeenCalledTimes(3);
    } finally {
      controller.stop();
      const stopped = new Promise<void>((resolve) => host.once("exit", () => resolve())); host.kill(); await stopped;
      await rm(directory, { recursive: true, force: true });
    }
  }, 30_000);
  it.runIf(process.platform === "win32")("has valid PowerShell syntax and a native watchdog outside a PowerShell runspace", async () => {
    // The full script is supplied through stdin to avoid the Windows command-line length limit.
    const script = `[Console]::InputEncoding=[Text.Encoding]::UTF8;$text=[Console]::In.ReadToEnd();$tokens=$null;$errors=$null;[Management.Automation.Language.Parser]::ParseInput($text,[ref]$tokens,[ref]$errors)|Out-Null;if($errors.Count){$errors|ForEach-Object Message;exit 1}`;
    const child = exec("powershell.exe", ["-NoProfile", "-NonInteractive", "-Command", script], { windowsHide: true, timeout: 15000 });
    child.child.stdin?.end(source); expect((await child).stderr).toBe("");
  }, 20_000);
});

function assertFixtureDirectory(directory: string): void {
  if (path.dirname(directory) !== path.resolve(os.tmpdir()) || !path.basename(directory).startsWith("aster-input-fixture-")) throw new Error("Unexpected fixture cleanup path");
}
const pasteText = "粘贴中文\nText";
const fixtureSource = `using System;using System.IO;using System.Text;using System.Drawing;using System.Runtime.InteropServices;using System.Windows.Forms;
public sealed class InputFixture:Form {
  [DllImport("user32.dll")] static extern bool SetProcessDPIAware();
  [DllImport("user32.dll")] static extern IntPtr GetForegroundWindow();
  [DllImport("user32.dll")] static extern bool SetForegroundWindow(IntPtr h);
  [DllImport("user32.dll")] static extern short GetAsyncKeyState(int key);
  [DllImport("user32.dll")] static extern bool GetCursorPos(out Point p);
  [DllImport("user32.dll")] static extern bool SetCursorPos(int x,int y);
  static string log;IntPtr previous;Point cursor;DataObject clipboard;RichTextBox editor;
  static void Record(string text){File.AppendAllText(log,text+"\\n",Encoding.UTF8);}
  sealed class Area:Panel {
    string label;public Area(string name){label=name;BackColor=Color.LightBlue;}
    protected override void WndProc(ref Message m){
      if(m.Msg==0x20a||m.Msg==0x20e) Record(label+":"+(m.Msg==0x20a?"vertical":"horizontal")+":"+((short)((m.WParam.ToInt64()>>16)&65535)));
      base.WndProc(ref m);
    }
    protected override void OnMouseDown(MouseEventArgs e){Record("down:"+e.Button);base.OnMouseDown(e);}
    protected override void OnMouseMove(MouseEventArgs e){if(e.Button!=MouseButtons.None)Record("held:"+e.X+":"+e.Y);base.OnMouseMove(e);}
    protected override void OnMouseUp(MouseEventArgs e){Record("up:"+e.Button);base.OnMouseUp(e);}
  }
  protected override void OnShown(EventArgs e){base.OnShown(e);Activate();Record("ready");}
  protected override void OnFormClosing(FormClosingEventArgs e){
    if(GetForegroundWindow()==Handle){SetForegroundWindow(previous);Point current;if(GetCursorPos(out current)&&Bounds.Contains(current))SetCursorPos(cursor.X,cursor.Y);}
    try{if(Clipboard.ContainsText()&&Clipboard.GetText()=="${pasteText.replaceAll("\r", "\\r").replaceAll("\n", "\\n")}"&&clipboard!=null)Clipboard.SetDataObject(clipboard,true);}catch(ExternalException){}
    base.OnFormClosing(e);
  }
  [STAThread]public static void Main(string[] args){
    SetProcessDPIAware();log=args[0];var form=new InputFixture();form.previous=GetForegroundWindow();Point originalCursor;GetCursorPos(out originalCursor);form.cursor=originalCursor;
    try{var current=Clipboard.GetDataObject();form.clipboard=new DataObject();if(current!=null)foreach(string format in current.GetFormats(false)){object value=current.GetData(format,false);if(value!=null)form.clipboard.SetData(format,value);}}catch(ExternalException){}
    form.Text="Aster input-only acceptance fixture";form.FormBorderStyle=FormBorderStyle.None;form.StartPosition=FormStartPosition.CenterScreen;form.Size=new Size(600,360);form.ShowInTaskbar=false;form.KeyPreview=true;
    form.Controls.Add(new Area("left"){Bounds=new Rectangle(0,0,280,210)});form.Controls.Add(new Area("right"){Bounds=new Rectangle(300,0,280,210)});
    form.editor=new RichTextBox{Bounds=new Rectangle(10,230,570,100),Multiline=true};form.editor.TextChanged+=delegate{Record("text:"+Convert.ToBase64String(Encoding.UTF8.GetBytes(form.editor.Text)));};form.Controls.Add(form.editor);
    form.KeyDown+=delegate(object sender,KeyEventArgs e){Record("key:"+e.KeyCode+":"+e.Control+":"+e.Shift+":"+e.Alt);};
    var timer=new Timer{Interval=25};bool wasHeld=false;timer.Tick+=delegate{if(File.Exists(log+".stop")){form.Close();return;}bool held=GetAsyncKeyState(1)<0;if(wasHeld&&!held)Record("released");wasHeld=held;};timer.Start();
    Application.Run(form);timer.Dispose();
  }
}`;

describe.runIf(process.platform === "win32")("Windows actual input", () => {
  it("scrolls under the pointer on both axes, types/pastes and shortcuts in order, drags, and releases on cancellation", async () => {
    const directory = await mkdtemp(path.join(os.tmpdir(), "aster-input-fixture-"));
    const executable = path.join(directory, "input-fixture.exe"), log = path.join(directory, "events.txt");
    const compile = `$ErrorActionPreference='Stop';[Console]::InputEncoding=[Text.Encoding]::UTF8;try{Add-Type -TypeDefinition ([Console]::In.ReadToEnd()) -ReferencedAssemblies System.Drawing,System.Windows.Forms -OutputAssembly '${executable.replaceAll("'", "''")}' -OutputType WindowsApplication}catch{[Console]::Error.WriteLine($_.Exception.ToString());exit 1}`;
    const compiled = exec("powershell.exe", ["-NoProfile", "-NonInteractive", "-Command", compile], { windowsHide: true, timeout: 15000 });
    compiled.child.stdin?.end(fixtureSource); await compiled;
    const host = spawn(executable, [log], { windowsHide: true, stdio: "ignore" });
    const controller = new WindowsComputerController({ getConfiguration: () => ({ ...DEFAULT_COMPUTER_USE_CONFIGURATION, enabled: true,
      applications: [{ id: "11111111-1111-4111-8111-111111111111", name: "Input fixture", executablePath: executable, enabled: true }] }) });
    const events = async (): Promise<string> => readFile(log, "utf8");
    try {
      await vi.waitFor(async () => expect(await events()).toContain("ready"), { timeout: 5000 });
      await controller.start();
      const abort = new AbortController(); const signal = abort.signal;
      const listed = await controller.execute({ action: "list" }, signal);
      if (!listed.ok) throw new Error(listed.code);
      const windows = z.object({ windows: z.array(z.object({ windowId: z.string(), authorized: z.boolean() })) }).parse(listed.value).windows;
      const target = windows.find((window) => window.authorized);
      if (target === undefined) throw new Error("Input fixture was not listed");
      const act = (input: Record<string, unknown>) => controller.execute(computerUseArgumentsSchema.parse({ ...input, windowId: target.windowId }), signal);
      const focused = await act({ action: "focus" });
      if (!focused.ok) throw new Error(`Fixture focus failed: ${focused.code}`);
      expect(await act({ action: "move", x: 90, y: 80 })).toMatchObject({ ok: true });
      expect(await act({ action: "scroll", delta: -2 })).toMatchObject({ ok: true });
      await vi.waitFor(async () => expect(await events()).toContain("left:vertical:-240"));
      expect(await act({ action: "scroll", x: 390, y: 80, delta: 3, axis: "horizontal" })).toMatchObject({ ok: true });
      await vi.waitFor(async () => expect(await events()).toContain("right:horizontal:360"));
      expect(await act({ action: "scroll", delta: -1, axis: "horizontal" })).toMatchObject({ ok: true });
      await vi.waitFor(async () => expect(await events()).toContain("right:horizontal:-120"));
      expect(await act({ action: "sequence", steps: [
        { action: "click", x: 30, y: 260 }, { action: "key", key: "A", modifiers: ["control"] }, { action: "key", key: "Backspace" }, { action: "type", text: "输入😀" },
        { action: "key", key: "A", modifiers: ["control"] }, { action: "paste", text: pasteText },
        { action: "key", key: "F12", modifiers: ["control", "shift"] },
      ] })).toMatchObject({ ok: true, value: { completedSteps: 7 } });
      await vi.waitFor(async () => {
        const history = await events();
        expect(history).toContain(`text:${Buffer.from("输入😀").toString("base64")}`);
        expect(history).toContain(`text:${Buffer.from(pasteText).toString("base64")}`);
        expect(history).toContain("key:F12:True:True:False");
      });
      expect(await act({ action: "drag", path: [{ x: 40, y: 80 }, { x: 140, y: 120 }, { x: 240, y: 80 }], durationMs: 450 })).toMatchObject({ ok: true });
      await vi.waitFor(async () => { const history = await events(); expect(history).toContain("held:"); expect(history).toContain("up:Left"); });
      const before = await events();
      expect(await act({ action: "sequence", steps: [{ action: "move", x: 50, y: 50 }, { action: "move", x: 30000, y: 0 }, { action: "click", x: 50, y: 50 }] }))
        .toMatchObject({ ok: false, code: "POINT_OUTSIDE_WINDOW", completedSteps: 1, failedStep: 2 });
      expect((await events()).slice(before.length)).not.toContain("down:");
      const dragStart = (await events()).length;
      const dragging = controller.execute(computerUseArgumentsSchema.parse({ action: "drag", windowId: target.windowId, path: [{ x: 40, y: 80 }, { x: 240, y: 80 }], durationMs: 5000 }), abort.signal);
      const cancelled = expect(dragging).rejects.toMatchObject({ code: "PROCESS_CANCELLED" });
      await vi.waitFor(async () => expect((await events()).slice(dragStart)).toContain("down:Left"));
      abort.abort(); await cancelled;
      await vi.waitFor(async () => expect((await events()).slice(dragStart)).toContain("released"), { timeout: 1500, interval: 30 });
      expect(controller.getStatus().running).toBe(false);
    } finally {
      controller.stop();
      // Close only this fixture, allowing it to restore focus/pointer and an unchanged test clipboard.
      await writeFile(`${log}.stop`, "stop");
      if (host.exitCode === null) { const exited = new Promise<void>((resolve) => host.once("exit", () => resolve())); await Promise.race([exited, new Promise<void>((resolve) => setTimeout(resolve, 1500))]); }
      if (host.exitCode === null) { const exited = new Promise<void>((resolve) => host.once("exit", () => resolve())); host.kill(); await exited; }
      assertFixtureDirectory(directory);
      await rm(directory, { recursive: true, force: true });
    }
  }, 45_000);

  it("releases only tool-owned inputs, including partial batches, without sending real shortcuts to the desktop", async () => {
    // Replace only the OS input boundary: run the real ownership/cleanup logic with recorded packets.
    const prefix = source.slice(0, source.indexOf("[AsterComputer]::Init()"))
      .replace('[DllImport("user32.dll")] static extern uint SendInput(uint n, Input[] inputs, int size);',
        'public static readonly List<Input> Packets=new List<Input>();public static bool FailNext;static uint SendInput(uint n,Input[] inputs,int size){Packets.AddRange(inputs);if(FailNext){FailNext=false;return n-1;}return n;}');
    const command = "$ErrorActionPreference='Stop';[Console]::InputEncoding=[Text.Encoding]::UTF8;try {& ([ScriptBlock]::Create([Console]::In.ReadToEnd()))}catch{[Console]::Error.WriteLine($_.Exception.ToString());exit 1}";
    const child = exec("powershell.exe", ["-NoProfile", "-NonInteractive", "-Command", command], { windowsHide: true, timeout: 15000 });
    child.child.stdin?.end(`${prefix}\n
$flags=[Reflection.BindingFlags]'NonPublic,Static'
$held=[AsterComputer].GetField('heldInputs',$flags).GetValue($null)
$virtual=[AsterComputer].GetMethod('VirtualKey',$flags)
$release=$virtual.Invoke($null,@([uint16]91,$true));$held.Add($release)
$mouse=[AsterComputer].GetMethod('MouseEvent',$flags).Invoke($null,@([uint32]4));$held.Add($mouse)
[AsterComputer]::ReleaseInputs();[AsterComputer]::ReleaseInputs()
if([AsterComputer]::Packets.Count -ne 2 -or $held.Count -ne 0){throw 'held inputs retained or duplicate release'}
if([AsterComputer]::Packets[0].Data.Key.Flags -ne 3 -or [AsterComputer]::Packets[1].Data.Mouse.Flags -ne 4){throw 'incorrect key/button release'}
$session=[AsterControlSession]::Start();[AsterComputer]::Session=$session
try {
  $window=[AsterComputer].GetMethod('GetForegroundWindow',$flags).Invoke($null,@())
  [AsterComputer]::Packets.Clear()
  [AsterComputer]::Press($window,80,[uint16[]]@(17,16,18,91))
  $actual=@([AsterComputer]::Packets|ForEach-Object {$_.Data.Key.Vk})
  if(($actual -join ',') -ne '17,16,18,91,80,80,91,18,16,17'){throw 'shortcut press/release order is wrong'}
  if($held.Count -ne 0){throw 'shortcut retained input state'}
  [AsterComputer]::Packets.Clear();[AsterComputer]::FailNext=$true
  try {[AsterComputer]::Press($window,80,[uint16[]]@(17));throw 'partial input was accepted'}
  catch {if(-not $_.Exception.ToString().Contains('INPUT_BLOCKED')){throw}}
  if($held.Count -ne 0 -or [AsterComputer]::Packets.Count -ne 6){throw 'partial input was not released'}
    if([AsterComputer]::Packets[4].Data.Key.Vk -ne 80 -or [AsterComputer]::Packets[5].Data.Key.Vk -ne 17){throw 'wrong partial-input release'}
} finally {$session.Dispose()}
[Console]::Out.WriteLine('owned inputs released')
`);
    expect((await child).stdout).toContain("owned inputs released");
  }, 20_000);

  it("tracks physical mouse activity cleanly while ignoring injected events and respects mouse politeness yield", async () => {
    const result = await nativeSession(`
$fields=[Reflection.BindingFlags]'NonPublic,Instance'
$session=[AsterControlSession]::Start()
try {
  if($session.MillisecondsSincePhysicalMouse() -ne [long]::MaxValue){throw 'unexpected initial physical mouse stamp'}
  $session.WaitForUserMouseIdle(300, 500)
  $onMouse=$session.GetType().GetMethod('OnMouse',$fields)
  $ev=[Runtime.InteropServices.Marshal]::AllocHGlobal(32)
  try {
    # Injected mouse move (LLMHF_INJECTED = 1) must be ignored
    [Runtime.InteropServices.Marshal]::WriteInt32($ev,8,0)
    [Runtime.InteropServices.Marshal]::WriteInt32($ev,12,1)
    $onMouse.Invoke($session,@(0,[IntPtr]0x200,$ev))|Out-Null
    if($session.LastPhysicalMouseStamp() -ne 0){throw 'injected mouse move updated physical stamp'}
    # Matching coordinate-bounded restoration move must not mark physical user input
    $session.SuppressCursorMoveTo(123, 456, 500)
    [Runtime.InteropServices.Marshal]::WriteInt32($ev,0,123)
    [Runtime.InteropServices.Marshal]::WriteInt32($ev,4,456)
    [Runtime.InteropServices.Marshal]::WriteInt32($ev,12,0)
    $onMouse.Invoke($session,@(0,[IntPtr]0x200,$ev))|Out-Null
    if($session.LastPhysicalMouseStamp() -ne 0){throw 'suppressed cursor restoration move updated physical stamp'}
    # Physical mouse move (Flags = 0) to another point updates stamp and triggers WaitForUserMouseIdle
    [Runtime.InteropServices.Marshal]::WriteInt32($ev,0,500)
    [Runtime.InteropServices.Marshal]::WriteInt32($ev,4,500)
    [Runtime.InteropServices.Marshal]::WriteInt32($ev,12,0)
    $onMouse.Invoke($session,@(0,[IntPtr]0x200,$ev))|Out-Null
    if($session.LastPhysicalMouseStamp() -eq 0){throw 'physical mouse move did not update stamp'}
    $yielded=$false
    try { $session.WaitForUserMouseIdle(300, 60) } catch { if($_.Exception.ToString().Contains('USER_INPUT_ACTIVE')) { $yielded=$true } else { throw } }
    if(-not $yielded){throw 'active physical mouse did not trigger USER_INPUT_ACTIVE'}
  } finally { [Runtime.InteropServices.Marshal]::FreeHGlobal($ev) }
  $aiCursor=$session.GetType().GetField('aiCursor',$fields).GetValue($session)
  if($null -eq $aiCursor){throw 'missing aiCursor'}
  $session.ShowAiCursor(-20000,-20000,$true)
  $deadline=[Diagnostics.Stopwatch]::StartNew()
  while(-not $aiCursor.Visible -and $deadline.ElapsedMilliseconds -lt 2000){ Start-Sleep -Milliseconds 20 }
  if(-not $aiCursor.Visible){throw 'aiCursor did not become visible'}
  if(-not $aiCursor.CaptureExcluded){throw 'aiCursor is not excluded from capture'}
  if([AsterComputer]::PathOf($aiCursor.Handle) -ne ''){throw 'aiCursor exposed to AI window list'}
  $overlays=$session.GetType().GetField('overlays',$fields).GetValue($session)
  if($overlays.Count -ne ([Windows.Forms.Screen]::AllScreens.Count*5)){throw 'aiCursor polluted overlays list'}
  if([AsterComputer]::PackageFamilyName('Microsoft.WindowsCalculator_11.2502.2.0_x64__8wekyb3d8bbwe') -ne 'Microsoft.WindowsCalculator_8wekyb3d8bbwe'){throw 'unexpected PackageFamilyName result'}
  [Console]::Out.WriteLine('mouse politeness and ai cursor verified')
} finally {$session.Dispose()}
`);
    expect(result.stderr).toBe("");
    expect(result.stdout).toContain("mouse politeness and ai cursor verified");
  }, 30_000);

  it.runIf(process.platform === "win32")("docks an always-visible default AI cursor on start and renders multiple capture-excluded cursors with distinct styles", async () => {
    const result = await nativeSession(`
$fields=[Reflection.BindingFlags]'NonPublic,Instance'
$session=[AsterControlSession]::Start()
try {
  $aiCursor=$session.GetType().GetField('aiCursor',$fields).GetValue($session)
  $cursors=$session.GetType().GetField('aiCursors',$fields).GetValue($session)
  $deadline=[Diagnostics.Stopwatch]::StartNew()
  while($session.VisibleCursorCount -lt 1 -and $deadline.ElapsedMilliseconds -lt 2000){ Start-Sleep -Milliseconds 20 }
  if(-not $aiCursor.Visible -or -not $aiCursor.IsDocked -or -not $aiCursor.CaptureExcluded){ throw 'default cursor did not dock visibly on start' }
  if($session.VisibleCursorCount -ne 1){ throw 'unexpected initial visible cursor count' }
  Start-Sleep -Milliseconds 250
  if(-not $aiCursor.Visible){ throw 'default cursor auto-hid prematurely' }

  $session.ShowAiCursor('conv:a:primary','emerald_chevron','会话A',-20000,-20000,$true,'点击')
  $session.ShowAiCursor('conv:b:primary','violet_spark','会话B',-19900,-19900,$true,'输入')
  $deadline.Restart()
  while($session.VisibleCursorCount -lt 2 -and $deadline.ElapsedMilliseconds -lt 2000){ Start-Sleep -Milliseconds 20 }
  if($session.VisibleCursorCount -ne 2){ throw ("expected 2 visible cursors, got " + $session.VisibleCursorCount) }
  $c1=$cursors['conv:a:primary']; $c2=$cursors['conv:b:primary']
  if($null -eq $c1 -or $null -eq $c2){ throw 'missing multi-cursor instances' }
  if($c1.StyleName -eq $c2.StyleName){ throw 'expected distinct cursor styles' }
  if(-not $c1.CaptureExcluded -or -not $c2.CaptureExcluded){ throw 'multi-cursor instance leaked into capture' }

  $session.RemoveAiCursor('conv:a:primary')
  $session.RemoveAiCursor('conv:b:primary')
  $deadline.Restart()
  while(-not ($aiCursor.Visible -and $aiCursor.IsDocked) -and $deadline.ElapsedMilliseconds -lt 2000){ Start-Sleep -Milliseconds 20 }
  if(-not ($aiCursor.Visible -and $aiCursor.IsDocked -and $session.VisibleCursorCount -eq 1)){ throw 'default cursor did not re-dock after multi-cursor removal' }

  $f1 = [AsterCursorKeyframe]::new(); $f1.TMs=40; $f1.X=-19800; $f1.Y=-19800; $f1.Drawing=$true; $f1.Pulse=$true; $f1.Label='绘制箭头'; $f1.StrokeColor='rgb(37, 99, 235)'
  $f2 = [AsterCursorKeyframe]::new(); $f2.TMs=120; $f2.X=-19600; $f2.Y=-19700; $f2.Drawing=$false; $f2.Pulse=$true; $f2.Label='标注完成'; $f2.StrokeColor=$null
  $session.AnimateAiCursorPath('default','cobalt_classic','Aster AI',[AsterCursorKeyframe[]]@($f1,$f2))
  $deadline.Restart()
  while(($aiCursor.IsPathActive -or $aiCursor.CurrentX -ne -19600 -or $aiCursor.CurrentLabel -ne '标注完成') -and $deadline.ElapsedMilliseconds -lt 2000){ Start-Sleep -Milliseconds 20 }
  if($aiCursor.CurrentX -ne -19600 -or $aiCursor.CurrentY -ne -19700 -or $aiCursor.CurrentLabel -ne '标注完成'){ throw ('unexpected path playback end state: ' + $aiCursor.CurrentX + ',' + $aiCursor.CurrentY + ' ' + $aiCursor.CurrentLabel) }
  if(-not $aiCursor.CaptureExcluded){ throw 'path playback cursor leaked into capture' }

  $f3 = [AsterCursorKeyframe]::new(); $f3.TMs=200; $f3.X=-19500; $f3.Y=-19600; $f3.Drawing=$true; $f3.Pulse=$false; $f3.Label='绘制圆圈'; $f3.StrokeColor='#10B981'
  $f4 = [AsterCursorKeyframe]::new(); $f4.TMs=1200; $f4.X=-19300; $f4.Y=-19400; $f4.Drawing=$false; $f4.Pulse=$true; $f4.Label='标注完成'; $f4.StrokeColor=$null
  $session.SetAnnotationCount(1)
  $session.AnimateAiCursorPath('default','cobalt_classic','Aster AI',[AsterCursorKeyframe[]]@($f3,$f4))
  $deadline.Restart()
  while(-not $aiCursor.IsPathActive -and $deadline.ElapsedMilliseconds -lt 1000){ Start-Sleep -Milliseconds 15 }
  if(-not $aiCursor.IsPathActive){ throw 'path playback did not become active' }
  $session.SetAnnotationCount(0)
  $deadline.Restart()
  while($aiCursor.IsPathActive -and $deadline.ElapsedMilliseconds -lt 1500){ Start-Sleep -Milliseconds 20 }
  if($aiCursor.IsPathActive){ throw 'SetAnnotationCount(0) did not cancel active annotation path' }

  [Console]::Out.WriteLine('always-visible multi-cursor verified')
} finally {$session.Dispose()}
`);
    expect(result.stderr).toBe("");
    expect(result.stdout).toContain("always-visible multi-cursor verified");
  }, 30_000);

  it("filters layout shells in observe and executes act_element via UIA without stealing focus or moving mouse", async () => {
    const directory = await mkdtemp(path.join(os.tmpdir(), "aster-uia-fixture-"));
    const executable = path.join(directory, "uia-fixture.exe");
    const log = path.join(directory, "uia-events.txt");
    const uiaSource = `using System;using System.IO;using System.Text;using System.Drawing;using System.Windows.Forms;
public sealed class UiaFixture:Form {
  protected override bool ShowWithoutActivation { get { return true; } }
  protected override CreateParams CreateParams { get { var p=base.CreateParams;p.ExStyle|=0x08000080;return p; } }
  [STAThread] public static void Main(string[] args) {
    string logPath=args[0];
    var f=new UiaFixture();
    f.Text="Aster UIA direct action fixture";f.ShowInTaskbar=false;f.StartPosition=FormStartPosition.Manual;f.Location=new Point(-20000,-20000);f.Size=new Size(360,240);
    var shell=new Panel{Dock=DockStyle.Fill};
    var innerShell=new Panel{Dock=DockStyle.Fill};
    var btn=new Button{Text="保存修改",Location=new Point(10,40),Size=new Size(90,28)};
    btn.Click+=delegate{File.AppendAllText(logPath,"clicked\\n",Encoding.UTF8);};
    var box=new TextBox{Name="标题输入",AccessibleName="标题输入",Text="初始值",Location=new Point(10,80),Size=new Size(180,24)};
    box.TextChanged+=delegate{File.AppendAllText(logPath,"value:"+box.Text+"\\n",Encoding.UTF8);};
    var chk=new CheckBox{Text="启用自动同步",Location=new Point(10,120),AutoSize=true};
    chk.CheckedChanged+=delegate{File.AppendAllText(logPath,"checked:"+chk.Checked+"\\n",Encoding.UTF8);};
    var label=new Label{Text="说明文案",Location=new Point(10,155),AutoSize=true};
    innerShell.Controls.Add(btn);innerShell.Controls.Add(box);innerShell.Controls.Add(chk);innerShell.Controls.Add(label);
    shell.Controls.Add(innerShell);f.Controls.Add(shell);
    var stopTimer=new Timer{Interval=50};
    stopTimer.Tick+=delegate{if(File.Exists(logPath+".stop")){f.Close();}};
    stopTimer.Start();
    f.Shown+=delegate{File.WriteAllText(logPath,"ready\\n",Encoding.UTF8);};
    Application.Run(f);
    stopTimer.Dispose();
  }
}`;
    const compile = `$ErrorActionPreference='Stop';[Console]::InputEncoding=[Text.Encoding]::UTF8;Add-Type -TypeDefinition ([Console]::In.ReadToEnd()) -ReferencedAssemblies System.Drawing,System.Windows.Forms -OutputAssembly '${executable.replaceAll("'", "''")}' -OutputType WindowsApplication`;
    const compiled = exec("powershell.exe", ["-NoProfile", "-NonInteractive", "-Command", compile], { windowsHide: true, timeout: 15000 });
    compiled.child.stdin?.end(uiaSource);
    await compiled;
    const host = spawn(executable, [log], { windowsHide: true, stdio: "ignore" });
    const configuration: ComputerUseConfiguration = {
      ...DEFAULT_COMPUTER_USE_CONFIGURATION,
      enabled: true,
      applications: [{ id: "11111111-1111-4111-8111-111111111111", name: "UIA Fixture", executablePath: executable, enabled: true }],
    };
    const controller = new WindowsComputerController({ getConfiguration: () => configuration });
    try {
      await vi.waitFor(async () => expect(await readFile(log, "utf8")).toContain("ready"), { timeout: 5000 });
      await controller.start();
      const signal = new AbortController().signal;
      let windowId = "";
      let listedBounds: { x: number; y: number; width: number; height: number } | undefined;
      await vi.waitFor(async () => {
        const listed = await controller.execute({ action: "list" }, signal);
        if (!listed.ok) throw new Error(listed.code);
        const windows = z.object({
          windows: z.array(z.object({
            windowId: z.string(),
            authorized: z.boolean(),
            bounds: z.object({ x: z.number(), y: z.number(), width: z.number(), height: z.number() }).optional(),
            state: z.enum(["normal", "minimized", "maximized"]).optional(),
          })),
        }).parse(listed.value).windows;
        const target = windows.find((w) => w.authorized);
        if (target === undefined) throw new Error("UIA fixture not listed");
        windowId = target.windowId;
        listedBounds = target.bounds;
        expect(target.bounds?.width).toBeGreaterThanOrEqual(360);
        expect(target.bounds?.height).toBeGreaterThanOrEqual(240);
        expect(target.state).toBe("normal");
      }, { timeout: 5000, interval: 100 });

      const interactiveObserved = await controller.execute({
        action: "observe",
        windowId,
        interactiveOnly: true,
      }, signal);
      if (!interactiveObserved.ok) throw new Error(interactiveObserved.code);
      const elements = z.object({
        elements: z.array(z.object({
          elementId: z.string(),
          name: z.string(),
          type: z.string(),
          patterns: z.array(z.string()),
        })),
      }).parse(interactiveObserved.value).elements;
      expect(elements.some((el) => el.name === "说明文案")).toBe(false);
      expect(elements.some((el) => el.type === "ControlType.Pane" && el.name === "")).toBe(false);

      const saveBtn = elements.find((el) => el.name === "保存修改");
      const editBox = elements.find((el) => el.patterns.includes("value"));
      const checkBox = elements.find((el) => el.name === "启用自动同步");
      expect(saveBtn?.patterns).toContain("invoke");
      expect(editBox?.elementId).toMatch(/^e\d+$/u);
      expect(checkBox?.patterns).toContain("toggle");

      const filteredObserved = await controller.execute({
        action: "observe",
        windowId,
        interactiveOnly: true,
        query: "同步",
      }, signal);
      if (!filteredObserved.ok) throw new Error(filteredObserved.code);
      const filteredElements = z.object({
        elements: z.array(z.object({ elementId: z.string(), name: z.string() })),
      }).parse(filteredObserved.value).elements;
      expect(filteredElements).toHaveLength(1);
      expect(filteredElements[0]?.name).toBe("启用自动同步");

      const reObserved = await controller.execute({ action: "observe", windowId, interactiveOnly: true }, signal);
      if (!reObserved.ok) throw new Error(reObserved.code);
      const latestElements = z.object({
        elements: z.array(z.object({ elementId: z.string(), name: z.string(), patterns: z.array(z.string()) })),
      }).parse(reObserved.value).elements;
      const latestBtn = latestElements.find((el) => el.name === "保存修改")!;
      const latestBox = latestElements.find((el) => el.patterns.includes("value"))!;
      const latestCheck = latestElements.find((el) => el.name === "启用自动同步")!;

      const invokeRes = await controller.execute(computerUseArgumentsSchema.parse({
        action: "act_element",
        windowId,
        elementId: latestBtn.elementId,
        operation: "invoke",
      }), signal);
      expect(invokeRes).toMatchObject({ ok: true, value: { performed: true, mouseMoved: false } });
      expect(["uia_invoke", "win32_bm_click"]).toContain(invokeRes.ok ? invokeRes.value.method : undefined);

      const valueRes = await controller.execute(computerUseArgumentsSchema.parse({
        action: "act_element",
        windowId,
        elementId: latestBox.elementId,
        operation: "set_value",
        value: "无鼠标写入",
      }), signal);
      expect(valueRes).toMatchObject({ ok: true, value: { performed: true, method: "uia_value", mouseMoved: false } });

      const toggleRes = await controller.execute(computerUseArgumentsSchema.parse({
        action: "act_element",
        windowId,
        elementId: latestCheck.elementId,
        operation: "toggle",
      }), signal);
      expect(toggleRes).toMatchObject({ ok: true, value: { performed: true, toggleState: "On", mouseMoved: false } });
      expect(["uia_toggle", "win32_bm_click"]).toContain(toggleRes.ok ? toggleRes.value.method : undefined);

      await vi.waitFor(async () => {
        const eventsText = await readFile(log, "utf8");
        expect(eventsText).toContain("clicked");
        expect(eventsText).toContain("value:无鼠标写入");
        expect(eventsText).toContain("checked:True");
      });

      const sequenceRes = await controller.execute(computerUseArgumentsSchema.parse({
        action: "sequence",
        windowId,
        screenshotAfter: true,
        steps: [
          { action: "act_element", elementId: latestBtn.elementId, operation: "invoke", fallbackToClick: false },
          { action: "wait", durationMs: 120 },
          { action: "act_element", elementId: latestCheck.elementId, operation: "toggle", fallbackToClick: false },
        ],
      }), signal);
      expect(sequenceRes.ok).toBe(true);
      if (!sequenceRes.ok) throw new Error(sequenceRes.code);
      const parsedSeq = z.object({
        performed: z.literal(true),
        completedSteps: z.literal(3),
        windowState: z.literal("normal"),
        windowBounds: z.object({ width: z.number().positive(), height: z.number().positive() }),
        stepResults: z.array(z.object({
          step: z.number(),
          elementId: z.string(),
          mouseMoved: z.boolean(),
          toggleState: z.string().optional(),
        })),
        screenshot: z.object({ data: z.string(), width: z.number().positive(), height: z.number().positive() }),
      }).parse(sequenceRes.value);
      expect(parsedSeq.windowBounds).toEqual(expect.objectContaining({
        width: listedBounds?.width,
        height: listedBounds?.height,
      }));
      expect(parsedSeq.screenshot.width).toBe(listedBounds?.width);
      expect(parsedSeq.screenshot.height).toBe(listedBounds?.height);
      expect(parsedSeq.stepResults).toEqual([
        expect.objectContaining({ step: 1, elementId: latestBtn.elementId, mouseMoved: false }),
        expect.objectContaining({ step: 3, elementId: latestCheck.elementId, toggleState: "Off", mouseMoved: false }),
      ]);
      expect(parsedSeq.screenshot.data).toMatch(/^iVBOR/u);
    } finally {
      controller.stop();
      await writeFile(`${log}.stop`, "stop");
      if (host.exitCode === null) {
        const exited = new Promise<void>((resolve) => host.once("exit", () => resolve()));
        await Promise.race([exited, new Promise<void>((resolve) => setTimeout(resolve, 1500))]);
      }
      if (host.exitCode === null) {
        const exited = new Promise<void>((resolve) => host.once("exit", () => resolve()));
        host.kill();
        await exited;
      }
      await rm(directory, { recursive: true, force: true });
    }
  }, 45_000);

  it("tracks AI cursor 1:1 on TrackAt and tolerates minor DWM frame overhangs in ElementBounds", async () => {
    const result = await nativeSession(`
$fields=[Reflection.BindingFlags]'NonPublic,Instance'
$session=[AsterControlSession]::Start()
try {
  $aiCursor=$session.GetType().GetField('aiCursor',$fields).GetValue($session)
  $session.TrackAiCursor('default','cobalt_classic','Aster AI',-19700,-19650,'拖拽')
  $deadline=[Diagnostics.Stopwatch]::StartNew()
  while(($aiCursor.CurrentX -ne -19700 -or $aiCursor.CurrentY -ne -19650 -or $aiCursor.CurrentLabel -ne '拖拽') -and $deadline.ElapsedMilliseconds -lt 1500){
    Start-Sleep -Milliseconds 15
  }
  if($aiCursor.CurrentX -ne -19700 -or $aiCursor.CurrentY -ne -19650 -or $aiCursor.CurrentLabel -ne '拖拽' -or $aiCursor.IsPathActive){
    throw ('TrackAiCursor mismatch: ' + $aiCursor.CurrentX + ',' + $aiCursor.CurrentY + ' ' + $aiCursor.CurrentLabel)
  }
  $win=[AsterComputer+Rect]::new();$win.Left=100;$win.Top=200;$win.Right=500;$win.Bottom=500
  $clipped=[AsterComputer]::ElementBounds($win,[Windows.Rect]::new(96,198,80,40))
  $farOut=[AsterComputer]::ElementBounds($win,[Windows.Rect]::new(50,200,100,80))
  $payload=ConvertTo-Json -InputObject @($clipped,$farOut) -Compress
  [Console]::Out.WriteLine('OVERHANG:' + $payload)
} finally {$session.Dispose()}
`);
    expect(result.stderr).toBe("");
    const line = result.stdout.split(/\r?\n/u).find((item) => item.startsWith("OVERHANG:"));
    expect(line).toBeDefined();
    expect(JSON.parse(line!.slice("OVERHANG:".length))).toEqual([
      { x: 0, y: 0, width: 76, height: 38 },
      null,
    ]);
  }, 30_000);

  it("drags across negative/out-of-window waypoints along moving window bounds with 1:1 TrackAiCursor sync and safe Click packets", async () => {
    const harnessed = source.slice(0, source.indexOf("[AsterComputer]::Init()"))
      .replace(
        '[DllImport("user32.dll")] static extern bool IsWindowVisible(IntPtr h);',
        'static bool IsWindowVisible(IntPtr h){return h==SimWindow;}',
      )
      .replace(
        '[DllImport("user32.dll")] static extern bool GetWindowRect(IntPtr h, out Rect r);',
        'public static readonly IntPtr SimWindow=new IntPtr(999999);public static int SimLeft=400,SimTop=500,SimWidth=360,SimHeight=220,SimMouseX,SimMouseY,RestoredX=-1,RestoredY=-1;public static bool SimLeftDown;public static readonly List<Input> Packets=new List<Input>();static bool GetWindowRect(IntPtr h,out Rect r){if(h==SimWindow){r=new Rect{Left=SimLeft,Top=SimTop,Right=SimLeft+SimWidth,Bottom=SimTop+SimHeight};return true;}r=new Rect();return false;}',
      )
      .replace(
        '[DllImport("user32.dll")] static extern bool IsWindow(IntPtr h);',
        'static bool IsWindow(IntPtr h){return h==SimWindow;}',
      )
      .replace(
        '[DllImport("user32.dll")] static extern IntPtr GetForegroundWindow();',
        'static IntPtr GetForegroundWindow(){return SimWindow;}',
      )
      .replace(
        '[DllImport("user32.dll")] static extern IntPtr WindowFromPoint(Point p);',
        'static IntPtr WindowFromPoint(Point p){return (p.X>=SimLeft && p.Y>=SimTop && p.X<SimLeft+SimWidth && p.Y<SimTop+SimHeight) ? SimWindow : new IntPtr(1);}',
      )
      .replace(
        '[DllImport("user32.dll")] static extern IntPtr GetAncestor(IntPtr h, uint flags);',
        'static IntPtr GetAncestor(IntPtr h,uint flags){return h;}',
      )
      .replace(
        '[DllImport("user32.dll")] static extern uint SendInput(uint n, Input[] inputs, int size);',
        'static uint SendInput(uint n,Input[] inputs,int size){Rectangle vs=System.Windows.Forms.SystemInformation.VirtualScreen;int vw=Math.Max(2,vs.Width),vh=Math.Max(2,vs.Height);foreach(Input inp in inputs){Packets.Add(inp);if(inp.Type==0){if((inp.Data.Mouse.Flags&1u)!=0u){int nx=vs.Left+(int)Math.Round((double)inp.Data.Mouse.X*(vw-1)/65535.0);int ny=vs.Top+(int)Math.Round((double)inp.Data.Mouse.Y*(vh-1)/65535.0);if(SimLeftDown){SimLeft+=nx-SimMouseX;SimTop+=ny-SimMouseY;}SimMouseX=nx;SimMouseY=ny;}if((inp.Data.Mouse.Flags&2u)!=0u)SimLeftDown=true;if((inp.Data.Mouse.Flags&4u)!=0u)SimLeftDown=false;}}return n;}',
      )
      .replace(
        '[DllImport("user32.dll")] static extern short GetAsyncKeyState(int key);',
        'static short GetAsyncKeyState(int key){return 0;}',
      )
      .replace(
        '[DllImport("user32.dll")] static extern bool GetCursorPos(out Point point);',
        'static bool GetCursorPos(out Point point){Rectangle vs=System.Windows.Forms.SystemInformation.VirtualScreen;point=new Point{X=vs.Left+50,Y=vs.Top+50};return true;}',
      )
      .replace(
        '[DllImport("user32.dll")] static extern bool SetCursorPos(int x,int y);',
        'static bool SetCursorPos(int x,int y){RestoredX=x;RestoredY=y;return true;}',
      );
    const command = "$ErrorActionPreference='Stop';[Console]::InputEncoding=[Text.Encoding]::UTF8;try {& ([ScriptBlock]::Create([Console]::In.ReadToEnd()))}catch{[Console]::Error.WriteLine($_.Exception.ToString());exit 1}";
    const child = exec("powershell.exe", ["-NoProfile", "-NonInteractive", "-Command", command], { windowsHide: true, timeout: 20000 });
    child.child.stdin?.end(`${harnessed}\n
$flags=[Reflection.BindingFlags]'NonPublic,Static'
$instFlags=[Reflection.BindingFlags]'NonPublic,Instance'
$held=[AsterComputer].GetField('heldInputs',$flags).GetValue($null)
$vs=[Windows.Forms.SystemInformation]::VirtualScreen
$initLeft=$vs.Left+[Math]::Max(320,[int]($vs.Width/2))
$initTop=$vs.Top+[Math]::Max(280,[int]($vs.Height/2))
[AsterComputer]::SimLeft=$initLeft
[AsterComputer]::SimTop=$initTop
[AsterComputer]::SimWidth=360
[AsterComputer]::SimHeight=220
$session=[AsterControlSession]::Start()
[AsterComputer]::Session=$session
try {
  $h=[AsterComputer]::SimWindow
  $p0=[AsterComputer+Point]::new();$p0.X=160;$p0.Y=20
  $p1=[AsterComputer+Point]::new();$p1.X=160;$p1.Y=-140
  $p2=[AsterComputer+Point]::new();$p2.X=-80;$p2.Y=-200
  [AsterComputer]::Packets.Clear()
  [AsterComputer]::Drag($h,[AsterComputer+Point[]]@($p0,$p1,$p2),'left',160)
  if($held.Count -ne 0 -or [AsterComputer]::SimLeftDown){throw 'held state escaped Drag'}
  $movePkts=@([AsterComputer]::Packets | Where-Object { $_.Type -eq 0 -and ($_.Data.Mouse.Flags -band 1) -ne 0 })
  $downIdx=-1;$upIdx=-1
  for($i=0;$i -lt [AsterComputer]::Packets.Count;$i++){
    $f=[AsterComputer]::Packets[$i].Data.Mouse.Flags
    if($downIdx -lt 0 -and ($f -band 2) -ne 0){$downIdx=$i}
    if(($f -band 4) -ne 0){$upIdx=$i}
  }
  if($movePkts.Count -lt 4 -or $downIdx -le 0 -or $upIdx -le $downIdx){throw 'unexpected Drag SendInput sequence'}
  if([Math]::Abs([AsterComputer]::SimLeft - ($initLeft - 240)) -gt 3 -or [Math]::Abs([AsterComputer]::SimTop - ($initTop - 220)) -gt 3){
    throw ('window drag shifted wrong amount: ' + [AsterComputer]::SimLeft + ',' + [AsterComputer]::SimTop)
  }
  $expCurX=$initLeft - 80; $expCurY=$initTop - 200
  $aiCursor=$session.GetType().GetField('aiCursor',$instFlags).GetValue($session)
  $deadline=[Diagnostics.Stopwatch]::StartNew()
  while(($aiCursor.CurrentLabel -ne '拖拽' -or [Math]::Abs($aiCursor.CurrentX - $expCurX) -gt 2 -or [Math]::Abs($aiCursor.CurrentY - $expCurY) -gt 2) -and $deadline.ElapsedMilliseconds -lt 1500){
    Start-Sleep -Milliseconds 15
  }
  if($aiCursor.IsPathActive -or $aiCursor.CurrentLabel -ne '拖拽' -or [Math]::Abs($aiCursor.CurrentX - $expCurX) -gt 2 -or [Math]::Abs($aiCursor.CurrentY - $expCurY) -gt 2){
    throw ('AI cursor did not track Drag end 1:1: ' + $aiCursor.CurrentX + ',' + $aiCursor.CurrentY + ' label=' + $aiCursor.CurrentLabel)
  }
  if([AsterComputer]::RestoredX -ne ($vs.Left + 50) -or [AsterComputer]::RestoredY -ne ($vs.Top + 50)){throw 'physical cursor not restored after Drag'}

  $badStart=$false
  $neg0=[AsterComputer+Point]::new();$neg0.X=-1;$neg0.Y=20
  try { [AsterComputer]::Drag($h,[AsterComputer+Point[]]@($neg0,$p1),'left',120) } catch {
    if($_.Exception.ToString().Contains('POINT_OUTSIDE_WINDOW')){ $badStart=$true } else { throw }
  }
  if(-not $badStart){throw 'negative drag start was not rejected'}

  [AsterComputer]::Packets.Clear()
  [AsterComputer]::RestoredX=-1;[AsterComputer]::RestoredY=-1
  [AsterComputer]::Click($h,100,90,'left',1)
  if($held.Count -ne 0){throw 'held state escaped Click'}
  $clickDown=@([AsterComputer]::Packets | Where-Object { ($_.Data.Mouse.Flags -band 2) -ne 0 }).Count
  $clickUp=@([AsterComputer]::Packets | Where-Object { ($_.Data.Mouse.Flags -band 4) -ne 0 }).Count
  if($clickDown -ne 1 -or $clickUp -ne 1 -or [Math]::Abs([AsterComputer]::SimMouseX - ([AsterComputer]::SimLeft + 100)) -gt 2 -or [Math]::Abs([AsterComputer]::SimMouseY - ([AsterComputer]::SimTop + 90)) -gt 2){
    throw 'unexpected Click packet or cursor position'
  }
  if([AsterComputer]::RestoredX -ne ($vs.Left + 50)){throw 'physical cursor not restored after Click'}
  [Console]::Out.WriteLine('drag harness verified')
} finally {
  [AsterComputer]::Session=$null
  $session.Dispose()
}
`);
    const result = await child;
    expect(result.stderr).toBe("");
    expect(result.stdout).toContain("drag harness verified");
  }, 30_000);

  it.runIf(process.platform === "win32")("hides stale ready primary cursors once a scoped working slot becomes active", async () => {
    const result = await nativeSession(`
$sessionType=[AsterControlSession]
$session=[Runtime.Serialization.FormatterServices]::GetUninitializedObject($sessionType)
$flags=[Reflection.BindingFlags]'Instance,NonPublic'
$cursorMapField=$sessionType.GetField('aiCursors',$flags)
$cursorMap=[Activator]::CreateInstance($cursorMapField.FieldType)
$cursorMapField.SetValue($session,$cursorMap)
$orderField=$sessionType.GetField('aiCursorOrder',$flags)
$orderField.SetValue($session,[Activator]::CreateInstance($orderField.FieldType))
$dispatcher=[Windows.Forms.Control]::new()
$null=$dispatcher.Handle
$sessionType.GetField('dispatcher',$flags).SetValue($session,$dispatcher)
$sessionType.GetField('active',$flags).SetValue($session,[int]1)
$sessionType.GetField('showAiCursor',$flags).SetValue($session,[int]1)
$sessionType.GetField('hasVirtualDisplay',$flags).SetValue($session,$true)
$sessionType.GetField('virtualDisplayBounds',$flags).SetValue($session,[Drawing.Rectangle]::new(-45000,-45000,1600,900))
function Flush { for($i=0;$i -lt 6;$i++){ [Windows.Forms.Application]::DoEvents(); [Threading.Thread]::Sleep(5) } }
$ready='就绪'; $style='cobalt_classic'; $p='conv:fixture-left:primary'; $w='conv:fixture-left:slot:work'; $other='conv:fixture-right:primary'
try {
  $session.DockAiCursor('default',$style,'default',$ready,$false); Flush
  $session.DockAiCursor($p,$style,'left',$ready,$false)
  $session.DockAiCursor($other,$style,'right',$ready,$false); Flush
  if($session.VisibleCursorCount -ne 2){ throw 'expected two ready cursors' }
  $session.ShowAiCursor($w,$style,'left',-44800,-44750,$false,'observe'); Flush
  if($cursorMap[$p].IsShown -or $session.VisibleCursorCount -ne 2 -or -not $cursorMap[$other].IsShown){ throw 'ready primary not hidden properly' }
  $session.DockAiCursor($p,$style,'left',$ready,$false); Flush
  if($cursorMap[$p].IsShown -or $session.VisibleCursorCount -ne 2){ throw 'repeated ready dock resurrected primary' }
  $session.ShowAiCursor($p,$style,'left',-44810,-44780,$false,'click')
  $session.TrackAiCursor('conv:fixture-left:slot:drag',$style,'left',-44820,-44790,'drag'); Flush
  if(-not $cursorMap[$p].IsShown -or $session.VisibleCursorCount -ne 4){ throw 'working primary or slot hidden' }
  $dp='conv:fixture-dock:primary'; $dw='conv:fixture-dock:win:123'
  $session.DockAiCursor($dp,$style,'dock',$ready,$false)
  $session.DockAiCursor($dw,$style,'dock','background read',$false); Flush
  if($cursorMap[$dp].IsShown -or -not $cursorMap[$dw].IsShown){ throw 'docked win did not hide ready cursor' }
  $session.DockAiCursor($dp,$style,'dock','background read 2',$false)
  $session.DockAiCursor('conv:fixture-dock:slot:second',$style,'dock','background click',$false); Flush
  if(-not $cursorMap[$dp].IsShown -or -not $cursorMap[$dp].IsDocked){ throw 'non-placeholder docked primary hidden' }
  $ap='conv:fixture-path:primary'; $as='conv:fixture-path:slot:trace'
  $session.DockAiCursor($ap,$style,'animation',$ready,$false); Flush
  $kf=[AsterCursorKeyframe]::new(); $kf.X=-44800; $kf.Y=-44820; $kf.Label='annotation'
  $session.AnimateAiCursorPath($as,$style,'animation',[AsterCursorKeyframe[]]@($kf)); Flush
  if($cursorMap[$ap].IsShown -or -not $cursorMap[$as].IsShown){ throw 'animation did not hide ready cursor' }
  [Console]::Out.WriteLine('stale ready cursor verified')
} finally {
  foreach($c in $cursorMap.Values){ $c.Dispose() }
  $dispatcher.Dispose()
}
`);
    expect(result.stderr).toBe("");
    expect(result.stdout).toContain("stale ready cursor verified");
  }, 20_000);
});
