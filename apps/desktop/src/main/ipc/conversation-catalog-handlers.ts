import { dialog } from "electron";
import {
  resolveInheritedConversationModelSelection,
  sameConversationModelSelection,
} from "../agent/delegation-model-selection.js";
import { publishConversationAttentionEvent } from "../windows/conversation-attention.js";
import {
  conversationContextUsageIpcArgumentsSchema,
  conversationContextUsageSchema,
  conversationListResponseSchema,
  conversationReferenceIpcArgumentsSchema,
  conversationSearchIpcArgumentsSchema,
  conversationSearchResponseSchema,
  forkConversationIpcArgumentsSchema,
  conversationSummarySchema,
  conversationTaskListResponseSchema,
  conversationTimelineResponseSchema,
  conversationWorkspaceSelectionResponseSchema,
  createConversationIpcArgumentsSchema,
  IPC_CHANNELS,
  reorderConversationsIpcArgumentsSchema,
  renameConversationIpcArgumentsSchema,
  setConversationArchivedIpcArgumentsSchema,
  setConversationModelSelectionIpcArgumentsSchema,
  setConversationPermissionModeIpcArgumentsSchema,
  setConversationProjectIpcArgumentsSchema,
  setConversationPinnedIpcArgumentsSchema,
  voidIpcResponseSchema,
} from "@agent/protocol";
import {
  getTrustedWindow,
  parseNoArguments,
  type IpcHandlerRegistrationContext,
} from "./ipc-handler-context.js";
import type { MainIpcDependencies } from "./main-ipc-dependencies.js";

export function registerConversationCatalogHandlers(
  { ipcMain, getMainWindow }: IpcHandlerRegistrationContext,
  { agentRuntime, conversationDeletion, conversationLifecycle, credentials, database, eventProjector, projectRegistry, threadLogLegacyImporter, teamWorkItems }: Pick<MainIpcDependencies, "agentRuntime" | "conversationDeletion" | "conversationLifecycle" | "credentials" | "database" | "eventProjector" | "projectRegistry" | "threadLogLegacyImporter" | "teamWorkItems">,
  emitConversationRunEvent: (event: unknown) => void,
): void {
  ipcMain.handle(IPC_CHANNELS.conversationList, (event, ...args: unknown[]) => {
    getTrustedWindow(event, getMainWindow);
    parseNoArguments(args);
    return conversationListResponseSchema.parse(database.listConversations());
  });

  ipcMain.handle(IPC_CHANNELS.conversationListHierarchy, (event, ...args: unknown[]) => {
    getTrustedWindow(event, getMainWindow);
    parseNoArguments(args);
    return conversationListResponseSchema.parse(database.listConversationHierarchy());
  });

  ipcMain.handle(IPC_CHANNELS.conversationCreate, async (event, ...args: unknown[]) => {
    getTrustedWindow(event, getMainWindow);
    const [input] = createConversationIpcArgumentsSchema.parse(args);
    const modelSelection = input.modelSelection === undefined
      ? undefined
      : credentials.resolveSelection(input.modelSelection);
    const conversation = conversationSummarySchema.parse(
      await conversationLifecycle.createConversationAsync(input.projectId ?? null, {
        ...(input.agent === undefined ? {} : { agent: input.agent }),
        ...(modelSelection === undefined ? {} : { modelSelection }),
        ...(input.teamId === undefined ? {} : { teamId: input.teamId }),
        ...(input.threadKind === undefined ? {} : { threadKind: input.threadKind })
      })
    );
    emitConversationRunEvent({ type: "conversation.updated", conversation });
    return conversation;
  });

  ipcMain.handle(
    IPC_CHANNELS.conversationSelectWorkspace,
    async (event, ...args: unknown[]) => {
      const window = getTrustedWindow(event, getMainWindow);
      const [input] = conversationReferenceIpcArgumentsSchema.parse(args);
      const conversation = database.getConversation(input.conversationId);
      if (conversation.projectId !== null) {
        throw new Error("Project conversations already use their project root.");
      }
      if (conversation.activeRunId !== null) {
        throw new Error("A running conversation cannot change its workspace.");
      }
      const selection = await dialog.showOpenDialog(window, {
        properties: ["openDirectory"],
        title: "添加对话工作目录"
      });
      const selectedDirectory = selection.filePaths[0];
      if (selection.canceled || selectedDirectory === undefined) {
        return conversationWorkspaceSelectionResponseSchema.parse(null);
      }
      const workspace = await projectRegistry.mountConversationWorkspace(
        conversation.id,
        selectedDirectory
      );
      return conversationWorkspaceSelectionResponseSchema.parse(
        conversationLifecycle.setConversationWorkspaceRoot(conversation.id, workspace.rootPath)
      );
    }
  );

  ipcMain.handle(
    IPC_CHANNELS.conversationClearWorkspace,
    (event, ...args: unknown[]) => {
      getTrustedWindow(event, getMainWindow);
      const [input] = conversationReferenceIpcArgumentsSchema.parse(args);
      const conversation = conversationLifecycle.setConversationWorkspaceRoot(
        input.conversationId,
        null
      );
      projectRegistry.unmountConversationWorkspace(input.conversationId);
      return conversationSummarySchema.parse(conversation);
    }
  );

  ipcMain.handle(IPC_CHANNELS.conversationFork, async (event, ...args: unknown[]) => {
    getTrustedWindow(event, getMainWindow);
    const [input] = forkConversationIpcArgumentsSchema.parse(args);
    await eventProjector.ensureConversationHistoryProjectedAsync(input.conversationId);
    const handoff = input.handoff;
    let createdId: string | undefined;
    const fork = () => {
      let conversation = database.forkConversation(
        input.conversationId,
        input.throughMessageId === undefined ? "side" : "sibling",
        input.throughMessageId,
      );
      createdId = conversation.id;
      if (conversation.modelSelection === null) {
        const inheritedSelection = resolveInheritedConversationModelSelection(
          database,
          input.conversationId,
          credentials.getPreferredSelection(),
        );
        if (inheritedSelection !== null) {
          conversation = conversationLifecycle.setConversationModelSelection(
            conversation.id,
            inheritedSelection,
          );
        }
      }
      threadLogLegacyImporter.importConversationIfMissing(conversation.id);
      if (conversation.workspaceRootPath !== null) {
        projectRegistry.inheritConversationWorkspace(
          input.conversationId,
          conversation.id
        );
      }
      return conversationSummarySchema.parse(conversation);
    };
    if (!handoff) return fork();
    try {
      const child = await conversationLifecycle.runAwaitableCommand([input.conversationId],
        () => agentRuntime.handoffToSideConversation(input.conversationId, handoff, fork, emitConversationRunEvent));
      emitConversationRunEvent({ type: "conversation.updated", conversation: child });
      return conversationSummarySchema.parse(child);
    } catch (error) {
      if (createdId && database.getConversation(createdId).activeRunId === null) {
        await conversationDeletion.requestDeletion(createdId);
      }
      throw error;
    }
  });

  ipcMain.handle(IPC_CHANNELS.conversationListForks, (event, ...args: unknown[]) => {
    getTrustedWindow(event, getMainWindow);
    const [input] = conversationReferenceIpcArgumentsSchema.parse(args);
    return conversationListResponseSchema.parse(
      database.listConversationForks(input.conversationId)
    );
  });

  ipcMain.handle(IPC_CHANNELS.conversationRename, async (event, ...args: unknown[]) => {
    getTrustedWindow(event, getMainWindow);
    const [input] = renameConversationIpcArgumentsSchema.parse(args);
    return conversationSummarySchema.parse(await conversationLifecycle.runAwaitableCommand([input.conversationId],
      () => conversationLifecycle.renameConversation(input.conversationId, input.title)));
  });

  ipcMain.handle(IPC_CHANNELS.conversationReorder, async (event, ...args: unknown[]) => {
    getTrustedWindow(event, getMainWindow);
    const [input] = reorderConversationsIpcArgumentsSchema.parse(args);
    return await conversationLifecycle.runAwaitableCommand(input.conversationIds, () => {
      conversationLifecycle.reorderConversations(input.conversationIds);
      return conversationListResponseSchema.parse(database.listConversations());
    });
  });

  ipcMain.handle(IPC_CHANNELS.conversationSetProject, (event, ...args: unknown[]) => {
    getTrustedWindow(event, getMainWindow);
    const [input] = setConversationProjectIpcArgumentsSchema.parse(args);
    const conversation = conversationLifecycle.setConversationProject(
      input.conversationId,
      input.projectId
    );
    if (input.projectId !== null) {
      projectRegistry.unmountConversationWorkspace(input.conversationId);
    }
    return conversationSummarySchema.parse(conversation);
  });

  ipcMain.handle(IPC_CHANNELS.conversationSetModelSelection, (event, ...args: unknown[]) => {
    getTrustedWindow(event, getMainWindow);
    const [input] = setConversationModelSelectionIpcArgumentsSchema.parse(args);
    const selection = credentials.resolveSelection(input.modelSelection);
    const current = database.getConversation(input.conversationId);
    const previousSelection = current.modelSelection;
    const conversation = current.teamWorkItemId === null
      ? conversationLifecycle.setConversationModelSelection(input.conversationId, selection)
      : teamWorkItems.updateModelSelection(input.conversationId, selection);
    if (current.threadKind === "team_lead" && current.teamWorkItemId === null) {
      for (const member of database.listTeamMemberConversations(current.id)) {
        if (member.isArchived) continue;
        if (
          member.modelSelection === null
          || sameConversationModelSelection(member.modelSelection, previousSelection)
        ) {
          const updatedMember = conversationLifecycle.setConversationModelSelection(member.id, selection);
          emitConversationRunEvent({ type: "conversation.updated", conversation: updatedMember });
        }
      }
    }
    if (
      current.parentConversationId === null
      && current.teamId === null
      && current.threadKind !== "subagent"
      && current.teamWorkItemId === null
    ) {
      credentials.setRecentSelection(selection);
    }
    return conversationSummarySchema.parse(conversation);
  });

  ipcMain.handle(IPC_CHANNELS.conversationSetPermissionMode, (event, ...args: unknown[]) => {
    getTrustedWindow(event, getMainWindow);
    const [input] = setConversationPermissionModeIpcArgumentsSchema.parse(args);
    return conversationSummarySchema.parse(
      conversationLifecycle.setConversationPermissionMode(
        input.conversationId,
        input.permissionMode,
        input.coordinationMode,
      ),
    );
  });

  ipcMain.handle(IPC_CHANNELS.conversationSetArchived, (event, ...args: unknown[]) => {
    getTrustedWindow(event, getMainWindow);
    const [input] = setConversationArchivedIpcArgumentsSchema.parse(args);
    const conversation = conversationSummarySchema.parse(
      conversationLifecycle.setConversationArchived(input.conversationId, input.archived)
    );
    emitConversationRunEvent({
      conversation,
      type: "conversation.updated"
    });
    return conversation;
  });

  ipcMain.handle(IPC_CHANNELS.conversationSetPinned, (event, ...args: unknown[]) => {
    getTrustedWindow(event, getMainWindow);
    const [input] = setConversationPinnedIpcArgumentsSchema.parse(args);
    return conversationSummarySchema.parse(
      conversationLifecycle.setConversationPinned(input.conversationId, input.pinned)
    );
  });

  ipcMain.handle(IPC_CHANNELS.conversationDelete, async (event, ...args: unknown[]) => {
    getTrustedWindow(event, getMainWindow);
    const [input] = conversationReferenceIpcArgumentsSchema.parse(args);
    await conversationDeletion.requestDeletion(input.conversationId);
    publishConversationAttentionEvent();
    return voidIpcResponseSchema.parse(undefined);
  });
  ipcMain.handle(IPC_CHANNELS.conversationDeleteUndoable, (event, ...args: unknown[]) => {
    getTrustedWindow(event, getMainWindow);
    const [input] = conversationReferenceIpcArgumentsSchema.parse(args);
    conversationDeletion.requestUndoableDeletion(input.conversationId);
    publishConversationAttentionEvent();
    return voidIpcResponseSchema.parse(undefined);
  });
  ipcMain.handle(IPC_CHANNELS.conversationRestoreDeleted, (event, ...args: unknown[]) => {
    getTrustedWindow(event, getMainWindow);
    const [input] = conversationReferenceIpcArgumentsSchema.parse(args);
    conversationDeletion.restoreDeletedConversation(input.conversationId);
    publishConversationAttentionEvent();
    return voidIpcResponseSchema.parse(undefined);
  });

  ipcMain.handle(
    IPC_CHANNELS.conversationListTimeline,
    async (event, ...args: unknown[]) => {
      getTrustedWindow(event, getMainWindow);
      const [input] = conversationReferenceIpcArgumentsSchema.parse(args);
      await eventProjector.prepareTimeline(input.conversationId);
      return conversationTimelineResponseSchema.parse(
        eventProjector.listTimeline(input.conversationId)
      );
    }
  );

  ipcMain.handle(IPC_CHANNELS.conversationSearch, async (event, ...args: unknown[]) => {
    getTrustedWindow(event, getMainWindow);
    const [input] = conversationSearchIpcArgumentsSchema.parse(args);
    return conversationSearchResponseSchema.parse(await eventProjector.searchConversations(input));
  });

  ipcMain.handle(
    IPC_CHANNELS.conversationGetTaskList,
    (event, ...args: unknown[]) => {
      getTrustedWindow(event, getMainWindow);
      const [input] = conversationReferenceIpcArgumentsSchema.parse(args);
      return conversationTaskListResponseSchema.parse(
        database.getTaskList(input.conversationId)
      );
    }
  );

  ipcMain.handle(
    IPC_CHANNELS.conversationCloseTaskList,
    (event, ...args: unknown[]) => {
      getTrustedWindow(event, getMainWindow);
      const [input] = conversationReferenceIpcArgumentsSchema.parse(args);
      database.closeTaskList(input.conversationId);
      return voidIpcResponseSchema.parse(undefined);
    }
  );

  ipcMain.handle(
    IPC_CHANNELS.conversationDeleteTaskList,
    (event, ...args: unknown[]) => {
      getTrustedWindow(event, getMainWindow);
      const [input] = conversationReferenceIpcArgumentsSchema.parse(args);
      database.deleteTaskList(input.conversationId);
      return voidIpcResponseSchema.parse(undefined);
    }
  );

  ipcMain.handle(
    IPC_CHANNELS.conversationMarkResultViewed,
    async (event, ...args: unknown[]) => {
      getTrustedWindow(event, getMainWindow);
      const [input] = conversationReferenceIpcArgumentsSchema.parse(args);
      const conversation = conversationSummarySchema.parse(await conversationLifecycle.runAwaitableCommand([input.conversationId],
        () => conversationLifecycle.markConversationResultViewed(input.conversationId)));
      emitConversationRunEvent({
        conversation,
        type: "conversation.updated"
      });
      return conversation;
    }
  );

  ipcMain.handle(
    IPC_CHANNELS.conversationGetContextUsage,
    async (event, ...args: unknown[]) => {
      getTrustedWindow(event, getMainWindow);
      const [input] = conversationContextUsageIpcArgumentsSchema.parse(args);
      const history = await eventProjector.prepareUsageHistory(input.conversationId);
      return conversationContextUsageSchema.parse(
        agentRuntime.getContextUsage(input, history)
      );
    }
  );
}
