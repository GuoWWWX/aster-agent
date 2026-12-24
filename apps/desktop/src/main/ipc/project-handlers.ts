import { readViewerDocument } from "../plugins/office/viewer-document.js";
import { access } from "node:fs/promises";
import { dialog, shell } from "electron";
import {
  addProjectResponseSchema,
  createProjectEntryIpcArgumentsSchema,
  createProjectIpcArgumentsSchema,
  IPC_CHANNELS,
  listProjectEntriesIpcArgumentsSchema,
  openProjectFileExternalIpcArgumentsSchema,
  openProjectFileWithEditorIpcArgumentsSchema,
  pickProjectDirectoriesResponseSchema,
  projectDirectoryListingSchema,
  projectEntrySchema,
  projectFileSchema,
  projectListResponseSchema,
  officeDocumentPreviewSchema,
  projectPreviewImageSchema,
  projectReferenceIpcArgumentsSchema,
  projectSummarySchema,
  readProjectFileIpcArgumentsSchema,
  readProjectOfficePreviewIpcArgumentsSchema,
  readProjectPreviewImageIpcArgumentsSchema,
  reorderProjectsIpcArgumentsSchema,
  renameProjectIpcArgumentsSchema,
  revealProjectFileInFolderIpcArgumentsSchema,
  setProjectPinnedIpcArgumentsSchema,
  setProjectTeamsInNavigatorIpcArgumentsSchema,
  systemEditorListResponseSchema,
  updateProjectIpcArgumentsSchema,
  writeProjectFileIpcArgumentsSchema,
  voidIpcResponseSchema,
} from "@agent/protocol";
import { OfficeDocumentService } from "../plugins/office/office-document-service.js";
import {
  getTrustedWindow,
  parseNoArguments,
  type IpcHandlerRegistrationContext,
} from "./ipc-handler-context.js";
import type { MainIpcDependencies } from "./main-ipc-dependencies.js";
import { detectSystemEditors, launchSystemEditor } from "./system-editors.js";

export function registerProjectHandlers(
  { ipcMain, getMainWindow }: IpcHandlerRegistrationContext,
  { officeDocuments, projectRegistry, tools }: Pick<MainIpcDependencies, "officeDocuments" | "projectRegistry" | "tools">,
): void {
  ipcMain.handle(IPC_CHANNELS.projectList, (event, ...args: unknown[]) => {
    getTrustedWindow(event, getMainWindow);
    parseNoArguments(args);
    return projectListResponseSchema.parse(projectRegistry.listProjects());
  });

  ipcMain.handle(IPC_CHANNELS.projectAdd, async (event, ...args: unknown[]) => {
    const window = getTrustedWindow(event, getMainWindow);
    parseNoArguments(args);

    const selection = await dialog.showOpenDialog(window, {
      properties: ["openDirectory"],
      title: "添加项目"
    });
    const selectedDirectory = selection.filePaths[0];

    if (selection.canceled || selectedDirectory === undefined) {
      return addProjectResponseSchema.parse(null);
    }

    return addProjectResponseSchema.parse(
      await projectRegistry.registerDirectory(selectedDirectory)
    );
  });

  ipcMain.handle(IPC_CHANNELS.projectPickDirectories, async (event, ...args: unknown[]) => {
    const window = getTrustedWindow(event, getMainWindow);
    parseNoArguments(args);

    const selection = await dialog.showOpenDialog(window, {
      properties: ["openDirectory", "multiSelections"],
      title: "选择项目目录"
    });
    if (selection.canceled) {
      return pickProjectDirectoriesResponseSchema.parse([]);
    }
    return pickProjectDirectoriesResponseSchema.parse(selection.filePaths);
  });

  ipcMain.handle(IPC_CHANNELS.projectCreate, async (event, ...args: unknown[]) => {
    getTrustedWindow(event, getMainWindow);
    const [input] = createProjectIpcArgumentsSchema.parse(args);
    return projectSummarySchema.parse(await projectRegistry.createProject(input));
  });

  ipcMain.handle(IPC_CHANNELS.projectUpdate, async (event, ...args: unknown[]) => {
    getTrustedWindow(event, getMainWindow);
    const [input] = updateProjectIpcArgumentsSchema.parse(args);
    return projectSummarySchema.parse(await projectRegistry.updateProject(input));
  });

  ipcMain.handle(IPC_CHANNELS.projectRename, (event, ...args: unknown[]) => {
    getTrustedWindow(event, getMainWindow);
    const [input] = renameProjectIpcArgumentsSchema.parse(args);
    return projectSummarySchema.parse(
      projectRegistry.renameProject(input.projectId, input.name)
    );
  });

  ipcMain.handle(IPC_CHANNELS.projectReorder, (event, ...args: unknown[]) => {
    getTrustedWindow(event, getMainWindow);
    const [input] = reorderProjectsIpcArgumentsSchema.parse(args);
    return projectListResponseSchema.parse(
      projectRegistry.reorderProjects(input.projectIds)
    );
  });

  ipcMain.handle(IPC_CHANNELS.projectSetPinned, (event, ...args: unknown[]) => {
    getTrustedWindow(event, getMainWindow);
    const [input] = setProjectPinnedIpcArgumentsSchema.parse(args);
    return projectSummarySchema.parse(
      projectRegistry.setProjectPinned(input.projectId, input.pinned)
    );
  });

  ipcMain.handle(
    IPC_CHANNELS.projectSetTeamsInNavigator,
    (event, ...args: unknown[]) => {
      getTrustedWindow(event, getMainWindow);
      const [input] = setProjectTeamsInNavigatorIpcArgumentsSchema.parse(args);
      return projectSummarySchema.parse(
        projectRegistry.setProjectTeamsInNavigator(
          input.projectId,
          input.showTeamsInNavigator
        )
      );
    }
  );

  ipcMain.handle(IPC_CHANNELS.projectRemove, (event, ...args: unknown[]) => {
    getTrustedWindow(event, getMainWindow);
    const [input] = projectReferenceIpcArgumentsSchema.parse(args);
    projectRegistry.removeProject(input.projectId);
    return voidIpcResponseSchema.parse(undefined);
  });

  ipcMain.handle(
    IPC_CHANNELS.projectListEntries,
    async (event, ...args: unknown[]) => {
      getTrustedWindow(event, getMainWindow);
      const [input] = listProjectEntriesIpcArgumentsSchema.parse(args);

      return projectDirectoryListingSchema.parse(
        await projectRegistry.listEntries(input)
      );
    }
  );

  ipcMain.handle(
    IPC_CHANNELS.projectReadDocumentBytes,
    async (event, ...args: unknown[]) => {
      getTrustedWindow(event, getMainWindow);
      const [input] = readProjectFileIpcArgumentsSchema.parse(args);
      return readViewerDocument(projectRegistry, input);
    }
  );

  ipcMain.handle(
    IPC_CHANNELS.projectReadFile,
    async (event, ...args: unknown[]) => {
      getTrustedWindow(event, getMainWindow);
      const [input] = readProjectFileIpcArgumentsSchema.parse(args);
      return projectFileSchema.parse(await projectRegistry.readFile(input));
    }
  );

  ipcMain.handle(
    IPC_CHANNELS.projectWriteFile,
    async (event, ...args: unknown[]) => {
      getTrustedWindow(event, getMainWindow);
      const [input] = writeProjectFileIpcArgumentsSchema.parse(args);
      return projectFileSchema.parse(
        await tools.writeUserFile(input, new AbortController().signal)
      );
    }
  );

  ipcMain.handle(
    IPC_CHANNELS.projectReadPreviewImage,
    async (event, ...args: unknown[]) => {
      getTrustedWindow(event, getMainWindow);
      const [input] = readProjectPreviewImageIpcArgumentsSchema.parse(args);
      return projectPreviewImageSchema.parse(await projectRegistry.readPreviewImage(input));
    }
  );

  ipcMain.handle(
    IPC_CHANNELS.projectReadOfficePreview,
    async (event, ...args: unknown[]) => {
      getTrustedWindow(event, getMainWindow);
      const [input] = readProjectOfficePreviewIpcArgumentsSchema.parse(args);
      const service = officeDocuments ?? new OfficeDocumentService(projectRegistry);
      return officeDocumentPreviewSchema.parse(await service.readPreview(input));
    },
  );

  ipcMain.handle(
    IPC_CHANNELS.projectRevealFileInFolder,
    async (event, ...args: unknown[]) => {
      getTrustedWindow(event, getMainWindow);
      const [input] = revealProjectFileInFolderIpcArgumentsSchema.parse(args);
      const resolvedPath = await projectRegistry.resolveProjectPath(input.projectId, input.path);
      await access(resolvedPath);
      shell.showItemInFolder(resolvedPath);
      return voidIpcResponseSchema.parse(undefined);
    },
  );

  ipcMain.handle(
    IPC_CHANNELS.projectOpenFileExternal,
    async (event, ...args: unknown[]) => {
      getTrustedWindow(event, getMainWindow);
      const [input] = openProjectFileExternalIpcArgumentsSchema.parse(args);
      const resolvedPath = await projectRegistry.resolveProjectPath(input.projectId, input.path);
      await access(resolvedPath);
      const openError = await shell.openPath(resolvedPath);
      if (openError.length > 0) {
        throw new Error(`无法用系统默认应用打开文件：${openError}`);
      }
      return voidIpcResponseSchema.parse(undefined);
    },
  );

  ipcMain.handle(
    IPC_CHANNELS.projectListSystemEditors,
    async (event, ...args: unknown[]) => {
      getTrustedWindow(event, getMainWindow);
      parseNoArguments(args);
      return systemEditorListResponseSchema.parse(await detectSystemEditors());
    },
  );

  ipcMain.handle(
    IPC_CHANNELS.projectOpenFileWithEditor,
    async (event, ...args: unknown[]) => {
      getTrustedWindow(event, getMainWindow);
      const [input] = openProjectFileWithEditorIpcArgumentsSchema.parse(args);
      const resolvedPath = await projectRegistry.resolveProjectPath(input.projectId, input.path);
      await access(resolvedPath);
      await launchSystemEditor(input.editorId, resolvedPath, input.line);
      return voidIpcResponseSchema.parse(undefined);
    },
  );

  ipcMain.handle(
    IPC_CHANNELS.projectCreateEntry,
    async (event, ...args: unknown[]) => {
      getTrustedWindow(event, getMainWindow);
      const [input] = createProjectEntryIpcArgumentsSchema.parse(args);
      return projectEntrySchema.parse(await projectRegistry.createEntry(input));
    }
  );
}
