import { expect, it } from "vitest";
import { nativeSession } from "./windows-driver-test-session.js";
import displaySource from "./windows-virtual-display.cs";
import driver from "./windows-driver.ps1";

it.runIf(process.platform === "win32")("clears annotations and passes physical Escape through on a mounted display", async () => {
  const result = await nativeSession(`
$session=[AsterControlSession]::Start($false)
$event=[Runtime.InteropServices.Marshal]::AllocHGlobal(32)
$flags=[Reflection.BindingFlags]'NonPublic,Instance'
try {
  [Runtime.InteropServices.Marshal]::WriteInt32($event,0,27)
  [Runtime.InteropServices.Marshal]::WriteInt32($event,8,0)
  $callback=$session.GetType().GetMethod('OnKeyboard',$flags)
  $session.SetVirtualDisplayBounds(-1920,0,1920,1080)
  $overlays=$session.GetType().GetField('overlays',$flags).GetValue($session)
  $dispatcher=$session.GetType().GetField('dispatcher',$flags).GetValue($session)
  $flush=[Delegate]::CreateDelegate([Action],$session,'CheckActive')
  function Assert-Overlays([int]$expected) {
    $dispatcher.Invoke($flush)
    if($overlays.Count -ne $expected){throw ('overlay count: '+$overlays.Count+' expected '+$expected)}
    foreach($hint in $overlays){
      if($hint.GetType().Name -ne 'AsterControlHint' -or !$hint.Visible -or
        $hint.GetType().GetField('currentText',$flags).GetValue($hint) -ne '电脑控制中 · ESC 清除标记'){throw 'unexpected overlay'}
    }
  }
  Assert-Overlays 0
  $session.SetAnnotationCount(1)
  Assert-Overlays ([Windows.Forms.Screen]::AllScreens.Count)
  $hints=@($overlays)
  foreach($msg in 256,256,257){
    if($callback.Invoke($session,@(0,[IntPtr]$msg,$event)).ToInt64() -ne 1){throw 'annotation Escape not consumed'}
  }
  if($session.AnnotationCount -ne 0){throw 'annotations left behind'}
  Assert-Overlays 0
  foreach($hint in $hints){if(!$hint.IsDisposed){throw 'hint not disposed'}}
  foreach($msg in 256,256,257){
    if($callback.Invoke($session,@(0,[IntPtr]$msg,$event)).ToInt64() -ne 0){throw 'plain Escape consumed'}
  }
  Start-Sleep -Milliseconds 100
  $session.CheckActive()
  Assert-Overlays 0
  [Console]::WriteLine('virtual escape passed')
} finally { [Runtime.InteropServices.Marshal]::FreeHGlobal($event); $session.Dispose() }
`);
  expect(result.stdout).toContain("virtual escape passed");
}, 30_000);

it("waits for the overlay before moving the real cursor and checks the hit immediately before input", () => {
  const click = driver.slice(driver.indexOf("public static void Click(IntPtr"), driver.indexOf("public static void Drag(IntPtr"));
  expect(click).not.toContain("Send(h,new Input[]{move});");
  expect(click).not.toContain("Thread.Sleep(16)");
  expect(click).toMatch(/RememberAiPoint[\s\S]+Thread\.Sleep\(Session\.ShowAiCursorEnabled \? 55 : 20\)[\s\S]+AtBounds\([\s\S]+HoldAndSend\(h,new Input\[\]\{move,down,up\}/u);
  const drag = driver.slice(driver.indexOf("public static void Drag(IntPtr"), driver.indexOf("public static void Type(IntPtr"));
  expect(drag).toMatch(/ShowAiCursor\([\s\S]+Thread\.Sleep\(45\)[\s\S]+Thread\.Sleep\(16\)[\s\S]+AtBounds\([\s\S]+Send\(h,new Input\[\]\{startMove\}/u);
  for (const action of [click, drag]) {
    expect(action).toContain("RestoreCursorIfUnmoved(savedCursor,hasSaved,startStamp)");
    expect(action).toContain("WaitForUserMouseIdle(320,1500)");
  }
});

it.runIf(process.platform === "win32")("defers overlays through display changes and creates only requested cursors", async () => {
  const result = await nativeSession(`
$flags=[Reflection.BindingFlags]'NonPublic,Instance'
$session=[AsterControlSession]::Start($true,$true)
try {
  $type=$session.GetType()
  $overlays=$type.GetField('overlays',$flags).GetValue($session)
  $cursors=$type.GetField('aiCursors',$flags).GetValue($session)
  function Assert-SilentStart {
    if($overlays.Count -or $cursors.Count -or $session.VisibleCursorCount){throw 'unexpected startup overlay or cursor'}
  }
  Assert-SilentStart
  $type.GetMethod('DisplayChanged',$flags).Invoke($session,@($null,[EventArgs]::Empty))
  $session.SetShowAiCursor($true)
  $session.SetVirtualDisplayBounds(0,0,0,0)
  Assert-SilentStart
  $session.SetVirtualDisplayBounds(-1920,0,1920,1080)
  Assert-SilentStart
  $session.SetAnnotationCount(2)
  $type.GetMethod('DisplayChanged',$flags).Invoke($session,@($null,[EventArgs]::Empty))
  $session.SetAnnotationCount(0)
  $type.GetMethod('DisplayChanged',$flags).Invoke($session,@($null,[EventArgs]::Empty))
  $dispatcher=$type.GetField('dispatcher',$flags).GetValue($session)
  $dispatcher.Invoke([Delegate]::CreateDelegate([Action],$session,'CheckActive'))
  Assert-SilentStart
  $session.DockAiCursor('conv:test:primary','emerald_chevron','test','就绪',$false)
  for($i=0; $i -lt 60 -and $session.VisibleCursorCount -ne 1; $i++){Start-Sleep -Milliseconds 15}
  if($session.VisibleCursorCount -ne 1 -or $cursors['conv:test:primary'].StyleName -ne 'emerald_chevron'){throw 'requested cursor missing'}
  $session.RemoveAiCursor('conv:test:primary')
  $session.DockAiCursor('default','cobalt_classic','test','就绪',$false)
  $session.RemoveAiCursor('default')
  $session.SetShowAiCursor($true)
  $session.SetVirtualDisplayBounds(-1920,0,1920,1080)
  if($session.VisibleCursorCount -ne 0){ throw 'idle cursor returned' }

  $session.SetVirtualDisplayBounds(0,0,0,0)
  if($session.VisibleCursorCount -or $overlays.Count){throw 'stale failed mount'}
  [Console]::WriteLine('deferred startup verified')
} finally { $session.Dispose() }
`);
  expect(result.stdout).toContain("deferred startup verified");
}, 30_000);

it.runIf(process.platform === "win32")("drops reparented calculator content without merging independent windows", async () => {
  const result = await nativeSession(`
Add-Type -ReferencedAssemblies System.Drawing,System.Windows.Forms -TypeDefinition ([Text.Encoding]::UTF8.GetString([Convert]::FromBase64String('${Buffer.from(displaySource).toString("base64")}')))
$type=[AsterVirtualDisplay]
$map=$type.GetField('relocatedWindows',[Reflection.BindingFlags]'Static,NonPublic').GetValue($null)
$placement=$type.GetNestedType('SavedWindowPlacement',[Reflection.BindingFlags]'NonPublic')
$frame=[Windows.Forms.Form]::new()
$content=[Windows.Forms.Form]::new()
try {
  foreach($form in @($frame,$content)) {
    $entry=[Activator]::CreateInstance($placement)
    $entry.ProcessId=[uint32]$PID
    $map.Add($form.Handle,$entry)
  }
  if([AsterVirtualDisplay]::GetRelocatedCount() -ne 2){throw 'two windows from one PID must stay distinct'}
  $content.TopLevel=$false
  $frame.Controls.Add($content)
  if([AsterVirtualDisplay]::GetRelocatedCount() -ne 1 -or $map.ContainsKey($content.Handle)){throw 'child still counted'}
  $frame.Dispose()
  if([AsterVirtualDisplay]::GetRelocatedCount() -ne 0){throw 'closed frame still counted'}
  Write-Output 'root window count verified'
} finally { $frame.Dispose(); $content.Dispose() }
`);
  expect(result.stdout).toContain("root window count verified");
}, 30_000);

it.runIf(process.platform === "win32")("counts an approved new packaged frame already inside the display, but not an existing frame", async () => {
  const fake = displaySource.replace("private static bool IsLaunchDisplayCurrent() {",
    "private static bool IsLaunchDisplayCurrent() { return true; } private static bool OriginalCheck() {");
  const result = await nativeSession(`
Add-Type -ReferencedAssemblies System.Drawing,System.Windows.Forms -TypeDefinition ([Text.Encoding]::UTF8.GetString([Convert]::FromBase64String('${Buffer.from(fake).toString("base64")}')))
$form=[Windows.Forms.Form]::new()
try {
  $form.ShowInTaskbar=$false
  $form.StartPosition='Manual'
  $form.Location=[Drawing.Point]::new(-18500,-18500)
  $form.Show()
  [AsterVirtualDisplay].GetField('activeBounds',[Reflection.BindingFlags]'Static,NonPublic').SetValue($null,[Drawing.Rectangle]::new(-20000,-20000,5000,5000))
  $verify=[Func[IntPtr,bool]]{param($h) $h -eq $form.Handle}
  $moved=$false
  foreach($fresh in @($false,$true,$true)){
    if(![AsterVirtualDisplay]::PlaceVisibleLaunchWindow($form.Handle,$verify,0,$fresh,[ref]$moved) -or $moved){throw 'unexpected movement'}
    if([AsterVirtualDisplay]::GetRelocatedCount() -ne [int]$fresh){throw 'wrong saved frame count'}
  }
  Write-Output 'new frame tracked'
} finally { $form.Dispose() }
`);
  expect(result.stdout).toContain("new frame tracked");
}, 30_000);
