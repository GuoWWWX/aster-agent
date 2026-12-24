import { beforeEach, describe, expect, it, vi } from "vitest";

import { IPC_CHANNELS, DEFAULT_MODEL_CATALOG, DEFAULT_COMPUTER_USE_CONFIGURATION } from "@agent/protocol";

const electronMocks = vi.hoisted(() => ({
  invoke: vi.fn(),
  on: vi.fn(),
  removeListener: vi.fn(),
  send: vi.fn(),
}));

vi.mock("electron", () => ({
  ipcRenderer: electronMocks,
}));

import { createDesktopBridge } from "./api.js";

describe("Desktop preload bridge", () => {
  it("sends computer settings and their grant snapshot as one scoped IPC payload", async () => {
    const bridge = createDesktopBridge();
    await bridge.saveComputerUseConfiguration(DEFAULT_COMPUTER_USE_CONFIGURATION, []);
    expect(electronMocks.invoke).toHaveBeenLastCalledWith(IPC_CHANNELS.computerUseSaveConfiguration, { configuration: DEFAULT_COMPUTER_USE_CONFIGURATION, baselineApplications: [] });
    await bridge.getComputerUseApplicationIcons();
    expect(electronMocks.invoke).toHaveBeenLastCalledWith(IPC_CHANNELS.computerUseGetApplicationIcons);
    const listInput = { conversationId: "00000000-0000-4000-8000-000000000001" };
    await bridge.listComputerUseAccessRequests(listInput);
    expect(electronMocks.invoke).toHaveBeenLastCalledWith(IPC_CHANNELS.computerUseListAccessRequests, listInput);
    const respondInput = { requestId: "00000000-0000-4000-8000-000000000002", decision: "session" as const };
    await bridge.respondComputerUseAccessRequest(respondInput);
    expect(electronMocks.invoke).toHaveBeenLastCalledWith(IPC_CHANNELS.computerUseRespondAccessRequest, respondInput);
    const frame = { conversationIds: [listInput.conversationId], full: false };
    await bridge.getDisplayFrame(frame);
    expect(electronMocks.invoke).toHaveBeenLastCalledWith(IPC_CHANNELS.computerUseDisplayFrame, frame);
    await bridge.openComputerUsePreview();
    expect(electronMocks.invoke).toHaveBeenLastCalledWith(IPC_CHANNELS.computerUseOpenPreview);
    await bridge.returnComputerUseWindows();
    expect(electronMocks.invoke).toHaveBeenLastCalledWith(IPC_CHANNELS.computerUseReturnWindows);
    await bridge.installComputerUseVirtualDisplayDriver();
    expect(electronMocks.invoke).toHaveBeenLastCalledWith(IPC_CHANNELS.computerUseInstallVirtualDisplayDriver);
  });
  it("opens the actual group coordination conversation through the scoped bridge", async () => {
    const input = { teamInstanceId: "00000000-0000-4000-8000-000000000001", agentId: "default-agent" };
    await createDesktopBridge().getTeamChatCoordinationConversation(input);
    expect(electronMocks.invoke).toHaveBeenCalledWith(IPC_CHANNELS.teamChatCoordinationConversation, input);
  });
  it("pauses a group through its own scoped channel", async () => {
    const input = { teamInstanceId: "00000000-0000-4000-8000-000000000001" };
    await createDesktopBridge().pauseTeamChat(input);
    expect(electronMocks.invoke).toHaveBeenCalledWith(IPC_CHANNELS.teamChatPause, input);
  });
  it("sends model catalog updates through their dedicated IPC channel", async () => {
    await createDesktopBridge().saveModelCatalog(DEFAULT_MODEL_CATALOG);
    expect(electronMocks.invoke).toHaveBeenCalledWith(IPC_CHANNELS.modelSaveCatalog, DEFAULT_MODEL_CATALOG);
  });
  it("keeps browser path, password listing and explicit reveal requests separate", async () => {
    const bridge = createDesktopBridge();
    await bridge.getBrowserDefaultDownloadDirectory();
    await bridge.getBrowserSavedPasswords();
    const input = { origin: "https://example.test" };
    await bridge.revealBrowserPassword(input);
    expect(electronMocks.invoke).toHaveBeenCalledWith(IPC_CHANNELS.browserGetDefaultDownloadDirectory);
    expect(electronMocks.invoke).toHaveBeenCalledWith(IPC_CHANNELS.browserGetSavedPasswords);
    expect(electronMocks.invoke).toHaveBeenCalledWith(IPC_CHANNELS.browserRevealPassword, input);
  });
  it("requests the browser download directory through its dedicated channel", async () => {
    await createDesktopBridge().chooseBrowserDownloadDirectory();
    expect(electronMocks.invoke).toHaveBeenCalledWith(IPC_CHANNELS.browserChooseDownloadDirectory);
  });
  it("routes reversible conversation deletion and restoration through separate IPC channels", async () => {
    const input = { conversationId: "00000000-0000-4000-8000-000000000001" };
    const bridge = createDesktopBridge();
    await bridge.deleteConversationUndoable(input);
    await bridge.restoreDeletedConversation(input);
    expect(electronMocks.invoke).toHaveBeenCalledWith(IPC_CHANNELS.conversationDeleteUndoable, input);
    expect(electronMocks.invoke).toHaveBeenCalledWith(IPC_CHANNELS.conversationRestoreDeleted, input);
  });
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it("sends managed browser bounds without waiting for an invoke round trip", async () => {
    const bridge = createDesktopBridge();
    const input = {
      height: 600,
      sessionId: "00000000-0000-4000-8000-000000000001",
      visible: true,
      width: 900,
      x: 400,
      y: 80,
    };

    await bridge.setManagedBrowserBounds(input);

    expect(electronMocks.send).toHaveBeenCalledWith(
      IPC_CHANNELS.managedBrowserSetBounds,
      input,
    );
    expect(electronMocks.invoke).not.toHaveBeenCalled();
  });
  it("opens project directories through the project-id-only IPC", async () => {
    const input = { projectId: "00000000-0000-4000-8000-000000000001" };
    await createDesktopBridge().openProjectDirectory(input);
    expect(electronMocks.invoke).toHaveBeenCalledWith(IPC_CHANNELS.projectOpenDirectory, input);
  });
  it("routes Office preview and plugin marketplace/template IPC channels cleanly", async () => {
    const bridge = createDesktopBridge();
    const officeInput = { path: "docs/spec.docx", projectId: "00000000-0000-4000-8000-000000000001" };
    const templateInput = { id: "custom.theme", name: "My Theme", template: "theme" as const };
    const marketplaceInput = { catalogId: "aster.theme.nord-frost" };
    const githubInput = { repository: "owner/repo" };
    const uninstallInput = { pluginId: "custom.theme" };

    await bridge.readProjectOfficePreview(officeInput);
    await bridge.revealProjectFileInFolder(officeInput);
    await bridge.openProjectFileExternal(officeInput);
    await bridge.listSystemEditors();
    const editorInput = { editorId: "vscode", line: 12, path: "docs/spec.docx", projectId: officeInput.projectId };
    await bridge.openProjectFileWithEditor(editorInput);
    await bridge.listMarketplacePlugins();
    await bridge.installMarketplacePlugin(marketplaceInput);
    await bridge.openPluginDirectory();
    await bridge.createPluginTemplate(templateInput);
    await bridge.installPluginFromGithub(githubInput);
    await bridge.uninstallPlugin(uninstallInput);

    expect(electronMocks.invoke).toHaveBeenCalledWith(IPC_CHANNELS.projectReadOfficePreview, officeInput);
    expect(electronMocks.invoke).toHaveBeenCalledWith(IPC_CHANNELS.projectRevealFileInFolder, officeInput);
    expect(electronMocks.invoke).toHaveBeenCalledWith(IPC_CHANNELS.projectOpenFileExternal, officeInput);
    expect(electronMocks.invoke).toHaveBeenCalledWith(IPC_CHANNELS.projectListSystemEditors);
    expect(electronMocks.invoke).toHaveBeenCalledWith(IPC_CHANNELS.projectOpenFileWithEditor, editorInput);
    expect(electronMocks.invoke).toHaveBeenCalledWith(IPC_CHANNELS.pluginListMarketplace);
    expect(electronMocks.invoke).toHaveBeenCalledWith(IPC_CHANNELS.pluginInstallMarketplace, marketplaceInput);
    expect(electronMocks.invoke).toHaveBeenCalledWith(IPC_CHANNELS.pluginOpenDirectory);
    expect(electronMocks.invoke).toHaveBeenCalledWith(IPC_CHANNELS.pluginCreateTemplate, templateInput);
    expect(electronMocks.invoke).toHaveBeenCalledWith(IPC_CHANNELS.pluginInstallFromGithub, githubInput);
    expect(electronMocks.invoke).toHaveBeenCalledWith(IPC_CHANNELS.pluginUninstall, uninstallInput);
  });

  it("forwards immediate window theme appearance sync via invoke", async () => {
    const input = {
      backgroundColor: "#161618",
      hasWallpaper: false,
      isDark: true,
      symbolColor: "#a1a1aa",
      titlebarColor: "#121214",
    };
    await createDesktopBridge().syncWindowThemeAppearance(input);
    expect(electronMocks.invoke).toHaveBeenCalledWith(IPC_CHANNELS.windowSyncThemeAppearance, input);
  });
});
