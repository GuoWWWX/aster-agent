import { describe, expect, it, vi } from "vitest";
import { DEFAULT_COMPUTER_USE_CONFIGURATION } from "@agent/protocol";
import type { ScreenPresentationPort } from "../windows/screen-annotation-overlay.js";
import {
  createPlatformComputerController,
  UnsupportedPlatformComputerController,
} from "./computer-control-platform.js";
import { WindowsComputerController } from "./windows-computer-controller.js";

function createPresentationStub(hasSecondary: boolean): ScreenPresentationPort {
  return {
    listDisplays: () => [
      {
        displayIndex: 0,
        displayId: "1",
        primary: true,
        bounds: { x: 0, y: 0, width: 1920, height: 1080 },
        workArea: { x: 0, y: 0, width: 1920, height: 1040 },
        scaleFactor: 1,
      },
      ...(hasSecondary
        ? [{
            displayIndex: 1,
            displayId: "2",
            primary: false,
            bounds: { x: 1920, y: 0, width: 1920, height: 1080 },
            workArea: { x: 1920, y: 0, width: 1920, height: 1080 },
            scaleFactor: 1,
          }]
        : []),
    ],
    captureScreen: vi.fn(),
    annotateScreen: vi.fn(),
    clearAnnotations: vi.fn(() => ({ cleared: 0, visible: false })),
    getAnnotationState: vi.fn(() => ({ visible: false, count: 0, displayIndex: null })),
  };
}

describe("createPlatformComputerController", () => {
  const configuration = { getConfiguration: () => DEFAULT_COMPUTER_USE_CONFIGURATION };

  it("creates a Windows controller with an injected driver provider for win32", () => {
    const controller = createPlatformComputerController({
      platform: "win32",
      configuration,
      presentation: createPresentationStub(false),
      windowsDriverProvider: {
        platform: "win32",
        backendId: "parsec_vdd",
        backendLabel: "Parsec 虚拟副屏",
        installActionLabel: "安装虚拟屏驱动",
        missingGuidance: "missing parsec",
        readySummary: "ready parsec",
        isReady: () => true,
        invalidateCache: vi.fn(),
        install: vi.fn(),
      },
    });

    expect(controller).toBeInstanceOf(WindowsComputerController);
    expect(controller.getStatus()).toMatchObject({
      running: false,
      platform: "win32",
      virtualDisplay: {
        driverInstalled: true,
        backendId: "parsec_vdd",
        backendLabel: "Parsec 虚拟副屏",
        installActionLabel: "安装虚拟屏驱动",
        setupSummary: "ready parsec",
        canInstallDriver: true,
      },
    });
  });

  it("exposes explicit macOS capability metadata without Windows assumptions", async () => {
    const controller = createPlatformComputerController({
      platform: "darwin",
      configuration,
      presentation: createPresentationStub(true),
    });

    expect(controller).toBeInstanceOf(UnsupportedPlatformComputerController);
    expect(controller.getStatus()).toMatchObject({
      supported: false,
      running: false,
      platform: "darwin",
      virtualDisplay: {
        active: false,
        driverInstalled: false,
        secondaryMonitorAvailable: true,
        backendId: "cg_virtual_display",
        backendLabel: "macOS 虚拟显示器 (CGVirtualDisplay)",
        canInstallDriver: false,
      },
    });
    await expect(controller.start()).rejects.toThrow("macOS");
    expect(await controller.execute({ action: "status" }, new AbortController().signal)).toMatchObject({
      ok: true,
      value: { supported: false, platform: "darwin" },
    });
    expect(await controller.execute({ action: "list" }, new AbortController().signal)).toEqual({
      ok: false,
      code: "COMPUTER_USE_UNSUPPORTED",
    });
    expect(await controller.installVirtualDisplayDriver()).toMatchObject({
      launched: false,
      method: "unsupported",
    });
  });

  it("exposes explicit Linux capability metadata cleanly", async () => {
    const controller = createPlatformComputerController({
      platform: "linux",
      configuration,
    });

    expect(controller).toBeInstanceOf(UnsupportedPlatformComputerController);
    expect(controller.getStatus()).toMatchObject({
      supported: false,
      running: false,
      platform: "linux",
      virtualDisplay: {
        backendId: "linux_virtual_output",
        backendLabel: "Linux 虚拟输出 (X11/Wayland)",
        canInstallDriver: false,
      },
    });
    await expect(controller.start()).rejects.toThrow("Linux");
  });
});
