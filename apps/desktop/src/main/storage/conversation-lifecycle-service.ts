import { randomUUID } from "node:crypto";
import { conversationSummarySchema } from "@agent/protocol";
import type {
  ConversationAgentBinding,
  ConversationModelSelection,
  ConversationPermissionMode,
  CreateConversationInput,
  ConversationSummary,
  RenameTeamInstanceInput,
  TeamInstanceView,
} from "@agent/protocol";

import { AgentDatabase, type PreparedConversationCreation } from "./agent-database.js";
import {
  conversationPropertiesChangedPayloadSchema,
  type ConversationMutableProperty,
} from "./conversation-properties-event.js";
import { EventProjector } from "./event-projector.js";
import type { SynchronousJournalCommand } from "./thread-log-journal.js";
import { isLocalHistoryConversation } from "./thread-log-local-replay.js";
import { ThreadLog, type ThreadLogEvent } from "./thread-log.js";

/**
 * Root Conversation creation is the first canonical-write migration seam:
 * prepare deterministically, append JSONL, then project it into SQLite.
 */
export class ConversationLifecycleService {
  private readonly queuedCreations = new Map<string | null, Promise<ConversationSummary>>();
  private acceptingCreations = true;

  public constructor(
    private readonly database: AgentDatabase,
    private readonly threadLog: ThreadLog,
    private readonly eventProjector: EventProjector,
    private readonly modelSelectionProvider: {
      getPreferredSelection(): ConversationModelSelection | null;
    } | null = null,
  ) {}

  public createConversation(
    projectId: string | null,
    options: Omit<CreateConversationInput, "projectId"> = {},
  ): ConversationSummary {
    const creation = this.prepareConversationCreation(projectId, options);
    this.threadLog.directories.place(creation.conversation);
    this.threadLog.journal.record(creation.conversation.id, {
      payload: creation,
      type: "conversation_created",
    }, () => this.eventProjector.projectConversation(creation.conversation.id));
    return this.database.getConversation(creation.conversation.id);
  }


  /** New ordinary subagents have no history to migrate; publish their final metadata once. */
  public createOrdinarySubagent(input: {
    parentConversationId: string;
    title: string;
    agent: ConversationAgentBinding | null;
    avatarIcon: ConversationSummary["avatarIcon"];
    modelSelection: ConversationModelSelection | null;
    permissionMode: ConversationPermissionMode;
    targetWorkspace?: { projectId: string; workspaceRootPath: string };
  }): ConversationSummary {
    const parent = this.database.getConversation(input.parentConversationId);
    if (!isLocalHistoryConversation(parent) || parent.isArchived) {
      throw new Error("Only an active ordinary Conversation can use direct Subagent creation.");
    }
    const projectId = input.targetWorkspace?.projectId ?? parent.projectId;
    if (
      input.targetWorkspace !== undefined
      && !this.database.listProjects().some(project => project.id === projectId)
    ) {
      throw new Error("The Subagent project is no longer available.");
    }
    const avatarIcon = input.avatarIcon ?? null;
    const agent = input.agent === null ? null : { ...input.agent, avatarIcon };
    const now = new Date().toISOString();
    const creation: PreparedConversationCreation = {
      agent,
      conversation: conversationSummarySchema.parse({
        activeRunId: null,
        activeSubagentCount: 0,
        agentId: agent?.id ?? null,
        archivedAt: null,
        avatarIcon,
        coordinationMode: "direct",
        createdAt: now,
        hasUnreadResult: false,
        id: randomUUID(),
        lastRunStatus: null,
        modelSelection: input.modelSelection ?? parent.modelSelection,
        parentConversationId: parent.id,
        permissionMode: input.permissionMode,
        pinOrder: null,
        projectId,
        subagentTaskStatus: null,
        teamId: null,
        teamWorkItemId: null,
        threadKind: "subagent",
        title: input.title,
        updatedAt: now,
        workspaceRootPath: input.targetWorkspace?.workspaceRootPath ?? parent.workspaceRootPath,
      }),
    };
    const id = creation.conversation.id;
    this.threadLog.directories.place(creation.conversation);
    return this.threadLog.journal.record(id, { payload: creation, type: "conversation_created" }, event => {
      const source = this.threadLog.getSourceSignature(id);
      if (source === null) throw new Error("The initial Subagent journal is unavailable.");
      return this.eventProjector.projectNewConversation(creation, event, source);
    });
  }

  /** UI creation waits for write-ahead durability; internal Team flows retain their synchronous contract. */
  public createConversationAsync(
    projectId: string | null,
    options: Omit<CreateConversationInput, "projectId"> = {},
  ): Promise<ConversationSummary> {
    if (!this.acceptingCreations) return Promise.reject(new Error("Conversation creation has stopped."));
    const predecessor = this.queuedCreations.get(projectId);
    const gate = predecessor === undefined ? Promise.resolve() : predecessor.then(() => undefined, () => undefined);
    const operation = gate.then(() => {
      if (options.parentConversationId !== undefined || options.teamId !== undefined
        || (options.threadKind !== undefined && options.threadKind !== "agent")) {
        return this.createConversation(projectId, options);
      }
      const creation = this.prepareConversationCreation(projectId, options);
      return this.threadLog.journal.publishNewConversation(creation.conversation.id, creation, () => {
        if (!this.database.isOpen() || (projectId !== null && !this.database.listProjects().some(project => project.id === projectId))) {
          throw new Error("The Conversation project is no longer available.");
        }
      }, (event, source) => this.eventProjector.projectNewConversation(creation, event, source));
    }).finally(() => {
      if (this.queuedCreations.get(projectId) === operation) this.queuedCreations.delete(projectId);
    });
    // Independent projects can proceed independently; same-project creation
    // preserves the numbering of new Conversations even while a write yields.
    this.queuedCreations.set(projectId, operation);
    return operation;
  }

  public async stopConversationCreations(): Promise<void> {
    this.acceptingCreations = false;
    await Promise.allSettled(this.queuedCreations.values());
  }

  /** New IPC commands yield before dispatch; the legacy Team and internal paths are unchanged. */
  public async runAwaitableCommand<T>(conversationIds: readonly string[], execute: SynchronousJournalCommand<T>): Promise<T> {
    const targets = [...new Set(conversationIds)];
    if (targets.length === 0 || !targets.every(id => isLocalHistoryConversation(this.database.getConversation(id)))) {
      return execute();
    }
    return await this.threadLog.journal.enqueueCommand<T>(targets, () => {
      if (!this.database.isOpen() || !targets.every(id => this.database.isConversationProjectable(id))) {
        throw new Error("The Conversation is no longer available.");
      }
      return execute();
    });
  }

  public stopAwaitableCommands(): Promise<void> {
    return this.threadLog.journal.stopCommandAdmission();
  }

  private prepareConversationCreation(
    projectId: string | null,
    options: Omit<CreateConversationInput, "projectId">,
  ): PreparedConversationCreation {
    const preferredSelection = options.modelSelection
      ?? this.modelSelectionProvider?.getPreferredSelection()
      ?? undefined;
    return this.database.prepareConversationCreation(projectId, {
      ...options,
      ...(preferredSelection === undefined ? {} : { modelSelection: preferredSelection }),
    });
  }

  public closeTaskList(conversationId: string): void {
    if (this.database.getTaskList(conversationId) === null) throw new Error("Task list was not found.");
    this.threadLog.journal.record(conversationId, {
      type: "task_list_updated",
      payload: { taskList: null, writeAhead: true },
    }, event => this.eventProjector.projectBusinessEvent(conversationId, event));
  }

  public markConversationResultViewed(conversationId: string): ConversationSummary {
    const current = this.database.getConversation(conversationId);
    if (!current.hasUnreadResult) return current;
    this.threadLog.journal.record(conversationId, {
      type: "conversation_result_viewed",
      payload: {},
    }, event => this.eventProjector.projectBusinessEvent(conversationId, event));
    return this.database.getConversation(conversationId);
  }

  public bindConversationAgent(
    conversationId: string,
    agent: ConversationAgentBinding,
  ): ConversationSummary {
    const currentAgent = this.database.getConversationAgentBinding(conversationId);
    if (JSON.stringify(currentAgent) === JSON.stringify(agent)) {
      return this.database.getConversation(conversationId);
    }
    return this.mutateAndRecord(
      conversationId,
      ["agent", "avatar"],
      () => this.database.bindConversationAgent(conversationId, agent),
    );
  }

  public setConversationAvatarIcon(
    conversationId: string,
    avatarIcon: unknown,
  ): ConversationSummary {
    const current = this.database.getConversation(conversationId);
    if ((current.avatarIcon ?? null) === avatarIcon) return current;
    return this.mutateAndRecord(
      conversationId,
      ["avatar"],
      () => this.database.setConversationAvatarIcon(conversationId, avatarIcon),
    );
  }

  public setConversationWorkspaceRoot(
    conversationId: string,
    rootPath: string | null,
  ): ConversationSummary {
    const current = this.database.getConversation(conversationId);
    if (current.workspaceRootPath === rootPath) return current;
    return this.mutateAndRecord(
      conversationId,
      ["workspace"],
      () => this.database.setConversationWorkspaceRoot(conversationId, rootPath),
    );
  }

  public setConversationModelSelection(
    conversationId: string,
    selection: ConversationModelSelection,
    options?: { allowManagedTeamOverride?: boolean },
  ): ConversationSummary {
    const current = this.database.getConversation(conversationId);
    if (JSON.stringify(current.modelSelection) === JSON.stringify(selection)) return current;
    return this.mutateAndRecord(
      conversationId,
      ["modelSelection"],
      () => this.database.setConversationModelSelection(conversationId, selection, options),
    );
  }

  public setConversationPermissionMode(
    conversationId: string,
    permissionMode: ConversationPermissionMode,
    coordinationMode?: ConversationSummary["coordinationMode"],
  ): ConversationSummary {
    const current = this.database.getConversation(conversationId);
    if (current.permissionMode === permissionMode && (coordinationMode === undefined || coordinationMode === (current.coordinationMode ?? "direct"))
      && (permissionMode === "full_access" || current.coordinationMode !== "parallel_queue")) return current;
    return this.mutateAndRecord(
      conversationId,
      ["permissionMode", "coordinationMode"],
      () => this.database.setConversationPermissionMode(conversationId, permissionMode, coordinationMode),
    );
  }

  public renameConversation(conversationId: string, title: string): ConversationSummary {
    const current = this.database.getConversation(conversationId);
    if (current.title === title) return current;
    return this.mutateAndRecord(
      conversationId,
      ["title"],
      () => this.database.renameConversation(conversationId, title),
    );
  }

  public reorderConversations(conversationIds: readonly string[]): void {
    const previous = conversationIds.map((conversationId) => this.createPropertiesPayload(
      this.database.getConversation(conversationId),
      ["pin"],
    ));
    this.database.reorderConversations(conversationIds);
    const desired = conversationIds.map((conversationId) => this.createPropertiesPayload(
      this.database.getConversation(conversationId),
      ["pin"],
    ));
    previous.forEach((payload, index) => {
      const conversationId = conversationIds[index];
      if (conversationId !== undefined) {
        this.database.restoreConversationPropertySnapshot(conversationId, payload);
      }
    });

    const appended: Array<{
      conversationId: string;
      event: ThreadLogEvent;
      index: number;
    }> = [];
    try {
      for (const [index, conversationId] of conversationIds.entries()) {
        const payload = desired[index];
        if (payload === undefined) continue;
        appended.push({
          conversationId,
          event: this.threadLog.journal.append(conversationId, {
            payload,
            type: "conversation_properties_changed",
          }),
          index,
        });
      }
    } catch (error) {
      const compensationErrors: unknown[] = [];
      for (const record of appended) {
        const payload = previous[record.index];
        if (payload === undefined) continue;
        try {
          this.threadLog.journal.append(record.conversationId, {
            payload,
            type: "conversation_properties_changed",
          });
        } catch (compensationError) {
          compensationErrors.push(compensationError);
        }
      }
      if (compensationErrors.length > 0) {
        throw new AggregateError(
          [error, ...compensationErrors],
          "Conversation reorder failed before every durable property event was written.",
          { cause: error },
        );
      }
      throw new Error(
        error instanceof Error ? error.message : "Conversation property write failed.",
        { cause: error },
      );
    }
    for (const record of appended) {
      this.eventProjector.projectBusinessEvent(record.conversationId, record.event);
    }
  }

  public setConversationProject(
    conversationId: string,
    projectId: string | null,
  ): ConversationSummary {
    const current = this.database.getConversation(conversationId);
    if (current.projectId === projectId) return current;
    return this.recordProjectChange(journal => this.database.setConversationProject(conversationId, projectId, journal));
  }

  public renameTeamInstance(input: RenameTeamInstanceInput): TeamInstanceView {
    return this.recordProjectChange(journal => this.database.renameTeamInstance(input, journal));
  }

  private recordProjectChange<T>(apply: (journal: (moved: ConversationSummary) => void) => T): T {
    const appended: ThreadLogEvent[] = [];
    let result: T;
    const changes: ConversationMutableProperty[] = ["project", "workspace"];
    try {
      result = apply(moved => {
        appended.push(this.threadLog.journal.append(moved.id, {
          type: "conversation_properties_changed", payload: this.createPropertiesPayload(moved, changes),
        }));
      });
    } catch (error) {
      // The database rolled back. Compensate any child logs already written.
      const failures: unknown[] = [];
      for (const { conversationId: id } of appended) {
        try {
          this.threadLog.journal.append(id, {
            type: "conversation_properties_changed",
            payload: this.createPropertiesPayload(this.database.getConversation(id), changes),
          });
        } catch (failure) { failures.push(failure); }
      }
      if (failures.length) {
        throw new AggregateError([error, ...failures], "Conversation project restore failed.", { cause: error });
      }
      throw error;
    }
    for (const event of appended) this.eventProjector.projectBusinessEvent(event.conversationId, event);
    return result;
  }

  public setConversationArchived(
    conversationId: string,
    archived: boolean,
  ): ConversationSummary {
    const current = this.database.getConversation(conversationId);
    if (current.isArchived === archived) return current;
    return this.mutateAndRecord(
      conversationId,
      ["archive"],
      () => this.database.setConversationArchived(conversationId, archived),
    );
  }

  public setConversationPinned(
    conversationId: string,
    pinned: boolean,
  ): ConversationSummary {
    const current = this.database.getConversation(conversationId);
    if (current.isPinned === pinned) return current;
    return this.mutateAndRecord(
      conversationId,
      ["pin"],
      () => this.database.setConversationPinned(conversationId, pinned),
    );
  }

  private mutateAndRecord(
    conversationId: string,
    changed: ConversationMutableProperty[],
    mutate: () => ConversationSummary,
  ): ConversationSummary {
    const previous = this.createPropertiesPayload(
      this.database.getConversation(conversationId),
      changed,
    );
    const conversation = mutate();
    try {
      return this.recordProperties(conversation, changed);
    } catch (error) {
      try {
        this.database.restoreConversationPropertySnapshot(conversationId, previous);
      } catch (restoreError) {
        throw new AggregateError(
          [error, restoreError],
          "Conversation property write failed and its volatile projection could not be restored.",
          { cause: restoreError },
        );
      }
      throw new Error(
        error instanceof Error ? error.message : "Conversation property write failed.",
        { cause: error },
      );
    }
  }

  private recordProperties(
    conversation: ConversationSummary,
    changed: ConversationMutableProperty[],
  ): ConversationSummary {
    // A fork can receive its name or model before its initial history snapshot.
    this.threadLog.directories.place(conversation);
    const payload = this.createPropertiesPayload(conversation, changed);
    this.threadLog.journal.record(conversation.id, {
      payload,
      type: "conversation_properties_changed",
    }, event => this.eventProjector.projectBusinessEvent(conversation.id, event));
    return this.database.getConversation(conversation.id);
  }

  private createPropertiesPayload(
    conversation: ConversationSummary,
    changed: ConversationMutableProperty[],
  ) {
    return conversationPropertiesChangedPayloadSchema.parse({
      agent: this.database.getConversationAgentBinding(conversation.id),
      changed,
      properties: {
        agentId: conversation.agentId,
        archivedAt: conversation.archivedAt,
        avatarIcon: conversation.avatarIcon ?? null,
        isArchived: conversation.isArchived,
        isPinned: conversation.isPinned,
        modelSelection: conversation.modelSelection,
        permissionMode: conversation.permissionMode ?? "ask_before_changes",
        coordinationMode: conversation.coordinationMode ?? "direct",
        pinOrder: conversation.pinOrder ?? null,
        projectId: conversation.projectId,
        sortOrder: this.database.getConversationSortOrder(conversation.id),
        title: conversation.title,
        updatedAt: conversation.updatedAt,
        workspaceRootPath: conversation.workspaceRootPath,
      },
    });
  }
}
