param([string]$PipeName, [string]$Token, [string]$VirtualDisplayPath = '', [int]$HostPid = 0, [string]$ShowAiCursor = '1', [string]$WorkspaceMode = 'shared')
$ErrorActionPreference = 'Stop'
Add-Type -AssemblyName UIAutomationClient, UIAutomationTypes, System.Drawing, System.Windows.Forms, System.Web.Extensions
Add-Type -ReferencedAssemblies UIAutomationClient, UIAutomationTypes, System.Drawing, System.Windows.Forms, WindowsBase, System.Web.Extensions -TypeDefinition @'
using System;
using System.Collections.Generic;
using System.Diagnostics;
using System.Drawing;
using System.Drawing.Drawing2D;
using System.Drawing.Imaging;
using System.Drawing.Text;
using System.Globalization;
using System.IO;
using System.Runtime.InteropServices;
using System.Text;
using System.Threading;
using System.Web.Script.Serialization;
using System.Windows.Automation;
using System.Windows.Forms;
public sealed class AsterCursorKeyframe {
  public int TMs;
  public int X;
  public int Y;
  public bool Drawing;
  public bool Pulse;
  public string Label;
  public string StrokeColor;
}
// Only this thread owns the hook and overlays; pipe reads and slow UIAutomation calls cannot block Escape.
public sealed class AsterControlSession : IDisposable {
  delegate IntPtr KeyboardHook(int code, IntPtr message, IntPtr data);
  delegate IntPtr MouseHook(int code, IntPtr message, IntPtr data);
  [StructLayout(LayoutKind.Sequential)] struct KeyEvent { public uint Key,Scan,Flags,Time; public UIntPtr Extra; }
  [StructLayout(LayoutKind.Sequential)] struct MouseHookEvent { public int X,Y; public uint MouseData,Flags,Time; public UIntPtr Extra; }
  [DllImport("user32.dll",SetLastError=true)] static extern IntPtr SetWindowsHookEx(int type,KeyboardHook callback,IntPtr module,uint thread);
  [DllImport("user32.dll",SetLastError=true)] static extern IntPtr SetWindowsHookEx(int type,MouseHook callback,IntPtr module,uint thread);
  [DllImport("user32.dll")] static extern bool UnhookWindowsHookEx(IntPtr hook);
  [DllImport("user32.dll")] static extern IntPtr CallNextHookEx(IntPtr hook,int code,IntPtr message,IntPtr data);
  [DllImport("kernel32.dll",CharSet=CharSet.Unicode)] static extern IntPtr GetModuleHandle(string module);
  [DllImport("kernel32.dll")] static extern IntPtr GetCurrentProcess();
  [DllImport("kernel32.dll")] static extern bool TerminateProcess(IntPtr process,uint code);
  public static Action BeforeTerminate;
  internal static void Terminate(uint code) {
    AsterComputer.ReleaseInputs();
    Action cleanup=BeforeTerminate;
    BeforeTerminate=null;
    if(cleanup!=null) { try { cleanup(); } catch {} }
    TerminateProcess(GetCurrentProcess(),code);
  }
  readonly ManualResetEventSlim ready=new ManualResetEventSlim(false);
  readonly List<AsterControlOverlay> overlays=new List<AsterControlOverlay>();
  readonly Dictionary<string,AsterAiCursor> aiCursors=new Dictionary<string,AsterAiCursor>(StringComparer.Ordinal);
  readonly List<string> aiCursorOrder=new List<string>();
  readonly Thread thread;
  Control dispatcher;
  System.Windows.Forms.Timer activeCursorTimer;
  KeyboardHook callback;
  MouseHook mouseCallback;
  IntPtr hook;
  IntPtr mouseHook;
  AsterAiCursor aiCursor;
  Exception failure;
  int active;
  int annotationCount;
  int escapeConsumedByAnnotations;
  string lastOverlayLayoutSignature="";
  int suppressTargetX;
  int suppressTargetY;
  long suppressUntilStamp;
  long lastPhysicalMouseStamp;
  int showAiCursor=1;
  int visibleCursorCount;
  readonly bool deferOverlays;
  volatile bool hasVirtualDisplay;
  bool VirtualPending { get { return deferOverlays && !hasVirtualDisplay; } }
  public bool HasVirtualDisplay { get { return hasVirtualDisplay; } }
  Rectangle virtualDisplayBounds;
  public Action OnAnnotationsCleared;
  public Action<string,string,string,int,int,string,bool,bool> OnAiCursorEvent;
  public int AnnotationCount { get { return Volatile.Read(ref annotationCount); } }
  public bool ShowAiCursorEnabled { get { return Volatile.Read(ref showAiCursor)!=0; } }
  public int VisibleCursorCount { get { return Volatile.Read(ref visibleCursorCount); } }
  AsterControlSession(bool initialShowAiCursor,bool deferOverlays) {
    this.deferOverlays=deferOverlays;
    showAiCursor=initialShowAiCursor ? 1 : 0;
    thread=new Thread(Run);thread.IsBackground=true;thread.SetApartmentState(ApartmentState.STA);thread.Start();
  }
  public static AsterControlSession Start() { return Start(true); }
  public static AsterControlSession Start(bool initialShowAiCursor) { return Start(initialShowAiCursor,false); }
  public static AsterControlSession Start(bool initialShowAiCursor,bool deferOverlays) {
    AsterControlSession session=new AsterControlSession(initialShowAiCursor,deferOverlays);
    if(!session.ready.Wait(5000) || session.failure!=null || Volatile.Read(ref session.active)==0) {
      session.Dispose(); throw new InvalidOperationException("CONTROL_GUARD_UNAVAILABLE",session.failure);
    }
    return session;
  }
  static bool IsEmergencyEscape(int code,int message,uint key,uint flags) {
    // LLKHF_INJECTED: a model's Escape must still work inside the target app without ending the session.
    return code>=0 && (message==0x100 || message==0x104) && key==27 && (flags&0x12)==0;
  }
  static bool IsPhysicalEscapeKeyUp(int code,int message,uint key,uint flags) {
    return code>=0 && (message==0x101 || message==0x105) && key==27 && (flags&0x12)==0;
  }
  public void SetAnnotationCount(int count) {
    int normalized=count<0 ? 0 : count;
    Interlocked.Exchange(ref annotationCount,normalized);
    if(Volatile.Read(ref active)!=0 && dispatcher!=null && dispatcher.IsHandleCreated && !dispatcher.IsDisposed) {
      dispatcher.BeginInvoke(new Action(delegate {
        UpdateHintText(normalized);
        if(normalized==0) CancelActiveAnnotationPathsOnUiThread("就绪");
      }));
    }
  }
  void CancelActiveAnnotationPathsOnUiThread(string idleLabel) {
    foreach(AsterAiCursor c in aiCursors.Values) {
      if(c!=null && !c.IsDisposed && c.IsPathActive) {
        c.CancelPath(idleLabel);
        EmitCursorEvent(c.CursorId,c.StyleName,c.OwnerTag,c.CurrentX,c.CurrentY,idleLabel,false,c.IsShown);
      }
    }
  }
  void ClearOverlays() {
    foreach(AsterControlOverlay overlay in overlays) overlay.Dispose();
    overlays.Clear();
  }
  void UpdateHintText(int count) {
    if(VirtualPending || hasVirtualDisplay) {
      if(VirtualPending || count==0) ClearOverlays();
      else if(overlays.Count==0) RebuildOverlays();
      return;
    }
    foreach(AsterControlOverlay overlay in overlays) {
      AsterControlHint hint=overlay as AsterControlHint;
      if(hint!=null && !hint.IsDisposed) hint.SetText(ResolveHintText(count));
    }
  }
  IntPtr OnKeyboard(int code,IntPtr message,IntPtr data) {
    if(code>=0) {
      KeyEvent input=(KeyEvent)Marshal.PtrToStructure(data,typeof(KeyEvent));
      int msg=message.ToInt32();
      if(IsEmergencyEscape(code,msg,input.Key,input.Flags)) {
        if(Volatile.Read(ref escapeConsumedByAnnotations)!=0) {
          return new IntPtr(1);
        }
        if(Interlocked.Exchange(ref annotationCount,0)>0) {
          Volatile.Write(ref escapeConsumedByAnnotations,1);
          dispatcher.BeginInvoke(new Action(delegate {
            UpdateHintText(0);
            CancelActiveAnnotationPathsOnUiThread("就绪");
            Action handler=OnAnnotationsCleared;
            if(handler!=null) { try { handler(); } catch {} }
          }));
          return new IntPtr(1);
        }
        // With a mounted display, an ordinary Escape belongs to the foreground application.
        if(hasVirtualDisplay) return CallNextHookEx(hook,code,message,data);
        Interlocked.Exchange(ref active,0);
        // Return from the low-level hook promptly. Process exit removes overlays and closes even an elevated pipe.
        // Terminate this disposable helper directly: CLR shutdown inside a WinForms callback can deadlock/crash.
        dispatcher.BeginInvoke(new Action(delegate { Terminate(0); }));
        return new IntPtr(1);
      }
      if(IsPhysicalEscapeKeyUp(code,msg,input.Key,input.Flags)
          && Interlocked.Exchange(ref escapeConsumedByAnnotations,0)!=0) {
        return new IntPtr(1);
      }
    }
    return CallNextHookEx(hook,code,message,data);
  }
  IntPtr OnMouse(int code,IntPtr message,IntPtr data) {
    if(code>=0) {
      MouseHookEvent input=(MouseHookEvent)Marshal.PtrToStructure(data,typeof(MouseHookEvent));
      int msg=message.ToInt32();
      // Ignore injected events (Flags bit 0 = LLMHF_INJECTED, bit 1 = LLMHF_LOWER_IL_INJECTED).
      if((input.Flags&0x03u)==0u) {
        if(msg==0x200) {
          long until=Interlocked.Read(ref suppressUntilStamp);
          if(until!=0 && Stopwatch.GetTimestamp()<=until
              && Math.Abs(input.X-Volatile.Read(ref suppressTargetX))<=1
              && Math.Abs(input.Y-Volatile.Read(ref suppressTargetY))<=1) {
            Interlocked.Exchange(ref suppressUntilStamp,0);
            return CallNextHookEx(mouseHook,code,message,data);
          }
        }
        if(msg==0x200 || msg==0x201 || msg==0x204 || msg==0x207) {
          Interlocked.Exchange(ref lastPhysicalMouseStamp,Stopwatch.GetTimestamp());
        }
      }
    }
    return CallNextHookEx(mouseHook,code,message,data);
  }
  public long LastPhysicalMouseStamp() { return Interlocked.Read(ref lastPhysicalMouseStamp); }
  public void SuppressCursorMoveTo(int x,int y,int durationMs) {
    Volatile.Write(ref suppressTargetX,x);
    Volatile.Write(ref suppressTargetY,y);
    Interlocked.Exchange(ref suppressUntilStamp,Stopwatch.GetTimestamp()+(Stopwatch.Frequency*(long)durationMs)/1000L);
  }
  public long MillisecondsSincePhysicalMouse() {
    long stamp=Interlocked.Read(ref lastPhysicalMouseStamp);
    if(stamp==0) return long.MaxValue;
    long delta=Stopwatch.GetTimestamp()-stamp;
    if(delta<=0) return 0;
    return (delta*1000L)/Stopwatch.Frequency;
  }
  public void WaitForUserMouseIdle(int quietMs,int maxWaitMs) {
    if(quietMs<=0) return;
    Stopwatch timer=Stopwatch.StartNew();
    while(MillisecondsSincePhysicalMouse()<quietMs) {
      CheckActive();
      if(timer.ElapsedMilliseconds>=maxWaitMs) throw new Exception("USER_INPUT_ACTIVE");
      Thread.Sleep(25);
    }
  }
  Point ComputeDockPoint(int slotIndex) {
    Rectangle area=hasVirtualDisplay ? virtualDisplayBounds : Screen.PrimaryScreen.Bounds;
    int probeX=area.Left+(area.Width/2);
    int probeY=area.Top+Math.Min(120,Math.Max(20,area.Height/4));
    float s=AsterAiCursor.QueryScaleAt(probeX,probeY);
    int slot=Math.Max(0,slotIndex);
    int stepX=(int)Math.Round(190f*s);
    int dx=0;
    int dy=0;
    if(slot==1) dx=-stepX;
    else if(slot==2) dx=stepX;
    else if(slot==3) dx=-stepX*2;
    else if(slot==4) dx=stepX*2;
    else if(slot>=5) {
      int col=(slot%3)-1;
      int row=slot/3;
      dx=col*stepX;
      dy=(int)Math.Round(row*56f*s);
    }
    int rawX=area.Left+(area.Width/2)+dx;
    int rawY=area.Top+(int)Math.Round(92f*s)+dy;
    int minX=area.Left+Math.Min(48,Math.Max(0,area.Width/6));
    int maxX=Math.Max(minX,area.Right-(int)Math.Ceiling(180f*s));
    int minY=area.Top+Math.Min(48,Math.Max(0,area.Height/6));
    int maxY=Math.Max(minY,area.Bottom-(int)Math.Ceiling(72f*s));
    return new Point(Math.Max(minX,Math.Min(maxX,rawX)),Math.Max(minY,Math.Min(maxY,rawY)));
  }
  void RecalcVisibleCursorCountOnUiThread() {
    int count=0;
    foreach(AsterAiCursor c in aiCursors.Values) {
      if(c!=null && !c.IsDisposed && c.IsShown) count++;
    }
    Interlocked.Exchange(ref visibleCursorCount,count);
  }
  AsterAiCursor GetOrCreateCursorOnUiThread(string cursorId,string style,string ownerTag,out int slotIndex) {
    string id=String.IsNullOrEmpty(cursorId) ? "default" : cursorId;
    AsterAiCursor cursor;
    if(!aiCursors.TryGetValue(id,out cursor) || cursor==null || cursor.IsDisposed) {
      cursor=new AsterAiCursor(id);
      aiCursors[id]=cursor;
      if(!aiCursorOrder.Contains(id)) aiCursorOrder.Add(id);
      if(String.Equals(id,"default",StringComparison.Ordinal)) aiCursor=cursor;
    }
    cursor.SetIdentity(style,ownerTag);
    slotIndex=aiCursorOrder.IndexOf(id);
    if(slotIndex<0) slotIndex=0;
    return cursor;
  }
  void EmitCursorEvent(string cursorId,string style,string ownerTag,int screenX,int screenY,string label,bool pulse,bool visible) {
    Action<string,string,string,int,int,string,bool,bool> handler=OnAiCursorEvent;
    if(handler!=null) {
      try {
        handler(
          String.IsNullOrEmpty(cursorId) ? "default" : cursorId,
          String.IsNullOrEmpty(style) ? "cobalt_classic" : style,
          String.IsNullOrEmpty(ownerTag) ? "Aster AI" : ownerTag,
          screenX,screenY,label,pulse,visible
        );
      } catch {}
    }
  }
  // These scoped IDs are assigned in ComputerCursorRegistry.
  static string PrimaryCursorIdForSlot(string cursorId) {
    if(String.IsNullOrEmpty(cursorId)) return null;
    int suffix=cursorId.IndexOf(":slot:",StringComparison.Ordinal);
    if(suffix<0) suffix=cursorId.IndexOf(":win:",StringComparison.Ordinal);
    if(suffix<=0) return null;
    string ownerId=cursorId.Substring(0,suffix);
    return String.Equals(ownerId,"default",StringComparison.Ordinal) ? ownerId : ownerId+":primary";
  }
  static bool IsReadyPlaceholder(AsterAiCursor cursor) {
    return cursor.IsDocked && String.Equals(cursor.CurrentLabel,"就绪",StringComparison.Ordinal);
  }
  void HideDockedCursorOnUiThread(string cursorId,bool readyOnly) {
    AsterAiCursor cursor;
    if(!aiCursors.TryGetValue(cursorId,out cursor) || cursor==null || cursor.IsDisposed || !cursor.IsShown || !cursor.IsDocked) return;
    if(readyOnly && !IsReadyPlaceholder(cursor)) return;
    cursor.HideCursor();
    EmitCursorEvent(cursorId,cursor.StyleName,cursor.OwnerTag,0,0,null,false,false);
  }
  void HideReadyCursorsForActivityOnUiThread(string cursorId) {
    if(String.Equals(cursorId,"default",StringComparison.Ordinal)) return;
    HideDockedCursorOnUiThread("default",false);
    string primaryId=PrimaryCursorIdForSlot(cursorId);
    if(primaryId!=null && !String.Equals(primaryId,"default",StringComparison.Ordinal)) {
      HideDockedCursorOnUiThread(primaryId,true);
    }
  }
  bool HasVisibleWorkingSlotOnUiThread(string primaryId) {
    foreach(AsterAiCursor cursor in aiCursors.Values) {
      if(cursor==null || cursor.IsDisposed || !cursor.IsShown || IsReadyPlaceholder(cursor)) continue;
      if(String.Equals(PrimaryCursorIdForSlot(cursor.CursorId),primaryId,StringComparison.Ordinal)) return true;
    }
    return false;
  }
  public void ShowAiCursor(int screenX,int screenY,bool pulse) {
    ShowAiCursor("default","cobalt_classic","Aster AI",screenX,screenY,pulse,null);
  }
  public void ShowAiCursor(int screenX,int screenY,bool pulse,string label) {
    ShowAiCursor("default","cobalt_classic","Aster AI",screenX,screenY,pulse,label);
  }
  public void ShowAiCursor(string cursorId,string style,string ownerTag,int screenX,int screenY,bool pulse,string label) {
    if(Volatile.Read(ref active)==0 || dispatcher==null || !dispatcher.IsHandleCreated || dispatcher.IsDisposed) return;
    string id=String.IsNullOrEmpty(cursorId) ? "default" : cursorId;
    string normStyle=String.IsNullOrEmpty(style) ? "cobalt_classic" : style;
    string normOwner=String.IsNullOrEmpty(ownerTag) ? "Aster AI" : ownerTag;
    EmitCursorEvent(id,normStyle,normOwner,screenX,screenY,label,pulse,true);
    if(Volatile.Read(ref showAiCursor)==0) return;
    dispatcher.BeginInvoke(new Action(delegate {
      if(Volatile.Read(ref active)==0) return;
      int slotIndex;
      AsterAiCursor cursor=GetOrCreateCursorOnUiThread(id,normStyle,normOwner,out slotIndex);
      HideReadyCursorsForActivityOnUiThread(id);
      cursor.ShowAt(screenX,screenY,pulse,label,false);
      if(activeCursorTimer!=null && activeCursorTimer.Interval!=16) activeCursorTimer.Interval=16;
      RecalcVisibleCursorCountOnUiThread();
    }));
  }
  public void TrackAiCursor(string cursorId,string style,string ownerTag,int screenX,int screenY,string label) {
    if(Volatile.Read(ref active)==0 || dispatcher==null || !dispatcher.IsHandleCreated || dispatcher.IsDisposed) return;
    string id=String.IsNullOrEmpty(cursorId) ? "default" : cursorId;
    string normStyle=String.IsNullOrEmpty(style) ? "cobalt_classic" : style;
    string normOwner=String.IsNullOrEmpty(ownerTag) ? "Aster AI" : ownerTag;
    EmitCursorEvent(id,normStyle,normOwner,screenX,screenY,label,false,true);
    if(Volatile.Read(ref showAiCursor)==0) return;
    dispatcher.BeginInvoke(new Action(delegate {
      if(Volatile.Read(ref active)==0) return;
      int slotIndex;
      AsterAiCursor cursor=GetOrCreateCursorOnUiThread(id,normStyle,normOwner,out slotIndex);
      HideReadyCursorsForActivityOnUiThread(id);
      cursor.TrackAt(screenX,screenY,label);
      RecalcVisibleCursorCountOnUiThread();
    }));
  }
  public void AnimateAiCursorPath(string cursorId,string style,string ownerTag,AsterCursorKeyframe[] keyframes) {
    if(Volatile.Read(ref active)==0 || dispatcher==null || !dispatcher.IsHandleCreated || dispatcher.IsDisposed) return;
    if(keyframes==null || keyframes.Length==0) return;
    string id=String.IsNullOrEmpty(cursorId) ? "default" : cursorId;
    string normStyle=String.IsNullOrEmpty(style) ? "cobalt_classic" : style;
    string normOwner=String.IsNullOrEmpty(ownerTag) ? "Aster AI" : ownerTag;
    if(Volatile.Read(ref showAiCursor)==0) return;
    dispatcher.Invoke(new Action(delegate {
      if(Volatile.Read(ref active)==0) return;
      int slotIndex;
      AsterAiCursor cursor=GetOrCreateCursorOnUiThread(id,normStyle,normOwner,out slotIndex);
      HideReadyCursorsForActivityOnUiThread(id);
      cursor.PlayPath(keyframes);
      if(activeCursorTimer!=null && activeCursorTimer.Interval!=16) activeCursorTimer.Interval=16;
      EmitCursorEvent(id,cursor.StyleName,cursor.OwnerTag,cursor.CurrentX,cursor.CurrentY,cursor.CurrentLabel,false,true);
      RecalcVisibleCursorCountOnUiThread();
    }));
  }
  public void DockAiCursor(string cursorId,string style,string ownerTag,string label,bool pulse) {
    if(Volatile.Read(ref active)==0 || dispatcher==null || !dispatcher.IsHandleCreated || dispatcher.IsDisposed) return;
    string id=String.IsNullOrEmpty(cursorId) ? "default" : cursorId;
    string normStyle=String.IsNullOrEmpty(style) ? "cobalt_classic" : style;
    string normOwner=String.IsNullOrEmpty(ownerTag) ? "Aster AI" : ownerTag;
    dispatcher.BeginInvoke(new Action(delegate {
      if(Volatile.Read(ref active)==0) return;
      int slotIndex;
      AsterAiCursor cursor=GetOrCreateCursorOnUiThread(id,normStyle,normOwner,out slotIndex);
      int sx;
      int sy;
      bool isDock;
      if(String.Equals(label,"就绪",StringComparison.Ordinal) && (!cursor.IsShown || cursor.IsDocked) && HasVisibleWorkingSlotOnUiThread(id)) return;
      if(cursor.IsShown && !cursor.IsDocked) {
        sx=cursor.LastScreenX;
        sy=cursor.LastScreenY;
        isDock=false;
      } else {
        int dockSlot=slotIndex;
        if(!String.Equals(id,"default",StringComparison.Ordinal) && aiCursor!=null && aiCursor.IsDocked && aiCursorOrder.Count>1 && String.Equals(aiCursorOrder[0],"default",StringComparison.Ordinal)) {
          dockSlot=Math.Max(0,slotIndex-1);
        }
        Point dp=ComputeDockPoint(dockSlot);
        sx=dp.X;
        sy=dp.Y;
        isDock=true;
      }
      HideReadyCursorsForActivityOnUiThread(id);
      EmitCursorEvent(id,cursor.StyleName,cursor.OwnerTag,sx,sy,label,pulse,true);
      if(Volatile.Read(ref showAiCursor)!=0) {
        cursor.ShowAt(sx,sy,pulse,label,isDock);
      }
      RecalcVisibleCursorCountOnUiThread();
    }));
  }
  public void RemoveAiCursor(string cursorId) {
    string id=String.IsNullOrEmpty(cursorId) ? "default" : cursorId;
    EmitCursorEvent(id,"","",0,0,null,false,false);
    if(Volatile.Read(ref active)==0 || dispatcher==null || !dispatcher.IsHandleCreated || dispatcher.IsDisposed) return;
    dispatcher.BeginInvoke(new Action(delegate {
      if(Volatile.Read(ref active)==0) return;
      if(String.Equals(id,"default",StringComparison.Ordinal)) {
        if(aiCursor!=null && !aiCursor.IsDisposed) aiCursor.HideCursor();
      } else {
        AsterAiCursor existing;
        if(aiCursors.TryGetValue(id,out existing)) {
          aiCursors.Remove(id);
          if(existing!=null && !existing.IsDisposed) {
            existing.HideCursor();
            existing.Dispose();
          }
        }
        aiCursorOrder.Remove(id);
      }
      bool anyShown=false;
      foreach(AsterAiCursor c in aiCursors.Values) {
        if(c!=null && !c.IsDisposed && c.IsShown) { anyShown=true; break; }
      }
      if(!deferOverlays && !anyShown && Volatile.Read(ref showAiCursor)!=0 && aiCursor!=null && !aiCursor.IsDisposed) {
        Point dp=ComputeDockPoint(0);
        aiCursor.ShowAt(dp.X,dp.Y,false,"就绪",true);
        EmitCursorEvent("default",aiCursor.StyleName,aiCursor.OwnerTag,dp.X,dp.Y,"就绪",false,true);
      }
      RecalcVisibleCursorCountOnUiThread();
    }));
  }
  public void SetShowAiCursor(bool enabled) {
    Interlocked.Exchange(ref showAiCursor,enabled ? 1 : 0);
    if(Volatile.Read(ref active)==0 || dispatcher==null || !dispatcher.IsHandleCreated || dispatcher.IsDisposed) return;
    dispatcher.BeginInvoke(new Action(delegate {
      if(Volatile.Read(ref active)==0) return;
      if(!enabled) {
        foreach(AsterAiCursor c in aiCursors.Values) {
          if(c!=null && !c.IsDisposed) c.HideCursor();
        }
      } else {
        bool anyShown=false;
        foreach(AsterAiCursor c in aiCursors.Values) {
          if(c!=null && !c.IsDisposed && c.IsShown) { anyShown=true; break; }
        }
        if(!deferOverlays && !anyShown && aiCursor!=null && !aiCursor.IsDisposed) {
          Point dp=ComputeDockPoint(0);
          aiCursor.ShowAt(dp.X,dp.Y,false,"就绪",true);
          EmitCursorEvent("default",aiCursor.StyleName,aiCursor.OwnerTag,dp.X,dp.Y,"就绪",false,true);
        }
      }
      RecalcVisibleCursorCountOnUiThread();
    }));
  }
  public void SetVirtualDisplayBounds(int x,int y,int width,int height) {
    if(Volatile.Read(ref active)==0 || dispatcher==null || !dispatcher.IsHandleCreated || dispatcher.IsDisposed) return;
    dispatcher.Invoke(new Action(delegate {
      hasVirtualDisplay=width>0 && height>0;
      virtualDisplayBounds=new Rectangle(x,y,Math.Max(0,width),Math.Max(0,height));
      if(VirtualPending) {
        ClearOverlays();
        foreach(AsterAiCursor cursor in aiCursors.Values) cursor.HideCursor();
        RecalcVisibleCursorCountOnUiThread();
        return;
      }
      RebuildOverlays(hasVirtualDisplay);
      for(int i=0;i<aiCursorOrder.Count;i++) {
        string cid=aiCursorOrder[i];
        AsterAiCursor c;
        if(aiCursors.TryGetValue(cid,out c) && c!=null && !c.IsDisposed && c.IsShown && c.IsDocked) {
          Point dp=ComputeDockPoint(i);
          c.ShowAt(dp.X,dp.Y,false,"就绪",true);
          EmitCursorEvent(cid,c.StyleName,c.OwnerTag,dp.X,dp.Y,"就绪",false,true);
        }
      }
      RecalcVisibleCursorCountOnUiThread();
    }));
  }
  static string ScreenRectSignature(Rectangle r) {
    return r.X+","+r.Y+","+r.Width+","+r.Height;
  }
  string BuildOverlayLayoutSignature() {
    Screen[] screens=Screen.AllScreens;
    StringBuilder sb=new StringBuilder();
    sb.Append(hasVirtualDisplay ? "1:" : "0:");
    sb.Append(ScreenRectSignature(virtualDisplayBounds));
    foreach(Screen s in screens) {
      sb.Append("|").Append(ScreenRectSignature(s.Bounds));
    }
    return sb.ToString();
  }
  static string ResolveHintText(int count) {
    return count>0 ? AsterControlHint.AnnotationHintText : AsterControlHint.HintText;
  }
  void RebuildOverlays() {
    RebuildOverlays(false);
  }
  void RebuildOverlays(bool force) {
    int currentCount=Volatile.Read(ref annotationCount);
    if(VirtualPending || (hasVirtualDisplay && currentCount==0)) {
      ClearOverlays();
      return;
    }
    Screen[] screens=Screen.AllScreens;
    string nextSignature=BuildOverlayLayoutSignature();
    if(!force && overlays.Count>0 && String.Equals(nextSignature,lastOverlayLayoutSignature,StringComparison.Ordinal)) {
      bool allHealthy=true;
      foreach(AsterControlOverlay existing in overlays) {
        if(existing==null || existing.IsDisposed || !existing.IsHandleCreated) { allHealthy=false; break; }
      }
      if(allHealthy) {
        if(!hasVirtualDisplay) UpdateHintText(currentCount);
        foreach(AsterControlOverlay existing in overlays) existing.KeepOnTop();
        return;
      }
    }
    ClearOverlays();
    lastOverlayLayoutSignature=nextSignature;
    foreach(Screen screen in screens) {
      if(!hasVirtualDisplay) {
        for(int corner=0;corner<4;corner++) {
          AsterControlOverlay overlay=new AsterControlCorner(screen.Bounds,corner); overlays.Add(overlay);overlay.Show();
        }
      }
      AsterControlOverlay hint=new AsterControlHint(screen.Bounds,ResolveHintText(currentCount));overlays.Add(hint);hint.Show();
    }
  }
  void DisplayChanged(object sender,EventArgs args) {
    if(Volatile.Read(ref active)!=0) dispatcher.BeginInvoke(new Action(delegate {
      try { if(!VirtualPending) RebuildOverlays(false); } catch { Terminate(3); }
    }));
  }
  void Run() {
    try {
      AsterComputer.EnterPhysicalPixels();
      using(dispatcher=new Control()) using(System.Windows.Forms.Timer visibility=new System.Windows.Forms.Timer()) using(System.Windows.Forms.Timer cursorTimer=new System.Windows.Forms.Timer()) {
        dispatcher.CreateControl();callback=OnKeyboard;mouseCallback=OnMouse;
        hook=SetWindowsHookEx(13,callback,GetModuleHandle(null),0);
        if(hook==IntPtr.Zero) throw new System.ComponentModel.Win32Exception(Marshal.GetLastWin32Error());
        mouseHook=SetWindowsHookEx(14,mouseCallback,GetModuleHandle(null),0);
        if(!deferOverlays) {
          aiCursor=new AsterAiCursor("default");
          aiCursors["default"]=aiCursor;
          aiCursorOrder.Add("default");
          RebuildOverlays();
          if(Volatile.Read(ref showAiCursor)!=0) {
            Point dp=ComputeDockPoint(0);
            aiCursor.ShowAt(dp.X,dp.Y,false,"就绪",true);
            RecalcVisibleCursorCountOnUiThread();
          }
        }
        Microsoft.Win32.SystemEvents.DisplaySettingsChanged+=DisplayChanged;
        // Reassert Z-order after taskbar/fullscreen activation without redrawing or taking focus.
        visibility.Interval=1000;
        visibility.Tick+=delegate {
          if(Volatile.Read(ref active)==0) return;
          try {
            foreach(AsterControlOverlay overlay in overlays) overlay.KeepOnTop();
            foreach(AsterAiCursor c in aiCursors.Values) {
              if(c!=null && !c.IsDisposed && c.IsShown) c.KeepOnTop();
            }
          } catch { Terminate(3); }
        };
        visibility.Start();
        cursorTimer.Interval=16;
        activeCursorTimer=cursorTimer;
        cursorTimer.Tick+=delegate {
          if(Volatile.Read(ref active)==0) return;
          bool anyBusy=false;
          long nowTicks=Stopwatch.GetTimestamp();
          long tickFreq=Stopwatch.Frequency;
          foreach(AsterAiCursor c in aiCursors.Values) {
            if(c!=null && !c.IsDisposed) {
              if(c.StepAnimation()) anyBusy=true;
              bool pulseNow;
              if(c.ConsumeTelemetryDue(nowTicks,tickFreq,out pulseNow)) {
                EmitCursorEvent(c.CursorId,c.StyleName,c.OwnerTag,c.CurrentX,c.CurrentY,c.CurrentLabel,pulseNow,c.IsShown);
              }
            }
          }
          int nextInterval=anyBusy ? 16 : 80;
          if(cursorTimer.Interval!=nextInterval) cursorTimer.Interval=nextInterval;
        };
        cursorTimer.Start();
        dispatcher.BeginInvoke(new Action(delegate { Volatile.Write(ref active,1);ready.Set(); }));
        Application.Run();
      }
    } catch(Exception error) { failure=error;ready.Set(); }
    finally {
      activeCursorTimer=null;
      bool unexpected=Interlocked.Exchange(ref active,0)!=0;Microsoft.Win32.SystemEvents.DisplaySettingsChanged-=DisplayChanged;
      if(mouseHook!=IntPtr.Zero) UnhookWindowsHookEx(mouseHook);
      if(hook!=IntPtr.Zero) UnhookWindowsHookEx(hook);
      foreach(AsterAiCursor c in aiCursors.Values) {
        if(c!=null) { try { c.Dispose(); } catch {} }
      }
      aiCursors.Clear();
      aiCursorOrder.Clear();
      aiCursor=null;
      Interlocked.Exchange(ref visibleCursorCount,0);
      ClearOverlays();
      if(unexpected) Terminate(3);
    }
  }
  public void CheckActive() { if(Volatile.Read(ref active)==0) throw new OperationCanceledException("CONTROL_STOPPED"); }
  public uint SetClipboardText(string text) {
    CheckActive();
    return (uint)dispatcher.Invoke(new Func<uint>(delegate { CheckActive();Clipboard.SetText(text,TextDataFormat.UnicodeText);return AsterComputer.ClipboardVersion(); }));
  }
  public void Dispose() {
    Interlocked.Exchange(ref active,0);
    AsterComputer.ReleaseInputs();
    if(dispatcher!=null && dispatcher.IsHandleCreated && !dispatcher.IsDisposed) dispatcher.BeginInvoke(new Action(Application.ExitThread));
    if(thread!=Thread.CurrentThread) thread.Join(2000);
  }
}
abstract class AsterControlOverlay : Form {
  [StructLayout(LayoutKind.Sequential)] struct WindowRect { public int Left,Top,Right,Bottom; }
  [StructLayout(LayoutKind.Sequential)] struct OverlayBlendFunction { public byte BlendOp,BlendFlags,SourceConstantAlpha,AlphaFormat; }
  [StructLayout(LayoutKind.Sequential)] struct OverlayPoint { public int X,Y; }
  [StructLayout(LayoutKind.Sequential)] struct OverlaySize { public int Width,Height; }
  [DllImport("user32.dll",ExactSpelling=true,SetLastError=true)]
  static extern bool UpdateLayeredWindow(IntPtr hwnd,IntPtr hdcDst,ref OverlayPoint pptDst,ref OverlaySize psize,IntPtr hdcSrc,ref OverlayPoint pptSrc,int crKey,ref OverlayBlendFunction pblend,int dwFlags);
  [DllImport("user32.dll",SetLastError=true)] static extern bool SetWindowDisplayAffinity(IntPtr window,uint affinity);
  [DllImport("user32.dll")] static extern bool GetWindowDisplayAffinity(IntPtr window,out uint affinity);
  [DllImport("user32.dll",SetLastError=true)] static extern bool SetWindowPos(IntPtr window,IntPtr after,int x,int y,int width,int height,uint flags);
  [DllImport("user32.dll")] static extern bool GetWindowRect(IntPtr window,out WindowRect bounds);
  [DllImport("user32.dll")] static extern IntPtr GetWindow(IntPtr window,uint command);
  [DllImport("user32.dll")] static extern bool IsWindowVisible(IntPtr window);
  [DllImport("user32.dll")] static extern uint GetWindowThreadProcessId(IntPtr window,out uint process);
  [DllImport("kernel32.dll")] static extern uint GetCurrentProcessId();
  [DllImport("dwmapi.dll")] static extern int DwmGetWindowAttribute(IntPtr hwnd,int attr,out int value,int size);
  [DllImport("user32.dll")] static extern IntPtr GetDC(IntPtr hWnd);
  [DllImport("user32.dll")] static extern int ReleaseDC(IntPtr hWnd,IntPtr hDC);
  [DllImport("gdi32.dll")] static extern IntPtr CreateCompatibleDC(IntPtr hDC);
  [DllImport("gdi32.dll")] static extern bool DeleteDC(IntPtr hdc);
  [DllImport("gdi32.dll")] static extern IntPtr SelectObject(IntPtr hDC,IntPtr hObject);
  [DllImport("gdi32.dll")] static extern bool DeleteObject(IntPtr hObject);
  protected Rectangle placement;
  protected AsterControlOverlay(Rectangle bounds) {
    placement=bounds;FormBorderStyle=FormBorderStyle.None;StartPosition=FormStartPosition.Manual;
    ShowInTaskbar=false;TopMost=true;AutoScaleMode=AutoScaleMode.None;
    Bounds=bounds;
  }
  protected abstract void RenderSurface(Graphics g,int width,int height);
  protected void CommitLayeredSurface() {
    if(IsDisposed || !IsHandleCreated) return;
    int width=Math.Max(1,placement.Width);
    int height=Math.Max(1,placement.Height);
    using(Bitmap bmp=new Bitmap(width,height,PixelFormat.Format32bppPArgb)) {
      using(Graphics g=Graphics.FromImage(bmp)) {
        g.Clear(Color.Transparent);
        RenderSurface(g,width,height);
      }
      IntPtr screenDc=GetDC(IntPtr.Zero);
      IntPtr memDc=CreateCompatibleDC(screenDc);
      IntPtr hBitmap=IntPtr.Zero;
      IntPtr oldBitmap=IntPtr.Zero;
      try {
        hBitmap=bmp.GetHbitmap(Color.FromArgb(0));
        oldBitmap=SelectObject(memDc,hBitmap);
        OverlaySize size=new OverlaySize { Width=bmp.Width,Height=bmp.Height };
        OverlayPoint src=new OverlayPoint { X=0,Y=0 };
        OverlayPoint dst=new OverlayPoint { X=placement.Left,Y=placement.Top };
        OverlayBlendFunction blend=new OverlayBlendFunction { BlendOp=0,BlendFlags=0,SourceConstantAlpha=255,AlphaFormat=1 };
        UpdateLayeredWindow(Handle,screenDc,ref dst,ref size,memDc,ref src,0,ref blend,2);
      } finally {
        if(oldBitmap!=IntPtr.Zero) SelectObject(memDc,oldBitmap);
        if(hBitmap!=IntPtr.Zero) DeleteObject(hBitmap);
        DeleteDC(memDc);
        ReleaseDC(IntPtr.Zero,screenDc);
      }
    }
  }
  protected void UpdatePlacement(Rectangle nextBounds) {
    placement=nextBounds;
    Bounds=nextBounds;
    CommitLayeredSurface();
    if(IsHandleCreated && !IsDisposed) {
      SetWindowPos(Handle,new IntPtr(-1),placement.X,placement.Y,placement.Width,placement.Height,0x061Bu);
    }
  }
  public bool CaptureExcluded { get { uint affinity;return IsHandleCreated && GetWindowDisplayAffinity(Handle,out affinity) && affinity==0x11; } }
  protected override void OnHandleCreated(EventArgs e) {
    base.OnHandleCreated(e);
    if(!SetWindowDisplayAffinity(Handle,0x11) || !CaptureExcluded) throw new System.ComponentModel.Win32Exception(Marshal.GetLastWin32Error());
    CommitLayeredSurface();
  }
  protected override void OnPaintBackground(PaintEventArgs e) {}
  protected override void OnPaint(PaintEventArgs e) {
    RenderSurface(e.Graphics,Math.Max(1,ClientSize.Width),Math.Max(1,ClientSize.Height));
  }
  protected override void OnShown(EventArgs e) { base.OnShown(e);CommitLayeredSurface();KeepOnTop(); }
  public void KeepOnTop() {
    if(IsDisposed || !IsHandleCreated) return;
    bool wasTopMost=TopMost;if(!wasTopMost) TopMost=true;
    WindowRect actual;uint flags=0x0618u;
    bool positioned=GetWindowRect(Handle,out actual) && actual.Left==placement.Left && actual.Top==placement.Top && actual.Right==placement.Right && actual.Bottom==placement.Bottom;
    if(positioned && wasTopMost && !IsCovered()) return;
    if(positioned) flags|=3u;
    if(!SetWindowPos(Handle,new IntPtr(-1),placement.X,placement.Y,placement.Width,placement.Height,flags)) throw new System.ComponentModel.Win32Exception(Marshal.GetLastWin32Error());
  }
  bool IsCovered() {
    uint own=GetCurrentProcessId();
    for(IntPtr above=GetWindow(Handle,3);above!=IntPtr.Zero;above=GetWindow(above,3)) {
      uint process;GetWindowThreadProcessId(above,out process);if(process==own || !IsWindowVisible(above)) continue;
      int cloaked=0;if(DwmGetWindowAttribute(above,14,out cloaked,4)==0 && cloaked!=0) continue;
      WindowRect bounds;if(GetWindowRect(above,out bounds) && bounds.Right>placement.Left && bounds.Left<placement.Right && bounds.Bottom>placement.Top && bounds.Top<placement.Bottom) return true;
    }
    return false;
  }
  protected override bool ShowWithoutActivation { get { return true; } }
  protected override CreateParams CreateParams { get { CreateParams p=base.CreateParams;p.ExStyle|=0x080800a8;return p; } }
  protected override void WndProc(ref Message message) {
    if(message.Msg==0x14) { message.Result=new IntPtr(1);return; } // WM_ERASEBKGND
    if(message.Msg==0x84) { message.Result=new IntPtr(-1);return; } // HTTRANSPARENT
    if(message.Msg==0x21) { message.Result=new IntPtr(3);return; } // MA_NOACTIVATE
    base.WndProc(ref message);
  }
}
sealed class AsterControlCorner : AsterControlOverlay {
  readonly int corner;
  public AsterControlCorner(Rectangle screen,int corner) : base(new Rectangle(corner==1||corner==2 ? screen.Right-72 : screen.Left,corner>=2 ? screen.Bottom-72 : screen.Top,72,72)) { this.corner=corner; }
  protected override void RenderSurface(Graphics g,int width,int height) {
    g.SmoothingMode=SmoothingMode.AntiAlias;
    g.TranslateTransform(36,36);g.RotateTransform(corner*90);g.TranslateTransform(-36,-36);
    using(Pen pen=new Pen(Color.FromArgb(91,141,239),6)) using(GraphicsPath path=new GraphicsPath()) {
      pen.StartCap=LineCap.Round;pen.EndCap=LineCap.Round;
      path.AddLine(6,64,6,18);path.AddArc(6,6,24,24,180,90);path.AddLine(18,6,64,6);g.DrawPath(pen,path);
    }
  }
}
sealed class AsterControlHint : AsterControlOverlay {
  public const string HintText="电脑控制中 · ESC 退出";
  public const string AnnotationHintText="电脑控制中 · ESC 清除标记";
  readonly Rectangle screenBounds;
  string currentText;
  static Rectangle Placement(Rectangle screen,string text) {
    Size measured=TextRenderer.MeasureText(text,SystemFonts.MessageBoxFont,Size.Empty,TextFormatFlags.NoPadding|TextFormatFlags.SingleLine);
    int width=Math.Min(screen.Width-16,measured.Width+32),height=measured.Height+16;
    return new Rectangle(screen.Left+(screen.Width-width)/2,screen.Top+12,width,height);
  }
  public AsterControlHint(Rectangle screen) : this(screen,HintText) {}
  public AsterControlHint(Rectangle screen,string initialText) : base(Placement(screen,initialText)) {
    screenBounds=screen;
    currentText=String.IsNullOrEmpty(initialText) ? HintText : initialText;
    CommitLayeredSurface();
  }
  public void SetText(string text) {
    string next=String.IsNullOrEmpty(text) ? HintText : text;
    if(String.Equals(currentText,next,StringComparison.Ordinal)) return;
    currentText=next;
    UpdatePlacement(Placement(screenBounds,currentText));
  }
  protected override void RenderSurface(Graphics g,int width,int height) {
    g.SmoothingMode=SmoothingMode.AntiAlias;
    g.TextRenderingHint=TextRenderingHint.AntiAliasGridFit;
    using(GraphicsPath path=new GraphicsPath()) using(Brush background=new SolidBrush(Color.FromArgb(45,105,218))) {
      int right=Math.Max(2,width-1),bottom=Math.Max(2,height-1),radius=9;
      int dia=Math.Min(radius*2,Math.Min(right,bottom));
      path.AddArc(0,0,dia,dia,180,90);path.AddArc(right-dia,0,dia,dia,270,90);
      path.AddArc(right-dia,bottom-dia,dia,dia,0,90);path.AddArc(0,bottom-dia,dia,dia,90,90);path.CloseFigure();
      g.FillPath(background,path);
    }
    using(StringFormat format=new StringFormat(StringFormatFlags.NoWrap)) using(Brush ink=new SolidBrush(Color.White)) {
      format.Alignment=StringAlignment.Center;
      format.LineAlignment=StringAlignment.Center;
      format.Trimming=StringTrimming.EllipsisCharacter;
      g.DrawString(currentText,SystemFonts.MessageBoxFont,ink,new RectangleF(0,0,width,height),format);
    }
  }
}
sealed class AsterAiCursor : Form {
  [StructLayout(LayoutKind.Sequential)] struct BLENDFUNCTION { public byte BlendOp,BlendFlags,SourceConstantAlpha,AlphaFormat; }
  [StructLayout(LayoutKind.Sequential)] struct ULWPoint { public int X,Y; }
  [StructLayout(LayoutKind.Sequential)] struct ULWSize { public int Width,Height; }
  [DllImport("user32.dll",ExactSpelling=true,SetLastError=true)]
  static extern bool UpdateLayeredWindow(IntPtr hwnd,IntPtr hdcDst,ref ULWPoint pptDst,ref ULWSize psize,IntPtr hdcSrc,ref ULWPoint pptSrc,int crKey,ref BLENDFUNCTION pblend,int dwFlags);
  [DllImport("user32.dll",SetLastError=true)] static extern bool SetWindowDisplayAffinity(IntPtr window,uint affinity);
  [DllImport("user32.dll")] static extern bool GetWindowDisplayAffinity(IntPtr window,out uint affinity);
  [DllImport("user32.dll",SetLastError=true)] static extern bool SetWindowPos(IntPtr window,IntPtr after,int x,int y,int width,int height,uint flags);
  [DllImport("user32.dll")] static extern IntPtr MonitorFromPoint(ULWPoint pt,uint dwFlags);
  [DllImport("shcore.dll")] static extern int GetDpiForMonitor(IntPtr hmonitor,int dpiType,out uint dpiX,out uint dpiY);
  [DllImport("user32.dll")] static extern IntPtr GetDC(IntPtr hWnd);
  [DllImport("user32.dll")] static extern int ReleaseDC(IntPtr hWnd,IntPtr hDC);
  [DllImport("gdi32.dll")] static extern IntPtr CreateCompatibleDC(IntPtr hDC);
  [DllImport("gdi32.dll")] static extern bool DeleteDC(IntPtr hdc);
  [DllImport("gdi32.dll")] static extern IntPtr SelectObject(IntPtr hDC,IntPtr hObject);
  [DllImport("gdi32.dll")] static extern bool DeleteObject(IntPtr hObject);

  sealed class StyleVisual {
    public int ShapeKind;
    public Color Fill,Border,RippleOuter,RippleInner;
  }
  static StyleVisual ResolveStyle(string style) {
    if(String.Equals(style,"emerald_chevron",StringComparison.Ordinal)) {
      return new StyleVisual { ShapeKind=1, Fill=Color.FromArgb(255,5,150,105), Border=Color.FromArgb(215,52,211,153), RippleOuter=Color.FromArgb(16,185,129), RippleInner=Color.FromArgb(110,231,183) };
    }
    if(String.Equals(style,"violet_spark",StringComparison.Ordinal)) {
      return new StyleVisual { ShapeKind=2, Fill=Color.FromArgb(255,124,58,237), Border=Color.FromArgb(215,167,139,250), RippleOuter=Color.FromArgb(139,92,246), RippleInner=Color.FromArgb(196,181,253) };
    }
    if(String.Equals(style,"amber_beacon",StringComparison.Ordinal)) {
      return new StyleVisual { ShapeKind=3, Fill=Color.FromArgb(255,217,119,6), Border=Color.FromArgb(215,251,191,36), RippleOuter=Color.FromArgb(245,158,11), RippleInner=Color.FromArgb(253,230,138) };
    }
    if(String.Equals(style,"rose_target",StringComparison.Ordinal)) {
      return new StyleVisual { ShapeKind=4, Fill=Color.FromArgb(255,225,29,72), Border=Color.FromArgb(215,251,113,133), RippleOuter=Color.FromArgb(244,63,94), RippleInner=Color.FromArgb(253,164,175) };
    }
    if(String.Equals(style,"cyan_orbit",StringComparison.Ordinal)) {
      return new StyleVisual { ShapeKind=5, Fill=Color.FromArgb(255,8,145,178), Border=Color.FromArgb(215,34,211,238), RippleOuter=Color.FromArgb(6,182,212), RippleInner=Color.FromArgb(103,232,249) };
    }
    return new StyleVisual { ShapeKind=0, Fill=Color.FromArgb(255,37,99,235), Border=Color.FromArgb(215,96,165,250), RippleOuter=Color.FromArgb(59,130,246), RippleInner=Color.FromArgb(147,197,253) };
  }

  const int RippleDurationMs=420;
  readonly string cursorId;
  int glideDurationMs=140;
  bool shown;
  bool hasPos;
  bool docked;
  int lastScreenX,lastScreenY;
  float curX,curY;
  float startX,startY;
  float targetX,targetY;
  long glideStartTick;
  long rippleStartTick;
  AsterCursorKeyframe[] pathFrames;
  bool pathActive;
  long pathStartTick;
  int pathNextPulseIdx;
  float pathOriginX,pathOriginY;
  bool isDrawing;
  bool hasDrawInk;
  Color drawInkColor;
  long lastKeepOnTopTick;
  long lastTelemetryTick;
  bool pendingTelemetryPulse;
  bool telemetryPathJustCompleted;
  string styleName="cobalt_classic";
  string ownerTag="Aster AI";
  string currentLabel="";
  string badgeText="Aster AI";
  bool dirty;
  float lastScale=1.0f;

  public string CursorId { get { return cursorId; } }
  public string StyleName { get { return styleName; } }
  public string OwnerTag { get { return ownerTag; } }
  public bool IsShown { get { return shown; } }
  public bool IsDocked { get { return docked; } }
  public int LastScreenX { get { return lastScreenX; } }
  public int LastScreenY { get { return lastScreenY; } }
  public int CurrentX { get { return (int)Math.Round(curX); } }
  public int CurrentY { get { return (int)Math.Round(curY); } }
  public string CurrentLabel { get { return currentLabel; } }
  public bool IsPathActive { get { return pathActive; } }
  public bool CaptureExcluded {
    get { uint affinity; return IsHandleCreated && GetWindowDisplayAffinity(Handle,out affinity) && affinity==0x11; }
  }

  public AsterAiCursor() : this("default") {}
  public AsterAiCursor(string id) {
    cursorId=String.IsNullOrEmpty(id) ? "default" : id;
    FormBorderStyle=FormBorderStyle.None;
    StartPosition=FormStartPosition.Manual;
    ShowInTaskbar=false;
    TopMost=true;
    AutoScaleMode=AutoScaleMode.None;
    Bounds=new Rectangle(-20000,-20000,180,96);
  }
  protected override bool ShowWithoutActivation { get { return true; } }
  protected override CreateParams CreateParams {
    get { CreateParams p=base.CreateParams;p.ExStyle|=0x080800A8;return p; }
  }
  protected override void OnHandleCreated(EventArgs e) {
    base.OnHandleCreated(e);
    if(!SetWindowDisplayAffinity(Handle,0x11) || !CaptureExcluded) throw new System.ComponentModel.Win32Exception(Marshal.GetLastWin32Error());
  }
  protected override void WndProc(ref Message message) {
    if(message.Msg==0x84) { message.Result=new IntPtr(-1);return; }
    if(message.Msg==0x21) { message.Result=new IntPtr(3);return; }
    base.WndProc(ref message);
  }
  public static float QueryScaleAt(int screenX,int screenY) {
    try {
      ULWPoint pt=new ULWPoint { X=screenX,Y=screenY };
      IntPtr mon=MonitorFromPoint(pt,2u);
      if(mon!=IntPtr.Zero) {
        uint dx,dy;
        if(GetDpiForMonitor(mon,0,out dx,out dy)==0 && dx>=96u) {
          return Math.Max(1.0f,Math.Min(2.5f,(float)dx/96f));
        }
      }
    } catch {}
    return 1.0f;
  }
  static string FormatBadgeText(string owner,string label) {
    string cleanOwner=String.IsNullOrEmpty(owner) ? "Aster AI" : owner.Trim();
    if(cleanOwner.Length==0) cleanOwner="Aster AI";
    if(cleanOwner.Length>20) cleanOwner=cleanOwner.Substring(0,20)+"...";
    if(String.IsNullOrEmpty(label)) return cleanOwner;
    string trimmed=label.Trim();
    if(trimmed.Length==0) return cleanOwner;
    if(trimmed.Length>18) trimmed=trimmed.Substring(0,18)+"...";
    return cleanOwner+" \x00B7 "+trimmed;
  }
  public void SetIdentity(string style,string owner) {
    string nextStyle=String.IsNullOrEmpty(style) ? "cobalt_classic" : style;
    string nextOwner=String.IsNullOrEmpty(owner) ? "Aster AI" : owner.Trim();
    if(nextOwner.Length==0) nextOwner="Aster AI";
    if(!String.Equals(styleName,nextStyle,StringComparison.Ordinal) || !String.Equals(ownerTag,nextOwner,StringComparison.Ordinal)) {
      styleName=nextStyle;
      ownerTag=nextOwner;
      badgeText=FormatBadgeText(ownerTag,currentLabel);
      dirty=true;
    }
  }
  public void ShowAt(int screenX,int screenY,bool pulse) {
    ShowAt(screenX,screenY,pulse,null,false);
  }
  public void ShowAt(int screenX,int screenY,bool pulse,string label) {
    ShowAt(screenX,screenY,pulse,label,false);
  }
  static bool TryParseAlphaToken(string token, out int alphaByte) {
    alphaByte=255;
    if(String.IsNullOrEmpty(token)) return false;
    string t=token.Trim();
    double val;
    if(t.EndsWith("%",StringComparison.Ordinal)) {
      if(!double.TryParse(t.Substring(0,t.Length-1).Trim(),NumberStyles.Float,CultureInfo.InvariantCulture,out val) || val<0 || val>100) return false;
      alphaByte=(int)Math.Max(0,Math.Min(255,Math.Round(val*2.55)));
      return true;
    }
    if(!double.TryParse(t,NumberStyles.Float,CultureInfo.InvariantCulture,out val) || val<0 || val>1) return false;
    alphaByte=(int)Math.Max(0,Math.Min(255,Math.Round(val*255.0)));
    return true;
  }
  static bool TryParseCssColor(string value, out Color color) {
    color=Color.Empty;
    if(String.IsNullOrEmpty(value)) return false;
    string s=value.Trim();
    if(s.StartsWith("#",StringComparison.Ordinal)) {
      string hex=s.Substring(1);
      if(hex.Length==3 || hex.Length==4) {
        StringBuilder expanded=new StringBuilder(hex.Length*2);
        for(int i=0;i<hex.Length;i++) { expanded.Append(hex[i]); expanded.Append(hex[i]); }
        hex=expanded.ToString();
      }
      if(hex.Length!=6 && hex.Length!=8) return false;
      int r,g,b,a=255;
      if(!int.TryParse(hex.Substring(0,2),NumberStyles.HexNumber,CultureInfo.InvariantCulture,out r)
         || !int.TryParse(hex.Substring(2,2),NumberStyles.HexNumber,CultureInfo.InvariantCulture,out g)
         || !int.TryParse(hex.Substring(4,2),NumberStyles.HexNumber,CultureInfo.InvariantCulture,out b)) return false;
      if(hex.Length==8 && !int.TryParse(hex.Substring(6,2),NumberStyles.HexNumber,CultureInfo.InvariantCulture,out a)) return false;
      color=Color.FromArgb(a,r,g,b);
      return true;
    }
    string lower=s.ToLowerInvariant();
    if((lower.StartsWith("rgb(",StringComparison.Ordinal) || lower.StartsWith("rgba(",StringComparison.Ordinal)) && s.EndsWith(")",StringComparison.Ordinal)) {
      int open=s.IndexOf('(');
      string inner=s.Substring(open+1,s.Length-open-2).Trim();
      if(inner.Length==0) return false;
      string[] rgbParts;
      string alphaStr=null;
      if(inner.IndexOf(',')>=0) {
        string[] parts=inner.Split(',');
        if(parts.Length!=3 && parts.Length!=4) return false;
        rgbParts=new string[] { parts[0].Trim(), parts[1].Trim(), parts[2].Trim() };
        if(parts.Length==4) alphaStr=parts[3].Trim();
      } else {
        int slash=inner.IndexOf('/');
        if(slash>=0) {
          rgbParts=inner.Substring(0,slash).Trim().Split(new char[] { ' ', '\t' }, StringSplitOptions.RemoveEmptyEntries);
          alphaStr=inner.Substring(slash+1).Trim();
        } else {
          rgbParts=inner.Split(new char[] { ' ', '\t' }, StringSplitOptions.RemoveEmptyEntries);
        }
        if(rgbParts.Length!=3) return false;
      }
      double dr,dg,db;
      if(!double.TryParse(rgbParts[0],NumberStyles.Float,CultureInfo.InvariantCulture,out dr)
         || !double.TryParse(rgbParts[1],NumberStyles.Float,CultureInfo.InvariantCulture,out dg)
         || !double.TryParse(rgbParts[2],NumberStyles.Float,CultureInfo.InvariantCulture,out db)) return false;
      if(dr<0 || dr>255 || dg<0 || dg>255 || db<0 || db>255) return false;
      int a=255;
      if(alphaStr!=null && !TryParseAlphaToken(alphaStr,out a)) return false;
      color=Color.FromArgb(a,(int)Math.Round(dr),(int)Math.Round(dg),(int)Math.Round(db));
      return true;
    }
    return false;
  }
  public void PlayPath(AsterCursorKeyframe[] keyframes) {
    if(IsDisposed || keyframes==null || keyframes.Length==0) return;
    long now=Stopwatch.GetTimestamp();
    AsterCursorKeyframe first=keyframes[0];
    pathOriginX=(shown && hasPos) ? curX : first.X;
    pathOriginY=(shown && hasPos) ? curY : first.Y;
    curX=pathOriginX;
    curY=pathOriginY;
    hasPos=true;
    docked=false;
    glideStartTick=0;
    pathFrames=keyframes;
    pathActive=true;
    pathStartTick=now;
    pathNextPulseIdx=0;
    lastKeepOnTopTick=0;
    lastTelemetryTick=0;
    pendingTelemetryPulse=false;
    telemetryPathJustCompleted=false;
    lastScreenX=(int)Math.Round(curX);
    lastScreenY=(int)Math.Round(curY);
    lastScale=QueryScaleAt(lastScreenX,lastScreenY);
    isDrawing=first.TMs<=0 && first.Drawing;
    Color parsedInk;
    if(!String.IsNullOrEmpty(first.StrokeColor) && TryParseCssColor(first.StrokeColor,out parsedInk)) {
      hasDrawInk=true; drawInkColor=Color.FromArgb(255,parsedInk.R,parsedInk.G,parsedInk.B);
    } else {
      hasDrawInk=false;
    }
    currentLabel=first.TMs>0 ? "准备标注" : (first.Label ?? "");
    badgeText=FormatBadgeText(ownerTag,currentLabel);
    dirty=true;
    StepAnimation();
    if(!Visible) Show();
    if(!shown) { shown=true; dirty=true; StepAnimation(); }
    KeepOnTop();
  }
  public void CancelPath(string idleLabel) {
    pathActive=false;
    pathFrames=null;
    isDrawing=false;
    hasDrawInk=false;
    if(idleLabel!=null) {
      currentLabel=idleLabel;
      badgeText=FormatBadgeText(ownerTag,currentLabel);
    }
    dirty=true;
    if(!IsDisposed && shown) StepAnimation();
  }
  public bool ConsumeTelemetryDue(long nowTicks,long freq,out bool pulseNow) {
    pulseNow=false;
    if(telemetryPathJustCompleted) {
      telemetryPathJustCompleted=false;
      pulseNow=pendingTelemetryPulse;
      pendingTelemetryPulse=false;
      lastTelemetryTick=nowTicks;
      return true;
    }
    if(!pathActive) return false;
    long minIntervalTicks=(freq*45L)/1000L;
    if(pendingTelemetryPulse || lastTelemetryTick==0 || (nowTicks-lastTelemetryTick)>=minIntervalTicks) {
      pulseNow=pendingTelemetryPulse;
      pendingTelemetryPulse=false;
      lastTelemetryTick=nowTicks;
      return true;
    }
    return false;
  }
  public void ShowAt(int screenX,int screenY,bool pulse,string label,bool isDock) {
    if(IsDisposed) return;
    pathActive=false;
    pathFrames=null;
    isDrawing=false;
    hasDrawInk=false;
    long now=Stopwatch.GetTimestamp();
    float dist=hasPos ? (float)Math.Sqrt(Math.Pow(screenX-curX,2)+Math.Pow(screenY-curY,2)) : 99999f;
    if(!shown || !hasPos || dist>6000f || dist<1f) {
      curX=startX=targetX=screenX;
      curY=startY=targetY=screenY;
      glideStartTick=0;
      hasPos=true;
    } else {
      startX=curX;startY=curY;targetX=screenX;targetY=screenY;glideStartTick=now;
      glideDurationMs=Math.Max(90,Math.Min(180,(int)Math.Round(dist/7.5)));
    }
    lastScreenX=screenX;
    lastScreenY=screenY;
    docked=isDock;
    if(pulse) rippleStartTick=now;
    currentLabel=label ?? "";
    badgeText=FormatBadgeText(ownerTag,currentLabel);
    lastScale=QueryScaleAt(screenX,screenY);
    dirty=true;
    StepAnimation();
    if(!Visible) {
      Show();
    }
    if(!shown) {
      shown=true;
      dirty=true;
      StepAnimation();
    }
    KeepOnTop();
  }
  public void TrackAt(int screenX,int screenY,string label) {
    if(IsDisposed) return;
    pathActive=false;
    pathFrames=null;
    isDrawing=false;
    hasDrawInk=false;
    curX=startX=targetX=screenX;
    curY=startY=targetY=screenY;
    glideStartTick=0;
    hasPos=true;
    docked=false;
    lastScreenX=screenX;
    lastScreenY=screenY;
    if(label!=null) {
      currentLabel=label;
      badgeText=FormatBadgeText(ownerTag,currentLabel);
    }
    lastScale=QueryScaleAt(screenX,screenY);
    dirty=true;
    StepAnimation();
    if(!Visible) Show();
    if(!shown) {
      shown=true;
      dirty=true;
      StepAnimation();
    }
    long now=Stopwatch.GetTimestamp();
    if(lastKeepOnTopTick==0 || (now-lastKeepOnTopTick)>=((Stopwatch.Frequency*120L)/1000L)) {
      lastKeepOnTopTick=now;
      KeepOnTop();
    }
  }
  public void HideCursor() {
    if(IsDisposed) return;
    glideStartTick=0;
    rippleStartTick=0;
    pathActive=false;
    pathFrames=null;
    isDrawing=false;
    hasDrawInk=false;
    dirty=false;
    shown=false;
    docked=false;
    if(Visible) Hide();
  }
  public void KeepOnTop() {
    if(IsDisposed || !IsHandleCreated || !shown) return;
    SetWindowPos(Handle,new IntPtr(-1),0,0,0,0,0x061Bu);
  }
  public bool StepAnimation() {
    if(IsDisposed || !hasPos) return false;
    long now=Stopwatch.GetTimestamp();
    long freq=Stopwatch.Frequency;
    bool animating=false;
    if(pathActive && pathFrames!=null && pathFrames.Length>0) {
      double elapsedMs=((double)(now-pathStartTick)*1000.0)/freq;
      AsterCursorKeyframe first=pathFrames[0];
      AsterCursorKeyframe last=pathFrames[pathFrames.Length-1];
      if(lastKeepOnTopTick==0 || (now-lastKeepOnTopTick)>=((freq*140L)/1000L)) {
        lastKeepOnTopTick=now;
        KeepOnTop();
      }
      if(elapsedMs<first.TMs && first.TMs>0) {
        double lt=Math.Min(1.0,Math.Max(0.0,elapsedMs/(double)first.TMs));
        double eased=1.0-Math.Pow(1.0-lt,3.0);
        curX=(float)(pathOriginX+(first.X-pathOriginX)*eased);
        curY=(float)(pathOriginY+(first.Y-pathOriginY)*eased);
        isDrawing=false;
        Color parsedInk;
        if(!String.IsNullOrEmpty(first.StrokeColor) && TryParseCssColor(first.StrokeColor,out parsedInk)) {
          hasDrawInk=true; drawInkColor=Color.FromArgb(255,parsedInk.R,parsedInk.G,parsedInk.B);
        } else {
          hasDrawInk=false;
        }
        string prepLabel="准备标注";
        if(!String.Equals(currentLabel,prepLabel,StringComparison.Ordinal)) {
          currentLabel=prepLabel; badgeText=FormatBadgeText(ownerTag,currentLabel);
        }
        lastScreenX=(int)Math.Round(curX); lastScreenY=(int)Math.Round(curY);
        dirty=true; animating=true;
      } else {
        while(pathNextPulseIdx<pathFrames.Length && elapsedMs>=pathFrames[pathNextPulseIdx].TMs) {
          if(pathFrames[pathNextPulseIdx].Pulse) {
            rippleStartTick=now;
            pendingTelemetryPulse=true;
          }
          pathNextPulseIdx++;
        }
        if(elapsedMs>=last.TMs) {
          curX=last.X; curY=last.Y;
          lastScreenX=last.X; lastScreenY=last.Y;
          pathActive=false; pathFrames=null;
          isDrawing=false; hasDrawInk=false;
          string doneLabel=String.IsNullOrEmpty(last.Label) ? "标注完成" : last.Label;
          if(!String.Equals(currentLabel,doneLabel,StringComparison.Ordinal)) {
            currentLabel=doneLabel; badgeText=FormatBadgeText(ownerTag,currentLabel);
          }
          lastScale=QueryScaleAt(lastScreenX,lastScreenY);
          KeepOnTop();
          telemetryPathJustCompleted=true;
          dirty=true;
        } else {
          int segIdx=0;
          for(int i=0;i<pathFrames.Length-1;i++) {
            if(elapsedMs>=pathFrames[i].TMs) segIdx=i;
            else break;
          }
          AsterCursorKeyframe a=pathFrames[segIdx];
          AsterCursorKeyframe b=pathFrames[Math.Min(pathFrames.Length-1,segIdx+1)];
          double span=(double)Math.Max(1,b.TMs-a.TMs);
          double frac=(b.TMs>a.TMs) ? Math.Min(1.0,Math.Max(0.0,(elapsedMs-a.TMs)/span)) : 1.0;
          curX=(float)(a.X+(b.X-a.X)*frac);
          curY=(float)(a.Y+(b.Y-a.Y)*frac);
          lastScreenX=(int)Math.Round(curX); lastScreenY=(int)Math.Round(curY);
          isDrawing=a.Drawing;
          Color parsedInk;
          if(!String.IsNullOrEmpty(a.StrokeColor) && TryParseCssColor(a.StrokeColor,out parsedInk)) {
            hasDrawInk=true; drawInkColor=Color.FromArgb(255,parsedInk.R,parsedInk.G,parsedInk.B);
          } else {
            hasDrawInk=false;
          }
          string segLabel=a.Label ?? "";
          if(!String.Equals(currentLabel,segLabel,StringComparison.Ordinal)) {
            currentLabel=segLabel; badgeText=FormatBadgeText(ownerTag,currentLabel);
          }
          dirty=true; animating=true;
        }
      }
    } else if(glideStartTick!=0) {
      double elapsedMs=((double)(now-glideStartTick)*1000.0)/freq;
      double t=Math.Min(1.0,Math.Max(0.0,elapsedMs/(double)Math.Max(1,glideDurationMs)));
      double eased=1.0-Math.Pow(1.0-t,3.0);
      curX=(float)(startX+(targetX-startX)*eased);
      curY=(float)(startY+(targetY-startY)*eased);
      dirty=true;
      if(t>=1.0) { curX=targetX; curY=targetY; glideStartTick=0; } else { animating=true; }
    }
    float rippleProgress=-1f;
    if(rippleStartTick!=0) {
      double rMs=((double)(now-rippleStartTick)*1000.0)/freq;
      double rt=rMs/RippleDurationMs;
      if(rt>=1.0) { rippleStartTick=0; dirty=true; }
      else { rippleProgress=(float)rt; animating=true; dirty=true; }
    }
    if(dirty) {
      dirty=false;
      RenderFrame(rippleProgress);
    }
    return animating;
  }
  static GraphicsPath BuildPointerPath(float anchor,float s,float dx,float dy) {
    float ox=anchor+dx;
    float oy=anchor+dy;
    GraphicsPath path=new GraphicsPath();
    PointF p0=new PointF(ox+2.8f*s,oy+1.8f*s);
    PointF p1=new PointF(ox+12.8f*s,oy+9.6f*s);
    PointF p2=new PointF(ox+12.2f*s,oy+13.7f*s);
    PointF p3=new PointF(ox+5.0f*s,oy+16.8f*s);
    PointF p4=new PointF(ox+1.4f*s,oy+15.2f*s);
    PointF p5=new PointF(ox+0.7f*s,oy+3.0f*s);
    path.AddLine(p0,p1);
    path.AddBezier(p1,new PointF(ox+14.9f*s,oy+11.2f*s),new PointF(ox+14.5f*s,oy+13.3f*s),p2);
    path.AddBezier(p2,new PointF(ox+9.3f*s,oy+13.4f*s),new PointF(ox+6.8f*s,oy+14.4f*s),p3);
    path.AddBezier(p3,new PointF(ox+3.2f*s,oy+18.2f*s),new PointF(ox+1.5f*s,oy+17.6f*s),p4);
    path.AddLine(p4,p5);
    path.AddBezier(p5,new PointF(ox+0.6f*s,oy+0.9f*s),new PointF(ox+1.3f*s,oy+0.7f*s),p0);
    path.CloseFigure();
    return path;
  }
  static void DrawBadgeEmblem(Graphics g,int shapeKind,float cx,float cy,float s,Color accent) {
    float r=3.8f*s;
    using(SolidBrush b=new SolidBrush(accent))
    using(Pen p=new Pen(Color.White,Math.Max(1.0f,1.0f*s))) {
      if(shapeKind==1) {
        PointF[] d=new PointF[] { new PointF(cx,cy-r), new PointF(cx+r,cy), new PointF(cx,cy+r), new PointF(cx-r,cy) };
        g.FillPolygon(b,d);
      } else if(shapeKind==2) {
        PointF[] st=new PointF[] {
          new PointF(cx,cy-r*1.15f), new PointF(cx+r*0.42f,cy-r*0.42f),
          new PointF(cx+r*1.15f,cy), new PointF(cx+r*0.42f,cy+r*0.42f),
          new PointF(cx,cy+r*1.15f), new PointF(cx-r*0.42f,cy+r*0.42f),
          new PointF(cx-r*1.15f,cy), new PointF(cx-r*0.42f,cy-r*0.42f)
        };
        g.FillPolygon(b,st);
      } else if(shapeKind==3) {
        PointF[] tri=new PointF[] { new PointF(cx,cy-r), new PointF(cx+r,cy+r*0.85f), new PointF(cx-r,cy+r*0.85f) };
        g.FillPolygon(b,tri);
      } else if(shapeKind==4) {
        g.DrawEllipse(p,cx-r,cy-r,r*2f,r*2f);
        g.FillEllipse(b,cx-r*0.45f,cy-r*0.45f,r*0.9f,r*0.9f);
      } else if(shapeKind==5) {
        g.FillRectangle(b,cx-r*0.8f,cy-r*0.8f,r*1.6f,r*1.6f);
        g.DrawRectangle(p,cx-r*0.8f,cy-r*0.8f,r*1.6f,r*1.6f);
      } else {
        g.FillEllipse(b,cx-r*0.9f,cy-r*0.9f,r*1.8f,r*1.8f);
      }
    }
  }
  void RenderFrame(float rippleProgress) {
    if(!IsHandleCreated) CreateHandle();
    float s=lastScale;
    int anchor=(int)Math.Ceiling(32f*s);
    StyleVisual vis=ResolveStyle(styleName);
    using(Font font=new Font(SystemFonts.MessageBoxFont.FontFamily,8.5f*s,FontStyle.Bold,GraphicsUnit.Pixel)) {
      int textW=100,textH=16;
      using(Bitmap probe=new Bitmap(1,1,PixelFormat.Format32bppPArgb)) using(Graphics pg=Graphics.FromImage(probe)) {
        SizeF measured=pg.MeasureString(badgeText,font);
        textW=(int)Math.Ceiling(measured.Width);
        textH=(int)Math.Ceiling(measured.Height);
      }
      int padX=(int)Math.Ceiling(8f*s);
      int padY=(int)Math.Ceiling(4f*s);
      int emblemSize=(int)Math.Ceiling(9f*s);
      int emblemGap=(int)Math.Ceiling(5f*s);
      int pillW=Math.Max((int)Math.Ceiling(68f*s),textW+padX*2+emblemSize+emblemGap);
      int pillH=Math.Max((int)Math.Ceiling(20f*s),textH+padY*2);
      int pillX=anchor+(int)Math.Round(17f*s);
      int pillY=anchor+(int)Math.Round(15f*s);
      int bmpW=Math.Max(anchor*2+8,pillX+pillW+(int)Math.Ceiling(8f*s));
      int bmpH=Math.Max(anchor*2+8,pillY+pillH+(int)Math.Ceiling(8f*s));
      using(Bitmap bmp=new Bitmap(bmpW,bmpH,PixelFormat.Format32bppPArgb)) {
        using(Graphics g=Graphics.FromImage(bmp)) {
          g.Clear(Color.Transparent);
          g.SmoothingMode=SmoothingMode.AntiAlias;
          g.TextRenderingHint=TextRenderingHint.AntiAliasGridFit;
          if(rippleProgress>=0f && rippleProgress<1f) {
            float eased=1f-(float)Math.Pow(1f-rippleProgress,3.0);
            float outerR=(4f+22f*eased)*s;
            int outerAlpha=Math.Max(0,Math.Min(230,(int)Math.Round(225f*(1f-rippleProgress))));
            Color rOuter=hasDrawInk ? drawInkColor : vis.RippleOuter;
            Color rInner=hasDrawInk
              ? Color.FromArgb(255,Math.Min(255,(drawInkColor.R+255)/2),Math.Min(255,(drawInkColor.G+255)/2),Math.Min(255,(drawInkColor.B+255)/2))
              : vis.RippleInner;
            using(Pen outerPen=new Pen(Color.FromArgb(outerAlpha,rOuter),Math.Max(1.5f,2.2f*s))) {
              g.DrawEllipse(outerPen,anchor-outerR,anchor-outerR,outerR*2f,outerR*2f);
            }
            if(rippleProgress>0.12f) {
              float innerP=(rippleProgress-0.12f)/0.88f;
              float innerR=(3f+14f*innerP)*s;
              int innerAlpha=Math.Max(0,Math.Min(200,(int)Math.Round(190f*(1f-innerP))));
              using(SolidBrush innerFill=new SolidBrush(Color.FromArgb(innerAlpha/4,rInner)))
              using(Pen innerPen=new Pen(Color.FromArgb(innerAlpha,rInner),Math.Max(1.2f,1.5f*s))) {
                g.FillEllipse(innerFill,anchor-innerR,anchor-innerR,innerR*2f,innerR*2f);
                g.DrawEllipse(innerPen,anchor-innerR,anchor-innerR,innerR*2f,innerR*2f);
              }
            }
          }
          if(isDrawing) {
            Color nibColor=hasDrawInk ? drawInkColor : vis.Border;
            float haloR=7.0f*s;
            using(SolidBrush halo=new SolidBrush(Color.FromArgb(80,nibColor))) {
              g.FillEllipse(halo,anchor-haloR,anchor-haloR,haloR*2f,haloR*2f);
            }
          }
          using(GraphicsPath shadowPath=BuildPointerPath(anchor,s,1.1f*s,1.9f*s))
          using(SolidBrush shBrush=new SolidBrush(Color.FromArgb(92,15,23,42))) {
            g.FillPath(shBrush,shadowPath);
          }
          Color bodyBase=(isDrawing && hasDrawInk) ? drawInkColor : vis.Fill;
          Color bodyTop=Color.FromArgb(
            255,
            Math.Min(255,bodyBase.R+28),
            Math.Min(255,bodyBase.G+28),
            Math.Min(255,bodyBase.B+28)
          );
          using(GraphicsPath pointerPath=BuildPointerPath(anchor,s,0f,0f))
          using(LinearGradientBrush fill=new LinearGradientBrush(
            new PointF(anchor,anchor),
            new PointF(anchor+15f*s,anchor+18f*s),
            bodyTop,
            bodyBase
          ))
          using(Pen outline=new Pen(Color.FromArgb(255,255,255,255),Math.Max(1.9f,2.2f*s))) {
            outline.LineJoin=LineJoin.Round;
            outline.StartCap=LineCap.Round;
            outline.EndCap=LineCap.Round;
            g.FillPath(fill,pointerPath);
            g.DrawPath(outline,pointerPath);
          }
          if(isDrawing) {
            Color nibColor=hasDrawInk ? drawInkColor : vis.Border;
            float dotR=3.0f*s;
            using(SolidBrush nibFill=new SolidBrush(Color.FromArgb(245,nibColor)))
            using(Pen nibRim=new Pen(Color.FromArgb(235,255,255,255),Math.Max(1.0f,1.1f*s))) {
              g.FillEllipse(nibFill,anchor-dotR,anchor-dotR,dotR*2f,dotR*2f);
              g.DrawEllipse(nibRim,anchor-dotR,anchor-dotR,dotR*2f,dotR*2f);
            }
          }
          int radius=(int)Math.Ceiling(6f*s);
          int dia=radius*2;
          using(GraphicsPath path=new GraphicsPath())
          using(SolidBrush pill=new SolidBrush(Color.FromArgb(236,15,23,42)))
          using(Pen border=new Pen(vis.Border,Math.Max(1.1f,1.2f*s))) {
            path.AddArc(pillX,pillY,dia,dia,180,90);
            path.AddArc(pillX+pillW-dia,pillY,dia,dia,270,90);
            path.AddArc(pillX+pillW-dia,pillY+pillH-dia,dia,dia,0,90);
            path.AddArc(pillX,pillY+pillH-dia,dia,dia,90,90);
            path.CloseFigure();
            g.FillPath(pill,path);
            g.DrawPath(border,path);
          }
          DrawBadgeEmblem(g,vis.ShapeKind,pillX+padX+(emblemSize*0.5f),pillY+(pillH*0.5f),s,vis.Border);
          using(SolidBrush textBrush=new SolidBrush(Color.White)) {
            g.DrawString(badgeText,font,textBrush,pillX+padX+emblemSize+emblemGap,pillY+padY);
          }
        }
        IntPtr screenDc=GetDC(IntPtr.Zero);
        IntPtr memDc=CreateCompatibleDC(screenDc);
        IntPtr hBitmap=IntPtr.Zero;
        IntPtr oldBitmap=IntPtr.Zero;
        try {
          hBitmap=bmp.GetHbitmap(Color.FromArgb(0));
          oldBitmap=SelectObject(memDc,hBitmap);
          ULWSize size=new ULWSize { Width=bmp.Width,Height=bmp.Height };
          ULWPoint src=new ULWPoint { X=0,Y=0 };
          ULWPoint dst=new ULWPoint { X=(int)Math.Round(curX)-anchor,Y=(int)Math.Round(curY)-anchor };
          BLENDFUNCTION blend=new BLENDFUNCTION { BlendOp=0,BlendFlags=0,SourceConstantAlpha=255,AlphaFormat=1 };
          UpdateLayeredWindow(Handle,screenDc,ref dst,ref size,memDc,ref src,0,ref blend,2);
        } finally {
          if(oldBitmap!=IntPtr.Zero) SelectObject(memDc,oldBitmap);
          if(hBitmap!=IntPtr.Zero) DeleteObject(hBitmap);
          DeleteDC(memDc);
          ReleaseDC(IntPtr.Zero,screenDc);
        }
      }
    }
  }
}
public sealed class AsterCursorInfo {
  public string CursorId,OwnerId,Style,OwnerTag;
  public static readonly AsterCursorInfo Default=new AsterCursorInfo {
    CursorId="default",OwnerId="default",Style="cobalt_classic",OwnerTag="Aster AI"
  };
  public static AsterCursorInfo Normalize(AsterCursorInfo c) {
    if(c==null) return Default;
    return new AsterCursorInfo {
      CursorId=String.IsNullOrEmpty(c.CursorId) ? "default" : c.CursorId,
      OwnerId=String.IsNullOrEmpty(c.OwnerId) ? "default" : c.OwnerId,
      Style=String.IsNullOrEmpty(c.Style) ? "cobalt_classic" : c.Style,
      OwnerTag=String.IsNullOrEmpty(c.OwnerTag) ? "Aster AI" : c.OwnerTag
    };
  }
}
public sealed class AsterInputStep {
  public string Action,Button,Text,Key,ElementId,Operation,Value;
  public string[] Modifiers;
  public int X,Y,Count,DurationMs,Delta;
  public bool Horizontal,HasXY,FallbackToClick;
  public AsterComputer.Point[] Path;
}
public static class AsterComputer {
  public static AsterControlSession Session;
  static readonly object writeGate=new object();
  static readonly object foregroundGate=new object();
  static readonly object windowGateMapLock=new object();
  static readonly Dictionary<long,object> windowGates=new Dictionary<long,object>();
  static readonly object cursorTargetGate=new object();
  struct CursorTarget { public IntPtr Window; public Point Point; }
  static readonly Dictionary<string,CursorTarget> lastCursorTargets=new Dictionary<string,CursorTarget>(StringComparer.Ordinal);
  static object GetWindowGate(IntPtr h) {
    long k=h.ToInt64();
    lock(windowGateMapLock) {
      object gate;
      if(!windowGates.TryGetValue(k,out gate)) {
        if(windowGates.Count>128) windowGates.Clear();
        gate=new object();
        windowGates[k]=gate;
      }
      return gate;
    }
  }
  public static void WriteLine(StreamWriter writer,string line) {
    lock(writeGate) { writer.WriteLine(line); }
  }
  static string EscapeJson(string s) {
    if(String.IsNullOrEmpty(s)) return "";
    StringBuilder sb=new StringBuilder(s.Length+8);
    foreach(char c in s) {
      if(c=='\\') sb.Append("\\\\");
      else if(c=='\"') sb.Append("\\\"");
      else if(c=='\n') sb.Append("\\n");
      else if(c=='\r') sb.Append("\\r");
      else if(c=='\t') sb.Append("\\t");
      else if(c>=' ') sb.Append(c);
    }
    return sb.ToString();
  }
  public static void BindNotificationWriter(AsterControlSession session,StreamWriter writer) {
    session.OnAnnotationsCleared=delegate {
      try { WriteLine(writer,"{\"event\":\"annotations_cleared\",\"reason\":\"escape\"}"); } catch {}
    };
    session.OnAiCursorEvent=delegate(string cid,string style,string ownerTag,int sx,int sy,string label,bool pulse,bool visible) {
      try {
        string cidJson="\""+EscapeJson(String.IsNullOrEmpty(cid) ? "default" : cid)+"\"";
        string styleJson="\""+EscapeJson(String.IsNullOrEmpty(style) ? "cobalt_classic" : style)+"\"";
        string ownerJson="\""+EscapeJson(String.IsNullOrEmpty(ownerTag) ? "Aster AI" : ownerTag)+"\"";
        string labelJson=String.IsNullOrEmpty(label) ? "null" : "\""+EscapeJson(label)+"\"";
        string json=String.Format(
          "{{\"event\":\"ai_cursor\",\"cursorId\":{0},\"style\":{1},\"ownerTag\":{2},\"screenX\":{3},\"screenY\":{4},\"label\":{5},\"pulse\":{6},\"visible\":{7}}}",
          cidJson,styleJson,ownerJson,sx,sy,labelJson,pulse?"true":"false",visible?"true":"false"
        );
        WriteLine(writer,json);
      } catch {}
    };
  }
  public static void GuardConnection(System.Threading.Tasks.Task<string> read) {
    read.ContinueWith(delegate(System.Threading.Tasks.Task<string> result) {
      if(result.IsFaulted || result.IsCanceled || result.Result==null) AsterControlSession.Terminate(0);
    },System.Threading.Tasks.TaskScheduler.Default);
  }
  public static IDisposable Deadline() { return new System.Threading.Timer(delegate(object _) { AsterControlSession.Terminate(3); },null,22000,System.Threading.Timeout.Infinite); }
  public delegate bool EnumProc(IntPtr h, IntPtr p);
  [StructLayout(LayoutKind.Sequential)] public struct Rect { public int Left,Top,Right,Bottom; }
  [StructLayout(LayoutKind.Sequential)] public struct Point { public int X,Y; }
  [StructLayout(LayoutKind.Sequential)] public struct Mouse { public int X,Y; public uint Data,Flags,Time; public UIntPtr Extra; }
  [StructLayout(LayoutKind.Sequential)] public struct Keyboard { public ushort Vk,Scan; public uint Flags,Time; public UIntPtr Extra; }
  [StructLayout(LayoutKind.Explicit)] public struct Union { [FieldOffset(0)] public Mouse Mouse; [FieldOffset(0)] public Keyboard Key; }
  [StructLayout(LayoutKind.Sequential)] public struct Input { public uint Type; public Union Data; }
  [DllImport("user32.dll")] static extern bool EnumWindows(EnumProc cb, IntPtr p);
  [DllImport("user32.dll")] static extern bool EnumChildWindows(IntPtr parent, EnumProc cb, IntPtr p);
  [DllImport("user32.dll")] static extern bool IsWindowVisible(IntPtr h);
  [DllImport("user32.dll")] static extern bool IsHungAppWindow(IntPtr h);
  [DllImport("user32.dll", CharSet=CharSet.Unicode)] static extern int GetWindowText(IntPtr h, StringBuilder s, int n);
  [DllImport("user32.dll")] static extern uint GetWindowThreadProcessId(IntPtr h, out uint pid);
  [DllImport("kernel32.dll")] static extern IntPtr OpenProcess(uint access, bool inherit, uint pid);
  [DllImport("kernel32.dll", CharSet=CharSet.Unicode)] static extern bool QueryFullProcessImageName(IntPtr p, int flags, StringBuilder path, ref int size);
  [DllImport("kernel32.dll")] static extern bool CloseHandle(IntPtr h);
  [DllImport("kernel32.dll")] static extern uint GetCurrentProcessId();
  [DllImport("kernel32.dll")] static extern uint GetCurrentThreadId();
  [DllImport("user32.dll")] static extern bool GetWindowRect(IntPtr h, out Rect r);
  [DllImport("user32.dll")] static extern bool IsWindow(IntPtr h);
  [DllImport("user32.dll")] static extern bool IsIconic(IntPtr h);
  [DllImport("user32.dll")] static extern bool IsZoomed(IntPtr h);
  [DllImport("user32.dll")] static extern bool ShowWindow(IntPtr h, int cmd);
  [DllImport("user32.dll")] static extern bool BringWindowToTop(IntPtr h);
  [DllImport("user32.dll")] static extern bool AttachThreadInput(uint idAttach, uint idAttachTo, bool fAttach);
  [DllImport("user32.dll")] static extern void SwitchToThisWindow(IntPtr h, bool fAltTab);
  [DllImport("user32.dll")] static extern bool SetForegroundWindow(IntPtr h);
  [DllImport("user32.dll")] static extern IntPtr GetForegroundWindow();
  [DllImport("user32.dll")] static extern IntPtr WindowFromPoint(Point p);
  [DllImport("user32.dll")] static extern IntPtr GetAncestor(IntPtr h, uint flags);
  [DllImport("user32.dll")] static extern bool PrintWindow(IntPtr h, IntPtr dc, uint flags);
  [DllImport("user32.dll")] static extern bool SetProcessDPIAware();
  [DllImport("user32.dll")] static extern IntPtr SetThreadDpiAwarenessContext(IntPtr context);
  [DllImport("user32.dll")] static extern uint SendInput(uint n, Input[] inputs, int size);
  [DllImport("user32.dll")] static extern short GetAsyncKeyState(int key);
  [DllImport("user32.dll")] static extern bool GetCursorPos(out Point point);
  [DllImport("user32.dll")] static extern bool SetCursorPos(int x,int y);
  [DllImport("user32.dll",SetLastError=true)] static extern bool PostMessage(IntPtr window,uint message,UIntPtr parameter,IntPtr position);
  [DllImport("user32.dll")] static extern uint GetClipboardSequenceNumber();
  [DllImport("kernel32.dll",CharSet=CharSet.Unicode)] static extern int PackageFamilyNameFromFullName(string packageFullName,ref uint packageFamilyNameLength,StringBuilder packageFamilyName);
  public static string PackageFamilyName(string packageFullName) {
    if(String.IsNullOrEmpty(packageFullName)) return "";
    uint len=256;
    StringBuilder sb=new StringBuilder((int)len);
    int rc=PackageFamilyNameFromFullName(packageFullName,ref len,sb);
    if(rc==122 && len>0 && len<1024) {
      sb=new StringBuilder((int)len);
      rc=PackageFamilyNameFromFullName(packageFullName,ref len,sb);
    }
    return rc==0 ? sb.ToString() : "";
  }
  static readonly object inputGate=new object();
  static readonly object elementCacheGate=new object();
  static readonly List<Input> heldInputs=new List<Input>();
  static readonly Dictionary<string,Dictionary<string,AutomationElement>> elementCaches=new Dictionary<string,Dictionary<string,AutomationElement>>(StringComparer.Ordinal);
  static readonly LinkedList<string> elementCacheOrder=new LinkedList<string>();
  const int MaxElementCacheEntries=32;
  public static uint ClipboardVersion() { return GetClipboardSequenceNumber(); }
  // GetMonitorInfo and GetWindowRect otherwise inherit the primary display's
  // scaling factor from the PowerShell host, even for a 100% secondary display.
  internal static IntPtr EnterPhysicalPixels() {
    try {
      IntPtr previous=SetThreadDpiAwarenessContext(new IntPtr(-4)); // PER_MONITOR_AWARE_V2
      return previous!=IntPtr.Zero ? previous : SetThreadDpiAwarenessContext(new IntPtr(-3));
    } catch(EntryPointNotFoundException) { return IntPtr.Zero; }
  }
  public static void Init() {
    if(EnterPhysicalPixels()==IntPtr.Zero) SetProcessDPIAware();
  }
  public static string OwnerPathOf(IntPtr h) {
    uint pid; GetWindowThreadProcessId(h, out pid);
    IntPtr p=OpenProcess(0x1000,false,pid); if(p==IntPtr.Zero) return "";
    try { int size=4096; StringBuilder s=new StringBuilder(size); return QueryFullProcessImageName(p,0,s,ref size) ? s.ToString() : ""; }
    finally { CloseHandle(p); }
  }
  static bool IsFrameHost(string path) {
    return String.Equals(path,Path.Combine(Environment.SystemDirectory,"ApplicationFrameHost.exe"),StringComparison.OrdinalIgnoreCase);
  }
  public static string SelectApplicationPath(string owner,string[] children) {
    if(!IsFrameHost(owner)) return owner;
    HashSet<string> applications=new HashSet<string>(StringComparer.OrdinalIgnoreCase);
    foreach(string child in children) if(!String.IsNullOrWhiteSpace(child) && !IsFrameHost(child)) applications.Add(child);
    if(applications.Count==1) foreach(string application in applications) return application;
    return ""; // Missing or ambiguous application identity must not grant access to the shared host.
  }
  static string ApplicationPathOf(IntPtr h,string owner) {
    if(!IsFrameHost(owner)) return owner;
    uint ownerPid; GetWindowThreadProcessId(h,out ownerPid);
    HashSet<uint> processes=new HashSet<uint>();processes.Add(ownerPid);
    List<string> children=new List<string>();
    EnumChildWindows(h,delegate(IntPtr child,IntPtr _) {
      uint pid; GetWindowThreadProcessId(child,out pid);
      if(pid!=0 && processes.Add(pid)) children.Add(OwnerPathOf(child));
      return true;
    },IntPtr.Zero);
    return SelectApplicationPath(owner,children.ToArray());
  }
  public static bool IsControlWindow(IntPtr h) { uint pid;GetWindowThreadProcessId(h,out pid);return pid!=0 && pid==GetCurrentProcessId(); }
  public static string PathOf(IntPtr h) { return IsControlWindow(h) ? "" : ApplicationPathOf(h,OwnerPathOf(h)); }
  // Owned/tool windows may be visible even when Process.MainWindowHandle is zero.
  public static IntPtr UniqueProcessWindow(uint processId) {
    IntPtr found=IntPtr.Zero;
    EnumWindows(delegate(IntPtr h, IntPtr unused) {
      uint pid;
      GetWindowThreadProcessId(h,out pid);
      if(pid!=processId || !IsWindowVisible(h) || GetWindowText(h,new StringBuilder(2),2)==0) return true;
      if(found!=IntPtr.Zero) { found=IntPtr.Zero; return false; }
      found=h;
      return true;
    }, IntPtr.Zero);
    return found;
  }
  [DllImport("user32.dll")] static extern IntPtr GetWindow(IntPtr window,uint command);
  [DllImport("user32.dll",EntryPoint="GetWindowLongW")] static extern int WindowStyle(IntPtr window,int index);

  private static bool TrayWindow(IntPtr h,bool allowExplicitTaskbarWindow=false) {
    if(IsWindowVisible(h) || IsControlWindow(h)) return false;
    IntPtr owner=GetWindow(h,4);
    // WinForms can keep an invisible owner for a form without a taskbar button.
    if(owner!=IntPtr.Zero && IsWindowVisible(owner)) return false;
    int style=WindowStyle(h,-16), ex=WindowStyle(h,-20);
    Rect rect;
    bool framed=(style&0xc00000)==0xc00000;
    bool explicitTaskbarWindow=allowExplicitTaskbarWindow && (ex&0x00040000)!=0;
    return (style&0x40000000)==0 && (framed || explicitTaskbarWindow) && (ex&0x08000080)==0 &&
      GetWindowRect(h,out rect) && rect.Right-rect.Left>=160 && rect.Bottom-rect.Top>=80;
  }

  // Tray windows are candidates for an application permission request, never input targets.
  // No hidden window title, handle or geometry leaves the driver.
  public static string[] TrayApplications() {
    var paths=new HashSet<string>(StringComparer.OrdinalIgnoreCase);
    EnumWindows(delegate(IntPtr h,IntPtr _) {
      if(!TrayWindow(h)) return true;
      string executable=OwnerPathOf(h);
      if(!String.IsNullOrEmpty(executable) && !IsFrameHost(executable) &&
          executable.EndsWith(".exe",StringComparison.OrdinalIgnoreCase)) paths.Add(executable);
      return paths.Count<128;
    },IntPtr.Zero);
    var result=new string[paths.Count];paths.CopyTo(result);return result;
  }

  [DllImport("dwmapi.dll")] static extern int DwmGetWindowAttribute(IntPtr hwnd,int attribute,out int value,int size);
  [DllImport("user32.dll")] static extern bool IsWindowEnabled(IntPtr hwnd);

  private static IntPtr UniqueHiddenTrayMainWindow(string executable) {
    if(String.IsNullOrEmpty(executable) || IsFrameHost(executable)) return IntPtr.Zero;
    IntPtr found=IntPtr.Zero;
    EnumWindows(delegate(IntPtr h,IntPtr _) {
      if(!TrayWindow(h,true) || GetWindow(h,4)!=IntPtr.Zero || IsIconic(h) || IsZoomed(h) || !IsWindowEnabled(h) ||
          !String.Equals(OwnerPathOf(h),executable,StringComparison.OrdinalIgnoreCase) ||
          GetWindowText(h,new StringBuilder(2),2)==0) return true;
      int cloaked;
      if(DwmGetWindowAttribute(h,14,out cloaked,4)!=0 || cloaked!=0) return true;
      if(found!=IntPtr.Zero) { found=IntPtr.Zero; return false; }
      found=h;
      return true;
    },IntPtr.Zero);
    return found;
  }

  public sealed class TrayLaunchTarget {
    public IntPtr Handle { get; private set; }
    private readonly string executable;
    private readonly uint pid, thread;
    private readonly long processStart;

    internal TrayLaunchTarget(IntPtr hwnd,string path) {
      Handle=hwnd;
      executable=path;
      thread=GetWindowThreadProcessId(hwnd,out pid);
      processStart=StartTicks(pid);
    }

    private static long StartTicks(uint pid) {
      try { using(Process process=Process.GetProcessById((int)pid)) return process.StartTime.ToFileTimeUtc(); }
      catch(ArgumentException) { return 0; }
      catch(InvalidOperationException) { return 0; }
      catch(System.ComponentModel.Win32Exception) { return 0; }
    }

    public bool Matches(IntPtr hwnd) {
      uint owner;
      return processStart!=0 && hwnd==Handle && GetWindowThreadProcessId(hwnd,out owner)==thread && owner==pid &&
        String.Equals(OwnerPathOf(hwnd),executable,StringComparison.OrdinalIgnoreCase) && StartTicks(owner)==processStart;
    }

    public Func<IntPtr,bool> VerifyIdentity { get { return Matches; } }
    public Func<IntPtr,bool> VerifyHiddenMainWindow {
      get { return hwnd => Matches(hwnd) && UniqueHiddenTrayMainWindow(executable)==hwnd; }
    }
  }

  public static TrayLaunchTarget FindTrayLaunchTarget(string executable) {
    IntPtr hwnd=UniqueHiddenTrayMainWindow(executable);
    if(hwnd==IntPtr.Zero) return null;
    var target=new TrayLaunchTarget(hwnd,executable);
    return target.Matches(hwnd) ? target : null;
  }

  public static IntPtr[] VisibleLaunchWindows(string executable) {
    var handles=new List<IntPtr>();
    EnumWindows(delegate(IntPtr h,IntPtr _) {
      if(IsWindowVisible(h) && !IsControlWindow(h) && String.Equals(PathOf(h),executable,StringComparison.OrdinalIgnoreCase) &&
         GetWindowText(h,new StringBuilder(2),2)>0) handles.Add(h);
      return true;
    },IntPtr.Zero);
    return handles.ToArray();
  }

  public static Func<IntPtr,bool> VerifyLaunchWindow(string executable,uint excludedPid) {
    return hwnd => {
      uint pid;
      return GetWindowThreadProcessId(hwnd,out pid)!=0 && pid!=excludedPid &&
        String.Equals(PathOf(hwnd),executable,StringComparison.OrdinalIgnoreCase);
    };
  }

  public static object[] Windows() {
    List<object> values=new List<object>();
    EnumWindows(delegate(IntPtr h, IntPtr _) {
      if(IsWindowVisible(h) && !IsControlWindow(h)) {
        StringBuilder title=new StringBuilder(512); GetWindowText(h,title,512);
        if(title.Length>0) {
          string owner=OwnerPathOf(h);
          values.Add(new {
            windowId=h.ToInt64().ToString(),
            title=title.ToString(),
            executablePath=ApplicationPathOf(h,owner),
            ownerExecutablePath=owner,
            bounds=BoundsDict(h),
            state=WindowStateOf(h),
            isForeground=(h==GetForegroundWindow())
          });
        }
      }
      return true;
    },IntPtr.Zero); return values.ToArray();
  }
  public static Rect Bounds(IntPtr h) {
    Rect r; if(!GetWindowRect(h,out r) || r.Right<=r.Left || r.Bottom<=r.Top) throw new Exception("WINDOW_UNAVAILABLE");
    return r;
  }
  public static string WindowStateOf(IntPtr h) {
    if(IsIconic(h)) return "minimized";
    if(IsZoomed(h)) return "maximized";
    return "normal";
  }
  public static object BoundsDict(IntPtr h) {
    Rect r; if(!GetWindowRect(h,out r) || r.Right<=r.Left || r.Bottom<=r.Top) return null;
    return new { x=r.Left, y=r.Top, width=r.Right-r.Left, height=r.Bottom-r.Top };
  }
  [StructLayout(LayoutKind.Sequential)] struct NativeMsg { public IntPtr hwnd; public uint message; public UIntPtr wParam; public IntPtr lParam; public uint time; public Point pt; }
  [DllImport("user32.dll")] static extern bool PeekMessage(out NativeMsg msg, IntPtr hWnd, uint filterMin, uint filterMax, uint removeMsg);
  static void EnsureThreadMessageQueue() { NativeMsg msg; PeekMessage(out msg, IntPtr.Zero, 0u, 0u, 0u); }
  public static void Focus(IntPtr h) {
    Focus(h,AsterCursorInfo.Default);
  }
  public static void Focus(IntPtr h,AsterCursorInfo cursor) {
    lock(foregroundGate) {
      FocusLocked(h);
      ShowCursorForWindow(h,cursor,false,"激活窗口","激活窗口");
    }
  }
  static void FocusLocked(IntPtr h) {
    Session.CheckActive();
    if(GetForegroundWindow()!=h) {
      if(!IsWindow(h) || !IsWindowVisible(h)) throw new Exception("WINDOW_UNAVAILABLE");
      EnsureThreadMessageQueue();
      if(IsIconic(h)) ShowWindow(h,9);
      SetForegroundWindow(h);
      if(GetForegroundWindow()!=h) {
        IntPtr fg=GetForegroundWindow();
        uint currentThread=GetCurrentThreadId();
        uint unusedPid;
        uint fgThread=fg!=IntPtr.Zero ? GetWindowThreadProcessId(fg,out unusedPid) : 0;
        uint targetThread=GetWindowThreadProcessId(h,out unusedPid);
        bool attachedFg=false, attachedTarget=false;
        try {
          if(fgThread!=0 && fgThread!=currentThread) attachedFg=AttachThreadInput(currentThread,fgThread,true);
          if(targetThread!=0 && targetThread!=currentThread && targetThread!=fgThread) attachedTarget=AttachThreadInput(currentThread,targetThread,true);
          BringWindowToTop(h);
          ShowWindow(h,IsIconic(h) ? 9 : 5);
          SetForegroundWindow(h);
        } finally {
          if(attachedTarget) AttachThreadInput(currentThread,targetThread,false);
          if(attachedFg) AttachThreadInput(currentThread,fgThread,false);
        }
      }
      if(GetForegroundWindow()!=h) { try { AutomationElement.FromHandle(h).SetFocus(); } catch {} }
      if(GetForegroundWindow()!=h) SwitchToThisWindow(h,true);
      for(int attempt=0;attempt<10 && GetForegroundWindow()!=h;attempt++) {
        Session.CheckActive();
        Thread.Sleep(25);
      }
    }
    if(GetForegroundWindow()!=h) throw new Exception("FOCUS_REQUIRED");
    foreach(int vk in new int[]{0x10,0x11,0x12,0x5b,0x5c}) if(GetAsyncKeyState(vk)<0) throw new Exception("USER_INPUT_ACTIVE");
  }
  static Input Key(ushort key, bool up, bool unicode) {
    return new Input { Type=1, Data=new Union { Key=new Keyboard { Vk=unicode ? (ushort)0 : key, Scan=unicode ? key : (ushort)0, Flags=(uint)((unicode?4:0)|(up?2:0)) } } };
  }
  static void Send(IntPtr h, Input[] values) {
    lock(inputGate) {
      Session.CheckActive();
      if(GetForegroundWindow()!=h) throw new Exception("FOCUS_CHANGED");
      if(SendInput((uint)values.Length,values,Marshal.SizeOf(typeof(Input)))!=values.Length) throw new Exception("INPUT_BLOCKED");
    }
  }
  public static void ReleaseInputs() {
    lock(inputGate) {
      if(heldInputs.Count==0) return;
      Input[] releases=heldInputs.ToArray();heldInputs.Clear();
      SendInput((uint)releases.Length,releases,Marshal.SizeOf(typeof(Input)));
    }
  }
  static void HoldAndSend(IntPtr h,Input[] values,Input[] releases,bool complete=false) {
    lock(inputGate) {
      Session.CheckActive();
      heldInputs.AddRange(releases);Send(h,values);if(complete) heldInputs.Clear();
    }
  }
  static Point ClampToVirtualScreen(int screenX, int screenY) {
    Rectangle vs=System.Windows.Forms.SystemInformation.VirtualScreen;
    int minX=vs.Left, maxX=Math.Max(minX,vs.Right-1);
    int minY=vs.Top, maxY=Math.Max(minY,vs.Bottom-1);
    return new Point { X=Math.Max(minX,Math.Min(maxX,screenX)), Y=Math.Max(minY,Math.Min(maxY,screenY)) };
  }
  static Input ScreenPointToMouseInput(int screenX, int screenY) {
    Rectangle vs=System.Windows.Forms.SystemInformation.VirtualScreen;
    Point clamped=ClampToVirtualScreen(screenX,screenY);
    int width=Math.Max(2,vs.Width);
    int height=Math.Max(2,vs.Height);
    return new Input { Type=0,Data=new Union { Mouse=new Mouse { X=(int)((long)(clamped.X-vs.Left)*65535/(width-1)),Y=(int)((long)(clamped.Y-vs.Top)*65535/(height-1)),Flags=0xC001 } } };
  }
  static Input AtBounds(IntPtr h, Rect r, int x, int y) {
    if(x<0||y<0||x>=r.Right-r.Left||y>=r.Bottom-r.Top) throw new Exception("POINT_OUTSIDE_WINDOW");
    Point p=new Point { X=r.Left+x,Y=r.Top+y };
    if(GetAncestor(WindowFromPoint(p),2)!=h) throw new Exception("WINDOW_OCCLUDED");
    // Absolute movement shares the same SendInput batch as the click; the hit test is checked immediately before it.
    return ScreenPointToMouseInput(p.X,p.Y);
  }
  static Input At(IntPtr h, int x, int y) {
    FocusLocked(h);
    return AtBounds(h,Bounds(h),x,y);
  }
  static uint ButtonDown(string button) { return button=="right"?8u:button=="middle"?32u:2u; }
  static uint ButtonUp(string button) { return button=="right"?16u:button=="middle"?64u:4u; }
  static void CheckButtonAvailable(string button) {if(GetAsyncKeyState(button=="right"?2:button=="middle"?4:1)<0) throw new Exception("USER_INPUT_ACTIVE");}
  static Input MouseEvent(uint flags) { return new Input {Type=0,Data=new Union {Mouse=new Mouse {Flags=flags}}}; }
  static void ShowCursorForWindow(IntPtr h,AsterCursorInfo cursor,bool pulse,string label,string offscreenLabel) {
    if(Session==null) return;
    AsterCursorInfo c=AsterCursorInfo.Normalize(cursor);
    try {
      Rect r;
      if(IsWindow(h) && IsWindowVisible(h) && !IsIconic(h) && GetWindowRect(h,out r) && (r.Right-r.Left)>60 && (r.Bottom-r.Top)>60 && r.Left>-10000) {
        int sx=-1,sy=-1;
        bool found=false;
        lock(cursorTargetGate) {
          CursorTarget prev;
          if(lastCursorTargets.TryGetValue(c.CursorId,out prev) && prev.Window==h && prev.Point.X>=0 && prev.Point.Y>=0 && prev.Point.X<(r.Right-r.Left) && prev.Point.Y<(r.Bottom-r.Top)) {
            sx=r.Left+prev.Point.X;
            sy=r.Top+prev.Point.Y;
            found=true;
          }
        }
        if(!found) {
          sx=r.Left+(r.Right-r.Left)/2;
          sy=r.Top+Math.Min(110,Math.Max(36,(r.Bottom-r.Top)/3));
        }
        Session.ShowAiCursor(c.CursorId,c.Style,c.OwnerTag,sx,sy,pulse,label);
        return;
      }
    } catch {}
    Session.DockAiCursor(c.CursorId,c.Style,c.OwnerTag,String.IsNullOrEmpty(offscreenLabel) ? label : offscreenLabel,pulse);
  }
  static void RememberAiPoint(IntPtr h,int x,int y,Rect r,bool pulse,string label,AsterCursorInfo cursor) {
    AsterCursorInfo c=AsterCursorInfo.Normalize(cursor);
    lock(cursorTargetGate) {
      lastCursorTargets[c.CursorId]=new CursorTarget { Window=h,Point=new Point { X=x,Y=y } };
    }
    if(Session!=null) Session.ShowAiCursor(c.CursorId,c.Style,c.OwnerTag,r.Left+x,r.Top+y,pulse,label);
  }
  static void RestoreCursorIfUnmoved(Point saved,bool hasSaved,long startStamp) {
    if(!hasSaved) return;
    if(Session!=null && Session.LastPhysicalMouseStamp()!=startStamp) return;
    if(Session!=null) Session.SuppressCursorMoveTo(saved.X,saved.Y,80);
    SetCursorPos(saved.X,saved.Y);
  }
  public static void Move(IntPtr h,int x,int y) { Move(h,x,y,AsterCursorInfo.Default); }
  public static void Move(IntPtr h,int x,int y,AsterCursorInfo cursor) {
    lock(foregroundGate) {
      if(Session!=null && Session.HasVirtualDisplay) Session.WaitForUserMouseIdle(320,1500);
      Input move=At(h,x,y);
      RememberAiPoint(h,x,y,Bounds(h),false,"移动",cursor);
      Send(h,new Input[]{move});
      if(Session!=null && Session.ShowAiCursorEnabled) {
        Session.CheckActive();
        Thread.Sleep(45);
      }
    }
  }
  public static void Click(IntPtr h, int x, int y, string button,int count) { Click(h,x,y,button,count,AsterCursorInfo.Default); }
  public static void Click(IntPtr h, int x, int y, string button,int count,AsterCursorInfo cursor) {
    lock(foregroundGate) {
      CheckButtonAvailable(button);
      if(Session!=null) Session.WaitForUserMouseIdle(320,1500);
      Point savedCursor=new Point();
      bool hasSaved=GetCursorPos(out savedCursor);
      long startStamp=Session!=null ? Session.LastPhysicalMouseStamp() : 0;
      FocusLocked(h);
      Rect initialBounds=Bounds(h);
      AtBounds(h,initialBounds,x,y);
      string label=button=="right" ? "右键" : (count>=2 ? "双击" : "点击");
      RememberAiPoint(h,x,y,initialBounds,true,label,cursor);
      Input down=MouseEvent(ButtonDown(button)),up=MouseEvent(ButtonUp(button));
      if(Session!=null) {
        Session.CheckActive();
        Thread.Sleep(Session.ShowAiCursorEnabled ? 55 : 20);
      }
      try {
        for(int i=0;i<count;i++) {
          if(i>0) {
            if(Session!=null) Session.CheckActive();
            Thread.Sleep(35);
          }
          if(Session!=null && Session.LastPhysicalMouseStamp()!=startStamp) throw new Exception("USER_INPUT_ACTIVE");
          CheckButtonAvailable(button);
          Input move=AtBounds(h,Bounds(h),x,y);
          HoldAndSend(h,new Input[]{move,down,up},new Input[]{up},true);
        }
      } finally {ReleaseInputs();RestoreCursorIfUnmoved(savedCursor,hasSaved,startStamp);}
    }
  }
  public static void Drag(IntPtr h,Point[] path,string button,int durationMs) { Drag(h,path,button,durationMs,AsterCursorInfo.Default); }
  public static void Drag(IntPtr h,Point[] path,string button,int durationMs,AsterCursorInfo cursor) {
    if(path==null || path.Length<2) throw new Exception("POINT_OUTSIDE_WINDOW");
    lock(foregroundGate) {
      CheckButtonAvailable(button);
      if(Session!=null) Session.WaitForUserMouseIdle(320,1500);
      Point savedCursor=new Point();
      bool hasSaved=GetCursorPos(out savedCursor);
      long startStamp=Session!=null ? Session.LastPhysicalMouseStamp() : 0;
      FocusLocked(h);
      Rect initialBounds=Bounds(h);
      // path[0] must start inside the target window and unobstructed; subsequent waypoints are relative to initialBounds.
      AtBounds(h,initialBounds,path[0].X,path[0].Y);
      Point[] screenPts=new Point[path.Length];
      for(int k=0;k<path.Length;k++) {
        screenPts[k]=ClampToVirtualScreen(initialBounds.Left+path[k].X,initialBounds.Top+path[k].Y);
      }
      AsterCursorInfo normCursor=AsterCursorInfo.Normalize(cursor);
      if(Session!=null) Session.ShowAiCursor(normCursor.CursorId,normCursor.Style,normCursor.OwnerTag,screenPts[0].X,screenPts[0].Y,true,"拖拽");
      Input up=MouseEvent(ButtonUp(button));
      try {
        if(Session!=null && Session.ShowAiCursorEnabled) {
          Session.CheckActive();
          Thread.Sleep(45);
        } else {
          Thread.Sleep(16);
        }
        if(Session!=null && Session.LastPhysicalMouseStamp()!=startStamp) throw new Exception("USER_INPUT_ACTIVE");
        CheckButtonAvailable(button);
        Rect currentBounds=Bounds(h);
        if(!currentBounds.Equals(initialBounds)) throw new Exception("FOCUS_CHANGED");
        Input startMove=AtBounds(h,currentBounds,path[0].X,path[0].Y);
        Send(h,new Input[]{startMove});
        HoldAndSend(h,new Input[]{MouseEvent(ButtonDown(button))},new Input[]{up});
        Thread.Sleep(24);
        Stopwatch timer=Stopwatch.StartNew();
        int samples=Math.Max(path.Length-1,(durationMs+15)/16);
        for(int i=1;i<=samples;i++) {
          int due=(int)((long)durationMs*i/samples),remaining=due-(int)timer.ElapsedMilliseconds;
          if(remaining>0) Thread.Sleep(remaining);
          if(Session!=null) Session.CheckActive();
          if(GetForegroundWindow()!=h) throw new Exception("FOCUS_CHANGED");
          double sxD,syD;
          if(screenPts.Length==2) {
            double p=(double)i/samples;
            double eased=p*p*(3.0-2.0*p);
            sxD=screenPts[0].X+(screenPts[1].X-screenPts[0].X)*eased;
            syD=screenPts[0].Y+(screenPts[1].Y-screenPts[0].Y)*eased;
          } else {
            double position=(double)i*(screenPts.Length-1)/samples;
            int segment=Math.Min(screenPts.Length-2,(int)position);
            double fraction=position-segment;
            sxD=screenPts[segment].X+(screenPts[segment+1].X-screenPts[segment].X)*fraction;
            syD=screenPts[segment].Y+(screenPts[segment+1].Y-screenPts[segment].Y)*fraction;
          }
          int sx=(int)Math.Round(sxD),sy=(int)Math.Round(syD);
          Send(h,new Input[]{ScreenPointToMouseInput(sx,sy)});
          if(Session!=null) Session.TrackAiCursor(normCursor.CursorId,normCursor.Style,normCursor.OwnerTag,sx,sy,"拖拽");
        }
        if(Session!=null) Session.CheckActive();
        Thread.Sleep(24);
      } finally {
        ReleaseInputs();
        try {
          if(IsWindow(h)) {
            Rect afterDrag;
            if(GetWindowRect(h,out afterDrag) && afterDrag.Right>afterDrag.Left && afterDrag.Bottom>afterDrag.Top) {
              Point endScreen=screenPts[screenPts.Length-1];
              lock(cursorTargetGate) {
                lastCursorTargets[normCursor.CursorId]=new CursorTarget {
                  Window=h,
                  Point=new Point { X=endScreen.X-afterDrag.Left, Y=endScreen.Y-afterDrag.Top }
                };
              }
            }
          }
        } catch {}
        RestoreCursorIfUnmoved(savedCursor,hasSaved,startStamp);
      }
    }
  }
  public static void Type(IntPtr h,string text) { Type(h,text,AsterCursorInfo.Default); }
  public static void Type(IntPtr h,string text,AsterCursorInfo cursor) {
    lock(foregroundGate) {
      FocusLocked(h);
      ShowCursorForWindow(h,cursor,true,"输入文本","输入文本");
      try {foreach(char c in text) HoldAndSend(h,new Input[]{Key(c,false,true),Key(c,true,true)},new Input[]{Key(c,true,true)},true);}
      finally {ReleaseInputs();}
    }
  }
  static bool ExtendedKey(ushort key) {return (key>=0x21 && key<=0x2e)||key==0x5b||key==0x5c||key==0x6f||key==0x90;}
  static Input VirtualKey(ushort key,bool up) {Input value=Key(key,up,false);if(ExtendedKey(key)) value.Data.Key.Flags|=1;return value;}
  public static void Press(IntPtr h,ushort key,ushort[] modifiers) { Press(h,key,modifiers,AsterCursorInfo.Default,null); }
  public static void Press(IntPtr h,ushort key,ushort[] modifiers,AsterCursorInfo cursor,string keyLabel) {
    lock(foregroundGate) {
      FocusLocked(h);
      if(!String.IsNullOrEmpty(keyLabel)) {
        ShowCursorForWindow(h,cursor,true,keyLabel,keyLabel);
      }
      List<Input> keys=new List<Input>(),releases=new List<Input>();
      foreach(ushort modifier in modifiers) {keys.Add(VirtualKey(modifier,false));releases.Insert(0,VirtualKey(modifier,true));}
      keys.Add(VirtualKey(key,false));
      releases.Insert(0,VirtualKey(key,true));
      foreach(Input release in releases) keys.Add(release);
      try {HoldAndSend(h,keys.ToArray(),releases.ToArray(),true);} finally {ReleaseInputs();}
    }
  }
  public static void Paste(IntPtr h,string text) { Paste(h,text,AsterCursorInfo.Default); }
  public static void Paste(IntPtr h,string text,AsterCursorInfo cursor) {
    lock(foregroundGate) {
      FocusLocked(h);
      ShowCursorForWindow(h,cursor,true,"粘贴文本","粘贴文本");
      uint version;
      try {version=Session.SetClipboardText(text);} catch(Exception error) {throw new Exception("CLIPBOARD_UNAVAILABLE",error);}
      Session.CheckActive();
      if(ClipboardVersion()!=version) throw new Exception("CLIPBOARD_CHANGED");
      Press(h,0x56,new ushort[]{0x11},cursor,null);
    }
  }
  public static void Scroll(IntPtr h,int delta,bool horizontal,int? x,int? y) { Scroll(h,delta,horizontal,x,y,AsterCursorInfo.Default); }
  public static void Scroll(IntPtr h,int delta,bool horizontal,int? x,int? y,AsterCursorInfo cursor) {
    AsterCursorInfo c=AsterCursorInfo.Normalize(cursor);
    lock(foregroundGate) {
      Point savedCursor=new Point();
      bool hasSaved=x.HasValue && y.HasValue && GetCursorPos(out savedCursor);
      long startStamp=hasSaved && Session!=null ? Session.LastPhysicalMouseStamp() : 0;
      try {
        FocusLocked(h);Rect r=Bounds(h);Point targetPt;
        CursorTarget prev;
        bool hasPrev=false;
        lock(cursorTargetGate) { hasPrev=lastCursorTargets.TryGetValue(c.CursorId,out prev); }
        if(x.HasValue && y.HasValue) {
          targetPt=new Point {X=x.Value,Y=y.Value};
          RememberAiPoint(h,targetPt.X,targetPt.Y,r,false,"滚动",c);
        } else if(hasPrev && prev.Window==h && prev.Point.X>=0 && prev.Point.Y>=0 && prev.Point.X<r.Right-r.Left && prev.Point.Y<r.Bottom-r.Top) {
          targetPt=prev.Point;
          if(Session!=null) Session.ShowAiCursor(c.CursorId,c.Style,c.OwnerTag,r.Left+targetPt.X,r.Top+targetPt.Y,false,"滚动");
        } else {
          if(!GetCursorPos(out targetPt)) throw new Exception("POINT_OUTSIDE_WINDOW");
          targetPt.X-=r.Left;targetPt.Y-=r.Top;
        }
        Input move=At(h,targetPt.X,targetPt.Y);
        Send(h,new Input[]{move});
        // Hardware wheel routing can retain a different child focus (especially horizontal scrolling).
        // Route the standard wheel message to the hovered child, without an accidental content click.
        Point screen=new Point {X=r.Left+targetPt.X,Y=r.Top+targetPt.Y};
        lock(inputGate) {
          Session.CheckActive();if(GetForegroundWindow()!=h) throw new Exception("FOCUS_CHANGED");
          IntPtr target=WindowFromPoint(screen);if(GetAncestor(target,2)!=h) throw new Exception("WINDOW_OCCLUDED");
          uint location=(uint)(ushort)screen.X|((uint)(ushort)screen.Y<<16);
          if(!PostMessage(target,horizontal?0x20eu:0x20au,new UIntPtr(unchecked((uint)(delta*120)<<16)),new IntPtr(unchecked((int)location)))) throw new Exception("INPUT_BLOCKED");
        }
      } finally {
        RestoreCursorIfUnmoved(savedCursor,hasSaved,startStamp);
      }
    }
  }
  static bool IsContainerShell(ControlType controlType) {
    return controlType==ControlType.Pane
      || controlType==ControlType.Group
      || controlType==ControlType.Custom
      || controlType==ControlType.Window
      || controlType==ControlType.ToolBar
      || controlType==ControlType.TitleBar
      || controlType==ControlType.MenuBar;
  }
  static bool IsInteractiveType(ControlType controlType) {
    return controlType==ControlType.Button
      || controlType==ControlType.Edit
      || controlType==ControlType.CheckBox
      || controlType==ControlType.RadioButton
      || controlType==ControlType.ComboBox
      || controlType==ControlType.ListItem
      || controlType==ControlType.MenuItem
      || controlType==ControlType.TabItem
      || controlType==ControlType.Hyperlink
      || controlType==ControlType.Slider
      || controlType==ControlType.Spinner
      || controlType==ControlType.TreeItem
      || controlType==ControlType.Document
      || controlType==ControlType.ScrollBar;
  }
  static string[] SupportedPatterns(AutomationElement element,out string textValue,out bool isReadOnly) {
    List<string> patterns=new List<string>();
    textValue="";
    isReadOnly=true;
    object patternObj;
    if(element.TryGetCurrentPattern(InvokePattern.Pattern,out patternObj)) patterns.Add("invoke");
    if(element.TryGetCurrentPattern(ValuePattern.Pattern,out patternObj)) {
      patterns.Add("value");
      ValuePattern vp=(ValuePattern)patternObj;
      try {
        isReadOnly=vp.Current.IsReadOnly;
        textValue=vp.Current.Value ?? "";
      } catch {}
    }
    if(element.TryGetCurrentPattern(TogglePattern.Pattern,out patternObj)) patterns.Add("toggle");
    if(element.TryGetCurrentPattern(SelectionItemPattern.Pattern,out patternObj)) patterns.Add("select");
    if(element.TryGetCurrentPattern(ExpandCollapsePattern.Pattern,out patternObj)) patterns.Add("expand_collapse");
    if(element.TryGetCurrentPattern(ScrollPattern.Pattern,out patternObj)) patterns.Add("scroll");
    return patterns.ToArray();
  }
  public static object ElementBounds(Rect window,System.Windows.Rect element) {
    if(element.IsEmpty || element.Width<=0 || element.Height<=0) return null;
    double winW=window.Right-window.Left, winH=window.Bottom-window.Top;
    if(winW<=0 || winH<=0) return null;
    double rawLeft=element.Left-window.Left, rawTop=element.Top-window.Top, rawRight=element.Right-window.Left, rawBottom=element.Bottom-window.Top;
    if(rawLeft<-12 || rawTop<-12 || rawRight>winW+12 || rawBottom>winH+12) return null;
    double left=Math.Max(0.0,rawLeft), top=Math.Max(0.0,rawTop), right=Math.Min(winW,rawRight), bottom=Math.Min(winH,rawBottom);
    if(right<=left || bottom<=top) return null;
    int x=(int)Math.Floor(left),y=(int)Math.Floor(top);
    int w=Math.Max(1,(int)Math.Ceiling(right)-x),h=Math.Max(1,(int)Math.Ceiling(bottom)-y);
    return new { x=x,y=y,width=Math.Min(w,(int)winW-x),height=Math.Min(h,(int)winH-y) };
  }
  public static object Observe(IntPtr h) {
    return Observe(h,false,null,180,AsterCursorInfo.Default);
  }
  public static object Observe(IntPtr h,bool interactiveOnly,string query,int maxElements) {
    return Observe(h,interactiveOnly,query,maxElements,AsterCursorInfo.Default);
  }
  public static object Observe(IntPtr h,bool interactiveOnly,string query,int maxElements,AsterCursorInfo cursor) {
    AsterCursorInfo c=AsterCursorInfo.Normalize(cursor);
    ShowCursorForWindow(h,c,false,"读取界面","后台读取");
    Rect r=Bounds(h);
    int limit=Math.Min(Math.Max(maxElements,1),300);
    int maxScan=1500;
    string filter=String.IsNullOrEmpty(query) ? "" : query.Trim();
    List<object> elements=new List<object>();
    Dictionary<string,AutomationElement> nextCache=new Dictionary<string,AutomationElement>();
    AutomationElement root=AutomationElement.FromHandle(h);
    Queue<AutomationElement> pending=new Queue<AutomationElement>();pending.Enqueue(root);
    TreeWalker walker=TreeWalker.ControlViewWalker;
    int chars=0,scanned=0;
    while(pending.Count>0 && elements.Count<limit && scanned<maxScan && chars<28000) {
      AutomationElement current=pending.Dequeue();
      scanned++;
      try {
        if(current.Current.IsPassword) continue;
        ControlType controlType=current.Current.ControlType;
        string name=current.Current.Name ?? ""; if(name.Length>300) name=name.Substring(0,300);
        string automationId=current.Current.AutomationId ?? ""; if(automationId.Length>120) automationId=automationId.Substring(0,120);
        string progName=controlType!=null ? controlType.ProgrammaticName : "";
        bool enabled=current.Current.IsEnabled;
        bool focusable=current.Current.IsKeyboardFocusable;
        bool offscreen=current.Current.IsOffscreen;
        System.Windows.Rect rawBounds=offscreen ? System.Windows.Rect.Empty : current.Current.BoundingRectangle;
        string val;
        bool readOnly;
        string[] patterns=SupportedPatterns(current,out val,out readOnly);
        if(val.Length>240) val=val.Substring(0,240);

        bool shell=current!=root && IsContainerShell(controlType) && name.Length==0 && automationId.Length==0 && patterns.Length==0 && val.Length==0;
        bool isStaticVisual=controlType==ControlType.Text || controlType==ControlType.Image || controlType==ControlType.Separator;
        bool isPassiveShell=IsContainerShell(controlType) && patterns.Length==0;
        bool interactive=patterns.Length>0 || (!isStaticVisual && !isPassiveShell && (focusable || IsInteractiveType(controlType)));
        bool matchesFilter=filter.Length==0
          || name.IndexOf(filter,StringComparison.OrdinalIgnoreCase)>=0
          || automationId.IndexOf(filter,StringComparison.OrdinalIgnoreCase)>=0
          || progName.IndexOf(filter,StringComparison.OrdinalIgnoreCase)>=0
          || val.IndexOf(filter,StringComparison.OrdinalIgnoreCase)>=0;

        if(!shell && (!interactiveOnly || interactive) && matchesFilter) {
          string elementId="e"+(elements.Count+1).ToString();
          chars+=name.Length+automationId.Length+val.Length;
          nextCache[elementId]=current;
          elements.Add(new {
            elementId=elementId,
            name=name,
            type=progName,
            enabled=enabled,
            automationId=automationId,
            patterns=patterns,
            value=val.Length>0 ? val : null,
            bounds=offscreen ? null : ElementBounds(r,rawBounds)
          });
        }
        AutomationElement child=walker.GetFirstChild(current);
        while(child!=null && (scanned+pending.Count)<maxScan) { pending.Enqueue(child); child=walker.GetNextSibling(child); }
      } catch(ElementNotAvailableException) {
        continue;
      } catch(InvalidOperationException) {
        continue;
      }
    }
    string cacheKey=c.OwnerId+":"+h.ToInt64().ToString();
    lock(elementCacheGate) {
      elementCaches[cacheKey]=nextCache;
      elementCacheOrder.Remove(cacheKey);
      elementCacheOrder.AddLast(cacheKey);
      while(elementCacheOrder.Count>MaxElementCacheEntries) {
        string oldest=elementCacheOrder.First.Value;
        elementCacheOrder.RemoveFirst();
        elementCaches.Remove(oldest);
      }
    }
    return new { windowId=h.ToInt64().ToString(),x=r.Left,y=r.Top,width=r.Right-r.Left,height=r.Bottom-r.Top,state=WindowStateOf(h),elements=elements,truncated=(pending.Count>0 || (scanned>=maxScan && elements.Count<limit)),scannedCount=scanned,coordinateSpace="window_physical_pixels" };
  }
  static ScrollAmount ScrollStepAmount(int delta,bool negative) {
    int mag=Math.Abs(delta);
    if(negative) return mag>=3 ? ScrollAmount.LargeDecrement : ScrollAmount.SmallDecrement;
    return mag>=3 ? ScrollAmount.LargeIncrement : ScrollAmount.SmallIncrement;
  }
  static bool TryPostWin32ButtonClick(AutomationElement element,bool readToggleState,out string toggleState) {
    toggleState=null;
    int nativeHwnd=0;
    ControlType controlType=null;
    try {
      nativeHwnd=element.Current.NativeWindowHandle;
      controlType=element.Current.ControlType;
    } catch(ElementNotAvailableException) {
      throw new Exception("ELEMENT_STALE");
    } catch(InvalidOperationException) {
      return false;
    } catch(System.ComponentModel.Win32Exception) {
      return false;
    } catch(COMException) {
      return false;
    }
    if(nativeHwnd==0) return false;
    if(controlType!=ControlType.Button && controlType!=ControlType.CheckBox && controlType!=ControlType.RadioButton) return false;
    string beforeState=null;
    object toggleObj=null;
    bool trackToggle=readToggleState || controlType==ControlType.CheckBox;
    if(trackToggle && element.TryGetCurrentPattern(TogglePattern.Pattern,out toggleObj)) {
      try { beforeState=((TogglePattern)toggleObj).Current.ToggleState.ToString(); } catch {}
    }
    if(!PostMessage(new IntPtr(nativeHwnd),0x00F5u,UIntPtr.Zero,IntPtr.Zero)) return false;
    if(trackToggle && toggleObj!=null) {
      TogglePattern tp=(TogglePattern)toggleObj;
      for(int i=0;i<10;i++) {
        Thread.Sleep(20);
        try {
          string nextState=tp.Current.ToggleState.ToString();
          toggleState=nextState;
          if(beforeState==null || nextState!=beforeState) break;
        } catch {
          break;
        }
      }
    }
    return true;
  }
  static bool IsElementProcessAllowedForWindow(IntPtr h,int elemPid) {
    if(elemPid<=0) return true;
    uint winPid;
    GetWindowThreadProcessId(h,out winPid);
    if(winPid!=0 && elemPid==(int)winPid) return true;
    string owner=OwnerPathOf(h);
    if(!IsFrameHost(owner)) return false;
    string expectedApp=ApplicationPathOf(h,owner);
    if(String.IsNullOrEmpty(expectedApp)) return false;
    bool matched=false;
    EnumChildWindows(h,delegate(IntPtr child,IntPtr _) {
      uint childPid;
      GetWindowThreadProcessId(child,out childPid);
      if(childPid==(uint)elemPid && String.Equals(OwnerPathOf(child),expectedApp,StringComparison.OrdinalIgnoreCase)) {
        matched=true;
        return false;
      }
      return true;
    },IntPtr.Zero);
    return matched;
  }
  public static object ActElement(IntPtr h,string elementId,string operation,string value,bool horizontal,int? delta,bool fallbackToClick) {
    return ActElement(h,elementId,operation,value,horizontal,delta,fallbackToClick,AsterCursorInfo.Default);
  }
  public static object ActElement(IntPtr h,string elementId,string operation,string value,bool horizontal,int? delta,bool fallbackToClick,AsterCursorInfo cursor) {
    if(Session!=null) Session.CheckActive();
    AsterCursorInfo c=AsterCursorInfo.Normalize(cursor);
    AutomationElement element=null;
    string ownerKey=c.OwnerId+":"+h.ToInt64().ToString();
    string fallbackKey="default:"+h.ToInt64().ToString();
    lock(elementCacheGate) {
      Dictionary<string,AutomationElement> bucket;
      if((elementCaches.TryGetValue(ownerKey,out bucket) && bucket.TryGetValue(elementId,out element) && element!=null)
          || (elementCaches.TryGetValue(fallbackKey,out bucket) && bucket.TryGetValue(elementId,out element) && element!=null)) {
      } else {
        throw new Exception("ELEMENT_NOT_FOUND");
      }
    }
    string op=String.IsNullOrEmpty(operation) ? "invoke" : operation;
    int elemPid;
    string elemName="";
    System.Windows.Rect rawBounds;
    bool offscreen;
    try {
      elemPid=element.Current.ProcessId;
      elemName=element.Current.Name ?? "";
      offscreen=element.Current.IsOffscreen;
      rawBounds=offscreen ? System.Windows.Rect.Empty : element.Current.BoundingRectangle;
    } catch(ElementNotAvailableException) {
      throw new Exception("ELEMENT_STALE");
    } catch(InvalidOperationException) {
      throw new Exception("ELEMENT_STALE");
    }
    if(!IsElementProcessAllowedForWindow(h,elemPid)) throw new Exception("WINDOW_CHANGED");
    string verb=op=="set_value" ? "输入" : op=="toggle" ? "切换" : op=="select" ? "选择" : op=="focus" ? "聚焦" : op=="scroll" ? "滚动" : "点击";
    string cleanName=elemName.Replace("\r"," ").Replace("\n"," ").Trim();
    string label=cleanName.Length>0 ? verb+" \""+(cleanName.Length>10 ? cleanName.Substring(0,10)+"..." : cleanName)+"\"" : verb;
    if(!rawBounds.IsEmpty && rawBounds.Width>0 && rawBounds.Height>0 && rawBounds.Left>-10000) {
      int cx=(int)Math.Round(rawBounds.Left+rawBounds.Width*0.5);
      int cy=(int)Math.Round(rawBounds.Top+rawBounds.Height*0.5);
      Rect r;
      if(GetWindowRect(h,out r) && r.Right>r.Left && r.Bottom>r.Top) {
        lock(cursorTargetGate) {
          lastCursorTargets[c.CursorId]=new CursorTarget { Window=h,Point=new Point { X=cx-r.Left,Y=cy-r.Top } };
        }
      }
      if(Session!=null) Session.ShowAiCursor(c.CursorId,c.Style,c.OwnerTag,cx,cy,true,label);
    } else if(Session!=null) {
      Session.DockAiCursor(c.CursorId,c.Style,c.OwnerTag,"后台"+label,true);
    }

    object patternObj;
    try {
      if(op=="invoke") {
        if(element.TryGetCurrentPattern(InvokePattern.Pattern,out patternObj)) {
          ((InvokePattern)patternObj).Invoke();
          return new { performed=true,elementId=elementId,method="uia_invoke",mouseMoved=false };
        }
        if(element.TryGetCurrentPattern(ExpandCollapsePattern.Pattern,out patternObj)) {
          ExpandCollapsePattern ecp=(ExpandCollapsePattern)patternObj;
          if(ecp.Current.ExpandCollapseState==ExpandCollapseState.Expanded) ecp.Collapse(); else ecp.Expand();
          return new { performed=true,elementId=elementId,method="uia_expand_collapse",mouseMoved=false };
        }
        if(element.TryGetCurrentPattern(SelectionItemPattern.Pattern,out patternObj)) {
          ((SelectionItemPattern)patternObj).Select();
          return new { performed=true,elementId=elementId,method="uia_select",mouseMoved=false };
        }
        if(element.TryGetCurrentPattern(TogglePattern.Pattern,out patternObj)) {
          TogglePattern tp=(TogglePattern)patternObj;
          tp.Toggle();
          return new { performed=true,elementId=elementId,method="uia_toggle",toggleState=tp.Current.ToggleState.ToString(),mouseMoved=false };
        }
      } else if(op=="set_value") {
        if(element.TryGetCurrentPattern(ValuePattern.Pattern,out patternObj)) {
          ValuePattern vp=(ValuePattern)patternObj;
          if(!vp.Current.IsReadOnly) {
            vp.SetValue(value ?? "");
            return new { performed=true,elementId=elementId,method="uia_value",mouseMoved=false };
          }
        }
      } else if(op=="toggle") {
        if(element.TryGetCurrentPattern(TogglePattern.Pattern,out patternObj)) {
          TogglePattern tp=(TogglePattern)patternObj;
          tp.Toggle();
          return new { performed=true,elementId=elementId,method="uia_toggle",toggleState=tp.Current.ToggleState.ToString(),mouseMoved=false };
        }
        if(element.TryGetCurrentPattern(InvokePattern.Pattern,out patternObj)) {
          ((InvokePattern)patternObj).Invoke();
          return new { performed=true,elementId=elementId,method="uia_invoke",mouseMoved=false };
        }
      } else if(op=="select") {
        if(element.TryGetCurrentPattern(SelectionItemPattern.Pattern,out patternObj)) {
          ((SelectionItemPattern)patternObj).Select();
          return new { performed=true,elementId=elementId,method="uia_select",mouseMoved=false };
        }
      } else if(op=="focus") {
        element.SetFocus();
        return new { performed=true,elementId=elementId,method="uia_focus",mouseMoved=false };
      } else if(op=="scroll") {
        if(element.TryGetCurrentPattern(ScrollPattern.Pattern,out patternObj)) {
          ScrollPattern sp=(ScrollPattern)patternObj;
          int d=delta ?? -1;
          int steps=Math.Abs(d)>=3 ? 1 : Math.Abs(d);
          ScrollAmount hAmount=horizontal ? ScrollStepAmount(d,d<0) : ScrollAmount.NoAmount;
          ScrollAmount vAmount=horizontal ? ScrollAmount.NoAmount : ScrollStepAmount(d,d>0);
          for(int i=0;i<steps;i++) sp.Scroll(hAmount,vAmount);
          return new { performed=true,elementId=elementId,method="uia_scroll",mouseMoved=false };
        }
      }
    } catch(ElementNotAvailableException) {
      throw new Exception("ELEMENT_STALE");
    } catch(InvalidOperationException) {
    } catch(System.ComponentModel.Win32Exception) {
    } catch(COMException) {
    } catch(NotSupportedException) {
    }

    if(op=="invoke" || op=="toggle" || op=="select") {
      string bmToggleState;
      if(TryPostWin32ButtonClick(element,op=="toggle",out bmToggleState)) {
        if(bmToggleState!=null) {
          return new { performed=true,elementId=elementId,method="win32_bm_click",toggleState=bmToggleState,mouseMoved=false };
        }
        return new { performed=true,elementId=elementId,method="win32_bm_click",mouseMoved=false };
      }
    }

    if(!fallbackToClick) throw new Exception("ELEMENT_PATTERN_UNSUPPORTED");
    lock(foregroundGate) {
      Rect winRect=Bounds(h);
      if(offscreen || ElementBounds(winRect,rawBounds)==null) throw new Exception("ELEMENT_PATTERN_UNSUPPORTED");
      int rx=(int)Math.Round(rawBounds.Left+rawBounds.Width*0.5-winRect.Left);
      int ry=(int)Math.Round(rawBounds.Top+rawBounds.Height*0.5-winRect.Top);
      if(rx<0 || ry<0 || rx>=winRect.Right-winRect.Left || ry>=winRect.Bottom-winRect.Top) throw new Exception("POINT_OUTSIDE_WINDOW");

      if(op=="set_value") {
        Click(h,rx,ry,"left",1,c);
        Press(h,0x41,new ushort[]{0x11},c,null);
        string nextText=value ?? "";
        if(nextText.Length>0) Type(h,nextText,c); else Press(h,8,new ushort[0],c,null);
        return new { performed=true,elementId=elementId,method="type_fallback",mouseMoved=true };
      }
      if(op=="scroll") {
        Scroll(h,delta ?? -1,horizontal,rx,ry,c);
        return new { performed=true,elementId=elementId,method="scroll_fallback",mouseMoved=true };
      }
      Click(h,rx,ry,"left",1,c);
      return new { performed=true,elementId=elementId,method="click_fallback",mouseMoved=true };
    }
  }
  public static object Capture(IntPtr h) {
    return Capture(h,AsterCursorInfo.Default);
  }
  public static object Capture(IntPtr h,AsterCursorInfo cursor) {
    ShowCursorForWindow(h,cursor,false,"截图中","后台截图");
    return CapturePixels(h);
  }
  static object CapturePixels(IntPtr h,string previousFrame=null) {
    if(!IsWindowVisible(h) || IsIconic(h) || IsHungAppWindow(h)) throw new Exception("WINDOW_UNAVAILABLE");
    Rect r=Bounds(h); int w=r.Right-r.Left, height=r.Bottom-r.Top;
    if(w>4096||height>4096) throw new Exception("WINDOW_TOO_LARGE");
    using(Bitmap image=new Bitmap(w,height)) using(Graphics graphics=Graphics.FromImage(image)) {
      IntPtr dc=graphics.GetHdc(); bool captured; try { captured=PrintWindow(h,dc,2); } finally { graphics.ReleaseHdc(dc); }
      if(!captured || IsIconic(h) || !IsWindowVisible(h)) throw new Exception("CAPTURE_UNAVAILABLE");
      // A renderer can acknowledge PrintWindow while leaving a completely black bitmap.
      bool hasPixels=false;
      for(int row=0;row<16 && !hasPixels;row++) for(int col=0;col<16;col++) {
        if((image.GetPixel((w-1)*col/15,(height-1)*row/15).ToArgb() & 0x00ffffff)!=0) { hasPixels=true; break; }
      }
      if(!hasPixels) throw new Exception("CAPTURE_UNAVAILABLE");
      using(MemoryStream stream=new MemoryStream()) {
        image.Save(stream,ImageFormat.Png);
        byte[] bytes=stream.GetBuffer();
        int size=(int)stream.Length;
        string state=WindowStateOf(h);
        if(previousFrame!=null) {
          // Skip base64, pipe transfer and JSON parsing for identical passive frames.
          string frameId;
          using(var hash=System.Security.Cryptography.SHA256.Create()) {
            frameId=r.Left+","+r.Top+","+state+","+Convert.ToBase64String(hash.ComputeHash(bytes,0,size));
          }
          if(frameId==previousFrame) return new { unchanged=true };
          return new { x=r.Left,y=r.Top,width=w,height=height,state,frameId,data=Convert.ToBase64String(bytes,0,size) };
        }
        return new { x=r.Left,y=r.Top,width=w,height=height,state,data=Convert.ToBase64String(bytes,0,size) };
      }
    }
  }
  static ushort ResolveKeyCode(string key) {
    if(String.IsNullOrEmpty(key)) throw new Exception("INVALID_KEY");
    switch(key) {
      case "Enter": return 13; case "Tab": return 9; case "Escape": return 27; case "Backspace": return 8;
      case "Delete": return 46; case "Insert": return 45; case "Home": return 36; case "End": return 35;
      case "PageUp": return 33; case "PageDown": return 34; case "Left": return 37; case "Right": return 39;
      case "Up": return 38; case "Down": return 40; case "Space": return 32; case "CapsLock": return 20;
      case "NumLock": return 144; case "ScrollLock": return 145; case "PrintScreen": return 44; case "Pause": return 19;
      case "Semicolon": return 186; case "Equal": return 187; case "Comma": return 188; case "Minus": return 189;
      case "Period": return 190; case "Slash": return 191; case "Backquote": return 192; case "BracketLeft": return 219;
      case "Backslash": return 220; case "BracketRight": return 221; case "Quote": return 222;
    }
    if(key.Length==1 && ((key[0]>='A' && key[0]<='Z') || (key[0]>='0' && key[0]<='9'))) return (ushort)key[0];
    if(key.StartsWith("F",StringComparison.Ordinal)) {
      int fn;
      if(int.TryParse(key.Substring(1),out fn) && fn>=1 && fn<=24) return (ushort)(111+fn);
    }
    throw new Exception("INVALID_KEY");
  }
  static string FormatKeyLabel(string key,string[] modifiers) {
    List<string> parts=new List<string>();
    if(modifiers!=null) {
      foreach(string m in modifiers) {
        if(m=="control") parts.Add("Ctrl");
        else if(m=="shift") parts.Add("Shift");
        else if(m=="alt") parts.Add("Alt");
        else if(m=="win") parts.Add("Win");
      }
    }
    parts.Add(String.IsNullOrEmpty(key) ? "" : key);
    return "按键 "+String.Join("+",parts.ToArray());
  }
  static ushort[] ResolveModifiers(string[] modifiers) {
    if(modifiers==null || modifiers.Length==0) return new ushort[0];
    ushort[] codes=new ushort[modifiers.Length];
    for(int i=0;i<modifiers.Length;i++) {
      string m=modifiers[i];
      if(m=="control") codes[i]=17;
      else if(m=="shift") codes[i]=16;
      else if(m=="alt") codes[i]=18;
      else if(m=="win") codes[i]=91;
      else throw new Exception("INVALID_KEY");
    }
    return codes;
  }
  static object ExecuteInputStep(IntPtr window,AsterInputStep step,AsterCursorInfo cursor) {
    if(step==null || String.IsNullOrEmpty(step.Action)) throw new Exception("INVALID_ACTION");
    switch(step.Action) {
      case "focus": Focus(window,cursor); return null;
      case "move": Move(window,step.X,step.Y,cursor); return null;
      case "click": Click(window,step.X,step.Y,String.IsNullOrEmpty(step.Button) ? "left" : step.Button,step.Count<=0 ? 1 : step.Count,cursor); return null;
      case "drag": Drag(window,step.Path,String.IsNullOrEmpty(step.Button) ? "left" : step.Button,step.DurationMs<=0 ? 500 : step.DurationMs,cursor); return null;
      case "type": Type(window,step.Text ?? "",cursor); return null;
      case "paste": Paste(window,step.Text ?? "",cursor); return null;
      case "key": {
        ushort vk=ResolveKeyCode(step.Key);
        ushort[] mods=ResolveModifiers(step.Modifiers);
        Press(window,vk,mods,cursor,FormatKeyLabel(step.Key,step.Modifiers));
        return null;
      }
      case "scroll": {
        int? sx=step.HasXY ? (int?)step.X : null;
        int? sy=step.HasXY ? (int?)step.Y : null;
        Scroll(window,step.Delta,step.Horizontal,sx,sy,cursor);
        return null;
      }
      case "wait": {
        int waitMs=Math.Max(50,Math.Min(5000,step.DurationMs));
        ShowCursorForWindow(window,cursor,false,"等待","等待");
        Stopwatch waitTimer=Stopwatch.StartNew();
        while(true) {
          if(Session!=null) Session.CheckActive();
          int rem=waitMs-(int)waitTimer.ElapsedMilliseconds;
          if(rem<=0) break;
          Thread.Sleep(Math.Min(50,rem));
        }
        return null;
      }
      case "act_element":
        return ActElement(window,step.ElementId,step.Operation,step.Value,step.Horizontal,step.Delta!=0 ? (int?)step.Delta : null,step.FallbackToClick,cursor);
      default:
        throw new Exception("INVALID_ACTION");
    }
  }
  static Dictionary<string,object> ToDictionary(object value,int relocatedWindowCount) {
    Dictionary<string,object> dict=new Dictionary<string,object>(StringComparer.Ordinal);
    if(value!=null) {
      IDictionary<string,object> existing=value as IDictionary<string,object>;
      if(existing!=null) {
        foreach(KeyValuePair<string,object> kv in existing) dict[kv.Key]=kv.Value;
      } else {
        foreach(System.Reflection.PropertyInfo prop in value.GetType().GetProperties()) {
          dict[prop.Name]=prop.GetValue(value,null);
        }
      }
    }
    if(relocatedWindowCount>=0) dict["relocatedWindowCount"]=relocatedWindowCount;
    return dict;
  }
  static string MapErrorCode(Exception ex) {
    string text=ex==null ? "" : ex.ToString();
    string[] codes=new string[] {
      "APPLICATION_BLOCKED","APPLICATION_NOT_ALLOWED","WINDOW_CHANGED","WINDOW_UNAVAILABLE",
      "FOCUS_REQUIRED","USER_INPUT_ACTIVE","FOCUS_CHANGED","INPUT_BLOCKED",
      "POINT_OUTSIDE_WINDOW","WINDOW_OCCLUDED","WINDOW_TOO_LARGE","CAPTURE_UNAVAILABLE",
      "INVALID_KEY","INVALID_ACTION","CLIPBOARD_UNAVAILABLE","CLIPBOARD_CHANGED",
      "INPUT_SEQUENCE_LIMIT","ELEMENT_NOT_FOUND","ELEMENT_STALE","ELEMENT_PATTERN_UNSUPPORTED",
      "VIRTUAL_DISPLAY_DRIVER_MISSING","VIRTUAL_DISPLAY_SETUP_FAILED"
    };
    foreach(string candidate in codes) {
      if(text.Contains(candidate)) return candidate;
    }
    return "COMPUTER_OPERATION_FAILED";
  }
  public static void DispatchWindowWork(
    StreamWriter writer,
    string requestId,
    string action,
    IntPtr window,
    string expectedExecutablePath,
    AsterCursorInfo cursor,
    bool interactiveOnly,
    string query,
    int maxElements,
    AsterInputStep singleStep,
    AsterInputStep[] sequenceSteps,
    int relocatedWindowCount,
    string previousFrame,
    bool screenshotAfter
  ) {
    ThreadPool.QueueUserWorkItem(delegate(object _) {
      IntPtr previousDpi=EnterPhysicalPixels();
      IDisposable workTimer=null;
      int completedSteps=0;
      Dictionary<string,object> payload=new Dictionary<string,object>(StringComparer.Ordinal);
      payload["id"]=requestId;
      try {
        workTimer=Deadline();
        lock(GetWindowGate(window)) {
          if(Session!=null) Session.CheckActive();
          if(!String.Equals(PathOf(window),expectedExecutablePath,StringComparison.OrdinalIgnoreCase)) {
            throw new Exception("WINDOW_CHANGED");
          }
          object value;
          if(action=="observe") {
            value=Observe(window,interactiveOnly,query,maxElements,cursor);
          } else if(action=="sample_window") {
            value=CapturePixels(window,previousFrame ?? "");
          } else if(action=="screenshot") {
            value=Capture(window,cursor);
          } else if(action=="act_element") {
            value=ExecuteInputStep(window,singleStep,cursor);
          } else if(action=="sequence") {
            Stopwatch seqTimer=Stopwatch.StartNew();
            List<Dictionary<string,object>> stepResults=new List<Dictionary<string,object>>();
            int totalSteps=sequenceSteps==null ? 0 : sequenceSteps.Length;
            for(int i=0;i<totalSteps;i++) {
              AsterInputStep step=sequenceSteps[i];
              if(Session!=null) Session.CheckActive();
              if(seqTimer.ElapsedMilliseconds>17000) throw new Exception("INPUT_SEQUENCE_LIMIT");
              if(!String.Equals(PathOf(window),expectedExecutablePath,StringComparison.OrdinalIgnoreCase)) {
                throw new Exception("WINDOW_CHANGED");
              }
              object stepRes=ExecuteInputStep(window,step,cursor);
              completedSteps++;
              if(stepRes!=null) {
                Dictionary<string,object> entry=ToDictionary(stepRes,-1);
                entry.Remove("performed");
                entry["step"]=completedSteps;
                stepResults.Add(entry);
              }
              if(Session!=null && Session.ShowAiCursorEnabled && completedSteps<totalSteps && (step.Action=="act_element" || step.Action=="click")) {
                Thread.Sleep(90);
              }
            }
            Dictionary<string,object> seqVal=new Dictionary<string,object>(StringComparer.Ordinal);
            seqVal["performed"]=true;
            seqVal["completedSteps"]=completedSteps;
            if(stepResults.Count>0) seqVal["stepResults"]=stepResults.ToArray();
            value=seqVal;
          } else {
            ExecuteInputStep(window,singleStep,cursor);
            Dictionary<string,object> okVal=new Dictionary<string,object>(StringComparer.Ordinal);
            okVal["performed"]=true;
            value=okVal;
          }
          Dictionary<string,object> outVal=ToDictionary(value,relocatedWindowCount);
          if(action!="observe" && action!="screenshot" && action!="sample_window") {
            object wb=BoundsDict(window);
            if(wb!=null) outVal["windowBounds"]=wb;
            if(IsWindow(window)) outVal["windowState"]=WindowStateOf(window);
            if(screenshotAfter) {
              if(Session!=null) Session.CheckActive();
              Thread.Sleep(80);
              if(Session!=null) Session.CheckActive();
              try {
                outVal["screenshot"]=Capture(window,cursor);
              } catch(Exception capEx) {
                outVal["screenshotError"]=MapErrorCode(capEx);
              }
            }
          }
          payload["ok"]=true;
          payload["value"]=outVal;
        }
      } catch(Exception ex) {
        payload["ok"]=false;
        payload["code"]=MapErrorCode(ex);
        if(action=="sequence") {
          payload["completedSteps"]=completedSteps;
          payload["failedStep"]=completedSteps+1;
        }
      } finally {
        if(workTimer!=null) { try { workTimer.Dispose(); } catch {} }
        if(previousDpi!=IntPtr.Zero) SetThreadDpiAwarenessContext(previousDpi);
      }
      try {
        JavaScriptSerializer js=new JavaScriptSerializer();
        js.MaxJsonLength=24*1024*1024;
        WriteLine(writer,js.Serialize(payload));
      } catch {}
    });
  }
}
'@
function ConvertTo-AsterCursorInfo($rawCursor) {
  $info = [AsterCursorInfo]::new()
  if ($null -ne $rawCursor) {
    if ($null -ne $rawCursor.PSObject.Properties['cursorId'] -and -not [String]::IsNullOrEmpty([string]$rawCursor.cursorId)) { $info.CursorId = [string]$rawCursor.cursorId }
    if ($null -ne $rawCursor.PSObject.Properties['ownerId'] -and -not [String]::IsNullOrEmpty([string]$rawCursor.ownerId)) { $info.OwnerId = [string]$rawCursor.ownerId }
    if ($null -ne $rawCursor.PSObject.Properties['style'] -and -not [String]::IsNullOrEmpty([string]$rawCursor.style)) { $info.Style = [string]$rawCursor.style }
    if ($null -ne $rawCursor.PSObject.Properties['ownerTag'] -and -not [String]::IsNullOrEmpty([string]$rawCursor.ownerTag)) { $info.OwnerTag = [string]$rawCursor.ownerTag }
  }
  if ([String]::IsNullOrEmpty($info.CursorId)) { $info.CursorId = 'default' }
  if ([String]::IsNullOrEmpty($info.OwnerId)) { $info.OwnerId = 'default' }
  if ([String]::IsNullOrEmpty($info.Style)) { $info.Style = 'cobalt_classic' }
  if ([String]::IsNullOrEmpty($info.OwnerTag)) { $info.OwnerTag = 'Aster AI' }
  return $info
}
function ConvertTo-AsterInputStep($raw) {
  $step = [AsterInputStep]::new()
  $step.Action = [string]$raw.action
  if ($null -ne $raw.PSObject.Properties['x'] -and $null -ne $raw.x) {
    $step.X = [int]$raw.x
    $step.HasXY = $true
  }
  if ($null -ne $raw.PSObject.Properties['y'] -and $null -ne $raw.y) {
    $step.Y = [int]$raw.y
  }
  $step.Button = if ($null -ne $raw.PSObject.Properties['button'] -and $null -ne $raw.button) { [string]$raw.button } else { 'left' }
  $step.Count = if ($null -ne $raw.PSObject.Properties['count'] -and $null -ne $raw.count) { [int]$raw.count } else { 1 }
  $step.Text = if ($null -ne $raw.PSObject.Properties['text'] -and $null -ne $raw.text) { [string]$raw.text } else { '' }
  $step.Key = if ($null -ne $raw.PSObject.Properties['key'] -and $null -ne $raw.key) { [string]$raw.key } else { '' }
  if ($null -ne $raw.PSObject.Properties['modifiers'] -and $null -ne $raw.modifiers) {
    $step.Modifiers = [string[]]@($raw.modifiers | ForEach-Object { [string]$_ })
  }
  $axis = if ($null -ne $raw.PSObject.Properties['axis'] -and $null -ne $raw.axis) { [string]$raw.axis } else { 'vertical' }
  $step.Horizontal = ($axis -eq 'horizontal')
  $step.Delta = if ($null -ne $raw.PSObject.Properties['delta'] -and $null -ne $raw.delta) { [int]$raw.delta } else { 0 }
  $step.DurationMs = if ($null -ne $raw.PSObject.Properties['durationMs'] -and $null -ne $raw.durationMs) { [int]$raw.durationMs } else { 500 }
  if ($null -ne $raw.PSObject.Properties['path'] -and $null -ne $raw.path) {
    $pts = @($raw.path | ForEach-Object { $p = [AsterComputer+Point]::new(); $p.X = [int]$_.x; $p.Y = [int]$_.y; $p })
    $step.Path = [AsterComputer+Point[]]$pts
  }
  $step.ElementId = if ($null -ne $raw.PSObject.Properties['elementId'] -and $null -ne $raw.elementId) { [string]$raw.elementId } else { '' }
  $step.Operation = if ($null -ne $raw.PSObject.Properties['operation'] -and $null -ne $raw.operation) { [string]$raw.operation } else { 'invoke' }
  $step.Value = if ($null -ne $raw.PSObject.Properties['value'] -and $null -ne $raw.value) { [string]$raw.value } else { $null }
  $step.FallbackToClick = if ($null -ne $raw.PSObject.Properties['fallbackToClick'] -and $null -ne $raw.fallbackToClick) { [bool]$raw.fallbackToClick } else { $true }
  return $step
}
function Assert-AsterBackgroundLaunch([string]$executablePath) {
  if ($executablePath -match '\\WindowsApps\\' -or [IO.Path]::GetExtension($executablePath) -ne '.exe') { throw 'BACKGROUND_LAUNCH_UNSUPPORTED' }
  $existing = [AsterComputer]::Windows() | Where-Object { [string]::Equals($_.executablePath, $executablePath, [StringComparison]::OrdinalIgnoreCase) } | Select-Object -First 1
  if ($null -ne $existing -or [AsterComputer]::TrayApplications() -contains $executablePath) { throw 'BACKGROUND_ALREADY_OPEN' }
}
function Start-AsterBackgroundApplication([string]$executablePath, $session) {
  Assert-AsterBackgroundLaunch $executablePath
  $session.CheckActive()
  $newPid = [AsterVirtualDisplay]::LaunchOnDisplay($executablePath)
  $result = @{ launched=$true; processId=$newPid; placement='unconfirmed' }
  $process = $null
  try {
    $process = [Diagnostics.Process]::GetProcessById($newPid)
    $timer = [Diagnostics.Stopwatch]::StartNew()
    while (!$process.HasExited -and $timer.ElapsedMilliseconds -lt 5000) {
      $session.CheckActive()
      $process.Refresh()
      $windowHandle = $process.MainWindowHandle
      if ($windowHandle -eq [IntPtr]::Zero) { $windowHandle = [AsterComputer]::UniqueProcessWindow($newPid) }
      if ($windowHandle -ne [IntPtr]::Zero -and [string]::Equals([AsterComputer]::PathOf($windowHandle), $executablePath, [StringComparison]::OrdinalIgnoreCase)) {
        $session.CheckActive()
        if ([AsterVirtualDisplay]::PlaceNewWindow($windowHandle, $newPid)) {
          $result.windowId = $windowHandle.ToInt64().ToString()
          $result.placement = 'secondary'
        }
        break
      }
      Start-Sleep -Milliseconds 100
    }
  } catch {
    # The process may already have exited or delegated startup. Never replay launch.
    $session.CheckActive()
  } finally { if ($null -ne $process) { $process.Dispose() } }
  $result.relocatedWindowCount = [AsterVirtualDisplay]::GetRelocatedCount()
  return $result
}
function Wait-AsterDisplayWindow($result, [string]$executablePath, $session, [IntPtr[]]$existing, [uint32]$positionedPid = 0) {
  # A tray application may restore an existing HWND. Match the approved path, not the launcher PID.
  $deadline = [Diagnostics.Stopwatch]::StartNew()
  $verify = [AsterComputer]::VerifyLaunchWindow($executablePath, [uint32]$HostPid)
  $candidate = [IntPtr]::Zero
  $onDisplaySince = -1
  $result.placement = 'unconfirmed'
  $newPackagedWindow = $result.launched -and $result.ContainsKey('aumid')
  while ($deadline.ElapsedMilliseconds -lt 6500) {
    $session.CheckActive()
    $windows = @([AsterComputer]::VisibleLaunchWindows($executablePath) | Where-Object { $existing -notcontains $_ })
    $now = $deadline.ElapsedMilliseconds
    $hwnd = if ($windows.Count -eq 1) { $windows[0] } else { [IntPtr]::Zero }
    if ($hwnd -ne $candidate) {
      $candidate = $hwnd
      $onDisplaySince = -1
    }
    $moved = $false
    if ($hwnd -ne [IntPtr]::Zero -and [AsterVirtualDisplay]::PlaceVisibleLaunchWindow($hwnd, $verify, $positionedPid, $newPackagedWindow, [ref]$moved)) {
      if ($moved -or $onDisplaySince -lt 0) { $onDisplaySince = $deadline.ElapsedMilliseconds }
      if ($now - $onDisplaySince -ge 650) {
        $result.windowId = $hwnd.ToInt64().ToString()
        $result.placement = 'secondary'
        break
      }
    } else {
      $onDisplaySince = -1
    }
    Start-Sleep -Milliseconds 80
  }
  $result.relocatedWindowCount = [AsterVirtualDisplay]::GetRelocatedCount()
  return $result
}
function Start-AsterApplication([string]$executablePath, $session, [bool]$waitForWindow = $false, [bool]$wakeExisting = $false) {
  if ($waitForWindow) {
    $existing = [AsterComputer]::VisibleLaunchWindows($executablePath)
    if ($wakeExisting -and $existing.Length -gt 0) {
      return Wait-AsterDisplayWindow @{ launched=$false; reused=$true } $executablePath $session @()
    }
  }
  $packaged = $executablePath -match '\\WindowsApps\\'
  if ($executablePath -match '^(?<root>[a-zA-Z]:\\.+?\\WindowsApps\\(?<pkg>[^\\]+))\\(?<rel>.+)$') {
    $manifestPath = Join-Path $Matches['root'] 'AppxManifest.xml'
    $familyName = [AsterComputer]::PackageFamilyName($Matches['pkg'])
    if (-not [String]::IsNullOrEmpty($familyName) -and (Test-Path -LiteralPath $manifestPath)) {
      [xml]$manifest = Get-Content -LiteralPath $manifestPath -Raw -Encoding UTF8
      $apps = @($manifest.Package.Applications.Application | Where-Object { $null -ne $_ -and -not [String]::IsNullOrEmpty($_.Id) })
      $rel = $Matches['rel']
      $fileName = [IO.Path]::GetFileName($rel)
      $matchedApp = $apps | Where-Object { [String]::Equals($_.Executable, $rel, [StringComparison]::OrdinalIgnoreCase) } | Select-Object -First 1
      if ($null -eq $matchedApp) {
        $matchedApp = $apps | Where-Object { [String]::Equals([IO.Path]::GetFileName($_.Executable), $fileName, [StringComparison]::OrdinalIgnoreCase) } | Select-Object -First 1
      }
      if ($null -eq $matchedApp) { $matchedApp = $apps | Select-Object -First 1 }
      if ($null -ne $matchedApp) {
        $aumid = "$familyName!$($matchedApp.Id)"
        if ($aumid -match '^[A-Za-z0-9._-]+![A-Za-z0-9._-]+$') {
          $start = [Diagnostics.ProcessStartInfo]::new('explorer.exe', "shell:AppsFolder\$aumid")
          $start.UseShellExecute = $false
          if ($waitForWindow) {
            $session.CheckActive()
            [AsterVirtualDisplay]::CheckLaunchDisplay()
          }
          $process = [Diagnostics.Process]::Start($start)
          $result = @{ launched=$true; processId=$process.Id; aumid=$aumid }
          $process.Dispose()
          if ($waitForWindow) {
            return Wait-AsterDisplayWindow $result $executablePath $session $existing
          }
          $deadline = [Diagnostics.Stopwatch]::StartNew()
          $matchedWindow = $null
          while ($deadline.ElapsedMilliseconds -lt 2000) {
            if ($null -ne $session) { $session.CheckActive() }
            $matchedWindow = [AsterComputer]::Windows() | Where-Object { [String]::Equals($_.executablePath, $executablePath, [StringComparison]::OrdinalIgnoreCase) } | Select-Object -First 1
            if ($null -ne $matchedWindow) { break }
            Start-Sleep -Milliseconds 100
          }
          if ($null -ne $matchedWindow) {
            $result.windowId = $matchedWindow.windowId
          }
          return $result
        }
      }
    }
  }
  $prepositioned = $false
  $result = $null
  try {
    if ($waitForWindow -and !$packaged) {
      $session.CheckActive()
      $tray = [AsterComputer]::FindTrayLaunchTarget($executablePath)
      if ($null -ne $tray) {
        $prepositioned = [AsterVirtualDisplay]::PrepositionTrayWindow($tray.Handle, $tray.VerifyIdentity, $tray.VerifyHiddenMainWindow)
      } elseif ($existing.Length -eq 0 -and [AsterComputer]::TrayApplications() -notcontains $executablePath) {
        $session.CheckActive()
        $newPid = [AsterVirtualDisplay]::LaunchOnDisplay($executablePath)
        return Wait-AsterDisplayWindow @{ launched=$true; processId=$newPid } $executablePath $session $existing $newPid
      }
    }

    # The usual entry point handles single-instance handoff, locks and sign-in.
    if ($waitForWindow) {
      $session.CheckActive()
      [AsterVirtualDisplay]::CheckLaunchDisplay()
    }
    $start = [Diagnostics.ProcessStartInfo]::new($executablePath); $start.UseShellExecute=$false
    $process = [Diagnostics.Process]::Start($start)
    try { $result = @{ launched=$true; processId=$process.Id } }
    finally { $process.Dispose() }
    if ($waitForWindow) { $result = Wait-AsterDisplayWindow $result $executablePath $session $existing }
    return $result
  } finally {
    if ($prepositioned -and ($null -eq $result -or $result['placement'] -ne 'secondary' -or
        $result['windowId'] -ne $tray.Handle.ToInt64().ToString())) {
      [AsterVirtualDisplay]::RollBackHiddenTrayWindow($tray.Handle)
    }
  }
}
[AsterComputer]::Init()
$pipe = [IO.Pipes.NamedPipeClientStream]::new('.', $PipeName, [IO.Pipes.PipeDirection]::InOut, [IO.Pipes.PipeOptions]::Asynchronous)
$session = $null
$virtualDisplayLoaded = $false
$virtualDisplayActive = $false
try {
  $pipe.Connect(15000)
  $initialShowCursor = -not ($ShowAiCursor -eq '0' -or $ShowAiCursor -eq 'false')
  $deferOverlays = $WorkspaceMode -in @('virtual_display','background')
  $session = [AsterControlSession]::Start($initialShowCursor, $deferOverlays)
  [AsterComputer]::Session = $session
  if ((-not [String]::IsNullOrEmpty($VirtualDisplayPath)) -and (Test-Path -LiteralPath $VirtualDisplayPath)) {
    Add-Type -Path $VirtualDisplayPath -ReferencedAssemblies System.Drawing, System.Windows.Forms
    $virtualDisplayLoaded = $true
    [AsterControlSession]::BeforeTerminate = [Action]{ [AsterVirtualDisplay]::Cleanup() }
  }
  $reader = [IO.StreamReader]::new($pipe, [Text.UTF8Encoding]::new($false))
  $writer = [IO.StreamWriter]::new($pipe, [Text.UTF8Encoding]::new($false)); $writer.AutoFlush = $true
  [AsterComputer]::BindNotificationWriter($session, $writer)
  $elevated = ([Security.Principal.WindowsPrincipal][Security.Principal.WindowsIdentity]::GetCurrent()).IsInRole([Security.Principal.WindowsBuiltInRole]::Administrator)
  [AsterComputer]::WriteLine($writer, (@{ token=$Token; elevated=$elevated } | ConvertTo-Json -Compress))
  $nextLine = $reader.ReadLineAsync()
  [AsterComputer]::GuardConnection($nextLine)
  while ($null -ne ($line = $nextLine.GetAwaiter().GetResult())) {
    # Read ahead so pipe closure can release held input even while a drag or clipboard operation is running.
    $nextLine = $reader.ReadLineAsync()
    [AsterComputer]::GuardConnection($nextLine)
    $timer = [AsterComputer]::Deadline()
    $completedSteps = 0
    $dispatched = $false
    try {
      $session.CheckActive()
      $request = $line | ConvertFrom-Json
      $command = $request.command
      $backgroundOnly = [bool]$request.backgroundOnly
      $allowed = @($request.applications | Where-Object { $_.enabled })
      $blocked = @($request.blockedApplications | Where-Object { $_.enabled })
      if ($command.action -eq 'configure_session') {
        $cursorOn = if ($null -ne $command.PSObject.Properties['showAiCursor'] -and $null -ne $command.showAiCursor) { [bool]$command.showAiCursor } else { $true }
        $session.SetShowAiCursor($cursorOn)
        $vdState = $null
        if ($backgroundOnly) { Assert-AsterBackgroundLaunch $request.expectedExecutablePath }
        if ($command.workspaceMode -in @('virtual_display','background')) {
          if (-not $virtualDisplayLoaded) { throw 'VIRTUAL_DISPLAY_SETUP_FAILED' }
          $parts = ([string]$command.virtualDisplayResolution) -split 'x'
          $vw = if ($parts.Length -eq 2) { [int]$parts[0] } else { 1920 }
          $vh = if ($parts.Length -eq 2) { [int]$parts[1] } else { 1080 }
          $autoRet = if ($null -ne $command.PSObject.Properties['autoReturnWindowsOnStop'] -and $null -ne $command.autoReturnWindowsOnStop) { [bool]$command.autoReturnWindowsOnStop } else { $true }
          try {
            $vdState = [AsterVirtualDisplay]::Activate($vw, $vh, $autoRet)
            $b = $vdState.bounds
            if (-not $vdState.active -or $b.width -le 0 -or $b.height -le 0) { throw 'VIRTUAL_DISPLAY_SETUP_FAILED' }
            $session.SetVirtualDisplayBounds([int]$b.x, [int]$b.y, [int]$b.width, [int]$b.height)
            $virtualDisplayActive = $true
          } catch {
            $virtualDisplayActive = $false
            $session.SetVirtualDisplayBounds(0,0,0,0)
            throw
          }
        } else {
          $virtualDisplayActive = $false
        }
        $value = @{ showAiCursor=$cursorOn; virtualDisplay=$vdState }
      } elseif ($command.action -eq 'update_display_options') {
        if (-not $virtualDisplayActive) { throw 'VIRTUAL_DISPLAY_SETUP_FAILED' }
        $session.SetShowAiCursor([bool]$command.showAiCursor)
        [AsterVirtualDisplay]::SetAutoReturn([bool]$command.autoReturnWindowsOnStop)
        $value = @{ ok=$true }
      } elseif ($command.action -eq 'upsert_cursor') {
        $cursorInfo = ConvertTo-AsterCursorInfo $request.cursor
        $label = if ($null -ne $command.PSObject.Properties['label'] -and $null -ne $command.label) { [string]$command.label } else { '就绪' }
        $session.DockAiCursor($cursorInfo.CursorId, $cursorInfo.Style, $cursorInfo.OwnerTag, $label, $false)
        $value = @{ ok=$true }
      } elseif ($command.action -eq 'animate_cursor_path') {
        $cursorInfo = ConvertTo-AsterCursorInfo $request.cursor
        $kfList = New-Object 'System.Collections.Generic.List[AsterCursorKeyframe]'
        if ($null -ne $command.PSObject.Properties['keyframes'] -and $null -ne $command.keyframes) {
          foreach ($rawKf in @($command.keyframes)) {
            $kf = [AsterCursorKeyframe]::new()
            $kf.TMs = [int]$rawKf.tMs
            $kf.X = [int]$rawKf.x
            $kf.Y = [int]$rawKf.y
            $kf.Drawing = [bool]$rawKf.drawing
            $kf.Pulse = [bool]$rawKf.pulse
            $kf.Label = if ($null -ne $rawKf.PSObject.Properties['label'] -and $null -ne $rawKf.label) { [string]$rawKf.label } else { '' }
            $kf.StrokeColor = if ($null -ne $rawKf.PSObject.Properties['strokeColor'] -and $null -ne $rawKf.strokeColor) { [string]$rawKf.strokeColor } else { $null }
            $kfList.Add($kf)
          }
        }
        $session.AnimateAiCursorPath($cursorInfo.CursorId, $cursorInfo.Style, $cursorInfo.OwnerTag, $kfList.ToArray())
        $value = @{ ok=$true }
      } elseif ($command.action -eq 'remove_cursors') {
        if ($null -ne $command.PSObject.Properties['cursorIds'] -and $null -ne $command.cursorIds) {
          foreach ($cid in @($command.cursorIds)) {
            if (-not [String]::IsNullOrEmpty([string]$cid)) { $session.RemoveAiCursor([string]$cid) }
          }
        }
        $value = @{ ok=$true }
      } elseif ($command.action -eq 'display_window_count') {
        $value = @{ relocatedWindowCount = [AsterVirtualDisplay]::GetRelocatedCount() }
      } elseif ($command.action -eq 'return_windows') {
        $restoredCount = if ($virtualDisplayLoaded) { [AsterVirtualDisplay]::ReturnAllWindows() } else { 0 }
        $relocatedCount = if ($virtualDisplayLoaded) { [AsterVirtualDisplay]::GetRelocatedCount() } else { 0 }
        $value = @{ restoredCount=$restoredCount; relocatedWindowCount=$relocatedCount }
      } elseif ($command.action -eq 'list') {
        $windows = @([AsterComputer]::Windows() | Where-Object { $_.executablePath -match '^[a-z]:\\.*\.exe$' } | Select-Object -First 1000 | ForEach-Object {
          $window=$_
          if (-not ($blocked | Where-Object { [String]::Equals($_.executablePath,$window.executablePath,[StringComparison]::OrdinalIgnoreCase) -or [String]::Equals($_.executablePath,$window.ownerExecutablePath,[StringComparison]::OrdinalIgnoreCase) })) {
            $readable = $request.accessMode -eq 'all' -or ($allowed | Where-Object { [String]::Equals($_.executablePath,$window.executablePath,[StringComparison]::OrdinalIgnoreCase) })
            if ($readable) {
              $entry = @{ windowId=$window.windowId; title=$window.title; executablePath=$window.executablePath }
              if ($null -ne $window.bounds) { $entry.bounds = $window.bounds }
              if ($null -ne $window.state) { $entry.state = $window.state }
              if ($null -ne $window.isForeground) { $entry.isForeground = [bool]$window.isForeground }
              $entry
            } else {
              @{ windowId=$window.windowId; title=''; executablePath=$window.executablePath }
            }
          }
        })
        $candidates = [AsterComputer]::TrayApplications()
        $registered = @()
        if ($command.PSObject.Properties['query'] -and $command.query -match '^[\p{L}\p{N} _()+.-]{1,120}$') {
          $name = $command.query -replace '(?i)\.exe$',''
          $processes = [Diagnostics.Process]::GetProcessesByName($name)
          $currentSession = [Diagnostics.Process]::GetCurrentProcess().SessionId
          foreach ($proc in $processes) {
            try {
              if ($proc.SessionId -eq $currentSession -and $proc.Id -ne $PID) { $candidates += $proc.MainModule.FileName }
            } catch { } finally { $proc.Dispose() }
          }
          foreach ($root in @('HKEY_CURRENT_USER\Software','HKEY_LOCAL_MACHINE\Software','HKEY_LOCAL_MACHINE\Software\WOW6432Node')) {
            try {
              $entry = [Microsoft.Win32.Registry]::GetValue("$root\Microsoft\Windows\CurrentVersion\App Paths\$name.exe",'',$null)
              if ($entry -is [string]) {
                $exe = $entry.Trim('"')
                if ($exe -match '^[a-z]:\\[^":]+\.exe$' -and [IO.File]::Exists($exe)) { $registered += $exe }
              }
            } catch { }
          }
        }
        $value = @{ windows=$windows; runningApps=@($candidates | Where-Object { $_ -match '^[a-z]:\\[^":]+\.exe$' } | Sort-Object -Unique | Select-Object -First 160); registeredApps=$registered }
      } elseif ($command.action -eq 'set_annotations') {
        $count = [Math]::Max(0, [int]$command.count)
        $session.SetAnnotationCount($count)
        $value = @{ count=$count }
      } elseif ($command.action -eq 'identify') {
        $path = [AsterComputer]::PathOf([IntPtr]::new([long]$command.windowId))
        $ownerPath = [AsterComputer]::OwnerPathOf([IntPtr]::new([long]$command.windowId))
        if ([String]::IsNullOrEmpty($path)) { throw 'WINDOW_UNAVAILABLE' }
        if ($blocked | Where-Object { [String]::Equals($_.executablePath,$path,[StringComparison]::OrdinalIgnoreCase) -or [String]::Equals($_.executablePath,$ownerPath,[StringComparison]::OrdinalIgnoreCase) }) { throw 'APPLICATION_BLOCKED' }
        $value = @{ executablePath=$path }
      } elseif ($command.action -eq 'launch') {
        $application = $allowed | Where-Object { $_.id -eq $command.applicationId } | Select-Object -First 1
        if ($null -eq $application) { throw 'APPLICATION_NOT_ALLOWED' }
        if ($blocked | Where-Object { [String]::Equals($_.executablePath,$application.executablePath,[StringComparison]::OrdinalIgnoreCase) }) { throw 'APPLICATION_BLOCKED' }
        if ($backgroundOnly) {
          if (!$virtualDisplayActive) { throw 'VIRTUAL_DISPLAY_SETUP_FAILED' }
          $value = Start-AsterBackgroundApplication $application.executablePath $session
        } else {
          $activate = $virtualDisplayActive -and $request.PSObject.Properties['activateExisting'] -and $request.activateExisting
          $value = Start-AsterApplication $application.executablePath $session $virtualDisplayActive $activate
        }
      } else {
        $window = [IntPtr]::new([long]$command.windowId)
        $path = [AsterComputer]::PathOf($window)
        $ownerPath = [AsterComputer]::OwnerPathOf($window)
        if (-not [String]::Equals($path,$request.expectedExecutablePath,[StringComparison]::OrdinalIgnoreCase)) { throw 'WINDOW_CHANGED' }
        if ($blocked | Where-Object { [String]::Equals($_.executablePath,$path,[StringComparison]::OrdinalIgnoreCase) -or [String]::Equals($_.executablePath,$ownerPath,[StringComparison]::OrdinalIgnoreCase) }) { throw 'APPLICATION_BLOCKED' }
        if ($request.accessMode -ne 'all' -and -not ($allowed | Where-Object { [String]::Equals($_.executablePath,$path,[StringComparison]::OrdinalIgnoreCase) })) { throw 'APPLICATION_NOT_ALLOWED' }
        if ($backgroundOnly -and $command.action -notin @('observe','screenshot','sample_window')) {
          $batch = if ($command.action -eq 'sequence') { $command.steps } else { $command }
          foreach ($step in $batch) {
            if ($step.action -eq 'wait') { continue }
            if ($step.action -ne 'act_element' -or $step.operation -eq 'focus') { throw 'BACKGROUND_INPUT_REQUIRED' }
            $step | Add-Member -NotePropertyName fallbackToClick -NotePropertyValue $false -Force
          }
        }
        $relocatedCount = -1
        if (!$backgroundOnly -and $virtualDisplayActive -and $command.action -ne 'sample_window') {
          [void][AsterVirtualDisplay]::EnsureWindowOnAiDisplay($window, [uint32]$HostPid)
          $relocatedCount = [AsterVirtualDisplay]::GetRelocatedCount()
        }
        $cursorInfo = ConvertTo-AsterCursorInfo $request.cursor
        $interactiveOnly = $null -ne $command.PSObject.Properties['interactiveOnly'] -and [bool]$command.interactiveOnly
        $query = if ($null -ne $command.PSObject.Properties['query'] -and $null -ne $command.query) { [string]$command.query } else { $null }
        $maxElements = if ($null -ne $command.PSObject.Properties['maxElements'] -and $null -ne $command.maxElements) { [int]$command.maxElements } else { 180 }
        $singleStep = $null
        $sequenceSteps = $null
        $screenshotAfter = $null -ne $command.PSObject.Properties['screenshotAfter'] -and [bool]$command.screenshotAfter
        if ($command.action -eq 'sequence') {
          $sequenceSteps = [AsterInputStep[]]@($command.steps | ForEach-Object { ConvertTo-AsterInputStep $_ })
        } elseif ($command.action -ne 'observe' -and $command.action -ne 'screenshot' -and $command.action -ne 'sample_window') {
          $singleStep = ConvertTo-AsterInputStep $command
        }
        [AsterComputer]::DispatchWindowWork(
          $writer,
          [string]$request.id,
          [string]$command.action,
          $window,
          [string]$request.expectedExecutablePath,
          $cursorInfo,
          $interactiveOnly,
          $query,
          $maxElements,
          $singleStep,
          $sequenceSteps,
          $relocatedCount,
          [string]$command.previousFrame,
          $screenshotAfter
        )
        $dispatched = $true
      }
      if (-not $dispatched) {
        $response=@{ id=$request.id; ok=$true; value=$value }
      }
    } catch {
      $codes=@('BACKGROUND_LAUNCH_FAILED','BACKGROUND_ALREADY_OPEN','BACKGROUND_LAUNCH_UNSUPPORTED','BACKGROUND_INPUT_REQUIRED','APPLICATION_BLOCKED','APPLICATION_NOT_ALLOWED','WINDOW_CHANGED','WINDOW_UNAVAILABLE','FOCUS_REQUIRED','USER_INPUT_ACTIVE','FOCUS_CHANGED','INPUT_BLOCKED','POINT_OUTSIDE_WINDOW','WINDOW_OCCLUDED','WINDOW_TOO_LARGE','CAPTURE_UNAVAILABLE','INVALID_KEY','INVALID_ACTION','CLIPBOARD_UNAVAILABLE','CLIPBOARD_CHANGED','INPUT_SEQUENCE_LIMIT','ELEMENT_NOT_FOUND','ELEMENT_STALE','ELEMENT_PATTERN_UNSUPPORTED','VIRTUAL_DISPLAY_DRIVER_MISSING','VIRTUAL_DISPLAY_EXTEND_FAILED','VIRTUAL_DISPLAY_SETUP_FAILED')
      $code='COMPUTER_OPERATION_FAILED'
      foreach ($candidate in $codes) { if ($_.Exception.ToString().Contains($candidate)) { $code=$candidate; break } }
      $response=@{ id=$request.id; ok=$false; code=$code }
      if ($command.action -eq 'sequence') { $response.completedSteps=$completedSteps; $response.failedStep=$completedSteps+1 }
      $dispatched = $false
    } finally { $timer.Dispose() }
    if (-not $dispatched) {
      [AsterComputer]::WriteLine($writer, ($response | ConvertTo-Json -Compress -Depth 12))
    }
  }
} finally {
  if ($virtualDisplayLoaded) {
    try { [AsterVirtualDisplay]::Cleanup() } catch {}
  }
  if ($null -ne $session) { $session.Dispose() }
  $pipe.Dispose()
}
