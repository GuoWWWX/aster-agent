import type {
  ComputerUseArguments,
  ComputerUseConfiguration,
  ComputerUseDriverInstallResult,
  ComputerUsePlatform,
  ComputerUseStatus,
} from "@agent/protocol";
import type { ScreenPresentationPort } from "../windows/screen-annotation-overlay.js";
import type { VirtualDisplayPreviewPort } from "../windows/virtual-display-preview.js";
import type { ComputerApplicationPermissions } from "./computer-application-permissions.js";
import {
  normalizeComputerUsePlatform,
  type ComputerResponse,
  type DesktopComputerControlPort,
  type VirtualDisplayDriverProvider,
} from "./computer-control-port.js";
import { createWindowsParsecVddProvider } from "./virtual-display-driver.js";
import { WindowsComputerController } from "./windows-computer-controller.js";

const PLATFORM_BACKEND_META: Record<
  Exclude<ComputerUsePlatform, "win32">,
  {
    backendId: string | null;
    backendLabel: string | null;
    unsupportedMessage: string;
    setupSummary: string;
  }
> = {
  darwin: {
    backendId: "cg_virtual_display",
    backendLabel: "macOS 虚拟显示器 (CGVirtualDisplay)",
    unsupportedMessage: "当前正在接入 macOS 原生后端（AXUIElement / CGEvent / CGVirtualDisplay），暂未启用桌面控制。",
    setupSummary: "macOS 将通过内置 Swift 辅助工具调用系统 CGVirtualDisplay（无需内核驱动，需授予辅助功能与屏幕录制权限）。",
  },
  linux: {
    backendId: "linux_virtual_output",
    backendLabel: "Linux 虚拟输出 (X11/Wayland)",
    unsupportedMessage: "当前正在接入 Linux 原生后端（AT-SPI2 / xdotool / ydotool / 虚拟输出），暂未启用桌面控制。",
    setupSummary: "Linux 将通过 AT-SPI2 与虚拟显示输出创建独立副屏，可按发行版包管理器检查依赖工具。",
  },
  unsupported: {
    backendId: null,
    backendLabel: null,
    unsupportedMessage: "当前操作系统暂不支持桌面控制。",
    setupSummary: "当前操作系统暂不支持虚拟副屏扩展。",
  },
};

/**
 * Fallback backend for platforms whose native desktop-control helper is not bundled yet.
 * Future implementations:
 * - macOS (`darwin`): Swift helper (`AXUIElement` + `CGEvent` + `CGVirtualDisplay`), bundled in `mac.extraResources`.
 * - Linux (`linux`): Helper using `AT-SPI2` + `xdotool`/`ydotool` + `xrandr`/Wayland headless outputs, bundled in `linux.extraResources`.
 */
export class UnsupportedPlatformComputerController implements DesktopComputerControlPort {
  public readonly supported = false;

  public constructor(
    private readonly platform: Exclude<ComputerUsePlatform, "win32">,
    private readonly presentation: ScreenPresentationPort | null = null,
  ) {}

  public getStatus(): ComputerUseStatus {
    const meta = PLATFORM_BACKEND_META[this.platform];
    const displays = this.presentation?.listDisplays() ?? [];
    return {
      supported: this.supported,
      running: false,
      elevated: false,
      platform: this.platform,
      ...(this.presentation === null ? {} : { annotations: this.presentation.getAnnotationState() }),
      virtualDisplay: {
        active: false,
        driverInstalled: false,
        secondaryMonitorAvailable: displays.some((display) => !display.primary),
        source: null,
        displayIndex: null,
        displayId: null,
        width: null,
        height: null,
        relocatedWindowCount: 0,
        previewOpen: false,
        backendId: meta.backendId,
        backendLabel: meta.backendLabel,
        installActionLabel: null,
        setupSummary: meta.setupSummary,
        canInstallDriver: false,
      },
    };
  }

  public start(): Promise<ComputerUseStatus> {
    return Promise.reject(new Error(PLATFORM_BACKEND_META[this.platform].unsupportedMessage));
  }

  public stop(): void {
    // Nothing to tear down on unsupported platforms.
  }

  public releaseRun(): void {
    // No shared desktop input lock held on unsupported platforms.
  }

  public execute(command: ComputerUseArguments): Promise<ComputerResponse> {
    if (command.action === "status") {
      return Promise.resolve({ ok: true, value: { ...this.getStatus() } });
    }
    return Promise.resolve({ ok: false, code: "COMPUTER_USE_UNSUPPORTED" });
  }

  public openPreview(): Promise<ComputerUseStatus> {
    return Promise.resolve(this.getStatus());
  }

  public returnWindows(): Promise<ComputerUseStatus> {
    return Promise.resolve(this.getStatus());
  }

  public installVirtualDisplayDriver(): Promise<ComputerUseDriverInstallResult> {
    return Promise.resolve({
      launched: false,
      method: "unsupported",
      message: PLATFORM_BACKEND_META[this.platform].setupSummary,
    });
  }
}

export type PlatformComputerControllerOptions = {
  platform?: string;
  configuration: { getConfiguration(): ComputerUseConfiguration };
  permissions?: Pick<ComputerApplicationPermissions, "describe" | "state" | "authorize" | "grants" | "clearSession"> | null;
  presentation?: ScreenPresentationPort | null;
  preview?: VirtualDisplayPreviewPort | null;
  windowsDriverProvider?: VirtualDisplayDriverProvider;
  resolveConversationTitle?: ((conversationId: string) => string | null) | null;
};

/** Dispatches desktop-control and virtual-display management by OS platform. */
export function createPlatformComputerController(
  options: PlatformComputerControllerOptions,
): DesktopComputerControlPort {
  const normalized = normalizeComputerUsePlatform(options.platform);
  if (normalized === "win32") {
    return new WindowsComputerController(
      options.configuration,
      options.permissions ?? null,
      options.presentation ?? null,
      options.preview ?? null,
      options.windowsDriverProvider ?? createWindowsParsecVddProvider(),
      options.resolveConversationTitle ?? null,
    );
  }
  return new UnsupportedPlatformComputerController(normalized, options.presentation ?? null);
}
