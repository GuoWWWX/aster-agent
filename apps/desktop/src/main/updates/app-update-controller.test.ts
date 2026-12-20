import { CancellationToken } from "builder-util-runtime";
import type { UpdateCheckResult } from "electron-updater";
import { describe, expect, it, vi } from "vitest";
import { AppUpdateController } from "./app-update-controller.js";

function available(version: string): UpdateCheckResult {
  const info = { version, files: [{ url: `Aster-${version}-x64-setup.exe`, sha512: "unused" }],
    path: `Aster-${version}-x64-setup.exe`, sha512: "unused", releaseDate: "2026-01-01" };
  return { isUpdateAvailable: true, updateInfo: info, versionInfo: info };
}

describe("AppUpdateController", () => {
  it("checks, downloads and installs only after the user requests installation", async () => {
    const engine = { checkForUpdates: vi.fn().mockResolvedValue(available("0.2.0")),
      downloadUpdate: vi.fn().mockResolvedValue(["installer.exe"]), quitAndInstall: vi.fn() };
    const controller = new AppUpdateController(engine, "unused", "0.1.0", true);
    expect((await controller.check()).status).toBe("available");
    expect(controller.download().status).toBe("downloading");
    await vi.waitFor(() => expect(controller.getState().status).toBe("downloaded"));
    expect(engine.quitAndInstall).not.toHaveBeenCalled();
    controller.install();
    expect(engine.quitAndInstall).toHaveBeenCalledExactlyOnceWith(true, true);
  });

  it("pauses an active transfer and allows checking for a newer release", async () => {
    const engine = { checkForUpdates: vi.fn().mockResolvedValueOnce(available("0.2.0")).mockResolvedValueOnce(available("0.3.0")),
      downloadUpdate: vi.fn((token: CancellationToken) => new Promise<string[]>((_resolve, reject) => token.once("cancel", () => reject(new Error("cancelled"))))),
      quitAndInstall: vi.fn() };
    const controller = new AppUpdateController(engine, "unused", "0.1.0", true);
    await controller.check();
    controller.download();
    await vi.waitFor(() => expect(engine.downloadUpdate).toHaveBeenCalledOnce());
    controller.reportProgress({ mode: "differential", transferred: 25, total: 100, bytesPerSecond: 10 });
    expect(controller.getState().progress?.transferred).toBe(25);
    expect(await controller.check()).toMatchObject({ status: "available", availableVersion: "0.3.0", progress: null });
    expect(engine.downloadUpdate.mock.calls[0]?.[0].cancelled).toBe(true);
  });

  it("retries offline checks, coalesces focus events and preserves a downloaded installer", async () => {
    vi.useFakeTimers();
    const engine = { checkForUpdates: vi.fn().mockRejectedValueOnce(new Error("offline"))
      .mockResolvedValue(available("1.0.0")), downloadUpdate: vi.fn().mockResolvedValue(["setup.exe"]), quitAndInstall: vi.fn() };
    const controller = new AppUpdateController(engine, "unused", "0.1.0-beta.3", true);
    try {
      controller.start();
      controller.checkWhenDue();
      expect(engine.checkForUpdates).not.toHaveBeenCalled();
      await vi.advanceTimersByTimeAsync(5000);
      expect(controller.getState().status).toBe("error");
      await vi.advanceTimersByTimeAsync(300_000);
      controller.checkWhenDue();
      controller.checkWhenDue();
      await controller.check();
      expect(engine.checkForUpdates).toHaveBeenCalledTimes(2);
      await vi.advanceTimersByTimeAsync(35 * 60_000);
      await vi.waitFor(() => expect(controller.getState().status).toBe("available"));
      expect(engine.checkForUpdates).toHaveBeenCalledTimes(3);
      controller.download();
      await vi.advanceTimersByTimeAsync(60 * 60_000);
      expect(engine.checkForUpdates).toHaveBeenCalledTimes(3);
      expect(controller.getState().status).toBe("downloaded");
      engine.checkForUpdates.mockRejectedValueOnce(new Error("offline"));
      expect((await controller.check()).status).toBe("downloaded");
      expect(engine.quitAndInstall).not.toHaveBeenCalled();
    } finally { await controller.dispose(); vi.useRealTimers(); }
  });

  it("does not contact the update service in unsupported or development environments", async () => {
    const engine = { checkForUpdates: vi.fn(), downloadUpdate: vi.fn(), quitAndInstall: vi.fn() };
    const controller = new AppUpdateController(engine, "unused", "0.1.0", false);
    controller.start();
    expect((await controller.check()).status).toBe("unavailable");
    expect(controller.download().status).toBe("unavailable");
    expect(engine.checkForUpdates).not.toHaveBeenCalled();
    expect(engine.downloadUpdate).not.toHaveBeenCalled();
  });
});
