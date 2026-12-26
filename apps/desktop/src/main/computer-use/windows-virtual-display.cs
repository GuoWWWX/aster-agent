using System;
using System.Collections.Generic;
using System.Drawing;
using System.Runtime.InteropServices;
using System.Threading;

internal sealed class ParsecVddClient : IDisposable {
  private static readonly Guid DeviceInterfaceGuid = new Guid("00b41627-04c4-429e-a26e-0265cf50c8fa");
  private const uint DIGCF_PRESENT = 0x00000002u;
  private const uint DIGCF_DEVICEINTERFACE = 0x00000010u;
  private const uint GENERIC_READ_WRITE = 0xC0000000u;
  private const uint FILE_SHARE_READ_WRITE = 0x00000003u;
  private const uint OPEN_EXISTING = 3u;
  private const uint FILE_FLAGS_VDD = 0xE0000080u;
  private const uint VDD_IOCTL_ADD = 0x0022E004u;
  private const uint VDD_IOCTL_REMOVE = 0x0022A008u;
  private const uint VDD_IOCTL_UPDATE = 0x0022A00Cu;
  private static readonly IntPtr INVALID_HANDLE = new IntPtr(-1);

  [StructLayout(LayoutKind.Sequential)]
  private struct SP_DEVICE_INTERFACE_DATA {
    public int cbSize;
    public Guid InterfaceClassGuid;
    public int Flags;
    public IntPtr Reserved;
  }

  [StructLayout(LayoutKind.Sequential)]
  private struct NativeOverlappedEx {
    public UIntPtr Internal;
    public UIntPtr InternalHigh;
    public uint Offset;
    public uint OffsetHigh;
    public IntPtr hEvent;
  }

  [DllImport("setupapi.dll", SetLastError = true, CharSet = CharSet.Unicode)]
  private static extern IntPtr SetupDiGetClassDevsW(ref Guid classGuid, string enumerator, IntPtr hwndParent, uint flags);

  [DllImport("setupapi.dll", SetLastError = true)]
  private static extern bool SetupDiEnumDeviceInterfaces(IntPtr deviceInfoSet, IntPtr deviceInfoData, ref Guid interfaceClassGuid, uint memberIndex, ref SP_DEVICE_INTERFACE_DATA deviceInterfaceData);

  [DllImport("setupapi.dll", SetLastError = true, CharSet = CharSet.Unicode)]
  private static extern bool SetupDiGetDeviceInterfaceDetailW(IntPtr deviceInfoSet, ref SP_DEVICE_INTERFACE_DATA deviceInterfaceData, IntPtr deviceInterfaceDetailData, uint deviceInterfaceDetailDataSize, out uint requiredSize, IntPtr deviceInfoData);

  [DllImport("setupapi.dll", SetLastError = true)]
  private static extern bool SetupDiDestroyDeviceInfoList(IntPtr deviceInfoSet);

  [DllImport("kernel32.dll", SetLastError = true, CharSet = CharSet.Unicode)]
  private static extern IntPtr CreateFileW(string lpFileName, uint dwDesiredAccess, uint dwShareMode, IntPtr lpSecurityAttributes, uint dwCreationDisposition, uint dwFlagsAndAttributes, IntPtr hTemplateFile);

  [DllImport("kernel32.dll", SetLastError = true, CharSet = CharSet.Unicode)]
  private static extern IntPtr CreateEventW(IntPtr lpEventAttributes, bool bManualReset, bool bInitialState, string lpName);

  [DllImport("kernel32.dll", SetLastError = true)]
  private static extern bool ResetEvent(IntPtr hEvent);

  [DllImport("kernel32.dll", SetLastError = true)]
  private static extern uint WaitForSingleObject(IntPtr hHandle, uint dwMilliseconds);

  [DllImport("kernel32.dll", SetLastError = true)]
  private static extern bool DeviceIoControl(IntPtr hDevice, uint dwIoControlCode, byte[] lpInBuffer, uint nInBufferSize, byte[] lpOutBuffer, uint nOutBufferSize, out uint lpBytesReturned, ref NativeOverlappedEx lpOverlapped);

  [DllImport("kernel32.dll", SetLastError = true)]
  private static extern bool GetOverlappedResult(IntPtr hFile, ref NativeOverlappedEx lpOverlapped, out uint lpNumberOfBytesTransferred, bool bWait);

  [DllImport("kernel32.dll", SetLastError = true)]
  private static extern bool CloseHandle(IntPtr hObject);

  private readonly object ioGate = new object();
  private IntPtr handle = INVALID_HANDLE;
  private Timer keepAliveTimer;
  private int activeIndex = -1;
  private int disposed;

  public static string FindDevicePath() {
    Guid guid = DeviceInterfaceGuid;
    IntPtr devInfo = SetupDiGetClassDevsW(ref guid, null, IntPtr.Zero, DIGCF_PRESENT | DIGCF_DEVICEINTERFACE);
    if (devInfo == INVALID_HANDLE || devInfo == IntPtr.Zero) return null;
    try {
      SP_DEVICE_INTERFACE_DATA ifData = new SP_DEVICE_INTERFACE_DATA();
      ifData.cbSize = Marshal.SizeOf(typeof(SP_DEVICE_INTERFACE_DATA));
      if (!SetupDiEnumDeviceInterfaces(devInfo, IntPtr.Zero, ref guid, 0u, ref ifData)) return null;
      uint requiredSize = 0;
      SetupDiGetDeviceInterfaceDetailW(devInfo, ref ifData, IntPtr.Zero, 0u, out requiredSize, IntPtr.Zero);
      if (requiredSize <= 4u) return null;
      IntPtr detailBuf = Marshal.AllocHGlobal((int)requiredSize);
      try {
        Marshal.WriteInt32(detailBuf, 0, IntPtr.Size == 8 ? 8 : 6);
        if (!SetupDiGetDeviceInterfaceDetailW(devInfo, ref ifData, detailBuf, requiredSize, out requiredSize, IntPtr.Zero)) {
          return null;
        }
        return Marshal.PtrToStringUni(new IntPtr(detailBuf.ToInt64() + 4));
      } finally {
        Marshal.FreeHGlobal(detailBuf);
      }
    } finally {
      SetupDiDestroyDeviceInfoList(devInfo);
    }
  }

  public void Open() {
    string path = FindDevicePath();
    if (string.IsNullOrEmpty(path)) throw new Exception("VIRTUAL_DISPLAY_DRIVER_MISSING");
    IntPtr opened = CreateFileW(path, GENERIC_READ_WRITE, FILE_SHARE_READ_WRITE, IntPtr.Zero, OPEN_EXISTING, FILE_FLAGS_VDD, IntPtr.Zero);
    if (opened == INVALID_HANDLE || opened == IntPtr.Zero) {
      throw new Exception("VIRTUAL_DISPLAY_SETUP_FAILED");
    }
    handle = opened;
  }

  public int AddDisplay() {
    lock (ioGate) {
      if (handle == INVALID_HANDLE) throw new Exception("VIRTUAL_DISPLAY_SETUP_FAILED");
      byte[] inBuf = new byte[32];
      byte[] outBuf = new byte[4];
      if (!SendIoControlLocked(VDD_IOCTL_ADD, inBuf, outBuf)) {
        throw new Exception("VIRTUAL_DISPLAY_SETUP_FAILED");
      }
      int index = BitConverter.ToInt32(outBuf, 0);
      if (index < 0 || index > 15) index = 0;
      activeIndex = index;
      SendIoControlLocked(VDD_IOCTL_UPDATE, new byte[32], null);
      if (keepAliveTimer == null) {
        keepAliveTimer = new Timer(OnKeepAlive, null, 150, 150);
      }
      return index;
    }
  }

  private void OnKeepAlive(object state) {
    if (Volatile.Read(ref disposed) != 0) return;
    lock (ioGate) {
      if (Volatile.Read(ref disposed) != 0 || handle == INVALID_HANDLE || activeIndex < 0) return;
      SendIoControlLocked(VDD_IOCTL_UPDATE, new byte[32], null);
    }
  }

  private bool SendIoControlLocked(uint code, byte[] inBuf, byte[] outBuf) {
    IntPtr hEvent = CreateEventW(IntPtr.Zero, true, false, null);
    if (hEvent == IntPtr.Zero) return false;
    try {
      ResetEvent(hEvent);
      NativeOverlappedEx ov = new NativeOverlappedEx();
      ov.hEvent = hEvent;
      uint bytesReturned = 0;
      uint inLen = inBuf != null ? (uint)inBuf.Length : 0u;
      uint outLen = outBuf != null ? (uint)outBuf.Length : 0u;
      bool ok = DeviceIoControl(handle, code, inBuf, inLen, outBuf, outLen, out bytesReturned, ref ov);
      if (!ok) {
        int err = Marshal.GetLastWin32Error();
        if (err != 997) return false; // ERROR_IO_PENDING
        if (WaitForSingleObject(hEvent, 5000u) != 0u) return false;
        if (!GetOverlappedResult(handle, ref ov, out bytesReturned, true)) return false;
      }
      return true;
    } finally {
      CloseHandle(hEvent);
    }
  }

  public void Dispose() {
    if (Interlocked.Exchange(ref disposed, 1) != 0) return;
    Timer timer = keepAliveTimer;
    keepAliveTimer = null;
    if (timer != null) {
      try { timer.Dispose(); } catch {}
    }
    lock (ioGate) {
      if (handle != INVALID_HANDLE) {
        if (activeIndex >= 0) {
          try {
            byte[] inBuf = new byte[32];
            inBuf[0] = (byte)((activeIndex >> 8) & 0xFF);
            inBuf[1] = (byte)(activeIndex & 0xFF);
            SendIoControlLocked(VDD_IOCTL_REMOVE, inBuf, null);
            SendIoControlLocked(VDD_IOCTL_UPDATE, new byte[32], null);
          } catch {}
          activeIndex = -1;
        }
        try { CloseHandle(handle); } catch {}
        handle = INVALID_HANDLE;
      }
    }
  }
}

// On first attachment Windows may clone the primary onto Parsec. In clone
// mode EnumDisplayMonitors sees one desktop even though two paths are active.
internal static class ParsecCloneTopology {
  private const uint AllPaths = 1, Active = 1, TargetName = 2;
  private const uint Extend = 4, Validate = 0x40, Apply = 0x80;

  // DISPLAYCONFIG_PATH_INFO. The unions we do not consume still occupy space.
  [StructLayout(LayoutKind.Explicit, Size = 72)]
  internal struct DisplayPath {
    [FieldOffset(0)] public long SourceAdapter;
    [FieldOffset(8)] public uint SourceId;
    [FieldOffset(20)] public long TargetAdapter;
    [FieldOffset(28)] public uint TargetId;
    [FieldOffset(64)] public int Available;
    [FieldOffset(68)] public uint Flags;
  }
  [StructLayout(LayoutKind.Explicit, Size = 64)]
  private struct DisplayMode { [FieldOffset(0)] public uint Type; }

  [StructLayout(LayoutKind.Sequential, CharSet = CharSet.Unicode, Pack = 4)]
  private struct DeviceName {
    public uint Type, Size;
    public long Adapter;
    public uint Id, Flags, Technology;
    public ushort Manufacturer, Product;
    public uint Connector;
    [MarshalAs(UnmanagedType.ByValTStr, SizeConst = 64)] public string FriendlyName;
    [MarshalAs(UnmanagedType.ByValTStr, SizeConst = 128)] public string DevicePath;
  }

  [DllImport("user32.dll")]
  private static extern int GetDisplayConfigBufferSizes(uint flags, out uint pathCount, out uint modeCount);
  [DllImport("user32.dll")]
  private static extern int QueryDisplayConfig(uint flags, ref uint pathCount, [Out] DisplayPath[] paths,
    ref uint modeCount, [Out] DisplayMode[] modes, IntPtr topology);
  [DllImport("user32.dll")]
  private static extern int DisplayConfigGetDeviceInfo(ref DeviceName name);
  [DllImport("user32.dll")]
  private static extern int SetDisplayConfig(uint pathCount, IntPtr paths, uint modeCount, IntPtr modes, uint flags);

  internal static DisplayPath[] Read() {
    uint count, modes;
    if (GetDisplayConfigBufferSizes(AllPaths, out count, out modes) != 0 || count == 0) return null;
    DisplayPath[] paths = new DisplayPath[count];
    if (QueryDisplayConfig(AllPaths, ref count, paths, ref modes, new DisplayMode[modes], IntPtr.Zero) != 0) return null;
    Array.Resize(ref paths, (int)count);
    return paths;
  }

  private static bool IsParsec(DisplayPath path) {
    DeviceName name = new DeviceName();
    name.Type = TargetName;
    name.Size = (uint)Marshal.SizeOf(typeof(DeviceName));
    name.Adapter = path.TargetAdapter;
    name.Id = path.TargetId;
    return DisplayConfigGetDeviceInfo(ref name) == 0 && name.DevicePath != null
      && name.DevicePath.StartsWith(@"\\?\DISPLAY#PSCCDD", StringComparison.OrdinalIgnoreCase)
      && string.Equals(name.FriendlyName, "ParsecVDA", StringComparison.OrdinalIgnoreCase);
  }

  private static bool SameTarget(DisplayPath a, DisplayPath b) {
    return a.TargetAdapter == b.TargetAdapter && a.TargetId == b.TargetId;
  }

  internal static bool OnlyNewClone(DisplayPath[] before, DisplayPath[] after, Func<DisplayPath, bool> isParsec) {
    if (before == null || after == null) return false;
    DisplayPath[] original = Array.FindAll(before, p => (p.Flags & Active) != 0);
    DisplayPath[] current = Array.FindAll(after, p => (p.Flags & Active) != 0);
    if (original.Length != 1 || current.Length != 2) return false;
    DisplayPath primary = original[0];
    DisplayPath clone = SameTarget(current[0], primary) ? current[1] : current[0];
    if (!Array.Exists(current, p => SameTarget(p, primary)) || SameTarget(clone, primary)) return false;
    // Extend is a system-wide API. Refuse even an inactive third connected target.
    if (Array.Exists(before, p => p.Available != 0 && !SameTarget(p, primary))
        || Array.Exists(after, p => p.Available != 0 && !SameTarget(p, primary) && !SameTarget(p, clone))) return false;
    return Array.TrueForAll(current, p => p.Available != 0 && p.SourceAdapter == primary.SourceAdapter
      && p.SourceId == primary.SourceId) && isParsec(clone);
  }

  internal static bool TryExtend(DisplayPath[] before) {
    if (!OnlyNewClone(before, Read(), IsParsec)) return false;
    if (SetDisplayConfig(0, IntPtr.Zero, 0, IntPtr.Zero, Validate | Extend) != 0
        || !OnlyNewClone(before, Read(), IsParsec)
        || SetDisplayConfig(0, IntPtr.Zero, 0, IntPtr.Zero, Apply | Extend) != 0) {
      throw new Exception("VIRTUAL_DISPLAY_EXTEND_FAILED");
    }
    return true;
  }
}

public static class AsterVirtualDisplay {
  private const uint DM_POSITION = 0x00000020u;
  private const uint DM_PELSWIDTH = 0x00080000u;
  private const uint DM_PELSHEIGHT = 0x00100000u;
  private const uint SWP_NOZORDER = 0x0004u;
  private const uint SWP_NOACTIVATE = 0x0010u;
  private const uint SWP_SHOWWINDOW = 0x0040u;

  public sealed class LiveMonitor {
    public string DeviceName;
    public bool Primary;
    public Rectangle Bounds;
    public Rectangle WorkArea;
  }

  private sealed class SavedWindowPlacement {
    public uint ProcessId;
    public Rectangle Bounds;
    public bool WasMaximized;
    public Func<IntPtr,bool> HiddenTrayIdentity;
  }

  private delegate bool MonitorEnumProc(IntPtr hMonitor, IntPtr hdcMonitor, IntPtr lprcMonitor, IntPtr dwData);

  [StructLayout(LayoutKind.Sequential)]
  private struct RECT {
    public int Left, Top, Right, Bottom;
  }

  [StructLayout(LayoutKind.Sequential, CharSet = CharSet.Unicode)]
  private struct MONITORINFOEXW {
    public int cbSize;
    public RECT rcMonitor;
    public RECT rcWork;
    public uint dwFlags;
    [MarshalAs(UnmanagedType.ByValTStr, SizeConst = 32)]
    public string szDevice;
  }

  [StructLayout(LayoutKind.Sequential, CharSet = CharSet.Unicode)]
  private struct DEVMODEW {
    [MarshalAs(UnmanagedType.ByValTStr, SizeConst = 32)]
    public string dmDeviceName;
    public ushort dmSpecVersion;
    public ushort dmDriverVersion;
    public ushort dmSize;
    public ushort dmDriverExtra;
    public uint dmFields;
    public int dmPositionX;
    public int dmPositionY;
    public uint dmDisplayOrientation;
    public uint dmDisplayFixedOutput;
    public short dmColor;
    public short dmDuplex;
    public short dmYResolution;
    public short dmTTOption;
    public short dmCollate;
    [MarshalAs(UnmanagedType.ByValTStr, SizeConst = 32)]
    public string dmFormName;
    public ushort dmLogPixels;
    public uint dmBitsPerPel;
    public uint dmPelsWidth;
    public uint dmPelsHeight;
    public uint dmDisplayFlags;
    public uint dmDisplayFrequency;
    public uint dmICMMethod;
    public uint dmICMIntent;
    public uint dmMediaType;
    public uint dmDitherType;
    public uint dmReserved1;
    public uint dmReserved2;
    public uint dmPanningWidth;
    public uint dmPanningHeight;
  }

  [DllImport("user32.dll")]
  private static extern bool EnumDisplayMonitors(IntPtr hdc, IntPtr lprcClip, MonitorEnumProc lpfnEnum, IntPtr dwData);

  [DllImport("user32.dll", CharSet = CharSet.Unicode)]
  private static extern bool GetMonitorInfoW(IntPtr hMonitor, ref MONITORINFOEXW lpmi);

  [DllImport("user32.dll", CharSet = CharSet.Unicode)]
  private static extern bool EnumDisplaySettingsW(string lpszDeviceName, int iModeNum, ref DEVMODEW lpDevMode);

  [DllImport("user32.dll", CharSet = CharSet.Unicode)]
  private static extern int ChangeDisplaySettingsExW(string lpszDeviceName, ref DEVMODEW lpDevMode, IntPtr hwnd, uint dwflags, IntPtr lParam);

  [DllImport("user32.dll")]
  private static extern bool GetWindowRect(IntPtr hWnd, out RECT lpRect);

  [DllImport("user32.dll")]
  private static extern uint GetWindowThreadProcessId(IntPtr hWnd, out uint lpdwProcessId);

  [DllImport("user32.dll")]
  private static extern bool IsWindow(IntPtr hWnd);

  [DllImport("user32.dll")]
  private static extern IntPtr GetAncestor(IntPtr hWnd, uint flags);
  private const uint GA_ROOT = 2;

  [DllImport("user32.dll")]
  private static extern bool IsWindowVisible(IntPtr hWnd);

  [DllImport("user32.dll")]
  private static extern bool IsIconic(IntPtr hWnd);

  [DllImport("user32.dll")]
  private static extern bool IsZoomed(IntPtr hWnd);

  [DllImport("user32.dll")]
  private static extern bool ShowWindow(IntPtr hWnd, int nCmdShow);

  [DllImport("user32.dll")]
  private static extern bool SetWindowPos(IntPtr hWnd, IntPtr hWndInsertAfter, int X, int Y, int cx, int cy, uint uFlags);

  private static readonly object stateGate = new object();
  private static readonly Dictionary<IntPtr, SavedWindowPlacement> relocatedWindows = new Dictionary<IntPtr, SavedWindowPlacement>();
  private static ParsecVddClient vddClient;
  private static bool active;
  private static bool autoReturn = true;
  private static string sourceKind;
  private static string activeDeviceName;
  private static int driverIndex = -1;
  private static Rectangle activeBounds;
  private static Rectangle activeWorkArea;

  public static bool IsDriverInstalled() {
    try {
      return !string.IsNullOrEmpty(ParsecVddClient.FindDevicePath());
    } catch {
      return false;
    }
  }

  public static LiveMonitor[] EnumerateMonitors() {
    List<LiveMonitor> result = new List<LiveMonitor>();
    EnumDisplayMonitors(IntPtr.Zero, IntPtr.Zero, delegate(IntPtr hMonitor, IntPtr hdc, IntPtr rectPtr, IntPtr data) {
      MONITORINFOEXW info = new MONITORINFOEXW();
      info.cbSize = Marshal.SizeOf(typeof(MONITORINFOEXW));
      if (GetMonitorInfoW(hMonitor, ref info)) {
        Rectangle bounds = Rectangle.FromLTRB(info.rcMonitor.Left, info.rcMonitor.Top, info.rcMonitor.Right, info.rcMonitor.Bottom);
        Rectangle work = Rectangle.FromLTRB(info.rcWork.Left, info.rcWork.Top, info.rcWork.Right, info.rcWork.Bottom);
        if (bounds.Width > 0 && bounds.Height > 0) {
          LiveMonitor item = new LiveMonitor();
          item.DeviceName = info.szDevice;
          item.Primary = (info.dwFlags & 1u) != 0u;
          item.Bounds = bounds;
          item.WorkArea = work.Width > 0 && work.Height > 0 ? work : bounds;
          result.Add(item);
        }
      }
      return true;
    }, IntPtr.Zero);
    return result.ToArray();
  }

  private static LiveMonitor FindMonitorByDevice(LiveMonitor[] monitors, string deviceName) {
    foreach (LiveMonitor mon in monitors) {
      if (string.Equals(mon.DeviceName, deviceName, StringComparison.OrdinalIgnoreCase)) return mon;
    }
    return null;
  }

  private static void ConfigureDisplayGeometry(string deviceName, int width, int height, Rectangle primaryBounds) {
    DEVMODEW dm = new DEVMODEW();
    dm.dmSize = (ushort)Marshal.SizeOf(typeof(DEVMODEW));
    if (!EnumDisplaySettingsW(deviceName, -1, ref dm)) return;
    int targetX = primaryBounds.Right;
    int targetY = Math.Max(0, primaryBounds.Bottom - 48);
    dm.dmFields = DM_POSITION | DM_PELSWIDTH | DM_PELSHEIGHT;
    dm.dmPositionX = targetX;
    dm.dmPositionY = targetY;
    dm.dmPelsWidth = (uint)width;
    dm.dmPelsHeight = (uint)height;
    int rc = ChangeDisplaySettingsExW(deviceName, ref dm, IntPtr.Zero, 0u, IntPtr.Zero);
    if (rc != 0) {
      dm = new DEVMODEW();
      dm.dmSize = (ushort)Marshal.SizeOf(typeof(DEVMODEW));
      if (!EnumDisplaySettingsW(deviceName, -1, ref dm)) return;
      dm.dmFields = DM_POSITION;
      dm.dmPositionX = targetX;
      dm.dmPositionY = targetY;
      ChangeDisplaySettingsExW(deviceName, ref dm, IntPtr.Zero, 0u, IntPtr.Zero);
    }
  }

  public static void SetAutoReturn(bool enabled) {
    lock (stateGate) { autoReturn = enabled; }
  }

  public static object Activate(int targetWidth, int targetHeight, bool autoReturnOnStop) {
    Cleanup();
    lock (stateGate) {
      autoReturn = autoReturnOnStop;
      LiveMonitor[] existing = EnumerateMonitors();
      LiveMonitor primary = null;
      LiveMonitor secondary = null;
      HashSet<string> beforeNames = new HashSet<string>(StringComparer.OrdinalIgnoreCase);
      foreach (LiveMonitor m in existing) {
        beforeNames.Add(m.DeviceName ?? "");
        if (m.Primary && primary == null) primary = m;
        else if (!m.Primary && secondary == null) secondary = m;
      }

      if (secondary != null) {
        active = true;
        sourceKind = "secondary_monitor";
        driverIndex = -1;
        activeDeviceName = secondary.DeviceName;
        activeBounds = secondary.Bounds;
        activeWorkArea = secondary.WorkArea;
        return BuildStateObject();
      }

      if (!IsDriverInstalled()) {
        throw new Exception("VIRTUAL_DISPLAY_DRIVER_MISSING");
      }

      var originalPaths = existing.Length == 1 && primary != null ? ParsecCloneTopology.Read() : null;
      ParsecVddClient client = new ParsecVddClient();
      try {
        client.Open();
        int idx = client.AddDisplay();
        LiveMonitor attached = null;
        bool requestedExtend = false;
        for (int attempt = 0; attempt < (requestedExtend ? 85 : 45); attempt++) {
          Thread.Sleep(100);
          LiveMonitor[] current = EnumerateMonitors();
          foreach (LiveMonitor candidate in current) {
            if (!candidate.Primary && !beforeNames.Contains(candidate.DeviceName ?? "")) {
              attached = candidate;
              break;
            }
          }
          if (attached != null) break;
          if (!requestedExtend && originalPaths != null && attempt >= 4 && attempt % 4 == 0) {
            requestedExtend = ParsecCloneTopology.TryExtend(originalPaths);
          }
        }
        if (attached == null) {
          throw new Exception(requestedExtend ? "VIRTUAL_DISPLAY_EXTEND_FAILED" : "VIRTUAL_DISPLAY_SETUP_FAILED");
        }
        Rectangle primaryBounds = primary != null ? primary.Bounds : new Rectangle(0, 0, 1920, 1080);
        ConfigureDisplayGeometry(attached.DeviceName, targetWidth, targetHeight, primaryBounds);
        Thread.Sleep(250);
        LiveMonitor refreshed = FindMonitorByDevice(EnumerateMonitors(), attached.DeviceName);
        if (refreshed == null || refreshed.Primary) throw new Exception("VIRTUAL_DISPLAY_SETUP_FAILED");
        LiveMonitor finalMon = refreshed;
        vddClient = client;
        active = true;
        sourceKind = "virtual_driver";
        driverIndex = idx;
        activeDeviceName = finalMon.DeviceName;
        activeBounds = finalMon.Bounds;
        activeWorkArea = finalMon.WorkArea;
        return BuildStateObject();
      } catch {
        try { client.Dispose(); } catch {}
        throw;
      }
    }
  }

  public static object GetState() {
    lock (stateGate) {
      return active ? BuildStateObject() : null;
    }
  }

  // A packaged app may reparent its original top-level HWND into an ApplicationFrameWindow.
  private static bool IsTrackedRoot(IntPtr hwnd, SavedWindowPlacement saved) {
    uint owner;
    return IsWindow(hwnd) && GetAncestor(hwnd, GA_ROOT) == hwnd &&
      GetWindowThreadProcessId(hwnd, out owner) != 0 && owner == saved.ProcessId &&
      (saved.HiddenTrayIdentity == null || saved.HiddenTrayIdentity(hwnd));
  }

  public static int GetRelocatedCount() {
    lock (stateGate) {
      // Packaged applications can replace their splash HWND with a new top-level window.
      foreach (IntPtr hwnd in new List<IntPtr>(relocatedWindows.Keys)) {
        if (!IsTrackedRoot(hwnd, relocatedWindows[hwnd]))
          relocatedWindows.Remove(hwnd);
      }
      return relocatedWindows.Count;
    }
  }

  public sealed class VirtualDisplayRect {
    public int x;
    public int y;
    public int width;
    public int height;
  }

  public sealed class VirtualDisplayState {
    public bool active;
    public string source;
    public string deviceName;
    public int driverIndex;
    public VirtualDisplayRect bounds;
    public VirtualDisplayRect workArea;
    public int relocatedWindowCount;
  }

  private static VirtualDisplayState BuildStateObject() {
    VirtualDisplayRect b = new VirtualDisplayRect();
    b.x = activeBounds.X;
    b.y = activeBounds.Y;
    b.width = activeBounds.Width;
    b.height = activeBounds.Height;
    VirtualDisplayRect w = new VirtualDisplayRect();
    w.x = activeWorkArea.X;
    w.y = activeWorkArea.Y;
    w.width = activeWorkArea.Width;
    w.height = activeWorkArea.Height;
    VirtualDisplayState state = new VirtualDisplayState();
    state.active = active;
    state.source = sourceKind;
    state.deviceName = activeDeviceName;
    state.driverIndex = driverIndex;
    state.bounds = b;
    state.workArea = w;
    state.relocatedWindowCount = relocatedWindows.Count;
    return state;
  }

  [StructLayout(LayoutKind.Sequential)]
  private struct StartupInfo {
    public int size;
    public IntPtr reserved, desktop, title;
    public int x, y, width, height, xChars, yChars, fill, flags;
    public short show, reservedLength;
    public IntPtr reservedPointer, stdinHandle, stdoutHandle, stderrHandle;
  }

  [StructLayout(LayoutKind.Sequential)]
  private struct ProcessInfo {
    public IntPtr process, thread;
    public uint pid, tid;
  }

  [DllImport("kernel32.dll", CharSet = CharSet.Unicode, SetLastError = true)]
  private static extern bool CreateProcessW(string application, IntPtr commandLine, IntPtr processAttributes,
    IntPtr threadAttributes, bool inheritHandles, uint creationFlags, IntPtr environment, string currentDirectory,
    ref StartupInfo startup, out ProcessInfo info);

  [DllImport("kernel32.dll")]
  private static extern bool CloseHandle(IntPtr handle);

  private static bool IsLaunchDisplayCurrent() {
    LiveMonitor screen = active ? FindMonitorByDevice(EnumerateMonitors(), activeDeviceName) : null;
    if (screen == null || screen.Primary || screen.Bounds != activeBounds) return false;
    // Shell app bars can reserve space after the virtual display has attached.
    Rectangle work = screen.WorkArea;
    if (work.Width <= 24 || work.Height <= 24 || !activeBounds.Contains(work)) return false;
    activeWorkArea = work;
    return true;
  }

  public static void CheckLaunchDisplay() {
    lock (stateGate) {
      if (!IsLaunchDisplayCurrent()) throw new Exception("VIRTUAL_DISPLAY_SETUP_FAILED");
    }
  }

  // Supply positioning hints only to the selected executable, never to a shell.
  public static uint LaunchOnDisplay(string executable) {
    lock (stateGate) {
      if (!IsLaunchDisplayCurrent()) throw new Exception("VIRTUAL_DISPLAY_SETUP_FAILED");
      StartupInfo start = new StartupInfo();
      start.size = Marshal.SizeOf(typeof(StartupInfo));
      start.flags = 0x0001 | 0x0004; // STARTF_USESHOWWINDOW | STARTF_USEPOSITION
      start.show = 4; // SW_SHOWNOACTIVATE
      start.x = activeWorkArea.Left + 12;
      start.y = activeWorkArea.Top + 12;
      ProcessInfo info;
      if (!CreateProcessW(executable, IntPtr.Zero, IntPtr.Zero, IntPtr.Zero, false, 0x08000000,
        IntPtr.Zero, System.IO.Path.GetDirectoryName(executable), ref start, out info)) throw new Exception("BACKGROUND_LAUNCH_FAILED");
      CloseHandle(info.thread);
      CloseHandle(info.process);
      return info.pid;
    }
  }

  public static bool PlaceNewWindow(IntPtr hwnd, uint processId) {
    lock (stateGate) {
      uint owner;
      LiveMonitor screen = active ? FindMonitorByDevice(EnumerateMonitors(), activeDeviceName) : null;
      RECT r;
      if (screen == null || screen.Primary || screen.Bounds != activeBounds || !IsWindowVisible(hwnd)
          || GetWindowThreadProcessId(hwnd, out owner) == 0 || owner != processId || IsIconic(hwnd)
          || !GetWindowRect(hwnd, out r)) return false;
      if (!activeBounds.Contains(Rectangle.FromLTRB(r.Left, r.Top, r.Right, r.Bottom))) {
        if (IsZoomed(hwnd)) return false;
        int width = Math.Min(r.Right - r.Left, activeWorkArea.Width - 24);
        int height = Math.Min(r.Bottom - r.Top, activeWorkArea.Height - 24);
        if (width <= 0 || height <= 0 || !SetWindowPos(hwnd, IntPtr.Zero, activeWorkArea.Left + 12,
          activeWorkArea.Top + 12, width, height, SWP_NOZORDER | SWP_NOACTIVATE)) return false;
      }
      RECT actual;
      if (!GetWindowRect(hwnd, out actual) || !activeBounds.Contains(Rectangle.FromLTRB(actual.Left, actual.Top, actual.Right, actual.Bottom))) return false;
      relocatedWindows[hwnd] = new SavedWindowPlacement {
        Bounds = new Rectangle(0, 0, actual.Right - actual.Left, actual.Bottom - actual.Top), ProcessId = owner
      };
      return true;
    }
  }

  private static bool TryReadBounds(IntPtr hwnd, out Rectangle bounds) {
    RECT rect;
    if (GetWindowRect(hwnd, out rect)) {
      bounds = Rectangle.FromLTRB(rect.Left, rect.Top, rect.Right, rect.Bottom);
      return bounds.Width > 0 && bounds.Height > 0;
    }
    bounds = Rectangle.Empty;
    return false;
  }

  private static bool SetLaunchBounds(IntPtr hwnd, Rectangle bounds) {
    return SetWindowPos(hwnd, IntPtr.Zero, bounds.Left, bounds.Top, bounds.Width, bounds.Height,
      SWP_NOZORDER | SWP_NOACTIVATE);
  }

  private static Rectangle FitLaunchBounds(Rectangle original) {
    int width = Math.Min(original.Width, activeWorkArea.Width - 24);
    int height = Math.Min(original.Height, activeWorkArea.Height - 24);
    if (width <= 0 || height <= 0) return Rectangle.Empty;
    return new Rectangle(activeWorkArea.Left + (activeWorkArea.Width - width)/2,
      activeWorkArea.Top + (activeWorkArea.Height - height)/2, width, height);
  }

  public static bool PrepositionTrayWindow(IntPtr hwnd, Func<IntPtr,bool> verifyIdentity, Func<IntPtr,bool> verifyHidden) {
    lock (stateGate) {
      Rectangle original;
      if (!IsLaunchDisplayCurrent() || !verifyHidden(hwnd) || IsWindowVisible(hwnd) ||
          !TryReadBounds(hwnd, out original)) return false;
      if (relocatedWindows.ContainsKey(hwnd)) return false;
      Rectangle target = FitLaunchBounds(original);
      uint pid, owner;
      uint thread = GetWindowThreadProcessId(hwnd, out pid);
      if (target.IsEmpty || thread == 0 || !verifyHidden(hwnd) || !IsLaunchDisplayCurrent() ||
          GetWindowThreadProcessId(hwnd, out owner) != thread || owner != pid || IsWindowVisible(hwnd)) return false;

      // Setting position never requests visibility, including if the application starts showing itself.
      if (!activeBounds.Contains(original) && !SetLaunchBounds(hwnd, target)) return false;
      relocatedWindows[hwnd] = new SavedWindowPlacement {
        Bounds = original, ProcessId = pid, HiddenTrayIdentity = verifyIdentity
      };
      Rectangle actual;
      if (IsLaunchDisplayCurrent() && verifyHidden(hwnd) && !IsWindowVisible(hwnd) &&
          TryReadBounds(hwnd, out actual) && activeBounds.Contains(actual)) return true;
      RollBackHiddenTrayWindow(hwnd);
      return false;
    }
  }

  public static void RollBackHiddenTrayWindow(IntPtr hwnd) {
    lock (stateGate) {
      SavedWindowPlacement saved;
      if (!relocatedWindows.TryGetValue(hwnd, out saved) || saved.HiddenTrayIdentity == null) return;
      if (IsWindowVisible(hwnd)) return;
      RestoreHiddenTrayWindow(hwnd, saved);
      relocatedWindows.Remove(hwnd);
    }
  }

  private static bool RestoreHiddenTrayWindow(IntPtr hwnd, SavedWindowPlacement saved) {
    if (!saved.HiddenTrayIdentity(hwnd) || IsWindowVisible(hwnd) || IsIconic(hwnd) || IsZoomed(hwnd)) return false;
    return SetLaunchBounds(hwnd, saved.Bounds);
  }

  public static bool PlaceVisibleLaunchWindow(IntPtr hwnd, Func<IntPtr,bool> verifyIdentity, uint positionedPid, bool newPackagedWindow, out bool moved) {
    lock (stateGate) {
      moved = false;
      Rectangle original;
      uint pid, owner;
      uint thread = GetWindowThreadProcessId(hwnd, out pid);
      if (thread == 0 || GetAncestor(hwnd, GA_ROOT) != hwnd || !IsLaunchDisplayCurrent() || !verifyIdentity(hwnd) ||
          !IsWindowVisible(hwnd) || IsIconic(hwnd) || !TryReadBounds(hwnd, out original)) return false;

      moved = !activeBounds.Contains(original);
      if (moved) {
        Rectangle target = FitLaunchBounds(original);
        if (target.IsEmpty || IsZoomed(hwnd) || !verifyIdentity(hwnd) || !IsLaunchDisplayCurrent() ||
            GetWindowThreadProcessId(hwnd, out owner) != thread || owner != pid ||
            !IsWindowVisible(hwnd) || IsIconic(hwnd) || !SetLaunchBounds(hwnd, target)) return false;
      }
      Rectangle actual;
      if (!IsLaunchDisplayCurrent() || !verifyIdentity(hwnd) || !IsWindowVisible(hwnd) || IsIconic(hwnd) ||
          GetWindowThreadProcessId(hwnd, out owner) != thread || owner != pid ||
          !TryReadBounds(hwnd, out actual) || !activeBounds.Contains(actual)) return false;
      // AppsFolder launches through Explorer. Its PID is not the verified new frame's PID.
      if ((moved || pid == positionedPid || newPackagedWindow) && !relocatedWindows.ContainsKey(hwnd)) {
        Rectangle saved = moved ? original : new Rectangle(0, 0, actual.Width, actual.Height);
        relocatedWindows[hwnd] = new SavedWindowPlacement { Bounds = saved, ProcessId = pid };
      }
      return true;
    }
  }

  public static bool IsOnAiDisplay(IntPtr hwnd) {
    lock (stateGate) {
      RECT r;
      return active && IsWindowVisible(hwnd) && !IsIconic(hwnd) && GetWindowRect(hwnd, out r)
        && activeBounds.Contains(r.Left + (r.Right-r.Left)/2, r.Top + (r.Bottom-r.Top)/2);
    }
  }

  public static bool EnsureWindowOnAiDisplay(IntPtr hwnd, uint excludedPid) {
    lock (stateGate) {
      if (!active || hwnd == IntPtr.Zero || !IsWindow(hwnd) || !IsWindowVisible(hwnd)) return false;
      uint pid;
      GetWindowThreadProcessId(hwnd, out pid);
      if (excludedPid != 0 && pid == excludedPid) return false;
      RECT rect;
      if (!GetWindowRect(hwnd, out rect)) return false;
      int w = rect.Right - rect.Left;
      int h = rect.Bottom - rect.Top;
      if (w <= 0 || h <= 0) return false;
      int cx = rect.Left + w / 2;
      int cy = rect.Top + h / 2;
      if (activeBounds.Contains(cx, cy)) return false;

      if (!relocatedWindows.ContainsKey(hwnd)) {
        SavedWindowPlacement saved = new SavedWindowPlacement();
        saved.ProcessId = pid;
        saved.Bounds = new Rectangle(rect.Left, rect.Top, w, h);
        saved.WasMaximized = IsZoomed(hwnd);
        relocatedWindows[hwnd] = saved;
      }
      if (IsZoomed(hwnd) || IsIconic(hwnd)) {
        ShowWindow(hwnd, 9); // SW_RESTORE
        GetWindowRect(hwnd, out rect);
        w = Math.Max(120, rect.Right - rect.Left);
        h = Math.Max(120, rect.Bottom - rect.Top);
      }
      int maxW = Math.Max(200, activeWorkArea.Width - 24);
      int maxH = Math.Max(200, activeWorkArea.Height - 24);
      int nextW = Math.Min(w, maxW);
      int nextH = Math.Min(h, maxH);
      int nextX = activeWorkArea.Left + Math.Max(12, (activeWorkArea.Width - nextW) / 2);
      int nextY = activeWorkArea.Top + Math.Max(12, (activeWorkArea.Height - nextH) / 2);
      SetWindowPos(hwnd, IntPtr.Zero, nextX, nextY, nextW, nextH, SWP_NOZORDER | SWP_NOACTIVATE | SWP_SHOWWINDOW);
      return true;
    }
  }

  public static int ReturnAllWindows() {
    lock (stateGate) {
      if (relocatedWindows.Count == 0) return 0;
      LiveMonitor primary = null;
      foreach (LiveMonitor mon in EnumerateMonitors()) {
        if (mon.Primary) { primary = mon; break; }
      }
      Rectangle safeWork = primary != null ? primary.WorkArea : new Rectangle(0, 0, 1280, 720);
      int restored = 0;
      List<IntPtr> handles = new List<IntPtr>(relocatedWindows.Keys);
      foreach (IntPtr hwnd in handles) {
        SavedWindowPlacement saved = relocatedWindows[hwnd];
        if (!IsTrackedRoot(hwnd, saved)) continue;
        if (saved.HiddenTrayIdentity != null) {
          if (RestoreHiddenTrayWindow(hwnd, saved)) restored++;
          continue;
        }
        bool visible = IsWindowVisible(hwnd);
        if (visible && IsZoomed(hwnd)) ShowWindow(hwnd, 9);
        int w = Math.Max(120, Math.Min(saved.Bounds.Width, safeWork.Width));
        int h = Math.Max(120, Math.Min(saved.Bounds.Height, safeWork.Height));
        int x = Math.Max(safeWork.Left, Math.Min(safeWork.Right - w, saved.Bounds.X));
        int y = Math.Max(safeWork.Top, Math.Min(safeWork.Bottom - h, saved.Bounds.Y));
        SetWindowPos(hwnd, IntPtr.Zero, x, y, w, h, SWP_NOZORDER | SWP_NOACTIVATE);
        if (visible && saved.WasMaximized && IsWindowVisible(hwnd)) ShowWindow(hwnd, 3);
        restored++;
      }
      relocatedWindows.Clear();
      return restored;
    }
  }

  public static void Cleanup() {
    lock (stateGate) {
      if (autoReturn) {
        try { ReturnAllWindows(); } catch {}
      } else {
        foreach (KeyValuePair<IntPtr, SavedWindowPlacement> window in relocatedWindows) {
          if (window.Value.HiddenTrayIdentity != null) RestoreHiddenTrayWindow(window.Key, window.Value);
        }
        relocatedWindows.Clear();
      }
      ParsecVddClient client = vddClient;
      vddClient = null;
      if (client != null) {
        try { client.Dispose(); } catch {}
      }
      active = false;
      sourceKind = null;
      activeDeviceName = null;
      driverIndex = -1;
      activeBounds = Rectangle.Empty;
      activeWorkArea = Rectangle.Empty;
    }
  }
}
