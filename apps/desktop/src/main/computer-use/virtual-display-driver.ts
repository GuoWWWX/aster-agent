import { execFileSync, spawn } from "node:child_process";
import type { ComputerUseDriverInstallResult } from "@agent/protocol";
import type { VirtualDisplayDriverProvider } from "./computer-control-port.js";

const PARSEC_DRIVER_CACHE_TTL_MS = 2000;

let cachedDriverResult: { value: boolean; expiresAt: number } | null = null;

/**
 * Pure parser for `pnputil /enum-devices /class Display /connected /ids` output.
 * Matches only the official Parsec Virtual Display Adapter (`ROOT\PARSEC\VDA` / description).
 */
export function parsePnputilParsecVddOutput(stdout: string): boolean {
  const normalized = stdout.replaceAll("\r\n", "\n");
  const blocks = normalized.split(/\n\s*\n/u);
  for (const block of blocks) {
    if (block.trim().length === 0) continue;
    const isParsecBlock = /root\\parsec\\vda/iu.test(block)
      || /parsec\s+virtual\s+display/iu.test(block);
    if (!isParsecBlock) continue;
    if (/status\s*:\s*(disconnected|disabled|stopped|unknown)/iu.test(block)) continue;
    if (/状态\s*:\s*(已断开|已禁用|已停止|未知)/u.test(block)) continue;
    if (/problem\s*code/iu.test(block) && !/problem\s*code\s*:\s*0\b/iu.test(block)) continue;
    return true;
  }
  return false;
}

export function invalidateVirtualDisplayDriverCache(): void {
  cachedDriverResult = null;
}

/**
 * Checks whether the signed Parsec Virtual Display Adapter driver is installed on Windows.
 */
export function detectParsecVddInstalled(): boolean {
  if (process.platform !== "win32") return false;
  const now = Date.now();
  if (cachedDriverResult !== null && now < cachedDriverResult.expiresAt) {
    return cachedDriverResult.value;
  }
  const installed = (() => {
    try {
      const stdout = execFileSync(
        "pnputil.exe",
        ["/enum-devices", "/class", "Display", "/connected", "/ids"],
        { windowsHide: true, timeout: 3000, encoding: "utf8" },
      );
      return parsePnputilParsecVddOutput(stdout);
    } catch {
      return false;
    }
  })();
  cachedDriverResult = {
    value: installed,
    expiresAt: now + PARSEC_DRIVER_CACHE_TTL_MS,
  };
  return installed;
}

function hasWinget(): boolean {
  if (process.platform !== "win32") return false;
  try {
    execFileSync("where.exe", ["winget.exe"], {
      windowsHide: true,
      timeout: 2000,
      stdio: "ignore",
    });
    return true;
  } catch {
    return false;
  }
}

/**
 * Opens an explicit user-confirmed installation path for `Parsec.ParsecVDD`.
 * Never bypasses Windows UAC or silently installs kernel/driver software.
 */
export async function launchParsecVddInstaller(
  openExternal?: (url: string) => Promise<void>,
): Promise<ComputerUseDriverInstallResult> {
  invalidateVirtualDisplayDriverCache();
  if (process.platform !== "win32") {
    return {
      launched: false,
      method: "release_page",
      message: "仅 Windows 桌面版支持安装 Parsec 虚拟副屏驱动。",
    };
  }
  if (hasWinget()) {
    const cleanScript = [
      "Write-Host '正在通过 winget 安装 Parsec Virtual Display Driver (Parsec.ParsecVDD)...' -ForegroundColor Cyan;",
      "winget install --id Parsec.ParsecVDD -e --accept-source-agreements --accept-package-agreements;",
      "Write-Host '';",
      "Write-Host '安装完成后可返回 Aster 点击“重新检测”。' -ForegroundColor Green;",
    ].join(" ");
    const encoded = Buffer.from(cleanScript, "utf16le").toString("base64");
    const child = spawn(
      "cmd.exe",
      [
        "/c",
        "start",
        "\"安装 Parsec 虚拟副屏驱动\"",
        "powershell.exe",
        "-NoLogo",
        "-NoExit",
        "-EncodedCommand",
        encoded,
      ],
      { detached: true, stdio: "ignore", windowsHide: false },
    );
    child.unref();
    return {
      launched: true,
      method: "package_manager",
      message: "已打开安装终端，请按提示确认 Windows UAC 完成驱动安装，完成后点击“重新检测”。",
    };
  }

  if (openExternal !== undefined) {
    await openExternal("https://github.com/nomi-san/parsec-vdd/releases");
  } else {
    const { shell } = await import("electron");
    await shell.openExternal("https://github.com/nomi-san/parsec-vdd/releases");
  }
  return {
    launched: true,
    method: "release_page",
    message: "未检测到 winget，已打开 Parsec 虚拟屏驱动官方下载页。",
  };
}

/** Windows Parsec Virtual Display Driver adapter behind the OS-agnostic provider port. */
export function createWindowsParsecVddProvider(): VirtualDisplayDriverProvider {
  return {
    platform: "win32",
    backendId: "parsec_vdd",
    backendLabel: "Parsec 虚拟副屏",
    installActionLabel: "安装虚拟屏驱动",
    missingGuidance: "未检测到物理副屏或 Parsec 虚拟屏驱动（需安装驱动后启用无物理副屏隔离模式）。",
    readySummary: "Parsec 虚拟副屏驱动已就绪（启动控制时自动挂载，停止或按 Esc 自动卸载）。",
    isReady: detectParsecVddInstalled,
    invalidateCache: invalidateVirtualDisplayDriverCache,
    install: () => launchParsecVddInstaller(),
  };
}
