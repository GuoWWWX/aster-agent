import { expect, it, vi } from "vitest";
import { VirtualDisplayPreviewController } from "./virtual-display-preview.js";

const electron = vi.hoisted(() => ({
  ipcMain: { on: vi.fn(), removeListener: vi.fn() },
  desktopCapturer: { getSources: vi.fn() },
  screen: { getAllDisplays: () => [{ id: 1 }, { id: 2 }], getPrimaryDisplay: vi.fn(() => ({ id: 1 })) },
}));
vi.mock("electron", () => electron);

it("never substitutes a primary or unrelated monitor and rejects a primary switch while capturing", async () => {
  const preview = new VirtualDisplayPreviewController(vi.fn());
  const thumbnail = { isEmpty: () => false, toJPEG: vi.fn(() => Buffer.from("frame")) };
  const get = electron.desktopCapturer.getSources;
  try {
    expect(await preview.captureFrame("1", false)).toBeNull();
    expect(get).not.toHaveBeenCalled();
    get.mockResolvedValue([{ display_id: "1", thumbnail }, { display_id: "3", thumbnail }]);
    expect(await preview.captureFrame("2", true)).toBeNull();
    get.mockResolvedValue([{ display_id: "2", thumbnail }]);
    const pending = preview.captureFrame("2", true);
    electron.screen.getPrimaryDisplay.mockReturnValue({ id: 2 });
    expect(await pending).toBeNull();
    expect(thumbnail.toJPEG).not.toHaveBeenCalled();
    electron.screen.getPrimaryDisplay.mockReturnValue({ id: 1 });
    expect(await preview.captureFrame("2", true)).toBe("data:image/jpeg;base64,ZnJhbWU=");
  } finally {
    preview.dispose();
  }
});
