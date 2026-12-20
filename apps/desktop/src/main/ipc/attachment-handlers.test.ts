import { expect, it, vi } from "vitest";
import type { BrowserWindow, IpcMainInvokeEvent } from "electron";
import { IPC_CHANNELS } from "@agent/protocol";
import type { IpcHandler } from "./ipc-handler-context.js";
import type { MainIpcDependencies } from "./main-ipc-dependencies.js";
import { registerAttachmentHandlers } from "./attachment-handlers.js";

const native = vi.hoisted(() => ({
  fromWebContents: vi.fn(), openPath: vi.fn().mockResolvedValue(""), showItemInFolder: vi.fn(), writeText: vi.fn(),
}));
vi.mock("electron", () => ({ BrowserWindow: native, shell: native, clipboard: native, dialog: {} }));

it("only operates on an owned image selected by IDs from the main window", async () => {
  const handlers = new Map<string, IpcHandler>();
  const mainFrame = {};
  const window = { isDestroyed: () => false, webContents: { mainFrame } } as unknown as BrowserWindow;
  const event = { sender: {}, senderFrame: mainFrame } as IpcMainInvokeEvent;
  const input = { conversationId: "00000000-0000-4000-8000-000000000001", attachmentId: "00000000-0000-4000-8000-000000000002" };
  const resolveImageFile = vi.fn().mockResolvedValue("owned.png");
  registerAttachmentHandlers({
    ipcMain: { handle: (id, handler) => handlers.set(id, handler) }, getMainWindow: () => window,
  }, { attachments: { resolveImageFile } } as unknown as Pick<MainIpcDependencies, "attachments">);
  const action = handlers.get(IPC_CHANNELS.conversationImageFileAction)!;
  native.fromWebContents.mockReturnValue(null);
  await expect(action(event, { ...input, action: "open" })).rejects.toThrow();
  native.fromWebContents.mockReturnValue(window);
  await expect(action(event, { ...input, action: "open", path: "untrusted.png" })).rejects.toThrow();
  expect(resolveImageFile).not.toHaveBeenCalled();
  for (const name of ["open", "reveal", "copyPath"]) await action(event, { ...input, action: name });
  expect(resolveImageFile).toHaveBeenCalledWith(input.conversationId, input.attachmentId);
  for (const call of [native.openPath, native.showItemInFolder, native.writeText]) {
    expect(call).toHaveBeenCalledExactlyOnceWith("owned.png");
  }
});
