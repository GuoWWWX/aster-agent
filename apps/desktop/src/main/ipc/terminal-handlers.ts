import {
  IPC_CHANNELS,
  terminalConfigurationIpcArgumentsSchema,
  terminalConfigurationSchema,
  terminalSessionOpenIpcArgumentsSchema,
  terminalSessionOutputIpcArgumentsSchema,
  terminalSessionOutputSchema,
  terminalSessionReferenceIpcArgumentsSchema,
  terminalSessionResizeIpcArgumentsSchema,
  terminalSessionSchema,
  terminalSessionWriteIpcArgumentsSchema,
  workspaceTerminalTabOpenedIpcArgumentsSchema,
  voidIpcResponseSchema,
} from "@agent/protocol";
import {
  getTrustedWindow,
  parseNoArguments,
  type IpcHandlerRegistrationContext,
} from "./ipc-handler-context.js";
import { TerminalSessionUnavailableError } from "../tools/terminal-session-controller.js";
import type { MainIpcDependencies } from "./main-ipc-dependencies.js";

export function registerTerminalSettingsHandlers(
  { ipcMain, getMainWindow }: IpcHandlerRegistrationContext,
  { terminalConfiguration }: Pick<MainIpcDependencies, "terminalConfiguration">,
): void {
  ipcMain.handle(
    IPC_CHANNELS.terminalGetConfiguration,
    (event, ...args: unknown[]) => {
      getTrustedWindow(event, getMainWindow);
      parseNoArguments(args);
      return terminalConfigurationSchema.parse(
        terminalConfiguration.getConfiguration(),
      );
    },
  );

  ipcMain.handle(
    IPC_CHANNELS.terminalSaveConfiguration,
    (event, ...args: unknown[]) => {
      getTrustedWindow(event, getMainWindow);
      const [input] = terminalConfigurationIpcArgumentsSchema.parse(args);
      return terminalConfigurationSchema.parse(
        terminalConfiguration.saveConfiguration(input),
      );
    },
  );
}

export function registerTerminalSessionHandlers(
  { ipcMain, getMainWindow }: IpcHandlerRegistrationContext,
  { terminalSessions, workspaceTerminalTabs, database, projectRegistry, agentRuntime }: Pick<MainIpcDependencies, "terminalSessions" | "workspaceTerminalTabs" | "database" | "projectRegistry" | "agentRuntime">,
): void {
  ipcMain.handle(IPC_CHANNELS.terminalSessionOpen, async (event, ...args: unknown[]) => {
    getTrustedWindow(event, getMainWindow);
    const [input] = terminalSessionOpenIpcArgumentsSchema.parse(args);
    // A new independent conversation may not have run the agent yet. Only register an existing
    // unbound conversation, never an arbitrary renderer-supplied workspace ID or filesystem path.
    if (database.hasConversation(input.projectId)) {
      const conversation = database.getConversation(input.projectId);
      if (conversation.projectId === null && conversation.workspaceRootPath === null) {
        projectRegistry.registerDefaultConversationWorkspace(conversation.id);
      }
    }
    return terminalSessionSchema.parse(await terminalSessions.open(input));
  });

  ipcMain.handle(IPC_CHANNELS.terminalSessionReadOutput, async (event, ...args: unknown[]) => {
    getTrustedWindow(event, getMainWindow);
    const [input] = terminalSessionOutputIpcArgumentsSchema.parse(args);
    try {
      // Live sessions count cursors in characters; the persisted log counts bytes, so never mix them.
      const output = terminalSessions.readOutput(input);
      return terminalSessionOutputSchema.parse({
        ...output,
        data: agentRuntime.redactTerminalSessionOutput(input.sessionId, output.data),
      });
    } catch (error) {
      if (error instanceof TerminalSessionUnavailableError) {
        const archived = await agentRuntime.readArchivedTerminalOutput(input);
        if (archived !== undefined) return terminalSessionOutputSchema.parse(archived);
      }
      throw error;
    }
  });

  ipcMain.handle(IPC_CHANNELS.terminalSessionWrite, (event, ...args: unknown[]) => {
    getTrustedWindow(event, getMainWindow);
    const [input] = terminalSessionWriteIpcArgumentsSchema.parse(args);
    terminalSessions.write(input);
    return voidIpcResponseSchema.parse(undefined);
  });

  ipcMain.handle(IPC_CHANNELS.terminalSessionResize, (event, ...args: unknown[]) => {
    getTrustedWindow(event, getMainWindow);
    const [input] = terminalSessionResizeIpcArgumentsSchema.parse(args);
    terminalSessions.resize(input);
    return voidIpcResponseSchema.parse(undefined);
  });

  ipcMain.handle(IPC_CHANNELS.terminalSessionClose, (event, ...args: unknown[]) => {
    getTrustedWindow(event, getMainWindow);
    const [input] = terminalSessionReferenceIpcArgumentsSchema.parse(args);
    agentRuntime.archiveTerminalSessionOnClose(input.sessionId);
    terminalSessions.close(input);
    return voidIpcResponseSchema.parse(undefined);
  });

  ipcMain.handle(IPC_CHANNELS.workspaceTerminalOpened, (event, ...args: unknown[]) => {
    getTrustedWindow(event, getMainWindow);
    const [input] = workspaceTerminalTabOpenedIpcArgumentsSchema.parse(args);
    workspaceTerminalTabs.confirmOpened(input);
    return voidIpcResponseSchema.parse(undefined);
  });
}
